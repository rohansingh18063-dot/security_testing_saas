# b6-web-architecture (workstream B web: Architecture Explorer and Code quality)

## Staged files (copy from phase2/ to the same path in the repo)
- apps/web/src/app/architecture/page.tsx (REPLACES the live Phase 1 stub)
- apps/web/src/app/quality/page.tsx (new route /quality)
- apps/web/src/lib/architecture-api.ts
- apps/web/src/components/architecture/: MermaidDiagram.tsx, svg-sanitize.ts (+ .test.ts), architecture-view.ts (+ .test.ts), quality-view.ts (+ .test.ts), AuditSource.tsx, ArchitectureExplorer.tsx, CheckStatePanel.tsx, EdgeTable.tsx, EdgeDetail.tsx, QualityReport.tsx, download.ts

## npm dependency (apps/web/package.json, dependencies)
- `mermaid`: renders the Mermaid text from buildMermaid / buildErMermaid. Pin an exact version at least two weeks old (11.4.1 suggested). UNVERIFIED: that exact version and its option names `maxTextSize`, `maxEdges`, `htmlLabels`, `flowchart.htmlLabels` (config keys are from memory; if one is unknown the library ignores it, and a failed render shows the fixed "could not be drawn" message). It is imported dynamically in the browser only.
- No other new dependency. Pure helpers import only `@audit/shared`.

## Shared barrel prerequisite
These files import from `@audit/shared`: buildMermaid and the types ArchitectureGraphDto / ArchitectureEdgeDto / ArchitectureNodeDto / ArchitectureDiagramKind / CodeQualityDto (from b1, `architecture-api.ts` must be exported from the barrel first), plus existing CoverageResponse, AuditSummaryDto, isTerminalAudit.
architecture-view.test.ts imports `buildMermaid` at runtime (checks node numbering used for click-to-explain against the real output), so it passes only after the barrel export exists.

## API endpoints relied on
- GET /v1/audits/:id/architecture?diagram=folders|modules|system -> ArchitectureGraphDto (b5). The page treats HTTP 404 as "no data stored", anything else as an error with request id.
- GET /v1/audits/:id/quality -> CodeQualityDto (b5). Same 404 handling.
- Existing: GET /v1/audits (list per project), GET /v1/audits/:id/coverage (five-state check outcomes), GET /v1/projects.
- Check ids the pages read from the coverage response: module '10' check `arch_graph`; module '09' checks `quality_metrics` and `quality_circular_deps`. The runners (b3) must write an outcome row for each (passed only when the scan completed; not_applicable when the stack is unsupported). The diagram and lists are fetched ONLY when the check outcome is 'passed'; any other outcome shows the honest state and no data.

## Menu / module theme (Sidebar.tsx, ModuleTheme.ts are live files; not edited here)
- Sidebar: the existing Architecture Explorer entry already points to /architecture. Add a link "Code quality" -> /quality (indigo, same module colour).
- `matchModule("/quality")` returns undefined today (no module owns it). Simplest fix: in ModuleTheme.ts add a small alias list, e.g. in matchModule treat `/quality` like `/architecture` (return the architecture theme). If a new ModuleKey is added instead, ModuleTheme.test.ts expectations must be updated. The quality page already renders with `PageHeader module="architecture" title="Code quality"`.
- IMPLEMENTED_MODULES ('09','10') and MODULE_CHECKS entries are covered by b1 notes; the new-audit wizard must offer modules 09 and 10 once their runners are registered.

## Reuse by workstream C
- `import { MermaidDiagram } from "@/components/architecture/MermaidDiagram"`; props: `text` (from buildErMermaid), `label` (accessible description, never repo text), optional `zoom`, `onRendered`, `onEdgeClick` (ignore it for ER diagrams).
- The ER text must come from buildErMermaid, which must allow-list labels the same way as buildMermaid. The sanitizer scopes stylesheet rules to the diagram id and does not depend on diagram type.

## Safety and CSP notes for the integrator
- Dependency security: SVG from Mermaid is never inserted directly. `sanitizeSvg` rebuilds it from an allow-list (no script, style element, style attribute, foreignObject, href/use/image/a, event attributes, non-local url()). Mermaid also runs with securityLevel 'strict' and htmlLabels false.
- CSP (apps/web/src/middleware.ts: `style-src 'self' 'nonce-...'`, no unsafe-inline) blocks Mermaid's style attributes and un-nonced style element. Handling: style attributes become presentation attributes; the filtered stylesheet is applied with a constructable stylesheet (`document.adoptedStyleSheets`). UNVERIFIED in a real browser under this CSP. To verify after integration: open /architecture with a real graph, check the browser console for CSP violations and that nodes are pastel-filled. If the stylesheet is refused the diagram is still readable (fallback fill/stroke attributes) and inferred links are still dashed (stroke-dasharray attribute added from the Mermaid class `edge-pattern-dotted`; that class name is from memory, UNVERIFIED).
- Click-an-edge relies on Mermaid's edge element id format `L_n1_n2_0` (UNVERIFIED). If it differs the click does nothing; "Show as list" gives the same details and is always available.
- `scripts/check-no-inline-styles.mjs` passes: no `style={...}` anywhere; zoom uses width/height attributes.
- Text-only rendering: file paths, labels and notes are rendered as React text nodes; no dangerouslySetInnerHTML anywhere (the sanitized SVG goes in through `innerHTML` of one host div in MermaidDiagram.tsx only).
- No mock data: every list and diagram comes from the API; states: loading, error with request id, no project, no finished audit, module not in the audit, check not assessed / not applicable / error, 404 no data, empty graph, truncated graph, grouped graph, omitted nodes.

## Env vars, worker-token scopes, runners, queues, CI, main.ts, routes
None for this part (web only). Next.js route files: app/architecture/page.tsx, app/quality/page.tsx.

## Live files read and relied on
apps/web/src/app/architecture/page.tsx (stub), components/{PageHeader,EmptyState,WhatIsThisPage,OutcomeBadge,ModuleTheme}, components/projects/{ErrorNotice,format}, components/security/modules/{ModuleResultsPage,ModuleChecks,module-view} (patterns), lib/{api-client,audits-api,projects-api,security-modules-api}, middleware.ts (CSP), scripts/check-no-inline-styles.mjs, vitest.config.ts (node environment, no `@` alias: tested files use relative imports only), packages/shared audit-api.ts / overview-api.ts (AuditSummaryDto, CoverageResponse), docs/09 section 4.6, apps/web/package.json.
Not verified (could not run anything): tests, type-check, lint (react-hooks and jsx-a11y rules may flag the click handler on the diagram host div, which carries role="img" and tabIndex; add an eslint-disable comment if the config complains).
