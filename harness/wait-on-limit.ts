/**
 * wait-on-limit: a helper for the pinned configurations A and B. It is not part of the router.
 *
 * Why: Google answers its per-minute token limit with "You exceeded your current quota ... retry in 31s".
 * Pi 1.9.1 treats the words "quota exceeded" as final and ends the task, so a pinned run would stop on a
 * 30-second limit (seen in runs: heldout A, copier-2646, first attempt). This helper keeps the model pinned:
 * on a short-window refusal it waits the delay the provider gives (at most 90 s), then rewrites the error
 * text so Pi's own retry rule retries the same model. Every wait is written to waits.jsonl.
 * It changes nothing else: no model choice, no request change, no other error.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const SHORT_WINDOW = /per.?minute|perminute|retry (?:in|after) [\d.]+ ?s/i;
const RATE = /\b429\b|rate.?limit|quota|too many requests|resource.?exhausted/i;
const FINAL_WORDS = /insufficient_quota|out of budget|quota exceeded|exceeded your current quota|billing|monthly usage limit|available balance/gi;

export default function (pi: ExtensionAPI) {
  const dir = process.env.COPPERLINE_TRACE_DIR || "/tmp/copperline-trace";
  let log = (_: object) => {};
  try {
    mkdirSync(dir, { recursive: true });
    log = (r: object) => appendFileSync(join(dir, "waits.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...r }) + "\n");
  } catch { /* logging is best effort */ }
  log({ kind: "start", helper: "wait-on-limit", version: "1.0.0" });

  pi.on("message_end", async (event) => {
    const m = event.message as { role: string; stopReason?: string; errorMessage?: string; provider?: string; model?: string };
    if (m.role !== "assistant" || m.stopReason !== "error" || !m.errorMessage) return undefined;
    const err = m.errorMessage;
    if (!RATE.test(err) || !SHORT_WINDOW.test(err)) return undefined;
    const said = /retry (?:in|after) ([\d.]+) ?s/i.exec(err);
    const secs = Math.min(90, said ? Math.ceil(Number(said[1])) + 2 : 60);
    log({ kind: "wait", model: `${m.provider}/${m.model}`, waitSeconds: secs, original: err.slice(0, 600) });
    await new Promise((r) => setTimeout(r, secs * 1000));
    return { message: { ...(event.message as object), errorMessage: `rate limit (per minute), waited ${secs}s: ${err.replace(FINAL_WORDS, "limit").slice(0, 500)}` } as never };
  });
}
