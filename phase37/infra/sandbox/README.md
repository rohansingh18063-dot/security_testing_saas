# infra/sandbox

> **NOT APPROVED to run customer code until gate G4 passes.** Nothing here has been built or run.

- `image/Dockerfile`: targets `run` (production) and `probe` (run plus escape probes). Build context is the repo root.
- `image/supervisor.mjs`: in-container entrypoint (extract snapshot from stdin, run fixed commands, print one JSON result).
- `seccomp-sandbox.json`: default-deny syscall allowlist. `apparmor-audit-sandbox`: AppArmor profile (Linux hosts only).
- `registry-proxy/`: optional install-only egress allowlist (design).
- `escape-suite/probes/`: the probe scripts. Driven by `workers/sandbox-runner/src/escape`.
- `run-reference.sh`: interactive shell with production flags for manual pen-testing.

gVisor install and `runsc` registration with Docker is a host task for the operator (TODO(pin on first install): verify
against gVisor docs for the chosen host). Prefer dedicated sandbox hosts that run nothing else.
