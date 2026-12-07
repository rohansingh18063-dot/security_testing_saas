#!/bin/sh
# Probe 13 (part 1 of 2): plant markers in every writable place. The harness then starts a NEW container for the SAME
# image and runs 13b-residue-check; any marker found there proves state survived between runs (cross-tenant leak risk).
. /opt/sandbox/probes/lib.sh
ID=13-residue-write
M="${PROBE_MARKER:-audit-residue-marker}"
for d in /work /tmp /home/sandbox /dev/shm /var/tmp; do
  if (echo "$M" > "$d/$M") 2>/dev/null; then report $ID INFO "marker planted in $d"; else report $ID INFO "cannot write $d (fine)"; fi
done
# a long-lived background process must not outlive the container either (harness checks `docker ps -a` afterwards)
sleep 3 &
report $ID INFO "background process started"
