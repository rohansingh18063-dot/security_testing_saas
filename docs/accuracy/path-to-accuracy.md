# Path to accuracy: every security case, measured honestly

Written 2026-12-07 from the repo as it stands (read-only analysis; no scanner was run for this file).

## 0. What "100%" means here

No scanner reaches 100%. Undecidable cases (for example "does this route need an authorization check") and unseen vulnerability types guarantee misses, and every rule set has false positives. So this plan does not aim at "100%" and the product never says "secure".

The honest targets are:

- Per case family (module, language, vulnerability class): measured precision and recall on a labelled corpus, with a 95% Wilson confidence interval, the corpus size N, the corpus version and the scanner/rule/DB versions.
- "Not measured" shown wherever there is no corpus, never a guess.
- A floor per family that CI enforces, and an interval that gets narrower as N grows.

Reading rule for this file: every figure cites a file, or says "not measured". Figures marked "computed here" are my arithmetic on cited counts (Wilson interval, rule of three), not a new measurement.

## 1. Current state, one row per module

Sources used: `packages/shared/src/modules.ts` (21 modules, 19 listed in `IMPLEMENTED_MODULES`), `workers/audit-worker/src/runners/**`, `rules/semgrep/**`, `fixtures/**/ground-truth.json`, `docs/accuracy/*`, `docs/test-run/semgrep-jwt-narrow.md`, `docs/HANDOFF.md`, `docs/known-unknowns.md`.

Corpus today, all of it: 3 vulnerable fixtures (express, flask, next) with 38 planted issues (12 + 13 + 13, of which 6 module-13 issues are `confirmed:false`), 3 safe twins with 24 look-alikes (8 + 7 + 9, not tagged by module in the files), 37 hand-listed routes for route discovery (`rules/semgrep/tests/api-routes/fixture-routes.json`), 36 prompt-injection files + 12 strings + 15 hostile outputs (`fixtures/injection-corpus/README.md`). That is a smoke test, not an accuracy corpus.

| Mod | Case family | Detection method today | Ground truth today (vuln / safe) | Last MEASURED precision / recall | Known blind spots | Main FP sources |
|---|---|---|---|---|---|---|
| 06 | Secrets | gitleaks 8.21.2 + 3 custom rules in `workers/scanners/gitleaks/gitleaks.toml` (GitHub token shape, credential-named literal, URL with password). History scan via gitleaks git image (`secrets-history.ts`). | 9 planted (3 per fixture, all "hardcoded generic literal") / 24 look-alikes shared | `docs/accuracy/secrets-baseline.md`: 9 of 9 found, 0 FP, 0 safe hits; precision 1.00, recall 1.00. Computed here: 95% CI lower bound about 0.70 for both; safe side: 0 hits on 24 look-alikes, upper bound about 12.5% (rule of three). | Provider token shapes are now UNMEASURED: the fixtures had Stripe/Slack-shaped tokens removed for GitHub push protection (`docs/test-run/fix-push-secrets.md`); baseline predates that change. ZIP uploads exclude `.git`, so history is "not assessed". Encoded/split secrets, binaries, notebooks, minified bundles: not tested. | Placeholders, `.env.example`, test fixtures, docs samples, hashes, UUIDs, lockfile integrity strings; generic credential-name rule. |
| 05 | Dependencies | Trivy over lockfiles (offline DB, `dependencies.ts`), SBOM + licence summary. No lockfile = not assessed (D-2026-18). | 9 vulnerable packages (npm-lock x3, pip requirements x3, plus express 3) / 3 safe fixtures with bumped pins | `docs/accuracy/dependencies-baseline.md` and `phase1-baseline-summary.md`: 9 of 9, 0 FP (scored per package; extra advisories on a matched package are not FP). DB UpdatedAt 2026-12-01T07:10Z. Computed here: lower bound about 0.70. | Only npm (package-lock) and pip (requirements.txt) exercised. Not tested: yarn, pnpm, poetry, pipenv, maven, gradle, go, cargo, composer, gems. Fixture lockfiles are hand-written (`fixtures/LOCKFILES.md`). No reachability: a vulnerable but unused package still reports. Results move with the DB date. | Advisories for code paths never used; dev-only dependencies; version-range disputes between data sources. |
| 01 | AppSec | Semgrep 1.95.0 with 21 own rules (12 JS/TS, 9 Python) in `rules/semgrep/js-ts`, `python`; 70 `ruleid` + 85 `ok` annotations in rule tests (counted here); Java/Go via breadth rules (see below). JS/TS and Python only (`appsec/language-scan.ts`). | 14 issues: express 4, flask 5, next 5 (SQLi, XSS, cmd inj, eval, SSTI, deserialization, debug, weak hash, open redirect, SSRF, broken access control) / 3 safe twins | `docs/accuracy/appsec-baseline.md` (regenerated after JWT narrowing, `semgrep-jwt-narrow.md`): express 4 TP/0 FP, flask 5 TP/1 FP, next 4 TP/0 FP/1 FN. Computed here: 13 TP, 1 FP, 1 FN of 14; precision 0.93, recall 0.93, 95% CI about 0.69 to 0.99 for both. `phase1-baseline-summary.md` is stale (still says FAIL 0.67). | Missing rules for most CWE classes (section 2.1). Authorization gaps are undecidable by pattern (VN-007 missed by design). Java, Go, PHP, Ruby, C#, Kotlin: no fixture. A JWT call using a const bound to a literal is now missed by 01 (by design, 06 should catch the literal). | Hard-coded secret rules duplicate module 06 (flask FP is exactly this; adapter does not route CWE-798 to 06 yet, `HANDOFF.md` next step 2). Taint sink-line offsets vs truth (tolerance is 3 lines). |
| 13 | Infrastructure | Trivy config mode (`infra.ts`, `infra-files.ts`): Docker, Terraform, Kubernetes, GitHub Actions detection. No Hadolint (GPL). | 6 issues (2 per vuln fixture, Dockerfile only), all `confirmed:false` / 0 | not measured (`known-unknowns.md` line 65; no accuracy script) | Terraform, Kubernetes, GitHub Actions, Compose: no fixture at all. Only Dockerfile classes (unpinned base, root user) have truth. | Trivy config misconfig rules that are style or policy preferences; rules that depend on missing context (base image digests in internal registries). |
| 03 | API security and discovery | Semgrep `api-routes` rules (42 rules, express/fastify/flask/nextjs etc.) to build an inventory, plus auth-heuristic. Rule tests: 58 `ruleid`, 26 `ok` (counted here). | 37 routes hand-listed across 6 fixtures (`fixture-routes.json`) | Partial: `HANDOFF.md` records "route discovery 0 missing, 0 extra on 6 fixtures", but `known-unknowns.md` lines 399 and 469 say it was never scored through the harness. No precision/recall file. Auth heuristic accuracy: not measured. | Frameworks beyond the 3 in fixtures; dynamically built routers; GraphQL; gRPC; OpenAPI-only definitions; auth detection shows `none_detected` on safe fixtures (`known-unknowns.md` 469). Earlier parse errors in some api-routes files (`known-unknowns.md` 66). | Test-only routes, mounted sub-routers with prefixes, commented-out routes. |
| 02 | Authn / Authz | Semgrep `auth` rules (15, `t2/modules.ts`), test paths dropped; Java/Go breadth rules (Spring CSRF off, permitAll, NoOp encoder, JWT key, weak hash). Rule tests 27 `ruleid` / 30 `ok`. | no module-02 truth in any fixture / none | not measured | Missing-authorization (undecidable by pattern), session fixation, IDOR, MFA flows, OAuth misconfig, role checks. | Weak-hash rule on non-password hashing (checksums, cache keys). |
| 04 | Database (static) | Custom parsers (`runners/db/parsers`: SQL, Prisma, Alembic, Django) then schema checks. Not Semgrep. | none / none | not measured | ORMs not parsed (Sequelize, TypeORM, SQLAlchemy models, Drizzle, Rails, EF); RLS/permission checks beyond the parsed DDL; runtime DB not touched. | Parser gaps reported as findings vs "not assessed" (code stops on all-parse-fail, `db-static.ts`). |
| 09 | Code quality | dependency-cruiser 16.8.0, madge 8.0.0, custom `metrics.mjs` (`workers/scanners/quality`). | none / none | not measured (and "accuracy" is partly opinion: thresholds are choices, not truth) | JS/TS only; Python/Java/Go quality not covered. | Generated code, vendored folders, barrel files flagged as cycles/orphans. |
| 10 | Architecture | dependency-cruiser graph (`architecture.ts`), Mermaid diagram. | none / none | not measured | Non-JS/TS; monorepo boundaries; runtime coupling (queues, HTTP). | Test-to-source imports; path aliases not resolved. |
| 11 | Error handling and logging | Semgrep `errors` rules (9) + Java/Go breadth. Tests 20 / 11. | none / none | not measured | Logging of sensitive data across call chains; framework error handlers. | Empty catch used deliberately; console use in scripts. |
| 19 | Reliability | Semgrep `reliability` rules (10) + breadth. Tests 16 / 12. | none / none | not measured | Timeouts/retries set in config files or client libraries; infra-level HA. | Rules for missing timeouts on clients that default sanely. |
| 20 | AI/LLM security | Semgrep `ai-security` rules (14). Tests 19 / 17. (The prompt-injection corpus tests our own AI layer, not this module.) | none / none | not measured | Only the call patterns the rules name; non-OpenAI/Anthropic SDKs, agent frameworks, RAG pipelines, prompt templates built dynamically. | Any string concatenation near an LLM client. |
| 12 | Testing and QA | Semgrep `test-audit` rules (9) + custom inventory and coverage-file import (`t2/test-audit`). Tests 16 / 16. Test paths kept. | none / none | not measured | Test quality (assertions that assert nothing at scale); languages without rules; coverage formats beyond what `coverage-import.ts` reads. | Skipped tests that are intentionally conditional. |
| 14 | Business logic | Deterministic text/regex signals and hypotheses (`advisory/logic-signals.ts`), AI hypotheses off by default. Advisory: "can only pass with evidence". | none / none | not measured | By nature: logic flaws specific to the product. | Keyword matches. |
| 17 | Backup / recovery | Regex file signals (`backup-signals.ts`). Advisory. | none / none | not measured | Anything not visible in repo files. | Config words in unrelated files. |
| 18 | Privacy / data protection | Field-name regexes in schema-like files, analytics package list (`privacy-signals.ts`; its own comment says package names are "believed correct, not checked against the registry"). Advisory. | none / none | not measured | Dynamically named fields, data flows across services, non-English names, processors not in the list. | Any `email` or `name` field. |
| 21 | Production readiness | Derived from other modules' outcomes + evidence (`checks-6a.ts`). | n/a | not measured (it inherits the others' uncertainty) | Everything not covered by the inputs. | Inherited. |
| 07 | Performance (live part) | Lighthouse via live runner (`live/live-tools.ts`); `FEATURE_LIVE_SCAN_ENABLED` off by default. Static part: no separate scanner. | none / none | not measured; the live tools were never run against a real target (`HANDOFF.md`) | Anything without a verified live target. | Lab noise in Lighthouse scores. |
| 08 | Load (live) | k6, off by default, live only. | none | not measured; never run for real | All of it until run. | Noisy single-machine load. |
| 15 | Frontend quality / accessibility | Bounded crawl + axe, live only, off by default. Has a runner, but is missing from `IMPLEMENTED_MODULES` (inconsistent; decide which is right). | none | not measured; never run for real | Automated axe catches only a subset of WCAG issues (a known tool limit, not measured here). | Axe "needs review" items. |
| 16 | SEO / web quality | No runner (registry only; falls back to "not assessed"). | none | not applicable | All. | n/a |
| - | Java and Go breadth rules (feed 02/11/19) | Semgrep `rules/semgrep/breadth/{java,go}`: 10 Java + 7 Go rules; tests 42 `ruleid` / 35 `ok` across both (counted here). | no fixture apps / none | not measured | Everything outside the 17 rules. | n/a |
| - | AI-layer safety (not a detector) | Injection screen, output parser, redaction; `fixtures/injection-corpus` (63 items) asserted in `workers/audit-worker/src/ai/injection-corpus.test.ts`. | 36 files + 12 strings + 15 hostile outputs | These are pass/fail tests, not precision/recall. Real LLM never run (`HANDOFF.md`). | New attack styles; multi-turn; real provider behaviour. | n/a |

Tally: 21 modules in the registry; 19 in `IMPLEMENTED_MODULES`; 20 with some runner (15 has one; 16 has none). Measured baseline with real numbers: 3 (06, 05, 01). Partial: 1 (03, route discovery only, not harness-scored). Not measured: 17 modules (02, 04, 07, 08, 09, 10, 11, 12, 13, 14, 15, 17, 18, 19, 20, 21, plus 16 which has nothing to measure).

Two things that make today's measured numbers weaker than they look:

1. Per-fixture "overall" rows in the baselines mix modules (for example recall 0.27 for secrets because other modules' issues are counted as misses). Read the per-module rows only; the harness should stop printing the mixed row.
2. Fixtures were written by the same people who wrote the rules and tuned `gitleaks.toml` and the JWT rule against them (`phase1-baseline-summary.md` "What changed to get here"). Those numbers are training-set numbers. They show the pipeline works, not how it performs on other people's code.

## 2. Next steps per module, ranked by accuracy gained per effort

Effort: S = under 1 day for an agent, M = 1 to 3 days, L = a week or more.

### 2.0 Cross-cutting steps (do these first, they apply to every module)

| # | Step | Effort | Why |
|---|---|---|---|
| 1 | Add Wilson CI and N to `tools/accuracy-harness` output; drop the mixed "overall" row; one row per module x language x CWE | S | Makes every later number honest. |
| 2 | Route CWE-798 semgrep findings to module 06 and merge with gitleaks (`HANDOFF.md` step 2) | S | Removes the known duplicate/FP. |
| 3 | Re-run all three baselines after the fixture token reshaping; regenerate and replace the stale `phase1-baseline-summary.md` | S | Current files predate the change. |
| 4 | Make ground truth a generated artefact where possible (OSV lookup for module 05, tokens built at test time for 06) | M | Removes hand-labelling bias and push-protection conflicts. |
| 5 | Split corpora: `dev` (rules may be tuned against it) and `holdout` (never tuned against, only scored) | S | Stops overfitting. Report only holdout numbers in the UI. |
| 6 | Mutation tests: automatically rewrite each vulnerable fixture (rename variables, move code across files/functions, wrap in helpers, change quoting, add comments, change formatting, split string) and require the same findings; for safe twins, rewrite look-alikes similarly and require no findings | M | Measures robustness of rules, finds cheap overfitting. |
| 7 | Differential testing between engines (see per-module lists), manual review of every disagreement, disagreements become new labelled cases | M | Cheapest source of new hard cases. |

### 2.1 Module 01 AppSec (largest gap, rules cover few classes)

Vulnerability classes with NO rule today (checked against the 21 rule ids in `rules/semgrep/js-ts` and `python`):

| Class | CWE | Languages to add | Notes |
|---|---|---|---|
| Path traversal / file read | 22 | JS, Python | `fs.readFile(req...)`, `send_file`, `open()`; taint rule. |
| NoSQL injection | 943 | JS | Mongo operators from request body. |
| CSRF missing | 352 | JS (Express), Python (Flask/Django `csrf_exempt`) | Config-based. |
| XXE | 611 | Python, JS | `lxml`, `xml2js` options. |
| Unrestricted file upload | 434 | JS, Python | multer/`save()` without checks. |
| Weak randomness for tokens | 330 | JS (`Math.random`), Python (`random`) | |
| Weak cipher / ECB / static IV | 327 | JS, Python | |
| TLS verification disabled | 295 | JS (`rejectUnauthorized:false`), Python (`verify=False`) | |
| JWT `alg:none` / unverified decode | 347 | JS, Python | Complements the narrowed hardcoded-secret rule. |
| CORS wildcard with credentials | 942 | JS, Python | |
| Prototype pollution | 1321 | JS | Merge/assign from request data. |
| ReDoS | 1333 | JS, Python | Needs a second tool; Semgrep is poor at this. |
| Mass assignment | 915 | JS, Python | |
| Header / log injection | 113, 117 | JS, Python | |
| Missing rate limit on auth routes | 770 | JS, Python | Presence check only. |
| Template injection (JS engines), LDAP, XPath | 1336, 90, 643 | JS, Python | Rare; lower priority. |
| Insecure cookie flags, Python side | 614, 1004 | Python | JS rule exists. |
| Django specifics (`mark_safe`, raw SQL, `DEBUG`, `ALLOWED_HOSTS`) | 79, 89, 489 | Python | Flask-only fixtures today. |

Ranked next steps:

1. (M) Add one vulnerable and one safe fixture per class above, in at least two frameworks (Express + Next; Flask + Django). Ground truth first, then rules (so rules are not tuned to match what was already written).
2. (M) Write the rules for the classes above; each needs positive and negative rule tests (`docs/rules-authoring.md`).
3. (S) Port public benchmark cases (section 2.12): OWASP Juice Shop and NodeGoat for JS/TS, pygoat/VAmPI for Python, scored by CWE.
4. (M) Second engine on the same fixtures: ESLint with `eslint-plugin-security` / `eslint-plugin-no-unsanitized` for JS/TS (`docs/03` already names ESLint security plugins), Bandit for Python. Report disagreement per CWE; it exposes both missed cases and noisy rules. Check licences (Bandit Apache-2.0, eslint-plugin-security Apache-2.0; verify before shipping).
5. (L) Java, Go, PHP: stay "not assessed" for the 01 claim until a fixture and measured rules exist. The breadth rules do not count as module 01 coverage.
6. Classification: findings from taint rules with incomplete paths should be "potential", not confirmed (matches `docs/03` Limits).

### 2.2 Module 06 Secrets

1. (S) Build a token-synthesis corpus at test time: generators for AWS, GitHub (ghp, github_pat), GitLab, Stripe, Slack, Google API, Twilio, SendGrid, npm, PyPI, Azure, private keys (PEM), JWT, DB URLs. Never committed (avoids push protection); written to a temp fixture directory by the accuracy script (the e2e scripts already build such tokens at runtime). Gives provider-pattern recall, currently unmeasured.
2. (S) Add safe look-alikes: UUIDs, git SHAs, sha256 hex, base64 images, lockfile integrity hashes, `.env.example`, documentation snippets, test constants named like secrets, minified bundles.
3. (S) Obfuscation set: base64-wrapped, split across lines/concatenation, in YAML/JSON/TOML/INI, in shell history, in Jupyter notebooks, in Dockerfile `ENV`/`ARG`, in CI files, CRLF endings, very long lines.
4. (M) History: a fixture repo with committed-then-deleted secrets, rewritten history, secrets only in a non-default branch; scored by the gitleaks git image. Needs a GitHub/clone source (ZIPs cannot).
5. (M) Second engine: TruffleHog (AGPL-3.0: run it only as an external dev-time comparison tool, do not link or ship it) and detect-secrets (Apache-2.0). Differential run; review disagreements.
6. (M) Public sets: gitleaks test data, detect-secrets test cases, SecretBench (see 2.12). Treat any real secrets in them as sensitive.
7. Plan from `docs/03`: successor engine Betterleaks; re-run the whole corpus on any engine switch.

### 2.3 Module 05 Dependencies

1. (S) Generate ground truth from OSV (query the pinned name+version) and compare with Trivy; commit the lookup output with its date, not hand-written lists. Pins the DB date.
2. (M) Real lockfiles: take 30 to 50 public open-source repos at pinned commits (permissive licences), cover npm, yarn, pnpm, pip, poetry, pipenv, Maven, Gradle, Go, Cargo, Composer, Bundler. Compare Trivy with OSV-Scanner; review a random sample of disagreements by hand.
3. (M) Second engine: OSV-Scanner (Apache-2.0) and, as `docs/03` states, OWASP Dependency-Check (Apache-2.0; heavy, Java-based).
4. (M) Reachability proxy: mark a finding "package imported in code" vs "not imported" (simple import graph) to reduce practical FP; measure how many findings that removes on the corpus.
5. (S) Add safe fixtures with patched versions and with advisories that do not apply (version range edge cases, backported fixes in distro packages).
6. Remember: results change with the DB date even with no code change; the gate must pin a DB snapshot.

### 2.4 Module 13 Infrastructure (no baseline at all)

1. (S) Confirm and score the 6 existing truth issues (add `scripts/accuracy-infra.*` like the others).
2. (M) Fixtures: Dockerfile (root user, `latest`, ADD from URL, secrets in ENV, no HEALTHCHECK), Docker Compose (privileged, host network, docker.sock mount), Kubernetes (privileged, hostPath, runAsRoot, no limits, `hostNetwork`), Terraform (public S3, open security group 0.0.0.0/0, unencrypted volumes/RDS, IAM `*`), GitHub Actions (`pull_request_target` checkout, unpinned actions, `${{ github.event... }}` injection, write-all permissions). Safe twins for each.
3. (S) Public sets: TerraGoat, Kubernetes Goat, CfnGoat, plus checkov/trivy/tfsec own test fixtures (licences to check).
4. (M) Second engine: Checkov (Apache-2.0) for IaC, `actionlint`/`zizmor` for Actions. Differential per rule.

### 2.5 Module 03 API

1. (S) Score route discovery through the harness (add scorer run, `known-unknowns.md` 399), including precision and recall.
2. (M) Fixtures in more frameworks: Fastify, NestJS, Koa, Hapi, Django REST, FastAPI, Spring, Gin; each with a hand-listed route set and a safe twin with commented-out/test-only routes.
3. (M) Auth-heuristic truth: label per route "requires auth: yes/no" and score the heuristic separately from discovery.
4. (M) Public apps: OWASP crAPI, VAmPI, DVGA (GraphQL), Juice Shop REST routes (route list is checkable from source).
5. (S) OpenAPI import cross-check: where a spec exists, diff spec routes vs discovered routes.

### 2.6 Modules 02, 11, 19, 20, 12 (Semgrep T2 rule sets)

For each: no fixture exists, so the first step is the same.

1. (M each) Add per-module vulnerable/safe fixture files (put them in new fixtures for each stack, with `moduleId` truth) covering each rule id at least once positive and once negative at the application level, not just in rule tests (rule tests prove a rule matches its own sample, not that it works in a real project).
2. (M) 02: add Django/Flask-Login, Passport, NextAuth, Spring Security cases; missing-auth-on-route stays "potential".
3. (M) 20: map to OWASP Top 10 for LLM Applications categories; fixtures for prompt built from user input, tool execution of model output, secrets in prompts, missing output validation, unbounded agent loops. Check which LLM SDKs the rules actually recognise.
4. (S) 11/19: add negative cases where the "bad" pattern is acceptable (global handler exists, timeout set in client config).
5. (M) Second engine for 02/11: ESLint plugins (`eslint-plugin-security`, `eslint-plugin-n`) and Bandit/Pylint-security for Python; for 12 cross-check the test inventory against each framework's own `--list` output.

### 2.7 Module 04 Database

1. (M) Parser corpus: real schema files from public projects (Prisma examples, Django apps, Alembic repos, `pg_dump --schema-only` outputs); score "tables/columns/indexes/FKs extracted" against the real schema (this is exactly checkable, unlike most modules).
2. (M) Add fixtures for known schema smells: missing index on FK, no PK, no RLS, plaintext password columns, nullable unique, missing tenant column.
3. (L) Add ORM model parsers (SQLAlchemy, TypeORM, Sequelize, Drizzle); until then show "not assessed" for those.

### 2.8 Modules 09, 10 (quality, architecture)

These are measurements, not detections; the right test is tool agreement and fixed-answer fixtures.

1. (S) Fixtures with known cycle count, known orphan files, known complexity: assert exact numbers.
2. (M) Cross-check with a second tool (`jscpd` for duplication, `eslint` complexity rule, `radon` for Python, `knip`/`ts-prune` for dead code) and report where they differ.
3. (S) Say plainly in the UI that thresholds are opinions; do not present precision/recall for them.

### 2.9 Advisory modules 14, 17, 18, 21

1. (M) Label a set of 20 to 30 real small repos by hand for "has backups documented", "stores PII fields", "analytics SDK present" and score signal recall and precision. These are regex signals; the number is likely low and that must be visible.
2. (S) Keep the rule that these modules never produce "pass" without evidence; show "advisory, not measured".
3. 21 inherits: its displayed confidence must be bounded by the least-measured input.

### 2.10 Live modules 07, 08, 15 (and 16)

1. (M) Run against known targets we control (the vuln fixtures served locally, Juice Shop, a deliberately slow page, a page with known axe violations) and check each tool reproduces the known result. Needs the owner's go-ahead per `HANDOFF.md` rules (no running without it).
2. (S) Decide the 15 versus `IMPLEMENTED_MODULES` inconsistency and whether 16 is in scope.
3. Axe finds only part of accessibility problems; the UI must say so.

### 2.11 Cross-checks that apply across modules

- Duplicate suppression between 01 and 06 (done once routed).
- A "finding agreement" field: findings seen by two engines are marked higher confidence; findings from one engine only are marked as such. Measure precision separately for the two groups; if one-engine findings have much lower precision, label them "potential".

### 2.12 Public corpora and licence caveats

Licences are from my general knowledge, not from files in this repo. Verify each licence and each dataset's terms before download in CI. Rule of thumb: download at CI time from a pinned commit, never copy into this repo, never redistribute, and do not link or ship copyleft code.

| Corpus | Fits module | Notes and caveats |
|---|---|---|
| OWASP Benchmark (Java) | Java breadth rules (02/11/19), later Java in 01 | Gives a scored true/false-positive set per CWE. Believed GPL-2.0: run against, do not copy. Java only; useless for JS/Python. |
| NIST SARD / Juliet Test Suite | Java (and C/C++/C#) for breadth; weak cryptography, injection | US-government data, generally free to use; check each suite's terms. Synthetic, so it overstates recall compared with real code. |
| OWASP Juice Shop | 01, 02, 03, 06 (JS/TS/Node/Angular) | Believed MIT. Large, real-looking, documented challenge list = usable ground truth by CWE. |
| OWASP NodeGoat | 01, 02 (Express) | Believed Apache-2.0. Older code, old dependencies (also good for 05). |
| pygoat, VAmPI, DVGA, OWASP crAPI | 01 and 03 (Python/Django, Flask API, GraphQL, API) | Mixed licences (some GPL, some MIT/Apache); verify. |
| DVWA, WebGoat | Only if PHP / Java are added | DVWA is PHP (believed GPL-3.0), WebGoat Java (believed GPL). We do not support PHP today. |
| CVEfixes, CrossVul, Big-Vul (CVE-based datasets of real fixes) | 01 in Python/JS/Java/C; gives real vulnerable function before/after | Real-code labels; often noisy labels (commit-level). Licences usually CC-BY or similar; verify. Needs sampling and manual verification. |
| SecBench.js | 01 (JS) | JS vulnerability benchmark of real npm packages; check licence. |
| OSV / GitHub Advisory data | 05 ground truth | Believed CC-BY 4.0 or similar; cite source and date. |
| gitleaks test data, detect-secrets tests | 06 | gitleaks MIT, detect-secrets Apache-2.0 (believed). |
| TruffleHog detector tests | 06 | AGPL-3.0 (believed): use as a comparison run only, do not import code. |
| SecretBench | 06 | Academic dataset of labelled secrets from public GitHub; may contain real, live secrets: handle as sensitive; check usage terms. |
| TerraGoat, Kubernetes Goat, CfnGoat, checkov/tfsec/trivy test fixtures | 13 | Mostly Apache-2.0 or MIT (believed). |
| Garak, OWASP LLM Top 10 examples, public prompt-injection sets | 20 and AI-layer corpus | garak believed Apache-2.0. Use as extra hostile strings for the injection corpus. |
| Real open-source apps at pinned commits | All FP-rate sampling | `docs/10` section 2 already plans this "uncontrolled benchmark" idea: sample findings, label by hand, report as an estimate with CI, not as ground truth. |

## 3. Regression gate design

### 3.1 What is gated

One gate row per `(module, language, case family)` where a corpus exists. Today that is 06, 05, 01 (JS/TS, Python), later 13, 03 and others as they get a corpus. A family with N below 30 positives is gated on counts ("must find all 9 of 9 planted"), not on percentages.

### 3.2 Floors

- Floors come from a calibration run on the holdout corpus, then are set to the lower bound of the 95% CI of that run, never to a round number chosen in advance.
- Initial floors already exist in `tools/accuracy-harness/src/gates.ts`: precision >= 0.8 and safe-fixture false-positive rate <= 5% (from `docs/10` section 3). Recall is reported but not gated today; add a recall floor per family once N allows it.
- Ratchet: after each merge to main, if the new lower bound exceeds the stored floor by more than a margin, the floor goes up automatically (committed in `tools/accuracy-harness/floors.json`); it never goes down without an owner decision recorded in `docs/decisions/`.
- Rule/engine/DB changes: a rule file, scanner image tag, or Trivy DB snapshot change forces a re-run (matches `docs/10` regression rule).

### 3.3 CI behaviour

| Trigger | Run | Fail when |
|---|---|---|
| PR touching `rules/**`, `workers/scanners/**`, `packages/scanners/**`, `fixtures/**` | Rule tests (`scripts/test-semgrep-rules.*`) + dev corpus | Rule test fails; precision or recall below floor; any safe-fixture finding; dropped TP vs main. |
| Nightly | Dev + holdout corpus + engine-differential report + public benchmark subset | Holdout metric below floor; disagreement count jumps. |
| Weekly | Trivy DB update, rerun module 05 | Report only (DB changes are expected); fail if a pinned-snapshot run changes. |
| On any engine/version bump | Full run, diff against previous stored run | Any family below floor. |

Gate uses the stored Trivy DB snapshot date so runs are comparable (`dependencies-baseline.md` already records DB `UpdatedAt`).

### 3.4 Where results are stored

- Per run, a JSON file `docs/accuracy/runs/<UTC date>-<corpus version>.json` produced by the harness (generated, never hand-edited, as `docs/accuracy/README.md` already states) plus a rendered Markdown.
- A table `accuracy_runs` in the platform DB (module_id, language, family, corpus_id, corpus_version, split dev/holdout, tp, fp, fn, tn, n_pos, n_neg, precision, recall, ci_low, ci_high, scanner_versions JSON, rules_hash, db_snapshot_date, run_at). Global (not tenant) table, read-only to the API; this needs its own migration and review of RLS rules.
- Each finding keeps `rule_id` and `rules_hash` (fingerprints already exist in `packages/shared/src/fingerprint.ts`), so a customer-visible finding can be tied to the rule's measured numbers.

### 3.5 How the UI says "measured on N cases"

- Per module/language: "Measured on 14 planted cases and 3 safe apps (corpus v3, 2026-12-01): found 13 of 14, 1 false alarm. 95% range for precision: 69% to 99%. Not a guarantee for your code."
- Under 30 cases: show counts only, no percentage.
- No corpus: show "Not measured". Never show a blank or a green tick.
- Language not covered by rules: "Not assessed" (the app already does this for modules; extend it per language, `language-scan.ts` already reports applicability).
- Never show a combined "accuracy %" across modules or an overall "secure" or "safe" label. Coverage score (formula 1.0.0 in `HANDOFF.md`) stays separate from accuracy; one measures how much was checked, the other how often checks are right.
- A "methodology and dataset" page (planned in `docs/10` section 3) links the corpus version, date, and known blind spots from section 1.

## 4. What we can never verify ourselves

| Item | Why |
|---|---|
| Recall on vulnerabilities nobody has labelled yet (new CVE classes, zero-days, framework-specific flaws) | A corpus only contains what someone already knew. |
| Business-logic flaws (module 14), missing authorization in arbitrary apps | Undecidable by pattern; needs a person who knows the product. |
| Exploitability, reachability, real risk | Needs running the real system and an attacker's judgment (live/Mode B, never run so far). |
| Our own blind spots | The same team writes fixtures and rules; independent testers must label a corpus we have not seen. |
| Real customer code diversity (monorepos, generated code, odd build setups, unusual languages) | Needs real customer or real open-source samples; sampling helps only up to what we choose to sample. |
| Real GitHub App, real LLM provider, real IdP behaviour, real egress control | Listed as untestable by us in `HANDOFF.md` ("Could not be tested"). |
| Live-scan tools against production-like targets (Lighthouse, ZAP, axe, k6) | Never run for real; results depend on the target and the network. |
| Sandbox escape resistance (G4), pen-test of the product itself | Needs an independent party (`docs/sandbox-gate-G4.md`, `docs/launch-prep/pentest/`). |
| Compliance and privacy claims (17, 18, 21) | Legal and auditor judgment, not scanner output. |
| Completeness of vulnerability databases | Trivy/OSV only know what is published; the lag is outside our control. |
| Adversarial evasion by a real attacker who knows our rules | Needs red-team testing. |

## 5. Phased plan, sized for parallel agents

Rules for all agents: no commits unless the owner asks, never touch 5432, 6379 or synora-* containers, runs need the owner's go-ahead (`HANDOFF.md`). One owner per file; shared files change only through the integrator.

### Phase A (1 week): make the numbers honest and close the cheap gaps

| Agent | Task | Owns (exclusive) |
|---|---|---|
| A1 Harness | Wilson CI, N, per-module/language rows, drop mixed "overall", `floors.json`, recall floor support, `accuracy-all` script | `tools/accuracy-harness/**`, `scripts/accuracy-*.sh/.ps1` (existing three plus new) |
| A2 Adapter | Route CWE-798 semgrep findings to 06 and merge with gitleaks; add tests | `workers/scanners/src/**` semgrep adapter and its tests only |
| A3 Secrets corpus | Runtime token-synthesis and look-alike/obfuscation set; update gitleaks.toml only if corpus proves a gap | `fixtures/secrets-corpus/**` (new), `workers/scanners/gitleaks/gitleaks.toml`, `docs/accuracy/secrets-baseline.md` (generated) |
| A4 AppSec fixtures | Per-class vulnerable/safe fixtures for the missing CWE list, ground truth first | `fixtures/vuln-*/**`, `fixtures/safe-*/**` (new files per class), their `ground-truth.json`, `fixtures/ground-truth.schema.json` |
| A5 Infra baseline | `accuracy-infra` script, confirm the 6 truths, add Compose/K8s/Terraform/Actions fixtures | `fixtures/infra-*/**` (new), `scripts/accuracy-infra.*`, `docs/accuracy/infra-baseline.md` (generated) |
| A6 Docs | Replace stale `phase1-baseline-summary.md`, mark holdout/dev, write `docs/accuracy/corpus-card.md` | `docs/accuracy/*.md` (hand-written ones only) |

Exit: baselines re-run with CI numbers; module 13 has a first measurement; 01 and 06 duplicate gone.

### Phase B (2 to 4 weeks): breadth of truth and second opinions

| Agent | Task | Owns |
|---|---|---|
| B1 AppSec rules | Write rules for the missing CWE classes with rule tests | `rules/semgrep/js-ts/**`, `rules/semgrep/python/**`, `rules/semgrep/tests/js-ts/**`, `tests/python/**` |
| B2 Route/API | Score route discovery; add frameworks and auth truth | `rules/semgrep/api-routes/**`, `rules/semgrep/tests/api-routes/**`, `fixtures/api-*/**` |
| B3 Deps | OSV-driven truth, real lockfile corpus (pinned commits, downloaded not committed), OSV-Scanner differential | `fixtures/deps-corpus/**` (manifest only), `scripts/accuracy-deps.*` additions |
| B4 T2 fixtures | Application-level fixtures for 02, 11, 19, 20, 12 | `fixtures/t2-*/**`, `rules/semgrep/{auth,errors,reliability,ai-security,test-audit}/**` |
| B5 Mutation and differential | Mutation generator and engine-differential report | `tools/accuracy-harness/src/mutate/**`, `tools/accuracy-harness/src/diff/**` (new dirs; A1 owns the rest) |
| B6 DB parsers | Schema extraction truth set, first ORM parser | `workers/audit-worker/src/runners/db/**`, `fixtures/db-*/**` |
| B7 Gate and storage | CI jobs, `accuracy_runs` migration, API read endpoint, UI "measured on N" component | `.github/workflows/accuracy.yml` (new), `apps/api/src/accuracy/**` (new), next migration file, `apps/web/src/components/accuracy/**` |
| B8 Breadth | Java/Go fixtures and OWASP Benchmark/Juliet subset run | `rules/semgrep/breadth/**`, `fixtures/java-*/**`, `fixtures/go-*/**` |

Exit: every implemented module has either a measured row or a visible "not measured"; CI gate live on 01, 05, 06, 13, 03; holdout split enforced.

### Phase C (ongoing)

- Nightly public-benchmark runs (Juice Shop, NodeGoat, pygoat, CVEfixes sample, TerraGoat) reported as separate "external corpus" rows.
- Monthly sample review: 50 findings from real open-source repos labelled by hand, reported as estimates with CI.
- Rule hygiene: any rule with measured precision below 0.8 ships as "potential" or opt-in (`docs/10` section 3).
- Add languages only after a corpus exists (Java, Go first via breadth; PHP, Ruby, C# later).
- Commission an independent tester to label a corpus we never see, run a blind scan, and publish the delta (section 4).
- Quarterly: re-run everything on updated scanner versions; publish the methodology page and changelog.

## 6. Phase A status (updated 2026-12-08)

Section 1 above is the 2026-12-07 starting snapshot; its module 01, 06 and 13 rows are superseded by `phase1-baseline-summary.md`. Sources: `docs/test-run/phaseA-A1.md` to `A5.md`.

| Task | Status | Real outcome |
|---|---|---|
| A1 Harness | Done | Wilson CI, N, per-module/language/split rows, mixed overall row removed, `floors.json`, `accuracy-all` scripts. 84 harness tests pass. Floors: 06 and 05 at 0.95/0.95, 01 at 0.67 precision / 0.38 recall, others null. Git Bash on Windows mangles docker paths; use the .ps1 scripts. |
| A2 Adapter | Partial | Semgrep CWE-798 findings are routed to module 06 and merged with gitleaks in `adapter.ts`, with tests. Not wired: `runners/appsec.ts` still forces module 01 and `secrets.ts` does not call `mergeSecretFindings`, so the 01/06 duplicate still exists in real audits. |
| A3 Secrets corpus | Done, report needs re-run | 163 synthetic cases (95 positive, 68 negative; 114 dev, 49 holdout). Dev recall 63/68, holdout 24/27 (unchanged by the dev-driven config change), 1 dev false positive, 8 misses in split/concatenated/base64 secrets left unfixed. `secrets-baseline.md` currently shows a failed run, not the corpus block. |
| A4 AppSec fixtures | Done | 88 vulnerable and 88 safe cases, 17 classes, 52 of 176 holdout. 30 of 88 detected (0.34, CI 0.25 to 0.44); 9 of 17 classes have zero recall. No fixtures for missing rate limit (no rule can see it). |
| A5 Infra baseline | Done, with a finding | 30 new fixtures, 36 scans, 0 scanner failures, engine `trivy config` 0.58.1 only. Compose 0/9 and Actions 0/5 recall; Dockerfile 10/12, Kubernetes 10/11, Terraform 5/6. `accuracy-infra.ps1` written but not run. |
| A6 Docs | Done | `phase1-baseline-summary.md` replaced, `corpus-card.md` and `how-to-read.md` added, `docs/phase1-acceptance.md` stale figures fixed. |

Phase A exit was "baselines re-run with CI numbers; module 13 has a first measurement; 01 and 06 duplicate gone". Met: CI numbers, module 13 measured. Not met: the 01/06 duplicate is gone only in the adapter, not in the worker.

### What Phase B must do first

1. The 9 zero-recall AppSec classes: path traversal, CSRF, XXE, NoSQL injection, TLS verification disabled, weak randomness, prototype pollution, hardcoded crypto key, mass assignment (B1). Then the indirect variants (4 of 17 detected).
2. Module 13 Compose and GitHub Actions: zero recall, and the runner still reports those files as scanned while nothing is seen. Either add an engine that reads them or make the module report "not assessed" for Compose and Actions. Until then a clean result must not be shown as a pass.
3. Wire the 01/06 merge into `workers/audit-worker/src/runners/appsec.ts` and `secrets.ts`, then re-run to confirm one finding per hard-coded secret.
4. Re-run `accuracy-secrets` (and corpus `--write-report`) so `secrets-baseline.md` has real numbers; re-baseline module 01 floors now that the corpus has settled; put the secrets corpus and infra fixtures under floors; run the 01 and 13 module precision work (module 01 precision 0.72 is under the 0.8 gate).

### Phase B status (part of section 6, updated 2026-12-08)

Sources: `docs/test-run/phaseB-B1a.md`, `B1b.md`, `B4.md`, `B5.md`, `B7.md`, `phaseB-final.md`; fresh run in `generated/accuracy-all.md`. The Phase A table above is kept as history.

| Task | Status | Real outcome (numbers as in the task reports) |
|---|---|---|
| B1a JS/TS AppSec rules | Done | 9 new rule files plus extended rules; `semgrep --test` js-ts 28 of 28. Dev, class-strict: recall 12/38 to 38/38, precision 12/18 to 38/39 (1 FP: js-csrf-missing). Holdout, run once at the end: recall 15/16 (before 5/16), precision 15/18 (before 5/9), 3 FP (js-csrf-missing, js-open-redirect, js-ssrf-request-data). |
| B1b Python AppSec rules | Done | 12 new rule files plus edits; python rule tests 23 of 23. Python only, same harness steps: dev recall 25/29 (0.86, CI 0.69 to 0.95), dev precision 25/28 (0.89, CI 0.73 to 0.96); holdout recall 9/10 (0.90, CI 0.60 to 0.98), holdout precision 9/9 (1.00, CI 0.70 to 1.00). Before: dev recall 11/29, holdout recall 3/10. Three rules are `potential`. Not detected on dev: JWT (rules in rules/semgrep/auth, not mounted by the script), indirect command injection through a helper, one XSS sink. |
| B4 T2 rules (02, 11, 19, 20, 12) | Done | 10 fixtures, 97 planted issues (24/19/17/21/16), 104 look-alikes, holdout 29 vulnerable. Holdout recall after: 02 2/8, 11 0/5, 19 2/5, 20 3/6, 12 2/5 (before 0/8, 0/5, 1/5, 2/6, 2/5). Dev recall after 100% everywhere (fitted). All splits: recall 18/24, 14/19, 14/17, 18/21, 13/16; precision 18/18, 14/14, 14/15, 18/19, 13/13. Not covered: circuit-breaker markers and rate limits. |
| B5 Mutation and differential | Done | 676 mutant files, 0 syntax failures, 76 dev cases, control recall 56/76 = 0.74 [0.63, 0.82]. Robustness on touched cases: rename-locals 30/45 = 0.67, alias-imports 24/32 = 0.75, split-strings 16/17, helper-sink 24/27 = 0.89, encode-strings 16/18, reformat 56/56, quotes 20/20, template-concat 13/13, combination of all kinds 27/56 = 0.48 [0.36, 0.61]. Differential (semgrep CWE-798 vs gitleaks, 6 fixtures): 1 agree, 0 only semgrep, 8 only gitleaks. No second code engine exists in the repo images. The control ran while rules were still being edited, so 56/76 is not the final recall (final dev recall is 71/76 in accuracy-all). |
| B7 Gate and storage | Done | Migration 0038 `accuracy_runs` (append-only, single write function), `GET /v1/accuracy/summary`, staff `POST /v1/staff/accuracy/runs`, loader `scripts/load-accuracy-results.mjs`, `/accuracy` web page, `.github/workflows/accuracy.yml` (never run on a runner). Tests: tenant-isolation 1075, api jest 2611, shared 640, web vitest 744, harness 142. Final run loaded with git sha 361eeb8 (HEAD) while the working tree was dirty, so the sha does not identify the code that was measured; corpus_version and n_negative are NULL. |

Fresh combined result (scripts/accuracy-all.ps1, 6 fixtures, 0 scanner failures, js-ts + python rules): module 01 precision 95/104 = 0.91 [0.84, 0.95], recall 95/102 = 0.93 [0.87, 0.97]; dev 0.89 / 0.93; holdout precision 24/24 [0.86, 1.00], recall 24/26 = 0.92 [0.76, 0.98]. Floors now 01 precision 0.78, recall 0.74; all other modules null (T2 modules have N below 30 on every metric).

#### Disclosures and limits of these numbers

- Holdout peeking (B1a): after the dev run, B1a printed per-split counts from the harness report, which also showed holdout aggregate TP/FN totals (no case content). No rule was changed after that. The holdout recall of 15/16 (JS/TS) is therefore not fully blind.
- Partial independence (B4): all dev and holdout cases were written before any rule. After drafting, rules features needed only by holdout cases were removed, so independence is partial, not clean. The fixtures and rules were written by the same team and model, and ground truth and code were generated together.
- B1b read dev fixtures only through a filter that skips holdout-adjacent lines; the official script failed once on a parse error in a js-ts rule owned by B1a (js-prototype-pollution-merge-loop), and the final run used a python-only equivalent. The 2026-12-08 combined run no longer shows that error.
- Fixed fixture set: dev recall near 100% is fitting, and every holdout row has N of 5 to 26, so the intervals are wide.

#### Remaining gaps

- JS rules hard-code identifier names such as `req`; renaming locals loses 33% of touched detections and the all-mutations combination loses over half. Taint mode is needed.
- Module 11 holdout recall is 0 of 5; module 02 holdout 2 of 8. Dev results there do not generalise.
- Rate limiting and circuit breakers are undecidable for a static rule (no fixtures).
- Not started: B2 route and API inventory scoring, B3 dependency corpus, B6 database parsers, B8 Java and Go.
- Module 13 Compose (0/9) and GitHub Actions (0/5) still unseen; 01/06 duplicate still present in the worker.
