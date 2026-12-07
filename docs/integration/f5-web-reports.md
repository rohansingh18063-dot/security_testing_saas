# f5-web-reports (workstream F, web)

Files: `apps/web/src/app/reports/page.tsx` (replaced), `apps/web/src/app/reports/[id]/page.tsx`,
`apps/web/src/components/reports/*`, `apps/web/src/lib/reports-api.ts` (+ tests).

## Integrators must do
- Shared re-exports: none required. `reports-api.ts` declares the contract-7 wire types locally
  (`ReportDto`, `ReportManifest`, ...). Optional later: swap them for `@audit/shared` imports once
  `reports.ts` is re-exported.
- Env vars: none new. Uses existing `NEXT_PUBLIC_API_URL` (includes `/v1`).
- npm deps: none.
- Sidebar: `/reports` already exists (module `reports`, sky theme). No change.
- API requirements (owner api-reports):
  - `GET /v1/reports` -> `{ reports: ReportDto[] }`; `POST /v1/reports` body `{ auditId, format }` -> `ReportDto`.
  - `GET /v1/reports/:id/preview` -> manifest JSON; `GET /v1/reports/:id/link` -> `{ url, expiresAt }`.
  - The `url` must be on the API origin and end with `/reports/<id>/download` (query token allowed). The
    web client refuses to navigate anywhere else (`safeDownloadUrl`). Relative URLs are resolved against `NEXT_PUBLIC_API_URL`.
  - Download is by navigation (GET with session cookie): CORS is not involved, but the cookie must be sent
    on top-level navigation to the API origin (SameSite must allow it, e.g. Lax; same-site in dev).
- Audit picker lists audits with status `completed` or `completed_partial` from `GET /v1/audits?projectId=`.
- Tests (written, not run): `components/reports/format.test.ts`, `lib/reports-api.test.ts`; both need vitest in the web package.
- Tailwind: uses `reports-sky-{50,200,700,900}` tokens (already used by the module theme).
