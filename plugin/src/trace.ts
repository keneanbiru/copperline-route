// Decision records (JSONL, one line per record) and the end-of-task receipt. No Pi import.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { usageCost, type PriceTable } from "./estimator.ts";

export interface UsageLike {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface CallRecord {
  decisionId: string | null;
  level: "call" | "subtask";
  model: string;
  usage: UsageLike;
  durationMs: number | null;
  error: string | null;
}

export class Trace {
  dir: string;
  file: string;
  seq = 0;
  calls: CallRecord[] = [];
  switches = 0;
  decisions = 0;
  subtasks = 0;
  compactions = 0;
  errors = 0;
  runId: string;

  constructor(dir: string, runId: string) {
    this.dir = dir;
    this.runId = runId;
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "decisions.jsonl");
  }

  write(kind: string, data: Record<string, unknown>): string {
    const id = `${this.runId}-${String(++this.seq).padStart(4, "0")}`;
    appendFileSync(this.file, JSON.stringify({ id, kind, ts: new Date().toISOString(), ...data }) + "\n");
    return id;
  }

  addCall(c: CallRecord): void {
    this.calls.push(c);
    if (c.error) this.errors++;
  }

  /** Receipt: model mix, reference cost split, cache hit rate, and the cost if pinned to A's model. */
  receipt(prices: PriceTable, pinnedModel: string, latencyTargetSeconds: number | null = null) {
    const byModel: Record<string, { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number; costUsd: number }> = {};
    let cached = 0, uncached = 0, out = 0, readTok = 0, promptTok = 0, pinnedUsd = 0;
    const lat: number[] = [];
    for (const c of this.calls) {
      const m = (byModel[c.model] ??= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0 });
      m.calls++;
      m.input += c.usage.input;
      m.cacheRead += c.usage.cacheRead;
      m.cacheWrite += c.usage.cacheWrite;
      m.output += c.usage.output;
      const p = prices[c.model];
      if (p) {
        const k = usageCost(p, c.usage);
        m.costUsd += k.totalUsd;
        cached += k.cachedUsd;
        uncached += k.uncachedUsd;
        out += k.outputUsd;
      }
      readTok += c.usage.cacheRead;
      promptTok += c.usage.input + c.usage.cacheRead + c.usage.cacheWrite;
      // Same tokens priced at the pinned model. Assumption: the pinned model would have seen the
      // same prompts and cached the same share. It ignores that a different model takes a different path.
      const a = prices[pinnedModel];
      if (a) pinnedUsd += usageCost(a, c.usage).totalUsd;
      if (c.durationMs !== null && c.level === "call") lat.push(c.durationMs);
    }
    lat.sort((x, y) => x - y);
    const median = lat.length ? (lat.length % 2 ? lat[(lat.length - 1) / 2] : (lat[lat.length / 2 - 1] + lat[lat.length / 2]) / 2) : null;
    return {
      calls: this.calls.length,
      decisions: this.decisions,
      switches: this.switches,
      subtasks: this.subtasks,
      compactions: this.compactions,
      errors: this.errors,
      modelMix: byModel,
      referenceCostUsd: { cachedInput: cached, uncachedInput: uncached, output: out, total: cached + uncached + out },
      actualSpendUsd: 0,
      cacheHitRate: promptTok ? readTok / promptTok : null,
      medianCallLatencyMs: median,
      latencyTargetMedianSeconds: latencyTargetSeconds,
      latencyTargetMet: latencyTargetSeconds === null || median === null ? null : median <= latencyTargetSeconds * 1000,
      pinnedModel,
      estimatedCostIfPinnedUsd: pinnedUsd,
      pinnedNote: "same reported tokens priced at the pinned model; a pinned run would take a different path",
    };
  }

  writeReceipt(r: ReturnType<Trace["receipt"]>): void {
    writeFileSync(join(this.dir, "receipt.json"), JSON.stringify(r, null, 2) + "\n");
    const usd = (x: number) => `$${x.toFixed(6)}`;
    const lines = [
      "# copperline-route receipt",
      "",
      `Calls: ${r.calls} (sub-tasks: ${r.subtasks}), switches: ${r.switches}, compactions: ${r.compactions}, errors: ${r.errors}`,
      "",
      "| Model | Calls | Uncached in | Cache read | Cache write | Output | Reference cost |",
      "|---|---|---|---|---|---|---|",
      ...Object.entries(r.modelMix).map(([m, v]) => `| ${m} | ${v.calls} | ${v.input} | ${v.cacheRead} | ${v.cacheWrite} | ${v.output} | ${usd(v.costUsd)} |`),
      "",
      `Reference cost: ${usd(r.referenceCostUsd.total)} (cached input ${usd(r.referenceCostUsd.cachedInput)}, uncached input ${usd(r.referenceCostUsd.uncachedInput)}, output ${usd(r.referenceCostUsd.output)}). Actual spend: $0 (free tiers).`,
      `Cache hit rate: ${r.cacheHitRate === null ? "n/a" : (100 * r.cacheHitRate).toFixed(1) + "%"}. Median call latency: ${r.medianCallLatencyMs ?? "n/a"} ms (target ${r.latencyTargetMedianSeconds ?? "none"} s: ${r.latencyTargetMet === null ? "n/a" : r.latencyTargetMet ? "met" : "missed"}).`,
      `Estimated cost if pinned to ${r.pinnedModel}: ${usd(r.estimatedCostIfPinnedUsd)} (${r.pinnedNote}).`,
      "",
    ];
    writeFileSync(join(this.dir, "receipt.md"), lines.join("\n"));
  }
}
