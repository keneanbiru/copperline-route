#!/bin/bash
# The script used for the held-out runs, unchanged. Paths are those of the machine it ran on.
# Usage: run-lane.sh CONFIG [CONFIG...]   CONFIG = A | B | Best. Runs each config on every held-out id, in order.
. ~/copperline-final/work/harbor-env.sh
cd ~/copperline-final/copperline-route
OUT=~/copperline-final/work/jobs/heldout; mkdir -p $OUT
declare -A IMG=(
 [copier-org__copier-2646]=copier-org_1776_copier-2646
 [nesquena__hermes-webui-330_interface]=nesquena_1776_hermes-webui-330_interface
 [pyinfra-dev__pyinfra-1679_interface]=pyinfra-dev_1776_pyinfra-1679_interface
 [olofk__fusesoc-776_interface]=olofk_1776_fusesoc-776_interface
 [sigma67__ytmusicapi-909_interface]=sigma67_1776_ytmusicapi-909_interface
)
ORDER=(copier-org__copier-2646 nesquena__hermes-webui-330_interface pyinfra-dev__pyinfra-1679_interface olofk__fusesoc-776_interface sigma67__ytmusicapi-909_interface)
KEYS=(--env-file ~/.config/copperline/keys.env --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' --ae 'NVIDIA_API_KEY=${NVIDIA_API_KEY}' --ae 'OPENROUTER_API_KEY=${OPENROUTER_API_KEY}')
for cfg in "$@"; do
 for id in "${ORDER[@]}"; do
  job="heldout-$cfg-$id"
  [ -f "$OUT/$job/result.json" ] && { echo "$(date -u +%H:%M) skip $job (done)"; continue; }
  until docker image inspect "swerebench/sweb.eval.x86_64.${IMG[$id]}:latest" >/dev/null 2>&1; do sleep 60; done
  rm -rf "$OUT/$job"
  case $cfg in
   A)    export COPPERLINE_PLUGIN=0; model=google/gemini-3.5-flash-lite ;;
   B)    export COPPERLINE_PLUGIN=0; model=nvidia/nvidia/nemotron-3.5-lightning-30b-a3b ;;
   Best) export COPPERLINE_PLUGIN=1; model=copperline/auto; export COPPERLINE_RUN_ID="$job" ;;
  esac
  echo "$(date -u +%H:%M) start $job"
  harbor run -t "swe-rebench/$id" -a harbor_adapter.copperline_pi:CopperlinePi -m "$model" --ak max_turns=60 --max-retries 1 \
    "${KEYS[@]}" -n 1 -y -o $OUT --job-name "$job" > "$OUT/$job.log" 2>&1
  r=$(python3 -I -c "import json,glob,sys;t=[p for p in glob.glob(sys.argv[1]+'/*/result.json')];r=json.load(open(t[-1])) if t else {};v=(r.get('verifier_result') or {}).get('rewards',{});e=(r.get('exception_info') or {}).get('exception_type');print('reward',v.get('reward'),'exception',e)" "$OUT/$job" 2>&1)
  echo "$(date -u +%H:%M) end $job $r"
 done
done
echo "$(date -u +%H:%M) LANE DONE $*"
