// Router core: engine advice -> policy rules -> priced decision. No Pi import, so it is unit-tested directly.
import { cacheKey, CacheTracker, stayVsSwitch, usageCost, type PriceTable, type SwitchEstimate } from "./estimator.ts";
import { extractFeatures, type Features, type Msg } from "./signals.ts";
import { rulesEngine } from "./engines/rules.ts";
import { scoreEngine, type ScoreConfig } from "./engines/score.ts";
import { troubleReasons, type Advice, type Engine, type StepDown, type StepUp } from "./engines/types.ts";

export interface Rung {
  name: string;
  models: string[];
  thinking: string;
}

export interface Policy {
  version: string;
  engine: string;
  pinned_model_when_off: string;
  rungs: Rung[];
  start_rung: string;
  start: { mode: "cheap-first" | "plan-strong"; plan_rung: string; max_plan_calls: number };
  step_up: StepUp;
  step_down: StepDown & { only_if_switch_pays_back_within_calls: number };
  score_engine: ScoreConfig;
  no_switch: { min_calls_between_switches: number };
  floors: { context_tokens_above: number; context_floor_rung: string; after_failed_cheap_retry: string };
  cold_cache?: { prefer_switch: boolean; step_down_after_clean_calls: number };
  budget: { max_strong_calls_per_task: number; max_calls_per_task: number; cost_ceiling_usd_per_task: number };
  latency: { target_median_call_seconds: number; slow_call_seconds: number };
  sensitive_paths: { patterns: string[]; window_tool_calls: number; min_rung: string };
  errors: { host_cooldown_seconds: number; daily_quota_cooldown_seconds: number; max_reroutes_per_host: number };
  subtasks: { explore: string; verify: string; implement: string; max_subtasks_per_task: number; child_timeout_seconds: number };
  estimate: { expected_output_tokens: number; chars_per_token: number; horizon_calls: number; growth_tokens_per_call: number; tool_definition_tokens_each: number };
}

/** Kept on the Pi session branch (JSON), so it survives compaction and follows forks. */
export interface RouterState {
  rung: number;
  cleanCallsOnRung: number;
  callsSinceSwitch: number;
  routedCalls: number;
  strongCalls: number;
  switches: number;
  lastModel: string | null;
  lastThinking?: string; // effort of that call: each effort has its own cache
  lastRetryHost: string | null;
  planning?: boolean; // plan-strong mode: still in the planning phase
}

// Error classes, read from the provider's error text (Pi passes it in request.failed.message.errorMessage).
export const ERR_RATE = /\b429\b|rate.?limit|quota|too many requests|resource.?exhausted/;
export const ERR_DAILY = /per.?day|daily|perday|free-models-per-day|requests per day/;
// Short windows: Google answers a per-minute token limit with "You exceeded your current quota … retry in 31s".
export const ERR_SHORT_WINDOW = /per.?minute|perminute|retry (?:in|after) [\d.]+ ?s/i;
/** Seconds the provider says to wait ("retry in 31.5s"), if it says so. */
export function retryAfterSeconds(err: string): number | null {
  const m = /retry (?:in|after) ([\d.]+) ?s/i.exec(err);
  return m ? Math.ceil(Number(m[1])) + 2 : null;
}
export const ERR_TOO_BIG = /\b413\b|context.?(length|window)|maximum context|too (long|large)|token limit|exceeds the (maximum|limit)|prompt is too long/;
export const ERR_TRANSIENT = /\b50[0234]\b|overload|unavailable|timed? ?out|econnreset|socket hang up|fetch failed|network/;

// Pi 1.9.1 retries only errors matching its own list (pi-ai dist/utils/retry.js): rate limits, 429, 5xx,
// "overloaded", "temporarily unavailable"... and never "quota exceeded", "insufficient_quota", "billing".
// These two patterns mirror that list closely enough to know when Pi would give up.
export const PI_NON_RETRYABLE = /insufficient_quota|out of budget|quota exceeded|billing|monthly usage limit|available balance/i;
export const PI_RETRYABLE = /overloaded|server_busy|at capacity|rate.?limit|too many requests|(?<![a-z0-9])(?:429|500|502|503|504|520|524|525)(?![a-z0-9])|service.?(?:is.?)?(?:temporarily.?)?unavailable|provider.?(?:is.?)?temporarily.?unavailable|server.?error|internal.?error|provider.?returned.?(?:an.?)?error/i;
// Failures that are specific to one host or model, where another host or model can still answer.
export const ERR_HOST_SPECIFIC = /(?<![a-z0-9])(?:400|401|403|404)(?![a-z0-9])|unauthori[sz]ed|forbidden|authori[sz]ation failed|invalid api key|api key not valid|permission denied|quota|insufficient_quota|billing|not found|invalid_argument|bad request|thought_signature/i;

/** Check the policy against the price list; returns a list of problems (empty when valid). */
export function validatePolicy(p: Policy, prices: PriceTable): string[] {
  const e: string[] = [];
  if (!Array.isArray(p.rungs) || p.rungs.length === 0) return ["policy has no rungs"];
  const names = new Set(p.rungs.map((r) => r.name));
  for (const r of p.rungs) {
    if (!r.models?.length) e.push(`rung ${r.name} lists no models`);
    for (const m of r.models ?? []) if (!prices[m]) e.push(`rung ${r.name}: model ${m} has no price in prices.json`);
  }
  if (p.start && !["cheap-first", "plan-strong"].includes(p.start.mode)) e.push(`start.mode ${p.start.mode} is not cheap-first or plan-strong`);
  if (p.cold_cache && !(p.cold_cache.step_down_after_clean_calls >= 0)) e.push("cold_cache.step_down_after_clean_calls must be a number >= 0");
  if (p.sensitive_paths && !Array.isArray(p.sensitive_paths.patterns)) e.push("sensitive_paths.patterns must be a list");
  if (p.budget && typeof p.budget.cost_ceiling_usd_per_task !== "number") e.push("budget.cost_ceiling_usd_per_task must be a number (0 = no ceiling)");
  for (const [what, v] of [["sensitive_paths.min_rung", p.sensitive_paths?.min_rung ?? p.start_rung], ["start_rung", p.start_rung], ["start.plan_rung", p.start?.plan_rung ?? p.start_rung], ["floors.context_floor_rung", p.floors?.context_floor_rung], ["floors.after_failed_cheap_retry", p.floors?.after_failed_cheap_retry], ["subtasks.explore", p.subtasks?.explore], ["subtasks.verify", p.subtasks?.verify], ["subtasks.implement", p.subtasks?.implement]] as const)
    if (!names.has(v as string)) e.push(`${what} names unknown rung ${String(v)}`);
  if (!prices[p.pinned_model_when_off]) e.push(`pinned_model_when_off ${p.pinned_model_when_off} has no price`);
  if (!["rules", "score"].includes(p.engine)) e.push(`engine ${p.engine} is not rules or score`);
  return e;
}

export type Reason = "user" | "continuation" | "retry" | "direct";

export interface RouteInput {
  reason: Reason;
  messages: readonly Msg[];
  state: RouterState | undefined;
  previousModel: string | null; // physical model of the latest successful response
  failedModel: string | null; // for retry: the model whose request failed
  failedError: string | null;
  nowMs: number;
  routingOff: boolean;
  available: (model: string) => boolean; // in Pi's catalog and has credentials
  overheadTokens?: number; // system prompt + tool definitions, which are not in `messages`
}

export interface Decision {
  model: string;
  thinking: string;
  rung: string;
  switched: boolean;
  from: string | null;
  reason: Reason;
  engine: Advice | null;
  rules: string[]; // policy rules that fired, in order
  features: Features;
  estimate: SwitchEstimate | null;
  state: RouterState;
}

export class Router {
  policy: Policy;
  prices: PriceTable;
  tracker: CacheTracker;
  engine: Engine;
  cooldownUntil: Map<string, number> = new Map();

  constructor(policy: Policy, prices: PriceTable, engineName?: string) {
    this.policy = policy;
    this.prices = prices;
    this.tracker = new CacheTracker();
    this.engine = makeEngine(engineName ?? policy.engine, policy);
    const sp = policy.sensitive_paths;
    this.sensitive = sp?.patterns?.length ? new RegExp(sp.patterns.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i") : null;
  }

  readonly sensitive: RegExp | null;

  /** Files in a list that match a sensitive-path pattern. */
  sensitiveIn(files: readonly string[]): string[] {
    return this.sensitive ? files.filter((f) => this.sensitive!.test(f)) : [];
  }

  /** Another host on the same rung as `model` that can take a call now (used by the slow-call rule). */
  sameRungAlternative(model: string, nowMs: number, available: (m: string) => boolean): string | null {
    const rung = this.policy.rungs.find((r) => r.models.includes(model));
    if (!rung) return null;
    return rung.models.find((m) => this.hostOf(m) !== this.hostOf(model) && available(m) && (this.cooldownUntil.get(this.hostOf(m)) ?? 0) <= nowMs) ?? null;
  }

  setEngine(name: string): void {
    this.engine = makeEngine(name, this.policy);
  }

  rungIndex(name: string): number {
    const i = this.policy.rungs.findIndex((r) => r.name === name);
    if (i < 0) throw new Error(`policy names unknown rung ${name}`);
    return i;
  }

  initialState(): RouterState {
    const plan = this.policy.start?.mode === "plan-strong";
    return { planning: plan, rung: this.rungIndex(plan ? this.policy.start.plan_rung : this.policy.start_rung), cleanCallsOnRung: 0, callsSinceSwitch: 0, routedCalls: 0, strongCalls: 0, switches: 0, lastModel: null, lastRetryHost: null };
  }

  hostOf(model: string): string {
    return this.prices[model]?.host ?? model.split("/")[0];
  }

  cool(model: string, nowMs: number, seconds: number): void {
    this.cooldownUntil.set(this.hostOf(model), nowMs + seconds * 1000);
  }

  inPool(model: string): boolean {
    return this.policy.rungs.some((r) => r.models.includes(model));
  }

  /**
   * Never fail to route: the chosen rung, then (if given) a floor rung, then higher rungs, then lower ones,
   * then any pool model ignoring cool-downs, then the pinned model. Each step taken is written to `rules`.
   */
  fallback(rung: number, i: RouteInput, prompt: number, rules: string[], floorRung: string | null): { model: string; rung: number } {
    const p = this.policy;
    const order: number[] = [rung];
    if (floorRung) order.push(this.rungIndex(floorRung));
    for (let r = rung + 1; r < p.rungs.length; r++) order.push(r);
    for (let r = rung - 1; r >= 0; r--) order.push(r);
    for (const r of order) {
      const m = this.pick(r, i, prompt, null);
      if (m) {
        if (r !== rung) rules.push(`FALLBACK: no usable model on ${p.rungs[rung].name}, using ${p.rungs[r].name}`);
        return { model: m, rung: r };
      }
    }
    for (let r = 0; r < p.rungs.length; r++) {
      const m = p.rungs[r].models.find((x) => i.available(x));
      if (m) {
        rules.push(`FALLBACK: every host is cooling down or too small; using ${m} anyway`);
        return { model: m, rung: r };
      }
    }
    rules.push("FALLBACK: no pool model has credentials; using the pinned model (the request may fail)");
    const pinned = p.pinned_model_when_off;
    return { model: pinned, rung: Math.max(0, p.rungs.findIndex((r) => r.models.includes(pinned))) };
  }

  usable(model: string, i: RouteInput, promptTokens: number): boolean {
    if (!i.available(model)) return false;
    if ((this.cooldownUntil.get(this.hostOf(model)) ?? 0) > i.nowMs) return false;
    const p = this.prices[model];
    return !p || p.context_window > promptTokens * 1.1;
  }

  /** First usable model on a rung, preferring the one already in use (keeps its cache). */
  pick(rung: number, i: RouteInput, promptTokens: number, prefer: string | null): string | null {
    const models = this.policy.rungs[rung].models;
    if (prefer && models.includes(prefer) && this.usable(prefer, i, promptTokens)) return prefer;
    return models.find((m) => this.usable(m, i, promptTokens)) ?? null;
  }

  isStrong(rung: number): boolean {
    return this.prices[this.policy.rungs[rung].models[0]]?.tier === "strong";
  }

  /**
   * An error Pi will not retry, on a host we can route around: cool that host and ask Pi to retry
   * (index.ts rewrites the error text so Pi's retry rule accepts it). Capped per host to avoid loops.
   */
  reroutes: Map<string, number> = new Map();
  shouldReroute(err: string, failedModel: string, nowMs: number, available: (m: string) => boolean): { reroute: boolean; why: string; cooldownSeconds: number } {
    const piRetries = PI_RETRYABLE.test(err) && !PI_NON_RETRYABLE.test(err);
    if (piRetries) return { reroute: false, why: "Pi retries this error itself", cooldownSeconds: 0 };
    if (!ERR_HOST_SPECIFIC.test(err)) return { reroute: false, why: "not a host-specific error (e.g. context overflow, handled by Pi compaction)", cooldownSeconds: 0 };
    const host = this.hostOf(failedModel);
    const n = this.reroutes.get(host) ?? 0;
    const short = ERR_SHORT_WINDOW.test(err); // a per-minute limit: temporary, so it does not count toward the cap
    if (!short && n >= this.policy.errors.max_reroutes_per_host) return { reroute: false, why: `already rerouted ${n} times away from ${host}`, cooldownSeconds: 0 };
    const other = this.policy.rungs.flatMap((r) => r.models).some((m) => this.hostOf(m) !== host && available(m) && (this.cooldownUntil.get(this.hostOf(m)) ?? 0) <= nowMs);
    if (!other) return { reroute: false, why: "no other host is available", cooldownSeconds: 0 };
    const lasting = !short && /quota|billing|unauthori[sz]ed|forbidden|authori[sz]ation failed|invalid api key|api key not valid|permission denied|(?<![a-z0-9])(?:401|403)(?![a-z0-9])/i.test(err);
    const secs = lasting ? this.policy.errors.daily_quota_cooldown_seconds : retryAfterSeconds(err) ?? this.policy.errors.host_cooldown_seconds;
    if (!short) this.reroutes.set(host, n + 1);
    this.cool(failedModel, nowMs, secs);
    return { reroute: true, why: `${host} failed with an error Pi does not retry${short ? " (a per-minute limit)" : ""}; host cools down ${secs}s and the retry goes elsewhere`, cooldownSeconds: secs };
  }

  route(i: RouteInput): Decision {
    const p = this.policy;
    const features = extractFeatures(i.messages, p.estimate.chars_per_token, i.overheadTokens ?? 0, {
      sensitive: this.sensitive,
      sensitiveWindow: p.sensitive_paths?.window_tool_calls,
      ignoreReportedSize: !this.tracker.reportedSizeValid,
      priceOf: (m, u) => (this.prices[m] ? usageCost(this.prices[m], u).totalUsd : 0),
    });
    const prompt = features.promptTokensEstimate;
    const s: RouterState = { ...(i.state ?? this.initialState()) };
    const rules: string[] = [];
    const from = i.previousModel ?? s.lastModel;
    let advice: Advice | null = null;
    let rung = s.rung;
    let model: string | null = null;

    if (i.routingOff) {
      rules.push("OFF: routing switched off, pinned model");
      model = p.pinned_model_when_off;
      return this.finish(i, s, rung, model, p.rungs.find((r) => r.models.includes(model!))?.thinking ?? "medium", features, null, rules, from, false);
    }

    if (i.reason === "direct") {
      // Compaction summaries and other side requests: cheapest usable model; does not change state.
      rules.push("DIRECT: side request (e.g. compaction summary) goes to the cheapest usable rung");
      const fb = this.fallback(0, i, prompt, rules, null);
      return this.finish(i, s, fb.rung, fb.model, p.rungs[fb.rung].thinking, features, null, rules, from, true);
    }

    if (i.reason === "retry" && i.failedModel) {
      const err = (i.failedError ?? "").toLowerCase();
      const host = this.hostOf(i.failedModel);
      const failedRung = p.rungs.findIndex((r) => r.models.includes(i.failedModel!));
      if (failedRung >= 0) rung = failedRung;
      if (err.includes("copperline-route: rerouting")) {
        rules.push(`REROUTE: ${host} failed with an error Pi does not retry; it is cooling down, choosing another host`);
      } else if (ERR_RATE.test(err)) {
        const daily = ERR_DAILY.test(err) && !ERR_SHORT_WINDOW.test(err);
        const secs = daily ? p.errors.daily_quota_cooldown_seconds : retryAfterSeconds(err) ?? p.errors.host_cooldown_seconds;
        this.cool(i.failedModel, i.nowMs, secs);
        rules.push(`E429: ${host} refused (${daily ? "daily quota" : "rate limit"}); host cools down ${secs}s`);
      } else if (ERR_TOO_BIG.test(err)) {
        const biggest = Object.keys(this.prices)
          .filter((m) => i.available(m) && this.inPool(m))
          .sort((a, b) => this.prices[b].context_window - this.prices[a].context_window)[0];
        rules.push("E413: request too large, routing to the largest context window");
        if (biggest) {
          model = biggest;
          rung = p.rungs.findIndex((r) => r.models.includes(biggest));
        }
      } else if (s.lastRetryHost === host) {
        this.cool(i.failedModel, i.nowMs, p.errors.host_cooldown_seconds);
        rules.push(`E${ERR_TRANSIENT.test(err) ? "503" : "OTHER"}: ${host} failed twice in a row, moving on (${err.slice(0, 80)})`);
      } else {
        rules.push(`E${ERR_TRANSIENT.test(err) ? "503" : "OTHER"}: ${host} failed once, retrying the same host (${err.slice(0, 80)})`);
        s.lastRetryHost = host;
        model = i.failedModel;
      }
      if (!model) {
        const fb = this.fallback(rung, i, prompt, rules, p.floors.after_failed_cheap_retry);
        model = fb.model;
        rung = fb.rung;
      }
      return this.finish(i, s, rung, model, p.rungs[rung].thinking, features, null, rules, from, true);
    }

    // user / continuation: engine first, then policy.
    s.lastRetryHost = null;
    if (s.planning) {
      const done = features.editsMade > 0 || s.routedCalls >= p.start.max_plan_calls;
      if (!done) {
        rules.push(`PLAN: planning on ${p.start.plan_rung} (${s.routedCalls}/${p.start.max_plan_calls} calls, no edit yet)`);
        rung = this.rungIndex(p.start.plan_rung);
        const fb = this.fallback(rung, i, prompt, rules, null);
        return this.finish(i, s, fb.rung, fb.model, p.rungs[fb.rung].thinking, features, null, rules, from, false);
      }
      s.planning = false;
      s.callsSinceSwitch = p.no_switch.min_calls_between_switches; // the hand-over is planned, not a flip-flop
      s.rung = this.rungIndex(p.start_rung);
      rules.push(`PLAN: done (${features.editsMade > 0 ? "first successful edit" : "plan call limit"}), handing over to ${p.start_rung}`);
    }
    const trouble = troubleReasons(features, p.step_up).length > 0;
    s.cleanCallsOnRung = trouble ? 0 : s.cleanCallsOnRung;
    advice = this.engine.advise(features, { rung: s.rung, topRung: p.rungs.length - 1, cleanCallsOnRung: s.cleanCallsOnRung });
    let target = Math.max(0, Math.min(p.rungs.length - 1, s.rung + advice.move));

    // COLD: the current model's cache is already gone (compaction, or idle past its lifetime), so a switch
    // throws nothing away. Step down sooner than usual, and do not hold a move back to protect a cache.
    const lost = p.cold_cache?.prefer_switch && from && this.prices[from] ? this.tracker.lostCache(cacheKey(from, this.effortNow(s)), i.nowMs, this.prices[from]) : null;
    if (lost && advice.move === 0 && !trouble && s.rung > 0 && s.cleanCallsOnRung >= p.cold_cache!.step_down_after_clean_calls) {
      target = s.rung - 1;
      rules.push(`COLD: cache already lost (${lost}), stepping down after ${s.cleanCallsOnRung} calm calls instead of ${p.step_down.after_calls_on_rung_without_trouble}`);
    } else if (lost && target !== s.rung && s.callsSinceSwitch < p.no_switch.min_calls_between_switches) {
      rules.push(`COLD: cache already lost (${lost}), so HOLD does not apply`);
    }

    if (!lost && target !== s.rung && s.callsSinceSwitch < p.no_switch.min_calls_between_switches && s.routedCalls > 0) {
      rules.push(`HOLD: only ${s.callsSinceSwitch} calls since the last switch (< ${p.no_switch.min_calls_between_switches})`);
      target = s.rung;
    }

    // Limits that lower the rung come first; floors come last, so nothing can go below a floor.
    if (this.isStrong(target) && s.strongCalls >= p.budget.max_strong_calls_per_task) {
      rules.push(`BUDGET: ${s.strongCalls} strong calls used (max ${p.budget.max_strong_calls_per_task}), staying cheap`);
      target = 0;
    }
    const ceiling = p.budget.cost_ceiling_usd_per_task;
    if (ceiling > 0 && features.taskCostUsd >= ceiling && target > 0) {
      rules.push(`CEILING: task reference cost $${features.taskCostUsd.toFixed(4)} >= ceiling $${ceiling}, cheapest rung`);
      target = 0;
    }
    if (s.routedCalls >= p.budget.max_calls_per_task) rules.push(`BUDGET: ${s.routedCalls} calls used (max ${p.budget.max_calls_per_task}); logged, not enforced by the router`);

    const floor = this.rungIndex(p.floors.context_floor_rung);
    if (prompt > p.floors.context_tokens_above && target < floor) {
      rules.push(`FLOOR: prompt ~${prompt} tokens > ${p.floors.context_tokens_above}, at least ${p.floors.context_floor_rung}`);
      target = floor;
    }
    if (features.sensitiveFiles.length && p.sensitive_paths) {
      const min = this.rungIndex(p.sensitive_paths.min_rung);
      if (target < min) {
        rules.push(`SENSITIVE: ${features.sensitiveFiles.slice(0, 3).join(", ")} matches a sensitive path, at least ${p.sensitive_paths.min_rung}`);
        target = min;
      }
    }

    rung = target;
    const prefer = from && p.rungs[rung].models.includes(from) ? from : null;
    model = this.pick(rung, i, prompt, prefer);

    // Step down only if it pays back soon (switch-cost check). Step up is for quality and is never blocked by cost.
    if (model && rung < s.rung && from && from !== model) {
      const est = this.estimate(from, this.effortNow(s), model, p.rungs[rung].thinking, prompt, i.nowMs);
      const limit = p.step_down.only_if_switch_pays_back_within_calls;
      if (est.paysBackWithinCalls === null || est.paysBackWithinCalls > limit) {
        rules.push(`COST: stepping down would not pay back within ${limit} calls (extra on next call $${(est.extraNextCallUsd ?? 0).toFixed(6)}), staying`);
        rung = s.rung;
        model = this.pick(rung, i, prompt, from);
      }
    }

    if (!model) {
      const fb = this.fallback(rung, i, prompt, rules, null);
      model = fb.model;
      rung = fb.rung;
    }
    return this.finish(i, s, rung, model, p.rungs[rung].thinking, features, advice, rules, from, false);
  }

  /** Thinking effort of the previous call in this session. */
  effortNow(s: RouterState): string {
    return s.lastThinking ?? this.policy.rungs[s.rung]?.thinking ?? "medium";
  }

  estimate(from: string | null, fromEffort: string, to: string, toEffort: string, prompt: number, nowMs: number): SwitchEstimate {
    const e = this.policy.estimate;
    return stayVsSwitch({ from, to, prefixTokens: prompt, outputTokens: e.expected_output_tokens, growthTokensPerCall: e.growth_tokens_per_call, horizonCalls: e.horizon_calls, nowMs, prices: this.prices, tracker: this.tracker, fromCacheKey: from ? cacheKey(from, fromEffort) : undefined, toCacheKey: cacheKey(to, toEffort) });
  }

  finish(i: RouteInput, s: RouterState, rung: number, model: string | null, thinking: string, features: Features, advice: Advice | null, rules: string[], from: string | null, keepRung: boolean): Decision {
    if (!model) throw new Error(`copperline-route: no usable model (rules: ${rules.join("; ")})`);
    const switched = from !== null && from !== model;
    const prevThinking = this.policy.rungs[s.rung]?.thinking ?? "?";
    const thinkingChanged = !switched && from !== null && s.rung !== rung && prevThinking !== thinking;
    const estimate = this.prices[model] ? this.estimate(from, this.effortNow(s), model, thinking, features.promptTokensEstimate, i.nowMs) : null;
    if (i.reason !== "direct") {
      if (!keepRung || i.reason === "retry") {
        if (rung !== s.rung || switched || thinkingChanged) {
          s.switches += switched || thinkingChanged ? 1 : 0;
          s.callsSinceSwitch = 0;
          s.cleanCallsOnRung = 0;
        }
        s.rung = rung;
      }
      s.routedCalls += 1;
      s.callsSinceSwitch += 1;
      s.cleanCallsOnRung += 1;
      if (this.isStrong(rung)) s.strongCalls += 1;
      s.lastModel = model;
      s.lastThinking = thinking;
    }
    if (thinkingChanged) rules.push(`EFFORT: thinking ${prevThinking} -> ${thinking}; priced like a switch (it can reset the provider cache)`);
    return { model, thinking, rung: this.policy.rungs[rung].name, switched, from, reason: i.reason, engine: advice, rules, features, estimate, state: s };
  }
}

export function makeEngine(name: string, p: Policy): Engine {
  if (name === "rules") return rulesEngine(p.step_up, p.step_down);
  if (name === "score") return scoreEngine(p.step_up, p.step_down, p.score_engine);
  throw new Error(`unknown engine ${name} (available: rules, score)`);
}
