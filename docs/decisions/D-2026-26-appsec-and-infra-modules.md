# D-2026-26: AppSec (01) and Infrastructure (13) modules

Status: Proposed - owner to confirm

```
Decision ID: D-2026-26
Date: 2026-12-01
Decision:
  1. AppSec (module 01) runs Semgrep with OUR OWN rules only (rules/semgrep: 12 JS/TS rules, 9
     Python rules, written from scratch, each with annotated tests). No third-party or registry
     rulesets are loaded, so there is no rule-licence question and no network at scan time.
  2. Infrastructure (module 13) uses Trivy in config (misconfiguration) mode over Dockerfiles,
     Compose files, Terraform, Kubernetes manifests and CI workflows. It is NOT Hadolint: Hadolint is
     GPL and stays out until counsel confirms (docs/13 section 1 Q1; docs/14 Sprint 9).
  3. Both run in the same hardened scanner containers as modules 05 and 06 (no network, read-only,
     non-root, limits). The scanned code is never executed. Rules are mounted read-only at /rules.
  4. Outcomes follow the shared rule: no supported files is not_applicable (reason
     no_supported_source_files or no_infra_files); a tool problem is an error, never clean. Each module
     has ONE check (appsec_static_rules, infra_misconfig). Raw scanner output and evidence excerpts
     are dropped before posting because they can quote credentials.
  5. AppSec findings are grouped by OWASP Top 10 2021 through CWE (a finding counts once, under its
     first mapped category). Infra findings are grouped by file kind (Dockerfile, Compose, Kubernetes,
     Terraform, CI, Other).
  6. Offline checks bundle risk: Trivy misconfiguration needs its checks bundle. The scan has no
     network, so the bundle must be present in the image or a mounted cache, and --skip-check-update
     is unverified. If it is missing the module must show an error, not a clean result. Resolve on
     the first real run; consider baking the bundle into the image.
  7. Rule quality is measured, not assumed: scripts/test-semgrep-rules (semgrep --test) in CI and
     scripts/accuracy-appsec against the fixtures; the baseline precision and recall report is
     recorded before the rules are described as accurate.
Options considered:
  - A. Own rules plus Trivy config (chosen): no GPL or registry licence exposure, offline.
  - B. Semgrep registry rules: much broader coverage, but licence terms and network needs unchecked.
  - C. Checkov for infra: broad, but a Python dependency and a separate image to pin.
  - D. Hadolint: good Dockerfile checks, GPL; deferred pending legal review.
Evidence (links to docs/spikes/reports):
  - docs/03 modules 01 and 13, docs/13 section 1, docs/14 Sprints 8 and 9, docs/rules-authoring.md
  - docs/integration/c1 to c6, d1, d2; rules/semgrep; workers/audit-worker/src/runners/appsec.ts, infra.ts
  - Nothing run yet. Semgrep rule syntax (taint, focus-metavariable, f-string patterns) and the
    `semgrep --test` CLI form are from memory and unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - starter.yml overlaps two new rules (hardcoded JWT secret, Flask debug); remove the duplicates
    once the new rules pass, otherwise one line produces two findings.
  - Taint findings land on the sink line; the accuracy harness needs a line tolerance.
  - Kubernetes grouping for generic YAML is a heuristic and may misfile.
  - Cutting module 13 stays allowed under docs/14 section 6.
Review date: 2027-01-15
```
