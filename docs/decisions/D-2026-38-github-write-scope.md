# D-2026-38: GitHub write scope for fix pull requests (Phase 4c)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-38
Date: 2026-12-02
Decision:
  1. Delivery of an approved patch as a pull request is a separate, opt-in, OFF-by-default feature: FEATURE_REMEDIATION_WRITE_ENABLED=false, plus per-org opt-in with a recorded acknowledgement (WRITE_ACK_TEXT, version WRITE_ACK_VERSION), plus a live GitHub check that the installation has contents and pull_requests write.
  2. Never writes to the default or a protected branch: branches are `audit/fix-<12 hex>` (isProtectedBranchName refuses others). PR body carries a disclosure (AI origin, approver, evidence refs without snippet text). Only an approved patch with a recorded approval can be delivered; migration 0025.
  3. A separate GitHub App for write is recommended so read-only installs can never be asked for write. The module needs APPROVED_PATCH_SOURCE and REMEDIATION_STATE_SINK (implemented in apps/api/src/github-write/remediation-patch-source.ts). ZIP-upload snapshots have no base commit, so delivery is refused for them.
  4. A merged PR is `pr_merged_awaiting_rescan`: it does not resolve the finding.
Options considered: One App with raised permissions vs a separate write App (separate recommended, owner to decide). Draft PRs not used (availability unverified). Trigger rule: owner or the approving user.
Evidence (links to docs/spikes/reports): docs/phase37/notes/4c-github-write.md; docs/github-write-scope.md; plan C5, C6. GitHub API shapes (tree `sha: null` deletes, 422 on existing ref, token narrowing) are from memory and unverified against a test repo.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Do not enable before gate G4 evidence and a verification on a test repo. Docs/04 and the GitHub App integration (D-2026-27) must be updated if a second App is created. PR approver name is the email local part; document that it appears in the customer's repo history.
Open decisions:
  - Separate write App vs raised permissions (owner).
  - Crash-window recovery: accept `failed` plus manual cleanup, or add a reconcile job?
  - Who may trigger delivery given roles are only owner|member?
  - File mode preservation needs 4b to pass `mode`.
  - Terms: responsibility for AI patches and the approver name in repo history (lawyer).
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
