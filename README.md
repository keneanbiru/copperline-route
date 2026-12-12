# copperline-route

A routing plugin for the Pi coding agent. For every LLM call (level 1) and every sub-task (level 2) it
picks a model and a thinking level from a small ladder: a cheap model first, a strong model when the run
shows trouble, back down when the trouble is over. Each switch is priced before it is made, and every
decision is written to a JSONL trace. Rules: [POLICY.md](POLICY.md). How it works: [DESIGN.md](DESIGN.md).
Results on the held-out tasks: [RESULTS.md](RESULTS.md).

## Versions

| Part | Version |
|---|---|
| Pi | `@earendil-works/pi-coding-agent` **1.9.1** (pinned) |
| Harbor | **0.28.0** |
| Harbor agent adapter | [`harbor_adapter/copperline_pi.py`](harbor_adapter/copperline_pi.py): `CopperlinePi`, a subclass of Harbor's own `Pi` agent |
| Node.js in the task containers | 22.24.0 (official linux-x64 build) |
| Plugin | 1.1.1 (`plugin/src/index.ts`), policy 1.2.0, prices 1.0.0. **The held-out runs used plugin 1.0.1 and policy 1.1.0** (commit `4c1c35b`); see KNOWN_GAPS.md, item 3 |
| Dataset | `swe-rebench/swe-rebench-leaderboard` |

## Models

| Rung | Model | Provider | List price per 1M tokens, in / out |
|---|---|---|---|
| cheap | `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` (backup host: `openrouter/nvidia/nemotron-3.5-lightning:free`) | NVIDIA (OpenRouter) | $0.025 / $0.10 |
| strong | `google/gemini-3.5-flash-lite` (effort medium, or high on the top rung) | Google AI Studio | $0.30 / $2.50 |

All three are free tiers, so actual spend is $0. Costs in this repository are reference costs at the list
prices in [`prices/prices.json`](prices/prices.json), which names each source and the date it was checked.

## Install the plugin into the pinned Pi

```bash
npm install -g @earendil-works/pi-coding-agent@1.9.1 && git clone https://github.com/keneanbiru/copperline-route && pi install ./copperline-route
```

Then start Pi with the router (Pi runs tools without asking, so use a container):

```bash
export GEMINI_API_KEY=... NVIDIA_API_KEY=... OPENROUTER_API_KEY=...   # never commit these
pi --model copperline/auto
```

Inside Pi: `/route` (status), `/route why` (the latest decisions in plain words), `/route receipt`,
`/route engine score`, `/route off` and `/route on`. To start with routing off: `pi --model copperline/auto --route-off`
or `COPPERLINE_ROUTING=off`; every call then goes to the pinned strong model.

## Run a configuration through Harbor on a list of task ids

```bash
KEYS_FILE=/path/to/keys.env eval/run-config.sh Best copier-org__copier-2646 olofk__fusesoc-776_interface
```

The first argument is the configuration: `A` (Pi pinned to the strong model), `B` (pinned to the cheap model) or
`Best` (Pi with the plugin). With no ids it runs every id in HELDOUT.md. Output goes to `jobs/`.

The keys file holds the three keys and stays outside the repository. Harbor passes them into the task
container only, and Pi runs only inside that container.

Optional, for a slow network: by default Harbor installs Node and Pi inside every task container. To copy
them from the host instead, set `COPPERLINE_LOCAL_NODE` (a Node 22 folder with `bin/node`) and
`COPPERLINE_LOCAL_PI_MODULES` (a `node_modules` folder made with
`npm install @earendil-works/pi-coding-agent@1.9.1`). The adapter then uploads both and skips the download.

[`eval/run-config.sh`](eval/run-config.sh) passes the same Harbor options as the script we used for the held-out runs,
[`eval/run-lane.sh`](eval/run-lane.sh), which has the paths of our machine in it. [`eval/results.py`](eval/results.py) builds the tables in
RESULTS.md from the run files; [`eval/switch-economics.ts`](eval/switch-economics.ts) computes the break-even points and
the estimate comparison, and [`eval/scenarios.py`](eval/scenarios.py) checks the predictions.

## What runs in each configuration

| Config | Model | Extensions loaded |
|---|---|---|
| A | Gemini, pinned | [`harness/wait-on-limit.ts`](harness/wait-on-limit.ts) only |
| B | Nemotron on NVIDIA, pinned | `harness/wait-on-limit.ts` only |
| Best | `copperline/auto` (the router) | `plugin/src/index.ts` |

`wait-on-limit.ts` does not route. Google answers its per-minute token limit with "You exceeded your current
quota … retry in 31s", and Pi 1.9.1 treats "quota exceeded" as final, so a pinned run stopped on a
30-second limit. The helper waits the stated delay and lets Pi retry the same model. (B on copier-2646 ran before
the helper was added; it had no refusals.) Best handles the same
error in the router instead. See KNOWN_GAPS.md.

## Repository map

| Path | What |
|---|---|
| `plugin/src/` | the plugin: `index.ts` (Pi hooks, `/route`, `delegate` tool), `router.ts` (policy), `engines/` (rules, score), `signals.ts`, `estimator.ts`, `trace.ts`, `subtask.ts` |
| `plugin/test/` | unit tests: `cd plugin && node --test test/*.test.ts` |
| `policy/policy.json`, `prices/prices.json` | the versioned policy and price table |
| `harbor_adapter/` | the Harbor agent adapter |
| `harness/wait-on-limit.ts` | the rate-limit helper for A and B |
| `eval/platform/` | the next-call model-change test and the local Docker runner |
| `runs/heldout/{A,B,Best}/<id>/` | Harbor output of every held-out run |
| `runs/platform/` | platform tests and the Harbor smoke runs (not held-out tasks) |
| `traces/` | the Best decision records as the plugin wrote them, one JSONL file per task |
| `traces/joined/` | one record per decision with the reported usage and task outcome added (`eval/join-traces.py`) |

## Credit

No code was forked. The plugin is written against Pi's public extension API (`registerVirtualModel`,
`on(...)`, `registerTool`, `registerCommand`); Pi's source is not copied here. The Harbor adapter subclasses
Harbor's `Pi` agent and calls its methods; Harbor's code is not copied either. The idea of a virtual model
that routes each request follows Pi's own `registerVirtualModel` documentation. All code in this
repository was written for this project, with Claude Code as the coding agent.
