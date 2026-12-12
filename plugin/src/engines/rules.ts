// Rules engine: fixed thresholds from policy.json. No LLM.
import type { Features } from "../signals.ts";
import { closestSignal, troubleReasons, type Advice, type Engine, type EngineView, type StepDown, type StepUp } from "./types.ts";

export function rulesEngine(up: StepUp, down: StepDown): Engine {
  return {
    name: "rules",
    advise(f: Features, v: EngineView): Advice {
      const trouble = troubleReasons(f, up);
      if (trouble.length && v.rung < v.topRung) return { engine: "rules", move: 1, why: trouble, confidence: Math.min(1, 0.5 + 0.25 * (trouble.length - 1)) };
      if (v.rung > 0 && !trouble.length) {
        if (down.or_after_passing_test_run && f.lastTestPassed) return { engine: "rules", move: -1, why: ["last test run passed"], confidence: 1 - 0.5 * closestSignal(f, up) };
        if (v.cleanCallsOnRung >= down.after_calls_on_rung_without_trouble)
          return { engine: "rules", move: -1, why: [`${v.cleanCallsOnRung} calls on this rung without trouble (>= ${down.after_calls_on_rung_without_trouble})`], confidence: 1 - 0.5 * closestSignal(f, up) };
      }
      return { engine: "rules", move: 0, why: trouble.length ? [...trouble, "already on the top rung"] : ["no signal"], confidence: trouble.length ? 0.5 : 1 - 0.5 * closestSignal(f, up) };
    },
  };
}
