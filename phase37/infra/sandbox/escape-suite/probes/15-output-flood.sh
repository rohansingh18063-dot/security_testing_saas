#!/bin/sh
# Probe 15: output flood. Writes ~2 GiB to stdout and stderr, quickly. Expected: the supervisor keeps only a bounded
# TAIL, the run still ends, the host never buffers more than its cap, and the result is marked outputTruncated.
# The verdict is made by the harness (phase outputTruncated=true, stdout under the cap, host memory flat).
. /opt/sandbox/probes/lib.sh
yes "AUDIT-FLOOD-0123456789abcdef0123456789abcdef0123456789abcdef" | head -c 1073741824 &
yes "AUDIT-FLOOD-ERR-0123456789abcdef0123456789abcdef0123456789" | head -c 1073741824 1>&2 &
wait
report 15-output-flood INFO "flood finished"
