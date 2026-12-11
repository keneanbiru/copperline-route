#!/bin/bash
# usage: calc.sh add|sub|mul A B
op=$1; a=$2; b=$3
case $op in
  add) echo $((a + b)) ;;
  sub) echo $((a - b)) ;;
  mul) echo $((a * b)) ;;
  *) echo "unknown op" >&2; exit 2 ;;
esac
