#!/bin/sh
# ZAP baseline entrypoint. Fixed argv, passive only. Inputs (env, set by the host runner):
#   TARGET_ORIGIN  e.g. https://shop.example.com
#   ZAP_SPIDER_MINUTES  1..3 (default 1)
# Output: /zap/wrk/zap.json
set -u
fail() { echo "refused: $1" >&2; exit 2; }

echo "${TARGET_ORIGIN:-}" | grep -Eq '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$' || fail "bad TARGET_ORIGIN"
MIN="${ZAP_SPIDER_MINUTES:-1}"
case "$MIN" in 1|2|3) ;; *) fail "bad spider minutes" ;; esac

# Flags (documented for zap-baseline.py): -t target, -J JSON report file, -m spider minutes, -I do not fail the
# exit code on warnings, -z passes ZAP command-line options, -d is NOT used. Deliberately ABSENT:
#   -a (include alpha passive rules), -j (modern spider added to the traditional one; AJAX spider is the default when -j is absent in this image: verify), -c/-u config files, and anything that starts an active scan.
# The -z option below asks ZAP not to check for updates so it does not call out except to the target.
# TODO(pin on first pull): confirm this -config key name for the pinned ZAP version (`zap.sh -cmd -help`); the
# egress network is the control that actually stops outbound calls, these only avoid noisy failures.
# zap-baseline.py exit codes: 0 pass, 1 failure, 2 warnings, 3 other. With -I we accept 0..2 as "report written".
zap-baseline.py -t "${TARGET_ORIGIN}" -J zap.json -m "$MIN" -I \
  -z "-config start.checkForUpdates=false" \
  >/dev/null 2>/zap/wrk/zap.err
CODE=$?
[ -f /zap/wrk/zap.json ] && exit 0
exit "$CODE"
