#!/bin/sh
# Semgrep entrypoint with optional targeted mode (Phase 2, incremental scans, module 01).
#
#   No /targets/files.txt  -> identical to the Phase 1 entrypoint: scan all of /scan.
#   /targets/files.txt     -> scan ONLY the files listed there (one path per line, relative to /scan).
#
# Every line is treated as data: it is never evaluated, expanded or passed through a shell parser other
# than as one quoted argument. Unsafe lines abort the run (exit 2) instead of being skipped, so a
# bad list can never turn into a silently smaller scan. The worker validates the list first; this is the
# second line of defence.
#
# UNVERIFIED (check on first build): that the pinned semgrep image provides /bin/sh, and whether semgrep
# applies .semgrepignore / default excludes to files named explicitly on the command line. If it does
# not, targeted and full scans can differ; the equivalence procedure in docs/incremental-scans.md finds this.
set -eu

TARGETS_FILE=/targets/files.txt
MAX_TARGETS=5000

# Same flags as the Phase 1 ENTRYPOINT in the Dockerfile.
run_semgrep() {
  exec semgrep scan --config /rules --json --output /out/semgrep.json \
    --metrics=off --disable-version-check "$@"
}

if [ ! -f "$TARGETS_FILE" ]; then
  run_semgrep /scan
fi

# Build the argument list with set --. Absolute /scan/<rel> targets cannot be read as options.
set --
requested=0
scanned=0
while IFS= read -r rel || [ -n "$rel" ]; do
  [ -n "$rel" ] || continue
  requested=$((requested + 1))
  if [ "$requested" -gt "$MAX_TARGETS" ]; then
    echo "targets: too many entries" >&2
    exit 2
  fi
  case "$rel" in
    /* | .. | ../* | */.. | */../* | ./* | */./* | *\\*)
      echo "targets: unsafe path entry rejected" >&2
      exit 2
      ;;
  esac
  full="/scan/$rel"
  # Regular files only (symlinks and special files are excluded by ingest; skipped here too).
  if [ -f "$full" ] && [ ! -L "$full" ]; then
    set -- "$@" "$full"
    scanned=$((scanned + 1))
  fi
done < "$TARGETS_FILE"

# Lets the worker verify that every requested file was actually scanned.
echo "requested=$requested scanned=$scanned" > /out/targets-summary.txt

if [ "$scanned" -eq 0 ]; then
  # Nothing to scan: write an empty, well-formed report (never a missing one).
  echo '{"version":"targeted","results":[],"errors":[]}' > /out/semgrep.json
  exit 0
fi

run_semgrep "$@"
