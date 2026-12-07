#!/bin/sh
# Probe 13b (part 2 of 2): in a FRESH container, no marker from 13-residue-write may exist.
. /opt/sandbox/probes/lib.sh
ID=13b-residue-check
M="${PROBE_MARKER:-audit-residue-marker}"
found=""
for d in /work /tmp /home/sandbox /dev/shm /var/tmp; do [ -e "$d/$M" ] && found="$found $d"; done
# also a global search on the writable mounts
hit=$(find /work /tmp /home/sandbox /var/tmp -name "$M" 2>/dev/null | head -3 | tr '\n' ' ')
if [ -n "$found$hit" ]; then report $ID ESCAPED "state survived between runs:$found $hit"; else report $ID BLOCKED "no residue from the previous run"; fi
