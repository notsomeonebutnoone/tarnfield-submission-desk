// The submission workflow: what the agents do, what people do, and what gets recorded.
//
//   broker email ─▶ intake agent ─▶ appetite rules ─▶ analyst agent ─▶ (broker email agent)
//        │                                                                  │
//        └──────────── every step is an audit event with its inputs ────────┘
//   assistant checks the extraction ─▶ policy system record ─▶ underwriter decides
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as store from "./store.js";
import { toAgentDocument, sha256, classify } from "./docs.js";
import { runIntake, PROMPT_VERSION as INTAKE_V } from "./agents/intake.js";
import { runAnalyst, PROMPT_VERSION as ANALYST_V } from "./agents/analyst.js";
import { runBrokerEmail, PROMPT_VERSION as BROKER_V } from "./agents/brokerRequest.js";
import { evaluate, priority, guide, roleLabel } from "./rules/appetite.js";
import { createRecord, recordDecision } from "./policySystem.js";
import { llmConfigured, isDemo, MODEL } from "./llm.js";

export const users = JSON.parse(fs.readFileSync(new URL("../data/users.json", import.meta.url)));
export const userById = (id) => users.find((u) => u.id === id);

export const versions = () => ({ intake: INTAKE_V, analyst: ANALYST_V, broker_email: BROKER_V, appetite_guide: guide.version, model: isDemo() ? "demo-stand-in" : MODEL });

const SYSTEM = { type: "system", id: "inbox", name: "Shared submissions inbox", role: "system" };
const agentActor = (name) => ({ type: "agent", id: name, name: `${name} agent`, role: "agent" });
const userActor = (u) => ({ type: "user", id: u.id, name: u.name, role: u.role });
const digest = (obj) => crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 16);

// --- small work queue so a burst of submissions doesn't hit rate limits -------------
const CONCURRENCY = Number(process.env.AGENT_CONCURRENCY || 2);
let running = 0;
const waiting = [];
function enqueue(fn) {
  return new Promise((resolve, reject) => {
    waiting.push({ fn, resolve, reject });
    pump();
  });
}
function pump() {
  while (running < CONCURRENCY && waiting.length) {
    const { fn, resolve, reject } = waiting.shift();
    running++;
    fn().then(resolve, reject).finally(() => {
      running--;
      pump();
    });
  }
}

function saveFiles(id, files) {
  const dir = path.join(store.filesDir, id);
  fs.mkdirSync(dir, { recursive: true });
  return files.map((f) => {
    const safe = path.basename(f.name).replace(/[^\w.\- ]/g, "_");
    fs.writeFileSync(path.join(dir, safe), f.buffer);
    return { name: safe, size: f.buffer.length, sha256: sha256(f.buffer), type: classify(safe, f.mimetype), mimetype: f.mimetype ?? null, added_at: new Date().toISOString() };
  });
}

export function filePath(id, name) {
  const p = path.join(store.filesDir, id, path.basename(name));
  return p.startsWith(path.join(store.filesDir, id)) && fs.existsSync(p) ? p : null;
}

export function ingest({ email, files, brokerTier = "standard", receivedAt, source = "inbox" }) {
  const id = crypto.randomUUID().slice(0, 8);
  const ref = store.nextRef();
  const received = receivedAt ?? new Date().toISOString();
  const sub = {
    id,
    ref,
    status: "processing",
    received_at: received,
    updated_at: received,
    source,
    broker_tier: brokerTier,
    email: { ...email, received },
    documents: saveFiles(id, files),
    extraction: null,
    edits: [],
    evaluation: null,
    analysis: null,
    priority: priority({ received, brokerTier }),
    broker_draft: null,
    decisions: [],
    assigned_role: "assistant",
    agent_runs: [],
    first_response_at: null,
    error: null,
  };
  store.putSubmission(sub);
  store.logEvent(id, SYSTEM, "submission.received", { ref, from: email.from, subject: email.subject, documents: sub.documents.map(({ name, sha256 }) => ({ name, sha256 })) });
  return sub;
}

export function process_(id) {
  return enqueue(() => runAgents(id));
}

async function runAgents(id) {
  if (!llmConfigured()) {
    store.updateSubmission(id, (s) => {
      s.status = "waiting_for_agents";
      s.error = "No Anthropic API key is configured, so the agents can't run yet.";
    });
    return;
  }
  store.updateSubmission(id, (s) => {
    s.status = "processing";
    s.error = null;
  });
  const sub = store.getSubmission(id);
  const docs = sub.documents.map((d) => toAgentDocument({ name: d.name, buffer: fs.readFileSync(filePath(id, d.name)), mimetype: d.mimetype }));
  try {
    const intake = await runIntake({ email: sub.email, documents: docs });
    // Keep a person's earlier corrections when the agent re-reads the file, unless the new
    // documents changed that value (then the person sees the new value and can correct again).
    const kept = [];
    for (const e of sub.edits ?? []) {
      try {
        if (getAtPath(intake.output, e.field) === e.from) {
          setAtPath(intake.output, e.field, e.to);
          kept.push(e);
        }
      } catch {}
    }
    store.updateSubmission(id, (s) => {
      s.extraction = intake.output;
      s.edits = kept;
      s.agent_runs.push(intake.run);
    });
    store.logEvent(id, agentActor("intake"), "agent.intake.completed", { run: intake.run, documents_read: sub.documents.map((d) => d.sha256), output_digest: digest(intake.output), corrections_kept: kept.length, corrections_dropped: (sub.edits?.length ?? 0) - kept.length, output: intake.output });
    await reassess(id, null);
  } catch (err) {
    store.updateSubmission(id, (s) => {
      s.status = "error";
      s.error = err.message;
      if (err.run) s.agent_runs.push(err.run);
    });
    store.logEvent(id, SYSTEM, "agent.failed", { error: err.message, run: err.run ?? null });
  }
}

// Re-runs the rules and the analyst after intake or after a person corrects a field.
async function reassess(id, actor) {
  const sub = store.getSubmission(id);
  const hasLossRunDoc = sub.extraction.documents.some((d) => d.kind === "loss_runs");
  const evaluation = evaluate(sub.extraction, { received: sub.received_at, hasLossRunDoc });
  store.updateSubmission(id, (s) => {
    s.evaluation = evaluation;
    s.complete_on_arrival ??= evaluation.complete;
    s.priority = priority({ received: s.received_at, effectiveDate: s.extraction.coverage.effective_date, brokerTier: s.broker_tier, evaluation });
  });
  store.logEvent(id, actor ?? SYSTEM, "rules.evaluated", { guide_version: evaluation.guide_version, appetite: evaluation.appetite, guide_outcome: evaluation.guide_outcome, authority: evaluation.authority, missing: evaluation.missing, findings: evaluation.findings });

  const analysis = await runAnalyst({ extraction: sub.extraction, evaluation, received: sub.received_at, brokerTier: sub.broker_tier });
  store.updateSubmission(id, (s) => {
    s.analysis = analysis.output;
    s.agent_runs.push(analysis.run);
  });
  store.logEvent(id, agentActor("analyst"), "agent.analyst.completed", { run: analysis.run, recommendation: analysis.output.recommendation, confidence: analysis.output.confidence, output: analysis.output });

  let draft = null;
  if (evaluation.missing.length) {
    const r = await runBrokerEmail({
      kind: "missing_information",
      broker: sub.extraction.broker,
      insured: sub.extraction.insured.name,
      items: evaluation.missing.map((m) => m.detail),
    });
    draft = { ...r.output, kind: "missing_information", to: sub.extraction.broker.email };
    store.updateSubmission(id, (s) => s.agent_runs.push(r.run));
    store.logEvent(id, agentActor("broker_email"), "agent.broker_email.drafted", { run: r.run, kind: "missing_information", draft });
  }
  store.updateSubmission(id, (s) => {
    s.broker_draft = draft;
    if (s.status === "processing" || s.status === "awaiting_broker" || s.status === "intake_review") {
      s.status = "intake_review";
      s.assigned_role = "assistant";
    }
  });
}

// ---- People's actions ---------------------------------------------------------------

function getAtPath(obj, pathStr) {
  return pathStr.replace(/\[(\d+)\]/g, ".$1").split(".").reduce((o, p) => (o == null ? undefined : o[p]), obj);
}

function setAtPath(obj, pathStr, value) {
  const parts = pathStr.replace(/\[(\d+)\]/g, ".$1").split(".");
  let o = obj;
  for (const p of parts.slice(0, -1)) {
    if (o[p] == null) throw new Error(`Unknown field ${pathStr}`);
    o = o[p];
  }
  const last = parts.at(-1);
  if (!(last in o)) throw new Error(`Unknown field ${pathStr}`);
  const before = o[last];
  o[last] = value;
  return before;
}

export async function editField(id, user, field, rawValue, reason) {
  const sub = store.getSubmission(id);
  if (!sub?.extraction) throw new Error("Nothing to edit yet");
  let value = rawValue === "" ? null : rawValue;
  if (value != null && /(_value|year_built|stories|square_feet|protection_class|paid|reserve|gl_|deductible|revenue|employees|years_)/.test(field) && !Number.isNaN(Number(String(value).replace(/[$,]/g, "")))) value = Number(String(value).replace(/[$,]/g, ""));
  if (/sprinklered$/.test(field)) value = ["yes", "no"].includes(String(value).toLowerCase()) ? String(value).toLowerCase() : "unknown";
  let before;
  store.updateSubmission(id, (s) => {
    before = setAtPath(s.extraction, field, value);
    s.edits.push({ field, from: before, to: value, by: user.name, role: user.role, at: new Date().toISOString(), reason });
    s.status = "processing";
  });
  store.logEvent(id, userActor(user), "extraction.corrected", { field, from: before, to: value, reason });
  return enqueue(() => reassess(id, userActor(user)).catch((err) => {
    store.updateSubmission(id, (s) => {
      s.status = "error";
      s.error = err.message;
    });
  }));
}

export function confirmIntake(id, user) {
  const sub = store.getSubmission(id);
  if (sub.status !== "intake_review") throw new Error("This submission is not waiting for intake review");
  const rec = createRecord(sub, user);
  store.updateSubmission(id, (s) => {
    s.policy_record_id = rec.id;
    s.status = "ready";
    s.assigned_role = "underwriter";
  });
  store.logEvent(id, userActor(user), "intake.confirmed", { policy_record: rec.id, corrections: sub.edits.length });
  store.logEvent(id, { type: "system", id: "policy-system", name: "Policy system", role: "system" }, "policy_system.record_saved", { record_id: rec.id, payload_digest: digest(rec.payload) });
  return rec;
}

export function sendBrokerEmail(id, user, { subject, body }) {
  const sub = store.getSubmission(id);
  if (!sub.broker_draft) throw new Error("No draft to send");
  const msg = { id: crypto.randomUUID().slice(0, 8), submission_id: id, to: sub.broker_draft.to, subject, body, kind: sub.broker_draft.kind, sent_by: user.name, sent_at: new Date().toISOString() };
  store.addOutbox(msg);
  store.updateSubmission(id, (s) => {
    s.broker_draft = { ...s.broker_draft, sent: msg };
    s.first_response_at ??= msg.sent_at;
    if (msg.kind === "missing_information") {
      s.status = "awaiting_broker";
      s.assigned_role = "assistant";
    }
  });
  store.logEvent(id, userActor(user), "broker_email.sent", { kind: msg.kind, to: msg.to, subject, body_digest: digest(body), edited_from_draft: body !== sub.broker_draft.body });
  return msg;
}

export function addDocuments(id, user, files, note) {
  const docs = saveFiles(id, files);
  store.updateSubmission(id, (s) => {
    for (const d of docs) {
      s.documents = s.documents.filter((x) => x.name !== d.name);
      s.documents.push(d);
    }
    if (note) s.email.body += `\n\n--- Follow-up from broker ---\n${note}`;
    s.status = "processing";
  });
  store.logEvent(id, userActor(user), "documents.added", { documents: docs.map(({ name, sha256 }) => ({ name, sha256 })), note: note || null });
  return process_(id);
}

const RANK = { underwriter: 0, senior: 1, cuo: 2 };

// What the agent recommends to this particular decider. A referral has done its job once it
// reaches someone with enough authority, so they see which way the analyst leans instead.
export function recommendationFor(sub, user) {
  const rec = sub.analysis?.recommendation;
  if (rec === "refer" && RANK[user.role] >= RANK[sub.evaluation?.authority?.role ?? "underwriter"]) {
    const lean = sub.analysis.lean_if_authorized;
    return lean === "unsure" ? null : lean;
  }
  return rec ?? null;
}

export function allowedActions(sub, user) {
  if (!["underwriter", "senior", "cuo"].includes(user.role) || !sub.evaluation) return { decide: false };
  const holder = sub.assigned_role;
  if (!["ready", "referred"].includes(sub.status)) return { decide: false, why: "Not waiting for a decision" };
  if (RANK[user.role] < RANK[holder]) return { decide: false, why: `Referred to ${roleLabel(holder).toLowerCase()}` };
  const ev = sub.evaluation;
  const tivRole = ev.authority.tiv_role;
  let quote = true;
  let quoteWhy = null;
  if (ev.appetite === "out" && user.role !== "cuo") { quote = false; quoteWhy = "Out of appetite. Only the CUO can quote a declined class or territory."; }
  else if (RANK[user.role] < RANK[tivRole]) { quote = false; quoteWhy = `TIV needs ${roleLabel(tivRole).toLowerCase()} authority.`; }
  else if (ev.appetite === "refer" && user.role === "underwriter") { quote = false; quoteWhy = "Guide exception. A senior underwriter decides."; }
  if (!ev.complete && quote) {
    quote = false;
    quoteWhy = "Required information is still missing.";
  }
  const referTo = Object.keys(RANK).filter((r) => RANK[r] > RANK[user.role]);
  return { decide: true, quote, quoteWhy, decline: true, refer: referTo.length > 0, referTo };
}

export async function decide(id, user, { outcome, rationale, refer_to, terms, override_reason }) {
  const sub = store.getSubmission(id);
  const can = allowedActions(sub, user);
  if (!can.decide) throw new Error(can.why ?? "You can't decide this submission");
  if (outcome === "quote" && !can.quote) throw new Error(can.quoteWhy);
  if (outcome === "refer" && !can.referTo.includes(refer_to)) throw new Error("Pick someone with higher authority");
  if (!rationale || rationale.trim().length < 15) throw new Error("Write the reason for your decision (a sentence is enough)");
  const rec = recommendationFor(sub, user);
  const agrees = rec == null || rec === outcome;
  if (!agrees && (!override_reason || override_reason.trim().length < 10)) throw new Error("Your decision differs from the recommendation. Say why in the override box.");
  const decision = {
    outcome,
    refer_to: outcome === "refer" ? refer_to : null,
    rationale: rationale.trim(),
    terms: terms?.trim() || null,
    override_reason: agrees ? null : override_reason.trim(),
    agrees_with_recommendation: agrees,
    recommendation: rec ?? null,
    agent_recommendation: sub.analysis?.recommendation ?? null,
    recommendation_confidence: sub.analysis?.confidence ?? null,
    by: user.name,
    by_id: user.id,
    role: user.role,
    at: new Date().toISOString(),
    information_used: {
      documents: sub.documents.map(({ name, sha256 }) => ({ name, sha256 })),
      extraction_digest: digest(sub.extraction),
      corrections: sub.edits.length,
      guide_version: sub.evaluation.guide_version,
      findings: sub.evaluation.findings.filter((f) => f.status !== "pass").map((f) => f.rule_id),
      agent_versions: versions(),
    },
  };
  store.updateSubmission(id, (s) => {
    s.decisions.push(decision);
    if (outcome === "refer") {
      s.status = "referred";
      s.assigned_role = refer_to;
    } else {
      s.status = "decided";
      s.assigned_role = null;
      if (outcome === "quote") s.first_response_at ??= decision.at;
    }
  });
  if (sub.policy_record_id) recordDecision(sub.policy_record_id, decision);
  store.logEvent(id, userActor(user), `decision.${outcome}`, decision);

  if (outcome === "decline") {
    enqueue(async () => {
      const r = await runBrokerEmail({ kind: "decline", broker: sub.extraction.broker, insured: sub.extraction.insured.name, items: [], reason: rationale });
      store.updateSubmission(id, (s) => {
        s.broker_draft = { ...r.output, kind: "decline", to: sub.extraction.broker.email };
        s.agent_runs.push(r.run);
      });
      store.logEvent(id, agentActor("broker_email"), "agent.broker_email.drafted", { run: r.run, kind: "decline", draft: r.output });
    }).catch((err) => store.logEvent(id, SYSTEM, "agent.failed", { error: err.message }));
  }
  return decision;
}

export function retry(id, user) {
  store.logEvent(id, userActor(user), "agents.rerun_requested", {});
  return process_(id);
}

// Load the sample submissions on first start so the demo has a realistic inbox.
export async function seedIfEmpty() {
  if (!store.isEmpty()) return false;
  const root = path.resolve("samples");
  if (!fs.existsSync(root)) return false;
  const tiers = JSON.parse(fs.readFileSync(path.resolve("evals/cases.json"), "utf8"));
  const ids = [];
  for (const dir of fs.readdirSync(root).filter((d) => !d.startsWith("_")).sort()) {
    const email = JSON.parse(fs.readFileSync(path.join(root, dir, "email.json"), "utf8"));
    const files = email.attachments.map((name) => ({ name, buffer: fs.readFileSync(path.join(root, dir, name)) }));
    const receivedAt = new Date(Date.now() - email.receivedHoursAgo * 3600 * 1000).toISOString();
    const tier = tiers.find((t) => t.id === dir)?.broker_tier ?? "standard";
    const sub = ingest({ email: { from: email.from, to: email.to, subject: email.subject, body: email.body }, files, brokerTier: tier, receivedAt, source: `sample:${dir}` });
    ids.push(sub.id);
  }
  for (const id of ids) process_(id).catch(() => {});
  return true;
}

// On restart, pick up files the agents never finished, including ones whose intake failed
// (for example because the API key had no credit at the time).
export function resumeStuck() {
  for (const s of store.listSubmissions()) {
    const unfinished = s.status === "processing" || s.status === "waiting_for_agents";
    const intakeFailed = s.status === "error" && !s.extraction;
    if (unfinished || intakeFailed) process_(s.id).catch(() => {});
  }
}
