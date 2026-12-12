// Switch-cost estimator: tracks what each model has in its prompt cache and prices
// "stay on the current model" against "switch to another model" before a call is made.
//
// The provider does the caching. This file only keeps a note of it: for each model, how many
// prompt tokens it saw last, when, and in which cache epoch (an epoch ends at compaction,
// which rewrites the history so no model's cached prefix matches any more).

export interface ModelPrice {
  tier: string;
  host: string;
  input: number; // USD per 1M uncached input tokens
  output: number; // USD per 1M output tokens
  cache_read: number; // USD per 1M tokens read from cache
  cache_write: number; // USD per 1M tokens written to cache
  cache_ttl_seconds: number;
  min_cacheable_tokens: number;
  context_window: number;
}

export type PriceTable = Record<string, ModelPrice>;

export interface CacheNote {
  promptTokens: number; // prompt size of the last call this model answered
  lastUsedMs: number;
  epoch: number;
}

/**
 * The tracker keeps one note per cache. Gemini keeps a separate cache for each thinking effort (measured in our
 * traces: eval/effort-cache.py), so a cache is named by model and effort, not by model alone.
 */
export const cacheKey = (model: string, effort: string) => `${model}@${effort}`;

/** In the methods below `model` is a cache name: cacheKey(model, effort) in the plugin. */
export class CacheTracker {
  notes: Map<string, CacheNote> = new Map();
  epoch = 0;
  resets: { atMs: number; reason: string }[] = [];
  /** Models that reported no cache reads although a warm cache was expected (learned from the bill). */
  noCache: Set<string> = new Set();
  misses: Map<string, number> = new Map();

  /** False from a compaction until the next answer: prompt sizes reported before it describe a history that is gone. */
  reportedSizeValid = true;

  /** Compare an expected cache hit with the reported cache read. Returns true when the model is newly marked non-caching. */
  learn(model: string, expectedCached: number, reportedCacheRead: number, after = 2): boolean {
    if (reportedCacheRead > 0) {
      this.misses.set(model, 0);
      this.noCache.delete(model); // the bill shows a cache read, so the model does cache after all
      return false;
    }
    if (expectedCached <= 0 || this.noCache.has(model)) return false;
    const n = (this.misses.get(model) ?? 0) + 1;
    this.misses.set(model, n);
    if (n >= after) {
      this.noCache.add(model);
      return true;
    }
    return false;
  }

  /** After a response: the model now has (about) this prompt in its cache. */
  observe(model: string, promptTokens: number, nowMs: number): void {
    this.notes.set(model, { promptTokens, lastUsedMs: nowMs, epoch: this.epoch });
    this.reportedSizeValid = true;
  }

  /** Compaction, or anything else that rewrites the history: every cache is cold. */
  reset(reason: string, nowMs: number): void {
    this.epoch += 1;
    this.reportedSizeValid = false;
    this.resets.push({ atMs: nowMs, reason });
  }

  /** Tokens of a prompt of `prefixTokens` we expect `model` to read from its cache now. */
  warmTokens(model: string, prefixTokens: number, nowMs: number, price: ModelPrice): number {
    if (this.noCache.has(model)) return 0;
    const note = this.notes.get(model);
    if (!note) return 0;
    if (note.epoch !== this.epoch) return 0;
    if (nowMs - note.lastUsedMs > price.cache_ttl_seconds * 1000) return 0;
    const cached = Math.min(note.promptTokens, prefixTokens);
    return cached >= price.min_cacheable_tokens ? cached : 0;
  }

  /**
   * Why a cache this model did have is gone: the history was compacted, or it sat idle past the cache lifetime.
   * Null when the cache may still be warm, or when there never was one (no call yet, or a non-caching model).
   */
  lostCache(model: string, nowMs: number, price: ModelPrice): "compaction" | "idle gap" | null {
    const note = this.notes.get(model);
    if (!note || this.noCache.has(model)) return null;
    if (note.epoch !== this.epoch) return "compaction";
    return nowMs - note.lastUsedMs > price.cache_ttl_seconds * 1000 ? "idle gap" : null;
  }

  state(model: string, prefixTokens: number, nowMs: number, price: ModelPrice): "warm" | "partial" | "cold" {
    const w = this.warmTokens(model, prefixTokens, nowMs, price);
    if (w === 0) return "cold";
    return w >= prefixTokens * 0.9 ? "warm" : "partial";
  }
}

export interface CallCost {
  cachedTokens: number;
  uncachedTokens: number;
  outputTokens: number;
  cachedUsd: number;
  uncachedUsd: number;
  outputUsd: number;
  totalUsd: number;
}

/** Price of one call: cached part at the read price, the rest at the write price, plus output. */
export function callCost(price: ModelPrice, prefixTokens: number, cachedTokens: number, outputTokens: number): CallCost {
  const cached = Math.max(0, Math.min(cachedTokens, prefixTokens));
  const uncached = prefixTokens - cached;
  // Tokens past the cached part get written to the cache if the prompt is long enough to be cached.
  const uncachedRate = prefixTokens >= price.min_cacheable_tokens ? price.cache_write : price.input;
  const cachedUsd = (cached * price.cache_read) / 1e6;
  const uncachedUsd = (uncached * uncachedRate) / 1e6;
  const outputUsd = (outputTokens * price.output) / 1e6;
  return {
    cachedTokens: cached,
    uncachedTokens: uncached,
    outputTokens,
    cachedUsd,
    uncachedUsd,
    outputUsd,
    totalUsd: cachedUsd + uncachedUsd + outputUsd,
  };
}

/** Reference cost of a reported usage (what the provider says it processed). */
export function usageCost(price: ModelPrice, u: { input: number; cacheRead: number; cacheWrite: number; output: number }) {
  const cachedUsd = (u.cacheRead * price.cache_read) / 1e6;
  const uncachedUsd = (u.input * price.input + u.cacheWrite * price.cache_write) / 1e6;
  const outputUsd = (u.output * price.output) / 1e6;
  return { cachedUsd, uncachedUsd, outputUsd, totalUsd: cachedUsd + uncachedUsd + outputUsd };
}

export interface SwitchEstimate {
  from: string | null;
  to: string;
  prefixTokens: number;
  fromCache: "warm" | "partial" | "cold" | "none";
  toCache: "warm" | "partial" | "cold";
  stayNextUsd: number | null;
  switchNextUsd: number;
  extraNextCallUsd: number | null; // switch minus stay for the very next call
  stayHorizonUsd: number | null;
  switchHorizonUsd: number;
  horizonCalls: number;
  paysBackWithinCalls: number | null; // first n <= horizon where switching is cheaper in total; null if never
}

export interface EstimateInput {
  from: string | null;
  to: string;
  prefixTokens: number;
  outputTokens: number;
  growthTokensPerCall: number;
  horizonCalls: number;
  nowMs: number;
  prices: PriceTable;
  tracker: CacheTracker;
  fromCacheKey?: string; // cacheKey(from, effort now); default: the model name
  toCacheKey?: string; // cacheKey(to, effort after)
}

/** Cost of n calls on one model: the first with whatever is cached now, the rest reading the cache. */
function seriesCost(price: ModelPrice, firstCached: number, i: EstimateInput, n: number): number[] {
  const out: number[] = [];
  let prefix = i.prefixTokens;
  let cached = firstCached;
  for (let k = 0; k < n; k++) {
    out.push(callCost(price, prefix, cached, i.outputTokens).totalUsd);
    cached = prefix >= price.min_cacheable_tokens ? prefix : 0; // this call's prompt is now cached
    prefix += i.growthTokensPerCall;
  }
  return out;
}

/** Stay versus switch, priced before the call (brief: prefix size, warm/cold cache, prices incl. write premium). */
export function stayVsSwitch(i: EstimateInput): SwitchEstimate {
  const toPrice = i.prices[i.to];
  if (!toPrice) throw new Error(`no price for ${i.to}`);
  const toKey = i.toCacheKey ?? i.to;
  const fromKey = i.fromCacheKey ?? i.from ?? "";
  const toWarm = i.tracker.warmTokens(toKey, i.prefixTokens, i.nowMs, toPrice);
  const sw = seriesCost(toPrice, toWarm, i, i.horizonCalls);
  let st: number[] | null = null;
  let fromCache: SwitchEstimate["fromCache"] = "none";
  if (i.from && i.prices[i.from]) {
    const fromPrice = i.prices[i.from];
    const fromWarm = i.tracker.warmTokens(fromKey, i.prefixTokens, i.nowMs, fromPrice);
    fromCache = i.tracker.state(fromKey, i.prefixTokens, i.nowMs, fromPrice);
    st = seriesCost(fromPrice, fromWarm, i, i.horizonCalls);
  }
  let paysBack: number | null = null;
  if (st) {
    let a = 0;
    let b = 0;
    for (let k = 0; k < i.horizonCalls; k++) {
      a += sw[k];
      b += st[k];
      if (a <= b + 1e-12) {
        paysBack = k + 1;
        break;
      }
    }
  } else {
    paysBack = 1;
  }
  const sum = (x: number[]) => x.reduce((p, c) => p + c, 0);
  return {
    from: i.from,
    to: i.to,
    prefixTokens: i.prefixTokens,
    fromCache,
    toCache: i.tracker.state(toKey, i.prefixTokens, i.nowMs, toPrice),
    stayNextUsd: st ? st[0] : null,
    switchNextUsd: sw[0],
    extraNextCallUsd: st ? sw[0] - st[0] : null,
    stayHorizonUsd: st ? sum(st) : null,
    switchHorizonUsd: sum(sw),
    horizonCalls: i.horizonCalls,
    paysBackWithinCalls: paysBack,
  };
}
