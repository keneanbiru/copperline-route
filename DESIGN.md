# Design

copperline-route is a Pi 1.9.1 extension. For every LLM call (level 1) and every sub-task (level 2) it
chooses a model and a thinking level, prices any switch before making it, and writes one JSONL record per
decision. Code: [`plugin/src/`](plugin/src). Rules: [`POLICY.md`](POLICY.md).

## Engines and interface

```
Pi request ──> route() (Pi virtual model copperline/auto, runs before every request)
                 │  signals.ts   reads the conversation: failed tools, failing tests, repeated edits,
                 │               calls without an edit, prompt size (no LLM)
                 │  engine       rules.ts or score.ts  ->  advice: up / stay / down   (swappable)
                 │  router.ts    policy rules (HOLD, FLOOR, BUDGET, COST, errors) have the last word
                 │  estimator.ts prices stay vs switch for this call and the next 5
                 └─> { model, thinking level }  + decision record (trace.ts)
message_end ──> reported usage next to the estimate; cache note updated; errors rerouted
```

An engine sees only `Features` and returns `{move: -1|0|+1, why[], confidence}` (`engines/types.ts`). A move is one
step on a ladder where each rung is a model **and** a thinking effort. `rules` compares each signal with a limit;
`score` adds them up with weights. Neither uses an LLM. Confidence is a fixed formula (how many signals fire, or how
near they are to their limits): it is logged, not calibrated, and the policy does not use it. A third engine needs
only this interface. Switch with `COPPERLINE_ENGINE`, `policy.engine`, or `/route engine score`.

## Routing levels and their context

- **Level 1, between LLM calls.** Pi's `registerVirtualModel` calls `route()` before every request with
  the full message list, the previous physical model, a reason (user, continuation, retry, direct) and,
  for retries, the failed message. Router state (rung, counters) is returned to Pi, which stores it on
  the session branch, so it survives compaction.
- **Level 2, sub-tasks.** The `delegate` tool writes a spec to `subtasks/<id>.md` and runs a separate Pi process
  (`--no-session --no-extensions`) on the model the policy picks for its kind. The child sees only the spec, so
  each part replaces something it cannot see: **goal** (what to do), **what the parent knows** (saves
  re-exploring), **files** (where to look; also checked against the sensitive-path floor), **done when** (when to
  stop), **rules** (may it edit; answer briefly, because the answer joins the parent's prompt). Its usage is
  traced and added to the parent with `pi.appendUsage`.

## Switch-cost model

Each model has a cache note: the prompt size it last answered, when, and in which epoch. For a prompt of `P`
tokens the cached part is `min(note, P)`, or 0 if the note is older than the cache lifetime, from before a
compaction, or below the minimum size. A call costs `cached × read + (P − cached) × write + output × out`.
`stayVsSwitch` (`estimator.ts`) prices both choices before the call, for the next call and the next 5.

**When a switch pays** (600 output tokens, prompt growing 2,000 a call; `node eval/switch-economics.ts`):

| Move at 30,000 prompt tokens | Stay, next call | Switch, next call | Break-even |
|---|---|---|---|
| strong (warm) to cheap (cold) | $0.00240 | $0.00081 | at the first call |
| cheap (warm) to strong (cold) | $0.00021 | $0.01050 | never; done for quality |
| strong to cheap and back, strong's cache expired | | | 4 cheap calls (2 at 10,000 tokens, 8 at 100,000) |

Going down pays at once because Nemotron's full input price ($0.025) is below even Gemini's cached price
($0.03). The real cost is coming back, which is why `HOLD` spaces moves out. **If the current model's cache is
already lost** (compaction, or idle past its lifetime), rule `COLD` prefers switching: it steps down after 2 calm
calls instead of 6 and lifts `HOLD`. A sub-task starts with no cache, so its model is picked with neither check.

**Estimates against reported usage** (257 calls, five held-out Best runs, plugin 1.0.1): estimated $0.855,
reported $0.624, so 37% too high in total; median +19%, mean absolute error 63%. The main cause was a bug: after
two cache misses the plugin marked Gemini as non-caching and never took it back, so 18 later calls that did hit
the cache were priced as cold. Version 1.1.0 takes it back at the first reported cache read. Replaying the same
records offline with that fix gives −18% in total and a 35% mean absolute error. Two smaller errors remain: Gemini
caches about 92% of the prompt we expect, or sometimes none (estimate too low), and the fixed guess of 600 output
tokens is above the median of 90 (estimate too high).

## What a switch loses

- **The old model's cache**, priced above. A change of thinking effort can lose it too, so it is priced the same way.
- **The previous model's thinking.** Pi drops another model's thinking blocks, removes its signatures and rewrites
  tool-call ids for the new provider. The new model sees the text, calls and results, not the reasoning behind them.
- **Example** (copier, call 13, Nemotron to Gemini): staying was estimated at $0.00015 and switching at $0.00573. Gemini
  reported 14,499 input tokens, 0 cached, $0.00443, and the trace shows 12 repaired tool calls.
- **A valid history for Gemini.** Gemini rejects tool calls without its own signature (we saw `HTTP 400 … missing a
  thought_signature`). Just before sending, the plugin adds the marker `skip_thought_signature_validator` to those
  calls, the value Pi's own `google-interactions` adapter uses. This is the **only** edit the plugin makes to an
  outgoing request. It adds one metadata field to the copy being sent; no message text, tool call, result or
  system prompt changes, and the repair does not touch Pi's saved history (`repairGeminiHistory`). The plugin also
  registers one tool, `delegate`, at start-up; the tool list then stays the same for the whole session.

## Compaction

Compaction rewrites the history, so no cached prefix matches any more. On `session_compact` the plugin starts a
new cache epoch: every model is cold, and `COLD` applies. The summary request itself goes to the cheapest model.
Tested with a real compaction: the next call was priced as cold, and the provider reported 0 cached tokens
(`runs/platform/2026-12-12_plugin-1.1.0-compaction`). No held-out run compacted.

## Errors

Pi 1.9.1 retries only errors it treats as temporary (429, 5xx, "overloaded"), and never "quota exceeded",
a bad key (401/403) or a 400. For those, if another host can answer, the plugin rests the failed host,
rewrites the error text at `message_end` (keeping the original) so Pi retries, and routes the retry
elsewhere, at most 3 times per host (per-minute limits are not counted). Tested with a deliberately invalid NVIDIA key: the 403 was rerouted
to OpenRouter and the task passed (`runs/platform/2026-12-11_plugin-local-5-invalid-key-reroute`).

## Does a model change apply at the next LLM call?

Yes. Test: [`eval/platform/setmodel-timing.ts`](eval/platform/setmodel-timing.ts) starts Pi on Nemotron,
calls `pi.setModel(Gemini)` when the first tool result arrives, and logs the model in every outgoing
request payload and every response. Call 1 was sent to and answered by Nemotron; call 2's request
payload already named `gemini-3.5-flash-lite` and Gemini answered it
(`runs/platform/2026-12-11_setmodel-timing/trace/setmodel-timing.jsonl`). The router does not rely on
`setModel`: `route()` runs before every request, so its choice is the model of that request by construction.
