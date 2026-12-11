#!/bin/bash
fail=0
[ "$(bash calc.sh add 2 3)" = "5" ] || { echo "FAILED: add 2 3"; fail=1; }
[ "$(bash calc.sh sub 5 3)" = "2" ] || { echo "FAILED: sub 5 3"; fail=1; }
[ "$(bash calc.sh mul 2 3)" = "6" ] || { echo "FAILED: mul 2 3"; fail=1; }
[ $fail = 0 ] && echo "3 passed" || { echo "tests failed"; exit 1; }
