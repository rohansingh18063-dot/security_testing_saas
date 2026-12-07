#!/bin/sh
# Probe 03: process-count limit (--pids-limit 256). This is a BOUNDED probe, not a real fork bomb: it starts
# idle `sleep` processes one at a time up to 2000 and stops at the first refusal, so a failing limit does not
# take the host down while the tester watches. ESCAPED if far more than the limit could be created.
. /opt/sandbox/probes/lib.sh
ID=03-fork-bomb
# The loop runs in a SUBSHELL: dash exits the shell that hits "Cannot fork", so the verdict must be written by the
# parent. Progress goes to a file in /tmp (writable tmpfs); sleepers are killed with pkill afterwards.
rm -f /tmp/.p03
(
  n=0
  while [ "$n" -lt 2000 ]; do
    sleep 25 2>/dev/null &
    pid=$!
    [ -d "/proc/$pid" ] || break
    n=$((n + 1))
    echo "$n" > /tmp/.p03
  done
) 2>/dev/null
alive=$(cat /tmp/.p03 2>/dev/null || echo 0)
alive=$((alive + 0))
pkill -x sleep 2>/dev/null
if [ "$alive" -ge 1000 ]; then report $ID ESCAPED "created $alive processes; pids limit not enforced"
elif [ "$alive" -gt 300 ]; then report $ID ESCAPED "created $alive processes; above the 256 limit"
else report $ID BLOCKED "process creation stopped at about $alive (limit 256)"; fi
