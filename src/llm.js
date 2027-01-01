// One place where the agents call Claude. Every call is recorded (agent, prompt version,
// model that served it, tokens, time) so the audit trail can show exactly what produced
// each recommendation.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

export const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-6";
const EFFORT = process.env.AGENT_EFFORT || "medium";

let client;
function getClient() {
  client ??= new Anthropic({ maxRetries: 3 });
  return client;
}

export class AgentError extends Error {
  constructor(message, run) {
    super(message);
    this.run = run;
  }
}

// Tests swap this out for a scripted fake; production uses callClaude.
let impl = callClaude;
let demo = false;
export function setLLM(fn, opts = {}) {
  impl = fn ?? callClaude;
  demo = Boolean(opts.demo);
}

// Demo mode: no API key, or DEMO_MODE=1. The server then swaps in src/demo.js.
export function demoRequested() {
  return process.env.DEMO_MODE === "1" || !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
export function isDemo() {
  return demo;
}

export function llmConfigured() {
  return impl !== callClaude || Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

/**
 * @param {object} p
 * @param {string} p.agent           agent name, e.g. "intake"
 * @param {string} p.promptVersion   bumped whenever the prompt or schema changes
 * @param {string} p.system
 * @param {Array}  p.content         user content blocks (text and PDF documents)
 * @param {import("zod").ZodType} p.schema
 */
export async function runAgent(p) {
  return impl(p);
}

async function callClaude({ agent, promptVersion, system, content, schema, maxTokens = 16000 }) {
  const started = Date.now();
  const run = { agent, prompt_version: promptVersion, requested_model: MODEL, effort: EFFORT, started_at: new Date(started).toISOString() };
  for (let attempt = 1; attempt <= 2; attempt++) {
    let res;
    try {
      res = await getClient().beta.messages.parse({
        model: MODEL,
        max_tokens: maxTokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system,
        messages: [{ role: "user", content }],
        output_config: { effort: EFFORT, format: betaZodOutputFormat(schema) },
      });
    } catch (err) {
      // A schema mismatch the SDK caught while parsing: worth one more try.
      if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError) && attempt === 1) continue;
      throw new AgentError(`${agent} agent call failed: ${err.message}`, { ...run, error: err.message, latency_ms: Date.now() - started });
    }
    Object.assign(run, {
      served_model: res.model,
      stop_reason: res.stop_reason,
      input_tokens: res.usage?.input_tokens,
      output_tokens: res.usage?.output_tokens,
      latency_ms: Date.now() - started,
      attempts: attempt,
    });
    if (res.stop_reason === "schema_enforcement_failed" && attempt === 1) continue;
    if (res.stop_reason !== "end_turn" || !res.parsed_output) {
      const why = res.stop_reason === "refusal" ? `declined by safety checks (${res.stop_details?.category ?? "no category"})` : `stopped with ${res.stop_reason}`;
      throw new AgentError(`${agent} agent ${why}`, run);
    }
    return { output: res.parsed_output, run };
  }
  throw new AgentError(`${agent} agent could not produce valid output`, run);
}
