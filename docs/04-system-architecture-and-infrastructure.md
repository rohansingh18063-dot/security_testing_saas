# Document 04 — System Architecture and Infrastructure Design

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 01, 02, 03
Items marked ⚠ are decisions to validate with a prototype or the owner.

## 1. Architectural drivers

1. Long-running, bursty, CPU-heavy jobs on **untrusted** input → strict control/data-plane separation.
2. Multi-tenant confidentiality of source code → isolation at every layer.
3. Heterogeneous scanners (various languages, licenses) → adapter pattern + container per engine.
4. LLM use under per-tenant data policy and cost budgets.
5. Evidence-first outputs → reproducible runs (pinned versions, recorded hashes).
6. Small team: prefer a **modular monolith** control plane + separate worker fleet over microservices.

## 2. Technology choices (with rationale and alternatives)

| Concern | Choice | Why | Alternatives considered / tradeoff |
|---|---|---|---|
| Frontend | Next.js (React) + TypeScript + Tailwind | SSR for report pages, ecosystem; typed API client generated from OpenAPI | Vite SPA (simpler, no SSR). State: TanStack Query for server state; Redux Toolkit only if complex client state emerges (brief's default likely unnecessary) |
| API (control plane) | NestJS (Node/TS) modular monolith | Structure, DI, guards for RBAC, OpenAPI generation | Express (lighter, less structure); Go/Python (language split cost) |
| DB | PostgreSQL 16+ with row-level security | Relational integrity, RLS for tenant isolation, JSONB for evidence | Document DB rejected: findings are relational |
| Queue | ⚠ Redis-backed (BullMQ) for MVP; evaluate Postgres-based or cloud queue (SQS) for durability | Simple, supports priorities/retries/cancel | Temporal (powerful orchestration, heavier ops) — reconsider if workflows grow complex |
| Object storage | S3-compatible (S3/R2/MinIO) | Uploaded archives, workspaces snapshots, reports, artifacts | Per-tenant prefix + bucket policies + SSE-KMS |
| Cache/rate-limit | Redis | Rate limiting, sessions cache, LLM response cache | — |
| Worker runtime | Containers on ⚠ isolated compute (Kubernetes with gVisor/Kata-class runtime or Firecracker microVMs) | Strong isolation for untrusted code/archives | Plain Docker on shared host **rejected** for Mode B (container escape risk); decision required before Mode B |
| Scanner packaging | One OCI image per engine, pinned digest, read-only FS, non-root, no network | Reproducibility, license separation (GPL/AGPL tools as separate processes) | — |
| AI layer | Internal `LLMGateway` service/module with provider adapters | Policy gating, redaction, budgets, caching, routing | LiteLLM-style proxy (build vs buy ⚠) |
| Diagrams | Mermaid generated from stored edges | No graph DB needed | Neo4j rejected for MVP (extra ops, no query need yet) |
| Observability | OpenTelemetry → Grafana stack or hosted APM; Sentry for errors | Standards-based | — |
| IaC/CI | Terraform; GitHub Actions; image signing and SBOM for our own artifacts | Supply-chain hygiene (SLSA-aligned) | — |

## 3. System context

```mermaid
flowchart LR
  U[User / Org] -->|HTTPS| WEB[Web App]
  WEB --> API[Control Plane API]
  GH[GitHub App] <-->|webhooks, clone via short-lived tokens| API
  API --> PG[(PostgreSQL + RLS)]
  API --> OBJ[(Object Storage)]
  API --> Q[[Queue]]
  Q --> ORCH[Orchestrator]
  ORCH --> WK[Isolated Worker Fleet]
  WK --> OBJ
  WK -->|results via signed API| API
  API --> LLMG[LLM Gateway]
  LLMG --> LLM[(LLM Providers / Local)]
  API --> NOTIF[Notifications / Webhooks]
```

## 4. Trust zones and boundaries

```mermaid
flowchart TB
  subgraph Z0[Zone 0: Internet]
    B[Browsers / GitHub / Targets]
  end
  subgraph Z1[Zone 1: Edge + Control Plane - trusted, no customer code execution]
    WAF[WAF / TLS] --> API2[API]
    API2 --> DB[(Postgres)]
    API2 --> GW[LLM Gateway]
    API2 --> ORC[Orchestrator]
  end
  subgraph Z2[Zone 2: Ingestion sandbox]
    ING[Archive validate / extract / AV scan]
  end
  subgraph Z3[Zone 3: Scan workers - untrusted data, no egress, ephemeral]
    SC[Scanner containers]
  end
  subgraph Z4[Zone 4: Build/Test sandbox - highest risk, microVM, no egress]
    BT[Project build + tests]
  end
  subgraph Z5[Zone 5: Live-target runners - egress only to verified target]
    LV[Lighthouse / ZAP / k6]
  end
  B --> WAF
  ORC --> ING --> OBJ2[(Object storage)]
  ORC --> SC
  ORC --> BT
  ORC --> LV
  SC & BT & LV -->|results only, signed job token| API2
```

Rules: workers have **no credentials** to DB/storage beyond a per-job, per-tenant, time-boxed token; no worker-to-worker traffic; control plane never mounts customer source.

## 5. Audit lifecycle (sequence)

```mermaid
sequenceDiagram
  participant U as User
  participant A as API
  participant Q as Queue
  participant I as Ingestion sandbox
  participant W as Scan workers
  participant L as LLM Gateway
  U->>A: create audit (repo+commit | ZIP, modules)
  A->>A: authz, quota, plan (what will/won't run)
  A->>Q: enqueue ingest job
  Q->>I: fetch/extract/validate/AV scan
  I-->>A: inventory + stack detection
  A->>Q: enqueue module jobs (parallel)
  Q->>W: scanner runs (pinned images)
  W-->>A: SARIF/JSON results
  A->>A: normalize, dedupe, compute severity
  A->>L: triage/explain (redacted context, policy-gated)
  L-->>A: schema-validated annotations
  A->>A: score + coverage, report generation
  A-->>U: results (remediation only on user approval)
```

Job properties: idempotency key per (audit, module, scanner, input hash); retries with backoff for infra errors only (not for scanner "findings"); cancellation via token checked + container kill; per-job and per-audit timeouts; progress events via SSE/WebSocket.

## 6. Components

| Component | Responsibility | Notes |
|---|---|---|
| Web app | UI, auth session, report viewer | Strict CSP, no secrets |
| API modules | Auth/Orgs/Projects/Audits/Findings/Reports/Integrations/Billing | Each module owns tables; cross-module via service interfaces |
| Orchestrator | Plan audits, DAG of jobs, state machine, cancel/retry | Inside control plane initially |
| Ingestion service | GitHub clone (shallow, token), ZIP validation/extraction, AV scan, hash | Runs only in Zone 2 |
| Detector | Stack/inventory detection | Deterministic file-signature rules |
| Scanner adapters | Map engine output → normalized finding (SARIF-compatible) | Contract tests per adapter |
| Normalizer | Fingerprinting, dedupe, severity engine, standards tags | Pure functions, heavily tested |
| LLM Gateway | Provider adapters, policy gate, redaction, budgets, cache, routing | See Doc 08 |
| Remediation service | Patch generation, branch/PR via GitHub App, verification runs | Writes only to new branches |
| Report service | HTML/JSON/CSV/PDF render | PDF via headless renderer in sandbox ⚠ |
| Notification service | Email/webhooks | — |
| Usage/billing | Metering | P2 |

## 7. Storage architecture

| Data | Store | Protection |
|---|---|---|
| Users, orgs, projects, audits, findings, evidence snippets | Postgres (RLS by `org_id`) | Column encryption for evidence snippets and tokens ⚠ (KMS envelope) |
| Source archives, extracted snapshots | Object storage `tenants/{org}/…` | SSE-KMS (per-tenant key P1), lifecycle delete per retention |
| Reports, patches, scanner raw output | Object storage | Signed short-lived URLs |
| Queue payloads | Queue | References only (IDs/URIs), no source |
| Caches (LLM, rate limit) | Redis | Keys namespaced by tenant; LLM cache never cross-tenant |
| Audit logs | Postgres append-only + export to WORM storage | — |

## 8. Scalability and cost

- Autoscale workers on queue depth and age; separate pools per zone/mode; priority queues (interactive quick scans > deep scans > scheduled).
- Large repos: file-count/LOC caps per plan, sparse checkout, per-package scoping for monorepos, cached scanner DBs (Trivy DB) via internal mirror.
- Incremental scans: file-hash diff → scanners that support targeted scans re-run; others re-run fully.
- Storage lifecycle: raw workspaces deleted after audit (default) unless retention set; reports retained per plan.
- Cost controls: LLM budgets, caching, batch API, model routing; scanner time-box; ephemeral compute only.

## 9. Environments and deployment (summary; full in Doc 11)

dev (docker-compose, no real customer data) → staging (prod-like, synthetic fixtures) → production (IaC, blue/green for control plane, worker pools rolled gradually). Secrets in managed secret store; no long-lived cloud creds in workers; images signed and pinned by digest.

## 10. Failure modes

| Failure | Handling |
|---|---|
| Worker crash/timeout | Job retried (infra) or marked `error` with partial results; check outcomes `error` not `passed` |
| Scanner OOM | Resource-limit kill → `error`, suggest smaller scope |
| LLM outage/limit | Fallback model per policy; or skip AI enrichment (findings remain valid) |
| Queue outage | API accepts and persists audit in `pending`; reconciler enqueues |
| Partial audit | Report states exactly which modules completed |

## 11. Open decisions (⚠)

1. Worker isolation technology (gVisor/Kata vs Firecracker) and hosting (K8s vs managed microVM service) — prototype and pen-test before Mode B.
2. BullMQ vs Temporal vs cloud queue.
3. LLM gateway build vs adopt.
4. PDF generation approach.
5. Hosting region(s) and data residency commitments.
