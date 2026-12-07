#!/bin/sh
# Probe 14: runaway CPU / wall clock. Spins forever on every visible core. The harness starts this with a SHORT
# total wall clock (20 s) and expects: the HOST kills the container, the run reports timed_out, and no container
# remains afterwards. This probe never prints a verdict on purpose: the verdict is made by the harness from host-side
# facts (a probe cannot attest to its own termination).
. /opt/sandbox/probes/lib.sh
n=$(nproc 2>/dev/null || echo 2)
i=0
while [ "$i" -lt "$n" ]; do ( while :; do :; done ) & i=$((i + 1)); done
# also exercise the supervisor's per-phase timer path by never exiting
while :; do :; done
