# ZAP baseline live runner (dynamic AppSec baseline, reported under module 07). PASSIVE ONLY.
#
# zap-baseline.py (shipped in the official ZAP image) runs a short spider and then ONLY passive rules against the
# target. This recipe never passes the active-scan flag and the host runner never builds an argv that does (see
# zap-runner.ts). Active scanning (attack payloads) is a different feature that needs its own gate and legal review;
# it is NOT part of this build.
#
# ZAP is a separate process in its own container, never linked into or loaded by the main app.
# Licence: Apache-2.0 (verify on pin; see integration/5b-live-runners.md legal notes).
#
# Network: same rules as the Lighthouse recipe: --network <LIVE_EGRESS_NETWORK>, --add-host target:pinned-ip,
# read-only root + tmpfs, caps dropped, no secrets mounted.
#
# TODO(pin on first pull): use an explicit version tag AND an @sha256 digest instead of :stable.
FROM ghcr.io/zaproxy/zaproxy:stable

LABEL org.audit.scanner.name="zap-baseline"
# The image's own user is `zap` (uid 1000, as far as documented). The host runner starts it with --user 1000:1000,
# mounts the output dir at /zap/wrk and a tmpfs at /home/zap. TODO(pin on first pull): confirm uid and writable paths.
COPY --chmod=0755 entrypoint.sh /usr/local/bin/live-zap-entrypoint.sh
WORKDIR /zap/wrk
ENTRYPOINT ["/bin/sh", "/usr/local/bin/live-zap-entrypoint.sh"]
