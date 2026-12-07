#!/usr/bin/env bash
# Download/refresh the Trivy vulnerability DB into a cache dir.
# This is the ONLY scanner-related step that is allowed network access. Scans themselves run with
# --network none and mount this cache read-only (see run-scanner.sh).
# Usage: scripts/trivy-update-db.sh [cache-dir]   (default: $TRIVY_CACHE_DIR or <repo>/.cache/trivy)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CACHE="${1:-${TRIVY_CACHE_DIR:-$REPO_ROOT/.cache/trivy}}"
# TODO(pin on first install/pull): pin to an immutable digest as well as the tag.
TRIVY_IMAGE="${TRIVY_IMAGE:-aquasec/trivy:0.58.1}"

mkdir -p "$CACHE"
CACHE="$(cd "$CACHE" && pwd)"
chmod 0777 "$CACHE" 2>/dev/null || true # container user must be able to write the DB here

docker run --rm \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --pids-limit 256 \
  --memory 1g \
  --cpus 1 \
  -v "$CACHE:/cache" \
  "$TRIVY_IMAGE" \
  image --download-db-only --cache-dir /cache

echo "Trivy DB written to $CACHE"
