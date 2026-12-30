import { test } from "node:test";
import assert from "node:assert/strict";
import { samples } from "../scripts/sample-data.js";
import { evaluate } from "../src/rules/appetite.js";
import { fakeIntake } from "./fake-llm.js";

// The appetite rules must land every sample on its answer-key outcome when the extraction
// is correct. If these fail, the bug is in the rules, not the agents.
const content = (s) => [
  { type: "text", text: s.insured.name },
  { type: "document", title: "application.pdf" },
  ...(s.include.lossRuns ? [{ type: "document", title: "loss-runs.pdf" }] : []),
];

for (const s of samples) {
  test(`${s.id}: guide outcome ${s.expected.recommendation}, authority ${s.expected.authority}`, () => {
    const x = fakeIntake(s, content(s));
    const ev = evaluate(x, { received: new Date().toISOString(), hasLossRunDoc: s.include.lossRuns });
    assert.equal(ev.tiv, s.expected.tiv);
    assert.equal(ev.guide_outcome, s.expected.recommendation, JSON.stringify(ev.findings.filter((f) => f.status !== "pass")));
    assert.equal(ev.authority.role, s.expected.authority);
  });
}

test("loss runs valued more than 90 days before receipt are flagged", () => {
  const s = samples[0];
  const x = fakeIntake(s, content(s));
  x.loss_history.valuation_date = "2026-01-01";
  const ev = evaluate(x, { received: "2026-12-30T00:00:00Z", hasLossRunDoc: true });
  assert.ok(ev.missing.some((m) => m.id === "REQ-LOSS" && /90 days/.test(m.detail)));
});

test("Texas Tier 1 coastal ZIPs are declined", () => {
  const s = samples.find((x) => x.id === "kestrel-auto-body");
  const x = fakeIntake(s, content(s));
  x.locations[0].zip = "77550";
  const ev = evaluate(x, { received: new Date().toISOString(), hasLossRunDoc: false });
  assert.ok(ev.findings.some((f) => f.rule_id === "TER-TX1" && f.status === "declined"));
});

test("a single event split across lines counts once toward the large-loss rule", () => {
  const s = samples.find((x) => x.id === "harbor-ridge-cold-storage");
  const x = fakeIntake(s, content(s));
  const ev = evaluate(x, { received: new Date().toISOString(), hasLossRunDoc: true });
  assert.equal(ev.metrics.largest_loss_event, 286000 + 41000 + 35000);
});
