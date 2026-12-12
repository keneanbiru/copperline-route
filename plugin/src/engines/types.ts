// An engine reads the run signals and advises a move on the ladder of rungs: -1 down, 0 stay, +1 up.
// It does not choose a model or check costs; the policy does that afterwards.
import type { Features } from "../signals.ts";

export interface EngineView {
  rung: number; // current rung index
  topRung: number;
  cleanCallsOnRung: number; // calls on this rung with no trouble signal
}

export interface Advice {
  engine: string;
  move: -1 | 0 | 1;
  why: string[];
  /** 0 to 1: how strong the evidence is, by a fixed formula (DESIGN.md). Not calibrated; logged, not used by the policy. */
  confidence: number;
  score?: number;
}

export interface Engine {
  name: string;
  advise(f: Features, v: EngineView): Advice;
}

export interface StepUp {
  consecutive_failed_tools: number;
  failing_test_runs: number;
  same_file_edits: number;
  calls_without_edit: number;
}
export interface StepDown {
  after_calls_on_rung_without_trouble: number;
  or_after_passing_test_run: boolean;
}

/** The trouble signal closest to its limit, as a share of that limit (1 = at the limit, 0 = no sign of it). */
export function closestSignal(f: Features, up: StepUp): number {
  return Math.min(1, Math.max(0, f.consecutiveFailedTools / up.consecutive_failed_tools, f.failingTestRuns / up.failing_test_runs, f.maxSameFileEdits / up.same_file_edits, f.callsWithoutEdit / up.calls_without_edit));
}

/** Signals that count as trouble (used by both engines and by the clean-call counter). */
export function troubleReasons(f: Features, up: StepUp): string[] {
  const r: string[] = [];
  if (f.consecutiveFailedTools >= up.consecutive_failed_tools) r.push(`${f.consecutiveFailedTools} failed tool calls in a row (>= ${up.consecutive_failed_tools})`);
  if (f.failingTestRuns >= up.failing_test_runs) r.push(`${f.failingTestRuns} failing test runs since the last pass (>= ${up.failing_test_runs})`);
  if (f.maxSameFileEdits >= up.same_file_edits) r.push(`same file edited ${f.maxSameFileEdits} times recently (>= ${up.same_file_edits})`);
  if (f.callsWithoutEdit >= up.calls_without_edit) r.push(`${f.callsWithoutEdit} calls without a successful edit (>= ${up.calls_without_edit})`);
  return r;
}
