# Playwright + axe live runner (modules 15/16 live checks). Bounded same-origin crawl of ONE verified target,
# automated accessibility rules per page. See entrypoint.mjs for the safety rules and Lighthouse/Dockerfile for the
# container/network rules that apply identically here (egress network, --add-host, read-only root, caps dropped).
#
# Licences: Playwright Apache-2.0; axe-core MPL-2.0 (file-level copyleft: used unmodified, installed from npm, not
# patched; keep it that way or publish the changed files). Verify on pin; see integration/5b-live-runners.md.
#
# TODO(pin on first pull): the Playwright base image tag must match the npm `playwright` version exactly (browsers
# are bundled per version); use an @sha256 digest. Versions below are placeholders.
FROM mcr.microsoft.com/playwright:v1.49.0-jammy

LABEL org.audit.scanner.name="playwright-axe" \
      org.audit.scanner.version="playwright-1.49.0"

WORKDIR /app
COPY package.json ./
# TODO(pin on first install): commit a lockfile and use `npm ci`.
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY crawl-policy.mjs entrypoint.mjs ./

# Run as the base image's non-root user if it provides one (`pwuser`); otherwise create uid 65532.
# TODO(pin on first pull): confirm the user name for the pinned base image.
RUN id -u pwuser >/dev/null 2>&1 || useradd -u 65532 -M -d /home/pwuser -s /usr/sbin/nologin pwuser
ENV HOME=/home/pwuser PLAYWRIGHT_BROWSERS_PATH=/ms-playwright NODE_ENV=production
USER pwuser
WORKDIR /out
ENTRYPOINT ["node", "/app/entrypoint.mjs"]
