# Failures of the plugin seen in our runs

Every failure of the plugin seen in the five held-out Best runs (plugin 1.0.1, policy 1.1.0), each matched to a
PREDICTIONS.md scenario where one fits. Checked with `python3 eval/scenarios.py runs/heldout` against
`runs/heldout/Best/*/*/agent/copperline/decisions.jsonl` and `.../agent/pi.txt`. A task the agent did not
solve is not by itself a plugin failure; those are in RESULTS.md.

## Prediction score

| Scenario | Predicted p | Happened in our Best runs? | (p − outcome)² |
|---|---|---|---|
| A: rate-limit refusals slow a run | 0.35 | **yes**, in 4 of 5 runs (10 refusals) | 0.4225 |
| B: the plugin misreads usage | 0.10 | no | 0.0100 |
| C: sensitive-path change on the cheap model | 0.25 | no | 0.0625 |
| **Brier score** (mean) | | | **0.165** |

PREDICTIONS.md is kept as committed, so one of its reasons is now known to be wrong: under B it says Gemini's free
tier reports 0 cached tokens. In the runs it reported cache reads on most calls (CLAIMS.md, item 20).

## 1. Rate-limit refusals from Gemini (scenario A): happened, and we predicted the wrong cause

- **What:** Gemini refused 10 calls with HTTP 429 in four Best runs: hermes-webui 6, fusesoc 2, pyinfra 1, ytmusicapi 1.
  Every one was the free tier's limit of 250,000 input tokens a minute, worded by Google as "You exceeded
  your current quota … retry in N s".
- **What the plugin did:** each time it rested Gemini for the seconds Google gave (17 to 59) and sent the
  retry to Nemotron (`reroute` events). No run ended on a refusal. Each refusal still cost a failed request
  and kept the run on the cheap model until Gemini's rest was over.
- **Why the prediction missed:** we expected refusals only if two runs shared the key, and counted requests
  per minute. One run alone was enough: the median Gemini call sent about 32,000 prompt tokens (the largest 118,000), so
  about eight quick calls passed 250,000 tokens in a minute. The estimator prices tokens but the policy has no
  token-per-minute budget, so the plugin cannot avoid the limit, only recover from it.

## 2. The step-down rule never brought a run back to the cheap model (no scenario fits)

- **What:** the rule fired once in the five Best runs: pyinfra call 28, after a passing test run, from Gemini at high
  effort to Gemini at medium. Two failing test runs put it back on high at call 31. It never moved a run from Gemini
  to Nemotron: all 10 such moves were reroutes around a per-minute refusal, and 9 of the 10 were followed by a move up
  again. As a result 150 of 271 Best calls (55%) ran on Gemini, and Best's total reference cost ($0.62) was 10 times
  B's ($0.06).
- **Why:** step-down needs a moment with no trouble signal, then a passing test run or 6 calm calls. "Calls without a
  successful edit" keeps growing until the next edit, and it blocks the other condition too: in pyinfra the last test
  run had passed, but calls 22 to 27 stayed on the top rung because of 21 to 26 calls without an edit. And each
  step goes down only one rung, so from high effort it takes two.
  The rule was written without tuning (KNOWN_GAPS.md, item 2).
### The worst case: copier-2646

- **What:** copier-2646. After 12 cheap calls the plugin stepped up to Gemini ("12 calls without a successful
  edit") and then to high effort. The agent never made an edit in 61 calls; the plugin kept it on Gemini at
  high effort for 43 calls, until the 60-turn limit. 99% of the run's reference cost ($0.1069 of $0.1080) was spent on Gemini.
- **Why:** the step-up rule has no answer for "the strong model is stuck too"; on the top rung it can only stay.
  A on the same task passed with 2 edits in 36 calls, so this run's failure is not the plugin alone, but the
  plugin paid top price for a run that was not moving.

## 3. The plugin misjudged Gemini's cache in two ways (no scenario fits)

- **One note per model, but Gemini has one cache per thinking effort.** After an effort change the plugin expected a
  warm cache. The first call at a new effort reported 0 cached tokens 5 times out of 5 (`eval/effort-cache.py`).
- **Gemini marked non-caching for good.** In hermes-webui two misses in a row (call 16, right after an effort
  change, and call 17, for which we have no explanation) made the plugin mark Gemini as non-caching (`cache_learned`), and it never took that back. The
  next 18 successful Gemini calls that did report cache reads were still priced as cold.
- **Effect:** that run's estimates were three times the reported cost ($0.484 against $0.158). This is not
  scenario B: usage was read and reported correctly; the plugin's belief about the provider was wrong.
- **Fixed after the runs:** 1.1.0 clears the mark at the first reported cache read; 1.1.1 keeps one note per effort.

## 4. Estimates did not match the reported cost (no scenario fits)

- **What:** over 257 calls in the five Best runs the plugin estimated $0.855 and the reported usage cost $0.624:
  37% too high in total, median +19%, mean absolute error 63%. Switches to Gemini were worst (13 calls, 80% too high).
- **Why:** mostly item 3. Without hermes-webui the other four runs were 21% too *low*: first calls at a new effort
  missed the cache, and on calls that hit it only about 92% of the tokens we expected were cached. The fixed guess of
  600 output tokens (median 90) pushes the other way, by less.
- **Effect:** none on the choices made: no step-down was ever blocked by `COST`. An offline replay with both fixes
  gives −9% in total and a 33% mean absolute error (`node eval/switch-economics.ts`).
## 5. Near miss on scenario C (did not happen as defined)

- **What:** no file matching a sensitive pattern was changed in any Best run, so scenario C could not happen.
  The floor fired once (ytmusicapi: `oauth.json` read, call moved to Gemini). But in hermes-webui the fix
  changed how an API key is stored (`api/onboarding.py`, test `test_api_key_set_in_os_environ_after_apply`),
  and 2 of the 3 edits to that file ran on the cheap model. The path matched no pattern, so the floor did not
  apply. This is the gap KNOWN_GAPS.md names: the floor matches names, not content.

## 6. Failures seen before the held-out runs, in our platform tests

- **Gemini rejected a switched conversation** (HTTP 400, missing thought signature). Fixed by the signature repair
  (DESIGN.md, What a switch loses).
- **Per-minute limit treated as a daily quota:** plugin 1.0.0 would have rested Gemini for 6 hours. Found from an A run
  and fixed in 1.0.1 before any Best run (KNOWN_GAPS.md, item 3). Related to scenario A.

## What did not fail

- Scenario B: the plugin reads the usage fields Pi has already normalised, so no provider field name could be
  misread. The receipt's token totals equal the sums of the provider-reported usage in Pi's event stream,
  in all five runs.
- No `router_error` or `plugin_error` event; no run ended on a provider error; the Gemini signature repair
  produced no HTTP 400 in any run.
