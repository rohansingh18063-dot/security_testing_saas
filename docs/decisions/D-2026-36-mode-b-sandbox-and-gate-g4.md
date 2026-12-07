# D-2026-36: Mode B sandbox (customer code execution) and gate G4 (Phase 4a)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-36
Date: 2026-12-02
Decision:
  1. Mode B runs customer build/test commands only inside a dedicated runner (workers/sandbox-runner, image infra/sandbox/image) with gVisor (`SANDBOX_RUNTIME`), no network except a registry proxy, read-only root, seccomp and AppArmor profiles, resource limits. Tables in migration 0026 are append-only.
  2. It is allowed only when ALL hold, re-checked at request, claim and runner start: FEATURE_MODE_B_ENABLED=true AND SANDBOX_G4_REPORT_REF set (independent escape-test report id) AND org opt-in AND org acknowledgement of the current notice version. Every check fails closed. FEATURE_MODE_B_ENABLED and SANDBOX_WORKER_ENABLED default false; no code enables them by default.
  3. Sandbox tokens are run-bound (scope `sandbox` with `sandboxRunId`); audit and github tokens cannot call `/v1/internal/sandbox/*`.
  4. Module 12 execute checks are exposed read-only; mapping them into `check_results` is a follow-up (C32).
Options considered: gVisor on VMs vs Firecracker on bare metal (open, owner). One owner acknowledgement vs two owners (one now). Plain Docker runtime allowed only with `SANDBOX_ALLOW_PLAIN_DOCKER` (default false).
Evidence (links to docs/spikes/reports): docs/phase37/notes/4a-sandbox-mode-b.md, WORKER-SCOPE-EDIT.md; docs/sandbox-gate-G4.md; plan C3, C21, C31 and gate table 3.1. Escape suite, seccomp completeness, AppArmor parse and registry-proxy behaviour unverified.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: G4 is NOT MET. Do not enable Mode B on anything but our own fixtures on a local machine. CI never runs the escape suite. Add a timeout sweep for runs left `running` by a crashed runner before G4 (C31). Update docs/04, docs/05 and the terms (Mode B executes customer code; outputs are customer-attested).
Open decisions:
  - Hosting for sandbox hosts (gVisor vs Firecracker): owner decision, blocks scheduling G4.
  - Independent tester, date, and the report id format.
  - Two-owner acknowledgement?
  - Retention and deletion of `sandbox_runs` history.
  - Legal wording of the Mode B risk acknowledgement (`noticeVersion`) and registry access on the customer's behalf.
  - Confirm the three module 12 check ids and that the coverage threshold policy lives in module 21.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
