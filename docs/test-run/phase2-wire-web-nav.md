# Phase 2 wiring: web navigation and project pages

Nothing installed or run (only scripts/check-no-inline-styles.mjs: OK, and a script check that every literal internal href/push/redirect in apps/web/src resolves to an existing page.tsx; 42 pages, 0 dead links; template links like `/audits/${id}` resolve to audits/[id]).

## Edited
- components/ModuleTheme.ts: `MODULE_SUBLINKS` (menu links per module), `/quality` alias to the architecture theme in `matchModule`. No new ModuleKey.
- components/ModuleTheme.test.ts: added a case for the Phase 2 routes.
- components/Sidebar.tsx: renders MODULE_SUBLINKS under Projects (Import from GitHub), Security Center (API, Database, Standards), Architecture Explorer (Code quality), Findings (Suppressions).
- components/security/SecurityTabs.tsx: API and Database now links, new Standards tab, `current` type extended.
- app/security/page.tsx: link card to API/Database/Standards (no status shown: the existing helpers return per-project payloads, no hub summary exists), intro text updated.
- app/security/standards/page.tsx: added SecurityTabs current="standards".
- app/projects/new/page.tsx: "Import from GitHub" link to /projects/new/github.
- app/projects/[id]/page.tsx: SnapshotDiffSummary under the snapshot card, SyncPanel (renders nothing for ZIP projects).
- app/audits/[id]/page.tsx: SarifDownloadButton and BaselineDialog, shown only when the audit is terminal.
- app/findings/page.tsx: link to /findings/suppressions.
- apps/web/package.json: `mermaid` 11.12.3 (exact; published 2026-02-17; chosen over the suggested 11.4.1 which is two years old). Option names maxTextSize/maxEdges/htmlLabels remain unverified. pnpm-lock.yaml not updated (install pending).
- next.config.mjs: unchanged. CSP is set in middleware.ts and stays strict (no unsafe-inline/eval); the sanitizer uses presentation attributes plus adoptedStyleSheets, which style-src does not block. Needs a real-browser console check.

## Conflicts and choices
- BaselineDialog: task said findings page, notes said audit page. The baseline is per audit and needs ALL findings of one audit; the findings list is cross-project, paginated, filtered and has no auditId filter, so it is on the audit page. The list comes from GET /v1/audits/:id/findings (rows carry no status), so it can include findings that are no longer open; the API only applies to open ones. Open item: a status-aware per-audit list.
- SyncPanel gets branch=null, pinnedCommitSha=null, autoSync=false because ProjectDto/SnapshotDto have no such fields (packages/shared/src/projects.ts, plan step 5 not done by me). Open item for the shared owner. The auto-sync switch will show off regardless of server state until then.
- SnapshotDiffSummary has no baseSnapshotId (API picks the previous upload).
- "Hide ZIP upload card for GitHub projects" (a6 note, optional) not done.
- BaselineDialog does not send expectedCount (plan open item 4).
- Sidebar sublinks are always visible (not only when the module is active).
