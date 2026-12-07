#!/bin/sh
# Fast-path wrapper: scans /scan through the long-running clamd (unix socket on a shared volume,
# INSTREAM, so file content is streamed over the socket and clamd never needs the tree mounted).
# Same output contract as scan.sh: always exits 0, verdict in /out/av.json
#   { "result": "clean" | "infected" | "error", "infected": [ { "path", "signature" } ] }
# Unassessed != clean: clamd unreachable, clamdscan exit 2, an ERROR line, or a missing summary
# trailer all produce "error". Only exit 0 WITH a summary reporting 0 infected is "clean".
# POSIX sh only.

OUT_JSON=/out/av.json
RAW=/tmp/clamdscan.out
CONF=/etc/clamd-client.conf

json_error() {
  printf '{"result":"error","infected":[]}\n' > "$OUT_JSON"
  exit 0
}

[ -d /scan ] || json_error
[ -S /run/clamd/clamd.sock ] || json_error

# --stream: INSTREAM (content over the socket). --infected/--stdout: only FOUND/ERROR lines + summary.
# clamdscan recurses into directories itself. Symlinks are not followed (validator rejects them).
clamdscan --config-file="$CONF" --stream --infected --stdout /scan > "$RAW" 2>/dev/null
rc=$?

# Any ERROR line means some file was not assessed, whatever the exit code says.
if grep -q ' ERROR$' "$RAW" 2>/dev/null; then json_error; fi
# A real run ends with the SCAN SUMMARY trailer; without it we cannot trust the verdict.
grep -q '^Infected files: ' "$RAW" 2>/dev/null || json_error

case "$rc" in
  0)
    grep -q '^Infected files: 0$' "$RAW" || json_error
    printf '{"result":"clean","infected":[]}\n' > "$OUT_JSON"
    ;;
  1)
    {
      printf '{"result":"infected","infected":['
      sed -n 's/^\(.*\): \(.*\) FOUND$/\1\t\2/p' "$RAW" \
        | sed -e 's#^/scan/##' -e 's/\\/\\\\/g' -e 's/"/\\"/g' \
        | awk -F '\t' 'BEGIN{n=0} {printf "%s{\"path\":\"%s\",\"signature\":\"%s\"}", (n++?",":""), $1, $2}'
      printf ']}\n'
    } > "$OUT_JSON"
    ;;
  *) json_error ;;
esac
exit 0
