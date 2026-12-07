# Mode B sandbox image. NOT APPROVED to run customer code until gate G4 passes (docs/sandbox-gate-G4.md).
#
# BUILD CONTEXT = REPO ROOT.
#   production image : docker build -f infra/sandbox/image/Dockerfile --target run   -t audit-sandbox-run:local .
#   pen-test image   : docker build -f infra/sandbox/image/Dockerfile --target probe -t audit-sandbox-probe:local .
# The 'probe' target is the 'run' image PLUS the escape probes. The probes are not present in the production image.
#
# This build step is the ONLY step with network access (package installs). A running sandbox never has any.
# TODO(pin digest on first pull): add @sha256:<digest> after the tag. All package versions below: TODO(pin on first install).
FROM node:20.18.1-bookworm-slim AS run
ENV DEBIAN_FRONTEND=noninteractive
# python3/pip/pytest for the python-pytest stack; pnpm preinstalled because corepack would need the network at run time.
# netcat-openbsd, procps, iproute2 are small tools the escape probes use; harmless in the run image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip python3-venv netcat-openbsd procps iproute2 tar ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@9.0.0 \
 && pip3 install --no-cache-dir --break-system-packages pytest \
 && npm cache clean --force
# Unprivileged user (same uid as every run flag), no login shell, no home contents (home is a tmpfs at run time).
RUN groupadd -g 65532 sandbox && useradd -u 65532 -g 65532 -M -d /home/sandbox -s /usr/sbin/nologin sandbox \
 && mkdir -p /opt/sandbox /work /home/sandbox && chown root:root /opt/sandbox
# Root-owned, read-only at run time (--read-only), so customer code cannot replace the supervisor.
COPY --chown=root:root --chmod=0555 infra/sandbox/image/supervisor.mjs /opt/sandbox/supervisor.mjs
# Remove setuid/setgid binaries: no-new-privileges already blocks them, this removes the temptation too.
RUN find / -xdev \( -perm -4000 -o -perm -2000 \) -type f -exec chmod a-s {} + 2>/dev/null || true
USER 65532:65532
WORKDIR /work
ENV NODE_ENV=test
ENTRYPOINT ["node", "/opt/sandbox/supervisor.mjs"]

FROM run AS probe
USER root
COPY --chown=root:root --chmod=0555 infra/sandbox/escape-suite/probes /opt/sandbox/probes
USER 65532:65532
