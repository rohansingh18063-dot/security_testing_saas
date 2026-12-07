# c5-web-appsec-infra (workstream C, web)

## Shared re-exports (packages/shared/src/index.ts)
The web imports these from `@audit/shared`; none are exported there yet:
- `security-modules-api.js` (types `ModuleCheckDto`, `SecurityModuleProjectDto`, `SecurityModuleResponse`)
- `standards.js` (`standardsForCwe` is used at runtime by `module-view.ts`)
- `findings-api.js` is assumed already exported (`FindingDto`, `scrubText` come from existing exports).

## Web links and hub
- `apps/web/src/app/security/page.tsx` (hub, integrator): add cards linking to `/security/appsec` (module 01) and `/security/infrastructure` (module 13).
- `apps/web/src/components/security/SecurityTabs.tsx` (not mine): set `href: "/security/appsec"` for Application code and `"/security/infrastructure"` for Infrastructure; extend the `current` prop type with `"appsec" | "infrastructure"`. Until then both pages pass `current="hub"`, so no tab is highlighted. Once the type is extended, change `current="hub"` in `ModuleResultsPage.tsx` to the page's own value.
- `Sidebar.tsx`: no change needed (Security Center already links to /security).

## Other
- No env vars, npm dependencies, migrations, CI jobs, runners or main.ts changes.
- `IMPLEMENTED_MODULES`: pages exist for modules 01 and 13; the integrator adds them when the API and runners (workers C/D) are registered.
- API assumed: `GET /v1/security/appsec?projectId=` and `GET /v1/security/infrastructure?projectId=` returning `SecurityModuleResponse`.

## Behaviour notes
- Grouping is computed in the browser from each finding (`cwe` -> OWASP via `standardsForCwe`; infra kind from file name, then rule id). The server's `groups` field is not used, so the two cannot disagree on a finding.
- `FindingDto` has no separate fix-advice field; the finding title (the rule message) is shown as the guidance. Add a field to the DTO later if rules carry a distinct fix text.
- Infra Kubernetes detection is a heuristic (`KSV*` rule ids or k8s-like directories); unverified against real Trivy output.
