# Phase 3-7 wiring: web hub files

Nothing installed or run except scripts/check-no-inline-styles.mjs (OK after fix) and a script check that every literal internal href/push/replace/redirect in apps/web/src resolves to an existing page.tsx (62 pages, 0 dead links).

## Edited
- components/ModuleTheme.ts: `fixes` href -> /remediation; MODULE_SUBLINKS add performance (/live-targets), architecture (+/advisory), reports (/readiness), settings (/ai, /settings/ai, sso, security, roles, keys, billing, notifications, monitoring, support-access); MODULE_ALIASES add /advisory, /readiness, /live-targets, /ai. No /settings/compliance. No new theme keys.
- components/ModuleTheme.test.ts: case for the new routes.
- components/AppShell.tsx BARE_PATHS and middleware.ts PUBLIC_PATHS: add /methodology, /status. Everything else stays behind the session check (middleware is deny-by-default, so no protected-list additions were needed). CSP untouched.
- app/fixes/page.tsx: redirect("/remediation").
- app/performance/page.tsx: replaced the Phase 1 placeholder with the staged page (page.tsx.phase37 renamed over it; the live file was only the "Not available in Phase 1" placeholder).
- app/settings/security/page.tsx: already the staged superset; verified MfaSettingsPanel, sessions note and SettingsNav are kept, OrgMfaPolicy added. Old file at docs/phase37/notes/live-settings-security-page.tsx.bak.txt.
- app/findings/[id]/page.tsx: AiAnnotationPanel between Evidence and Severity; ?file/startLine/endLine highlight (text only, only when file equals the finding's path); "Open in the AI Fix Center" link to /remediation?findingId=.
- app/audits/[id]/page.tsx: AuditNarrativeCard when the audit is terminal. app/page.tsx: AuditNarrativeCard for the newest completed/completed_partial audit in recentAudits.
- components/reports/ReportsList.tsx and app/reports/[id]/page.tsx: PdfDownloadButton (keyed by audit id: r.auditId / manifest.audit.id).
- components/ai/UsageSummary.tsx: inline style={{width}} removed (CSP blocks it); now a native <progress> with accent class.
- apps/web/package.json: no change (no new deps in any web note; mermaid already added in Phase 2). next.config.mjs: no change. vitest config: no alias, as instructed.

## Choices and open items
- PdfDownloadButton is always shown (the web cannot know if the PDF route is enabled); on refusal it shows the API error. Open: hide when the API reports PDF off.
- Sidebar sublinks are always visible (Phase 2 convention); the settings group now has 10 links.
- Not built, no links: T2 pages /security/{authz,...}, Mode B run page, /login/mfa, /login/mfa-enrol, SSO login, /settings/compliance.
- The /status and /methodology pages make the root layout dynamic already (nonce); the (public) layout is not wrapped by AppShell now. Needs a browser check.
- Staged enterprise/live/advisory/remediation libs already use the real API paths (adapters were done in staging); not re-verified against the API here.
- tsc, vitest and next build not run (per instructions); the useSearchParams addition in findings/[id] may need a Suspense wrapper only if `next build` complains.
