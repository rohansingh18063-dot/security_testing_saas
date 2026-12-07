# T2 pages (modules 02, 11, 19, 20, 12): hub edits still to do

Pages built: /security/auth, /security/errors, /security/reliability, /security/ai-security, /security/tests.
Shared code: apps/web/src/components/security-t2/ (T2ModulePage, TestInventory, configs, view + test), apps/web/src/lib/security-t2/api.ts.
Endpoints used: GET /v1/security/t2/:moduleId?projectId= (scope, derived checks, AI hints, module 12 inventory) and GET /v1/findings?moduleId=&projectId=&limit=100.

## Tab strip (apps/web/src/components/security/SecurityTabs.tsx)
- DOMAINS: change `{ label: "Login and permissions", moduleId: "02", href: null }` to `href: "/security/auth"`; change `{ label: "AI/LLM", moduleId: "20", href: null }` to `href: "/security/ai-security"`.
- Add entries: `{ label: "Errors and logging", moduleId: "11", href: "/security/errors" }`, `{ label: "Reliability", moduleId: "19", href: "/security/reliability" }`, `{ label: "Tests", moduleId: "12", href: "/security/tests" }`.
- Widen the `current` prop type with "auth" | "errors" | "reliability" | "ai-security" | "tests" (active match is `/security/${current}`), then pass `current="auth"` etc. in T2ModulePage (it currently renders `<SecurityTabs />` without current, so no tab is highlighted).

## Hub cards (apps/web/src/app/security/page.tsx)
Add five cards linking to the pages above, same summary pattern as ModuleHubCard, titled: Login and permissions (02), Errors and logging (11), Reliability (19), AI and LLM security (20), Tests (12). Each should show "Not assessed" when no audit has run, never a pass.

## Module theme / sidebar (apps/web/src/components/ModuleTheme.ts)
No new key required: pages use module "security" (security-rose). Optional: add to the `security:` sub-nav list `{ href: "/security/auth", label: "Login and permissions" }`, `/security/errors`, `/security/reliability`, `/security/ai-security`, `/security/tests`.

## Findings filter (apps/web/src/components/findings/filters.ts)
FINDING_MODULE_IDS is ["01","05","06","13"]; add "02","11","19","20","12" (and likely 03,04,09,10) so the Findings page can filter these modules. The API accepts any moduleId.

## API gaps
- No dedicated findings route per T2 module (security/authz etc. specs exist in t2-module-specs.ts but no routes are wired); pages use the generic /v1/findings list, capped at 100 rows per request.
- Finding list rows carry no evidence snippet; evidence is on the finding detail page, linked per row.
- AI hints (T2AiHintDto) have no finding id, so they are shown by file and line, not linked to a finding detail page.
- Module 12 sandbox execution results: no endpoint exists, so execution and measured coverage are always shown as "Not run".
- Findings list does not return the hypothesis flag per finding; only a count (hypothesisCount) is available.
