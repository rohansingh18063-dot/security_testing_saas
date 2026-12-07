#!/usr/bin/env bash
# Run the ingest validator sandbox on one uploaded ZIP.
# Usage: scripts/run-ingest-sandbox.sh <zip-file> <work-dir>
#
# The ZIP is mounted read-only at /in/upload.zip; <work-dir> is mounted at /out and receives
# /out/tree (extracted files) and /out/manifest.json. No network, read-only root fs, no capabilities.
# Exit code is the container's (the validator reports rejections in the manifest, not via exit code),
# or 124 when the wall-clock limit is hit.
# Env overrides: INGEST_SANDBOX_TIMEOUT_SECONDS (default 120), INGEST_SANDBOX_IMAGE, DOCKER_BIN.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <zip-file> <work-dir>" >&2
  exit 2
fi

ZIP="$1"
WORK="$2"
DOCKER="${DOCKER_BIN:-docker}"
TIMEOUT="${INGEST_SANDBOX_TIMEOUT_SECONDS:-120}"
IMAGE="${INGEST_SANDBOX_IMAGE:-audit-ingest-sandbox:local}"

[ -f "$ZIP" ] || { echo "zip not found: $ZIP" >&2; exit 2; }
mkdir -p "$WORK"
ZIP="$(cd "$(dirname "$ZIP")" && pwd)/$(basename "$ZIP")"
WORK="$(cd "$WORK" && pwd)"
# The container user (65532) must be able to write results. The work dir is a throwaway
# per-job directory, so open permissions here are acceptable.
chmod 0777 "$WORK" 2>/dev/null || true

CONTAINER="audit-ingest-$$-$(date +%s)"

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
  -v "$ZIP:/in/upload.zip:ro"
  -v "$WORK:/out"
  "$IMAGE"
)

# Wall-clock limit: if it expires, kill the container explicitly (timeout only stops the CLI).
set +e
timeout --kill-after=10 "$TIMEOUT" "$DOCKER" "${args[@]}"
rc=$?
set -e
if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
  "$DOCKER" rm -f "$CONTAINER" >/dev/null 2>&1 || true
  echo "ingest sandbox exceeded ${TIMEOUT}s wall-clock limit" >&2
  exit 124
fi
exit "$rc"
