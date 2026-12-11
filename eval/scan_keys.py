"""Fail if any API key (or a known key prefix) appears in the repository files.

Usage: python3 eval/scan_keys.py <keys.env> [path ...]   (run before every commit)
The keys file stays outside the repository; this script never prints a key.
"""
import os
import sys

keys_file, *paths = sys.argv[1:]
keys = [line.split("=", 1)[1].strip() for line in open(keys_file) if "=" in line and not line.startswith("#")]
# Prefixes are joined at run time so this file does not match itself.
patterns = [k for k in keys if k] + ["AI" + "za", "sk-" + "or-v1-", "nv" + "api-"]
hits = 0
for base in paths or ["."]:
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in (".git", "node_modules")]
        for name in files:
            path = os.path.join(root, name)
            try:
                text = open(path, "rb").read().decode("utf8", "replace")
            except OSError:
                continue
            for p in patterns:
                if p in text:
                    hits += 1
                    print(f"KEY FOUND in {path} (pattern starting {p[:4]})")
print(f"scan done: {hits} hit(s)")
sys.exit(1 if hits else 0)
