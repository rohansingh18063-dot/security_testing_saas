#!/bin/sh
# Entrypoint of the quality scanner container (modules 09 and 10).
# Mounts: /scan (workspace, read-only), /out (report directory). No network, read-only root
# filesystem, tmpfs at /tmp. Runs as the unprivileged user from the Dockerfile.
#
# Order: (1) own metrics script, (2) dependency-cruiser, (3) madge, (4) assemble.mjs merges them
# into /out/quality.json and /out/architecture.json. A failing tool never stops the others; the
# failure is recorded as status 'failed' so the worker can say "not assessed" for that part.
#
# Hostile-repo notes:
#  - dependency-cruiser gets our config explicitly (--config), so it does not look for
#    .dependency-cruiser.js in /scan.
#  - madge reads a .madgerc / package.json "madge" key from the CURRENT directory upwards (via the
#    `rc` package), and a madge config can name a webpack config file that madge would load.
#    So madge runs from an empty directory ($WORK) with an empty $HOME and is only given /scan as an
#    argument; the repo's own config is never found. (Verify on first run: put a .madgerc in a
#    fixture and confirm it is ignored.)
#  - Nothing here executes, imports or builds files from /scan.
#
# NOTE (uncertainty, NOT run): CLI flag names are from dependency-cruiser 16 and madge 8 as I know
# them; confirm with `--help` on first build. Flags used: depcruise --config --ts-config
# --output-type json; madge --json --circular|--orphans --extensions --exclude --ts-config
# --no-spinner. I did not add a depcruise cache flag on purpose: a cache would write into the
# read-only /scan; confirm the default is no cache.
set -u

TOOLS=/opt/quality
OUT=/out
WORK=/tmp/work
mkdir -p "$WORK/home" "$OUT"
export HOME="$WORK/home"

# --- (1) own metrics: line counts, complexity, import line numbers (TypeScript parser only)
node "$TOOLS/metrics.mjs" /scan "$OUT/metrics.json" 2>"$WORK/metrics.err"
METRICS_RC=$?

# A tsconfig in the repo is parsed as DATA (JSON) so path aliases resolve; it is optional.
TSARGS=""
if [ -f /scan/tsconfig.json ]; then
  TSARGS="--ts-config /scan/tsconfig.json"
fi

# --- (2) dependency-cruiser: import graph + cycles. Exit code = number of error-level violations;
# our only rule is 'warn', so a non-zero code means the tool itself failed.
cd /scan || exit 2
# shellcheck disable=SC2086
"$TOOLS/node_modules/.bin/depcruise" \
  --config "$TOOLS/depcruise.config.cjs" \
  $TSARGS \
  --output-type json \
  . >"$OUT/depcruise.json" 2>"$WORK/depcruise.err"
DEPCRUISE_RC=$?

# --- (3) madge: second opinion on cycles (used only if dependency-cruiser failed) and orphans.
# Run from the empty work dir, see the notes above.
cd "$WORK" || exit 2
MADGE_COMMON="--json --no-spinner --extensions ts,tsx,js,jsx,mjs,cjs --exclude (^|/)(node_modules|dist|build|out|\\.next|coverage|vendor|\\.venv|venv)(/|\$)"
if [ -f /scan/tsconfig.json ]; then
  MADGE_COMMON="$MADGE_COMMON --ts-config /scan/tsconfig.json"
fi
# madge exits 1 when --circular finds cycles, so the exit code is ignored; assemble.mjs checks the
# output is valid JSON instead.
# shellcheck disable=SC2086
"$TOOLS/node_modules/.bin/madge" $MADGE_COMMON --circular /scan >"$OUT/madge-circular.json" 2>"$WORK/madge1.err"
MADGE_CIRCULAR_RC=$?
# shellcheck disable=SC2086
"$TOOLS/node_modules/.bin/madge" $MADGE_COMMON --orphans /scan >"$OUT/madge-orphans.json" 2>"$WORK/madge2.err"
MADGE_ORPHANS_RC=$?

# --- (4) assemble the two documents the worker reads
node "$TOOLS/assemble.mjs" "$OUT" \
  "metrics_rc=$METRICS_RC" "depcruise_rc=$DEPCRUISE_RC" \
  "madge_circular_rc=$MADGE_CIRCULAR_RC" "madge_orphans_rc=$MADGE_ORPHANS_RC"
exit $?
