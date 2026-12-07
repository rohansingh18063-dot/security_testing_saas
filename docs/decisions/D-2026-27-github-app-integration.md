# D-2026-27: GitHub App integration (repository source with history)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-27
Date: 2026-12-01
Decision:
  1. Repositories are connected through a GitHub App (not OAuth user tokens, not personal access
     tokens). The App requests read-only permissions: metadata:read and contents:read. No write scope.
  2. Browse calls mint a short-lived installation token per request. Cloning happens in a dedicated
     container (workers/github-clone) that receives a scoped token for ONE repository, fetches the
     PINNED commit only, builds the snapshot tarball from accepted files, and a history bundle
     (at most 20000 commits). The snapshot then goes through the same tree rules as ZIP ingest
     (packages/shared/src/ingest-rules.ts) and ClamAV. Symlinks and special files are skipped.
  3. Webhook (/v1/webhooks/github): HMAC check on the raw body first, then a delivery-id dedupe
     (github_webhook_seen), then handlers. Push auto-sync follows the project's default branch.
  4. The Secrets history check (secrets_in_git_history) can be assessed for GitHub snapshots with
     gitleaks over the history bundle. A history that cannot be built degrades to "history not
     available", never to passed. This takes option B of D-2026-15 for GitHub sources.
  5. Migration 0016 adds github_installations, github_repos, github_webhook_deliveries, snapshot
     columns (commit_sha, branch, history_object_key, history_commit_count) and makes
     snapshots.upload_id nullable. A second branch column (projects.default_branch) sits beside the
     main_branch column renamed in 0006.
  6. Deletion and retention must also remove the history bundle object (history_object_key) and
     the per-file manifest object. This is privacy-critical (a bundle holds more secrets than a tree).
Options considered:
  - A. GitHub App, read-only, clone in a sandbox container (chosen): per-repo scoped tokens, revocable.
  - B. OAuth app with user tokens: broader scopes, tokens tied to a person who may leave.
  - C. Personal access tokens pasted by users: secret storage burden, over-broad, hard to revoke.
  - D. ZIP upload only (Phase 1): no new risk, but no history and no auto-sync.
Open decisions from the reviewers (phase2/INTEGRATION-PLAN.md section 5; numbers are the plan's):
  1. Installation ownership is unproven. A rival org that knows an installation_id and links it first
     can browse and ingest the victim's repositories. Needs OAuth-on-install (GET /user/installations)
     and a GLOBAL unique index on installation_id (0016 is unique per org only). BLOCKER for
     production. github_webhook_find_org returns every linked org and the webhook loops over them.
  2. History "truncated" flag: derived from history_commit_count >= 20000 while
     GITHUB_HISTORY_MAX_COMMITS is configurable. Store history.truncated or pin the cap.
  6. Webhook: no rate limit (low risk, HMAC before DB). A recorded delivery whose processing crashed
     looks like a duplicate on manual redelivery. Decide whether to record after processing.
  7. Tree rejection: case-only collisions, Windows reserved names and ":" reject a whole repository.
     Relax only with a decision record.
  8. Egress policy for the clone container (github.com:443 only, block 169.254.169.254) is mandatory in
     production; Docker Desktop cannot enforce it. The clone token is visible in docker inspect
     (Config.Env): restrict daemon access.
  9. The history bundle is not virus-scanned (ClamAV cannot read packfiles); deletion paths must include it.
  13. Two projects branch columns: keep both or fold into one.
Evidence (links to docs/spikes/reports):
  - docs/phase2/README.md, phase2/INTEGRATION-PLAN.md sections 4-6, docs/test-run/phase2-*.md
  - apps/api/db/migrations/0016_github.sql, apps/api/src/github, workers/github-clone,
    workers/audit-worker/src/jobs/github-ingest.ts
  - UNVERIFIED against live GitHub: App JWT, installation tokens and permission maps, 422 on ungranted
    permissions, x-access-token basic auth, fetch of a commit by SHA, checkout-index on a bare repo,
    git bundle from a shallow repo, branch names with "/", webhook payloads, Setup URL callback.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - D-2026-15 gets a follow-up pointing here. REJECTION_INFO texts talk about "the ZIP"; the web needs
    repository wording for GitHub sources.
  - Add env GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET,
    GITHUB_STATE_SECRET, GITHUB_API_BASE (all-or-none, secrets differ from all other secrets).
  - The reverse proxy must allow /v1/webhooks/github and keep blocking /v1/internal/*.
  - Not production-ready until open decision 1 and the egress policy (8) are closed.
Review date: 2027-01-15
```
