"""Does a change of thinking effort keep Gemini's cache? Read from the held-out Best traces; no new calls.

For every answered Gemini call whose effort differs from the previous answered Gemini call in that run, print the
cached tokens reported, next to the prompt size of the last answered Gemini call made at ANY effort and at the SAME
effort. Run: python3 eval/effort-cache.py
"""
import glob, json

first, back = [], []
print("| Run | Call | Effort | Prompt | Cached | Last prompt, any effort | Last prompt, same effort |\n|---|---|---|---|---|---|---|")
for f in sorted(glob.glob("traces/*.jsonl")):
    recs = [json.loads(line) for line in open(f)]
    usage = {r["decision"]: r for r in recs if r["kind"] == "usage"}
    last, prev = {}, None
    for d in recs:
        if d["kind"] != "decision" or not d["to"].startswith("google/"):
            continue
        u = usage[d["id"]]
        if u["error"] or not u["promptTokens"]:
            continue
        effort = d["thinking"]
        if prev and prev != effort:
            cached = u["reported"]["cacheRead"]
            (back if effort in last else first).append((cached, last.get(effort)))
            print(f"| {f[7:-6]} | {d['call']} | {prev} to {effort} | {u['promptTokens']} | {cached} | {last[prev]} | {last.get(effort, 'none')} |")
        last[effort], prev = u["promptTokens"], effort
print(f"\nFirst call at an effort not used before in the run: {len(first)}, with any cached tokens: {sum(c > 0 for c, _ in first)}")
print(f"Return to an effort used before: {len(back)}, with any cached tokens: {sum(c > 0 for c, _ in back)}")
