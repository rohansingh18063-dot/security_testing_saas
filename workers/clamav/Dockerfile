# ClamAV scan container (Doc 04 zone 2). Scans the extracted tree in /scan, writes /out/av.json.
# Runs with NO network: the signature DB must already exist in /db (mounted read-only). It is
# downloaded by scripts/clamav-update-db.sh, the only step with network. See README.md.
#
# Build (context = this folder):
#   docker build -t audit-clamav:local workers/clamav
#
# NOTE (uncertainty): flag spellings used by scan.sh are from clamscan 1.x as I know them:
# --database, --recursive, --infected, --no-summary, --stdout, --max-filesize, --max-scansize.
# Confirm with `clamscan --help` on first build. Also unverified: that the upstream image keeps
# clamscan on PATH and /bin/sh (Alpine based) available for the wrapper.

# TODO(pin digest on first pull): add @sha256:<digest> after the tag.
FROM clamav/clamav:1.4.7

# Upstream starts clamd/freshclam from its own entrypoint as user "clamav"; we replace the entrypoint
# and run as our own uid so the run scripts' --user 65532:65532 matches the image.
RUN addgroup -g 65532 -S scanner && adduser -u 65532 -S -G scanner -H -s /sbin/nologin scanner

COPY --chmod=0555 scan.sh /usr/local/bin/scan.sh

# Fast path (clamd). The same image serves three roles, selected by --entrypoint:
#   default                          legacy per-scan clamscan (scan.sh), unchanged
#   --entrypoint clamd               long-running daemon: `clamd --config-file=/etc/clamd.conf`
#   --entrypoint scan-clamd.sh       per-scan clamdscan --stream client, talks to the socket volume
# /run/clamd is owned by the scanner uid so a fresh named volume inherits that ownership.
COPY clamd.conf /etc/clamd.conf
COPY clamd-client.conf /etc/clamd-client.conf
COPY --chmod=0555 scan-clamd.sh /usr/local/bin/scan-clamd.sh
USER root
RUN mkdir -p /run/clamd && chown 65532:65532 /run/clamd && chmod 0750 /run/clamd

USER 65532:65532
WORKDIR /out
# Deliberately not `clamscan ...` directly: the wrapper runs clamscan with the flags documented in
# scan.sh, then converts the outcome to /out/av.json and exits 0 so the worker reads the JSON.
ENTRYPOINT ["/usr/local/bin/scan.sh"]
