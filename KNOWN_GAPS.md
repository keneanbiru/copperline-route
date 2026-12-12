# Known gaps

Every gap we know of, with what it affects.

## How the runs were made

1. **Five tasks, one run each.** Each configuration ran once on each of the 5 held-out ids. One run per
   task cannot separate the plugin's effect from luck: the same agent can pass a task on one run and fail it
   on the next. No claim in CLAIMS.md rests on a difference of one task.
2. **No tuning.** The step-up and step-down thresholds (POLICY.md) were set by judgement before any held-out
   run and were not tuned on other tasks, to keep the free-tier quota for the held-out runs.
3. **Changes after PREDICTIONS.md (commit 17dd94a).** One bug fix and one helper were committed before any
   Best run (commit 4c1c35b, plugin 1.0.0 to 1.0.1): the router treated Google's per-minute limit as a daily
   quota (6-hour rest instead of the 31 seconds Google asked for), and the helper below was added for A and B.
   The policy (1.1.0) did not change. All five Best runs used plugin 1.0.1.
   **After the runs, and after seeing their results,** we released plugins 1.1.0 and 1.1.1 and policy 1.2.0: the `COLD` rule, a
   fix so that a model marked non-caching is unmarked when it reports a cache read, an engine confidence in the
   records, a fresh prompt-size estimate after a compaction, one cache note per
   thinking effort (1.1.1), and `/route why` in plain sentences (it printed the raw
   record before). The held-out runs were not
   repeated, so **RESULTS.md describes 1.0.1, not the code at the final commit**. `COLD` would not have changed
   them: no run had a compaction, and the longest pause between calls was 72 seconds against a 300-second lifetime.
   The estimate fixes could change a choice only through `COST`, which never came up. The new versions were run on
   small local tasks, each test on the build of that moment (its folder name gives the version), and 1.1.0 once through Harbor, on pelita-863 (not a held-out task). **That
   Harbor run failed the task's tests**; the same task passed once with plugin 1.0.0. `COLD` did not fire in it and
   every move came from rules that 1.0.0 also had, so we read it as run-to-run variation, but one run each cannot
   prove that (`runs/platform/2026-12-12_plugin-1.1.0-harbor-pelita863`, `runs/platform/2026-12-11_harbor-smoke`).
   To get the code that ran: `git checkout 4c1c35b`. The weak step-down rule (FAILURES.md, item 2) is not fixed.
4. **A and B load a helper, `harness/wait-on-limit.ts`.** Plain Pi 1.9.1 ends the task when Google says
   "quota exceeded", even for a per-minute limit. The first A run on copier-2646 ended that way at call 24
   (kept as evidence, not as a result: `runs/platform/2026-12-11_A-copier-stopped-on-per-minute-limit`).
   The helper waits the delay Google states and retries the same model. It does not route. Without it,
   A's results would measure the limit, not the model.
5. **B on copier-2646 ran before the helper existed.** It made 61 calls with 0 errors (no rate-limit refusal),
   so the helper would have changed nothing in that run.
6. **Run order and quota.** Gemini's free tier allows 500 requests a day. To keep it for Best, the Best runs
   ran before the last four A runs. No run received a daily-limit refusal.
7. **A turn limit of 60** (`--ak max_turns=60`), the same for every configuration. A run that reaches it is
   stopped and scored on what it changed so far. RESULTS.md marks those runs.
   A refused request counts as a turn: Harbor's turn-limit extension counts every Pi `turn_end`, and a
   provider error ends a turn (A on hermes-webui: 61 turn ends, 10 of them per-minute refusals). A run with
   more refusals therefore had fewer useful turns. A on Gemini lost the most; RESULTS.md shows the error count
   of every run so the loss can be read off.
8. **One run was repeated because Google was down.** A on fusesoc-776 ended after 18 calls when Gemini answered
   four 503 "high demand" errors in a row (five in the run) and Pi stopped retrying. Rule, applied to all 15 runs: a run whose
   last model reply was a provider error is set aside and run once more. Only this run met it. The first
   attempt is kept: `runs/platform/2026-12-11_A-fusesoc-ended-on-provider-503`.
9. **Retries of a whole trial.** Harbor was run with `--max-retries 1`, which repeats a trial only after an
   infrastructure exception (for example a container that fails to start). It never happened: every job has one trial.

## The plugin

10. **Cache prices partly assumed.** Cache-write prices, cache lifetime (300 s) and minimum cacheable size
   (1,024 tokens) are marked "assumed" in prices.json; the providers publish none for these free endpoints.
   The cheap model's price is OpenRouter's list price for the same model, as NVIDIA publishes none.
11. **The Gemini signature repair uses an undocumented value.** `skip_thought_signature_validator` comes
    from Pi's own `google-interactions` adapter, not from Google's documentation. It worked in every run we
    saw, but Google could stop accepting it.
12. **Gemini caching contradicts Google's table.** Google's free-tier price table lists context caching as
    "Not available", yet Gemini reported cached tokens in our Harbor runs. We price what is reported.
13. **Rate-limit state is per process.** Each Pi process keeps its own host cool-downs. Two runs sharing a key
    do not see each other's calls (PREDICTIONS.md, scenario A). We ran at most one Gemini-heavy run at a time.
14. **The `score` engine was only unit-tested.** All held-out Best runs used the `rules` engine.
15. **The sensitive-path floor matches names, not content.** A sensitive change in a file whose path matches no
    pattern, made by a script whose name does not mention the file, is not seen.
16. **The cost ceiling ignores sub-tasks.** Sub-task usage is traced and added to the receipt but not counted
    toward `cost_ceiling_usd_per_task`.
17. **`max_calls_per_task` is logged, not enforced.** Harbor's turn limit enforces the cap.
18. **Level 2 routing was not used in the held-out runs.** The `delegate` tool depends on the model choosing it, and in the five Best runs it never did (0 sub-tasks). Sub-task routing is shown only in the platform run `runs/platform/2026-12-11_plugin-local-4-stepup-subtask`.
19. **The receipt's "cost if pinned" prices the same tokens at the strong model.** A pinned run would take a
    different path, so the measured A runs are the real comparison, not that estimate.
20. **No LLM engine.** Both engines are our own and use no LLM. Jev or another hosted decision model was not tried.
21. **A call can run below a floor while the strong host is resting.** After a refusal, calls go to any model that can
    answer until the rest is over, even if a sensitive path is in play. In the Best runs none of the 6 decisions with
    a sensitive path ran on the cheap model, but nothing prevents it. Compaction summaries ignore floors too.
22. **The task outcome is not in the plugin's own records.** The plugin cannot know it: Harbor runs the tests after Pi
    has ended. `eval/join-traces.py` adds it, with the reported usage, to each decision in `traces/joined/`.
23. **Engine confidence is missing from the held-out traces.** It was added in plugin 1.1.0. It is a fixed formula,
    not checked against outcomes, and the policy does not use it.
24. **The plugin never recovers from being stuck on the top rung.** It has no rule for "the strong model is stuck too"
    (FAILURES.md, item 2).
25. **The plugin edits outgoing requests to Gemini outside sub-tasks.** It adds one marker field to tool calls made by
    another model (`context_repair` events); without it Gemini refuses the request. No text is changed, and the same
    bytes are added each time, so the cached prefix still matches. DESIGN.md (What a switch loses) says why.
26. **Compaction was tested only in one small scripted Pi session; no held-out run compacted.** Known limits after one: the
    signals see only the history that is left, so the cost ceiling and an earlier edit to a sensitive file can be
    forgotten; the first prompt-size estimate is a rough count of characters (14,526 estimated, 26,647 reported in our
    test); and the usage of the summary request itself is not recorded or added to the receipt.
27. **One cache per effort is our measurement, not Google's documentation.** It rests on one model on the free tier
    (CLAIMS.md, item 16). The policy does not use it yet: the step from medium to high effort costs about as much as a
    switch to Gemini from another model, and the ladder still takes it whenever trouble continues.

## Security

28. **The task container could read our API keys, and one fragment reached a run log.** Harbor passes the keys
    to the task container as environment variables. In A on hermes-webui the task's own tests read
    `OPENROUTER_API_KEY`, and a failing test printed it, shortened by pytest to its first 12 and last 13
    characters. That fragment was in the run's tool output, so it was also sent to Gemini as part of the
    conversation. The full key never appeared in any file. We replaced the fragment with
    `<REDACTED-OPENROUTER_API_KEY-start>` / `-end>` in the three affected files before committing
    (`runs/heldout/A/nesquena__hermes-webui-330_interface/*/agent/pi.txt`, `trajectory.json`, and the Pi
    session file); nothing else in those files changed, and every figure in RESULTS.md is the same before
    and after. Improvement not made in these runs: A and B received all three keys, though each needs only
    one; passing only the needed key would have kept the OpenRouter key out of A entirely.
