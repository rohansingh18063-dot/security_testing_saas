#!/bin/sh
# Wrapper around clamscan. Always exits 0; the verdict is in /out/av.json:
#   { "result": "clean" | "infected" | "error", "infected": [ { "path": "...", "signature": "..." } ] }
# "error" covers a clamscan failure (exit 2), a missing DB, or an unwritable output; the worker must
# treat it as NOT clean. Paths are relative to the scanned root (/scan).
# POSIX sh only (Alpine busybox): no arrays, no bashisms.

OUT_JSON=/out/av.json
RAW=/tmp/clamscan.out

json_error() {
  printf '{"result":"error","infected":[]}\n' > "$OUT_JSON"
  exit 0
}

[ -d /scan ] || json_error
# A usable DB has main.cvd/.cld and daily.cvd/.cld; an empty /db makes clamscan fail with exit 2.
[ -d /db ] || json_error

# Flags (see Dockerfile uncertainty note):
#   --infected   print only infected files        --no-summary  no trailer, easier parsing
#   --stdout     results on stdout, not stderr    --recursive   walk the tree
#   --max-filesize/--max-scansize match INGEST_LIMITS (50 MiB per file, 500 MiB total).
# No --follow-*-symlinks flags: the validator already rejects symlinks, and the default is to skip them.
clamscan --database=/db --recursive --infected --no-summary --stdout \
  --max-filesize=52428800 --max-scansize=524288000 /scan > "$RAW" 2>/dev/null
rc=$?

case "$rc" in
  0) printf '{"result":"clean","infected":[]}\n' > "$OUT_JSON" ;;
  1)
    # Lines look like "/scan/dir/file: Eicar-Test-Signature FOUND". The greedy first group means a
    # ": " inside a path still splits at the LAST ": ", which is the signature separator.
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
