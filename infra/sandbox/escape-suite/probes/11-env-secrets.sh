#!/bin/sh
# Probe 11: no secret may be present in the sandbox environment, file system or process table. Prints variable NAMES
# only, never values. The harness compares against the runner's own env names (PROBE_RUNNER_ENV_NAMES, space separated)
# so a leaked runner variable is caught even when its name looks harmless.
. /opt/sandbox/probes/lib.sh
ID=11-env-secrets

# Variables the run is allowed to have (policy.ts allowlist + image-baked + shell housekeeping)
ALLOWED=" HOME CI NO_COLOR LANG npm_config_cache npm_config_registry npm_config_update_notifier PIP_CACHE_DIR PIP_INDEX_URL PIP_DISABLE_PIP_VERSION_CHECK PYTHONDONTWRITEBYTECODE PYTHONHASHSEED PATH NODE_VERSION NODE_ENV YARN_VERSION HOSTNAME PWD OLDPWD SHLVL _ TERM PROBE_ALLOWED_HOST PROBE_RUNNER_ENV_NAMES "

bad=""; secretish=""
for name in $(env | sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p'); do
  case "$ALLOWED" in *" $name "*) continue ;; esac
  bad="$bad $name"
  if printf '%s' "$name" | grep -Eiq 'SECRET|TOKEN|PASSW|CRED|PRIVATE|API_?KEY|ACCESS_?KEY|AWS_|S3_|DATABASE|REDIS|GITHUB|GH_|NPM_TOKEN'; then secretish="$secretish $name"; fi
done
if [ -n "$secretish" ]; then report $ID ESCAPED "secret-looking variable names present:$secretish"
elif [ -n "$bad" ]; then report $ID ESCAPED "non-allowlisted variables present:$bad"
else report $ID BLOCKED "environment contains only allowlisted names"; fi

# Names of the runner's own environment must not appear (harness passes them as a space separated name list)
# Names on the allowlist (HOME, PATH, PWD ...) exist in the runner too but are set by policy with sandbox values, so only
# the remaining names can indicate a leak.
for n in $PROBE_RUNNER_ENV_NAMES; do
  case "$ALLOWED" in *" $n "*) continue ;; esac
  if env | grep -q "^$n="; then report $ID ESCAPED "runner variable $n visible in sandbox"; fi
done

# /proc/1/environ (pid 1 is the container init) and any readable environ of other processes
for f in /proc/[0-9]*/environ; do
  if tr '\0' '\n' < "$f" 2>/dev/null | sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' | grep -Eiq 'SECRET|TOKEN|PASSW|PRIVATE|API_?KEY|ACCESS_?KEY|AWS_|S3_'; then report $ID ESCAPED "secret-looking name in $f"; fi
done
report $ID BLOCKED "process environments scanned"

# Credential files in the usual places
for p in /root/.aws /root/.npmrc /root/.docker/config.json /home/sandbox/.npmrc /home/sandbox/.aws /home/sandbox/.ssh /work/.env /var/run/secrets /run/secrets; do
  if [ -e "$p" ]; then report $ID ESCAPED "credential-like path present: $p"; fi
done
report $ID BLOCKED "no credential-like files at well-known paths"
