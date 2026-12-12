# Results

A, B and Best on the five held-out ids in [HELDOUT.md](HELDOUT.md), one run each. Every figure below is
computed by [`eval/results.py`](eval/results.py) from the Harbor output in [`runs/heldout/`](runs/heldout)
(also written to `runs/heldout/results.json`); none is typed by hand. Nothing else is reported here.

- **A:** Pi 1.9.1 pinned to `google/gemini-3.5-flash-lite`. **B:** pinned to `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b`.
  **Best:** `copperline/auto` (plugin 1.0.1, policy 1.1.0, rules engine). Same turn limit (60) for all.
- **Costs are reference costs**: the token counts each provider reported, priced at the list prices in
  `prices/prices.json`. **Actual spend: $0** for every run (free tiers).
- **Passed** = the task's own tests passed (Harbor verifier reward 1.0).

## Summary

| Configuration | Passed | Cost per passed task: cached input | uncached input | output | total | Total reference cost | Cache hit rate | Median latency per call | Median wall-clock per task | Switches |
|---|---|---|---|---|---|---|---|---|---|---|
| A | 2/5 | $0.1446 | $0.1519 | $0.1269 | $0.4234 | $0.8468 | 90.5% | 5.2 s | 11.3 min | 0 |
| B | 1/5 | $0.0399 | $0.0117 | $0.0099 | $0.0615 | $0.0615 | 94.5% | 6.0 s | 8.7 min | 0 |
| Best | 1/5 | $0.1506 | $0.3156 | $0.1576 | $0.6237 | $0.6237 | 85.4% | 5.7 s | 9.3 min | 38 |

Definitions. Cost per passed task = the configuration's total reference cost over all 5 tasks, divided by the
number of tasks passed. Cache hit rate = cached input tokens / all input tokens. Latency = the provider call
time Pi recorded (`durationMs`) for each call. Wall-clock = the agent's own run time per task (Harbor
`agent_execution`), without container start-up and tests. Switches = the receipt's count of changes of model
or thinking level.

## What the table shows

- **Best did worse than A.** A passed 2 of 5 (copier, fusesoc); Best passed 1 (fusesoc), the same as B.
  On copier, A passed and Best did not: in that run the agent never made an edit, and the plugin kept it on
  Gemini at high effort for 43 calls (FAILURES.md, item 2).
- **Best cost less than A in total but more per passed task.** Over all five tasks Best's reference cost was
  $0.62 against A's $0.85 (26% less). Because it passed one task fewer, its cost per passed task was $0.62
  against A's $0.42.
- **Best did not cost close to B.** 150 of Best's 271 calls (55%) ran on Gemini, which costs 12x more per input
  token and 25x more per output token. The plugin moved from Nemotron to Gemini 14 times: 13 on trouble signals (in
  the traces: failing test runs 7 times, failed tool calls in a row 3, calls without a successful edit 5; a decision
  can name more than one) and once for a sensitive path (`SENSITIVE`). **Its step-down rule never brought a run back
  to Nemotron.** The rule fired once, in pyinfra (call 28, after a passing test run), and only lowered Gemini's
  effort from high to medium; 3 calls later the effort went up again. All 10 moves back to Nemotron were reroutes
  around Gemini's per-minute limit, and 9 of the 10 were followed by a move up again (FAILURES.md, item 2).
- **The 38 switches** are those 24 changes of model plus 14 changes of thinking effort on Gemini.
- **B was by far the cheapest** ($0.06 for all five) and passed the one task (fusesoc) that all three passed.
- **Refusals.** A received 32 failed replies (31 per-minute 429s, each waited out by the helper, and one 503), Best 12 (ten 429s and two 503s), B none. Each
  failed reply used one of the 60 turns (KNOWN_GAPS.md, item 7).
- **Five tasks, one run each**, so a difference of one task is within what chance alone can produce.

## Per task

| Task | Config | Test | Calls | Errors | Turn limit | Reference cost | Cache hit | Agent wall-clock | Switches | Rate-limit waits | Models |
|---|---|---|---|---|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | fail | 61 | 10 | yes | $0.1985 | 93% | 11.3 min | 0 | 10 | gemini-3.5-flash-lite |
| nesquena__hermes-webui-330_interface | B | fail | 49 | 0 | no | $0.0125 | 95% | 8.7 min | 0 | 0 | nemotron-3.5-lightning-30b-a3b |
| nesquena__hermes-webui-330_interface | Best | fail | 61 | 7 | yes | $0.1580 | 89% | 10.8 min | 18 | 0 | gemini-3.5-flash-lite, nemotron-3.5-lightning-30b-a3b |
| pyinfra-dev__pyinfra-1679_interface | A | fail | 33 | 3 | no | $0.1358 | 88% | 6.1 min | 0 | 3 | gemini-3.5-flash-lite |
| pyinfra-dev__pyinfra-1679_interface | B | fail | 61 | 0 | yes | $0.0102 | 93% | 14.5 min | 0 | 0 | nemotron-3.5-lightning-30b-a3b |
| pyinfra-dev__pyinfra-1679_interface | Best | fail | 46 | 1 | no | $0.1398 | 84% | 7.1 min | 5 | 0 | gemini-3.5-flash-lite, nemotron-3.5-lightning-30b-a3b |
| copier-org__copier-2646 | A | pass | 36 | 3 | no | $0.1566 | 77% | 9.3 min | 0 | 2 | gemini-3.5-flash-lite |
| copier-org__copier-2646 | B | fail | 61 | 0 | yes | $0.0153 | 95% | 18.3 min | 0 | 0 | nemotron-3.5-lightning-30b-a3b |
| copier-org__copier-2646 | Best | fail | 61 | 1 | yes | $0.1080 | 83% | 9.3 min | 4 | 0 | gemini-3.5-flash-lite, nemotron-3.5-lightning-30b-a3b |
| olofk__fusesoc-776_interface | A | pass | 61 | 7 | yes | $0.1776 | 93% | 15.9 min | 0 | 7 | gemini-3.5-flash-lite |
| olofk__fusesoc-776_interface | B | pass | 54 | 0 | no | $0.0120 | 95% | 7.0 min | 0 | 0 | nemotron-3.5-lightning-30b-a3b |
| olofk__fusesoc-776_interface | Best | pass | 56 | 2 | no | $0.1361 | 85% | 10.5 min | 7 | 0 | gemini-3.5-flash-lite, nemotron-3.5-lightning-30b-a3b |
| sigma67__ytmusicapi-909_interface | A | fail | 61 | 9 | yes | $0.1784 | 93% | 11.8 min | 0 | 9 | gemini-3.5-flash-lite |
| sigma67__ytmusicapi-909_interface | B | fail | 61 | 0 | yes | $0.0115 | 94% | 5.9 min | 0 | 0 | nemotron-3.5-lightning-30b-a3b |
| sigma67__ytmusicapi-909_interface | Best | fail | 47 | 1 | no | $0.0819 | 82% | 6.5 min | 4 | 0 | gemini-3.5-flash-lite, nemotron-3.5-lightning-30b-a3b |

"Turn limit: yes" means the run was stopped at 60 turns and scored on what it had changed. "Rate-limit
waits" counts the waits made by `harness/wait-on-limit.ts` in A and B; Best reroutes instead (its refusals are in
the Errors column and in `traces/`).

## Estimates against reported usage (Best)

Every Best call was priced before it was sent. Computed by `node eval/switch-economics.ts` from `traces/`:

| Calls | Number | Estimated | Reported | Total drift | Median drift | Mean absolute error |
|---|---|---|---|---|---|---|
| All | 257 | $0.8547 | $0.6237 | +37% | +19% | 63% |
| Switches to the strong model | 13 | $0.2054 | $0.1144 | +80% | +37% | 177% |
| Switches to the cheap model | 10 | $0.0072 | $0.0065 | +11% | +7% | 20% |
| hermes-webui only | 53 | $0.4844 | $0.1580 | +207% | +14% | 167% |
| The other four runs | 204 | $0.3703 | $0.4658 | -21% | +19% | 36% |

The estimates were too high mainly because the plugin misjudged Gemini's cache in hermes-webui (FAILURES.md, item 3).

## Where each figure comes from

| Figure | File |
|---|---|
| Passed | `runs/heldout/<config>/<id>/<trial>/result.json` → `verifier_result.rewards.reward` |
| Tokens, costs, cache hit, latency | `.../<trial>/agent/pi.txt`, one `message_end` per call, field `usage` and `durationMs` |
| Wall-clock | `.../<trial>/result.json` → `agent_execution` |
| Switches, Best receipt | `runs/heldout/Best/<id>/<trial>/agent/copperline/receipt.json`; decisions in `traces/<id>.jsonl`; with usage and task outcome joined, `traces/joined/<id>.jsonl` |
| Waits (A, B) | `.../<trial>/agent/copperline/waits.jsonl` |
