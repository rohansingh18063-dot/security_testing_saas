# f6-web-settings: integration notes

Settings screens (cyan theme). Build only, written not run.

## Files
- apps/web/src/lib/settings-api.ts
- apps/web/src/components/settings/{SettingsNav.tsx (default export), SettingsFrame.tsx, PolicyForm.tsx, RetentionForm.tsx, DeleteSourceBlock.tsx, AuditLogPanel.tsx, MembersTable.tsx, deletion.ts, policy-format.ts} + tests deletion.test.ts, policy-format.test.ts
- apps/web/src/app/settings/{page,members/page,policy/page,retention/page,audit-log/page}.tsx

## Integrators must
- Shared: re-export `settings-api.ts` (workstream F shared-reports) from packages/shared/src/index.ts. `settings-api.ts` here imports only types (`OrgPolicyDto`, `MembersResponse`, `AuditLogListResponse`, `MeResponse`), so the web build needs them exported (`MeResponse` already is).
- Env / npm / CI / worker / Nest modules: none.
- Hub: Sidebar needs no change (Settings link exists). `/settings/security` is owned by workstream G; SettingsNav and the home card link to it.
- IMPLEMENTED_MODULES: no change.

## API assumptions (not fixed by the contract)
- `POST /v1/projects/:id/delete-source` body `{ confirmName }`. The response may include `status` (queued/running/completed/failed); if absent or unknown the UI shows "queued". No status-polling endpoint is used, so completed/failed only show if the API returns them; the request is also visible in the audit log.
- `PUT /v1/org/policy` is sent partial: policy page sends `llmPolicy` + `monthlyAiBudgetCents`; retention page sends `sourceRetentionDays` + `reportRetentionDays`. Client bounds: source 0..3650, report 1..3650 (API limits authoritative).
- Owner check uses `GET /v1/me` role (`owner`); the API must still enforce owner-only on PUT and delete-source.
- `GET /v1/audit-log` accepts `limit, offset, action, from, to` (ISO datetimes; the UI sends UTC day bounds). CSV from `/v1/audit-log/export.csv` with the same filters, downloaded through fetch with the session cookie.
- Switches for AI fixes, project tests and live-site scans are rendered disabled ("Available in a later phase"); `modeBEnabled`/`liveScansEnabled` from the policy are not editable here.
