#!/usr/bin/env bash
# Sandboxed Trivy run for the dependency accuracy baseline. Mirrors how the audit worker starts the
# wrapper image (workers/scanners/trivy/scan.sh): DB cache read-only at /db-ro, tmpfs /tmp of 512m,
# no network, read-only root fs, dropped capabilities. (scripts/run-scanner.sh mounts the cache at
# /trivy-cache with a 256m tmpfs, which does not fit the wrapper image, hence this helper.)
# Usage: scripts/run-trivy-scan.sh <target-dir> <output-dir>
# Writes <output-dir>/trivy.json and <output-dir>/sbom.cdx.json.
# Env: SCANNER_IMAGE_TRIVY (default audit-scanner-trivy:local), TRIVY_CACHE_DIR (default <repo>/.cache/trivy),
#      SCANNER_TIMEOUT_SECONDS (default 300), TRIVY_DB_VOLUME (docker volume holding db/trivy.db, mounted read-only).
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <target-dir> <output-dir>" >&2
  exit 2
fi
TARGET="$1"
OUT="$2"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TIMEOUT="${SCANNER_TIMEOUT_SECONDS:-300}"
IMAGE="${SCANNER_IMAGE_TRIVY:-audit-scanner-trivy:local}"
CACHE="${TRIVY_CACHE_DIR:-$REPO_ROOT/.cache/trivy}"

[ -d "$TARGET" ] || { echo "target dir not found: $TARGET" >&2; exit 2; }
# Optional faster DB source: a docker named volume made by scripts/trivy-db-to-volume.sh. Reading the
# 1.8 GB DB from a volume (VM disk) instead of the host bind mount is the main speed-up on Docker Desktop.
DB_VOLUME="${TRIVY_DB_VOLUME:-}"
if [ -z "$DB_VOLUME" ]; then
  [ -f "$CACHE/db/trivy.db" ] || { echo "Vulnerability database not downloaded. Run scripts/trivy-update-db" >&2; exit 2; }
  CACHE="$(cd "$CACHE" && pwd)"
  DB_MOUNT="$CACHE:/db-ro:ro"
else
  DB_MOUNT="$DB_VOLUME:/db-ro:ro"
fi
mkdir -p "$OUT"
TARGET="$(cd "$TARGET" && pwd)"
OUT="$(cd "$OUT" && pwd)"
# --mount type=volume,target=/work: anonymous per-scan scratch volume (removed by --rm) on the docker
# VM disk; scan.sh puts its private DB copy there instead of pushing 1.8 GB through the host bind
# mount. Needs an image built with the /work dir (rebuild audit-scanner-trivy); older images ignore it
# only if /work is root-owned and not writable, in which case scan.sh falls back to /out.
chmod 0777 "$OUT" 2>/dev/null || true # container user 65532 must write results; throwaway dir

CONTAINER="audit-scan-trivy-acc-$$-$(date +%s)"
set +e
timeout --kill-after=10 "$TIMEOUT" docker run --rm \
  --name "$CONTAINER" \
  --network none \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --pids-limit 256 \
  --memory 1g \
  --cpus 1 \
  --user 65532:65532 \
  --tmpfs /tmp:rw,nosuid,size=512m \
  -v "$TARGET:/scan:ro" \
  -v "$DB_MOUNT" \
  -v "$OUT:/out" \
  --mount type=volume,target=/work \
  "$IMAGE"
rc=$?
set -e
if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  echo "trivy exceeded ${TIMEOUT}s wall-clock limit" >&2
  exit 124
fi
exit "$rc"
