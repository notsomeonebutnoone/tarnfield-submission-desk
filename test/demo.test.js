// Demo mode must walk every sample down the same path the labelled cases expect, and must
// say in the audit record that the output came from the stand-in, not a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "desk-demo-"));
const { setLLM, isDemo } = await import("../src/llm.js");
const { demoLLM, DEMO_MODEL } = await import("../src/demo.js");
const flow = await import("../src/pipeline.js");
const store = await import("../src/store.js");
setLLM(demoLLM, { demo: true });
const cases = JSON.parse(fs.readFileSync("evals/cases.json", "utf8"));

test("demo mode reaches the expected recommendation for every labelled sample", async () => {
  assert.ok(isDemo());
  for (const c of cases) {
    const dir = path.resolve("samples", c.id);
    const email = JSON.parse(fs.readFileSync(path.join(dir, "email.json"), "utf8"));
    const files = email.attachments.map((name) => ({ name, buffer: fs.readFileSync(path.join(dir, name)) }));
    const sub = flow.ingest({ email, files, brokerTier: c.broker_tier, source: `sample:${c.id}` });
    await flow.process_(sub.id);
    const s = store.getSubmission(sub.id);
    assert.equal(s.analysis.recommendation, c.expected.recommendation, c.id);
    assert.equal(s.evaluation.tiv, c.expected.tiv, c.id);
    assert.ok(s.agent_runs.every((r) => r.served_model === DEMO_MODEL), c.id);
    if (s.evaluation.missing.length) assert.match(s.broker_draft.body, /^- /m, c.id);
  }
  assert.equal(flow.versions().model, DEMO_MODEL);
});
