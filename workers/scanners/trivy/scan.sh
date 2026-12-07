#!/bin/sh
# Wrapper entrypoint for the Trivy scanner container (module 05, Dependencies).
# Usage: scan.sh [deps|config]  (default deps; config = module 13 misconfiguration scan)
# Runs as the unprivileged user from the Dockerfile. The container has NO network, a read-only
# root filesystem and a tmpfs at /tmp (the worker sizes it, 512m by default for this scanner).
#
# Mounts expected:
#   /scan    scanned workspace, read-only
#   /db-ro   Trivy cache dir written by scripts/trivy-update-db.* (contains db/trivy.db and
#            db/metadata.json), read-only
#   /out     report output directory
#
# Why the cache is copied: Trivy opens its DB (a bolt file) and writes lock/metadata state in the
# cache dir, which fails on a read-only mount. A private writable copy in /tmp keeps the shared
# DB untouched, so one scan can never alter what the next scan sees.
#
# VERIFIED on the first real run (Trivy 0.58.1, 2026-12-01): every flag below exists in `trivy fs --help`
# and the deps scan works with --network none. Flags:
#   --skip-db-update         do not download the vulnerability DB (older name; kept for 0.58)
#   --skip-java-db-update    do not download the Java DB (may be rejected if the flag was renamed)
#   --offline-scan           do not call external APIs (e.g. for Maven)
#   --list-all-pkgs          include non-vulnerable packages in the JSON report (the inventory)
#   --format cyclonedx       CycloneDX JSON SBOM
# --exit-code 0 keeps "vulnerabilities found" from looking like a scanner failure.
set -eu

MODE="${1:-deps}"
CACHE=/tmp/cache
mkdir -p "$CACHE"
export HOME=/tmp

if [ "$MODE" = "config" ]; then
  # Module 13 (Infrastructure): misconfiguration scan of Dockerfile, Kubernetes, Terraform,
  # Compose and CI files. No vulnerability DB is needed. /db-ro is optional; if mounted it is
  # copied, because a pre-downloaded checks bundle (see README) uses the same cache layout.
  #
  # VERIFIED (Trivy 0.58.1): with --skip-check-update, `trivy config` uses the checks embedded in
  # the binary; no checks bundle download is needed and it works with --network none.
  if [ -d /db-ro ]; then
    cp -R /db-ro/. "$CACHE"/ 2>/dev/null || true
  fi
  trivy config \
    --cache-dir "$CACHE" \
    --skip-check-update \
    --exit-code 0 \
    --quiet \
    --format json \
    --output /out/trivy-config.json \
    /scan
  exit 0
fi

if [ "$MODE" != "deps" ]; then
  echo "unknown mode: $MODE (expected deps or config)" >&2
  exit 2
fi

if [ ! -f /db-ro/db/trivy.db ]; then
  # The worker checks this before starting a container; this is the backstop.
  echo "trivy DB not found in /db-ro (expected /db-ro/db/trivy.db)" >&2
  exit 3
fi
# First-run finding (Trivy 0.58.1): Trivy opens trivy.db read-write, so it cannot use the
# read-only /db-ro mount directly, and the DB (about 1.8 GB uncompressed in Dec 2026) does not
# fit in the 512m /tmp tmpfs. The private writable copy therefore goes on the per-scan /out
# mount (host disk) and is removed on exit; the shared DB under /db-ro is never modified.
#
# Trivy 0.58.1 cannot use the DB in place (re-verified: `--cache-dir /db-ro` on a read-only mount
# fails with "failed to open db: open /db-ro/db/trivy.db: permission denied", because bolt opens it
# read-write; --cache-backend memory does not change that). So a private copy is still needed, but
# WHERE it goes decides the cost. If the caller mounts a scratch volume at /work (an anonymous or
# per-scan docker volume on the VM's own disk, deleted with the container), the copy goes there:
# that avoids pushing 1.8 GB through the host bind mount (the slow part on Docker Desktop).
# Without /work the copy goes to the per-scan /out mount as before. Either way the shared DB is
# never writable and every scan gets a fresh copy.
if [ -d /work ] && [ -w /work ]; then
  CACHE=/work/.trivy-cache
else
  CACHE=/out/.trivy-cache
fi
trap 'rm -rf "$CACHE"' EXIT
mkdir -p "$CACHE/db"
cp /db-ro/db/trivy.db /db-ro/db/metadata.json "$CACHE/db/"

COMMON="--cache-dir $CACHE --skip-db-update --offline-scan --skip-java-db-update --exit-code 0 --quiet"

# (1) Vulnerabilities, licences and the full package list.
# shellcheck disable=SC2086
trivy fs $COMMON \
  --scanners vuln,license \
  --list-all-pkgs \
  --format json \
  --output /out/trivy.json \
  /scan

# (2) CycloneDX SBOM of the same files (package inventory, no vulnerability matching needed).
# shellcheck disable=SC2086
trivy fs $COMMON \
  --scanners vuln \
  --format cyclonedx \
  --output /out/sbom.cdx.json \
  /scan
