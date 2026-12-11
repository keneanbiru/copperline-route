// Level 2 routing: run a sub-task in a fresh Pi process with a written spec.
// The child has its own context, so every model starts with a cold cache: a free moment to switch.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UsageLike } from "./trace.ts";

export interface SubtaskSpec {
  kind: "explore" | "verify" | "implement";
  goal: string;
  context: string;
  files: string[];
  done_when: string;
}

export interface SubtaskResult {
  ok: boolean;
  text: string;
  calls: { model: string; usage: UsageLike; durationMs: number | null; error: string | null }[];
  exitCode: number | null;
  specPath: string;
}

export function writeSpec(dir: string, id: string, s: SubtaskSpec, model: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.md`);
  const body = [
    `# Sub-task ${id} (${s.kind})`,
    "",
    `Model chosen by policy: ${model}`,
    "",
    "## Goal",
    s.goal,
    "",
    "## What the parent already knows",
    s.context || "(nothing)",
    "",
    "## Files",
    ...(s.files.length ? s.files.map((f) => `- ${f}`) : ["(none named)"]),
    "",
    "## Done when",
    s.done_when,
    "",
    "## Rules",
    "- You are working for another agent. Keep your final answer short and factual: what you found or changed, with file paths and line numbers.",
    s.kind === "implement" ? "- You may edit files to reach the goal." : "- Do not edit any files. Read and run commands only.",
    "",
  ].join("\n");
  writeFileSync(path, body);
  return path;
}

/** Spawn the same Pi binary in JSON mode, without extensions or a session, and collect usage per response. */
export function runChild(model: string, thinking: string, s: SubtaskSpec, specPath: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<SubtaskResult> {
  const slash = model.indexOf("/");
  const provider = model.slice(0, slash);
  const id = model.slice(slash + 1);
  const tools = s.kind === "implement" ? "read,bash,edit,write" : "read,bash";
  const args = [process.argv[1], "--mode", "json", "-p", "--no-session", "--no-extensions", "--no-skills", "--provider", provider, "--model", id, "--thinking", thinking, "--tools", tools, "--append-system-prompt", specPath, `Do the sub-task described in your system prompt. Goal: ${s.goal}`];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    const calls: SubtaskResult["calls"] = [];
    let text = "";
    let buf = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    signal?.addEventListener("abort", () => child.kill("SIGTERM"));
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        try {
          const ev = JSON.parse(line);
          const m = ev.type === "message_end" ? ev.message : null;
          if (m && m.role === "assistant") {
            const u = m.usage ?? {};
            calls.push({ model: `${m.provider}/${m.model}`, usage: { input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0 }, durationMs: m.durationMs ?? null, error: m.errorMessage ?? null });
            const t = (m.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n");
            if (t.trim()) text = t;
          }
        } catch {
          // not a JSON event line
        }
      }
    });
    child.stderr.on("data", () => {});
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, text: `(the sub-task could not start: ${err.message})`, calls, exitCode: null, specPath });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && text.length > 0, text: text || "(the sub-task produced no answer)", calls, exitCode: code, specPath });
    });
  });
}
