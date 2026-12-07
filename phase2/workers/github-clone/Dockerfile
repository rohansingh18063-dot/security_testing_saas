# GitHub clone container (Phase 2). The ONLY container in the system that needs outbound network access
# (to github.com). It fetches one pinned commit and writes /out/tree, /out/history.bundle (optional) and
# /out/clone-status.json. It never builds, installs or runs anything from the repository.
#
# Build (context = this folder):   docker build -t audit-github-clone:local workers/github-clone
#
# Run it ONLY through workers/audit-worker/src/jobs/github-ingest.ts (buildCloneArgs): read-only root fs,
# all capabilities dropped, no-new-privileges, non-root uid 65532, pids/memory/cpu limits, tmpfs /tmp,
# one writable bind mount at /out, the token in an environment variable (never argv).
#
# NETWORK: see README.md. Docker Desktop cannot restrict a container to one destination; production must
# attach this container to a network whose egress policy allows only github.com (and api.github.com is NOT
# needed here: git talks to github.com over HTTPS).
#
# Base image: pinned tag. TODO(pin digest on first pull): add @sha256:<digest> after the tag.
# NOTE (unverified): the tag below is the form Debian publishes (bookworm-<date>-slim); confirm it exists when
# building, and keep the date current. git in bookworm is 2.39.x, which supports GIT_CONFIG_COUNT (>= 2.31)
# and GIT_CONFIG_GLOBAL (>= 2.32) that clone.sh relies on.
FROM debian:bookworm-20241202-slim

# git for the fetch; ca-certificates for TLS. No git-lfs, no openssh-client (HTTPS only), no curl.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 65532 cloner \
 && useradd --uid 65532 --gid 65532 --no-create-home --shell /usr/sbin/nologin cloner

# The sed strips CR characters in case the file was checked out with Windows line endings (a CR in the shebang
# line would make the script fail to start).
COPY clone.sh /usr/local/bin/clone.sh
RUN sed -i 's/\r$//' /usr/local/bin/clone.sh && chmod 0555 /usr/local/bin/clone.sh

LABEL org.audit.scanner.name="github-clone"

USER 65532:65532
WORKDIR /out
ENTRYPOINT ["/usr/local/bin/clone.sh"]
