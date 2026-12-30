// Underwriting analyst agent: turns the extraction and the appetite findings into a one-page
// brief and a recommendation. It recommends; it never decides. The underwriter decides.
import { z } from "zod";
import { runAgent } from "../llm.js";
import { guide } from "../rules/appetite.js";

export const PROMPT_VERSION = "analyst-v4";

export const AnalystSchema = z.object({
  recommendation: z.enum(["quote", "decline", "refer", "request_info"]),
  confidence: z.enum(["high", "medium", "low"]),
  headline: z.string().describe("One line an underwriter can read in five seconds"),
  summary: z.string().describe("Three or four sentences: who the insured is, the exposure, and why you recommend what you do"),
  reasons: z
    .array(z.object({ text: z.string(), basis: z.string().describe("A rule id from the findings, or a field path from the extraction") }))
    .describe("Each reason must point at a finding or a field"),
  key_exposures: z.array(z.string()),
  loss_view: z.string().describe("What the loss history says, in two sentences at most"),
  questions_for_underwriter: z.array(z.string()).describe("Judgement calls you are leaving to the underwriter"),
  suggested_terms: z.array(z.string()).describe("Deductibles, exclusions or conditions to consider if quoting. Empty if declining."),
  lean_if_authorized: z
    .enum(["quote", "decline", "unsure"])
    .describe("If you recommend refer: which way the evidence leans for the person with enough authority. Otherwise repeat quote or decline, or unsure for request_info"),
  disagrees_with_guide: z.boolean().describe("True if your recommendation differs from the guide outcome you were given"),
  disagreement_reason: z.string().nullable(),
});

const SYSTEM = `You are the underwriting analyst agent at Tarnfield Commercial Insurance. You prepare each broker submission so an underwriter can make a quote, decline or refer decision in minutes instead of an hour.

You will get the extracted submission, deterministic findings from appetite guide ${guide.version}, the authority required, and the guide outcome those rules produce.

How to recommend:
- decline: any finding with status "declined". Say which rule.
- request_info: required information is missing. Name exactly what is missing. This comes before refer, because nobody can decide on an incomplete file.
- refer: any "refer" finding, or the TIV is above underwriter authority. Name who it goes to and why.
- quote: in appetite, complete, within underwriter authority.
- When you recommend refer, also say in lean_if_authorized which way the file leans for the senior underwriter or CUO who receives it, and why, in the summary.
- Follow the guide outcome unless the documents give a concrete reason not to. If you differ, set disagrees_with_guide and explain. Never hide a finding.
- Treat broker statements that no document supports as unverified.
- Write for an experienced commercial underwriter: plain, specific, numbers with $ and commas. No filler, no hedging words, no markdown.
- You do not make the decision and must not write as if a decision has been made.`;

export async function runAnalyst({ extraction, evaluation, received, brokerTier }) {
  const payload = {
    received,
    broker_tier: brokerTier,
    extraction,
    appetite: {
      guide_version: evaluation.guide_version,
      tiv: evaluation.tiv,
      appetite: evaluation.appetite,
      findings: evaluation.findings,
      missing_information: evaluation.missing,
      authority_required: evaluation.authority,
      loss_metrics: evaluation.metrics,
      guide_outcome: evaluation.guide_outcome,
    },
  };
  return runAgent({
    agent: "analyst",
    promptVersion: PROMPT_VERSION,
    system: SYSTEM,
    content: [{ type: "text", text: `Prepare this submission for the underwriter.\n\n${JSON.stringify(payload, null, 2)}` }],
    schema: AnalystSchema,
    maxTokens: 8000,
  });
}
