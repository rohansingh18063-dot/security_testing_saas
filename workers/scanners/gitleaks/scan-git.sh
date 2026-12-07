#!/bin/sh
# Gitleaks in GIT mode over a history bundle (module 06, check 'secrets_in_git_history').
# Entrypoint of the image built from Dockerfile.git. Runs with NO network, a read-only root filesystem and
# non-root, like every scanner container. It only READS the bundle: nothing from the repository is built,
# installed or executed (no hooks: a bare repository we create ourselves has none, and fetch from a bundle
# never copies hooks or config).
#
# Mounts:   /scan  (read-only)  contains history.bundle
#           /out   (read-write) receives gitleaks-git.json and git-status.json, and the recreated repo
#           /tmp   tmpfs
# Always exits 0 once git-status.json is written; the worker treats a missing or 'error' status as an
# ERROR for the history check, never as "no secrets found".
#
# Output status file (fixed shape, written last):
#   {"status":"ok","commitCount":N}   or   {"status":"error","reason":"no_bundle|bundle_invalid|fetch_failed|gitleaks_failed|no_report"}
#
# UNVERIFIED (confirm with `gitleaks git --help` on the first build, see README-history.md):
#   the `gitleaks git` subcommand name (v8.19+), the flags --log-opts, --report-format, --report-path,
#   --redact=100, --no-banner, --exit-code, and that a path to a BARE repository is accepted.
#   --redact=100 is kept so no secret value ever reaches the report file, the worker or the database.
set -u
umask 000 # the worker may run as another uid and must be able to read and delete /out

OUT=/out
BUNDLE=/scan/history.bundle
REPO="$OUT/repo"

write_status() { printf '%s\n' "$1" > "$OUT/git-status.json"; }
fail() {
  rm -rf "$REPO" 2>/dev/null
  write_status "{\"status\":\"error\",\"reason\":\"$1\"}"
  exit 0
}

[ -f "$BUNDLE" ] || fail no_bundle

export HOME=/tmp
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_TERMINAL_PROMPT=0
# Local transport only (the bundle is a file). Nothing may reach the network even if a ref name looked like a URL.
export GIT_ALLOW_PROTOCOL=file

git init --quiet --bare "$REPO" 2>/dev/null || fail fetch_failed
export GIT_DIR="$REPO"

# Checks the bundle's own structure and that all objects it needs are in it (no prerequisites).
git bundle verify "$BUNDLE" >/dev/null 2>&1 || fail bundle_invalid

# Recreate exactly one branch: the pinned commit's history, as written by clone.sh.
git fetch --quiet --no-tags "$BUNDLE" '+refs/heads/pinned:refs/heads/pinned' >/dev/null 2>&1 || fail fetch_failed
git symbolic-ref HEAD refs/heads/pinned 2>/dev/null

COMMITS=$(git rev-list --count refs/heads/pinned 2>/dev/null)
case "$COMMITS" in '' | *[!0-9]*) COMMITS=0 ;; esac

# The git subcommand reads commits with 'git log -p'. Config and attributes of the recreated repo are ours.
gitleaks git "$REPO" \
  --config /config/gitleaks.toml \
  --report-format json \
  --report-path "$OUT/gitleaks-git.json" \
  --redact=100 \
  --no-banner \
  --log-opts="--all" \
  --exit-code 0 >/dev/null 2>&1
rc=$?
[ "$rc" -eq 0 ] || fail gitleaks_failed
[ -f "$OUT/gitleaks-git.json" ] || fail no_report

# Free disk; the report and status are what the worker reads.
rm -rf "$REPO" 2>/dev/null
write_status "{\"status\":\"ok\",\"commitCount\":$COMMITS}"
exit 0
