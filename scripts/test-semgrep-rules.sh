#!/usr/bin/env bash
# Runs `semgrep --test` for our rules (rules/semgrep) against their annotated test files (rules/semgrep/tests)
# inside the semgrep scanner image, sandboxed like scripts/run-scanner.sh (no network, read-only root fs,
# dropped capabilities, limits). Rules and tests are mounted read-only.
# Usage: scripts/test-semgrep-rules.sh
# Suites (both must pass): 1) everything under rules/semgrep against rules/semgrep/tests; 2) Phase 2 route rules
# rules/semgrep/api-routes against rules/semgrep/tests/api-routes (run on its own so a failure is reported by name).
# Phase 3-7 suites (each `--validate` then `--test`): auth, errors, reliability, ai-security, test-audit, breadth/java,
# breadth/go. rules/fix-templates are JSON data and are tested by apps/api fix-templates.spec.ts, not here.
# Requires: docker and the image audit-scanner-semgrep:local (scripts/build-scanner-images.sh).
# Env: SCANNER_IMAGE_SEMGREP (default audit-scanner-semgrep:local), SCANNER_TIMEOUT_SECONDS (default 300).
# Exit: 0 all rule tests pass, non-zero otherwise (semgrep's own exit code), 2 usage/setup error.
#
# Test files carry `ruleid: <rule-id>` (must flag) and `ok: <rule-id>` (must not flag) comments; see
# docs/rules-authoring.md. NOT VERIFIED against the pinned semgrep version: the exact CLI form
# `semgrep --test --config <rules> <tests>` (older versions used `--test <dir>` with rules beside the tests).
# If the first run complains, adjust the args below and note it in docs/rules-authoring.md.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${SCANNER_IMAGE_SEMGREP:-audit-scanner-semgrep:local}"
TIMEOUT="${SCANNER_TIMEOUT_SECONDS:-300}"
RULES="$REPO_ROOT/rules/semgrep"
TESTS="$RULES/tests"

[ -d "$RULES" ] || { echo "rules dir missing: $RULES" >&2; exit 2; }
[ -d "$RULES/api-routes" ] || { echo "api-routes rules dir missing: $RULES/api-routes" >&2; exit 2; }
[ -d "$TESTS/api-routes" ] || { echo "api-routes tests dir missing: $TESTS/api-routes" >&2; exit 2; }
[ -d "$TESTS" ] || { echo "tests dir missing: $TESTS (see docs/rules-authoring.md)" >&2; exit 2; }

# run_suite <label> <config-dir-in-container> <tests-dir-in-container>
run_suite() {
  local label="$1" cfg="$2" tests="$3"
  local container="audit-semgrep-test-$$-$(date +%s)"
  echo "== semgrep --test: $label"
  set +e
  # The image ENTRYPOINT is a fixed `semgrep scan ...`; override it for test mode.
  timeout --kill-after=10 "$TIMEOUT" docker run --rm     --name "$container"     --network none     --read-only     --cap-drop ALL     --security-opt no-new-privileges     --pids-limit 256     --memory 1g     --cpus 1     --user 65532:65532     --tmpfs /tmp:rw,nosuid,size=256m     -v "$RULES:/rules:ro"     --entrypoint semgrep     "$IMAGE"     --test --metrics=off --disable-version-check --config "$cfg" "$tests"
  local rc=$?
  set -e
  if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
    echo "semgrep --test ($label) exceeded ${TIMEOUT}s wall-clock limit" >&2
    return 124
  fi
  return "$rc"
}

# NOTE: `semgrep --validate` exits 2 for ANY config in semgrep 1.95, so validation uses --strict (invalid rule => rc 7).
# On Windows Git Bash run with MSYS_NO_PATHCONV=1 (or use the .ps1), else /rules paths are mangled.
# run_validate <label> <config-dir-in-container>: `semgrep --validate` (syntax and schema only, nothing is scanned).
run_validate() {
  local label="$1" cfg="$2"
  local container="audit-semgrep-validate-$$-$(date +%s)"
  echo "== semgrep --validate: $label"
  set +e
  timeout --kill-after=10 "$TIMEOUT" docker run --rm --name "$container" --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --pids-limit 256 --memory 1g --cpus 1 --user 65532:65532 \
    --tmpfs /tmp:rw,nosuid,size=256m -v "$RULES:/rules:ro" --entrypoint semgrep "$IMAGE" \
    --strict --quiet --metrics=off --disable-version-check --config "$cfg" "$cfg"
  local rc=$?
  set -e
  if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
    echo "semgrep --validate ($label) exceeded ${TIMEOUT}s wall-clock limit" >&2
    return 124
  fi
  return "$rc"
}

overall=0
note() { if [ "$overall" -eq 0 ]; then overall=$1; fi; }

run_suite "all rules (rules/semgrep)" /rules /rules/tests || note $?
rc2=0
run_suite "api-routes (Phase 2)" /rules/api-routes /rules/tests/api-routes || rc2=$?
note "$rc2"

# Phase 3-7 rule folders. Each is validated first, then tested on its own so a failure is reported by name.
# Layout: rules/semgrep/<folder>/*.yml with tests in rules/semgrep/<folder>/tests (same base name as the rule file);
# breadth keeps rules in breadth/{java,go} and tests in breadth/tests/{java,go}. A folder that is missing is a setup
# error (exit 2), not a silent skip. rules/fix-templates holds JSON data, not Semgrep rules; it is checked by
# apps/api fix-templates.spec.ts (CI job phase37-packages).
# The t2-* and breadth rules must stay out of module 01: the audit-worker adapter filters them (plan C16).
# Phase 3-7 test files have never run on the pinned semgrep: first-run failures are rule fixes, never loosened tests.
for f in auth errors reliability ai-security test-audit; do
  [ -d "$RULES/$f/tests" ] || { echo "rule tests dir missing: $RULES/$f/tests" >&2; exit 2; }
  rcv=0; run_validate "$f" "/rules/$f" || rcv=$?; note "$rcv"
  rct=0; run_suite "$f (Phase 3-7)" "/rules/$f" "/rules/$f/tests" || rct=$?; note "$rct"
done
for f in java go; do
  [ -d "$RULES/breadth/$f" ] && [ -d "$RULES/breadth/tests/$f" ] || { echo "breadth/$f rules or tests dir missing" >&2; exit 2; }
  rcv=0; run_validate "breadth/$f" "/rules/breadth/$f" || rcv=$?; note "$rcv"
  rct=0; run_suite "breadth/$f (Phase 3-7)" "/rules/breadth/$f" "/rules/breadth/tests/$f" || rct=$?; note "$rct"
done
exit "$overall"
