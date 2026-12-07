# b4-db-architecture (migration 0017)

File: `apps/api/db/migrations/0017_architecture_quality.sql` (copy from `phase2/` at the same path).

## Order and dependencies
- Must run after 0007 (uses `audit_child_check_parent()`, `audits`, roles `audit_app`/`audit_migrator`) and after 0015 (the test run's number). Requires PostgreSQL 15+ (`NULLS NOT DISTINCT`, already required by 0009).
- Independent of 0016 (A), 0018 (C), 0019 (D).

## Tables (all append-only: audit_app has SELECT, INSERT only; ENABLE+FORCE RLS; USING+WITH CHECK on `app.current_org_id`; `migrator_all` policy; parent-visibility trigger)
- `architecture_nodes(id, org_id, audit_id, diagram, node_key, label, kind, file_count, created_at)`, `UNIQUE (audit_id, diagram, node_key)`.
- `architecture_edges(id, org_id, audit_id, diagram, from_key, to_key, kind, evidence, file_path, line, note, created_at)`. Unique index `architecture_edges_dedupe` over (audit_id, diagram, from_key, to_key, kind, evidence, file_path, line) NULLS NOT DISTINCT.
- `code_metrics(audit_id pk, org_id, metrics jsonb, truncated, created_at)`; metrics must be a JSON object, at most 2 MiB as text.

## Rules enforced by the database (the API must still validate first)
- `diagram` in folders|modules|system; node `kind` in folder|module|package|external; edge `kind` in import|route|db|external|inferred; `evidence` in confirmed|inferred.
- A `confirmed` edge must have `file_path` and `line` (CHECK). An edge with kind `inferred` must have evidence `inferred` (CHECK), so a heuristic can never be stored as confirmed.
- Lengths: node_key/from_key/to_key 1..500, label 1..300, file_path <= 1000, note <= 500, line >= 1.
- The 2000 nodes / 10000 edges per diagram caps are NOT in SQL; the ingest zod schema (b5) must enforce them.

## Notes for the API ingest (b5)
- Insert with `INSERT ... ON CONFLICT DO NOTHING` (no conflict target), like the other module ingests, for idempotent retries.
- Edges have no FK to nodes (by design, see comment in the SQL): drop edges whose from/to key is not in the node list before insert.
- Read with `DbService.withTenant`; parameters bound; labels/notes/paths are repo-derived hostile text: render as text, escape in Mermaid.
- Audit deletion cascades to all three tables (ON DELETE CASCADE); no retention change is needed in 0015.

## Live files read
`apps/api/db/migrations/0007_audits.sql`, `0009_dependencies.sql` (style, RLS shape, parent trigger), `0015_retention_sweep.sql` (checked for explicit child-table lists: none).
