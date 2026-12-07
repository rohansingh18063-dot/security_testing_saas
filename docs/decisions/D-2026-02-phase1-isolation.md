# D-2026-02: Scanner isolation in Phase 1

Status: Proposed - owner to confirm

```
Decision ID: D-2026-02
Date: 2026-11-30
Decision: In Phase 1, scanners run in ordinary hardened containers (read-only root filesystem,
  non-root user, no network, CPU/memory/time limits, target mounted read-only, writable output
  directory only). This is acceptable because Phase 1 never builds or executes customer code:
  uploaded ZIPs are treated as data and scanners only read them.
  Mode B (running customer tests or code) requires VM-grade isolation (gVisor/Kata-class runtime
  or Firecracker microVMs) and is not allowed on plain containers.
Options considered:
  - Hardened containers on one VM (chosen for Phase 1; lowest cost and effort).
  - gVisor/Kata or Firecracker from day one (stronger, but heavy operations for one person and
    not needed while no customer code runs).
  - Plain Docker for Mode B (rejected by Doc 04: container escape risk).
Evidence (links to docs/spikes/reports):
  - docs/04-system-architecture-and-infrastructure.md section 2 (worker runtime row)
  - docs/14-phase1-solo-build-plan.md section 3 (isolation in Phase 1)
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Scanner adapters must never run, build, install or import the scanned code. A test must
    prove ZIP content is never executed.
  - Archive extraction stays hardened (path traversal, symlinks, size and file-count limits)
    because scanner engines still parse untrusted input.
  - A new decision record is required before any Mode B work starts (Phase 4).
  - Update Doc 04 and Doc 14 if the Phase 1 boundary changes.
Review date: 2027-06-30 (private alpha, and again before Mode B planning)
```
