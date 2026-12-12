// Run signals read from the conversation Pi is about to send. No LLM is involved.
// Pi marks a tool result isError when a command exits non-zero, so failures are visible here.

export interface Features {
  callsThisTask: number; // assistant responses since the task prompt
  consecutiveFailedTools: number; // trailing tool results that failed
  failingTestRuns: number; // failing test runs since the last passing one
  lastTestPassed: boolean; // the most recent test run passed
  maxSameFileEdits: number; // most edits to one file among the last 12 tool calls
  callsWithoutEdit: number; // responses since the last successful edit or write
  promptTokensEstimate: number; // size of the prompt about to be sent
  lastPromptTokens: number; // prompt size the provider reported on the last response (0 if none)
  editsMade: number;
  sensitiveFiles: string[]; // sensitive paths read/edited in the recent window, or edited at any time
  taskCostUsd: number; // reference cost of this task's own calls so far
}

// Minimal structural types so this file needs no Pi import (it is unit-tested on its own).
type Block = { type: string; text?: string; name?: string; id?: string; arguments?: Record<string, unknown> };
export type Msg = {
  role: string;
  content?: string | Block[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  usage?: { input: number; cacheRead: number; cacheWrite: number; output: number };
  provider?: string;
  model?: string;
};

export interface FeatureOptions {
  sensitive?: RegExp | null;
  sensitiveWindow?: number;
  ignoreReportedSize?: boolean; // after a compaction: estimate the prompt from its text, not from old usage
  priceOf?: (model: string, u: { input: number; cacheRead: number; cacheWrite: number; output: number }) => number;
}

const TEST_CMD = /\b(pytest|py\.test|tox|nox|unittest|python -m pytest|npm (run )?test|go test|cargo test|make test)\b/;
const TEST_FAIL = /(\b[1-9]\d* (failed|errors?)\b|^FAILED |\bFAILURES\b|\bERROR(S)?\b.*collect|Traceback \(most recent call last\))/m;
// Searches that find nothing exit with code 1; that is normal while exploring, not a failure.
const SEARCH_CMD = /^\s*(cd [^;&|]+(&&|;)\s*)?(grep|rg|ag|ack|find|ls|which|test|\[|git (grep|log|show|diff|status))\b/;
const TEST_PASS = /\b\d+ passed\b/;
const EDIT_TOOLS = new Set(["edit", "write"]);

function textOf(content: Msg["content"]): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content.map((b) => (b.type === "text" ? b.text ?? "" : "")).join("\n");
}

function chars(m: Msg): number {
  if (typeof m.content === "string") return m.content.length;
  let n = 0;
  for (const b of m.content ?? []) {
    if (b.text) n += b.text.length;
    if (b.arguments) n += JSON.stringify(b.arguments).length;
    if (b.type === "thinking" && (b as { thinking?: string }).thinking) n += ((b as { thinking?: string }).thinking ?? "").length;
  }
  return n;
}

export function extractFeatures(messages: readonly Msg[], charsPerToken: number, overheadTokens = 0, opt: FeatureOptions = {}): Features {
  // The task starts at the first user message (Harbor sends one instruction).
  const firstUser = messages.findIndex((m) => m.role === "user");
  const conv = firstUser >= 0 ? messages.slice(firstUser) : messages.slice();

  const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
  for (const m of conv) {
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    for (const b of m.content ?? []) if (b.type === "toolCall" && b.id) calls.set(b.id, { name: b.name ?? "", args: b.arguments ?? {} });
  }

  const results = conv.filter((m) => m.role === "toolResult");
  const isRealFailure = (r: Msg): boolean => {
    if (!r.isError) return false;
    const call = calls.get(r.toolCallId ?? "");
    if (call?.name === "bash" && SEARCH_CMD.test(String(call.args.command ?? "")) && textOf(r.content).length < 400) return false;
    return true;
  };
  let consecutiveFailedTools = 0;
  for (let k = results.length - 1; k >= 0; k--) {
    if (!results[k].isError) break;
    if (isRealFailure(results[k])) consecutiveFailedTools++;
  }

  let failingTestRuns = 0;
  let lastTestPassed = false;
  let sawTest = false;
  for (let k = results.length - 1; k >= 0; k--) {
    const r = results[k];
    const call = calls.get(r.toolCallId ?? "");
    if (!call || call.name !== "bash") continue;
    const cmd = String(call.args.command ?? "");
    if (!TEST_CMD.test(cmd)) continue;
    const out = textOf(r.content);
    const failed = r.isError === true || TEST_FAIL.test(out);
    const passed = !failed && TEST_PASS.test(out);
    if (!sawTest) {
      lastTestPassed = passed;
      sawTest = true;
    }
    if (passed) break; // count failures only since the last passing run
    if (failed) failingTestRuns++;
  }

  const recentCalls = [...calls.values()].slice(-12);
  const perFile = new Map<string, number>();
  for (const c of recentCalls) {
    if (!EDIT_TOOLS.has(c.name)) continue;
    const p = String(c.args.path ?? c.args.file_path ?? "");
    perFile.set(p, (perFile.get(p) ?? 0) + 1);
  }
  const maxSameFileEdits = perFile.size ? Math.max(...perFile.values()) : 0;

  // Sensitive paths: real file paths from read/edit/write calls (never a label).
  const sensitive = new Set<string>();
  if (opt.sensitive) {
    const win = [...calls.values()].slice(-(opt.sensitiveWindow ?? 6));
    const pathOf = (c: { args: Record<string, unknown> }) => String(c.args.path ?? c.args.file_path ?? "");
    // File paths inside shell commands too (sed -i, cat > f, python f.py): words with a / or a file extension.
    const pathsInCommand = (cmd: string) => cmd.split(/[\s'"<>|;&=()]+/).filter((w) => /[\/]|\.[a-z0-9]{1,5}$/i.test(w));
    for (const c of win) {
      const f = pathOf(c);
      if (f && opt.sensitive.test(f)) sensitive.add(f);
      if (c.name === "bash") for (const w of pathsInCommand(String(c.args.command ?? ""))) if (opt.sensitive.test(w)) sensitive.add(w);
    }
    const okIds = new Set(results.filter((r) => !r.isError).map((r) => r.toolCallId));
    for (const [id, c] of calls) {
      const f = pathOf(c);
      if (EDIT_TOOLS.has(c.name) && f && opt.sensitive.test(f) && okIds.has(id)) sensitive.add(f);
    }
  }

  let taskCostUsd = 0;
  if (opt.priceOf)
    for (const m of conv) if (m.role === "assistant" && m.usage && m.provider && m.model) taskCostUsd += opt.priceOf(`${m.provider}/${m.model}`, m.usage);

  let callsThisTask = 0;
  let callsWithoutEdit = 0;
  let editsMade = 0;
  for (const m of conv) {
    if (m.role === "assistant") {
      callsThisTask++;
      callsWithoutEdit++;
    } else if (m.role === "toolResult" && EDIT_TOOLS.has(m.toolName ?? "") && !m.isError) {
      callsWithoutEdit = 0;
      editsMade++;
    }
  }

  // Prompt size: last reported prompt plus whatever was added after it, or a character estimate.
  let lastPromptTokens = 0;
  let lastIdx = -1;
  for (let k = opt.ignoreReportedSize ? -1 : messages.length - 1; k >= 0; k--) {
    const u = messages[k].usage;
    if (messages[k].role === "assistant" && u && u.input + u.cacheRead + u.cacheWrite > 0) {
      lastPromptTokens = u.input + u.cacheRead + u.cacheWrite;
      lastIdx = k;
      break;
    }
  }
  let promptTokensEstimate: number;
  if (lastIdx >= 0) {
    let add = 0;
    for (let k = lastIdx; k < messages.length; k++) add += chars(messages[k]);
    promptTokensEstimate = lastPromptTokens + Math.ceil(add / charsPerToken);
  } else {
    let all = 0;
    for (const m of messages) all += chars(m);
    promptTokensEstimate = overheadTokens + Math.ceil(all / charsPerToken);
  }

  return {
    callsThisTask,
    consecutiveFailedTools,
    failingTestRuns,
    lastTestPassed,
    maxSameFileEdits,
    callsWithoutEdit,
    promptTokensEstimate,
    lastPromptTokens,
    editsMade,
    sensitiveFiles: [...sensitive],
    taskCostUsd,
  };
}
