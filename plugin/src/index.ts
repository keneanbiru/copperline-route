// copperline-route: a Pi extension that routes every LLM call (level 1) and sub-task (level 2)
// to a model and thinking level, prices each switch first, and records every decision.
//
// Use: pi -e plugin/src/index.ts --provider copperline --model auto
// Off: /route off, or pi --route-off, or COPPERLINE_ROUTING=off  (pins the strong model)
import type { ExtensionAPI, ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent";
import { explainDecision, type DecisionView } from "./explain.ts";
import { Type } from "typebox";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Router, validatePolicy, type Policy, type RouterState } from "./router.ts";
import { cacheKey, callCost, usageCost, type PriceTable } from "./estimator.ts";
import { Trace } from "./trace.ts";
import { runChild, writeSpec, type SubtaskSpec } from "./subtask.ts";
import type { Msg } from "./signals.ts";

export const PLUGIN_VERSION = "1.1.1";

type ModelRef = { provider: string; id: string };
const keyOf = (m: ModelRef) => `${m.provider}/${m.id}`;

function splitKey(k: string): [string, string] {
  const i = k.indexOf("/");
  return [k.slice(0, i), k.slice(i + 1)];
}

export default function copperlineRoute(pi: ExtensionAPI) {
  const home = process.env.COPPERLINE_HOME ?? resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const policyPath = process.env.COPPERLINE_POLICY ?? join(home, "policy/policy.json");
  const pricesPath = process.env.COPPERLINE_PRICES ?? join(home, "prices/prices.json");
  const policy = JSON.parse(readFileSync(policyPath, "utf8")) as Policy;
  const priceFile = JSON.parse(readFileSync(pricesPath, "utf8"));
  const prices = priceFile.models as PriceTable;
  const problems = validatePolicy(policy, prices);
  if (problems.length) throw new Error(`copperline-route: invalid policy ${policyPath}: ${problems.join("; ")}`);
  const router = new Router(policy, prices, process.env.COPPERLINE_ENGINE || undefined);
  const runId = process.env.COPPERLINE_RUN_ID ?? new Date().toISOString().replace(/[:.]/g, "-");
  const traceDir = process.env.COPPERLINE_TRACE_DIR ?? join(process.cwd(), ".copperline");
  let trace: Trace;
  let traceNote: string | null = null;
  try {
    trace = new Trace(traceDir, runId);
  } catch (e) {
    traceNote = `trace dir ${traceDir} not writable (${(e as Error).message}); using /tmp/copperline-trace`;
    trace = new Trace("/tmp/copperline-trace", runId);
  }

  let off = process.env.COPPERLINE_ROUTING === "off";
  let pending: { id: string; model: string; thinking: string; estimateUsd: number | null; level: "call"; startedMs: number } | null = null;
  let lastDecision: Record<string, unknown> | null = null;
  const recent: DecisionView[] = []; // the latest decisions, for /route why
  let callNo = 0; // level-1 calls only (sub-tasks are numbered separately)

  pi.registerFlag("route-off", { type: "boolean", default: false, description: "copperline-route: switch routing off and pin the strong model" });
  const routingOff = () => off || pi.getFlag("route-off") === true;
  const overhead = (ctx: ExtensionContext): number => {
    try {
      return Math.ceil(ctx.getSystemPrompt().length / policy.estimate.chars_per_token) + pi.getActiveTools().length * policy.estimate.tool_definition_tokens_each;
    } catch {
      return 0;
    }
  };

  trace.write("start", {
    plugin: "copperline-route",
    pluginVersion: PLUGIN_VERSION,
    policyVersion: policy.version,
    pricesVersion: priceFile.version,
    pricesChecked: priceFile.checked,
    engine: router.engine.name,
    routingOff: off,
    pool: Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, { tier: v.tier, host: v.host, input: v.input, output: v.output }])),
    node: process.versions.node,
    piCli: process.argv[1] ?? null,
    traceDir: trace.dir,
    traceNote,
  });

  pi.registerVirtualModel<RouterState>({
    provider: "copperline",
    id: "auto",
    name: "Copperline auto router",
    thinkingLevels: ["medium"],
    contextWindow: 262_144,
    maxTokens: 65_536,
    route(request, ctx) {
      try {
        return routeOnce(request, ctx);
      } catch (e) {
        // A bug in the router must not stop the run: log it and use the first pool model that has a key.
        const available = ctx.modelRegistry.getAvailable();
        const pool = policy.rungs.flatMap((r) => r.models);
        const pick = [policy.pinned_model_when_off, ...pool].map((k) => available.find((m) => keyOf(m) === k)).find((m) => m) ?? available[0];
        trace.write("event", { event: "router_error", error: String((e as Error)?.stack ?? e).slice(0, 2000), fallback: pick ? keyOf(pick) : null });
        if (!pick) throw e;
        pending = null;
        return { model: pick, thinkingLevel: "medium" as never, state: undefined };
      }
    },
  });

  function routeOnce(request: ModelRouteRequest<RouterState>, ctx: ExtensionContext) {
      const available = new Set(ctx.modelRegistry.getAvailable().map((m) => keyOf(m)));
      const now = Date.now();
      const d = router.route({
        reason: request.reason,
        messages: request.messages as unknown as readonly Msg[],
        state: request.state,
        previousModel: request.previous ? keyOf(request.previous.model) : null,
        failedModel: request.failed ? keyOf(request.failed.model) : null,
        failedError: request.failed ? `${request.failed.message.errorMessage ?? ""} ${request.failed.message.stopReason ?? ""}` : null,
        nowMs: now,
        routingOff: routingOff(),
        available: (m) => available.has(m),
        overheadTokens: overhead(ctx),
      });
      const [prov, id] = splitKey(d.model);
      const model = ctx.modelRegistry.find(prov, id);
      if (!model) throw new Error(`copperline-route: ${d.model} is not in Pi's model catalog`);
      const effort = d.rules.some((r) => r.startsWith("EFFORT"));
      trace.decisions++;
      if (d.switched || effort) trace.switches++;
      const rec = {
        level: "call",
        call: ++callNo,
        reason: d.reason,
        from: d.from,
        to: d.model,
        thinking: d.thinking,
        rung: d.rung,
        switched: d.switched,
        effortChange: effort,
        engine: d.engine,
        policyRules: d.rules,
        signals: d.features,
        estimate: d.estimate,
        state: { rung: d.state.rung, routedCalls: d.state.routedCalls, strongCalls: d.state.strongCalls, switches: d.state.switches, callsSinceSwitch: d.state.callsSinceSwitch },
        routingOff: routingOff(),
      };
      const decisionId = trace.write("decision", rec);
      lastDecision = { id: decisionId, ...rec };
      recent.push(rec as DecisionView);
      if (recent.length > 3) recent.shift();
      pending = { id: decisionId, model: d.model, thinking: d.thinking, estimateUsd: d.estimate?.switchNextUsd ?? null, level: "call", startedMs: now };
      return { model, thinkingLevel: d.thinking as never, state: request.reason === "direct" ? undefined : d.state };
  }

  // After each response: log what the provider reported next to what we estimated, and update the cache note.
  pi.on("message_end", async (event, ctx) => {
    try {
      return onMessageEnd(event.message, ctx);
    } catch (e) {
      trace.write("event", { event: "plugin_error", where: "message_end", error: String(e).slice(0, 500) });
      return undefined;
    }
  });
  function onMessageEnd(message: unknown, ctx: ExtensionContext) {
    const m = message as {
      role: string; provider: string; model: string; stopReason: string; errorMessage?: string; durationMs?: number;
      usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
    };
    if (m.role !== "assistant") return undefined;
    const model = `${m.provider}/${m.model}`;
    const u = m.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const usage = { input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0 };
    const price = prices[model];
    const ref = price ? usageCost(price, usage) : null;
    const durationMs = m.durationMs ?? (pending ? Date.now() - pending.startedMs : null);
    const error = m.stopReason === "error" ? m.errorMessage ?? "error" : null;
    trace.write("usage", {
      level: "call",
      decision: pending?.id ?? null,
      model,
      routedModel: pending?.model ?? null,
      reported: usage,
      promptTokens: usage.input + usage.cacheRead + usage.cacheWrite,
      referenceCostUsd: ref,
      estimatedUsd: pending?.estimateUsd ?? null,
      estimateErrorUsd: ref && pending?.estimateUsd != null ? ref.totalUsd - pending.estimateUsd : null,
      durationMs,
      stopReason: m.stopReason,
      error,
    });
    trace.addCall({ decisionId: pending?.id ?? null, level: "call", model, usage, durationMs, error });
    if (!error && price) {
      const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
      const cache = cacheKey(model, pending?.thinking ?? "medium");
      const expected = router.tracker.warmTokens(cache, prompt, Date.now(), price);
      const wasNonCaching = router.tracker.noCache.has(cache);
      if (router.tracker.learn(cache, expected, usage.cacheRead))
        trace.write("event", { event: "cache_learned", model, finding: "reported 0 cached tokens on 2 calls where a warm cache was expected; estimates now treat this model as non-caching" });
      else if (wasNonCaching && !router.tracker.noCache.has(cache))
        trace.write("event", { event: "cache_relearned", model, finding: "reported cached tokens again; estimates treat this model as caching" });
      router.tracker.observe(cache, prompt, Date.now());
    }
    pending = null;
    // Latency: a slow answer rests its host, only if another host on the same rung can take the next call.
    const slow = policy.latency?.slow_call_seconds;
    if (!error && slow && durationMs !== null && durationMs > slow * 1000 && !routingOff()) {
      const available = new Set(ctx.modelRegistry.getAvailable().map((x) => keyOf(x)));
      const alt = router.sameRungAlternative(model, Date.now(), (k) => available.has(k));
      if (alt) {
        router.cool(model, Date.now(), policy.errors.host_cooldown_seconds);
        trace.write("event", { event: "slow_host_rested", rule: "LATENCY", model, durationMs, slowCallSeconds: slow, nextCallsGoTo: alt, restSeconds: policy.errors.host_cooldown_seconds });
      }
    }
    // An error Pi would not retry (bad key, daily quota, 400) on a host we can route around: reroute.
    if (error && !routingOff()) {
      const available = new Set(ctx.modelRegistry.getAvailable().map((x) => keyOf(x)));
      const r = router.shouldReroute(error, model, Date.now(), (k) => available.has(k));
      trace.write("event", { event: r.reroute ? "reroute" : "error_not_rerouted", model, why: r.why, original: error.slice(0, 600) });
      if (r.reroute) {
        // Keep the original text, but remove the words Pi treats as final, so Pi's retry rule accepts it.
        const kept = error.replace(/insufficient_quota|out of budget|quota exceeded|billing|monthly usage limit|available balance/gi, "limit");
        return { message: { ...(message as object), errorMessage: `copperline-route: rerouting, provider temporarily unavailable (original: ${kept.slice(0, 500)})` } as never };
      }
    }
    return undefined;
  }

  // Context integrity on a switch to Gemini: Gemini rejects (HTTP 400) earlier function calls that carry no
  // thought signature, and calls written by another model never have one (Pi drops foreign signatures).
  // Pi's own google-interactions adapter marks such calls with "skip_thought_signature_validator"; Pi's
  // generateContent adapter does not, so we add it here. Source and test: DESIGN.md, KNOWN_GAPS.md.
  pi.on("before_provider_request", async (event) => {
    try {
      return repairGeminiHistory(event.payload);
    } catch (e) {
      trace.write("event", { event: "plugin_error", where: "before_provider_request", error: String(e).slice(0, 500) });
      return undefined;
    }
  });
  function repairGeminiHistory(raw: unknown) {
    const payload = raw as { contents?: { role?: string; parts?: Record<string, unknown>[] }[] } | null;
    if (!payload || !Array.isArray(payload.contents)) return undefined;
    let repaired = 0;
    const contents = payload.contents.map((c) => {
      if (c.role !== "model" || !Array.isArray(c.parts)) return c;
      return {
        ...c,
        parts: c.parts.map((p) => {
          if (!p.functionCall || p.thoughtSignature) return p;
          repaired++;
          return { ...p, thoughtSignature: "skip_thought_signature_validator" };
        }),
      };
    });
    if (!repaired) return undefined;
    trace.write("event", { event: "context_repair", repairedFunctionCalls: repaired, why: "tool calls by another model carry no Gemini thought signature" });
    return { ...payload, contents };
  }

  // Compaction rewrites the history: no model's cached prefix matches any more.
  pi.on("session_before_compact", async () => {
    trace.write("event", { event: "compaction_starting", note: "the summary request is routed as 'direct'" });
  });
  pi.on("session_compact", async (event) => {
    router.tracker.reset(`compaction (${event.reason})`, Date.now());
    trace.compactions++;
    trace.write("event", { event: "compaction", reason: event.reason, effect: "cache reset for every model; next switch is free of cache loss" });
  });

  const writeReceipt = () => {
    const r = trace.receipt(prices, policy.pinned_model_when_off, policy.latency?.target_median_call_seconds ?? null);
    trace.writeReceipt(r);
    trace.write("receipt", r);
    return r;
  };
  pi.on("agent_end", async () => {
    writeReceipt();
  });
  pi.on("session_shutdown", async () => {
    writeReceipt();
  });

  const say = (ctx: ExtensionContext, text: string) => {
    if (ctx.hasUI) ctx.ui.notify(text, "info");
    trace.write("command_output", { text });
  };

  pi.registerCommand("route", {
    description: "copperline-route: /route [status|why|off|on|engine rules|engine score|receipt]",
    handler: async (args, ctx) => {
      const [cmd, arg] = (args ?? "").trim().split(/\s+/);
      if (cmd === "off") {
        off = true;
        trace.write("event", { event: "routing_off", pinned: policy.pinned_model_when_off });
        return say(ctx, `Routing is OFF: every call goes to ${policy.pinned_model_when_off}. Use /route on to resume.`);
      }
      if (cmd === "on") {
        off = false;
        trace.write("event", { event: "routing_on" });
        return say(ctx, "Routing is ON.");
      }
      if (cmd === "engine" && arg) {
        router.setEngine(arg);
        trace.write("event", { event: "engine_changed", engine: arg });
        return say(ctx, `Engine is now ${arg}.`);
      }
      if (cmd === "receipt") {
        const r = writeReceipt();
        return say(ctx, `Calls ${r.calls}, switches ${r.switches}, reference cost $${r.referenceCostUsd.total.toFixed(6)}, estimated cost if pinned to ${r.pinnedModel} $${r.estimatedCostIfPinnedUsd.toFixed(6)}, cache hit ${r.cacheHitRate === null ? "n/a" : (100 * r.cacheHitRate).toFixed(1) + "%"}. Files: ${trace.dir}/receipt.md`);
      }
      if (cmd === "why") return say(ctx, recent.length ? recent.map(explainDecision).join("\n") : "No decision yet.");
      return say(ctx, `copperline-route ${PLUGIN_VERSION}, policy ${policy.version}, engine ${router.engine.name}, routing ${routingOff() ? "OFF" : "ON"}. Decisions ${trace.decisions}, switches ${trace.switches}. Last: ${lastDecision ? `${lastDecision.to} (${(lastDecision.policyRules as string[]).join("; ") || "engine: " + JSON.stringify((lastDecision.engine as { why?: string[] } | null)?.why ?? [])})` : "none"}. Trace: ${trace.file}`);
    },
  });

  // Level 2: a sub-task in a fresh context, from a written spec, on a model the policy picks.
  pi.registerTool({
    name: "delegate",
    label: "Delegate sub-task",
    description:
      "Hand a self-contained sub-task to a fresh helper agent with its own empty context. Use it for: 'explore' (find where something is defined or used and summarize it), 'verify' (run the tests or a reproduction and report exactly what failed), 'implement' (a small, fully specified change). The helper cannot see this conversation, so write a complete spec. It returns a short report.",
    parameters: Type.Object({
      kind: Type.Union([Type.Literal("explore"), Type.Literal("verify"), Type.Literal("implement")]),
      goal: Type.String({ description: "What the helper must achieve, in one or two sentences" }),
      context: Type.String({ description: "What you already know that the helper needs" }),
      files: Type.Array(Type.String(), { description: "Relevant file paths" }),
      done_when: Type.String({ description: "How the helper knows it is finished" }),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const spec = params as SubtaskSpec;
      if (trace.subtasks >= policy.subtasks.max_subtasks_per_task) {
        return { content: [{ type: "text", text: `Sub-task limit reached (${policy.subtasks.max_subtasks_per_task} per task). Do this yourself.` }], details: { refused: true } };
      }
      trace.subtasks++;
      const available = new Set(ctx.modelRegistry.getAvailable().map((m) => keyOf(m)));
      const rungName = routingOff() ? null : policy.subtasks[spec.kind];
      let model = policy.pinned_model_when_off;
      let thinking = "medium";
      const rules = [rungName ? `SUBTASK: ${spec.kind} -> ${rungName} rung` : "OFF: routing switched off, pinned model"];
      // A fresh context has no cache on any model, so the kind's cheapest allowed rung is used at once: no HOLD or COST check.
      if (rungName) {
        let r = router.rungIndex(rungName);
        const hits = router.sensitiveIn(spec.files ?? []);
        const min = policy.sensitive_paths ? router.rungIndex(policy.sensitive_paths.min_rung) : 0;
        if (hits.length && r < min) {
          r = min;
          rules.push(`SENSITIVE: ${hits.slice(0, 3).join(", ")} matches a sensitive path, at least ${policy.sensitive_paths.min_rung}`);
        }
        const picked = router.pick(r, { reason: "user", messages: [], state: undefined, previousModel: null, failedModel: null, failedError: null, nowMs: Date.now(), routingOff: false, available: (m) => available.has(m) }, 4_000, null);
        if (picked) model = picked;
        thinking = policy.rungs[r].thinking;
      }
      const sid = `${runId}-sub${trace.subtasks}`;
      const specPath = writeSpec(join(trace.dir, "subtasks"), sid, spec, model);
      const specTokens = Math.ceil(readFileSync(specPath, "utf8").length / policy.estimate.chars_per_token);
      const est = prices[model] ? callCost(prices[model], specTokens, 0, policy.estimate.expected_output_tokens) : null;
      trace.decisions++;
      const decisionId = trace.write("decision", {
        level: "subtask",
        subtask: sid,
        kind: spec.kind,
        to: model,
        thinking,
        policyRules: rules,
        estimate: { cache: "cold (fresh context: every model starts empty, so choosing a model here costs no cache loss)", specTokens, firstCallUsd: est?.totalUsd ?? null },
        spec: specPath,
      });
      const res = await runChild(model, thinking, spec, specPath, ctx.cwd, policy.subtasks.child_timeout_seconds * 1000, signal);
      for (const c of res.calls) {
        const ref = prices[c.model] ? usageCost(prices[c.model], c.usage) : null;
        trace.write("usage", { level: "subtask", decision: decisionId, model: c.model, reported: c.usage, referenceCostUsd: ref, durationMs: c.durationMs, error: c.error });
        trace.addCall({ decisionId, level: "subtask", model: c.model, usage: c.usage, durationMs: c.durationMs, error: c.error });
        // Child usage is not part of the parent session; record it there too so Pi's totals include it.
        const [prov, mid] = splitKey(c.model);
        pi.appendUsage({
          kind: "copperline-subtask",
          provider: prov,
          model: mid,
          usage: { ...c.usage, totalTokens: c.usage.input + c.usage.output + c.usage.cacheRead + c.usage.cacheWrite, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          note: `sub-task ${sid}; actual spend $0, reference $${(ref?.totalUsd ?? 0).toFixed(6)}`,
        });
      }
      trace.write("event", { event: "subtask_done", subtask: sid, ok: res.ok, exitCode: res.exitCode, calls: res.calls.length });
      return { content: [{ type: "text", text: res.text }], details: { subtask: sid, model, ok: res.ok, calls: res.calls.length } };
    },
  });
}
