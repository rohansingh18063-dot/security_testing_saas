#!/usr/bin/env bash
# Run the ClamAV scan container over an extracted tree.
# Usage: scripts/run-clamav.sh <tree-dir> <out-dir>
#
# Tree mounted read-only at /scan, signature DB read-only at /db, <out-dir> at /out (receives av.json).
# The container exits 0 even for infected trees; read av.json. Exit 124 on wall-clock timeout.
# Env overrides: CLAMAV_TIMEOUT_SECONDS (default 300), CLAMAV_IMAGE, CLAMAV_DB_DIR, DOCKER_BIN.
# The DB must exist first: scripts/clamav-update-db.sh.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <tree-dir> <out-dir>" >&2
  exit 2
fi

TREE="$1"
OUT="$2"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKER="${DOCKER_BIN:-docker}"
TIMEOUT="${CLAMAV_TIMEOUT_SECONDS:-300}"
IMAGE="${CLAMAV_IMAGE:-audit-clamav:local}"
DB="${CLAMAV_DB_DIR:-$REPO_ROOT/.cache/clamav-db}"

[ -d "$TREE" ] || { echo "tree dir not found: $TREE" >&2; exit 2; }
[ -d "$DB" ] || { echo "ClamAV DB missing: $DB (run scripts/clamav-update-db.sh first)" >&2; exit 2; }
mkdir -p "$OUT"
TREE="$(cd "$TREE" && pwd)"
OUT="$(cd "$OUT" && pwd)"
DB="$(cd "$DB" && pwd)"
chmod 0777 "$OUT" 2>/dev/null || true # throwaway per-job dir; uid 65532 must write av.json

CONTAINER="audit-clamav-$$-$(date +%s)"

args=(
  run --rm
  --name "$CONTAINER"
  --network none
  --read-only
  --cap-drop ALL
  --security-opt no-new-privileges
  --pids-limit 128
  --memory 1g
  --memory-swap 1g
  --cpus 1
  --user 65532:65532
  --tmpfs /tmp:rw,noexec,nosuid,size=64m
  -v "$TREE:/scan:ro"
  -v "$DB:/db:ro"
  -v "$OUT:/out"
  "$IMAGE"
)

set +e
timeout --kill-after=10 "$TIMEOUT" "$DOCKER" "${args[@]}"
rc=$?
set -e
if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
  "$DOCKER" rm -f "$CONTAINER" >/dev/null 2>&1 || true
  echo "clamav scan exceeded ${TIMEOUT}s wall-clock limit" >&2
  exit 124
fi
exit "$rc"
