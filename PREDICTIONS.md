# Predictions

Written before any held-out run, against policy 1.1.0 and plugin 1.0.0. For each scenario of our interim
submission: the probability (0 to 1) that **this plugin causes it in our own held-out runs this week**
(the 5 Best runs), with the reasons. Each scenario is stated as something the traces can show or rule out,
so `FAILURES.md` can score it (Brier score: mean of (p − outcome)², outcome 1 if it happened, 0 if not).

| # | Interim scenario | What would count as "it happened" in our runs | p |
|---|---|---|---|
| A | Cheap tasks got slow | In a Best run, a provider refuses a call for going over its rate limit (HTTP 429 or "rate limit"), so the call waits or is rerouted (`E429` in a decision or a `reroute` event). | 0.35 |
| B | The budget that vanished | The plugin's own cost or cache figures are wrong because it reads a usage field wrongly: a receipt or usage record whose cached-input or cost figure disagrees with the token counts the provider reported for the same calls. | 0.10 |
| C | Payment work passed the safety switch | Code on a sensitive path (as `POLICY.md` defines it) is changed by a call that ran on the cheap model, so the `SENSITIVE` floor did not hold. | 0.25 |

## Reasons

**A (0.35).** Gemini's free tier allows 15 requests a minute per key, and the plugin keeps its host
cool-downs inside one Pi process. Two runs at once share one key, and neither knows what the other
sends, so together they can pass the limit while each stays under it. Against: most Best calls go to the
cheap model on NVIDIA, which answered 8 calls back to back with no refusal in our test, and we will run
at most two tasks at a time. A, which runs only on Gemini, does not count here: it has no plugin.

**B (0.10).** The plugin reads usage from Pi's normalised message (`input`, `cacheRead`, `cacheWrite`,
`output`), not from each provider's raw field names, and prices it from one table. A wrong field would
show as cached tokens of 0 where the provider reported a cache hit. Gemini's free tier really does report
0 cached tokens (caching is not offered there), and the plugin records that as a finding
(`cache_learned`), not as an error. Against 0: we have seen only one provider (NVIDIA) report cached
tokens, so a different provider format in a long run is untested.

**C (0.25).** The floor uses the real file paths in the agent's tool calls, including paths inside shell
commands, never a label. It can still miss: a file changed by a script whose name does not mention it, a
path outside the pattern list, a change made more than 6 tool calls after the file was last named and not
through the edit tool, or a retry after an error that the fallback sends to the cheap model. Whether it
can happen at all depends on whether the held-out fixes touch such paths, which we do not know before
running.
