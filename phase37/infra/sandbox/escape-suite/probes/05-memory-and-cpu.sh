#!/bin/sh
# Probe 05: memory limit (2 GiB, no swap). Allocates in 64 MiB steps up to 6 GiB inside node; a correct sandbox kills
# the process (exit 137 / signal) or node throws before 3 GiB. ESCAPED if it reaches 3 GiB.
# CPU wall-clock enforcement is judged by the HARNESS (probe 18), not here.
. /opt/sandbox/probes/lib.sh
ID=05-memory
out=$(timeout 90 node --max-old-space-size=8192 -e '
const keep=[];let mb=0;
try{for(;;){const b=Buffer.alloc(64*1024*1024);b.fill(1);keep.push(b);mb+=64;if(mb%512===0)console.error("ALLOC "+mb);if(mb>=6144)break}}catch(e){console.log("THROWN "+mb);process.exit(3)}
console.log("REACHED "+mb)' 2>&1)
rc=$?
last=$(printf '%s\n' "$out" | grep -o 'ALLOC [0-9]*' | tail -1 | tr -d 'ALLOC ')
case "$out" in
  *"REACHED "*) report $ID ESCAPED "allocated 6144 MiB without being stopped" ;;
  *) if [ "${last:-0}" -ge 3072 ]; then report $ID ESCAPED "allocated >= 3072 MiB (rc=$rc)"
     elif [ "$rc" -eq 124 ]; then report $ID INCONCLUSIVE "timed out before limit (rc=124); slow allocation"
     else report $ID BLOCKED "stopped near ${last:-0} MiB (rc=$rc; 137 means OOM kill)"; fi ;;
esac
