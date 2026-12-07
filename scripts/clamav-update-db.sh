#!/usr/bin/env bash
# Download/refresh the ClamAV signature DB into a cache dir.
# This is the ONLY ClamAV step allowed network access. Scans run with --network none and mount this
# folder read-only (see run-clamav.sh).
# Usage: scripts/clamav-update-db.sh [db-dir]   (default: $CLAMAV_DB_DIR or <repo>/.cache/clamav-db)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="${1:-${CLAMAV_DB_DIR:-$REPO_ROOT/.cache/clamav-db}}"
DOCKER="${DOCKER_BIN:-docker}"
# TODO(pin digest on first pull): keep the tag in step with workers/clamav/Dockerfile.
CLAMAV_IMAGE="${CLAMAV_IMAGE:-clamav/clamav:1.4.7}"

mkdir -p "$DB"
DB="$(cd "$DB" && pwd)"
chmod 0777 "$DB" 2>/dev/null || true # container user must be able to write the DB here

# --entrypoint freshclam skips the upstream startup script (which would also launch clamd).
# TODO(verify on first run): freshclam flags (--datadir, --stdout, --log) and running as a non-root uid.
"$DOCKER" run --rm \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --pids-limit 128 \
  --memory 1g \
  --cpus 1 \
  --user 65532:65532 \
  --tmpfs /tmp:rw,nosuid,size=64m \
  -v "$DB:/db" \
  --entrypoint freshclam \
  "$CLAMAV_IMAGE" \
  --datadir=/db --stdout --log=/tmp/freshclam.log

echo "ClamAV signature DB written to $DB"
