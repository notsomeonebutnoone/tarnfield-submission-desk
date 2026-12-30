import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "desk-"));
const { setLLM } = await import("../src/llm.js");
const { fakeLLM } = await import("./fake-llm.js");
const flow = await import("../src/pipeline.js");
const store = await import("../src/store.js");
setLLM(fakeLLM);

function load(id) {
  const dir = path.resolve("samples", id);
  const email = JSON.parse(fs.readFileSync(path.join(dir, "email.json"), "utf8"));
  const files = email.attachments.map((name) => ({ name, buffer: fs.readFileSync(path.join(dir, name)) }));
  return flow.ingest({ email, files, brokerTier: "preferred", source: `sample:${id}` });
}
const priya = flow.userById("priya"), marcus = flow.userById("marcus"), elena = flow.userById("elena");

test("a clean submission goes from inbox to a recorded quote decision", async () => {
  const sub = load("delmar-print-works");
  await flow.process_(sub.id);
  assert.equal(store.getSubmission(sub.id).status, "intake_review");
  const rec = flow.confirmIntake(sub.id, priya);
  assert.equal(store.getSubmission(sub.id).status, "ready");
  await flow.decide(sub.id, marcus, { outcome: "quote", rationale: "Clean losses, well protected printing risk in Ohio." });
  const done = store.getSubmission(sub.id);
  assert.equal(done.status, "decided");
  assert.equal(done.decisions[0].by, "Marcus Lee");
  assert.equal(store.getPolicyRecord(rec.id).status, "quote_in_progress");
  const actions = store.eventsFor(sub.id).map((e) => e.action);
  for (const a of ["submission.received", "agent.intake.completed", "rules.evaluated", "agent.analyst.completed", "intake.confirmed", "decision.quote"]) assert.ok(actions.includes(a), a);
  assert.ok(store.verifyChain().ok);
});

test("an underwriter cannot quote above their authority, and refers up instead", async () => {
  const sub = load("harbor-ridge-cold-storage");
  await flow.process_(sub.id);
  flow.confirmIntake(sub.id, priya);
  await assert.rejects(flow.decide(sub.id, marcus, { outcome: "quote", rationale: "Trying to quote above my authority." }));
  await flow.decide(sub.id, marcus, { outcome: "refer", refer_to: "senior", rationale: "Ammonia loss and TIV over $10M, needs senior review." });
  assert.equal(store.getSubmission(sub.id).assigned_role, "senior");
  await flow.decide(sub.id, elena, { outcome: "decline", rationale: "Ammonia exposure is outside what I want to write this quarter.", override_reason: "Analyst leans quote; I weigh the open GL claim more heavily." });
  const d = store.getSubmission(sub.id).decisions.at(-1);
  assert.equal(d.recommendation, "quote", "senior sees the analyst's lean, not 'refer' again");
  assert.equal(d.agrees_with_recommendation, false);
  assert.match(d.override_reason, /open GL claim/);
});

test("a decision that differs from the agent needs its own reason", async () => {
  const sub = load("gulf-breeze-restaurant-group");
  await flow.process_(sub.id);
  flow.confirmIntake(sub.id, priya);
  await assert.rejects(flow.decide(sub.id, marcus, { outcome: "refer", refer_to: "senior", rationale: "Want a second opinion on this." }), /differs/);
});

test("missing loss runs produce a broker request, and the follow-up clears it", async () => {
  const sub = load("kestrel-auto-body");
  await flow.process_(sub.id);
  let s = store.getSubmission(sub.id);
  assert.equal(s.analysis.recommendation, "request_info");
  assert.ok(s.broker_draft);
  flow.sendBrokerEmail(sub.id, priya, { subject: s.broker_draft.subject, body: s.broker_draft.body });
  assert.equal(store.getSubmission(sub.id).status, "awaiting_broker");
  const pdf = fs.readFileSync(path.resolve("samples/_followups/kestrel-loss-runs.pdf"));
  await flow.addDocuments(sub.id, priya, [{ name: "loss-runs.pdf", buffer: pdf }], "Sprinklers at Pflugerville: yes");
  s = store.getSubmission(sub.id);
  assert.equal(s.evaluation.complete, true, JSON.stringify(s.evaluation.missing));
  assert.equal(s.analysis.recommendation, "quote");
});

test("a correction by an assistant is logged with before and after values", async () => {
  const sub = load("ironline-metal-fabrication");
  await flow.process_(sub.id);
  await flow.editField(sub.id, priya, "locations[1].year_built", "1994", "Broker confirmed by phone");
  const e = store.eventsFor(sub.id).find((x) => x.action === "extraction.corrected");
  assert.equal(e.detail.from, null);
  assert.equal(e.detail.to, 1994);
  assert.equal(store.getSubmission(sub.id).extraction.locations[1].year_built, 1994);
});

test("an assistant's correction survives the agents re-reading the file", async () => {
  const sub = load("kestrel-auto-body");
  await flow.process_(sub.id);
  await flow.editField(sub.id, priya, "locations[1].sprinklered", "yes", "Broker confirmed by phone");
  const pdf = fs.readFileSync(path.resolve("samples/_followups/kestrel-loss-runs.pdf"));
  await flow.addDocuments(sub.id, priya, [{ name: "loss-runs.pdf", buffer: pdf }]);
  const s = store.getSubmission(sub.id);
  assert.equal(s.extraction.locations[1].sprinklered, "yes");
  assert.equal(s.edits.length, 1);
  assert.equal(s.evaluation.complete, true);
});

test("quoting is blocked while required information is missing", async () => {
  const sub = load("ironline-metal-fabrication");
  await flow.process_(sub.id);
  flow.confirmIntake(sub.id, priya);
  const can = flow.allowedActions(store.getSubmission(sub.id), elena);
  assert.equal(can.quote, false);
  assert.match(can.quoteWhy, /missing/);
});
