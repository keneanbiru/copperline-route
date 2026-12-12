#!/bin/bash
# Run one configuration through Harbor on a list of SWE-rebench task ids.
# Usage: eval/run-config.sh A|B|Best ID [ID...]      (no ids: every id in HELDOUT.md)
# Env:   KEYS_FILE (default ./keys.env) with GEMINI_API_KEY, NVIDIA_API_KEY, OPENROUTER_API_KEY; OUT (default ./jobs)
set -euo pipefail
cd "$(dirname "$0")/.."
CONFIG=${1:?usage: eval/run-config.sh A|B|Best [task id...]}; shift
case $CONFIG in
  A)    export COPPERLINE_PLUGIN=0; MODEL=google/gemini-3.5-flash-lite ;;
  B)    export COPPERLINE_PLUGIN=0; MODEL=nvidia/nvidia/nemotron-3.5-lightning-30b-a3b ;;
  Best) export COPPERLINE_PLUGIN=1; MODEL=copperline/auto ;;
  *)    echo "unknown configuration: $CONFIG" >&2; exit 2 ;;
esac
KEYS_FILE=${KEYS_FILE:-keys.env}; OUT=${OUT:-jobs}
[ -f "$KEYS_FILE" ] || { echo "no keys file: $KEYS_FILE" >&2; exit 2; }
IDS=("$@")
[ ${#IDS[@]} -gt 0 ] || mapfile -t IDS < <(grep -oE '^- [A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+' HELDOUT.md | cut -c3-)
for id in "${IDS[@]}"; do
  PYTHONPATH=. harbor run -t "swe-rebench/$id" -a harbor_adapter.copperline_pi:CopperlinePi -m "$MODEL" \
    --ak max_turns=60 --max-retries 1 -n 1 -y -o "$OUT" --job-name "$CONFIG-$id" --env-file "$KEYS_FILE" \
    --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' --ae 'NVIDIA_API_KEY=${NVIDIA_API_KEY}' --ae 'OPENROUTER_API_KEY=${OPENROUTER_API_KEY}'
done
