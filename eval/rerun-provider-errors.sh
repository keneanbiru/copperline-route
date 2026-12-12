#!/bin/bash
# After lane 1 finishes: rerun (once) any held-out run whose last model reply was a provider error.
until grep -q 'LANE DONE Best A' ~/copperline-final/work/heldout/lane1.log; do sleep 30; done
J=~/copperline-final/work/jobs/heldout
for job in $J/heldout-*/; do
  job=${job%/}; name=${job##*/}
  t=$(ls -d $job/*/ 2>/dev/null | while read d; do [ -f "$d/result.json" ] && echo $d; done | tail -1)
  [ -z "$t" ] && continue
  last=$(python3 -I -c "
import json,sys;last=None
for l in open(sys.argv[1]):
    try:o=json.loads(l)
    except: continue
    if o.get('type')=='message_end' and o['message'].get('role')=='assistant': last=o['message'].get('stopReason')
print(last)" "$t/agent/pi.txt" 2>/dev/null)
  if [ "$last" = "error" ]; then
    echo "$(date -u +%H:%M) provider-error end: $name -> set aside and rerun once"
    mkdir -p ~/copperline-final/work/jobs/superseded
    mv "$job" ~/copperline-final/work/jobs/superseded/${name}-attempt1-ended-on-provider-error
    mv "$job.log" ~/copperline-final/work/jobs/superseded/ 2>/dev/null
    cfg=$(echo $name | cut -d- -f2)
    ~/copperline-final/work/heldout/run-lane.sh $cfg
  fi
done
echo "$(date -u +%H:%M) RERUN CHECK DONE"
