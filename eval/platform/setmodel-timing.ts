// Platform test: does pi.setModel() take effect at the very next LLM call?
// Starts on model A. When the first tool result arrives (between call 1 and call 2), it calls
// pi.setModel(B) and records the moment. Every assistant message then records which model answered.
// Pass if call 1 was answered by A and call 2 by B.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export default function (pi: ExtensionAPI) {
  const dir = process.env.COPPERLINE_TRACE_DIR ?? ".copperline";
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "setmodel-timing.jsonl");
  const log = (o: Record<string, unknown>) => appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  const target = (process.env.SWITCH_TO ?? "google/gemini-3.5-flash-lite").split("/");
  let calls = 0;
  let switched = false;

  pi.on("before_provider_request", async (event, ctx) => {
    const payloadModel = (event.payload as { model?: unknown } | null)?.model ?? null;
    log({ event: "before_provider_request", callAboutToBeSent: calls + 1, selectedModel: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null, payloadModel });
  });
  pi.on("message_end", async (event) => {
    const m = event.message as unknown as { role: string; provider: string; model: string };
    if (m.role !== "assistant") return;
    calls++;
    log({ event: "assistant_message", call: calls, answeredBy: `${m.provider}/${m.model}` });
  });
  pi.on("tool_result", async (_event, ctx) => {
    if (switched) return;
    switched = true;
    const model = ctx.modelRegistry.find(target[0], target.slice(1).join("/"));
    const ok = model ? await pi.setModel(model) : false;
    log({ event: "setModel", afterCall: calls, to: target.join("/"), accepted: ok, expectNextCallOn: target.join("/") });
  });
}
