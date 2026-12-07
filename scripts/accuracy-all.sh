#!/usr/bin/env bash
# Runs every module's accuracy script (06 secrets, 05 dependencies, 01 appsec), then combines the per-fixture
# results into one JSON + markdown with Wilson 95% intervals and N, and applies tools/accuracy-harness/floors.json.
# Usage: scripts/accuracy-all.sh [--check]     (--check: exit 1 when a measured row is below its floor)
# Requires what the three scripts require (docker, scanner images, pnpm, `pnpm -r build` done once).
# Output: docs/accuracy/generated/accuracy-all.json and accuracy-all.md (generated; do not hand-edit).
# A module whose script fails is listed as NOT MEASURED; it is never filled in with an old number.
# The per-module baseline reports go to .accuracy-out/reports (ACCURACY_REPORT_DIR), not docs/accuracy.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$REPO_ROOT/docs/accuracy/generated"
FLOORS="$REPO_ROOT/tools/accuracy-harness/floors.json"
CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1
mkdir -p "$OUT_DIR"
# Keep the per-module baseline reports out of docs/accuracy (other work owns those files).
export ACCURACY_REPORT_DIR="$REPO_ROOT/.accuracy-out/reports"
mkdir -p "$ACCURACY_REPORT_DIR"
# Git Bash on Windows rewrites docker -v paths; turn that off.
case "$(uname -s)" in MINGW*|MSYS*) export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' ;; esac

args=()
# module id | script | work dir name
for spec in "06|accuracy-secrets.sh|secrets" "05|accuracy-deps.sh|deps" "01|accuracy-appsec.sh|appsec"; do
  IFS='|' read -r id script dirname <<<"$spec"
  work="$REPO_ROOT/.accuracy-out/$dirname"
  rm -rf "$work"
  echo "== module $id ($script)" >&2
  if "$REPO_ROOT/scripts/$script" >&2; then :; else
    echo "module $id script exited non-zero" >&2
    args+=(--failed "$id=script exited non-zero (see its log; fixtures without a result are missing from this module)")
  fi
  args+=(--module "$id=$work")
done

# pnpm exec runs inside the package directory, so every path passed must be absolute.
pnpm --filter @audit/accuracy-harness exec tsx src/combine-cli.ts "${args[@]}" \
  --floors "$FLOORS" --out-json "$OUT_DIR/accuracy-all.json" --out-md "$OUT_DIR/accuracy-all.md"
rc=$?
echo "results: $OUT_DIR/accuracy-all.json and accuracy-all.md" >&2
if [ "$rc" -eq 2 ]; then exit 2; fi
if [ "$rc" -eq 1 ] && [ "$CHECK" -eq 1 ]; then exit 1; fi
exit 0
