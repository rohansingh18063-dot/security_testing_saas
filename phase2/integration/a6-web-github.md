# a6-web-github integration notes

Staged under `phase2/apps/web/...`. Nothing outside phase2 was touched.

## Files to copy into the live repo
- `apps/web/src/app/integrations/page.tsx` REPLACES the Phase 1 stub (now a client component).
- `apps/web/src/app/projects/new/github/page.tsx` (new route `/projects/new/github`).
- `apps/web/src/components/github/{helpers.ts, helpers.test.ts, PermissionBadge.tsx, RepoPicker.tsx, BranchPicker.tsx, SyncPanel.tsx}`.
- `apps/web/src/lib/github-api.ts`.

## Edits to existing live files (integrator)
1. `apps/web/src/app/projects/new/page.tsx`: add, above or below the form, a link
   `<Link href="/projects/new/github">Create from GitHub instead</Link>` (teal, min-h-[44px]) with one line: "Pull code straight from a repository you have connected."
2. Project detail page (`apps/web/src/app/projects/[id]/page.tsx`): render
   `<SyncPanel projectId={project.id} sourceType={project.sourceType} branch={...} pinnedCommitSha={...} autoSync={...} />`
   (import from `@/components/github/SyncPanel`). It renders nothing for ZIP projects.
   `ProjectDto` (packages/shared/src/projects.ts) has NO commit/branch/auto-sync fields. Either extend `ProjectDto`/`SnapshotDto`
   with `commitSha: string | null`, `branch: string | null` (snapshot) and `autoSync: boolean` (project), or have the page read them from a new endpoint. Until then pass `null`/`false`.
3. Sidebar: no change (Integrations link exists). Project page: when `sourceType === 'github'`, consider hiding the ZIP upload card.

## Contract gaps the API owner (a3-api-github) must close
- **Auto-sync toggle endpoint is not in contract 3.** `lib/github-api.ts#setAutoSync` calls `PATCH /v1/projects/:id/auto-sync` with `{ enabled: boolean }` (session + CSRF, owner/member). Change that one function if a different route is chosen.
- List response shapes are unspecified; the client accepts either a bare array or `{ installations | repos | branches | commits: [...] }`.
- Commits are assumed newest first; element 0 is shown as "latest".
- `POST /v1/projects/from-github` is assumed to return a `ProjectDto`; the project name is derived server-side (the request has no name).
- `POST /v1/projects/:id/sync` response body is ignored. The picker page sends `{ branch, commitSha }` so the pinned commit is exactly the one shown; SyncPanel's button sends `{ branch }` only (server resolves newest).
- `GET /v1/github/install-url` returns `{ url }`; the web only navigates when it is `https://github.com/...` (no GitHub Enterprise Server support).
- `GET /v1/github/callback` is opened by GitHub in the browser with the session cookie; it should redirect to `<web origin>/integrations` on success. React Query refetches installations on window focus.
- `DELETE /v1/github/installations/:id` must return 204 or a JSON body (both handled). The unlink button is shown only when `/me` role is `owner`; the API must still enforce it.
- The DTO carries no "last used" or "suspended" data, so none is shown (no placeholders).

## Shared barrel / env / deps / CI
- Types are declared locally in `lib/github-api.ts` per contract 3; optionally swap for imports from `@audit/shared` once `github-api.ts` is exported from `packages/shared/src/index.ts`.
- No new env vars, npm dependencies, runner/queue/worker, scope, IMPLEMENTED_MODULES, main.ts or CI changes from this part.
- Web test (`helpers.test.ts`) is picked up by the existing web vitest config; written, not run.

## Live files read and relied on
`apps/web/src/lib/{api-client,auth-api,session,projects-api}.ts`, `components/{PageHeader,EmptyState,WhatIsThisPage,ModuleTheme}.ts(x)`,
`components/projects/{ErrorNotice,format}.ts(x)`, `app/projects/new/page.tsx`, `app/integrations/page.tsx`, `tailwind.config.ts`
(tokens `integrations-lime`, `projects-teal`, `security-rose`, `performance-amber`, shades 50/100/200/700/900 assumed from usage),
`packages/shared/src/{projects,auth}.ts`, `docs/09` section 4.11.
