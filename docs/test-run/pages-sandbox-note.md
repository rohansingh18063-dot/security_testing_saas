# Mode B sandbox page: hub notes

Files added (only these): apps/web/src/app/sandbox/page.tsx, apps/web/src/app/sandbox/[runId]/page.tsx,
apps/web/src/components/sandbox/{GateStatus,RunList,RunDetail,OwnerActions}.tsx + sandbox.test.tsx, apps/web/src/lib/sandbox/{logic,api}.ts.

## Exact hub edits (not done by me)
1. apps/web/src/components/ModuleTheme.ts
   - Add to `ModuleKey`: `| "sandbox"`.
   - Add to `MODULES` (light pastel, reuse an existing palette or add a new one): 
     `{ key: "sandbox", href: "/sandbox", label: "Test sandbox (Mode B)", color: "settings-cyan", chip: "bg-settings-cyan-100 text-settings-cyan-700", panel: "bg-settings-cyan-50 border-settings-cyan-200 text-settings-cyan-900", accentText: "text-settings-cyan-700", iconPath: "M4 7l8-4 8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10" }`
   - Optionally add `{ href: "/sandbox", label: "Test sandbox (Mode B)" }` to `MODULE_SUBLINKS.fixes`, or leave it as its own sidebar item.
2. Sidebar: add a link to /sandbox (label "Test sandbox (Mode B)"); also link it from /remediation/settings ("Mode B status and runs").
3. After adding the key, change `module="settings"` to `module="sandbox"` in both sandbox pages' `PageHeader` (currently "settings" because no sandbox key exists).

## API gaps
- No `startedAt` on SandboxRunDto: only `requestedAt`/`finishedAt`. Run time is the sum of recorded phase durations (null when no phase ran).
- No `exitReason` field: derived from `status` + per-phase `outcome`/`exitCode`.
- No structured "which limit was hit" (pids/memory/disk/output/wall clock): only phase outcome `policy_violation`/`timed_out`/`output_truncated`. The page says the API does not say which.
- GET /sandbox/runs filters by `projectId` only. No filter by audit id or snapshot id, no pagination, no status filter.
- No start-run UI: POST /sandbox/runs needs a `snapshotId` and no snapshot-listing endpoint is used here, so starting a run is not offered. Runs also need the whole gate open.
- DTO has no queue position or live progress; the detail page does not poll.
- Gate DTO has no G4 report id or date, so the page cannot show which report an acknowledgement refers to.
- `notes` are reason codes with no catalogue; only two are mapped to sentences, others shown as the raw code.
- Role check is client-side only (`/me` role === owner); server enforces `sandbox.manage`.
