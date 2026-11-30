# Document 11 — Deployment and DevOps Plan

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 04, 05, 10
Cloud vendor is **not decided** (⚠). The plan is written vendor-neutrally with concrete options; choose after the sandbox prototype (Doc 04 §11) because worker isolation capability drives hosting.

## 1. Principles

1. Everything as code (infra, config, policies); no manual production changes.
2. The control plane and the scan/sandbox fleet are **separate deployable units, accounts/projects and networks**.
3. Least privilege and short-lived credentials; no long-lived cloud keys in workers.
4. Reproducible, signed, pinned artifacts (images by digest) — we hold ourselves to the supply-chain standard we audit (SLSA-aligned; exact level to be targeted in implementation).
5. Progressive rollout with fast rollback; scanner/rule upgrades are releases with accuracy gates (Doc 10 §3).

## 2. Environments

| Env | Purpose | Data | Notes |
|---|---|---|---|
| local | Developer machines | Fixtures only | docker-compose: Postgres, Redis, MinIO, API, web, a *non-isolating* worker (dev only; Mode B disabled) |
| ci | Ephemeral per-PR | Fixtures | Testcontainers; fixture accuracy subset |
| staging | Prod-like, own cloud account/project | Synthetic fixtures + test GitHub App/org | Full sandbox stack; load/chaos/pen-test target; live-scan targets are our own fixtures |
| production | Customers | Customer data | Separate account, KMS keys, GitHub App, secrets; no human standing access |

No production data in non-production, ever. Separate GitHub Apps and LLM keys per environment.

## 3. Reference topology (options)

```mermaid
flowchart TB
  subgraph Edge
    CDN[CDN + WAF] --> LB[Load balancer / TLS]
  end
  subgraph CP[Control-plane account/project]
    LB --> WEB[Web app: containers]
    LB --> API[API: containers, ≥2 replicas, multi-AZ]
    API --> PG[(Managed PostgreSQL, multi-AZ, PITR)]
    API --> RD[(Managed Redis)]
    API --> OBJ[(Object storage, SSE-KMS)]
    API --> KMS[KMS / Secrets manager]
    ORCH[Orchestrator/reconciler]
  end
  subgraph SBX[Sandbox account/project - isolated network]
    ING[Ingestion pool]
    SCN[Scan pool - Z3]
    BLD[Build/test pool - Z4 microVM]
    LIVE[Live-target pool - Z5 egress allowlist]
  end
  ORCH -->|job tokens, queue| SCN & ING & BLD & LIVE
  SCN & ING & BLD & LIVE -->|results via internal API| API
  API --> EXT[LLM providers / GitHub]
```

Hosting options for sandbox pools (decide after prototype): (a) Kubernetes with user-space-kernel or lightweight-VM runtime classes on dedicated node pools; (b) microVM-based managed/compute service; (c) dedicated VM per job with image reset. Selection criteria: isolation strength, start latency, cost per job-minute, egress control, observability, operability by a small team. **Shared-kernel plain containers are not acceptable for Mode B.**

Networking: control plane in private subnets; DB/Redis not internet-reachable; sandbox pools have **no route** to control-plane VPC except via the internal API endpoint (private link/allowlisted); sandbox default-deny egress (Z5 allowlists only verified targets via an egress proxy that also blocks private/metadata ranges); NAT egress for control plane restricted to GitHub/LLM/AV endpoints via allowlist proxy where feasible.

## 4. Infrastructure as Code and config

- Terraform (or OpenTofu) modules per layer: network, data, control plane, sandbox, observability, IAM; state in encrypted remote backend with locking; plan reviewed in PR; policy-as-code checks (Checkov — our own Module 13 engine) on every plan.
- Kubernetes (if chosen): GitOps (Argo CD/Flux ⚠ choose one), Pod Security Standards "restricted" for control-plane namespaces, NetworkPolicies default-deny, resource quotas, image admission policy (signed + digest-pinned only).
- Config via environment + secret manager references; no secrets in images/repos/Terraform state plaintext.

## 5. CI/CD pipeline

```mermaid
flowchart LR
  PR[Pull request] --> CI[Lint/typecheck/unit/contract/integration\nsecret+dep+SAST+license scan\nOpenAPI drift\ntenant-isolation subset]
  CI --> REV[Required review + branch protection]
  REV --> MAIN[Merge to main]
  MAIN --> BUILD[Build images\nSBOM, provenance, sign]
  BUILD --> STG[Deploy staging]
  STG --> E2E[E2E, accuracy harness, nightly suites]
  E2E --> APPROVE[Release approval]
  APPROVE --> PROD[Progressive prod rollout]
  PROD --> SMOKE[Smoke + SLO watch → auto-rollback]
```

- CI runners are **not** the scan fleet and hold no production credentials; deploys use short-lived OIDC-federated credentials scoped per environment.
- Branch protection, signed commits/tags (policy ⚠), required checks, CODEOWNERS for security-critical paths (policy gate, redactor, RLS migrations, sandbox profiles, ingestion).
- Third-party actions pinned to commit SHAs; dependabot/renovate-style updates reviewed (Renovate AGPL implications are for *our hosting it*, not for running it on our own repos — legal to confirm).
- Images: minimal base, non-root, read-only FS, vulnerability-scanned (Trivy), signed (verify at admission), pinned by digest. Scanner images are built from upstream releases with checksum verification; version + digest recorded in `scanner_manifest`.
- Database migrations: forward-only, expand/contract pattern, run by migration role before app rollout, rehearsed on staging with production-sized synthetic data; RLS catalog test blocks tables lacking policies.

## 6. Release strategy

| Component | Strategy |
|---|---|
| Web/API | Rolling or blue/green; canary 5% → 25% → 100% with automatic rollback on SLO breach |
| Orchestrator | Versioned job schemas; old and new workers coexist (schema version in job) |
| Scanner/rule updates | Staged: build → accuracy harness diff → staging → canary tenants (internal) → all; rollback by manifest pin |
| Worker images | New pool alongside old; drain old; no in-place mutation |
| Feature flags | Per-tenant flags for Mode B, live scans, remediation, new AI routes; kill switches operable without deploy |
| DB schema | Expand → deploy → backfill → contract across ≥2 releases |

Kill switches (tested quarterly): disable live scans globally; disable Mode B globally; disable AI remediation; disable ingestion; disable specific LLM provider; pause queue; revoke GitHub App installations.

## 7. Observability

- **Logs:** structured JSON, correlation/request IDs, tenant ID (hashed where needed), no source code, no secrets, no prompt bodies; centralized with retention policy; PII scrubbing.
- **Metrics:** RED for API; queue depth/age; job duration by scanner/module; scanner error/timeout/OOM rates; sandbox policy violations; LLM latency/cost/tokens/schema-failure/cache-hit; DB pool/locks/replication lag; per-tenant usage.
- **Traces:** OpenTelemetry across API → orchestrator → worker → gateway.
- **Errors:** Sentry-class tracking for web/API (with data scrubbing).
- **SLOs (provisional):** API availability 99.9% monthly; audit start latency p95 < 60 s from request to `running` (excluding queue saturation policy); result-integrity (zero false `verified/passed` due to platform error) tracked as a quality SLO; AI enrichment success rate.
- **Alerts:** page on cross-tenant denial spikes, sandbox escape signals (seccomp/violation patterns), queue age breaches, DB failover, cost anomalies (LLM spend), KMS/secret access anomalies, GitHub rate-limit exhaustion, scanner crash spikes after a release.
- Uptime/synthetic checks from outside; public status page.

## 8. Backup, recovery, continuity

| Item | Plan (initial targets) |
|---|---|
| Postgres | Automated backups + PITR; RPO ≤ 5 min (PITR), RTO ≤ 4 h; cross-region copy (if data residency allows) |
| Object storage | Versioning on reports/findings artifacts; source snapshots intentionally short-lived (not backed up beyond retention policy — documented) |
| Secrets/KMS | Key rotation schedule; recovery procedure documented; break-glass with dual control |
| Config/IaC | In Git; state backend replicated |
| Restore tests | Quarterly full restore into isolated env with evidence logged (Doc 10 §5.13) |
| DR | Documented runbook; annual game day; control plane re-creatable from IaC; sandbox pools are stateless |
| Backups encryption | At rest with separate keys; access audited; expiry aligned to deletion commitments |

We do not claim recoverability without restore-test evidence — the same rule as Module 17.

## 9. Security operations

- Access: SSO + MFA for staff; no standing prod access; just-in-time elevation with approval and logging; support access to customer data only with customer consent and time-box (Doc 05 T17).
- Vulnerability management: dependencies and images scanned continuously; SLA by severity (Critical 7 d, High 30 d — provisional); emergency patch path.
- Secrets: managed store; rotation automation for GitHub App key, provider keys, DB creds; leak response runbook.
- Pen-tests: external pre-GA and annually; independent sandbox escape test before Mode B; bug-bounty/VDP after GA (security.txt).
- Incident response: on-call rota, severity matrix, runbooks per kill switch, comms templates, post-incident reviews (Doc 05 §4.7).
- Compliance: evidence collection automated toward SOC 2 readiness (policy docs, access reviews, change logs); certification not claimed until audited.

## 10. Capacity and cost management

- Autoscaling worker pools by queue depth and age; per-pool max to cap spend; spot/preemptible capacity only for idempotent scan pools (not for Mode B state-sensitive steps ⚠ evaluate), with job retry on preemption.
- Warm pool sizing for start latency; scale-to-zero for Mode C pool.
- Cached scanner DBs (vulnerability databases mirrored internally; freshness timestamp surfaced in results).
- Tenant quotas/limits per plan: concurrent audits, LOC, scan minutes, LLM budget.
- Cost dashboards: per-audit cost (compute, LLM, storage), per-tenant margin, anomaly alerts; storage lifecycle rules delete expired snapshots/reports automatically.
- Data residency: region selectable per org later (`organizations.data_region`); initial single region ⚠ decision.

## 11. Operational readiness checklist (before first design partner — gate G3; extend before GA — gate G6)

Design-partner additions (owner decision 2026-11-30): pilot agreement + DPA signed; per-partner tenant policy set to `zdr_only` (or AI off); Mode B, live scans and remediation flags off by default; security questionnaire pack ready; partner-specific incident contacts; data deleted on exit with deletion record.

- [ ] Sandbox pool independently attacked; findings remediated.
- [ ] Tenant-isolation matrix green in CI for 30 days.
- [ ] Restore test completed with evidence.
- [ ] Kill switches exercised.
- [ ] Incident runbooks + on-call tested via tabletop.
- [ ] Legal: ToS, DPA, sub-processor list, license review (Doc 01 §3), incident-notification duties.
- [ ] Accuracy report + limitations published.
- [ ] Vendor/LLM terms and pricing re-verified (Doc 08 §8).
- [ ] Status page and security contact live.

## 12. Open items

1. Cloud/vendor and region(s); sandbox hosting option.
2. Kubernetes vs simpler container service for the control plane (recommended: simpler managed container service for control plane if sandbox is elsewhere; avoid operational overhead).
3. GitOps tool choice (if K8s).
4. SLA offered to customers (derive from proven SLO history).
5. Signed-commit/SLSA target level policy.
