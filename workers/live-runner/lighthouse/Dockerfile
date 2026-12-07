# Lighthouse live runner (module 07). Loads pages of ONE verified target in headless Chromium and writes one
# Lighthouse JSON report per page to /out. It never sees customer source code or secrets.
#
# This container is the ONLY kind of audit container that is allowed network access, and only to the target:
#  - started by workers/audit-worker/src/runners/live/live-container.ts with --network <LIVE_EGRESS_NETWORK>,
#    --add-host <target-host>:<pinned-ip> (the IP the 5a guard resolved and approved), read-only root, tmpfs,
#    --cap-drop ALL, no-new-privileges, pids/memory/cpu limits, non-root user.
#  - Chromium additionally gets --host-resolver-rules="MAP <host> <ip>, MAP * ~NOTFOUND" (see entrypoint.sh) so a
#    redirect or subresource to ANY other hostname fails to resolve instead of leaving the target.
#  - The operator-provisioned egress network must drop private, loopback, link-local and cloud-metadata ranges
#    (docs: integration/5b-live-runners.md "Egress network").
#
# Chromium's own sandbox needs user namespaces, which --cap-drop ALL + no-new-privileges blocks, so Chromium runs with
# --no-sandbox INSIDE this container; the container (non-root, read-only, no caps, no secrets, no internal network)
# is the sandbox. TODO(security review): consider a custom seccomp profile instead of --no-sandbox.
#
# TODO(pin on first build): replace the tag with an @sha256 digest; pin lighthouse and confirm Debian's chromium
# package version is acceptable to the pinned Lighthouse (Lighthouse documents a supported Chrome range).
FROM node:20-bookworm-slim

# TODO(pin on first install): exact versions.
ARG LIGHTHOUSE_VERSION=12.0.0
LABEL org.audit.scanner.name="lighthouse" \
      org.audit.scanner.version="${LIGHTHOUSE_VERSION}"

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g --omit=dev "lighthouse@${LIGHTHOUSE_VERSION}" \
 && npm cache clean --force

# uid 65532 as the other scanner images; /home/runner is a tmpfs mount at run time (root fs is read-only).
RUN groupadd -g 65532 runner && useradd -u 65532 -g runner -M -d /home/runner -s /usr/sbin/nologin runner
COPY --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint.sh

ENV CHROME_PATH=/usr/bin/chromium \
    HOME=/home/runner \
    LIGHTHOUSE_TELEMETRY=0 \
    CI=true
USER 65532:65532
WORKDIR /out
ENTRYPOINT ["/bin/sh", "/usr/local/bin/entrypoint.sh"]
