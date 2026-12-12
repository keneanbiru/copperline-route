"""Write traces/joined/<id>.jsonl: one record per decision, with the reported usage and the task outcome added.

The plugin writes a decision before the call and a usage record after it (traces/<id>.jsonl, unchanged). The task
outcome exists only after Harbor has run the task's tests, so it cannot be in those files. This script joins the
three; it computes nothing new. Run: python3 eval/join-traces.py
"""
import glob, json, os

os.makedirs("traces/joined", exist_ok=True)
for f in sorted(glob.glob("traces/*.jsonl")):
    task = os.path.basename(f)[: -len(".jsonl")]
    result = [p for p in glob.glob(f"runs/heldout/Best/{task}/*/result.json")]
    assert len(result) == 1, (task, result)
    reward = json.load(open(result[0]))["verifier_result"]["rewards"]["reward"]
    records = [json.loads(line) for line in open(f)]
    usage = {r["decision"]: r for r in records if r["kind"] == "usage"}
    decisions = [r for r in records if r["kind"] == "decision"]
    with open(f"traces/joined/{task}.jsonl", "w") as out:
        for d in decisions:
            u = usage.get(d["id"])
            d["usage"] = u and {k: u.get(k) for k in ("model", "reported", "referenceCostUsd", "estimatedUsd", "durationMs", "error")}
            d["taskOutcome"] = {"passed": reward == 1.0, "reward": reward, "source": result[0]}
            out.write(json.dumps(d) + "\n")
    print(task, len(decisions), "decisions,", sum(d["usage"] is not None for d in decisions), "with usage, passed:", reward == 1.0)
