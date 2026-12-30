// Intake agent: reads the broker's email and every attachment and fills in the fields an
// underwriting assistant keys into the policy system today, citing where each one came from.
import { z } from "zod";
import { runAgent } from "../llm.js";
import { guide } from "../rules/appetite.js";

export const PROMPT_VERSION = "intake-v3";

const n = (t) => t.nullable();
const classIds = [...guide.classes.map((c) => c.id), "OTHER"];

export const IntakeSchema = z.object({
  insured: z.object({
    name: n(z.string()),
    mailing_address: n(z.string()),
    description_of_operations: n(z.string()),
    naics: n(z.string()),
    years_in_business: n(z.number()),
    annual_revenue: n(z.number()),
    employees: n(z.number()),
  }),
  broker: z.object({ name: n(z.string()), agency: n(z.string()), email: n(z.string()) }),
  coverage: z.object({
    lines: z.array(z.string()),
    effective_date: n(z.string()).describe("YYYY-MM-DD"),
    expiration_date: n(z.string()).describe("YYYY-MM-DD"),
    gl_each_occurrence: n(z.number()),
    gl_aggregate: n(z.number()),
    property_deductible: n(z.number()),
    valuation: n(z.string()),
  }),
  classification: z.object({
    class_id: z.enum(classIds),
    reason: z.string().describe("One sentence on why this class fits, quoting the operations description."),
  }),
  locations: z.array(
    z.object({
      location_number: z.number(),
      address: n(z.string()),
      city: n(z.string()),
      state: n(z.string()).describe("Two-letter US state code"),
      zip: n(z.string()),
      occupancy: n(z.string()),
      construction: n(z.string()),
      year_built: n(z.number()),
      stories: n(z.number()),
      square_feet: n(z.number()),
      sprinklered: z.enum(["yes", "no", "unknown"]),
      protection_class: n(z.number()),
      building_value: n(z.number()),
      contents_value: n(z.number()),
      bi_value: n(z.number()),
      updates: n(z.string()).describe("Building system updates exactly as listed, e.g. 'Electrical 2019, roof 2008'"),
    }),
  ),
  loss_history: z.object({
    loss_runs_provided: z.boolean().describe("True only if a carrier loss run document is attached"),
    carrier: n(z.string()),
    valuation_date: n(z.string()).describe("YYYY-MM-DD"),
    years_covered: n(z.number()),
    claims: z.array(
      z.object({
        date_of_loss: n(z.string()),
        line: z.string(),
        description: z.string(),
        paid: n(z.number()),
        reserve: n(z.number()),
        status: z.string(),
      }),
    ),
  }),
  documents: z.array(z.object({ name: z.string(), kind: z.enum(["email", "application", "sov", "loss_runs", "other"]), summary: z.string() })),
  broker_statements: z
    .array(z.object({ statement: z.string(), supported_by_documents: z.boolean() }))
    .describe("Claims the broker makes in the covering note that matter for underwriting, and whether an attachment backs them up"),
  evidence: z
    .array(z.object({ field: z.string(), document: z.string(), excerpt: z.string() }))
    .describe("Where each key field came from. Use field paths like 'locations[2].year_built'."),
  extraction_notes: z.array(z.string()).describe("Conflicts between documents, totals that don't add up, unreadable pages. Empty if none."),
});

const SYSTEM = `You are the intake agent for Tarnfield Commercial Insurance, which writes property and general liability for mid-sized US businesses through independent brokers.

Underwriting assistants currently read each broker submission and key it into the policy system. You do that reading. A person checks your work and an underwriter makes every decision, so accuracy matters more than completeness.

Rules:
- Extract only what the documents say. If a value is not in any document, use null (or "unknown" for sprinklers). Never estimate, default or infer a value.
- Values are whole US dollars. Dates are YYYY-MM-DD.
- Take location details from the statement of values when it has them; note it in extraction_notes if the application disagrees.
- A broker saying something in the email ("loss runs to follow", "fully remediated") is a broker statement, not evidence. Record it under broker_statements.
- loss_runs_provided is true only when a carrier loss run document is attached.
- Pick class_id from this list, or OTHER if none fits:
${guide.classes.map((c) => `  ${c.id}: ${c.label}`).join("\n")}
- In evidence, cite the document name and a short verbatim excerpt for: the insured name, effective date, requested limits, each location's construction, year built, sprinkler status and values, and the loss run valuation date and claims.`;

export async function runIntake({ email, documents }) {
  const content = [];
  content.push({
    type: "text",
    text: `Broker email\nFrom: ${email.from}\nTo: ${email.to}\nSubject: ${email.subject}\nReceived: ${email.received}\nAttachments: ${documents.map((d) => d.name).join(", ") || "none"}\n\n${email.body}`,
  });
  for (const d of documents) {
    if (d.kind === "pdf") content.push({ type: "document", title: d.name, source: { type: "base64", media_type: "application/pdf", data: d.base64 } });
    else content.push({ type: "text", text: `Attachment: ${d.name}\n${d.text}` });
  }
  content.push({ type: "text", text: "Extract this submission." });
  return runAgent({ agent: "intake", promptVersion: PROMPT_VERSION, system: SYSTEM, content, schema: IntakeSchema });
}
