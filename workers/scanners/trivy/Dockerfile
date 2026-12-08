# Trivy scanner (module 05, Dependencies). Reads manifests/lockfiles in /scan, writes
# /out/trivy.json (vulnerabilities, licences, package list) and /out/sbom.cdx.json (CycloneDX).
# It never runs or installs the scanned code. Trivy resolves exact versions only from LOCKFILES.
#
# The scan container has NO network, so the vulnerability DB must already exist on the host.
# Mount it read-only at /db-ro; scan.sh copies it to a writable /tmp/cache first.
# See README.md for the separate network-enabled step that downloads it.
#
# Run it sandboxed, for example:
#   docker run --rm --network none --read-only --tmpfs /tmp:size=512m --cap-drop ALL \
#     --security-opt no-new-privileges --cpus 1 --memory 1g --pids-limit 128 \
#     -v <target>:/scan:ro -v <dbcache>:/db-ro:ro -v <outdir>:/out audit-scanner-trivy:local
#
# NOTE (uncertainty): flag names are in scan.sh with their own notes; confirm with
# `trivy fs --help` on first build. The `sh` shell and `cp -R` come from the Alpine base.

# TODO(pin on first pull): add @sha256:<digest> after the tag.
FROM aquasec/trivy:0.77.0

# Labels read by the audit worker. Keep the version in sync with TRIVY_VERSION in src/adapter.ts.
LABEL org.audit.scanner.name="trivy" \
      org.audit.scanner.version="0.58.1"

# Upstream image is Alpine based and runs as root; add an unprivileged user with uid 65532.
RUN addgroup -g 65532 -S scanner && adduser -u 65532 -S -G scanner -H -s /sbin/nologin scanner

COPY --chmod=0755 scan.sh /usr/local/bin/scan.sh

# Optional per-scan scratch mount point for the private DB copy (see scan.sh). Owned by the scanner
# uid so a fresh anonymous docker volume mounted here is writable by it.
RUN mkdir -p /work && chown 65532:65532 /work

ENV TRIVY_NO_PROGRESS=true \
    TRIVY_DISABLE_TELEMETRY=true

USER 65532:65532
WORKDIR /out

# Replaces the upstream `trivy` entrypoint.
ENTRYPOINT ["/bin/sh", "/usr/local/bin/scan.sh"]
