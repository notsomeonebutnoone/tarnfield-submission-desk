import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import * as store from "./store.js";
import * as flow from "./pipeline.js";
import { layout } from "./views/ui.js";
import * as pages from "./views/pages.js";
import { llmConfigured, demoRequested, isDemo, setLLM } from "./llm.js";
import { demoLLM } from "./demo.js";

if (demoRequested()) setLLM(demoLLM, { demo: true });
import { runEvals } from "./evals.js";
import { getPolicyRecord, listPolicyRecords, putPolicyRecord } from "./store.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 10 } });
const changelog = JSON.parse(fs.readFileSync(new URL("../data/changelog.json", import.meta.url)));
const REPO_URL = process.env.REPO_URL || "";

app.disable("x-powered-by");
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(express.json({ limit: "2mb" }));

// Optional shared login for the deployed demo: BASIC_AUTH="user:password".
if (process.env.BASIC_AUTH) {
  app.use((req, res, next) => {
    if (req.path === "/healthz") return next();
    const given = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString();
    if (given === process.env.BASIC_AUTH) return next();
    res.set("WWW-Authenticate", 'Basic realm="Submission Desk"').status(401).send("Sign in with the demo account.");
  });
}

app.use("/static", express.static(path.resolve("public"), { maxAge: "1h" }));
app.use("/samples/_followups", express.static(path.resolve("samples/_followups")));

function currentUser(req) {
  const id = flow.userById(req.query?.as)?.id ?? (req.headers.cookie ?? "").match(/(?:^|; )user=([a-z]+)/)?.[1];
  return flow.userById(id) ?? flow.users[0];
}

// "?as=marcus" signs in as that demo user, so a link can open the desk as a given role.
app.use((req, res, next) => {
  if (flow.userById(req.query.as)) res.set("Set-Cookie", `user=${req.query.as}; Path=/; SameSite=Lax; Max-Age=2592000`);
  next();
});

function render(req, res, { title, active, body, refresh }) {
  const banner = isDemo()
    ? "Demo mode: agent output on this site comes from a built-in stand-in that reads the sample answer key, not from a live model. Rules, authority, decisions and the audit record are the real code. Set ANTHROPIC_API_KEY to run the real agents."
    : llmConfigured() ? null : "No Anthropic API key is set, so the agents can't run. Set ANTHROPIC_API_KEY and restart.";
  const user = currentUser(req);
  const counts = { queue: store.listSubmissions().filter((s) => pages.waitingOnUser(s, user)).length };
  res.type("html").send(layout({ title, user, users: flow.users, active, body, refresh, banner, counts }));
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const back = (req, res, fallback = "/queue") => res.redirect(303, req.get("referer") || fallback);

function metrics(subs) {
  const since = Date.now() - 30 * 24 * 3600 * 1000;
  const responses = subs.filter((s) => s.first_response_at).map((s) => (Date.parse(s.first_response_at) - Date.parse(s.received_at)) / 3600000).sort((a, b) => a - b);
  const median = responses.length ? responses[Math.floor((responses.length - 1) / 2)] : null;
  const evaluated = subs.filter((s) => s.complete_on_arrival !== undefined);
  const decisions = subs.flatMap((s) => s.decisions);
  return {
    last30Days: subs.filter((s) => Date.parse(s.received_at) >= since).length,
    prepared: subs.filter((s) => s.analysis).length,
    demo: isDemo(),
    medianFirstResponse: median == null ? "—" : median < 24 ? `${median.toFixed(1)}h` : `${(median / 24).toFixed(1)}d`,
    completeOnArrival: evaluated.length ? `${Math.round((100 * evaluated.filter((s) => s.complete_on_arrival).length) / evaluated.length)}%` : "—",
    overrideRate: decisions.length ? `${decisions.filter((d) => !d.agrees_with_recommendation).length} of ${decisions.length}` : "—",
  };
}

app.get("/", (req, res) => res.redirect("/queue"));
app.get("/healthz", (req, res) => res.json({ ok: true, agents: llmConfigured(), demo: isDemo() }));

app.post("/login", (req, res) => {
  const u = flow.userById(req.body.user) ?? flow.users[0];
  res.set("Set-Cookie", `user=${u.id}; Path=/; SameSite=Lax; Max-Age=2592000`);
  back(req, res);
});

app.get("/queue", (req, res) => {
  const subs = store.listSubmissions();
  const busy = subs.some((s) => s.status === "processing");
  render(req, res, { title: "Queue", active: "queue", body: pages.queuePage({ subs, user: currentUser(req), metrics: metrics(subs) }), refresh: busy ? 8 : null });
});

app.get("/s/:id", (req, res) => {
  const sub = store.getSubmission(req.params.id);
  if (!sub) return res.status(404).send("Not found");
  const user = currentUser(req);
  const busy = sub.status === "processing" || (sub.status === "decided" && sub.decisions.at(-1)?.outcome === "decline" && !sub.broker_draft);
  render(req, res, { title: sub.extraction?.insured?.name ?? sub.ref, active: "queue", body: pages.submissionPage({ sub, user, can: flow.allowedActions(sub, user), events: store.eventsFor(sub.id) }), refresh: busy ? 6 : null });
});

app.get("/s/:id/doc/:name", (req, res) => {
  const p = flow.filePath(req.params.id, req.params.name);
  if (!p) return res.status(404).send("Not found");
  res.sendFile(p, { headers: { "Content-Disposition": `inline; filename="${path.basename(p)}"`, "X-Content-Type-Options": "nosniff" } });
});

app.post("/s/:id/edit", wrap(async (req, res) => {
  const user = currentUser(req);
  if (user.role !== "assistant") return res.status(403).send("Only assistants correct intake data");
  flow.editField(req.params.id, user, req.body.field, req.body.value, req.body.reason).catch(() => {});
  back(req, res);
}));

app.post("/s/:id/confirm", wrap(async (req, res) => {
  flow.confirmIntake(req.params.id, currentUser(req));
  back(req, res);
}));

app.post("/s/:id/send", wrap(async (req, res) => {
  flow.sendBrokerEmail(req.params.id, currentUser(req), { subject: req.body.subject, body: req.body.body });
  back(req, res);
}));

app.post("/s/:id/documents", upload.array("files"), wrap(async (req, res) => {
  const files = (req.files ?? []).map((f) => ({ name: f.originalname, buffer: f.buffer, mimetype: f.mimetype }));
  if (!files.length) throw new Error("Attach at least one file");
  flow.addDocuments(req.params.id, currentUser(req), files, req.body.note?.trim()).catch(() => {});
  back(req, res);
}));

app.post("/s/:id/decide", wrap(async (req, res) => {
  await flow.decide(req.params.id, currentUser(req), req.body);
  back(req, res);
}));

app.post("/s/:id/retry", wrap(async (req, res) => {
  flow.retry(req.params.id, currentUser(req)).catch(() => {});
  back(req, res);
}));

app.get("/new", (req, res) => render(req, res, { title: "New submission", active: "new", body: pages.newPage() }));
app.post("/new", upload.array("files"), wrap(async (req, res) => {
  const files = (req.files ?? []).map((f) => ({ name: f.originalname, buffer: f.buffer, mimetype: f.mimetype }));
  const sub = flow.ingest({ email: { from: req.body.from, to: "submissions@tarnfield.example", subject: req.body.subject, body: req.body.body }, files, brokerTier: req.body.tier, source: "upload" });
  flow.process_(sub.id).catch(() => {});
  res.redirect(303, `/s/${sub.id}`);
}));

app.get("/audit/:id", (req, res) => {
  const sub = store.getSubmission(req.params.id);
  if (!sub) return res.status(404).send("Not found");
  render(req, res, { title: `Audit ${sub.ref}`, active: "compliance", body: pages.auditPage({ sub, events: store.eventsFor(sub.id), chain: store.verifyChain() }) });
});

app.get("/api/submissions", (req, res) => res.json(store.listSubmissions()));
app.get("/api/submissions/:id", (req, res) => {
  const sub = store.getSubmission(req.params.id);
  sub ? res.json(sub) : res.status(404).json({ error: "not found" });
});
app.get("/api/submissions/:id/audit.json", (req, res) => {
  const sub = store.getSubmission(req.params.id);
  if (!sub) return res.status(404).json({ error: "not found" });
  res.set("Content-Disposition", `attachment; filename="${sub.ref}-audit.json"`).json({ submission: sub, events: store.eventsFor(sub.id), chain: store.verifyChain(), exported_at: new Date().toISOString() });
});

const evalState = { running: false, done: 0, total: 0 };
app.get("/compliance", (req, res) => {
  const subs = store.listSubmissions().sort((a, b) => b.received_at.localeCompare(a.received_at));
  const decisions = subs.flatMap((s) => s.decisions);
  render(req, res, {
    title: "Compliance",
    active: "compliance",
    refresh: evalState.running ? 10 : null,
    body: pages.compliancePage({ demo: isDemo(), chain: store.verifyChain(), versions: flow.versions(), changelog, evalRuns: store.listEvalRuns(), evalState, outbox: store.listOutbox(), stats: { decisions: decisions.length, overrides: decisions.filter((d) => !d.agrees_with_recommendation).length }, subs }),
  });
});
app.post("/compliance/evals", (req, res) => {
  if (!evalState.running && llmConfigured() && !isDemo()) {
    Object.assign(evalState, { running: true, done: 0, total: 0 });
    runEvals({ onProgress: (d, t) => Object.assign(evalState, { done: d, total: t }) })
      .then((r) => store.addEvalRun(r))
      .catch((err) => console.error("eval run failed", err))
      .finally(() => (evalState.running = false));
  }
  res.redirect(303, "/compliance");
});

app.get("/policy-system", (req, res) => render(req, res, { title: "Policy system", active: "policy", body: pages.policyPage({ records: listPolicyRecords() }) }));
app.get("/present", (req, res) => res.type("html").send(pages.deckPage({ metrics: metrics(store.listSubmissions()) })));
app.get("/about", (req, res) => render(req, res, { title: "How it works", active: "about", body: pages.aboutPage({ versions: flow.versions(), repoUrl: REPO_URL }) }));

// Stand-in policy system API: create and read records.
app.get("/stub/policy-system/api/records", (req, res) => res.json(listPolicyRecords()));
app.get("/stub/policy-system/api/records/:id", (req, res) => {
  const r = getPolicyRecord(req.params.id);
  r ? res.json(r) : res.status(404).json({ error: "not found" });
});
app.post("/stub/policy-system/api/records", (req, res) => {
  const id = `PS-X${Date.now().toString(36).toUpperCase()}`;
  res.status(201).json(putPolicyRecord({ id, status: "submission", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), created_by: "API", payload: req.body, decision: null }));
});

app.use((err, req, res, next) => {
  console.error(err);
  const user = currentUser(req);
  res.status(400).type("html").send(layout({ title: "Couldn't do that", user, users: flow.users, body: `<section class="card narrow"><h2>Couldn't do that</h2><p>${String(err.message).replace(/[<>&]/g, "")}</p><p><a href="javascript:history.back()">Go back</a></p></section>` }));
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`Submission Desk on http://localhost:${PORT} (agents ${isDemo() ? "in demo mode" : llmConfigured() ? "on" : "off: set ANTHROPIC_API_KEY"})`);
  flow.seedIfEmpty().then((seeded) => seeded || flow.resumeStuck());
});
