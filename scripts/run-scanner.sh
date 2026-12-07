#!/usr/bin/env bash
# Sandboxed scanner runner.
# Usage: scripts/run-scanner.sh <scanner: semgrep|gitleaks|trivy> <target-dir> <output-dir>
#
# Runs the scanner image with no network, read-only root fs, dropped capabilities and resource
# limits. The target is mounted read-only; scanners only READ the code, they never execute it.
# Image name convention: audit-scanner-<scanner>:local (built from workers/scanners/<scanner>/Dockerfile).
# Env overrides: SCANNER_TIMEOUT_SECONDS (default 300), SCANNER_IMAGE, TRIVY_CACHE_DIR.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <scanner> <target-dir> <output-dir>" >&2
  exit 2
fi

SCANNER="$1"
TARGET="$2"
OUT="$3"

case "$SCANNER" in
  semgrep|gitleaks|trivy) ;;
  *) echo "unknown scanner: $SCANNER (expected semgrep, gitleaks or trivy)" >&2; exit 2 ;;
esac

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TIMEOUT="${SCANNER_TIMEOUT_SECONDS:-300}"
IMAGE="${SCANNER_IMAGE:-audit-scanner-${SCANNER}:local}"
TRIVY_CACHE="${TRIVY_CACHE_DIR:-$REPO_ROOT/.cache/trivy}"

[ -d "$TARGET" ] || { echo "target dir not found: $TARGET" >&2; exit 2; }
mkdir -p "$OUT"
TARGET="$(cd "$TARGET" && pwd)"
OUT="$(cd "$OUT" && pwd)"
# The container user (65532) must be able to write results. The output dir is a throwaway
# per-run directory, so open permissions here are acceptable.
chmod 0777 "$OUT" 2>/dev/null || true

TMPFS_SIZE=256m
[ "$SCANNER" = "trivy" ] && TMPFS_SIZE=512m # trivy copies its DB into /tmp (same size as the worker)
CONTAINER="audit-scan-${SCANNER}-$$-$(date +%s)"

args=(
  run --rm
  --name "$CONTAINER"
  --network none
  --read-only
  --cap-drop ALL
  --security-opt no-new-privileges
  --pids-limit 256
  --memory 1g
  --cpus 1
  --user 65532:65532
  --tmpfs "/tmp:rw,nosuid,size=${TMPFS_SIZE}"
  -v "$TARGET:/scan:ro"
  -v "$OUT:/out"
)

case "$SCANNER" in
  semgrep)
    [ -d "$REPO_ROOT/rules/semgrep" ] || { echo "rules dir missing: $REPO_ROOT/rules/semgrep" >&2; exit 2; }
    args+=(-v "$REPO_ROOT/rules/semgrep:/rules:ro")
    ;;
  trivy)
    [ -d "$TRIVY_CACHE" ] || { echo "trivy DB cache missing: $TRIVY_CACHE (run scripts/trivy-update-db.sh first)" >&2; exit 2; }
    # The wrapper image (workers/scanners/trivy/scan.sh) expects the DB cache read-only at /db-ro, copies it
    # into /tmp (hence the 512m tmpfs below, same as the worker) and passes its own offline flags.
    # See also scripts/run-trivy-scan.sh.
    args+=(-v "$TRIVY_CACHE:/db-ro:ro")
    ;;
esac

args+=("$IMAGE")

# Wall-clock limit: if it expires, kill the container explicitly (the timeout only stops the CLI).
set +e
timeout --kill-after=10 "$TIMEOUT" docker "${args[@]}"
rc=$?
set -e
if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  echo "scanner '$SCANNER' exceeded ${TIMEOUT}s wall-clock limit" >&2
  exit 124
fi
exit "$rc"
