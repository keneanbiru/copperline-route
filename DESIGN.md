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

An engine sees only `Features` and returns `{move: -1|0|+1, why[]}` (`engines/types.ts`). The two engines
read the same signals and differ in how they weigh them. Neither uses an LLM. A third engine needs only
that interface. Switch with `COPPERLINE_ENGINE`, `policy.engine`, or `/route engine score`.

## Routing levels and their context

- **Level 1, between LLM calls.** Pi's `registerVirtualModel` calls `route()` before every request with
  the full message list, the previous physical model, a reason (user, continuation, retry, direct) and,
  for retries, the failed message. Router state (rung, counters) is returned to Pi, which stores it on
  the session branch, so it survives compaction.
- **Level 2, sub-tasks.** The `delegate` tool writes a spec (goal, what is known, files, done-when, rules)
  to `subtasks/<id>.md` and runs a separate Pi process (`--mode json -p --no-session --no-extensions`)
  on the model the policy picks for its kind. The child sees only the spec, never the parent's
  conversation. Its usage is parsed from its JSON events, traced, and added to the parent with
  `pi.appendUsage`.

## Switch-cost model

For the prompt about to be sent (`P` tokens), each model has a cache note: the prompt size it last
answered, when, and in which epoch. The tokens it can read from cache are `min(note, P)`, or 0 if the
note is older than the cache lifetime, from an earlier epoch (compaction), or below the minimum
cacheable size. A call costs `cached × read + (P − cached) × write + output × out`, with the prices in
`prices.json`. "Stay" and "switch" are priced for the next call and for 5 calls, with the prompt growing
2,000 tokens a call. Moving down needs the switch to pay back within 5 calls; moving up is for quality and
is never blocked by cost. Each decision stores the estimate; the following usage record stores the
reference cost of what the provider reported, and the difference. The test
`plugin/test/estimator.test.ts` reproduces the brief's example: staying costs 3,000, switching 15,000.

The model also **learns from the bill**: a model that reports no cached tokens twice when a warm cache
was expected is treated as non-caching from then on. It fired for Gemini in a short local test (prompts of
about 2,000 tokens). In the Harbor run on a real task, Gemini did report cached tokens (about 12,000 per
call, 74% hit rate overall), although Google's free-tier price table lists context caching as "Not
available": that table covers explicit caching, and these reads are implicit. The estimator uses what is
reported, so both cases are priced correctly. The same run showed a change of thinking effort on Gemini
(medium to high) followed by a call with 0 cached tokens, which is why effort changes are priced as switches
(`runs/platform/2026-12-11_harbor-smoke/best-pelita863`).

## What a switch loses

- **The prompt cache** of the old model (kept by the provider, so going back can find it again). Priced above.
- **Thinking and signatures.** Pi drops another model's thinking signatures on a switch. Gemini then
  rejects earlier tool calls that carry no signature: we saw `HTTP 400 … missing a thought_signature`
  when stepping up from Nemotron to Gemini. The plugin repairs the outgoing request
  (`before_provider_request`): each unsigned function call gets `skip_thought_signature_validator`, the
  value Pi's own `google-interactions` adapter uses for calls the model did not sign. The run then
  passed. See `runs/platform/2026-12-11_plugin-local-4-stepup-subtask`.
- **Effort.** A change of thinking level can reset a provider's cache, so it is priced and counted as a switch.

## Compaction

Compaction rewrites the history, so no model's cached prefix matches any more. On `session_compact` the
plugin starts a new cache epoch: every model is cold, and the next switch costs no cache loss. The
compaction summary itself is a `direct` request and goes to the cheapest usable model. Compaction and
pauses longer than the cache lifetime are the cheap moments to switch; the estimator sees both as a cold cache.

## Errors

Pi 1.9.1 retries only errors it treats as temporary (429, 5xx, "overloaded"), and never "quota exceeded",
a bad key (401/403) or a 400. For those, if another host can answer, the plugin rests the failed host,
rewrites the error text at `message_end` (keeping the original) so Pi retries, and routes the retry
elsewhere, at most 3 times per host. Tested with a deliberately invalid NVIDIA key: the 403 was rerouted
to OpenRouter and the task passed (`runs/platform/2026-12-11_plugin-local-5-invalid-key-reroute`).

## Does a model change apply at the next LLM call?

Yes. Test: [`eval/platform/setmodel-timing.ts`](eval/platform/setmodel-timing.ts) starts Pi on Nemotron,
calls `pi.setModel(Gemini)` when the first tool result arrives, and logs the model in every outgoing
request payload and every response. Call 1 was sent to and answered by Nemotron; call 2's request
payload already named `gemini-3.5-flash-lite` and Gemini answered it
(`runs/platform/2026-12-11_setmodel-timing/trace/setmodel-timing.jsonl`). The router does not rely on
`setModel`: `route()` runs before every request, so its choice is the model of that request by construction.
