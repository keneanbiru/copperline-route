/**
 * Switch economics, computed with the plugin's own estimator. Prints two things:
 *  1. break-even tables from the list prices in prices/prices.json;
 *  2. estimates against reported usage for the held-out Best runs in traces/, as recorded by plugin 1.0.1, and
 *     replayed offline with the caching fixes of plugins 1.1.0 and 1.1.1 (no new model calls).
 * Run: node eval/switch-economics.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import { CacheTracker, cacheKey, callCost, stayVsSwitch, type PriceTable } from "../plugin/src/estimator.ts";

const root = new URL("../", import.meta.url);
const prices = JSON.parse(readFileSync(new URL("prices/prices.json", root), "utf8")).models as PriceTable;
const est = JSON.parse(readFileSync(new URL("policy/policy.json", root), "utf8")).estimate;
const STRONG = "google/gemini-3.5-flash-lite";
const CHEAP = "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b";
const usd = (x: number) => `$${x.toFixed(5)}`;
const OUT = est.expected_output_tokens as number;

console.log(`## Break-even (${OUT} output tokens a call, prompt growing ${est.growth_tokens_per_call} a call)\n`);
console.log("| Move | Prompt | Cache now | Stay, next call | Switch, next call | Pays back at call |\n|---|---|---|---|---|---|");
for (const [from, to, name] of [[STRONG, CHEAP, "strong to cheap"], [CHEAP, STRONG, "cheap to strong"]] as const)
  for (const prompt of [10_000, 30_000, 100_000])
    for (const warm of [true, false]) {
      const t = new CacheTracker();
      t.observe(from, prompt, 0);
      if (!warm) t.reset("compaction", 0);
      const e = stayVsSwitch({ from, to, prefixTokens: prompt, outputTokens: OUT, growthTokensPerCall: est.growth_tokens_per_call, horizonCalls: 1000, nowMs: 1, prices, tracker: t });
      console.log(`| ${name} | ${prompt} | ${warm ? "warm" : "cold"} | ${usd(e.stayNextUsd!)} | ${usd(e.switchNextUsd)} | ${e.paysBackWithinCalls ?? "never (1,000 calls checked)"} |`);
    }

// Round trip: go down for n calls, then come back to a strong model whose cache has expired.
console.log("\nRound trip strong -> cheap for n calls -> strong with its cache expired (against staying on strong, warm):\n");
console.log("| Prompt | Break-even n |\n|---|---|");
for (const prompt of [10_000, 30_000, 100_000]) {
  let stay = 0, trip = 0, p = prompt, cheapCached = 0, n = 0;
  for (; n < 1000; ) {
    stay += callCost(prices[STRONG], p, p - (n ? est.growth_tokens_per_call : 0), OUT).totalUsd;
    trip += callCost(prices[CHEAP], p, cheapCached, OUT).totalUsd;
    cheapCached = p; p += est.growth_tokens_per_call; n++;
    const back = callCost(prices[STRONG], p, 0, OUT).totalUsd;
    const stayed = callCost(prices[STRONG], p, p - est.growth_tokens_per_call, OUT).totalUsd;
    if (trip + back <= stay + stayed) break;
  }
  console.log(`| ${prompt} | ${n} |`);
}

type Rec = { kind: string; id: string; ts: string; [k: string]: any };
function line(name: string, rows: { est: number; act: number }[]) {
  const rel = rows.map((r) => (r.est - r.act) / r.act).sort((a, b) => a - b);
  const med = rel.length % 2 ? rel[(rel.length - 1) / 2] : (rel[rel.length / 2 - 1] + rel[rel.length / 2]) / 2;
  const mae = rel.reduce((s, x) => s + Math.abs(x), 0) / rel.length;
  const e = rows.reduce((s, r) => s + r.est, 0), a = rows.reduce((s, r) => s + r.act, 0);
  const pc = (x: number) => `${x >= 0 ? "+" : ""}${(100 * x).toFixed(0)}%`;
  console.log(`| ${name} | ${rows.length} | $${e.toFixed(4)} | $${a.toFixed(4)} | ${pc(e / a - 1)} | ${pc(med)} | ${(100 * mae).toFixed(0)}% |`);
}
console.log("\n## Estimate against reported usage, held-out Best runs\n");
console.log("| Calls | n | Estimated | Reported | Total drift | Median drift | Mean absolute error |\n|---|---|---|---|---|---|---|");
const recorded: { run: string; to: string; sw: boolean; est: number; act: number }[] = [];
const modes = ["1.0.1", "1.1.0", "1.1.1"] as const;
const replay: Record<string, { est: number; act: number }[]> = { "1.0.1": [], "1.1.0": [], "1.1.1": [] };
for (const f of readdirSync(new URL("traces/", root)).filter((x) => x.endsWith(".jsonl")).sort()) {
  const recs = readFileSync(new URL(`traces/${f}`, root), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Rec);
  const dec = new Map(recs.filter((r) => r.kind === "decision").map((r) => [r.id, r]));
  for (const mode of modes) {
    const t = new CacheTracker();
    for (const u of recs.filter((r) => r.kind === "usage" && r.level === "call")) {
      const d = dec.get(u.decision);
      if (!d || u.error || u.estimatedUsd == null || !u.referenceCostUsd?.totalUsd) continue;
      const price = prices[u.model], act = u.referenceCostUsd.totalUsd as number;
      const key = mode === "1.1.1" ? cacheKey(u.model, d.thinking) : (u.model as string);
      const p = d.signals.promptTokensEstimate as number;
      const e = callCost(price, p, t.warmTokens(key, p, Date.parse(d.ts), price), OUT).totalUsd;
      replay[mode].push({ est: e, act });
      if (mode === "1.0.1") recorded.push({ run: f, to: u.model, sw: !!d.switched, est: u.estimatedUsd, act });
      const now = Date.parse(u.ts), was = t.noCache.has(key);
      t.learn(key, t.warmTokens(key, u.promptTokens, now, price), u.reported.cacheRead);
      if (mode === "1.0.1" && was) t.noCache.add(key); // plugin 1.0.1 never unlearned
      t.observe(key, u.promptTokens, now);
    }
  }
}
line("all, as recorded (1.0.1)", recorded);
line("switches to the strong model", recorded.filter((r) => r.sw && r.to === STRONG));
line("switches to the cheap model", recorded.filter((r) => r.sw && r.to !== STRONG));
line("hermes-webui only", recorded.filter((r) => r.run.startsWith("nesquena")));
line("the other four runs", recorded.filter((r) => !r.run.startsWith("nesquena")));
line("replay check: 1.0.1 logic", replay["1.0.1"]);
line("replay: 1.1.0 (non-caching mark is cleared)", replay["1.1.0"]);
line("replay: 1.1.1 (and one cache per effort)", replay["1.1.1"]);
