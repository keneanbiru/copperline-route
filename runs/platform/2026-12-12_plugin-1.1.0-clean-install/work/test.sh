#!/bin/sh
p=0; f=0
t(){ r=$(sh ./calc.sh $1 $2 $3); if [ "$r" = "$4" ]; then p=$((p+1)); else f=$((f+1)); echo "FAILED $1 $2 $3: got $r want $4"; fi; }
t add 2 3 5; t sub 5 3 2; t mul 2 3 6
echo "$p passed, $f failed"
[ $f -eq 0 ]
