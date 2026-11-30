# 01b - Performance, Observability, Testing and Static-Quality Tools

Research date: 2026-11-30. Scope: 17 tools relevant to a planned AI-powered software-audit SaaS (repo/ZIP ingest, deterministic scanners in isolated containers, LLM triage/explanation/fix generation, fix verification).

Tag legend: [VERIFIED: url, accessed 2026-11-30] = read on the official page on that date; [ASSUMPTION] = from general knowledge or inference, not confirmed on a fetched page; [RECOMMENDATION] = my proposal for our product. Where a page did not state something (e.g. license), it is tagged ASSUMPTION or "not publicly verified".

## Summary table

| Tool | Category | Needs live app? | License | Public pricing | Fit as scanner in our worker |
|---|---|---|---|---|---|
| Lighthouse | Web perf/a11y/SEO audit | Yes (URL + headless Chrome) | Apache-2.0 | Free OSS | Good, only if a target is running |
| PageSpeed Insights + API | Hosted Lighthouse + CrUX field data | Yes (public URL) | Google service, not OSS | Quota/pricing not stated on fetched page | Weak: public URLs only |
| k6 | Load testing | Yes | AGPL-3.0 | OSS free; Grafana Cloud k6 usage-priced | Good with caveats (AGPL, opt-in) |
| JMeter | Load testing | Yes | Apache (ASF) [ASSUMPTION on exact version] | Free OSS | Heavy (JVM); low priority |
| Grafana | Dashboards | n/a (consumes data) | AGPL-3.0 [ASSUMPTION] | Cloud tiers public | Not a scanner; reference UX |
| Prometheus | Metrics store | n/a (scrapes live targets) | Apache-2.0 [ASSUMPTION] | Free OSS | Not a scanner |
| OpenTelemetry | Telemetry standard | n/a | Apache-2.0 [ASSUMPTION] | Free | Use for our own platform telemetry |
| Sentry | Error/perf monitoring | Runtime SDK in live app | FSL [ASSUMPTION] | Public tiers | Integration target, not scanner |
| Playwright | E2E test / browser automation | Yes (runs app) | Apache-2.0 [ASSUMPTION] | Free OSS | Strong engine for live checks |
| Cypress | E2E test | Yes | MIT (App) | Cloud tiers public | Lower priority than Playwright |
| Vitest | Unit test runner | No (repo + deps) | MIT | Free OSS | Runs user's tests: code-exec risk |
| Jest | Unit test runner | No (repo + deps) | MIT [ASSUMPTION] | Free OSS | Runs user's tests: code-exec risk |
| Pact | Contract testing | No live app for consumer tests | MIT [ASSUMPTION] | PactFlow tiers public | Detect-only (presence of pacts) |
| Madge | Dependency graph / cycles | No (static) | MIT | Free OSS | Excellent, cheap |
| dependency-cruiser | Dependency rules/graph | No (static) | MIT | Free OSS | Excellent |
| Knip | Unused files/deps/exports | No (static, but needs installed deps) | ISC | Free OSS | Excellent |
| ESLint | Linter | No (static) | MIT [ASSUMPTION for software; docs are MIT] | Free OSS | Excellent, mind plugin exec |

---

## Google Lighthouse
- **Website:** https://github.com/GoogleChrome/lighthouse (also developer.chrome.com/docs/lighthouse) [VERIFIED: https://github.com/GoogleChrome/lighthouse, accessed 2026-11-30]
- **Purpose:** Open-source auditing of web pages for performance, accessibility, best practices and SEO. [VERIFIED: same URL]
- **Capabilities:** CLI, Node module, DevTools panel, extension. CLI outputs HTML/JSON/CSV, audits multiple URLs, filters categories, gather (-G) and audit (-A) modes. Throttling on by default (simulated slow 4G, 4x CPU). [VERIFIED: same URL]
- **Languages/project types:** Language-agnostic; audits a rendered URL, not source. [ASSUMPTION]
- **Integrations:** Lighthouse CI (per-commit) and a GitHub Action are listed as related projects. [VERIFIED: same URL]
- **Limitations:** Needs Node 22+ and a local Chrome/Chromium; scores vary between runs. [VERIFIED: same URL]
- **Pricing:** Free OSS; no pricing. **License:** Apache-2.0. [VERIFIED: same URL]
- **API:** Node module and CLI. [VERIFIED: same URL]
- **Integration feasibility:** Run in a locked-down container with headless Chrome (no-sandbox flags need care) against a target we start from the repo or a user-supplied staging URL. **Requires a LIVE running app.** [RECOMMENDATION]
- **Worth implementing:** Run N times and report median to handle variance; per-audit evidence feeding LLM explanation. [RECOMMENDATION]
- **Do not replicate:** Lab-score gamification as the headline number. [RECOMMENDATION]
- **Gap/opportunity:** Lighthouse stops at "what"; none of the fetched pages show repo-linked root cause or fix verification, so mapping a failing audit to the responsible source file and verifying a fix is an opening. [ASSUMPTION]

## PageSpeed Insights (PSI) and PSI API
- **Website:** https://developers.google.com/speed/docs/insights/v5/about [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Reports lab data (Lighthouse) plus field data from CrUX (28-day, 75th percentile). [VERIFIED: that URL]
- **Capabilities:** Scores Performance, Accessibility, Best Practices, SEO (0-100); mobile and desktop modes. [VERIFIED: that URL]
- **Integrations/API:** Endpoint `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=...`, optional `key=` parameter. [VERIFIED: https://developers.google.com/speed/docs/insights/v5/get-started, accessed 2026-11-30]
- **Limitations:** The API page states the real-world data in this API is planned for discontinuation and recommends the CrUX API / CrUX History API. Quotas not stated on the fetched page. [VERIFIED: get-started URL]
- **Pricing:** not publicly verified (quota page not fetched). **License/OSS:** hosted Google service; Lighthouse engine is OSS. [ASSUMPTION for service terms]
- **Feasibility:** Cheap way to get field data for a public production URL; target must be publicly reachable. **Requires a LIVE public site**; useless for private repos. [RECOMMENDATION]
- **Worth implementing:** Optional "enrich with CrUX" step via the CrUX API instead of PSI field data. [RECOMMENDATION]
- **Do not replicate:** Dependence on a third-party hosted quota in the core path. [RECOMMENDATION]
- **Gap:** Field data exists only for popular public origins; early-stage products get nothing. [ASSUMPTION]

## Grafana k6
- **Website:** https://grafana.com/docs/k6/latest/ and https://github.com/grafana/k6 [VERIFIED: both, accessed 2026-11-30]
- **Purpose:** Open-source load testing (load, spike, stress, soak), tests as code. [VERIFIED: both]
- **Capabilities:** Embedded JavaScript engine on Go; HTTP, WebSockets, gRPC, browser testing; extensions; thresholds; flexible metric export. [VERIFIED: https://github.com/grafana/k6]
- **Languages:** Tests written in JavaScript; target can be anything speaking the protocol. [VERIFIED for JS API link; ASSUMPTION for target-agnostic]
- **Integrations:** Native Grafana Cloud integration for hosted runs. [VERIFIED: github.com/grafana/k6]
- **Limitations:** Browser module adds Chromium dependency. [ASSUMPTION]
- **Pricing:** Grafana Cloud Performance Testing: 500 VU-hours free; Pro $0.15 per VU-hour. [VERIFIED: https://grafana.com/pricing/, accessed 2026-11-30]
- **License:** AGPL-3.0. [VERIFIED: https://github.com/grafana/k6] **API:** CLI + JS scripting API; REST API for Cloud not fetched.
- **Feasibility:** Single Go binary, easy to run in a container, but needs a running target and must be network-fenced (never point at third-party hosts). **LIVE app required.** AGPL: invoking as a separate process is the safer pattern; get legal review. [RECOMMENDATION]
- **Worth implementing:** LLM-generated smoke/load script from OpenAPI or route discovery with conservative caps. [RECOMMENDATION]
- **Do not replicate:** Large-scale distributed load generation (abuse risk). [RECOMMENDATION]
- **Gap:** Script authoring and result interpretation remain manual. [ASSUMPTION]

## Apache JMeter
- **Website:** https://jmeter.apache.org/ [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Open-source load and functional-behavior testing. [VERIFIED]
- **Capabilities:** HTTP/HTTPS, SOAP/REST, FTP, JDBC, LDAP, JMS, mail, TCP, shell, Java objects; headless CLI mode. [VERIFIED]
- **Languages:** 100% Java application, runs on Java-compatible OS; Java version not stated on the page. [VERIFIED]
- **Limitations:** Not a browser; no JavaScript execution or rendering. [VERIFIED]
- **Pricing:** Free OSS (ASF project). **License:** Apache; page links but does not state terms. [VERIFIED link / ASSUMPTION on Apache-2.0]
- **API:** CLI and XML test plans (.jmx). [ASSUMPTION]
- **Feasibility:** JVM image is heavy; XML plans are poor LLM output targets versus k6 JS. **LIVE app required.** Detect existing .jmx files and report; do not execute by default. [RECOMMENDATION]
- **Worth implementing:** Inventory of .jmx in repo as "load tests exist" signal. [RECOMMENDATION]
- **Do not replicate:** GUI-driven plan building. [RECOMMENDATION]
- **Gap:** Little modern CI-native, LLM-assisted workflow. [ASSUMPTION]

## Grafana (OSS / Cloud)
- **Website:** https://grafana.com/oss/grafana/ [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Dashboards and visualization over many data sources; alerting; dashboards-as-code. [VERIFIED]
- **Capabilities:** 150+ plugins cited; Loki for logs. [VERIFIED]
- **Languages/project types:** Not applicable (consumes telemetry). [ASSUMPTION]
- **Pricing (Cloud):** Free ($0, 10k metric series, 50 GB logs, 14-day retention); Pro from $19/month plus usage; Enterprise from $25,000/year commit. [VERIFIED: https://grafana.com/pricing/, accessed 2026-11-30]
- **License:** page does not state; commonly AGPL-3.0. [ASSUMPTION]
- **API:** HTTP API exists. [ASSUMPTION; not on fetched page]
- **Feasibility:** Not a scanner. It needs live telemetry. Treat as an export destination or a UX reference. [RECOMMENDATION]
- **Worth implementing:** Export findings as metrics/annotations so teams chart debt over time; dashboard-as-code templates. [RECOMMENDATION]
- **Do not replicate:** A general dashboard builder. [RECOMMENDATION]
- **Gap:** Grafana does not know about code-level findings. [ASSUMPTION]

## Prometheus
- **Website:** https://prometheus.io/docs/introduction/overview/ [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Metrics monitoring and alerting toolkit; time series with labels, PromQL. [VERIFIED]
- **Capabilities:** Pull-based scraping, service discovery, Alertmanager, push gateway for short-lived jobs, exporters, client libraries. [VERIFIED]
- **Limitations:** Data not guaranteed complete; not suited to exact per-request billing. [VERIFIED]
- **Languages:** Components written mostly in Go; client libraries for app instrumentation. [VERIFIED]
- **Pricing/License:** Free; Apache-2.0 [ASSUMPTION, not on fetched page]. **API:** HTTP query API [ASSUMPTION].
- **Feasibility:** Needs a **LIVE** target exposing /metrics. Repo-only check: detect client library usage and /metrics endpoints statically. [RECOMMENDATION]
- **Worth implementing:** Static "is the service instrumented?" check; emit our worker metrics in Prometheus format. [RECOMMENDATION]
- **Do not replicate:** TSDB. [RECOMMENDATION]
- **Gap:** No static assessment of instrumentation coverage or alert quality. [ASSUMPTION]

## OpenTelemetry
- **Website:** https://opentelemetry.io/docs/what-is-opentelemetry/ [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Vendor-neutral framework to generate, export and collect traces, metrics, logs; explicitly not a backend; CNCF project. [VERIFIED]
- **Capabilities:** Language SDKs implementing spec and APIs. [VERIFIED]
- **Languages:** Many; list not on fetched page. [VERIFIED absence]
- **Integrations:** Works with Jaeger, Prometheus and commercial backends. [VERIFIED]
- **Pricing/License:** Free; Apache-2.0 [ASSUMPTION]. **API:** SDK/API/OTLP protocol. [ASSUMPTION]
- **Feasibility:** Not a scanner. Repo-only: detect SDK dependencies/config. Use OTel inside our own worker/LLM pipeline for traces and cost tracking. [RECOMMENDATION]
- **Worth implementing:** Tracing of scan to triage to fix to verify; GenAI semantic conventions if present [ASSUMPTION]. [RECOMMENDATION]
- **Do not replicate:** Collector/backend. [RECOMMENDATION]
- **Gap:** Static "observability readiness" scoring (missing context propagation, no service.name) is not a mainstream product. [ASSUMPTION]

## Sentry
- **Website:** https://docs.sentry.io/ and https://sentry.io/pricing/ [VERIFIED: both, accessed 2026-11-30]
- **Purpose:** Error tracking, tracing, logs, Session Replay, profiling, metrics, Seer AI debugging. [VERIFIED: docs.sentry.io]
- **Languages:** .NET, Android, Apple, Dart, Elixir, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby, Rust and more; many frameworks. [VERIFIED]
- **Integrations/API:** REST API with endpoint groups incl. Events & Issues, Releases, Replays, Seer. [VERIFIED]
- **Pricing:** Developer free; Team $29/mo monthly ($26 annual); Business $89/mo ($80 annual); Enterprise custom; Seer moving to credit-based pricing from December 8. [VERIFIED: https://sentry.io/pricing/]
- **License:** not on fetched page; FSL commonly cited. [ASSUMPTION] Self-hosting: not documented on fetched page.
- **Feasibility:** Runtime product; **needs a LIVE app with SDK**. Repo-only: detect SDK init, source-map upload config. Integration: import Sentry issues via API to prioritize findings by real impact. [RECOMMENDATION]
- **Worth implementing:** Correlate static findings with production error frequency. [RECOMMENDATION]
- **Do not replicate:** Event ingestion and replay. [RECOMMENDATION]
- **Gap:** Sentry's Seer fixes runtime errors; no broad pre-deploy repo audit shown on fetched pages. [ASSUMPTION]

## Playwright
- **Website:** https://playwright.dev/docs/intro [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Cross-browser end-to-end testing and automation. [VERIFIED]
- **Capabilities:** Chromium, WebKit, Firefox; headless/headed; test runner with parallelism, sharding, retries, HTML reporter, trace viewer, codegen, UI Mode. [VERIFIED]
- **Languages:** TypeScript/JavaScript; docs link Python, Java, .NET. [VERIFIED]
- **Requirements:** Node 22.x/24.x/26.x; Debian 12/13, Ubuntu 22.04/24.04/26.04 on Linux. [VERIFIED]
- **License:** page does not state; Apache-2.0 commonly cited [ASSUMPTION]. **Pricing:** free. **API:** Node/Python/Java/.NET libraries.
- **Feasibility:** Strong building block: official-supported Linux, runs headless in containers. **LIVE app required.** Run user's existing Playwright tests only in a no-network, resource-capped sandbox because it executes arbitrary repo code. [RECOMMENDATION]
- **Worth implementing:** Smoke crawl (console errors, broken links, axe a11y), trace artifacts attached to findings, fix verification via re-run. [RECOMMENDATION]
- **Do not replicate:** A full test-authoring IDE. [RECOMMENDATION]
- **Gap:** Auto-generated, verified regression tests per fix. [ASSUMPTION]

## Cypress
- **Website:** https://www.cypress.io/pricing [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** E2E and component testing; Cypress App free and MIT; Cypress Cloud is the paid layer. [VERIFIED]
- **Pricing:** Cloud Starter free (500 test results/month); Team from $67/mo billed annually ($799); Business from $267/mo billed annually ($3,199); Enterprise custom. [VERIFIED]
- **Capabilities (Cloud):** parallelization, Test Replay, flake detection, spec prioritization. [VERIFIED]
- **Languages:** JS/TS test code; browsers supported not verified. [ASSUMPTION]
- **Limitations:** Not verified on fetched page; historically single-language and limited multi-tab [ASSUMPTION].
- **API:** Cloud Data Extract API (Enterprise). [VERIFIED]
- **Feasibility:** Needs Cypress binary and **LIVE app**. Detect only and optionally run existing specs sandboxed. [RECOMMENDATION]
- **Worth implementing:** Flake analytics concept (rerun to classify flaky vs deterministic failures). [RECOMMENDATION]
- **Do not replicate:** Per-test-result metered billing. [RECOMMENDATION]
- **Gap:** LLM triage of failing runs is a competitor AI-prompt feature (Cloud lists prompt executions) [VERIFIED]; depth unknown.

## Vitest
- **Website:** https://github.com/vitest-dev/vitest [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Vite-powered unit/component test framework. [VERIFIED]
- **Capabilities:** Jest-compatible API, snapshots, mocking, watch, TS/JSX, JSDOM/happy-dom, V8 or Istanbul coverage, Browser Mode, sharding. [VERIFIED]
- **Requirements:** Vite 6.4.0+ and Node 22.12.0+. [VERIFIED] **License:** MIT. [VERIFIED]
- **Pricing:** free. **API:** Node API and CLI. [ASSUMPTION]
- **Feasibility:** **Repo-only** (no live service), but must `npm install` and executes repo code, so run with no network, read-only mounts, CPU/time caps. JSON reporter and coverage output parse well. [RECOMMENDATION]
- **Worth implementing:** Baseline test and coverage run; use coverage to prioritize findings; run after LLM fix to verify. [RECOMMENDATION]
- **Do not replicate:** Building a runner. [RECOMMENDATION]
- **Gap:** Mapping coverage gaps to risk-ranked findings. [ASSUMPTION]

## Jest
- **Website:** https://jestjs.io/docs/getting-started [VERIFIED: that URL, accessed 2026-11-30; page showed v30.5]
- **Purpose:** JavaScript testing framework. [VERIFIED]
- **Capabilities:** test/expect, CLI, Babel via babel-jest, TypeScript via Babel or ts-jest, mocks. [VERIFIED]
- **Limitations:** Vite not supported per the docs (Vitest suggested); TS via Babel does not type-check. [VERIFIED]
- **License:** page shows OpenJS Foundation copyright only; MIT commonly cited. [ASSUMPTION] **Pricing:** free.
- **Feasibility:** Same as Vitest: **repo-only**, executes untrusted code. Pre-existing configs vary widely, expect setup failures. [RECOMMENDATION]
- **Worth implementing:** Detect runner from package.json and normalize results to one schema (`--json`) [ASSUMPTION on flag]. [RECOMMENDATION]
- **Do not replicate:** Runner internals. [RECOMMENDATION]
- **Gap:** Distinguishing "tests failed due to environment" from real regressions. [ASSUMPTION]

## Pact
- **Website:** https://docs.pact.io/ [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Consumer-driven contract testing for HTTP and message integrations. [VERIFIED]
- **Capabilities:** Contracts generated during consumer tests; only used API parts are tested. [VERIFIED] Broker and can-i-deploy: not on fetched page.
- **Languages:** not listed on fetched page; multi-language implementations exist. [ASSUMPTION]
- **Pricing (PactFlow):** Starter free; Team $115.42/mo billed yearly ($1,385) or $127 monthly; Enterprise contact sales. [VERIFIED: https://pactflow.io/pricing/, accessed 2026-11-30]
- **License:** not verified; open source (MIT commonly cited). [ASSUMPTION]
- **Feasibility:** Consumer tests run as normal unit tests, **no live provider needed**; provider verification needs a running provider. Repo-only: detect pact files/dependencies. [RECOMMENDATION]
- **Worth implementing:** "Microservice has no contract coverage" finding; generate draft consumer pact tests. [RECOMMENDATION]
- **Do not replicate:** Broker. [RECOMMENDATION]
- **Gap:** Auto-discovery of undocumented service-to-service calls. [ASSUMPTION]

## Madge
- **Website:** https://github.com/pahen/madge [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Module dependency graphs, circular dependencies, orphans, leaves. [VERIFIED]
- **Languages:** JS (AMD/CommonJS/ES6), TypeScript via tsConfig, Sass/Stylus/Less. [VERIFIED]
- **Limitations:** Graph images need Graphviz; text output does not. [VERIFIED]
- **License:** MIT. **API:** CLI and Promise-based Node API (`circular()`, `orphans()`, `obj()`). [VERIFIED]
- **Feasibility:** **Repo-only static**, fast, safe (no code execution). [RECOMMENDATION]
- **Worth implementing:** Circular-dependency findings with cycle path as evidence. [RECOMMENDATION]
- **Do not replicate:** Standalone graph viewer. [RECOMMENDATION]
- **Gap:** JS/TS only; rules engine absent (dependency-cruiser covers it). [ASSUMPTION]

## dependency-cruiser
- **Website:** https://github.com/sverweij/dependency-cruiser [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Validate and visualize dependencies against user-defined rules. [VERIFIED]
- **Capabilities:** `--init` default rules (circular, missing from package.json, orphans, prod depending on dev deps); outputs err, dot, html, csv, json, mermaid. [VERIFIED]
- **Languages:** JS, TS, CoffeeScript, LiveScript; JSX/TSX, Vue, Svelte; Webpack alias resolution. [VERIFIED]
- **License:** MIT. [VERIFIED] **API:** documented in doc/api.md (not read). Node requirement not on page.
- **Feasibility:** **Repo-only static**, JSON output is ideal ingest; no code execution. [RECOMMENDATION]
- **Worth implementing:** Layering/architecture rule violations; auto-generated baseline config per detected framework. [RECOMMENDATION]
- **Do not replicate:** Rule DSL authoring burden; propose rules via LLM instead. [RECOMMENDATION]
- **Gap:** Rule authoring is manual; an LLM can infer intended architecture from folder structure. [ASSUMPTION]

## Knip
- **Website:** https://knip.dev/ [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Finds unused dependencies, exports and files in JS/TS projects. [VERIFIED]
- **Capabilities:** Entry points derived from frameworks/tooling; over 200 plugins (Next.js, Vite, Vitest, Jest, ESLint, Storybook, etc.); (mono)repos. [VERIFIED]
- **License:** ISC. [VERIFIED] **Pricing:** free.
- **Limitations:** Page lists none; false positives mentioned anecdotally in testimonials. [VERIFIED]
- **API:** CLI with reporters (JSON). [ASSUMPTION]
- **Feasibility:** **Repo-only static**, but plugins read tool configs and may need installed node_modules; config files are JS and can execute, so sandbox. [RECOMMENDATION]
- **Worth implementing:** Dead-code/dependency-bloat findings with LLM confirmation to cut false positives; fix = remove, verified by build+tests. [RECOMMENDATION]
- **Do not replicate:** Plugin ecosystem. [RECOMMENDATION]
- **Gap:** Equivalent for Python/Go/Java is fragmented. [ASSUMPTION]

## ESLint
- **Website:** https://eslint.org/docs/latest/use/getting-started [VERIFIED: that URL, accessed 2026-11-30]
- **Purpose:** Pluggable linter for finding and reporting patterns in ECMAScript/JavaScript code. [VERIFIED]
- **Capabilities:** Flat config (`eslint.config.js/mjs`), plugins, shareable configs, formatters, Node API; lints nothing unless rules are enabled. [VERIFIED]
- **Requirements:** Node ^20.19.0, ^22.13.0 or >=24. [VERIFIED]
- **License:** docs are MIT; software license not on page, MIT commonly cited. [VERIFIED docs / ASSUMPTION software] **Pricing:** free.
- **Feasibility:** **Repo-only static.** Caveat: config and plugins are executable JS, so run in sandbox; prefer our own pinned config over the repo's for security rules, and report repo's config separately. [RECOMMENDATION]
- **Worth implementing:** Run with JSON formatter; use `--fix` outputs as deterministic fix candidates before LLM. [RECOMMENDATION]
- **Do not replicate:** Rule authoring. [RECOMMENDATION]
- **Gap:** Triage/prioritization across thousands of lint warnings. [ASSUMPTION]

---

## Repo-only vs live-app capabilities

| Tool | Repo-only static | Needs running app | Notes |
|---|---|---|---|
| ESLint, Madge, dependency-cruiser, Knip | Yes | No | Safest; no repo code run except config/plugins. Knip/ESLint may need installed deps. |
| Vitest, Jest | Partly | No (unless tests hit services) | Executes repo test code: treat as untrusted execution. |
| Pact | Detect pacts statically; consumer tests run offline | Provider verification needs running provider | |
| Prometheus, OpenTelemetry, Sentry | Detect SDK/config statically | Yes for real data | Static = "instrumented?"; live = actual signals. |
| Lighthouse, PSI | No | Yes (PSI: public URL only) | Needs browser + reachable URL. |
| k6, JMeter | Detect scripts only | Yes | Load generation must be fenced to owned targets. |
| Playwright, Cypress | Detect specs only | Yes | Smoke crawl or user specs. |
| Grafana | N/A | N/A | Visualization/export target. |
| ZAP and similar DAST (not researched here) | No | Yes | [ASSUMPTION] Same category as Lighthouse/k6: needs a live target and explicit user authorization. |

[RECOMMENDATION] Two scan tiers: Tier 1 "repo-only" default (static + sandboxed unit tests). Tier 2 "live target" opt-in: we start the app in an isolated network from the repo (docker compose/Procfile detection) or accept a user-owned staging URL with domain-ownership verification, then run Lighthouse, Playwright smoke, light k6.

---

## Sources (all accessed 2026-11-30)
- https://github.com/GoogleChrome/lighthouse
- https://developers.google.com/speed/docs/insights/v5/about
- https://developers.google.com/speed/docs/insights/v5/get-started
- https://grafana.com/docs/k6/latest/
- https://github.com/grafana/k6
- https://jmeter.apache.org/
- https://grafana.com/oss/grafana/
- https://grafana.com/pricing/
- https://prometheus.io/docs/introduction/overview/
- https://opentelemetry.io/docs/what-is-opentelemetry/
- https://docs.sentry.io/
- https://sentry.io/pricing/
- https://playwright.dev/docs/intro
- https://www.cypress.io/pricing
- https://github.com/vitest-dev/vitest
- https://jestjs.io/docs/getting-started
- https://docs.pact.io/
- https://pactflow.io/pricing/
- https://github.com/pahen/madge
- https://github.com/sverweij/dependency-cruiser
- https://knip.dev/
- https://eslint.org/docs/latest/use/getting-started

Note: fetch summaries were produced by an intermediate model; claims were taken as reported. Pages that did not state a license are marked ASSUMPTION.

## Key takeaways for our product
1. The cheap, safe, high-signal core is static JS/TS analysis (ESLint, Knip, dependency-cruiser, Madge): no running app, JSON output, and fixes (remove unused, break cycles) that can be verified by build and tests. [RECOMMENDATION]
2. Running repo test suites (Vitest/Jest) is valuable for fix verification and coverage but is arbitrary code execution; it needs no-network, resource-capped containers. [RECOMMENDATION]
3. Lighthouse, Playwright and k6 all need a live target; make live scans an explicit opt-in tier with ownership verification and strict load caps. [RECOMMENDATION]
4. License hygiene: k6 is AGPL-3.0 (verified) and Grafana likely AGPL (assumed); invoke as separate processes and get legal review. Others in scope are MIT/ISC/Apache-style. [RECOMMENDATION]
5. Differentiator: none of the fetched pages show an LLM that links findings to source, generates fixes and re-verifies; integrate Sentry/CrUX data for prioritization and export to Grafana/Prometheus instead of rebuilding monitoring. [ASSUMPTION/RECOMMENDATION]
