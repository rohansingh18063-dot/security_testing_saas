# Document 07 — API Architecture and OpenAPI Specification

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 02, 04, 05, 06
Format: OpenAPI 3.1 (3.1.2 is the latest 3.1.x; 3.2.1 is the newest overall per verification addendum 01e, 2026-11-30). 3.1 is kept for tooling maturity; reconsider 3.2.x at implementation. The seed YAML below was linted with Redocly CLI 1.34.5 on 2026-11-30: **valid, 0 errors, 18 style warnings** (missing `operationId` on operations, missing 4xx responses on some operations) — to be fixed when the spec is generated from code. The YAML in §8 is the authoritative **seed** spec for core resources; the full spec is generated from NestJS decorators and checked in CI (contract tests, drift check).

## 1. Conventions

| Topic | Rule |
|---|---|
| Base | `https://api.<domain>/v1` ; versioned in path; breaking changes ⇒ `/v2`; deprecation via `Deprecation`/`Sunset` headers |
| Auth | Browser: session cookie (`HttpOnly; Secure; SameSite=Lax`) + CSRF token header on unsafe methods. API/CI: `Authorization: Bearer <api_token>` (scoped, hashed at rest). Worker callbacks: short-lived signed **job tokens** on a separate internal API (not public) |
| Tenancy | Org taken from the authenticated membership/token, never trusted from the body; `/orgs/{orgId}/…` paths are checked against it. Wrong-org resource ⇒ `404` (not `403`) to avoid existence leaks |
| Authorization | Role map (owner/admin/member/viewer/auditor) → permission per operation (table §3); deny by default; enforced in one policy layer |
| Validation | JSON Schema (from OpenAPI) at the boundary; unknown fields rejected; max body 1 MB (uploads use presigned/multipart endpoints with own limits) |
| IDs | UUIDv7 strings |
| Pagination | Cursor-based: `?limit=` (default 25, max 100), `?cursor=` ; response `{data:[], page:{next_cursor, has_more}}` |
| Filtering/sorting | Explicit allowlists per endpoint (e.g. `severity`, `module`, `status`, `classification`, `q`); `sort=-last_detected_at` |
| Idempotency | `Idempotency-Key` header supported on `POST` that create audits, patches, reports; replay returns original result for 24h |
| Errors | RFC 9457 `application/problem+json`: `{type,title,status,detail,code,request_id,errors[]}`; stable `code` values; never leak stack traces or internals |
| Rate limits | Per token/user/org/IP, token-bucket; headers `RateLimit-Limit/Remaining/Reset` and `Retry-After` on `429`. Initial defaults: reads 600/min/org, writes 60/min/org, audit creation 10/min/org, auth endpoints 10/min/IP, LLM-backed endpoints 30/min/org (and budget caps) — to be tuned |
| Async | Long operations return `202` + resource with `status`; progress via `GET` polling or SSE `/audits/{id}/events` |
| Correlation | `X-Request-ID` accepted/generated and echoed; propagated to logs/traces |
| Security headers | HSTS, `X-Content-Type-Options: nosniff`, no CORS wildcard (allowlist app origin only) |
| Dates | RFC 3339 UTC |

## 2. Resource model and endpoints

### Authentication & users
| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Create account (email verification sent) |
| POST | `/auth/login` | Password login (rate-limited; MFA challenge if enabled) |
| POST | `/auth/mfa/verify` | Complete MFA |
| POST | `/auth/logout` | Invalidate session |
| POST | `/auth/password/forgot` · `/auth/password/reset` | Reset flow (uniform responses to prevent enumeration) |
| GET/PATCH | `/me` | Profile |
| POST/DELETE | `/me/mfa` | Enroll/remove MFA |
| GET/POST/DELETE | `/me/api-tokens` | Manage tokens (secret shown once) |
| GET | `/me/sessions` · DELETE `/me/sessions/{id}` | Session management |

### Organizations
| Method | Path | Purpose |
|---|---|---|
| POST | `/orgs` | Create org |
| GET/PATCH | `/orgs/{orgId}` | Read/update (retention, name) |
| GET/POST | `/orgs/{orgId}/members` · PATCH/DELETE `/…/{userId}` | Members & roles |
| GET/PUT | `/orgs/{orgId}/policy` | Tenant policy (LLM policy, Mode B/live-scan/remediation toggles; owner/admin only; audit-logged) |
| GET | `/orgs/{orgId}/audit-logs` | Org audit log |
| GET | `/orgs/{orgId}/usage` | Usage and plan limits |

### Projects, sources
| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/orgs/{orgId}/projects` | List/create |
| GET/PATCH/DELETE | `/orgs/{orgId}/projects/{projectId}` | Read/update/delete (deletion record created) |
| GET | `/orgs/{orgId}/github/installations` · `/…/repos` | List App installations/repos |
| POST | `/orgs/{orgId}/projects/{projectId}/repository` | Connect repo (installation + repo) |
| DELETE | same | Revoke connection |
| GET | `/…/repository/branches` · `/…/commits?branch=` | Branch/commit selection |
| POST | `/orgs/{orgId}/projects/{projectId}/uploads` | Start ZIP upload → returns presigned upload URL + constraints (size/ratio limits) |
| POST | `/…/uploads/{uploadId}/complete` | Triggers sandboxed validation; returns `project_version` (`202`) |
| GET | `/…/versions` · `/…/versions/{versionId}` | Audited versions (commit SHA / archive hash) |
| DELETE | `/…/versions/{versionId}/snapshot` | Delete stored source now |

### Audits
| Method | Path | Purpose |
|---|---|---|
| POST | `/orgs/{orgId}/projects/{projectId}/audits/plan` | Dry-run: returns what will run / not run, estimated cost, and why (no job created) |
| POST | `/…/audits` | Create audit `{version, profile, modules, modes, live_target_id?}` → `202` |
| GET | `/…/audits` · `/…/audits/{auditId}` | List / status (incl. `plan`, `scanner_manifest`, `score_summary`) |
| POST | `/…/audits/{auditId}/cancel` | Cancel (idempotent) |
| GET | `/…/audits/{auditId}/events` | SSE progress |
| GET | `/…/audits/{auditId}/modules` | Per-module status and coverage summary |
| GET | `/…/audits/{auditId}/modules/{moduleKey}` | Module results incl. `check_results` |
| GET | `/…/audits/{auditId}/coverage` | All check outcomes grouped (`passed/failed/not_assessed/not_applicable/error`) |
| GET | `/…/audits/{auditId}/architecture?kind=` | Diagram edges + rendered Mermaid text |
| GET | `/…/audits/{a}/compare/{b}` | New / resolved / regressed / unchanged findings |

### Findings
| Method | Path | Purpose |
|---|---|---|
| GET | `/orgs/{orgId}/projects/{projectId}/findings` | Filter: `module, severity, classification, status, standard, q, file, audit_id` |
| GET | `/…/findings/{findingId}` | Detail incl. observations, evidence (masked), history |
| PATCH | `/…/findings/{findingId}` | Update **status** only to user-settable states (`acknowledged`, `accepted_risk`, `false_positive`, reopen); **justification required** for the latter two; `verified_resolved` is rejected (verification service only) |
| POST | `/…/findings/{findingId}/suppressions` | Create suppression with reason + expiry |
| GET | `/…/findings/{findingId}/explanation` · POST `/…/explain` | Level 1 explain (cached; LLM-backed, policy-gated) |

### Remediation
| Method | Path | Purpose |
|---|---|---|
| POST | `/…/findings/{findingId}/fixes` | Level 2: generate fix → `202` (patch `generated`) |
| GET | `/…/fixes/{patchId}` | Diff, tests, new-dependency flags |
| POST | `/…/fixes/{patchId}/approve` | Explicit approval (requires `remediation_enabled`, role ≥ member; records approver; step-up auth if org requires) |
| POST | `/…/fixes/{patchId}/apply` | Level 3: branch + PR (never default branch) → `202` |
| POST | `/…/fixes/{patchId}/verify` | Run verification (rescan + tests) |
| GET | `/…/fixes/{patchId}/verification` | Evidence |
| POST | `/…/fixes/{patchId}/rollback` | Close PR/revert branch; record in history |
| GET | `/…/patch-history` | Patch history per project |

### Reports
| Method | Path | Purpose |
|---|---|---|
| POST | `/…/audits/{auditId}/reports` | `{format}` → `202` |
| GET | `/…/reports/{reportId}` | Metadata + short-lived signed download URL |

### Live targets (Mode C)
| Method | Path | Purpose |
|---|---|---|
| POST | `/orgs/{orgId}/targets` | Begin ownership verification (returns DNS/file challenge) |
| POST | `/…/targets/{id}/verify` | Check challenge; set caps and authorization attestation |

### Notifications, integrations, webhooks
`GET/PATCH /me/notifications`; `GET/POST/DELETE /orgs/{orgId}/integrations`; inbound `POST /webhooks/github` (signature-verified, replay-protected, `200` fast then async); outbound webhook subscriptions with HMAC signatures and retry.

### Internal (worker) API — not public
`POST /internal/jobs/{jobId}/heartbeat`, `/results`, `/artifacts` — job-token auth, org/audit-scoped, schema-validated; results lacking required artifacts are recorded as `error`.

## 3. Authorization matrix (initial)

| Operation | owner | admin | member | viewer | auditor |
|---|---|---|---|---|---|
| View projects/findings/reports | ✓ | ✓ | ✓ | ✓ | ✓ (read-only, may be time-boxed) |
| Create project/audit | ✓ | ✓ | ✓ | – | – |
| Mark FP / accepted risk (with justification) | ✓ | ✓ | ✓ | – | – |
| Generate fix (L2) | ✓ | ✓ | ✓ | – | – |
| Approve/apply fix (L3) | ✓ | ✓ | ✓ if org allows | – | – |
| Manage tenant policy, retention, integrations | ✓ | ✓ | – | – | – |
| Live targets / Mode C | ✓ | ✓ | – | – | – |
| Members/roles, billing, delete org | ✓ | – | – | – | – |

## 4. Error codes (stable, excerpt)

`validation_failed`(422) · `unauthenticated`(401) · `forbidden`(403) · `not_found`(404) · `conflict`(409) · `quota_exceeded`(402/429) · `rate_limited`(429) · `archive_rejected`(422, with reason: `too_large|too_many_files|expansion_ratio|path_traversal|symlink|malware|unsupported`) · `policy_blocked`(403, e.g. LLM policy forbids this model/feature) · `target_unverified`(403) · `remediation_disabled`(403) · `verification_required`(409) · `internal_error`(500, with `request_id` only).

## 5. Security-specific API requirements

- Responses never include full secret values; evidence endpoints return masked content only.
- Signed URLs: ≤15 min TTL, bound to key; downloads logged.
- GitHub webhooks: verify HMAC, dedupe by delivery ID.
- Mass-assignment protection: DTO allowlists; response DTOs explicit (no entity dumps).
- Enumeration protection on auth endpoints; uniform timing/messages.
- All state-changing admin/policy/remediation actions write `audit_logs`.

## 6. Versioning, compatibility, testing

Contract tests generated from the spec (Schemathesis-style property tests in CI ⚠ tool to confirm), RLS/tenant tests run through the HTTP layer, backward-compat check on spec diffs (breaking change fails CI).

## 7. Open items

1. Public API/CI tokens: scopes list (`audits:write`, `findings:read`, `sarif:upload`…).
2. GraphQL — intentionally not offered (REST + SSE sufficient).
3. SARIF upload endpoint for CI mode (P1): `POST /…/imports/sarif`.

## 8. OpenAPI 3.1 seed (core resources)

```yaml
openapi: 3.1.0
info:
  title: Audit Platform API
  version: 0.1.0
  description: Seed specification; full spec is generated from code and drift-checked in CI.
servers:
  - url: https://api.example.com/v1
security:
  - cookieAuth: []
  - bearerAuth: []
tags: [{name: auth}, {name: projects}, {name: audits}, {name: findings}, {name: remediation}, {name: reports}]
paths:
  /orgs/{orgId}/projects/{projectId}/audits/plan:
    post:
      tags: [audits]
      summary: Dry-run an audit plan (no job created)
      parameters: [{$ref: '#/components/parameters/OrgId'}, {$ref: '#/components/parameters/ProjectId'}]
      requestBody:
        required: true
        content: {application/json: {schema: {$ref: '#/components/schemas/AuditRequest'}}}
      responses:
        '200': {description: Plan, content: {application/json: {schema: {$ref: '#/components/schemas/AuditPlan'}}}}
        '422': {$ref: '#/components/responses/Problem'}
  /orgs/{orgId}/projects/{projectId}/audits:
    post:
      tags: [audits]
      summary: Create an audit
      parameters:
        - {$ref: '#/components/parameters/OrgId'}
        - {$ref: '#/components/parameters/ProjectId'}
        - {name: Idempotency-Key, in: header, schema: {type: string, maxLength: 128}}
      requestBody:
        required: true
        content: {application/json: {schema: {$ref: '#/components/schemas/AuditRequest'}}}
      responses:
        '202': {description: Accepted, content: {application/json: {schema: {$ref: '#/components/schemas/Audit'}}}}
        '403': {$ref: '#/components/responses/Problem'}
        '429': {$ref: '#/components/responses/Problem'}
    get:
      tags: [audits]
      summary: List audits
      parameters: [{$ref: '#/components/parameters/OrgId'}, {$ref: '#/components/parameters/ProjectId'}, {$ref: '#/components/parameters/Limit'}, {$ref: '#/components/parameters/Cursor'}]
      responses:
        '200': {description: OK, content: {application/json: {schema: {$ref: '#/components/schemas/AuditPage'}}}}
  /orgs/{orgId}/projects/{projectId}/audits/{auditId}/coverage:
    get:
      tags: [audits]
      summary: Check outcomes, including not-assessed checks
      parameters: [{$ref: '#/components/parameters/OrgId'}, {$ref: '#/components/parameters/ProjectId'}, {$ref: '#/components/parameters/AuditId'}]
      responses:
        '200': {description: OK, content: {application/json: {schema: {$ref: '#/components/schemas/Coverage'}}}}
  /orgs/{orgId}/projects/{projectId}/findings:
    get:
      tags: [findings]
      summary: List findings
      parameters:
        - {$ref: '#/components/parameters/OrgId'}
        - {$ref: '#/components/parameters/ProjectId'}
        - {$ref: '#/components/parameters/Limit'}
        - {$ref: '#/components/parameters/Cursor'}
        - {name: severity, in: query, schema: {type: array, items: {$ref: '#/components/schemas/Severity'}}}
        - {name: module, in: query, schema: {type: string}}
        - {name: classification, in: query, schema: {$ref: '#/components/schemas/Classification'}}
        - {name: status, in: query, schema: {$ref: '#/components/schemas/FindingStatus'}}
        - {name: q, in: query, schema: {type: string, maxLength: 200}}
      responses:
        '200': {description: OK, content: {application/json: {schema: {$ref: '#/components/schemas/FindingPage'}}}}
  /orgs/{orgId}/projects/{projectId}/findings/{findingId}:
    patch:
      tags: [findings]
      summary: Update user-settable status (justification required for accepted_risk/false_positive)
      parameters: [{$ref: '#/components/parameters/OrgId'}, {$ref: '#/components/parameters/ProjectId'}, {$ref: '#/components/parameters/FindingId'}]
      requestBody:
        required: true
        content: {application/json: {schema: {$ref: '#/components/schemas/FindingStatusUpdate'}}}
      responses:
        '200': {description: Updated, content: {application/json: {schema: {$ref: '#/components/schemas/Finding'}}}}
        '422': {$ref: '#/components/responses/Problem'}
  /orgs/{orgId}/projects/{projectId}/fixes/{patchId}/approve:
    post:
      tags: [remediation]
      summary: Explicitly approve a generated patch
      parameters: [{$ref: '#/components/parameters/OrgId'}, {$ref: '#/components/parameters/ProjectId'}, {name: patchId, in: path, required: true, schema: {type: string, format: uuid}}]
      responses:
        '200': {description: Approved}
        '403': {$ref: '#/components/responses/Problem'}
        '409': {$ref: '#/components/responses/Problem'}
components:
  securitySchemes:
    cookieAuth: {type: apiKey, in: cookie, name: session}
    bearerAuth: {type: http, scheme: bearer}
  parameters:
    OrgId: {name: orgId, in: path, required: true, schema: {type: string, format: uuid}}
    ProjectId: {name: projectId, in: path, required: true, schema: {type: string, format: uuid}}
    AuditId: {name: auditId, in: path, required: true, schema: {type: string, format: uuid}}
    FindingId: {name: findingId, in: path, required: true, schema: {type: string, format: uuid}}
    Limit: {name: limit, in: query, schema: {type: integer, minimum: 1, maximum: 100, default: 25}}
    Cursor: {name: cursor, in: query, schema: {type: string}}
  responses:
    Problem:
      description: Error (RFC 9457)
      content: {application/problem+json: {schema: {$ref: '#/components/schemas/Problem'}}}
  schemas:
    Severity: {type: string, enum: [critical, high, medium, low, info]}
    Classification: {type: string, enum: [confirmed, likely, potential, false_positive_candidate]}
    CheckOutcome: {type: string, enum: [passed, failed, not_assessed, not_applicable, error]}
    FindingStatus: {type: string, enum: [open, acknowledged, fix_proposed, fix_applied, verified_resolved, accepted_risk, false_positive]}
    AuditRequest:
      type: object
      additionalProperties: false
      required: [project_version_id, profile]
      properties:
        project_version_id: {type: string, format: uuid}
        profile: {type: string, enum: [quick, standard, deep, custom]}
        modules: {type: array, items: {type: string}}
        modes: {type: array, items: {type: string, enum: [A, B, C]}}
        live_target_id: {type: string, format: uuid}
    AuditPlan:
      type: object
      required: [will_run, will_not_run]
      properties:
        will_run: {type: array, items: {type: object, properties: {module: {type: string}, check: {type: string}}}}
        will_not_run:
          type: array
          items:
            type: object
            required: [module, check, reason_code]
            properties: {module: {type: string}, check: {type: string}, reason_code: {type: string}}
        estimated_cost: {type: object, properties: {llm_usd: {type: number}, scan_minutes: {type: number}}}
    Audit:
      type: object
      required: [id, status, project_version_id, created_at]
      properties:
        id: {type: string, format: uuid}
        status: {type: string, enum: [pending, ingesting, running, cancelling, cancelled, completed, completed_with_errors, failed]}
        project_version_id: {type: string, format: uuid}
        commit_sha: {type: [string, 'null']}
        archive_sha256: {type: [string, 'null']}
        progress_pct: {type: integer, minimum: 0, maximum: 100}
        scanner_manifest: {type: array, items: {type: object}}
        score_summary: {type: object}
        created_at: {type: string, format: date-time}
        finished_at: {type: [string, 'null'], format: date-time}
    AuditPage:
      type: object
      properties: {data: {type: array, items: {$ref: '#/components/schemas/Audit'}}, page: {$ref: '#/components/schemas/Page'}}
    Coverage:
      type: object
      properties:
        summary: {type: object, additionalProperties: {type: integer}}
        checks:
          type: array
          items:
            type: object
            required: [module, check, outcome]
            properties:
              module: {type: string}
              check: {type: string}
              outcome: {$ref: '#/components/schemas/CheckOutcome'}
              reason_code: {type: [string, 'null']}
    Finding:
      type: object
      required: [id, module, title, severity, classification, status, fingerprint]
      properties:
        id: {type: string, format: uuid}
        module: {type: string}
        title: {type: string}
        severity: {$ref: '#/components/schemas/Severity'}
        severity_basis: {type: object, description: CVSS/EPSS/KEV/reachability inputs}
        confidence: {type: integer, minimum: 0, maximum: 100}
        classification: {$ref: '#/components/schemas/Classification'}
        status: {$ref: '#/components/schemas/FindingStatus'}
        fingerprint: {type: string}
        file_path: {type: string}
        line_start: {type: integer}
        standards_tags: {type: array, items: {type: string}}
        first_detected_at: {type: string, format: date-time}
        last_detected_at: {type: string, format: date-time}
        ai_annotation: {type: [object, 'null'], description: Always labelled AI-generated}
    FindingPage:
      type: object
      properties: {data: {type: array, items: {$ref: '#/components/schemas/Finding'}}, page: {$ref: '#/components/schemas/Page'}}
    FindingStatusUpdate:
      type: object
      additionalProperties: false
      required: [status]
      properties:
        status: {type: string, enum: [open, acknowledged, accepted_risk, false_positive]}
        justification: {type: string, minLength: 10, maxLength: 2000}
        expires_at: {type: string, format: date-time}
      if: {properties: {status: {enum: [accepted_risk, false_positive]}}}
      then: {required: [justification]}
    Page:
      type: object
      properties: {next_cursor: {type: [string, 'null']}, has_more: {type: boolean}}
    Problem:
      type: object
      required: [type, title, status, code, request_id]
      properties:
        type: {type: string}
        title: {type: string}
        status: {type: integer}
        detail: {type: string}
        code: {type: string}
        request_id: {type: string}
        errors: {type: array, items: {type: object}}
```
