#!/usr/bin/env python3
"""Build the RESULTS.md tables from run files only. No number is typed by hand.

Usage: python3 eval/results.py runs/heldout > /tmp/results.md   (also writes runs/heldout/results.json)

Layout read: <root>/<config>/<task id>/  = one Harbor job folder (config.json, result.json, <trial>/...).
Per run it reads:
  <trial>/result.json        test result (verifier reward), timings, exceptions
  <trial>/agent/pi.txt       Pi's JSON events: one message_end per LLM call with the provider's reported
                             usage (input, cacheRead, cacheWrite, output) and durationMs
  <trial>/agent/copperline/  Best only: decisions.jsonl (switches, sub-task usage) and receipt.json
Costs are reference costs at the list prices in prices/prices.json; actual spend was $0 (free tiers).
"""
from __future__ import annotations

import glob
import json
import statistics
import sys
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONFIGS = ["A", "B", "Best"]


def heldout_ids() -> list[str]:
    ids = []
    for line in (REPO / "HELDOUT.md").read_text().splitlines():
        line = line.strip()
        if line.startswith("- ") and "__" in line:
            ids.append(line[2:].strip())
    return ids


PRICES = json.loads((REPO / "prices/prices.json").read_text())["models"]


def ts(s: str | None) -> datetime | None:
    return datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


def secs(block: dict | None) -> float | None:
    if not block:
        return None
    a, b = ts(block.get("started_at")), ts(block.get("finished_at"))
    return (b - a).total_seconds() if a and b else None


def cost(model: str, u: dict) -> tuple[float, float, float]:
    """(cached input, uncached input, output) reference USD."""
    p = PRICES.get(model)
    if not p:
        return (0.0, 0.0, 0.0)
    cached = u.get("cacheRead", 0) * p["cache_read"] / 1e6
    uncached = u.get("input", 0) * p["input"] / 1e6 + u.get("cacheWrite", 0) * p["cache_write"] / 1e6
    out = u.get("output", 0) * p["output"] / 1e6
    return (cached, uncached, out)


def read_run(job: Path) -> dict:
    trials = [Path(p).parent for p in glob.glob(str(job / "*/result.json"))]
    if not trials:
        return {"missing": True}
    trial = sorted(trials)[-1]
    res = json.loads((trial / "result.json").read_text())
    reward = ((res.get("verifier_result") or {}).get("rewards") or {}).get("reward")
    exc = (res.get("exception_info") or {}).get("exception_type")
    calls = []
    pi = trial / "agent/pi.txt"
    if pi.exists():
        for line in pi.read_text(errors="replace").splitlines():
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            if ev.get("type") != "message_end":
                continue
            m = ev.get("message") or {}
            if m.get("role") != "assistant":
                continue
            calls.append({
                "model": f"{m.get('provider')}/{m.get('model')}",
                "usage": m.get("usage") or {},
                "durationMs": m.get("durationMs"),
                "error": m.get("stopReason") == "error",
                "stop": m.get("stopReason"),
            })
    # Best: sub-task (child Pi) calls are not in the parent's pi.txt; take them from the decision records.
    switches = 0
    receipt = None
    cdir = trial / "agent/copperline"
    if (cdir / "decisions.jsonl").exists():
        for line in (cdir / "decisions.jsonl").read_text().splitlines():
            r = json.loads(line)
            if r.get("kind") == "usage" and r.get("level") == "subtask":
                calls.append({"model": r.get("model"), "usage": r.get("reported") or {}, "durationMs": r.get("durationMs"), "error": bool(r.get("error")), "stop": "subtask"})
    if (cdir / "receipt.json").exists():
        receipt = json.loads((cdir / "receipt.json").read_text())
        switches = receipt.get("switches", 0)
    waits = 0
    if (cdir / "waits.jsonl").exists():
        waits = sum(1 for l in (cdir / "waits.jsonl").read_text().splitlines() if '"kind": "wait"' in l or '"kind":"wait"' in l)
    c = [0.0, 0.0, 0.0]
    tok = {"input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0}
    for call in calls:
        for i, v in enumerate(cost(call["model"], call["usage"])):
            c[i] += v
        for k in tok:
            tok[k] += call["usage"].get(k, 0) or 0
    lat = [x["durationMs"] for x in calls if x["durationMs"] is not None and x["stop"] != "subtask"]
    models = sorted({x["model"] for x in calls})
    return {
        "missing": False,
        "trial": str(trial.relative_to(job.parent.parent)) if job.parent.parent in trial.parents else str(trial),
        "reward": reward,
        "passed": reward == 1.0,
        "exception": exc,
        "calls": len(calls),
        "errors": sum(1 for x in calls if x["error"]),
        "hitTurnLimit": bool(calls) and calls[-1]["stop"] == "aborted",
        "models": models,
        "tokens": tok,
        "costUsd": {"cachedInput": c[0], "uncachedInput": c[1], "output": c[2], "total": sum(c)},
        "latenciesMs": lat,
        "agentSeconds": secs(res.get("agent_execution")),
        "trialSeconds": secs({"started_at": res.get("started_at"), "finished_at": res.get("finished_at")}),
        "switches": switches,
        "waits": waits,
        "receipt": receipt,
    }


def fmt_usd(x: float | None, digits: int = 4) -> str:
    return "n/a" if x is None else f"${x:.{digits}f}"


def main() -> None:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else REPO / "runs/heldout")
    ids = heldout_ids()
    data: dict[str, dict[str, dict]] = {cfg: {i: read_run(root / cfg / i) for i in ids} for cfg in CONFIGS}
    (root / "results.json").write_text(json.dumps({k: {i: {kk: vv for kk, vv in r.items() if kk != "receipt"} for i, r in v.items()} for k, v in data.items()}, indent=2))

    out = []
    out.append("| Configuration | Passed | Cost per passed task: cached input | uncached input | output | total | Total reference cost | Cache hit rate | Median latency per call | Median wall-clock per task | Switches |")
    out.append("|---|---|---|---|---|---|---|---|---|---|---|")
    for cfg in CONFIGS:
        runs = [r for r in data[cfg].values() if not r["missing"]]
        passed = sum(1 for r in runs if r["passed"])
        tot = {k: sum(r["costUsd"][k] for r in runs) for k in ("cachedInput", "uncachedInput", "output", "total")}
        per = {k: (tot[k] / passed if passed else None) for k in tot}
        prompt = sum(r["tokens"]["input"] + r["tokens"]["cacheRead"] + r["tokens"]["cacheWrite"] for r in runs)
        hit = sum(r["tokens"]["cacheRead"] for r in runs) / prompt if prompt else None
        lat = [x for r in runs for x in r["latenciesMs"]]
        wall = [r["agentSeconds"] for r in runs if r["agentSeconds"] is not None]
        out.append(
            f"| {cfg} | {passed}/{len(ids)}" + (f" ({len(ids) - len(runs)} missing)" if len(runs) < len(ids) else "")
            + f" | {fmt_usd(per['cachedInput'])} | {fmt_usd(per['uncachedInput'])} | {fmt_usd(per['output'])} | {fmt_usd(per['total'])}"
            + f" | {fmt_usd(tot['total'])} | {'n/a' if hit is None else f'{100 * hit:.1f}%'}"
            + f" | {'n/a' if not lat else f'{statistics.median(lat) / 1000:.1f} s'}"
            + f" | {'n/a' if not wall else f'{statistics.median(wall) / 60:.1f} min'}"
            + f" | {sum(r['switches'] for r in runs)} |"
        )
    out.append("")
    out.append("Per task:")
    out.append("")
    out.append("| Task | Config | Test | Calls | Errors | Turn limit | Reference cost | Cache hit | Agent wall-clock | Switches | Rate-limit waits | Models |")
    out.append("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for i in ids:
        for cfg in CONFIGS:
            r = data[cfg][i]
            if r["missing"]:
                out.append(f"| {i} | {cfg} | MISSING | | | | | | | | | |")
                continue
            prompt = r["tokens"]["input"] + r["tokens"]["cacheRead"] + r["tokens"]["cacheWrite"]
            hit = f"{100 * r['tokens']['cacheRead'] / prompt:.0f}%" if prompt else "n/a"
            test = "pass" if r["passed"] else ("fail" if r["reward"] is not None else f"no result ({r['exception']})")
            wall = "n/a" if r["agentSeconds"] is None else f"{r['agentSeconds'] / 60:.1f} min"
            out.append(f"| {i} | {cfg} | {test} | {r['calls']} | {r['errors']} | {'yes' if r['hitTurnLimit'] else 'no'} | {fmt_usd(r['costUsd']['total'])} | {hit} | {wall} | {r['switches']} | {r['waits']} | {', '.join(m.split('/')[-1] for m in r['models'])} |")
    print("\n".join(out))


if __name__ == "__main__":
    main()
