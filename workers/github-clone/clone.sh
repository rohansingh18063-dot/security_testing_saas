#!/bin/sh
# GitHub clone step (Phase 2). Fetches ONE pinned commit of ONE repository and leaves:
#   /out/tree/                 the working tree of that commit (plain files; may contain symlinks, which the
#                              worker skips and counts: they are never followed)
#   /out/history.bundle        (only when CLONE_HISTORY=1 and it worked) git bundle of the pinned commit's history
#   /out/clone-status.json     always written last; the worker trusts nothing else about success
# Always exits 0 once it has written the status file; a crash leaves no status file, which the worker
# reports as an error (never as success).
#
# Inputs (environment; none of them is ever put on a command line or in a log):
#   CLONE_REPO          owner/name                              (validated below)
#   CLONE_SHA           40 hex lowercase                        (validated below)
#   CLONE_BASE_URL      default https://github.com              (https only)
#   CLONE_HISTORY       1 = also build the history bundle, 0 = tree only
#   CLONE_MAX_COMMITS   default 20000   history depth cap
#   CLONE_MAX_REPO_MB   default 1024    cap on the fetched object store (checked AFTER the fetch)
#   CLONE_MAX_TREE_BYTES default 2147483648, CLONE_MAX_TREE_ENTRIES default 200000 (checked BEFORE checkout)
#   GIT_AUTH_HEADER     the secret: full HTTP header line, e.g. "AUTHORIZATION: basic <base64>"
#
# Security notes:
#  - The token reaches git ONLY through GIT_CONFIG_COUNT/KEY/VALUE environment variables (git >= 2.31), so it is
#    not on git's command line (ps) and not in the URL. The key is scoped to the base URL, so a redirect to
#    another host does not carry it. GIT_AUTH_HEADER itself is unset immediately.
#  - git's stderr is discarded everywhere; this script never uses 'set -x' and never echoes the header.
#  - No hooks run: this script only uses fetch, update-ref, read-tree, checkout-index, bundle (none runs
#    repository hooks), and no config from the fetched repository is ever read (we create the repo ourselves,
#    and system/global config are disabled).
#  - Submodules are not fetched, LFS is not installed (pointer files stay pointer files).
#  - UNVERIFIED (confirm on the first real run, see README): fetching a commit by full SHA from GitHub (widely
#    used by CI checkout actions), 'git checkout-index' with GIT_DIR + GIT_WORK_TREE on a bare repository, and
#    'git bundle create' from a repository made with --depth (if git refuses, the history is reported as not
#    available; the tree is unaffected).
set -u
umask 000 # directories 0777 / files 0666: the worker may run as another uid and must be able to read and delete everything

OUT=/out
GD="$OUT/gitdir"
IDX="$OUT/gitindex"
TREE="$OUT/tree"

write_status() { printf '%s\n' "$1" > "$OUT/clone-status.json"; }
fail() {
  rm -rf "$GD" "$IDX" 2>/dev/null
  write_status "{\"status\":\"error\",\"reason\":\"$1\"}"
  exit 0
}

CLONE_BASE_URL="${CLONE_BASE_URL:-https://github.com}"
CLONE_HISTORY="${CLONE_HISTORY:-0}"
CLONE_MAX_COMMITS="${CLONE_MAX_COMMITS:-20000}"
CLONE_MAX_REPO_MB="${CLONE_MAX_REPO_MB:-1024}"
CLONE_MAX_TREE_BYTES="${CLONE_MAX_TREE_BYTES:-2147483648}"
CLONE_MAX_TREE_ENTRIES="${CLONE_MAX_TREE_ENTRIES:-200000}"

# ---- input validation (reject, never sanitise) -----------------------------------------------------------
case "${CLONE_REPO:-}" in
  '' | *[!A-Za-z0-9_./-]* | *..* | */*/* | /* | */) fail bad_input ;;
  */*) ;;
  *) fail bad_input ;;
esac
printf '%s' "${CLONE_SHA:-}" | grep -Eq '^[0-9a-f]{40}$' || fail bad_input
case "$CLONE_BASE_URL" in
  https://*) ;;
  *) fail bad_input ;;
esac
case "$CLONE_BASE_URL" in *[!A-Za-z0-9:/._-]*) fail bad_input ;; esac
case "$CLONE_BASE_URL" in */) CLONE_BASE_URL="${CLONE_BASE_URL%/}" ;; esac
for n in "$CLONE_MAX_COMMITS" "$CLONE_MAX_REPO_MB" "$CLONE_MAX_TREE_BYTES" "$CLONE_MAX_TREE_ENTRIES"; do
  case "$n" in '' | *[!0-9]*) fail bad_input ;; esac
done
case "$CLONE_HISTORY" in 0 | 1) ;; *) fail bad_input ;; esac

# ---- git environment -------------------------------------------------------------------------------------
if [ -n "${GIT_AUTH_HEADER:-}" ]; then
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.${CLONE_BASE_URL}/.extraheader"
  export GIT_CONFIG_VALUE_0="$GIT_AUTH_HEADER"
fi
unset GIT_AUTH_HEADER
export HOME=/tmp
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_TERMINAL_PROMPT=0
export GIT_LFS_SKIP_SMUDGE=1
export GIT_ALLOW_PROTOCOL=https
unset GIT_TRACE GIT_TRACE_PACKET GIT_CURL_VERBOSE GIT_TRACE_CURL

git init --quiet --bare "$GD" 2>/dev/null || fail fetch_failed
export GIT_DIR="$GD"
git config core.symlinks true 2>/dev/null

# ---- fetch -----------------------------------------------------------------------------------------------
URL="$CLONE_BASE_URL/$CLONE_REPO.git"
if [ "$CLONE_HISTORY" = "1" ]; then DEPTH="$CLONE_MAX_COMMITS"; else DEPTH=1; fi
[ "$DEPTH" -ge 1 ] 2>/dev/null || DEPTH=1

git fetch --quiet --no-tags --no-recurse-submodules --depth "$DEPTH" "$URL" "$CLONE_SHA" 2>/dev/null || fail fetch_failed
git cat-file -e "${CLONE_SHA}^{commit}" 2>/dev/null || fail fetch_failed
git update-ref refs/heads/pinned "$CLONE_SHA" 2>/dev/null || fail fetch_failed

# Object store size (KiB, loose + packed). Checked after the fetch; the wall-clock timeout set by the worker and a
# disk quota on the output volume are the limits DURING the fetch (see README).
KIB=$(git count-objects -v 2>/dev/null | awk '/^size:/ {a=$2} /^size-pack:/ {b=$2} END {print a+b+0}')
case "$KIB" in '' | *[!0-9]*) fail fetch_failed ;; esac
[ "$KIB" -le $((CLONE_MAX_REPO_MB * 1024)) ] || fail too_large

# ---- pre-flight on the tree listing (no file is written yet) ---------------------------------------------
# 'git ls-tree -r -l' prints '<mode> <type> <sha> <size>\t<path>'; paths with unusual bytes are quoted by git,
# so every record is one line. Only totals are read.
LIST=$(git ls-tree -r -l "$CLONE_SHA" 2>/dev/null | awk -F '\t' '
  { split($1, a, " "); n++; if (a[2] == "blob") bytes += a[4] }
  END { printf "%d %d\n", n + 0, bytes + 0 }') || fail checkout_failed
ENTRIES="${LIST%% *}"
BYTES="${LIST##* }"
case "$ENTRIES$BYTES" in '' | *[!0-9]*) fail checkout_failed ;; esac
[ "$ENTRIES" -le "$CLONE_MAX_TREE_ENTRIES" ] || fail too_large
[ "$BYTES" -le "$CLONE_MAX_TREE_BYTES" ] || fail too_large

# ---- working tree ----------------------------------------------------------------------------------------
mkdir -p "$TREE" || fail checkout_failed
export GIT_WORK_TREE="$TREE"
export GIT_INDEX_FILE="$IDX"
git read-tree "$CLONE_SHA" 2>/dev/null || fail checkout_failed
git checkout-index --all --force 2>/dev/null || fail checkout_failed
unset GIT_WORK_TREE GIT_INDEX_FILE
rm -f "$IDX"

# ---- history bundle (optional) ---------------------------------------------------------------------------
HISTORY=none
TRUNCATED=false
COMMITS=0
if [ "$CLONE_HISTORY" = "1" ]; then
  COMMITS=$(git rev-list --count refs/heads/pinned 2>/dev/null)
  case "$COMMITS" in '' | *[!0-9]*) COMMITS=0 ;; esac
  # A non-empty shallow file means the history is longer than the depth cap: the bundle is truncated.
  [ -s "$GD/shallow" ] && TRUNCATED=true
  # Only the pinned commit's history is bundled (deterministic, matches the snapshot), not every branch.
  if git bundle create "$OUT/history.bundle" refs/heads/pinned >/dev/null 2>&1; then
    BSIZE=$(wc -c < "$OUT/history.bundle" 2>/dev/null | tr -d ' ')
    case "$BSIZE" in '' | *[!0-9]*) BSIZE=0 ;; esac
    if [ "$BSIZE" -gt 0 ] && [ "$BSIZE" -le $((CLONE_MAX_REPO_MB * 1048576)) ]; then
      HISTORY=ok
    else
      rm -f "$OUT/history.bundle"
      HISTORY=failed
    fi
  else
    rm -f "$OUT/history.bundle"
    HISTORY=failed
  fi
  [ "$HISTORY" = "ok" ] || { COMMITS=0; TRUNCATED=false; }
fi

rm -rf "$GD" 2>/dev/null
write_status "{\"status\":\"ok\",\"history\":\"$HISTORY\",\"historyTruncated\":$TRUNCATED,\"commitCount\":$COMMITS}"
exit 0
