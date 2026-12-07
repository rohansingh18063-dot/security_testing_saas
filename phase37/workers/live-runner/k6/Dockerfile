# k6 load runner (module 08). A SEPARATE PROCESS in its own container; k6 is never linked into the app.
#
# LEGAL (AGPL-3.0): k6 is used UNMODIFIED from the upstream image and only RUNS a user script (script.js, ours).
# We do not modify, link or redistribute k6. Do not patch k6 here: modified AGPL code run as a network service
# brings source-offer duties. Counsel sign-off on this packaging is a Phase 5 acceptance item (docs/12).
#
# Network and hardening: same as the Lighthouse recipe (egress network, --add-host target:pinned-ip, read-only root,
# tmpfs, caps dropped, non-root, memory/cpu/pids limits). The host runner polls the 5a kill switch every
# LIVE_KILL_POLL_SECONDS and runs `docker kill` on this container: that is the kill path, not anything inside k6.
#
# TODO(pin on first pull): use an exact version tag and an @sha256 digest. The upstream image runs as uid 12345 per
# its docs (verify); the host runner passes --user explicitly.
FROM grafana/k6:0.55.0

LABEL org.audit.scanner.name="k6" \
      org.audit.scanner.version="0.55.0"

COPY script.js /scripts/script.js
WORKDIR /out
# k6 `run` with the baked-in script. Quiet console, no usage report phone-home.
ENV K6_NO_USAGE_REPORT=true
ENTRYPOINT ["k6", "run", "--quiet", "--no-color", "/scripts/script.js"]
