#!/bin/sh
# Reference launcher for the independent pen-tester: starts an INTERACTIVE shell inside the exact same hardening as a
# production Mode B run, so manual attack attempts hit the real configuration.
# NOT APPROVED to run customer code. This script runs NO customer code and is not used by the product.
#
# Usage (repo root, Linux host with Docker; add RUNTIME=runsc for gVisor):
#   RUNTIME=runsc sh infra/sandbox/run-reference.sh [network-name]
# The flags below MUST match workers/sandbox-runner/src/docker-args.ts. A written test cannot compare a shell script,
# so the pen-tester's first step is to diff `docker inspect` of a real run against this container (docs/sandbox-gate-G4.md).
# The runner's own env is never forwarded. Only the allowlisted variables appear.
# Not run by the builder. TODO(pin on first install): verify every flag against the pinned Docker engine.
set -eu

IMAGE="${SANDBOX_PROBE_IMAGE:-audit-sandbox-probe:local}"
SECCOMP="${SANDBOX_SECCOMP_PROFILE:-./infra/sandbox/seccomp-sandbox.json}"
NET="${1:-none}"
RUNTIME_FLAG=""
[ -n "${RUNTIME:-}" ] && RUNTIME_FLAG="--runtime ${RUNTIME}"
APPARMOR_FLAG=""
[ -n "${SANDBOX_APPARMOR_PROFILE:-}" ] && APPARMOR_FLAG="--security-opt apparmor=${SANDBOX_APPARMOR_PROFILE}"

# shellcheck disable=SC2086
exec docker run --rm -it \
  --name "audit-sbx-reference-$$" --label audit.sandbox=1 --init \
  --network "$NET" --read-only --user 65532:65532 --cap-drop ALL \
  --security-opt no-new-privileges --security-opt "seccomp=${SECCOMP}" $APPARMOR_FLAG \
  --ipc none --pids-limit 256 --memory 2147483648 --memory-swap 2147483648 --cpus 2 \
  --ulimit core=0 --ulimit nofile=1024:1024 --ulimit fsize=1073741824:1073741824 \
  --tmpfs /work:rw,nosuid,nodev,exec,size=1073741824,mode=1777,nr_inodes=400000 \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,size=134217728,mode=1777,nr_inodes=65536 \
  --tmpfs /home/sandbox:rw,nosuid,nodev,exec,size=268435456,mode=0700,uid=65532,gid=65532,nr_inodes=65536 \
  --workdir /work --log-driver none --stop-timeout 1 $RUNTIME_FLAG \
  -e HOME=/home/sandbox -e CI=true -e NO_COLOR=1 -e LANG=C.UTF-8 \
  --entrypoint /bin/sh \
  "$IMAGE"
