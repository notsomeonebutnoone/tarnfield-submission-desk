// Agent test suite. Runs the real agents on every sample submission and checks the result
// against the answer key in evals/cases.json: recommendation, authority, what is missing,
// and whether the extracted TIV matches the statement of values.
// Compliance asked how the agents are tested; this is the answer, and it runs from the UI
// (Compliance > Agent tests) or with `npm run eval`.
import fs from "node:fs";
import path from "node:path";
import { toAgentDocument } from "./docs.js";
import { runIntake } from "./agents/intake.js";
import { runAnalyst } from "./agents/analyst.js";
import { evaluate } from "./rules/appetite.js";
import { versions } from "./pipeline.js";

const MISSING_MAP = { loss_runs: (m) => m.id === "REQ-LOSS", sprinkler: (m) => /sprinkler/.test(m.detail), building_details: (m) => /construction|year built/.test(m.detail) };

export async function runEvals({ onProgress } = {}) {
  const cases = JSON.parse(fs.readFileSync(path.resolve("evals/cases.json"), "utf8"));
  const results = [];
  for (const c of cases) {
    const dir = path.resolve("samples", c.id);
    const email = JSON.parse(fs.readFileSync(path.join(dir, "email.json"), "utf8"));
    const received = new Date(Date.now() - email.receivedHoursAgo * 3600 * 1000).toISOString();
    const docs = email.attachments.map((name) => toAgentDocument({ name, buffer: fs.readFileSync(path.join(dir, name)) }));
    const started = Date.now();
    try {
      const intake = await runIntake({ email: { ...email, received }, documents: docs });
      const evaluation = evaluate(intake.output, { received, hasLossRunDoc: intake.output.documents.some((d) => d.kind === "loss_runs") });
      const analyst = await runAnalyst({ extraction: intake.output, evaluation, received, brokerTier: c.broker_tier });
      const got = {
        recommendation: analyst.output.recommendation,
        authority: evaluation.authority.role,
        tiv: evaluation.tiv,
        missing: Object.keys(MISSING_MAP).filter((k) => evaluation.missing.some(MISSING_MAP[k])),
      };
      const checks = {
        recommendation: got.recommendation === c.expected.recommendation,
        authority: got.authority === c.expected.authority,
        tiv: got.tiv === c.expected.tiv,
        missing: JSON.stringify([...got.missing].sort()) === JSON.stringify([...c.expected.missing].sort()),
      };
      results.push({ id: c.id, insured: c.insured, expected: c.expected, got, checks, pass: Object.values(checks).every(Boolean), seconds: Math.round((Date.now() - started) / 1000) });
    } catch (err) {
      results.push({ id: c.id, insured: c.insured, expected: c.expected, error: err.message, pass: false, checks: {} });
    }
    onProgress?.(results.length, cases.length);
  }
  return {
    at: new Date().toISOString(),
    versions: versions(),
    passed: results.filter((r) => r.pass).length,
    total: results.length,
    checks: ["recommendation", "authority", "tiv", "missing"].map((k) => ({ check: k, passed: results.filter((r) => r.checks?.[k]).length })),
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await runEvals({ onProgress: (i, n) => console.log(`${i}/${n}`) });
  fs.mkdirSync("evals/results", { recursive: true });
  fs.writeFileSync("evals/results/latest.json", JSON.stringify(out, null, 2));
  for (const r of out.results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id}  ${r.error ?? JSON.stringify(r.checks)}`);
  console.log(`\n${out.passed}/${out.total} cases passed`);
  process.exit(out.passed === out.total ? 0 : 1);
}
