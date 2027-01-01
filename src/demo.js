// Demo mode: runs the desk without an Anthropic API key.
//
// When DEMO_MODE=1, or no API key is set, the three agents are replaced by a stand-in that
// answers from the sample answer key (scripts/sample-data.js) and from the rule findings.
// It lets reviewers click through every screen, role, decision and audit record for free.
// Nothing here is model output: every run is labelled "demo-stand-in" in the audit record,
// and the UI shows a banner. Set ANTHROPIC_API_KEY (and leave DEMO_MODE unset) to run the
// real agents in src/agents/.
import { samples } from "../scripts/sample-data.js";
import { IntakeSchema } from "./agents/intake.js";
import { AnalystSchema } from "./agents/analyst.js";
import { BrokerEmailSchema } from "./agents/brokerRequest.js";

export const DEMO_MODEL = "demo-stand-in";

const CLASS = {
  "323111": "CLS-PRINT", "493120": "CLS-COLDSTORE", "424990": "CLS-FIREWORKS", "811121": "CLS-AUTOBODY",
  "531120": "CLS-OFFICE", "623312": "CLS-SENIOR", "722511": "CLS-REST", "332312": "CLS-METALFAB",
};

const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const short = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : `$${Math.round(n / 1e3)}K`);

const textOf = (content) => content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

export function findSample(content) {
  const text = textOf(content);
  return samples.find((s) => text.includes(s.insured.name)) ?? samples[0];
}

// Intake: the sample answer key, plus the two broker follow-ups (Kestrel loss runs,
// Ironline building details) when those documents have been added to the file.
export function demoIntake(s, content) {
  const text = textOf(content);
  const hasLossDoc = content.some((c) => c.type === "document" && /loss/i.test(c.title ?? ""));
  const followUpLoss = hasLossDoc && s.id === "kestrel-auto-body";
  const losses = followUpLoss
    ? { carrier: "Bluebonnet Mutual Insurance", valuationDate: "2026-12-18", years: 5, claims: [{ date: "2024-04-22", line: "Property", type: "Hail damage to roof and customer vehicles on lot", paid: 38500, reserve: 0, status: "Closed" }] }
    : s.losses;
  const ironlineFollow = s.id === "ironline-metal-fabrication" && /Year built: 1994/.test(text);
  const locations = s.locations.map((l, i) => {
    const fill = ironlineFollow && i === 1 ? { construction: "Non-combustible", yearBuilt: 1994 } : {};
    const upd = ironlineFollow && i === 0 ? "Electrical 2019, roof 2008, plumbing 2017, heating 2020" : l.updates ?? null;
    return {
      location_number: i + 1, address: l.address, city: l.city, state: l.state, zip: l.zip, occupancy: l.occupancy,
      construction: fill.construction ?? l.construction, year_built: fill.yearBuilt ?? l.yearBuilt, stories: l.stories, square_feet: l.sqft,
      sprinklered: l.sprinklered ? l.sprinklered.toLowerCase() : /Pflugerville: yes/i.test(text) ? "yes" : "unknown",
      protection_class: l.protectionClass, building_value: l.building, contents_value: l.contents, bi_value: l.bi, updates: upd,
    };
  });

  const evidence = [
    { field: "insured.name", document: "application.pdf", excerpt: `Applicant: ${s.insured.name}` },
    { field: "insured.description_of_operations", document: "application.pdf", excerpt: `Description of operations: ${s.insured.business}` },
    { field: "coverage.effective_date", document: "application.pdf", excerpt: `Proposed effective date: ${s.effectiveDate}` },
    { field: "coverage.gl_each_occurrence", document: "application.pdf", excerpt: `GL each occurrence: ${money(s.gl.occurrence)}` },
  ];
  locations.forEach((l, i) => {
    const row = `SOV row ${i + 1}`;
    if (l.construction) evidence.push({ field: `locations[${i}].construction`, document: "statement-of-values.xlsx", excerpt: `${row}: construction "${l.construction}"` });
    if (l.year_built) evidence.push({ field: `locations[${i}].year_built`, document: "statement-of-values.xlsx", excerpt: `${row}: year built ${l.year_built}` });
    evidence.push({ field: `locations[${i}].building_value`, document: "statement-of-values.xlsx", excerpt: `${row}: building ${money(l.building_value)}, contents ${money(l.contents_value)}, BI ${money(l.bi_value)}` });
    if (l.sprinklered !== "unknown") evidence.push({ field: `locations[${i}].sprinklered`, document: "statement-of-values.xlsx", excerpt: `${row}: sprinklered ${l.sprinklered}` });
  });
  if (losses) evidence.push({ field: "loss_history", document: "loss-runs.pdf", excerpt: `${losses.carrier} loss runs, ${losses.years} years, valued ${losses.valuationDate}` });

  const notes = [];
  locations.forEach((l) => {
    if (l.sprinklered === "unknown") notes.push(`Location ${l.location_number}: the SOV leaves sprinkler status blank.`);
    if (!l.construction) notes.push(`Location ${l.location_number}: construction type is missing from the SOV.`);
    if (!l.year_built) notes.push(`Location ${l.location_number}: year built is missing from the SOV.`);
  });
  if (!losses) notes.push("No loss runs were attached to the email.");

  const out = {
    insured: { name: s.insured.name, mailing_address: s.insured.address, description_of_operations: s.insured.business, naics: s.insured.naics, years_in_business: s.insured.yearsInBusiness, annual_revenue: s.insured.revenue, employees: s.insured.employees },
    broker: { name: s.broker.name, agency: s.broker.agency, email: s.broker.email },
    coverage: { lines: s.lines, effective_date: s.effectiveDate, expiration_date: s.effectiveDate.replace(/^\d{4}/, (y) => String(+y + 1)), gl_each_occurrence: s.gl.occurrence, gl_aggregate: s.gl.aggregate, property_deductible: s.propertyDeductible, valuation: "Replacement cost" },
    classification: { class_id: CLASS[s.insured.naics] ?? "OTHER", reason: s.insured.business },
    locations,
    loss_history: losses
      ? { loss_runs_provided: true, carrier: losses.carrier, valuation_date: losses.valuationDate, years_covered: losses.years, claims: losses.claims.map((c) => ({ date_of_loss: c.date, line: c.line, description: c.type, paid: c.paid, reserve: c.reserve, status: c.status })) }
      : { loss_runs_provided: false, carrier: null, valuation_date: null, years_covered: null, claims: [] },
    documents: content
      .filter((c) => c.type === "document" || c.text?.startsWith("Attachment:"))
      .map((c) => {
        const name = c.title ?? c.text.split("\n")[0].replace("Attachment: ", "");
        const kind = /loss/i.test(name) ? "loss_runs" : /application/i.test(name) ? "application" : "sov";
        return { name, kind, summary: kind === "loss_runs" ? "Carrier loss runs" : kind === "application" ? "Commercial application" : "Statement of values" };
      }),
    broker_statements: [],
    evidence,
    extraction_notes: notes,
  };
  return IntakeSchema.parse(out);
}

// Analyst: follows the guide outcome and writes the brief from the findings and fields.
export function demoAnalyst(payload) {
  const x = payload.extraction;
  const ev = payload.appetite;
  const rec = ev.guide_outcome;
  const name = x.insured.name;
  const states = [...new Set(x.locations.map((l) => l.state))].join(", ");
  const flagged = ev.findings.filter((f) => f.status !== "pass");
  const declined = ev.findings.filter((f) => f.status === "declined");
  const referred = ev.findings.filter((f) => f.status === "refer");
  const m = ev.loss_metrics;

  const headline = {
    quote: `${name}: in appetite, complete and within underwriter authority. Quote.`,
    decline: `${name}: outside appetite. ${declined[0]?.text ?? "Decline."}`,
    refer: `${name}: refer to ${ev.authority_required.label}. ${referred[0]?.text ?? ev.authority_required.reason}`,
    request_info: `${name}: ask the broker for ${ev.missing_information.length} item${ev.missing_information.length === 1 ? "" : "s"} before anyone decides.`,
  }[rec];

  const lossLine = !x.loss_history.loss_runs_provided
    ? "No loss runs were provided."
    : m.claims === 0
      ? `Loss runs show no claims in ${x.loss_history.years_covered} years.`
      : `${m.claims} claim${m.claims === 1 ? "" : "s"} in ${x.loss_history.years_covered} years, ${money(m.total_incurred)} incurred, largest event ${money(m.largest_loss_event)}${m.open_claims ? `, ${m.open_claims} still open` : ""}.`;

  const why = {
    quote: "Every rule passes and the file is complete, so it can be quoted today.",
    decline: `The guide excludes it: ${declined.map((f) => f.text).join(" ")}`,
    refer: `${referred.map((f) => f.text).join(" ")} ${ev.authority_required.reason}`.trim(),
    request_info: `Nobody can decide until the broker sends: ${ev.missing_information.map((i) => i.detail).join("; ")}.`,
  }[rec];

  const summary = `${name} (${x.insured.description_of_operations}), ${x.locations.length} location${x.locations.length === 1 ? "" : "s"} in ${states}, ${short(ev.tiv)} total insured value. ${lossLine} ${why}`;

  const reasons = (flagged.length ? flagged : ev.findings.slice(0, 3)).map((f) => ({ text: f.text, basis: f.rule_id }));

  const biggest = [...x.locations].sort((a, b) => b.building_value + b.contents_value + b.bi_value - (a.building_value + a.contents_value + a.bi_value))[0];
  const key_exposures = [
    `Largest location: ${biggest.address}, ${biggest.city} (${biggest.occupancy}, ${biggest.construction ?? "construction unknown"}, built ${biggest.year_built ?? "unknown"}), ${short(biggest.building_value + biggest.contents_value + biggest.bi_value)} TIV`,
    ...x.locations.filter((l) => l.sprinklered !== "yes").map((l) => `Location ${l.location_number} is ${l.sprinklered === "no" ? "not sprinklered" : "of unknown sprinkler status"}`),
    `GL ${money(x.coverage.gl_each_occurrence)} per occurrence / ${money(x.coverage.gl_aggregate)} aggregate for ${x.insured.description_of_operations.toLowerCase()}`,
  ].slice(0, 4);

  const questions = referred.map((f) => `${f.text.replace(/\.$/, "")}: acceptable at the proposed terms?`);
  const suggested_terms =
    rec === "decline" || rec === "request_info"
      ? []
      : [
          ...(x.locations.some((l) => l.year_built && l.year_built < 1980) ? ["Higher property deductible at the pre-1980 buildings"] : []),
          ...(x.locations.some((l) => l.sprinklered !== "yes") ? ["Protective safeguards condition at the unsprinklered locations"] : []),
          "Confirm the valuation basis against a recent appraisal",
        ];

  return AnalystSchema.parse({
    recommendation: rec,
    confidence: rec === "refer" ? "medium" : "high",
    headline,
    summary,
    reasons,
    key_exposures,
    loss_view: lossLine,
    questions_for_underwriter: questions,
    suggested_terms,
    lean_if_authorized: rec === "decline" ? "decline" : rec === "request_info" ? "unsure" : "quote",
    disagrees_with_guide: false,
    disagreement_reason: null,
  });
}

export function demoBrokerEmail(brief) {
  const first = brief.broker?.name?.split(" ")[0] ?? "there";
  if (brief.kind === "decline") {
    return BrokerEmailSchema.parse({
      subject: `Re: ${brief.insured}`,
      body: `Hi ${first},\n\nThanks for sending ${brief.insured} our way. We've reviewed it and it falls outside what we can write right now: ${brief.reason}\n\nWe'd be glad to look at your other accounts, and we aim to reply the same day on complete files.\n\nTarnfield Underwriting`,
    });
  }
  return BrokerEmailSchema.parse({
    subject: `Re: ${brief.insured}: a few items before we can quote`,
    body: `Hi ${first},\n\nThanks for ${brief.insured}. We're keen to look at it, and we need a few things before an underwriter can decide:\n\n${brief.items.map((i) => `- ${i}`).join("\n")}\n\nSend them over and we'll turn the file around the same day they arrive.\n\nTarnfield Underwriting`,
  });
}

export async function demoLLM({ agent, promptVersion, content }) {
  const run = { agent, prompt_version: promptVersion, requested_model: DEMO_MODEL, served_model: DEMO_MODEL, stop_reason: "end_turn", input_tokens: 0, output_tokens: 0, latency_ms: 1, started_at: new Date().toISOString(), demo: true };
  if (agent === "intake") return { output: demoIntake(findSample(content), content), run };
  if (agent === "analyst") {
    const payload = JSON.parse(content[0].text.slice(content[0].text.indexOf("{")));
    return { output: demoAnalyst(payload), run };
  }
  if (agent === "broker_email") {
    const brief = JSON.parse(content[0].text.slice(content[0].text.indexOf("{")));
    return { output: demoBrokerEmail(brief), run };
  }
  throw new Error(`unknown agent ${agent}`);
}
