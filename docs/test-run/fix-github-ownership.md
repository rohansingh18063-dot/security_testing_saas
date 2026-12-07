# Fix: GitHub installation-ownership proof (D-2026-27, OWNER-DECISIONS item 5)

Flow: install -> GitHub redirects with installation_id, state, code (OAuth on install) -> API verifies the signed state (bound to session user+org), consumes its nonce (single use), exchanges code at {GITHUB_OAUTH_BASE}/login/oauth/access_token, GET /user, GET /user/installations (paged, 10 pages) must list installation_id, then GET /app/installations/{id}, cross-org conflict check, and one transaction writes the link plus an evidence row. The user token is never stored or logged; GithubApiError carries only status + fixed label.

Files: apps/api/src/github/{github.service,github.controller,github-app.client,github.config,github-configured.guard,state.service}.ts, new apps/api/db/migrations/0035_github_installation_proof.sql, packages/shared/src/github-api.ts (GITHUB_CALLBACK_REASONS), specs github.service.spec.ts (extended) and github-ownership-proof.spec.ts (new). Web and scripts/fake-github.mjs untouched (unit fakes inject fetch / client).

Evidence: github_installation_proofs(org_id, installation_id, installation_row_id, linked_by_user_id, github_user_id, github_login, state_nonce unique, verified_at); no FK to the installation so it survives unlink; audit_app has SELECT, INSERT only. Replay table github_install_state_nonces. Global unique index of 0020 unchanged. Migration NOT run.

Specs covered: wrong user, missing code, installation not visible, state replay (two tests), already linked to another org, rejected code (4xx) vs GitHub 5xx, evidence written, token not passed to db, 503 when client id/secret unset, client request shapes.

Counts: `npx jest --runInBand src/github/` 7 suites, 116 tests passed. `npx jest --runInBand src/github` (also matches github-write) 14 suites, 218 tests passed. tsc --noEmit: no errors in apps/api/src/github; 3 pre-existing errors elsewhere (RequirePermission export missing from ../auth in audits/projects controllers, not my dirs).

Open items: GitHub App must have "Request user authorization (OAuth) during installation" enabled and the Setup URL unchanged; env.schema.ts/.env.example need the two new vars (not owned); web integrations page lacks texts for proof_required/proof_failed (falls back to generic); legacy links created before 0035 have no proof row; nonce rows are never pruned; e2e scripts that hit the callback need a code; behaviour unverified against live GitHub.
