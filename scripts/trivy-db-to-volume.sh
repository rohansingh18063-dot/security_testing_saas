#!/usr/bin/env bash
# Copy the downloaded Trivy DB (scripts/trivy-update-db.*) into a docker named volume so scans can mount
# it read-only from the VM's own disk (much faster than the host bind mount on Docker Desktop).
# Re-run after every trivy-update-db to refresh it. No network. Volume writer runs as root briefly in a
# throwaway busybox container; scan containers only ever mount the volume read-only.
# Usage: scripts/trivy-db-to-volume.sh [volume-name]   (default audit-trivy-db)
# Then: TRIVY_DB_VOLUME=audit-trivy-db scripts/run-trivy-scan.sh <target> <out>
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VOL="${1:-audit-trivy-db}"
CACHE="${TRIVY_CACHE_DIR:-$REPO_ROOT/.cache/trivy}"
[ -f "$CACHE/db/trivy.db" ] || { echo "no DB in $CACHE (run scripts/trivy-update-db first)" >&2; exit 2; }
CACHE="$(cd "$CACHE" && pwd)"
docker volume create "$VOL" >/dev/null
MSYS_NO_PATHCONV=1 docker run --rm --network none --user 0:0 \
  -v "$CACHE:/src:ro" -v "$VOL:/dst" --entrypoint sh busybox:1.37 -c \
  'mkdir -p /dst/db && cp /src/db/trivy.db /dst/db/trivy.db.new && cp /src/db/metadata.json /dst/db/metadata.json.new && mv /dst/db/trivy.db.new /dst/db/trivy.db && mv /dst/db/metadata.json.new /dst/db/metadata.json && chmod -R a+rX /dst'
echo "Trivy DB copied into docker volume $VOL"
