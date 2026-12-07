# d1 - Trivy config mode (module 13)

Files: `workers/scanners/trivy/scan.sh` (mode arg), `trivy/src/config-adapter.ts`, `config-adapter.test.ts`,
`trivy/samples/raw-config-output.json`, `trivy/README.md`, `workers/scanners/src/index.ts` (surgical).

Integrators:
- Shared files, env vars, npm deps, CI jobs: none.
- `workers/scanners/src/index.ts`: already edited by d1 (exports `trivyConfigAdapter`, registry key `trivy-config`).
- Infra runner (`workers/audit-worker/src/runners/infra.ts`, owner worker-infra): run the trivy image with
  container command `['config']` (becomes the scan.sh argument), read `/out/trivy-config.json`, parse with
  `getAdapter('trivy-config')`. Mount `/scan` read-only; `/db-ro` is optional (mount a checks-bundle cache if pre-downloaded).
- Register `infraRunner` in `runners/index.ts` (hub file, integrator).
- Risk: offline checks bundle, see README "Offline risk"; `--skip-check-update` is unverified.
- No argument still means `deps`, so the Dependencies runner is unaffected.
