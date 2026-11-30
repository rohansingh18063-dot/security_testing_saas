# Document 06 — Database Schema and ER Diagram

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 02 §5.5/§7, Doc 03, Doc 04 §7
Target: PostgreSQL 16+. IDs are UUIDv7 (`uuid`, time-ordered). All timestamps `timestamptz` UTC. Soft delete only where stated; customer-data deletion is hard delete with a deletion record.

## 1. Design decisions

1. **Finding identity vs observation.** `findings` is the logical issue in a project (stable `fingerprint`); `finding_observations` records each audit's sighting. This gives history, regression detection, "first/last detected" and diffs without duplicating rows per audit.
2. **Coverage is data.** `check_results` stores every check outcome (`passed|failed|not_assessed|not_applicable|error`) so "not assessed" is queryable and scores/reports can't hide it.
3. **Tenant isolation:** every tenant-owned table has `org_id` (denormalized, NOT NULL), with Row-Level Security: `USING (org_id = current_setting('app.org_id')::uuid)`. The app role is non-superuser and cannot bypass RLS; migrations use a separate role. Composite FKs `(org_id, id)` prevent cross-tenant references.
4. No graph DB: architecture edges stored relationally (`architecture_edges`).
5. Large blobs (archives, raw scanner output, reports, patches) live in object storage; DB stores URIs, sizes and SHA-256.
6. Secrets: tokens/evidence encrypted at application level (envelope, KMS) — columns marked 🔒 hold ciphertext.
7. Tables deliberately omitted vs the brief's list: `Roles`/`Permissions` tables (roles are an enum + static permission map in code, a table only if custom roles become a requirement); `AuditModules` (static catalogue in code/config, referenced by `module_key`).

## 2. ER diagram

```mermaid
erDiagram
  USERS ||--o{ ORG_MEMBERS : "belongs"
  ORGANIZATIONS ||--o{ ORG_MEMBERS : has
  ORGANIZATIONS ||--o{ PROJECTS : owns
  ORGANIZATIONS ||--|| TENANT_POLICIES : configures
  PROJECTS ||--o{ REPOSITORY_CONNECTIONS : uses
  PROJECTS ||--o{ PROJECT_VERSIONS : snapshots
  PROJECTS ||--o{ AUDIT_JOBS : runs
  PROJECT_VERSIONS ||--o{ AUDIT_JOBS : audited_as
  AUDIT_JOBS ||--o{ SCANNER_RUNS : executes
  AUDIT_JOBS ||--o{ CHECK_RESULTS : records
  SCANNER_RUNS ||--o{ FINDING_OBSERVATIONS : emits
  PROJECTS ||--o{ FINDINGS : tracks
  FINDINGS ||--o{ FINDING_OBSERVATIONS : seen_in
  FINDING_OBSERVATIONS ||--o{ FINDING_EVIDENCE : supports
  FINDINGS ||--o{ SUPPRESSIONS : may_have
  FINDINGS ||--o{ REMEDIATION_SUGGESTIONS : addressed_by
  REMEDIATION_SUGGESTIONS ||--o{ REMEDIATION_PATCHES : produces
  REMEDIATION_PATCHES ||--o{ VERIFICATION_RUNS : verified_by
  AUDIT_JOBS ||--o{ REPORTS : generates
  AUDIT_JOBS ||--o{ ARCHITECTURE_EDGES : maps
  AUDIT_JOBS ||--o{ LLM_CALLS : meters
  ORGANIZATIONS ||--o{ INTEGRATIONS : connects
  ORGANIZATIONS ||--o{ TARGET_VERIFICATIONS : proves
  ORGANIZATIONS ||--o{ NOTIFICATIONS : receives
  ORGANIZATIONS ||--o{ USAGE_RECORDS : consumes
  ORGANIZATIONS ||--o{ AUDIT_LOGS : logs
```

## 3. Tables

Legend: PK primary key · FK foreign key · UQ unique · IX index · 🔒 encrypted. Every table below except `users` and platform-level tables has `org_id uuid NOT NULL REFERENCES organizations(id)` with RLS (not repeated in each listing but included in indexes where noted).

### 3.1 Identity and tenancy

**users** (global; no `org_id`; RLS not applicable — access only via auth service)
| column | type | notes |
|---|---|---|
| id | uuid PK | |
| email | citext | UQ |
| password_hash | text null | Argon2id; null for SSO-only |
| mfa_enabled | bool | default false |
| mfa_secret 🔒 | bytea null | TOTP secret |
| email_verified_at | timestamptz null | |
| status | text | `active|disabled` |
| created_at, last_login_at | timestamptz | |

**organizations**: `id PK`, `name`, `slug UQ`, `plan text`, `data_region text`, `retention_days int default 30`, `created_at`, `deleted_at null`. IX(slug).

**org_members**: `id PK`, `org_id FK`, `user_id FK`, `role text CHECK IN ('owner','admin','member','viewer','auditor')`, `invited_by FK users null`, `created_at`. UQ(org_id,user_id). IX(user_id). *Tenant: RLS by org_id; user can list own memberships via security-definer function.*

**tenant_policies**: `org_id PK/FK`, `llm_policy text CHECK IN ('zdr_only','byok','self_hosted','standard')`, `allowed_models jsonb`, `llm_monthly_budget_usd numeric(10,2)`, `byok_key_ref text null` (secret-manager reference, not the key), `remediation_enabled bool default false`, `mode_b_enabled bool default false`, `live_scan_enabled bool default false`, `updated_by FK users`, `updated_at`.

**sessions** / **api_tokens** (auth service): `id PK`, `user_id FK`, `token_hash` UQ, `org_id null`, `scopes text[]`, `expires_at`, `revoked_at`, `last_used_at`. IX(user_id), IX(expires_at).

### 3.2 Projects and sources

**projects**: `id PK`, `org_id FK`, `name`, `source_type text CHECK IN ('github','zip')`, `default_branch text null`, `detected_stack jsonb` (latest inventory snapshot), `created_by FK`, `created_at`, `archived_at null`. UQ(org_id,name). IX(org_id,created_at desc).

**repository_connections**: `id PK`, `org_id`, `project_id FK`, `provider text` ('github'), `installation_id bigint`, `repo_full_name text`, `repo_external_id bigint`, `permissions_level text CHECK IN ('read','read_write_branches')`, `connected_by FK`, `revoked_at null`. UQ(project_id) WHERE revoked_at IS NULL. *No tokens stored: installation tokens minted just-in-time by control plane from the App key.*

**project_versions** (what was audited): `id PK`, `org_id`, `project_id FK`, `kind text CHECK IN ('git_commit','zip')`, `commit_sha char(40) null`, `branch text null`, `archive_sha256 char(64) null`, `archive_uri text null`, `archive_size_bytes bigint`, `file_count int`, `loc_estimate int`, `ingest_status text` ('pending|validated|rejected|quarantined'), `rejection_reason text null`, `retained_until timestamptz`, `snapshot_deleted_at null`, `created_at`. CHECK exactly one of commit_sha/archive_sha256. UQ(project_id, commit_sha) WHERE commit_sha IS NOT NULL; UQ(project_id, archive_sha256) WHERE archive_sha256 IS NOT NULL. IX(retained_until) for lifecycle jobs.

**target_verifications** (Mode C ownership proof): `id PK`, `org_id`, `project_id FK null`, `target_url_origin text`, `method text` ('dns_txt','file'), `challenge_token_hash`, `verified_at null`, `expires_at`, `max_vus int`, `max_rps int`, `authorized_by FK users`, `authorization_text_hash`. UQ(org_id,target_url_origin). IX(expires_at).

### 3.3 Audits

**audit_jobs**: `id PK`, `org_id`, `project_id FK`, `project_version_id FK`, `profile text` ('quick','standard','deep','custom'), `modes text[]` (subset of 'A','B','C'), `modules text[]`, `status text CHECK IN ('pending','ingesting','running','cancelling','cancelled','completed','completed_with_errors','failed')`, `plan jsonb` (which checks will/won't run, shown pre-start), `scanner_manifest jsonb` (engine, image digest, rule version per scanner), `requested_by FK`, `base_audit_id FK audit_jobs null` (for incremental/diff), `progress_pct smallint`, `score_summary jsonb` (documented formula inputs + outputs incl. coverage cap), `created_at`, `started_at`, `finished_at`, `cancel_requested_at`. IX(org_id,project_id,created_at desc), IX(status) WHERE status IN ('pending','running').

**scanner_runs**: `id PK`, `org_id`, `audit_job_id FK`, `module_key text`, `scanner_name text`, `scanner_version text`, `image_digest text`, `rule_version text`, `zone text` ('Z3','Z4','Z5'), `idempotency_key text`, `status text` ('queued','running','succeeded','failed','timed_out','cancelled','oom'), `attempt smallint`, `exit_code int null`, `raw_output_uri text null`, `raw_output_sha256`, `resource_usage jsonb`, `started_at`, `finished_at`, `error text null`. UQ(audit_job_id, idempotency_key). IX(audit_job_id), IX(org_id,status).

**check_results** (coverage): `id PK`, `org_id`, `audit_job_id FK`, `module_key text`, `check_key text`, `outcome text CHECK IN ('passed','failed','not_assessed','not_applicable','error')`, `reason_code text null` (e.g. `no_live_target`, `unsupported_framework`, `mode_disabled`, `no_user_evidence`, `scanner_error`), `reason_detail text null`, `scanner_run_id FK null`, `standards_tags text[]`, `created_at`. UQ(audit_job_id, module_key, check_key). IX(audit_job_id, outcome). CHECK: `outcome IN ('not_assessed','not_applicable','error') ⇒ reason_code NOT NULL`. *Invariant enforced in app + tests: absence of a check_result row for a planned check is a bug and fails audit completion.*

### 3.4 Findings

**findings** (logical issue per project): `id PK`, `org_id`, `project_id FK`, `fingerprint text` (stable hash: rule + normalized code context + location-independent anchor), `module_key`, `rule_id`, `title`, `cwe int[]`, `standards_tags text[]`, `current_status text CHECK IN ('open','acknowledged','fix_proposed','fix_applied','verified_resolved','accepted_risk','false_positive')`, `status_reason text`, `status_changed_by FK null`, `status_changed_at`, `first_detected_audit_id FK`, `first_detected_at`, `last_detected_audit_id FK`, `last_detected_at`, `reopen_count int default 0`, `latest_severity text`, `latest_classification text`. UQ(project_id, fingerprint). IX(project_id, current_status, latest_severity), IX(project_id, module_key), GIN(standards_tags), full-text IX on title.

**finding_observations** (per audit): `id PK`, `org_id`, `finding_id FK`, `audit_job_id FK`, `scanner_run_id FK`, `severity text CHECK IN ('critical','high','medium','low','info')`, `severity_basis jsonb` (cvss vector/score, epss, kev, reachability, adjustments — the audit trail of the computation), `confidence smallint` (0–100), `classification text CHECK IN ('confirmed','likely','potential','false_positive_candidate')`, `file_path text`, `line_start int`, `line_end int`, `description text`, `root_cause text null`, `impact text null`, `exploitability text null`, `recommended_fix text null`, `verification_method text`, `ai_annotation jsonb null` (model, prompt_hash, output; always flagged `ai_generated:true`), `created_at`. UQ(audit_job_id, finding_id, file_path, line_start). IX(audit_job_id, severity), IX(finding_id, created_at desc).

**finding_evidence**: `id PK`, `org_id`, `observation_id FK`, `kind text` ('code_snippet','taint_trace','scanner_output','test_result','config_excerpt','dependency_path'), `content 🔒 text` (masked where secret; size-capped), `content_sha256`, `is_masked bool`, `created_at`. IX(observation_id). *Secret findings: content holds masked form only; full value never stored.*

**suppressions**: `id PK`, `org_id`, `project_id FK`, `finding_id FK null`, `rule_id text null`, `path_glob text null`, `reason text NOT NULL`, `created_by FK`, `expires_at timestamptz`, `created_at`, `revoked_at null`. IX(project_id, expires_at). CHECK at least one of finding_id/rule_id/path_glob.

**architecture_edges**: `id PK`, `org_id`, `audit_job_id FK`, `diagram_kind text`, `src_node text`, `dst_node text`, `edge_type text`, `basis text CHECK IN ('evidence','inferred')`, `file_path text null`, `line int null`, `inference_note text null`. CHECK basis='evidence' ⇒ file_path NOT NULL. IX(audit_job_id, diagram_kind).

**sbom_components** (for Module 05; optional table to avoid blob-only SBOM): `id PK`, `org_id`, `audit_job_id FK`, `purl text`, `name`, `version`, `ecosystem`, `license_spdx text null`, `is_direct bool`, `scope text`. IX(audit_job_id), IX(purl). *Full CycloneDX document also stored in object storage.*

### 3.5 Remediation

**remediation_suggestions**: `id PK`, `org_id`, `finding_id FK`, `level smallint CHECK IN (1,2)` (L1 explain, L2 generated fix), `content jsonb` (explanation, steps), `generated_by text` ('rule_template','ai'), `llm_call_id FK null`, `created_at`. IX(finding_id).

**remediation_patches**: `id PK`, `org_id`, `suggestion_id FK`, `finding_id FK`, `diff_uri text`, `diff_sha256`, `files_changed int`, `new_dependencies jsonb` (flagged for manual approval), `status text CHECK IN ('generated','approved','applying','pr_opened','merged','rejected','rolled_back','failed')`, `approved_by FK null`, `approved_at null`, `branch_name text null`, `pr_url text null`, `base_commit_sha char(40)`, `created_at`. IX(finding_id), IX(org_id,status). CHECK status IN ('applying','pr_opened','merged') ⇒ approved_by NOT NULL.

**verification_runs**: `id PK`, `org_id`, `patch_id FK`, `audit_job_id FK` (the re-scan), `tests_executed bool`, `tests_passed bool null`, `fingerprint_absent bool`, `new_findings_introduced int`, `result text CHECK IN ('verified','not_verified','regressed','error')`, `evidence jsonb`, `created_at`. IX(patch_id). *`findings.current_status='verified_resolved'` may be set only by the verification service when `result='verified'` (enforced by app + DB trigger checking a matching row).*

### 3.6 AI usage

**llm_calls**: `id PK`, `org_id`, `audit_job_id FK null`, `purpose text` ('triage','explain','patch','report_summary'), `provider text`, `model text`, `policy_at_call text`, `prompt_template_version text`, `prompt_hash char(64)`, `input_tokens int`, `output_tokens int`, `cached_tokens int`, `cost_usd numeric(10,6)`, `latency_ms int`, `redactions_count int`, `schema_valid bool`, `injection_flags text[]`, `created_at`. IX(org_id, created_at), IX(audit_job_id). *Prompts/responses themselves are NOT stored by default (only hash + metrics) to limit retained source; optional encrypted debug retention per tenant, short TTL.*

### 3.7 Reports, integrations, notifications, usage, logs

**reports**: `id PK`, `org_id`, `audit_job_id FK`, `format text` ('html','json','csv','pdf'), `object_uri`, `sha256`, `size_bytes`, `generated_at`, `expires_at`. IX(audit_job_id).

**integrations**: `id PK`, `org_id`, `kind text` ('github_app','slack','webhook','sentry','otel_export'), `config jsonb` (non-secret), `secret_ref text null` (secret-manager ref), `status text`, `created_by FK`, `created_at`. IX(org_id,kind).

**notifications**: `id PK`, `org_id`, `user_id FK null`, `kind text`, `payload jsonb`, `read_at null`, `sent_at null`, `created_at`. IX(user_id, read_at).

**usage_records**: `id PK`, `org_id`, `period date`, `metric text` ('audits','loc_scanned','llm_tokens','llm_cost_usd','live_scan_minutes'), `quantity numeric`, `audit_job_id FK null`. UQ(org_id, period, metric, audit_job_id) (NULLs handled via partial indexes). IX(org_id, period).

**audit_logs** (append-only; INSERT-only grants; no UPDATE/DELETE for app role): `id PK`, `org_id`, `actor_user_id FK null`, `actor_type text` ('user','system','support'), `action text`, `resource_type`, `resource_id`, `ip inet null`, `user_agent text null`, `metadata jsonb`, `created_at`. IX(org_id, created_at desc), IX(resource_type, resource_id). Partitioned monthly; exported to WORM storage.

**deletion_records**: `id PK`, `org_id`, `scope text` ('project_version','project','org'), `resource_id`, `requested_by FK`, `completed_at`, `verified_absent_in text[]` ('db','object_store','cache'). *Retained after data deletion as proof; contains no customer content.*

## 4. Tenant isolation requirements (summary)

| Layer | Requirement |
|---|---|
| Postgres | RLS on all tenant tables; app role lacks BYPASSRLS; `SET LOCAL app.org_id` per transaction; composite FKs `(org_id,id)`; tests assert queries without org context return zero rows |
| Object storage | Key prefix `tenants/{org_id}/…`; IAM/bucket policy; signed URLs scoped to key and TTL |
| Queue | Payload has IDs only; worker job token scoped to one `org_id` and one `audit_job_id` |
| Workers | Result writes go through API with job token; RLS context set by API, never by worker |
| Cache | Keys prefixed `org:{id}:`; LLM cache keyed by (org, content hash) — never cross-tenant |

## 5. Retention and lifecycle

`project_versions.retained_until` drives deletion of archives/snapshots (default: delete snapshot after audit completes + `org.retention_days`); findings keep only masked evidence after snapshot deletion; user-initiated deletion cascades per `deletion_records`; reports expire per plan; partitions of `audit_logs` aged out per policy; backups expire on documented schedule.

## 6. Migration and quality rules

Forward-only migrations with a migration role; each migration tested against RLS policies; seed data only in dev/test (fixtures), never in production images; CI test: every table with `org_id` has RLS enabled and a policy (automated catalog check).

## 7. Open items

1. Custom roles (would add `roles`/`permissions` tables) — defer unless required.
2. Per-tenant DB or schema isolation for enterprise (alternative to shared RLS).
3. Whether to store LLM prompts/responses (debug) and for how long.
4. Partitioning strategy for `finding_observations` at scale (by audit month).
