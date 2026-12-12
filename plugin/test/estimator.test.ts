import { test } from "node:test";
import assert from "node:assert/strict";
import { CacheTracker, callCost, stayVsSwitch, type PriceTable } from "../src/estimator.ts";

// The brief's example: 60,000-token prefix cached on the expensive model; cache read 0.05x, write 1.25x;
// the other model costs 1/5 per token. In "base price units" (expensive input = 1 per token):
// stay = 60,000 x 0.05 = 3,000; switch = 60,000 x 1.25 / 5 = 15,000.
const prices: PriceTable = {
  "x/expensive": { tier: "strong", host: "x", input: 1e6, output: 0, cache_read: 0.05e6, cache_write: 1.25e6, cache_ttl_seconds: 300, min_cacheable_tokens: 1024, context_window: 1e6 },
  "y/cheap": { tier: "cheap", host: "y", input: 0.2e6, output: 0, cache_read: 0.01e6, cache_write: 0.25e6, cache_ttl_seconds: 300, min_cacheable_tokens: 1024, context_window: 1e6 },
};

test("brief example: staying costs 3,000, switching costs 15,000", () => {
  const t = new CacheTracker();
  t.observe("x/expensive", 60_000, 0);
  const e = stayVsSwitch({ from: "x/expensive", to: "y/cheap", prefixTokens: 60_000, outputTokens: 0, growthTokensPerCall: 0, horizonCalls: 1, nowMs: 1000, prices, tracker: t });
  assert.equal(Math.round(e.stayNextUsd!), 3_000);
  assert.equal(Math.round(e.switchNextUsd), 15_000);
  assert.equal(e.fromCache, "warm");
  assert.equal(e.toCache, "cold");
  assert.equal(e.paysBackWithinCalls, null); // with no later calls it never pays back
});

test("the switch pays back once later calls read the cheap model's cache", () => {
  const t = new CacheTracker();
  t.observe("x/expensive", 60_000, 0);
  const e = stayVsSwitch({ from: "x/expensive", to: "y/cheap", prefixTokens: 60_000, outputTokens: 0, growthTokensPerCall: 0, horizonCalls: 10, nowMs: 1000, prices, tracker: t });
  // after the first call both read their cache: 3,000 (stay) vs 600 (cheap) per call; 12,000 extra / 2,400 saved per call = recovered by call 6
  assert.equal(e.paysBackWithinCalls, 6);
});

test("cache is cold after the lifetime, after compaction, and below the minimum size", () => {
  const t = new CacheTracker();
  t.observe("x/expensive", 60_000, 0);
  assert.equal(t.warmTokens("x/expensive", 60_000, 301_000, prices["x/expensive"]), 0); // TTL 300 s passed
  assert.equal(t.warmTokens("x/expensive", 60_000, 1_000, prices["x/expensive"]), 60_000);
  t.reset("compaction", 2_000);
  assert.equal(t.warmTokens("x/expensive", 60_000, 3_000, prices["x/expensive"]), 0);
  t.observe("x/expensive", 500, 4_000);
  assert.equal(t.warmTokens("x/expensive", 500, 5_000, prices["x/expensive"]), 0); // under 1,024 tokens: never cached
});

test("switching is free when the current cache is already cold", () => {
  const t = new CacheTracker();
  t.observe("x/expensive", 60_000, 0);
  t.reset("compaction", 10);
  const e = stayVsSwitch({ from: "x/expensive", to: "y/cheap", prefixTokens: 60_000, outputTokens: 0, growthTokensPerCall: 0, horizonCalls: 1, nowMs: 20, prices, tracker: t });
  assert.ok(e.switchNextUsd < e.stayNextUsd!);
  assert.equal(e.paysBackWithinCalls, 1);
});

test("each model keeps its own cache: going back finds the old prefix", () => {
  const t = new CacheTracker();
  t.observe("x/expensive", 40_000, 0);
  t.observe("y/cheap", 45_000, 10);
  assert.equal(t.warmTokens("x/expensive", 50_000, 20, prices["x/expensive"]), 40_000);
  assert.equal(t.state("x/expensive", 50_000, 20, prices["x/expensive"]), "partial");
});

test("call cost splits cached, uncached and output", () => {
  const c = callCost(prices["y/cheap"], 10_000, 8_000, 0);
  assert.equal(c.cachedTokens, 8_000);
  assert.equal(c.uncachedTokens, 2_000);
  assert.equal(Math.round(c.cachedUsd), 80);
  assert.equal(Math.round(c.uncachedUsd), 500);
});

test("a model that reports no cache reads is learned as non-caching", () => {
  const t = new CacheTracker();
  t.observe("x/expensive", 60_000, 0);
  assert.equal(t.learn("x/expensive", 60_000, 0), false);
  assert.equal(t.learn("x/expensive", 60_000, 0), true);
  assert.equal(t.warmTokens("x/expensive", 60_000, 10, prices["x/expensive"]), 0);
});

test("a model learned as non-caching is treated as caching again once the provider reports a cache read", () => {
  const t = new CacheTracker();
  t.observe("x/m", 60_000, 0);
  t.learn("x/m", 60_000, 0);
  assert.equal(t.learn("x/m", 60_000, 0), true);
  assert.ok(t.noCache.has("x/m"));
  t.learn("x/m", 0, 40_000); // nothing was expected any more, but the bill shows a read
  assert.equal(t.noCache.has("x/m"), false);
});
