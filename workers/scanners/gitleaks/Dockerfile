# Gitleaks scanner (module 06, Secrets).
# Scans a read-only mount at /scan and writes /out/gitleaks.json. It only READS the code.
# Build context: this folder (workers/scanners/gitleaks), see scripts/build-scanner-images.*
#
# Run it sandboxed, for example (scripts/run-scanner.sh does this for you):
#   docker run --rm --network none --read-only --cap-drop ALL \
#     --security-opt no-new-privileges --cpus 1 --memory 1g --pids-limit 256 \
#     -v <target>:/scan:ro -v <outdir>:/out audit-scanner-gitleaks:local
#
# NOTE (uncertainty): `gitleaks dir` exists from v8.19.0 onward (earlier versions used
# `detect --no-git`). The flag names below (--config, --report-format, --report-path,
# --redact=100, --no-banner, --exit-code) are from gitleaks v8 as I know it; confirm with
# `gitleaks dir --help` on first build. --redact takes a percentage; 100 hides the whole value
# so the secret never reaches the report file, our worker or the database.
# The binary path /usr/bin/gitleaks in the upstream image is also an assumption to confirm.
# `gitleaks dir` does not read git history: the ZIP pipeline strips .git/ anyway.

# TODO(pin on first pull): add @sha256:<digest> after the tag.
FROM ghcr.io/gitleaks/gitleaks:v8.21.2 AS upstream

# Distroless static: no shell, no package manager, built-in non-root user (uid/gid 65532).
# Works because the gitleaks release binary is a static Go binary.
# TODO(pin on first pull): add @sha256:<digest> to this tag too.
FROM gcr.io/distroless/static-debian12:nonroot

# Labels read by the audit worker (org.audit.scanner.version is recorded with every finding).
# Keep the version in sync with GITLEAKS_VERSION in src/adapter.ts.
LABEL org.audit.scanner.name="gitleaks" \
      org.audit.scanner.version="8.21.2"

COPY --from=upstream /usr/bin/gitleaks /usr/local/bin/gitleaks
COPY gitleaks.toml /config/gitleaks.toml

USER 65532:65532
WORKDIR /out

ENTRYPOINT ["/usr/local/bin/gitleaks", "dir", "/scan", \
  "--config", "/config/gitleaks.toml", \
  "--report-format", "json", \
  "--report-path", "/out/gitleaks.json", \
  "--redact=100", \
  "--no-banner", \
  "--exit-code", "0"]
