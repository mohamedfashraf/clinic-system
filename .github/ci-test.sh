#!/usr/bin/env bash
# Runs a check and, when it fails, puts its last lines where anyone can read them (the run's annotations).
set -o pipefail
"$@" 2>&1 | tee ci.log
code=${PIPESTATUS[0]}
if [ "$code" != 0 ]; then
  # The runner adds a lot of colour codes; errors are at the end.
  text=$(sed 's/\x1b\[[0-9;]*m//g' ci.log | grep -vE '^\s*$' | tail -n 45 | cut -c1-220 | sed 's/%/%25/g; s/\r//g' | awk '{printf "%s%%0A", $0}')
  echo "::error title=exit $code: $*::$text"
fi
exit "$code"
