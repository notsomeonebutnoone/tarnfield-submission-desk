// Broker follow-up agent: drafts the email asking the broker for what is missing, or the
// decline note once an underwriter has declined. An assistant reviews and sends it.
import { z } from "zod";
import { runAgent } from "../llm.js";

export const PROMPT_VERSION = "broker-v2";

export const BrokerEmailSchema = z.object({
  subject: z.string(),
  body: z.string().describe("Plain text email body, signed 'Tarnfield Underwriting'"),
});

const SYSTEM = `You write emails from Tarnfield Commercial Insurance underwriting to independent brokers.

Brokers send the same account to several insurers, so a fast, specific reply wins business. Write the way a good underwriting assistant would: short, warm, specific, no jargon the broker would not use, no filler.

- For missing information: list each item as a short dash line, say exactly which location or document it relates to, and say that Tarnfield will turn the file around the same day it arrives.
- For a decline: thank them, give the reason in plain words without quoting internal rule ids, and leave the door open for other accounts. Keep it under 120 words.
- Never promise a quote, price or terms. Never invent facts that are not in the input.
- Sign off as "Tarnfield Underwriting".`;

export async function runBrokerEmail({ kind, broker, insured, items, reason }) {
  const brief = { kind, broker, insured, items, reason };
  return runAgent({
    agent: "broker_email",
    promptVersion: PROMPT_VERSION,
    system: SYSTEM,
    content: [{ type: "text", text: `Draft this email.\n${JSON.stringify(brief, null, 2)}` }],
    schema: BrokerEmailSchema,
    maxTokens: 4000,
  });
}
