// Runs the desk with the scripted test double instead of Claude, so the screens can be
// clicked through with no API key. Agent text is placeholder. Never used in deployment.
import { setLLM } from "../src/llm.js";
import { fakeLLM } from "../test/fake-llm.js";
setLLM(fakeLLM);
process.env.DATA_DIR ??= "var-offline";
await import("../src/server.js");
