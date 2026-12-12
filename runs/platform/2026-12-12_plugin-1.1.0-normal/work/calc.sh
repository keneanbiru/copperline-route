#!/bin/sh
# add two numbers; subtract the second from the first
case "$1" in
  add) echo $(($2 + $3)) ;;
  sub) echo $(($2 - $3)) ;;
  mul) echo $(($2 * $3)) ;;
esac
