# Semgrep engine image (module 01, AppSec). Static analysis only: it READS the scanned code.
# Run it via scripts/run-scanner.sh|ps1, which adds the sandbox flags (no network, read-only
# root fs, dropped caps, resource limits). Rules are mounted read-only at /rules from the repo's
# rules/semgrep folder and are never fetched from the network.

# TODO(pin on first install/pull): replace the tag with an immutable digest, e.g.
#   FROM semgrep/semgrep:1.95.0@sha256:<digest>
FROM semgrep/semgrep:1.187.0

# The sandbox mounts the root fs read-only; semgrep needs a writable home/cache, provided by
# the --tmpfs /tmp mount at run time.
ENV HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    SEMGREP_ENABLE_VERSION_CHECK=0 \
    SEMGREP_SEND_METRICS=off

# Labels read by the audit worker (org.audit.scanner.version is recorded with every finding).
# Keep the version in sync with the FROM tag above.
LABEL org.audit.scanner.name="semgrep" \
      org.audit.scanner.version="1.95.0"

# Non-root user (matches `--user 65532:65532` in the runner; this is the conventional "nobody"/"nonroot" id).
USER 65532:65532

# /scan  = target code (mounted :ro), /rules = our rules (mounted :ro), /out = output dir (mounted rw).
ENTRYPOINT ["semgrep", "scan", "--config", "/rules", "--json", "--output", "/out/semgrep.json", "--metrics=off", "--disable-version-check", "/scan"]
