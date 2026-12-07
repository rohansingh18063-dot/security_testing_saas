# d2 worker infra (module 13)

## Files
- workers/audit-worker/src/runners/infra.ts (exports `infraRunner`, `createInfraRunner`)
- workers/audit-worker/src/runners/infra/infra-files.ts (+ tests)
- workers/audit-worker/src/sandbox/container.ts: new optional `command?: string[]`, appended after the image, validated (max 16 elements, 256 chars each, no control chars). All hardening flags unchanged.

## Integrators must
- runners/index.ts: import `infraRunner` from './infra.js' and register it (moduleId '13').
- No new env vars or npm dependencies. Uses `SCANNER_IMAGE_TRIVY` (default `audit-scanner-trivy:local`), `AUDIT_TMP_DIR`, `DOCKER_BIN` via `loadScannerConfig()`.
- IMPLEMENTED_MODULES: add '13' (together with the API side, owner api-sec-appsec-infra).
- CI/build: the trivy image must be rebuilt after d1 changes (see below).

## Contract with d1 (unverified, written in parallel; docs/integration/d1-scanner-trivy-config.md did not exist when this was written)
Reconcile these three points; change the constants in infra.ts if d1 chose differently.
1. The trivy image ENTRYPOINT (scan.sh) must branch on its first argument `config` and must NOT require /db-ro (the runner mounts no DB in config mode; tmpfs is 512m).
2. Config mode must write `/out/trivy-config.json` (constant `INFRA_REPORT_FILE`).
3. The adapter must be exported from `@audit/scanners` as `trivyConfigAdapter` (or be registered via `getAdapter('trivy-config')`). It is resolved at run time through the namespace, so a missing export fails module 13 with a tool error ("adapter is not installed") instead of breaking compilation. The adapter must emit `moduleId: '13'` findings.
Existing scan.sh today ignores arguments and requires /db-ro, so without d1's change config mode would exit 3 (reported as a tool error, never as clean).

## Behaviour
- not_applicable (code `no_infra_files`, "No Dockerfile, Compose, Terraform, Kubernetes or CI files found") only when the walk finds nothing and was not truncated.
- Findings are posted (moduleId '13', scanner 'trivy') before `completed` is returned. `raw` and `evidence` are dropped (code excerpts may quote credentials).
- Errors: missing image/non-zero exit/unparseable report = tool; docker unreachable = infra; timeout = timeout. stderr is never forwarded; no finding fields are logged.
- Detection: Dockerfile*, *.dockerfile, (docker-)compose*.y(a)ml, *.tf, .github/workflows/*.y(a)ml, other YAML with top-level `apiVersion:` and `kind:` in its first 8 KiB (files up to 512 KiB, at most 2000 sniffed). Skips node_modules, .git, .terraform; never follows symlinks; 50000 entries / depth 12.
