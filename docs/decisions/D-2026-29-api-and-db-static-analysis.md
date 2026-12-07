# D-2026-29: API inventory (03) and database schema (04) static analysis

Status: Proposed - owner to confirm

```
Decision ID: D-2026-29
Date: 2026-12-01
Decision:
  1. Module 03 discovers HTTP routes with our own Semgrep rules (rules/semgrep/api-routes: Express,
     Fastify, NestJS, Next.js app router, Flask, FastAPI) and an adapter that builds the endpoint
     inventory (method, path, framework, file, line, auth, params). The code is never run.
  2. Auth detection is a HEURISTIC and says so everywhere: middleware_detected, none_detected (Express,
     Fastify, Flask, FastAPI only) or unknown. The only finding is api-route-no-auth-detected
     (low for PUT/PATCH/DELETE, info for POST/ALL, confidence "potential", CWE-306). Nothing is raised
     for GET, dynamic paths, or login/register/token/callback/webhook/health-style paths.
  3. Rule ids starting api-route- are skipped by the module 01 semgrep adapter so AppSec does not get
     them as noise (REQUIRED edit).
  4. Module 04 parses SQL files, Prisma, Django models and Alembic migrations statically into
     entities, columns and relations. Parsers are regex based and conservative: an unclear
     construct (for example op.execute) lowers certainty, it never invents structure.
  5. An empty result is not_assessed (reason unsupported_framework or no supported files), never
     "passed" and never "no API" or "secure". Dynamic paths show as "path computed at run time".
  6. Migration 0018 stores endpoints, entities and relations per audit under RLS. Ingest caps: 5000
     endpoints, 2000 entities, 10000 relations (enforced by the zod schema, not SQL); body limit 20 MB.
  7. The ER view is a flowchart built from escaped text, not Mermaid erDiagram.
Options considered:
  - A. Own Semgrep route rules + own parsers (chosen): no licence or network exposure, offline.
  - B. OpenAPI generation by running the app: executes untrusted code, rejected.
  - C. Registry Semgrep rules: broader but licence and network unchecked (see D-2026-26).
  - D. Database introspection of a live DB: needs credentials, out of scope.
Open decisions from the reviewers (phase2/INTEGRATION-PLAN.md section 5; numbers are the plan's):
  3. Worker truncation is lost for inventory and schema (no truncated column in 0018): add a nullable
     column or accept the read-cap approximation (truncated = cap reached).
  11. The OWASP API Top 10 2023 CWE mapping is our own and needs specialist review.
Evidence (links to docs/spikes/reports):
  - rules/semgrep/api-routes/README.md, rules/semgrep/tests/api-routes,
    workers/scanners/src/api-routes-adapter.ts, workers/audit-worker/src/runners/{api-discovery,db-static}.ts
    and runners/db/*
  - UNVERIFIED: semgrep --test on the six rule files (decorator patterns, metavariable-regex lookahead,
    import ... from $PKG, "# ruleid: a, b"), samples/*.json are hand-written, parser behaviour on
    hostile input (performance not tested), Django implicit id naming, Alembic and Prisma versions.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - scripts/test-semgrep-rules.* run the api-routes suite; CI job semgrep-rules covers it.
  - Replace samples/api-routes-raw-output.json with a captured run and re-check the adapter test.
  - Accuracy numbers for modules 03 and 04 must be measured before they are advertised.
Review date: 2027-01-15
```
