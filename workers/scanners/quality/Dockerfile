# Quality + architecture scanner (modules 09 Code quality and 10 Architecture).
# Reads a read-only mount at /scan, writes /out/quality.json and /out/architecture.json
# (plus raw tool outputs next to them). It only parses source text (static analysis); it never
# runs, builds or installs the scanned code, and it never loads project config files.
# Build context: this folder (workers/scanners/quality).
#
# Network is needed ONLY while building this image (npm install below). The scan container has none:
#   docker run --rm --network none --read-only --tmpfs /tmp:size=256m --cap-drop ALL \
#     --security-opt no-new-privileges --cpus 1 --memory 1g --pids-limit 128 \
#     -v <target>:/scan:ro -v <outdir>:/out audit-scanner-quality:local
#
# VERIFIED 2026-12-01: base tag exists, built OK; dependency-cruiser 16.8.0, madge 8.0.0 and typescript 5.6.3 exist on npm
# and the CLI flags used by scan.sh work (see docs/test-run/phase2-docker-scanners.md). After the first
# successful build, generate package-lock.json (`npm install --package-lock-only` in this folder),
# commit it, and switch the install line to `npm ci` so the tool tree is fully reproducible.

# TODO(pin on first pull): add @sha256:<digest> after the tag.
FROM node:20.18.1-alpine3.20

# Labels read by the audit worker. Keep QUALITY_SCANNER_VERSION in src/quality-adapter.ts in mind:
# that is OUR scripts' version; the third-party tool versions are recorded here and in quality.json.
LABEL org.audit.scanner.name="quality" \
      org.audit.scanner.version="1.0.0" \
      org.audit.scanner.tools="dependency-cruiser@16.8.0,madge@8.0.0,typescript@5.6.3"

# Unprivileged user, same uid as the other scanner images.
RUN addgroup -g 65532 -S scanner && adduser -u 65532 -S -G scanner -H -s /sbin/nologin scanner

# Tools are installed into /opt/quality (root-owned, read-only at run time).
# --ignore-scripts: no package install script runs during the build either.
WORKDIR /opt/quality
COPY tools.package.json package.json
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force

COPY --chmod=0755 scan.sh /usr/local/bin/scan.sh
COPY --chmod=0644 metrics.mjs assemble.mjs depcruise.config.cjs /opt/quality/

ENV NODE_ENV=production \
    NO_UPDATE_NOTIFIER=1 \
    NODE_OPTIONS=--max-old-space-size=700 \
    HOME=/tmp

USER 65532:65532
WORKDIR /out

ENTRYPOINT ["/bin/sh", "/usr/local/bin/scan.sh"]
