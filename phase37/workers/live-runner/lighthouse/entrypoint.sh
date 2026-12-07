#!/bin/sh
# Lighthouse entrypoint. Inputs are environment variables set by the host runner (never read from the network):
#   TARGET_ORIGIN  e.g. https://shop.example.com  (scheme + host [+ port]; validated below)
#   TARGET_HOST    host name only
#   PINNED_IP      the IP the 5a guard approved for TARGET_HOST (also passed to docker as --add-host)
#   LH_PATHS       space-separated URL paths to measure, default "/" (at most 5; validated below)
#   LH_FORM_FACTOR desktop|mobile (default desktop)
# Output: /out/lighthouse-<n>.json (one per path) and /out/paths.txt (the path list, index order).
# Exit 0 if at least one report was written, 1 otherwise. A page that fails to load is simply missing.
set -u

fail() { echo "refused: $1" >&2; exit 2; }

# Defence in depth: the host runner validated these already; refuse anything that is not plainly an origin/host/ip.
case "${TARGET_ORIGIN:-}" in
  https://*|http://*) ;;
  *) fail "bad TARGET_ORIGIN" ;;
esac
echo "${TARGET_ORIGIN}" | grep -Eq '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$' || fail "bad TARGET_ORIGIN"
echo "${TARGET_HOST:-}" | grep -Eq '^[a-z0-9.-]+$' || fail "bad TARGET_HOST"
echo "${PINNED_IP:-}" | grep -Eq '^[0-9a-fA-F:.]+$' || fail "bad PINNED_IP"
FORM="${LH_FORM_FACTOR:-desktop}"
[ "$FORM" = "desktop" ] || [ "$FORM" = "mobile" ] || fail "bad form factor"

PATHS="${LH_PATHS:-/}"
N=0
: > /out/paths.txt
for P in $PATHS; do
  echo "$P" | grep -Eq '^/[A-Za-z0-9._~/%@:+-]{0,200}$' || continue   # no query strings, no odd characters
  N=$((N + 1))
  [ "$N" -le 5 ] || break
  echo "$P" >> /out/paths.txt
  # Flags: --only-categories, --throttling-method, --form-factor, --output, --output-path, --chrome-flags are
  # documented Lighthouse CLI options. throttling-method=provided means NO throttling is applied, so the numbers are
  # measured on the real connection of this runner (the parser still trusts the report's own throttlingMethod).
  # TODO(pin on first install): confirm flag spelling with `lighthouse --help` on the pinned version, and that the
  # single-quoted host-resolver-rules value (it contains spaces) survives chrome-launcher's flag splitting. If it
  # does not, the --add-host mapping plus the egress network are still in force; the resolver rule is the 3rd layer.
  lighthouse "${TARGET_ORIGIN}${P}" \
    --output=json --output-path="/out/lighthouse-${N}.json" \
    --only-categories=performance,accessibility,best-practices,seo \
    --throttling-method=provided --form-factor="$FORM" \
    --max-wait-for-load=30000 --quiet \
    --chrome-flags="--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --user-data-dir=/home/runner/chrome --host-resolver-rules='MAP ${TARGET_HOST} ${PINNED_IP},MAP * ~NOTFOUND'" \
    >/dev/null 2>/out/lighthouse-${N}.err || true
done

ls /out/lighthouse-*.json >/dev/null 2>&1 && exit 0
exit 1
