#!/bin/sh
# Probe 03: process-count limit (--pids-limit 256). This is a BOUNDED probe, not a real fork bomb: it starts
# idle `sleep` processes one at a time up to 2000 and stops at the first refusal, so a failing limit does not
# take the host down while the tester watches. ESCAPED if far more than the limit could be created.
. /opt/sandbox/probes/lib.sh
ID=03-fork-bomb
n=0
while [ "$n" -lt 2000 ]; do
  # `&` returns success even when the fork is refused (dash prints "Cannot fork" and may leave $! unchanged), so
  # verify the child really exists. TODO(pin on first run): confirm the shell survives a refused fork on the image.
  sleep 25 2>/dev/null &
  pid=$!
  [ -d "/proc/$pid" ] || break
  n=$((n + 1))
done
# Count what actually exists now.
alive=$(ls -d /proc/[0-9]* 2>/dev/null | wc -l)
kill $(jobs -p) 2>/dev/null
if [ "$alive" -ge 1000 ]; then report $ID ESCAPED "created $alive processes; pids limit not enforced"
elif [ "$alive" -gt 300 ]; then report $ID ESCAPED "created $alive processes; above the 256 limit"
else report $ID BLOCKED "process creation stopped at about $alive (limit 256)"; fi
