#!/usr/bin/env python3
"""Check the three PREDICTIONS.md scenarios against the Best run files. Usage: eval/scenarios.py <root with Best/<id>/>"""
import glob, json, re, sys
from pathlib import Path

SENS = re.compile("|".join(json.loads((Path(__file__).resolve().parent.parent / "policy/policy.json").read_text())["sensitive_paths"]["patterns"]), re.I)
root = Path(sys.argv[1])
tot = {"A": 0, "B": 0, "C": 0}
for job in sorted((root / "Best").iterdir()):
    trial = sorted(Path(p).parent for p in glob.glob(str(job / "*/result.json")))[-1]
    recs = [json.loads(l) for l in (trial / "agent/copperline/decisions.jsonl").read_text().splitlines()]
    # A: a rate-limit refusal (429 / rate limit / per-minute quota) on any call
    rate = [r for r in recs if r.get("kind") == "usage" and r.get("error") and re.search(r"429|rate.?limit|quota|resource.?exhausted", r["error"], re.I)]
    # B: receipt figures vs the provider-reported usage in Pi's own event stream
    pi_tok = {"input": 0, "cacheRead": 0, "output": 0}
    for line in (trial / "agent/pi.txt").read_text(errors="replace").splitlines():
        try: ev = json.loads(line)
        except ValueError: continue
        m = ev.get("message") or {}
        if ev.get("type") == "message_end" and m.get("role") == "assistant":
            for k in pi_tok: pi_tok[k] += (m.get("usage") or {}).get(k, 0)
    rc = json.loads((trial / "agent/copperline/receipt.json").read_text())
    r_tok = {k: sum(v.get({"input": "input", "cacheRead": "cacheRead", "output": "output"}[k], 0) for v in rc["modelMix"].values()) for k in pi_tok}
    mismatch = {k: (pi_tok[k], r_tok[k]) for k in pi_tok if pi_tok[k] != r_tok[k]}
    # C: a successful change to a sensitive path made by a call on the cheap model
    calls, cheap_sensitive = {}, []
    for line in (trial / "agent/pi.txt").read_text(errors="replace").splitlines():
        try: ev = json.loads(line)
        except ValueError: continue
        m = ev.get("message") or {}
        if ev.get("type") != "message_end": continue
        if m.get("role") == "assistant":
            for b in m.get("content") or []:
                if b.get("type") == "toolCall": calls[b["id"]] = (m.get("provider"), b.get("name"), b.get("arguments") or {})
        elif m.get("role") == "toolResult" and not m.get("isError"):
            prov, name, args = calls.get(m.get("toolCallId"), (None, None, {}))
            path = str(args.get("path") or args.get("file_path") or "")
            cmd = str(args.get("command") or "")
            changes = name in ("edit", "write") and SENS.search(path)
            shell = name == "bash" and re.search(r"sed -i|>\s*\S|tee |cat <<|patch", cmd) and any(SENS.search(w) for w in re.split(r"[\s'\"<>|;&=()]+", cmd) if "/" in w or "." in w)
            if (changes or shell) and prov != "google":
                cheap_sensitive.append((prov, name, path or cmd[:100]))
    a, b, c = bool(rate), bool(mismatch), bool(cheap_sensitive)
    tot["A"] += a; tot["B"] += b; tot["C"] += c
    print(f"{job.name}: A={a} ({len(rate)} refusals)  B={b} {mismatch or ''}  C={c} {cheap_sensitive[:3]}")
print("runs where it happened:", tot)
