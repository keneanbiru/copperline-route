# Memo: model routing for Pi

**To:** VP of Engineering, Copperline · **From:** copperline-route team · **Date:** 12 December 2026

## Recommendation

**Do not turn routing on for engineers yet.** Keep Pi pinned to the strong model. Ship the plugin with
routing off, so its records and receipts can be collected, and decide again after one fix (below) and a test
on at least 20 tasks.

## What we measured

Five real coding tasks from SWE-rebench (bug fixes in open-source projects, judged by each project's own
tests), each run once in three ways. Costs are at list prices; our actual spend was $0 on free tiers.

| | Tasks passed | Cost for all five | Cost per passed task |
|---|---|---|---|
| Pinned to the strong model (Gemini 3.5 Flash-Lite) | **2 of 5** | $0.85 | **$0.42** |
| Pinned to the cheap model (Nemotron 3.5 Lightning) | 1 of 5 | $0.06 | $0.06 |
| Routing (our plugin) | 1 of 5 | $0.62 | $0.62 |

## What routing saved and what it cost

- **Saved:** 26% of the strong model's total cost on these five tasks.
- **Cost:** one task. Routing passed 1 of 5 where the strong model passed 2, so per passed task it was dearer.
  On the task routing lost, the agent stalled and routing kept paying for the strong model for 43 calls.
- **Why it saved so little:** it moved up to the strong model when a task showed trouble, as designed, but it
  its step-down rule never brought a task back to the cheap model: "too many calls without an edit" kept blocking it.
  55% of its calls ran on the strong model. This is the one fix we would make before a second test.
- **Speed:** no visible cost. Median call time 5.7 s with routing, 5.2 s strong, 6.0 s cheap.
- Five tasks with one run each is a small test: a one-task difference can be chance. The direction is still
  clear enough to say routing has not earned its place yet.

## What an engineer will see

Nothing changes in how Pi is used. With routing on, Pi shows the model as `copperline/auto`. `/route` shows
the current model and why; `/route why` explains the last decision; `/route receipt` gives the task's model
mix, cost and cache use. When a provider refuses a call (we saw this often on Google's free tier), the call is
moved to the other model and the work carries on. Every decision is written to a log the team can audit.

## How to turn it off

In Pi, type `/route off` (and `/route on` to resume). For a whole team, set `COPPERLINE_ROUTING=off`, or start
Pi with `--route-off`. Every call then goes to the pinned strong model. Nothing else changes.

## One finding for the platform team

Google's free tier answers a 30-second per-minute limit with "You exceeded your current quota". Pi treats
those words as final and stops the task. We lost one strong-model run to it before we added a helper that waits
and retries. Any team running Pi on Google's free tier will hit this. Details: CLAIMS.md item 19.
