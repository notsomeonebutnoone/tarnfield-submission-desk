// Scripted stand-in for Claude, used only by the tests and by `npm run demo:offline`.
// It answers from the sample answer key so the workflow, rules, audit log and UI can be
// tested without network access. The deployed app never uses it.
import { samples } from "../scripts/sample-data.js";
import { IntakeSchema } from "../src/agents/intake.js";
import { AnalystSchema } from "../src/agents/analyst.js";

const CLASS = {
  "323111": "CLS-PRINT", "493120": "CLS-COLDSTORE", "424990": "CLS-FIREWORKS", "811121": "CLS-AUTOBODY",
  "531120": "CLS-OFFICE", "623312": "CLS-SENIOR", "722511": "CLS-REST", "332312": "CLS-METALFAB",
};

function findSample(content) {
  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  return samples.find((s) => text.includes(s.insured.name)) ?? samples[0];
}

export function fakeIntake(s, content) {
  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const hasLossDoc = content.some((c) => c.type === "document" && /loss/i.test(c.title));
  const followUpLoss = hasLossDoc && s.id === "kestrel-auto-body";
  const losses = followUpLoss
    ? { carrier: "Bluebonnet Mutual Insurance", valuationDate: "2026-12-18", years: 5, claims: [{ date: "2024-04-22", line: "Property", type: "Hail damage to roof and customer vehicles on lot", paid: 38500, reserve: 0, status: "Closed" }] }
    : s.losses;
  const ironlineFollow = s.id === "ironline-metal-fabrication" && /Year built: 1994/.test(text);
  const out = {
    insured: { name: s.insured.name, mailing_address: s.insured.address, description_of_operations: s.insured.business, naics: s.insured.naics, years_in_business: s.insured.yearsInBusiness, annual_revenue: s.insured.revenue, employees: s.insured.employees },
    broker: { name: s.broker.name, agency: s.broker.agency, email: s.broker.email },
    coverage: { lines: s.lines, effective_date: s.effectiveDate, expiration_date: s.effectiveDate.replace(/^\d{4}/, (y) => String(+y + 1)), gl_each_occurrence: s.gl.occurrence, gl_aggregate: s.gl.aggregate, property_deductible: s.propertyDeductible, valuation: "Replacement cost" },
    classification: { class_id: CLASS[s.insured.naics] ?? "OTHER", reason: s.insured.business },
    locations: s.locations.map((l, i) => {
      const fill = ironlineFollow && i === 1 ? { construction: "Non-combustible", yearBuilt: 1994 } : {};
      const upd = ironlineFollow && i === 0 ? "Electrical 2019, roof 2008, plumbing 2017, heating 2020" : l.updates ?? null;
      return {
        location_number: i + 1, address: l.address, city: l.city, state: l.state, zip: l.zip, occupancy: l.occupancy,
        construction: fill.construction ?? l.construction, year_built: fill.yearBuilt ?? l.yearBuilt, stories: l.stories, square_feet: l.sqft,
        sprinklered: l.sprinklered ? l.sprinklered.toLowerCase() : /Pflugerville: yes/i.test(text) ? "yes" : "unknown",
        protection_class: l.protectionClass, building_value: l.building, contents_value: l.contents, bi_value: l.bi, updates: upd,
      };
    }),
    loss_history: losses
      ? { loss_runs_provided: true, carrier: losses.carrier, valuation_date: losses.valuationDate, years_covered: losses.years, claims: losses.claims.map((c) => ({ date_of_loss: c.date, line: c.line, description: c.type, paid: c.paid, reserve: c.reserve, status: c.status })) }
      : { loss_runs_provided: false, carrier: null, valuation_date: null, years_covered: null, claims: [] },
    documents: content.filter((c) => c.type === "document" || c.text?.startsWith("Attachment:")).map((c) => ({ name: c.title ?? c.text.split("\n")[0].replace("Attachment: ", ""), kind: /loss/i.test(c.title ?? "") ? "loss_runs" : /application/.test(c.title ?? "") ? "application" : "sov", summary: "Scripted" })),
    broker_statements: [],
    evidence: [{ field: "insured.name", document: "application.pdf", excerpt: s.insured.name }],
    extraction_notes: [],
  };
  return IntakeSchema.parse(out);
}

export function fakeAnalyst(payload) {
  const ev = payload.appetite;
  const rec = ev.guide_outcome;
  return AnalystSchema.parse({
    recommendation: rec,
    confidence: "high",
    headline: `${payload.extraction.insured.name}: ${rec.replace("_", " ")}`,
    summary: "Scripted analyst output for tests.",
    reasons: ev.findings.filter((f) => f.status !== "pass").map((f) => ({ text: f.text, basis: f.rule_id })),
    key_exposures: ["Scripted"],
    loss_view: "Scripted.",
    questions_for_underwriter: [],
    suggested_terms: [],
    lean_if_authorized: rec === "decline" ? "decline" : rec === "request_info" ? "unsure" : "quote",
    disagrees_with_guide: false,
    disagreement_reason: null,
  });
}

export async function fakeLLM({ agent, promptVersion, content }) {
  const run = { agent, prompt_version: promptVersion, requested_model: "scripted-test-double", served_model: "scripted-test-double", stop_reason: "end_turn", input_tokens: 0, output_tokens: 0, latency_ms: 1, started_at: new Date().toISOString() };
  if (agent === "intake") return { output: fakeIntake(findSample(content), content), run };
  if (agent === "analyst") {
    const payload = JSON.parse(content[0].text.slice(content[0].text.indexOf("{")));
    return { output: fakeAnalyst(payload), run };
  }
  if (agent === "broker_email") return { output: { subject: "Re: your submission", body: "Scripted broker email.\n\nTarnfield Underwriting" }, run };
  throw new Error(`unknown agent ${agent}`);
}
