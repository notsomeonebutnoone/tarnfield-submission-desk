// File-backed store for the demo. Submissions live in state.json; the audit log is an
// append-only JSONL file where each event carries the hash of the one before it, so a
// reviewer can show that no record was edited or removed after the fact.
// Production would use the policy system's database plus WORM storage for the log.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DIR = path.resolve(process.env.DATA_DIR || "var");
const STATE = path.join(DIR, "state.json");
const AUDIT = path.join(DIR, "audit.jsonl");
const FILES = path.join(DIR, "files");
fs.mkdirSync(FILES, { recursive: true });

let state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { seq: 0, submissions: {}, policy_records: {}, outbox: [], eval_runs: [] };
let audit = fs.existsSync(AUDIT) ? fs.readFileSync(AUDIT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];

function save() {
  const tmp = STATE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, STATE);
}

export const filesDir = FILES;

export function nextRef() {
  state.seq += 1;
  save();
  return `TC-${new Date().getFullYear()}-${String(state.seq).padStart(5, "0")}`;
}

export function listSubmissions() {
  return Object.values(state.submissions);
}
export function getSubmission(id) {
  return state.submissions[id];
}
export function putSubmission(sub) {
  state.submissions[sub.id] = sub;
  save();
  return sub;
}
export function updateSubmission(id, fn) {
  const sub = state.submissions[id];
  if (!sub) throw new Error(`No submission ${id}`);
  fn(sub);
  sub.updated_at = new Date().toISOString();
  save();
  return sub;
}

export function putPolicyRecord(rec) {
  state.policy_records[rec.id] = rec;
  save();
  return rec;
}
export function getPolicyRecord(id) {
  return state.policy_records[id];
}
export function listPolicyRecords() {
  return Object.values(state.policy_records);
}

export function addOutbox(msg) {
  state.outbox.push(msg);
  save();
}
export function listOutbox() {
  return state.outbox;
}

export function addEvalRun(run) {
  state.eval_runs.unshift(run);
  state.eval_runs = state.eval_runs.slice(0, 20);
  save();
}
export function listEvalRuns() {
  return state.eval_runs;
}

function hashEvent(e) {
  const { hash, ...rest } = e;
  return crypto.createHash("sha256").update(JSON.stringify(rest)).digest("hex");
}

/** actor: { type: "agent"|"user"|"system", id, name, role } */
export function logEvent(submissionId, actor, action, detail = {}) {
  const prev = audit.at(-1);
  const e = { seq: audit.length + 1, at: new Date().toISOString(), submission_id: submissionId, actor, action, detail, prev_hash: prev?.hash ?? "genesis" };
  e.hash = hashEvent(e);
  audit.push(e);
  fs.appendFileSync(AUDIT, JSON.stringify(e) + "\n");
  return e;
}

export function eventsFor(submissionId) {
  return audit.filter((e) => e.submission_id === submissionId);
}
export function allEvents() {
  return audit;
}

export function verifyChain() {
  let prev = "genesis";
  for (const e of audit) {
    if (e.prev_hash !== prev || hashEvent(e) !== e.hash) return { ok: false, broken_at: e.seq, events: audit.length };
    prev = e.hash;
  }
  return { ok: true, events: audit.length, head: prev };
}

export function isEmpty() {
  return Object.keys(state.submissions).length === 0;
}
