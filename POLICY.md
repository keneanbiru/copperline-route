# Routing policy, in plain words

The rules live in [`policy/policy.json`](policy/policy.json) (version shown in its `version` field) and the
prices in [`prices/prices.json`](prices/prices.json). Changing the policy needs no code change. Every rule
below appears by name in the decision records (`traces/`), so each choice can be traced back to a rule.

## Who decides what

1. An **engine** reads how the task is going and suggests: move up, stay, or move down.
   There are two engines, and neither uses an AI model:
   - `rules`: fixed limits ("three failed commands in a row means move up").
   - `score`: adds the same warning signs into one score, so several small signs together can also move it.
2. The **policy** then has the final word. It can hold, raise, or block what the engine suggested.
3. Before any change of model, the plugin **prices the change**: what the next call costs if we stay, and
   what it costs if we switch. That estimate is written down, and the provider's real usage is
   written next to it after the call.

## Limits at a glance (policy version 1.2.0)

| Item | Value |
|---|---|
| Allowed models | only the three entries in the ladder below; nothing else is ever called |
| Cost ceiling per task | $0.40 at list prices (`CEILING`); actual spend is $0 on free tiers |
| Latency target | median call under 30 seconds, reported in every receipt as met or missed (`LATENCY`) |
| Minimum tier for sensitive paths | strong (`SENSITIVE`) |

## The ladder

| Rung | Model | Thinking effort | Used for |
|---|---|---|---|
| cheap | Nemotron 3.5 Lightning (NVIDIA; OpenRouter as backup host) | medium | reading, searching, simple edits |
| strong | Gemini 3.5 Flash-Lite (Google) | medium | when the cheap model struggles |
| strong-high | Gemini 3.5 Flash-Lite (Google) | high | when the strong model also struggles |

List prices per million tokens: Gemini $0.30 in / $2.50 out; Nemotron $0.025 in / $0.10 out (12x and 25x
cheaper). Actual spend is $0: every route is a free tier. Prices name their source and date in `prices.json`.

## The rules

| Rule (name in the traces) | What it does |
|---|---|
| Start | A task starts on the cheap rung (`start.mode: cheap-first`). An alternative, `plan-strong`, lets the strong model plan until its first successful edit, then hands over to the cheap one. |
| Step up (engine) | Move one rung up if any of these happen: 3 failed commands in a row; 2 failing test runs since the last pass; the same file edited 4 times recently; 12 calls without a successful edit. A search that finds nothing is not a failure. |
| Step down (engine) | Move one rung down after a test run passes, or after 6 calls on the rung with no warning sign. |
| `COST` | Moving down to another model only happens if the switch pays for itself within 5 calls. Lowering the effort on the same model is not checked. Moving up is for quality and is never blocked by cost. |
| `HOLD` | No second move within 3 calls of the last one, to avoid flip-flopping (each switch can throw away the provider's cache). |
| `FLOOR` | A prompt over 200,000 tokens always goes to the strong rung (the cheap model holds 262,144 at most). |
| `BUDGET` | At most 60 strong calls per task; after that the task stays cheap (unless a floor applies). |
| `CEILING` | Once the task's own calls have cost $0.40 at list prices, new calls go to the cheap rung (unless a floor applies). Sub-tasks are not counted toward it. |
| `SENSITIVE` | Floor. While a file whose path contains auth, login, passw, secret, token, credential, crypt, secur, permission, payment, billing or migration was read, edited, written or named in a shell command in the last 6 tool calls, or after any successful edit to such a file, every call runs on at least the strong rung. A sub-task whose file list matches also runs on at least strong. The match uses the real file paths in the tool calls, never a label someone set. |
| `LATENCY` | A call slower than 120 seconds rests its host for 60 seconds, but only if another host on the same rung can take the next call. It never moves the task to another rung. |
| Order | The engine answers first. Then the limits that lower the rung (`BUDGET`, `CEILING`). Then the floors (`FLOOR`, `SENSITIVE`), last, so no engine, limit or text in the task can push a call below a floor. Two exceptions, both about keeping the task running: while the strong host is resting after a refusal, calls go to whatever model can answer (`FALLBACK`), even below a floor; and side requests (`DIRECT`) always go to the cheapest model. |
| `COLD` | When the current model's cache is already lost (after a compaction, or idle longer than the cache lifetime), a switch throws nothing away. Then the task steps down after 2 calm calls instead of 6, and `HOLD` does not apply. Trouble signals and floors still count. |
| `EFFORT` | A change of thinking effort is priced and counted like a switch, because Gemini keeps a separate cache for each effort: the first call at a new effort starts with none. |
| `PLAN` | Only in `plan-strong` mode: the planning phase (until the first successful edit, at most 8 calls) and the hand-over. |
| `DIRECT` | Side requests such as compaction summaries go to the cheapest usable model. |
| `SUBTASK` | A sub-task runs in a fresh, empty context from a written spec: `explore` and `verify` on cheap, `implement` on strong. At most 6 per task. Fresh context means no cache to lose. |

## When a provider refuses

| Rule | What it does |
|---|---|
| `E429` | Rate limit: that host rests for as long as the provider says, or 60 seconds if it does not say (6 hours if the message says the daily quota is used up), and the call goes to the next host or rung. |
| `E413` | Request too large: the call goes to the model with the largest context window. |
| `E503` / `EOTHER` | Server error or anything unknown: retry the same host once, then move on, to at least the strong rung if it is usable. |
| `REROUTE` | Errors Pi itself will not retry (a bad key, a used-up quota, a rejected request) are routed to another host, at most 3 times per host. A per-minute limit does not count toward the 3. |
| `FALLBACK` | Routing never stops the run: if every host is resting, any pool model with a key is used, even below a floor. |

## Switching it off

`/route off` in Pi, `pi --route-off`, or `COPPERLINE_ROUTING=off`: every call then goes to the pinned
strong model (`pinned_model_when_off`). `/route on` resumes.
