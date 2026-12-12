# Claims

Each claim with its confidence and the file behind it. Confidence: **high** = shown directly by run files or
tests; **medium** = shown in our runs but on few cases; **low** = our reading, not proven. No claim reaches
beyond the five held-out tasks and the platform runs named.

## About the results (five tasks, one run each)

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 1 | On these five tasks Best passed 1, A passed 2, B passed 1. Best did not match A. | high (for these runs); low as a general rate | RESULTS.md; `runs/heldout/*/*/*/result.json` |
| 2 | Best's total reference cost was 26% below A's ($0.62 vs $0.85), but its cost per passed task was higher ($0.62 vs $0.42). | high | RESULTS.md; `runs/heldout/results.json` |
| 3 | Best was 10 times as expensive as B ($0.62 vs $0.06) for the same number of passes. | high | RESULTS.md |
| 4 | Actual spend was $0 for every run; all reported costs are reference costs at list prices. | high | `prices/prices.json`; free-tier keys; receipts (`actualSpendUsd: 0`) |
| 5 | The step-down rule never moved a held-out run back to the cheap model: it fired once (pyinfra call 28, high to medium effort), and all 10 moves to the cheap model were reroutes. | high | `traces/*.jsonl` (decisions with `engine.move` −1, and `switched` decisions); FAILURES.md item 2 |
| 6 | Best's tasks did not take longer than A's: median agent time per task 9.3 min (A 11.3, B 8.7), although its median call was slightly slower, 5.7 s (A 5.2 s, B 6.0 s). Part of A's time was waiting for rate limits. | medium (5 tasks) | RESULTS.md |
| 7 | A difference of one task between configurations is not evidence that one configuration is better. | high | five tasks, one run each (KNOWN_GAPS.md item 1) |

## About the plugin

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 8 | Every decision is recorded with the engine's inputs and answer, the policy rule that fired, the stay and switch estimates, and the usage the provider then reported. The task outcome is joined afterwards. | high | `traces/*.jsonl`; `traces/joined/*.jsonl`; `plugin/src/trace.ts` |
| 9 | The plugin loaded and routed in every Harbor Best run (a `start` record with plugin 1.0.1 and policy 1.1.0). | high | first line of each `traces/*.jsonl` |
| 10 | The receipt's token totals equal the provider-reported usage in Pi's event stream (scenario B did not happen). | high | `python3 eval/scenarios.py runs/heldout` |
| 11 | The plugin's estimates were 37% above the reported cost in total (median +19%, mean absolute error 63%), mainly because it misjudged Gemini's cache after effort changes. | high (the numbers); medium (the cause) | RESULTS.md, estimates table; `eval/switch-economics.ts`; FAILURES.md items 3 and 4 |
| 12 | The router recovers from Gemini's per-minute limit without ending the run: 10 refusals in four Best runs were all rerouted, none ended a run. | high | `traces/*.jsonl` `reroute` events |
| 13 | The two engines are swappable without a policy change, and floors are applied after the engine's answer, so neither an engine nor text in the task can go below a floor. A call can still run below a floor while the strong host is resting (POLICY.md, Order); in the Best runs none of the 6 decisions with a sensitive path did. | high | `plugin/src/router.ts` (`route`), `plugin/test/router.test.ts` |
| 14 | A change of model takes effect at the next LLM call. | high | `eval/platform/setmodel-timing.ts`, `runs/platform/2026-12-11_setmodel-timing` |
| 15 | A switch to Gemini after another model needs the thought-signature repair; without it Gemini answered HTTP 400, with it the run continued. No Best run had a 400. | high (seen); low (that Google keeps accepting the value) | `runs/platform/2026-12-11_plugin-local-4-stepup-subtask`; `traces/*.jsonl` `context_repair` events |
| 16 | Gemini 3.5 Flash-Lite keeps a separate cache for each thinking effort: the first call at a new effort reported 0 cached tokens (5 of 5), and a return to an earlier effort never read more than the prompt last sent at that effort (12 of 12). | high for these runs (one model, free tier); low as a general rule | `eval/effort-cache.py` on `traces/*.jsonl`; seen again in `runs/platform/2026-12-12_plugin-1.1.1-effort-cache` (call 4) |
| 17 | Sub-task routing (level 2) works: a written spec, a fresh Pi process on the policy's model, usage traced and added to the parent. | medium (one platform run; never used on a held-out task) | `runs/platform/2026-12-11_plugin-local-4-stepup-subtask` |
| 18 | The sensitive-path floor moves a call to the strong model when a matching file is named. | medium (fired once, on `oauth.json`) | `traces/sigma67__ytmusicapi-909_interface.jsonl` |
| 21 | With the cache already lost, the plugin (since 1.1.0) prefers to step down (`COLD`). It was not part of the held-out runs and would not have fired in them. | medium (unit tests and one forced run in real Pi) | `plugin/test/router.test.ts`; `runs/platform/2026-12-12_plugin-1.1.0-cold-demo` |
| 22 | The two caching fixes (1.1.0 and 1.1.1) cut the total estimate error from +37% to −9% and the mean absolute error from 63% to 33% on the recorded calls. | medium (offline replay of the runs that exposed the bugs, not new runs) | `eval/switch-economics.ts` |
| 23 | A real compaction in Pi is treated as a cache reset: the next call was priced as cold, and the provider reported 0 cached tokens for it. | medium (one platform run, and the provider also missed on some calls before the compaction; no held-out run compacted) | `runs/platform/2026-12-12_plugin-1.1.0-compaction` |

## About the providers (our finding)

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 19 | Google answers its free-tier per-minute input-token limit (250,000 a minute) with "You exceeded your current quota", and Pi 1.9.1 treats that wording as final, so plain Pi ends the task on a limit that clears in about 30 seconds. | high | `runs/platform/2026-12-11_A-copier-stopped-on-per-minute-limit` (call 24); Pi `dist/utils/retry.js` pattern "quota exceeded" |
| 20 | Gemini on the free tier reported cached input tokens (77% to 93% hit rates in the A runs), although Google's free-tier price table lists context caching as "Not available". | high (reported), low (why) | RESULTS.md cache hit column; `.../agent/pi.txt` usage `cacheRead` |
