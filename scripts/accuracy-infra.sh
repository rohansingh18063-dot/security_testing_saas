#!/usr/bin/env bash
# Infrastructure (module 13) accuracy baseline: `trivy config` in the sandbox -> score against ground truth.
# Usage: scripts/accuracy-infra.sh
# Requires: docker, the image audit-scanner-trivy:local, node (>= 18).
# Output: docs/accuracy/infra-baseline.md (generated; do not hand-edit). Work files: .accuracy-out/infra/
#
# Why this does not call scripts/run-scanner.sh: that script starts the trivy image in its default
# 'deps' mode (needs the vulnerability DB). Module 13 passes the 'config' argument and mounts no DB
# (workers/audit-worker/src/runners/infra.ts), so this script reproduces the worker's docker flags
# (see workers/audit-worker/src/sandbox/container.ts buildRunArgs) with that argument.
# Scored fixtures: fixtures/infra-<format>-{vuln,safe}-N and the six existing vuln-/safe- fixtures
# (their Dockerfile truths). Scoring and the report are done by fixtures/infra-meta/score.mjs.
set -uo pipefail
export MSYS_NO_PATHCONV=1

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$REPO_ROOT/.accuracy-out/infra"
REPORT="$REPO_ROOT/docs/accuracy/infra-baseline.md"
IMAGE="${SCANNER_IMAGE:-audit-scanner-trivy:local}"
TIMEOUT="${SCANNER_TIMEOUT_SECONDS:-300}"

mkdir -p "$WORK" "$(dirname "$REPORT")"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "scanner image missing: $IMAGE (build it with scripts/build-scanner-images.sh); nothing was run" >&2
  exit 2
fi

failed=0
# SCORE_ONLY=1 re-scores the existing .accuracy-out/infra results without re-running the scanner.
for dir in "$REPO_ROOT"/fixtures/infra-*-*-[0-9] "$REPO_ROOT"/fixtures/vuln-* "$REPO_ROOT"/fixtures/safe-*; do
  [ -f "$dir/ground-truth.json" ] || continue
  [ "${SCORE_ONLY:-0}" = 1 ] && continue
  name="$(basename "$dir")"
  out="$WORK/$name"
  rm -rf "$out"; mkdir -p "$out"; chmod 0777 "$out" 2>/dev/null || true
  echo "== $name" >&2
  container="audit-scan-infra-$$-$name"
  timeout --kill-after=10 "$TIMEOUT" docker run --rm --name "$container" \
    --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --pids-limit 256 --memory 1g --cpus 1 --user 65532:65532 \
    --tmpfs /tmp:rw,noexec,nosuid,size=512m \
    -v "$dir:/scan:ro" -v "$out:/out" "$IMAGE" config >"$out/stdout.txt" 2>"$out/stderr.txt"
  rc=$?
  if [ "$rc" -ne 0 ] || [ ! -f "$out/trivy-config.json" ]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
    echo "scanner failed for $name (exit $rc)" >&2
    rm -f "$out/trivy-config.json"; failed=1
  fi
done

# A Windows node (Git Bash) needs drive-letter paths, not /c/... ones.
win() { cygpath -m "$1" 2>/dev/null || printf %s "$1"; }
node "$(win "$REPO_ROOT/fixtures/infra-meta/score.mjs")" "$(win "$REPO_ROOT")" "$(win "$WORK")" "$(win "$REPORT")" || failed=1
echo "report: $REPORT" >&2
exit "$failed"
