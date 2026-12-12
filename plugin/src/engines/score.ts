// Score engine: a weighted difficulty score in [-1, 1] instead of yes/no rules. No LLM.
// Each signal is scaled to 0..1 by its policy threshold, so the two engines read the same signals
// but weigh them differently: several weak signals together can move the score engine.
import type { Features } from "../signals.ts";
import type { Advice, Engine, EngineView, StepDown, StepUp } from "./types.ts";

export interface ScoreConfig {
  weights: { failed_tools: number; failing_tests: number; same_file_edits: number; calls_without_edit: number; passing_test: number; clean_calls: number };
  up_at: number;
  down_at: number;
}

export function scoreEngine(up: StepUp, down: StepDown, cfg: ScoreConfig): Engine {
  const w = cfg.weights;
  const clip = (x: number) => Math.max(0, Math.min(1, x));
  return {
    name: "score",
    advise(f: Features, v: EngineView): Advice {
      const parts: [string, number][] = [
        ["failed tools", w.failed_tools * clip(f.consecutiveFailedTools / up.consecutive_failed_tools)],
        ["failing tests", w.failing_tests * clip(f.failingTestRuns / up.failing_test_runs)],
        ["same-file edits", w.same_file_edits * clip(f.maxSameFileEdits / up.same_file_edits)],
        ["calls without edit", w.calls_without_edit * clip(f.callsWithoutEdit / up.calls_without_edit)],
        ["passing test", -w.passing_test * (f.lastTestPassed ? 1 : 0)],
        ["clean calls", -w.clean_calls * clip(v.cleanCallsOnRung / down.after_calls_on_rung_without_trouble)],
      ];
      const score = Math.max(-1, Math.min(1, parts.reduce((s, [, x]) => s + x, 0)));
      const why = parts.filter(([, x]) => Math.abs(x) > 1e-9).map(([n, x]) => `${n} ${x >= 0 ? "+" : ""}${x.toFixed(2)}`);
      let move: -1 | 0 | 1 = 0;
      if (score >= cfg.up_at && v.rung < v.topRung) move = 1;
      else if (score <= cfg.down_at && v.rung > 0) move = -1;
      return { engine: "score", move, why: why.length ? why : ["no signal"], confidence: move === 0 ? 1 - Math.abs(score) : Math.abs(score), score };
    },
  };
}
