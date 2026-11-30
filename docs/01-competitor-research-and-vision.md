# Document 01 — Executive Product Vision and Competitor Research

Status: DRAFT for review · Research date: 2026-11-30 · Author: research agents + architect synthesis

**How to read this document.** Sections 1–7 are the synthesis and decisions. Appendices A–D are the sourced research parts (each claim tagged `[VERIFIED: url, date]`, `[ASSUMPTION]` or `[RECOMMENDATION]`). Anything in the synthesis that is not traceable to an appendix is labelled as a recommendation. License notes are **not legal advice**; counsel must review before any bundling.

## 1. Product vision (refined)

An evidence-first audit platform: **deterministic scanners find, an LLM explains and triages, and nothing is called "fixed" without a re-scan and test proof.** Input is a GitHub repo or ZIP; output is traceable findings, multi-file fix PRs, and a production-readiness report that clearly separates *passed*, *failed* and *not assessed*.

## 2. What the research shows

| # | Finding | Basis |
|---|---|---|
| F1 | Incumbents are strong at detection; AI fix is typically tier-gated/enterprise and often single-file (Snyk Agent Fix, Copilot Autofix limits). | Appx A, C |
| F2 | Pricing is per contributor, per LOC or credits; Checkmarx/Veracode/Burp do not publish prices. | Appx A |
| F3 | LLM-only scanning is not repeatable (vendor benchmark, vendor-authored); accuracy claims lack published methodology. | Appx C |
| F4 | No reviewed product combines: ZIP *or* repo input, deterministic-first scanning, multi-file fix PRs verified by tests, and a transparent "not assessed" model. | Appx A–C (partly [ASSUMPTION]) |
| F5 | Many valuable checks (Lighthouse, k6, ZAP, Playwright) require a **live target**; these need ownership verification and abuse controls. | Appx A, B |
| F6 | Several best-of-breed tools have licenses that restrict or complicate embedding in a commercial SaaS. | Appx A, B |

## 3. License / embeddability decision table (needs legal review)

| Class | Tools | Decision |
|---|---|---|
| Permissive, embed as containers | Trivy, Checkov, OWASP Dependency-Check, ZAP (Apache-2.0); Gitleaks (MIT) | Use. Gitleaks (MIT) is maintenance-mode (security patches only); its README names **Betterleaks** (MIT, same original author, v1.10.x, stable v2 not yet released) as successor → plan migration; verified in addendum 01f (2026-11-30). Licenses of Trivy, Checkov, ZAP, Dependency-Check, Hadolint, Renovate, k6 confirmed via GitHub API (round 2: Hadolint is GPL-3.0-only, Renovate is AGPL-3.0-only; k6 is AGPL-3.0 with variant not stated by any official source). |
| Copyleft, run as **unmodified separate process** only, after counsel review | Hadolint (GPL-3.0), Renovate (AGPL-3.0), k6 (AGPL-3.0) | Conditional. |
| Engine OK, rules restricted | Semgrep engine (LGPL-2.1); Semgrep-maintained rules are internal-use only, competing SaaS barred | Use engine, **author our own rules**. |
| Do not embed | CodeQL (hosted-service restriction), SonarQube commercial editions, Snyk, Checkmarx, Veracode, Burp | Integrate as optional customer-supplied connectors at most. |
| JS/TS static tools | ESLint, Knip, dependency-cruiser, Madge | Core of quality module. |

## 4. LLM provider findings that shape the architecture

- All three cloud APIs offer JSON-schema output, ~50% batch discounts and ~1M context, but schema subsets differ → provider abstraction must normalise schemas.
- Zero-data-retention excludes some features (Batch/Files on Anthropic and OpenAI); some model families require 30-day retention; Gemini free tier uses data for improvement/review.
- **Decision:** a per-tenant *data-policy flag* gates which models/features are allowed (e.g., `zdr_only`, `byok`, `self_hosted`). Free tiers of any provider are never used on customer code.
- Cost levers: prompt caching, model routing by task, batch for non-interactive work, dated price changes (Gemini 2026-12-01, 2027-01-01) mean pricing must be config, not code.

## 5. Gap analysis → what we add, change, cut

**Add (missing from original brief):** SBOM generation (CycloneDX/SPDX) and reachability-aware vuln prioritisation; EPSS/KEV in severity; SARIF import/export; target-ownership verification for live scans; per-tenant LLM data-policy; prompt-injection defences for repo content; evidence-pack per finding; scanner-version pinning and reproducibility; baseline/suppression workflow; PR-comment/CI mode (GitHub Action); false-positive feedback loop; cost/usage metering; our own rule set (Semgrep licensing).

**Change:** Severity is computed (CVSS v4 + EPSS + KEV + reachability + confidence); AI may adjust *confidence*, never set severity alone. "Health score" is capped when modules are not assessed.

**Cut / defer (complexity):** 21 modules are grouped into 5 delivery tiers (see Doc 02 §6); Modules 14, 17, 18, 21 are advisory-only/checklist-driven because they cannot be proven from code alone, and Module 08 (load testing) is an opt-in live-target tier; optional graph DB dropped (PostgreSQL + Mermaid generated from stored edges is sufficient); building monitoring is dropped in favour of Sentry/OpenTelemetry/Grafana integrations.

## 6. Positioning

Differentiator (recommended, F4): **"Verified fixes, honest coverage."** Deterministic-first, multi-file PR fixes verified by re-scan and tests, published detection methodology, simple pricing, and a coverage view that never hides what was skipped.

## 7. Open items needing a human decision or manual verification

1. Legal review of AGPL/GPL/LGPL/Semgrep-rules/CodeQL terms.
2. Resolved by addendum 01f (2026-11-30): Anthropic API data deleted within 30 days and not trained on (ZDR per-org contract, excludes Batch/Files/etc.); OpenAI 30-day abuse logs, ZDR by approval, schema limits 5,000 properties/10 levels; Ollama and vLLM support JSON-schema output (Ollama Cloud does not); Cursor pricing page is inconsistent (mixes Grok/social features) and must not be used as a competitor price; Aikido Pro and Advanced both show 600/month. Round 2 (2026-11-30): Gemini API abuse-monitoring retention is 55 days (page does not separate free/paid tiers; Vertex AI is Google's path for guaranteed ZDR); OpenAI rate limits are tiered by organisation/project and model (RPM/RPD/TPM/TPD/IPM). **Still unverified:** Gemini API SOC 2/ISO scope (do not claim it).
3. Unverified: Burp/Checkmarx/Veracode API docs (404), GitHub Code Security per-committer price, Snyk CLI license.
4. Standards still draft: SSDF Rev.1 (IPD 2025-12-17), OAuth 2.1 (draft -17), WCAG 3.0 (Working Draft 2026-09-10), WSTG 5.0 (v4.2 is stable). **Resolved by addendum 01e (2026-11-30):** CIS Kubernetes Benchmark v2.1.0 current; SAMM v2.0 (2020-02-03); ASVS 5.0.0 keeps L1–L3, 17 chapters; OpenAPI latest 3.2.1 (2026-09-10); a 2026 OWASP LLM Top 10 exists (supersedes 2025; item list unread); CRA = Regulation (EU) 2024/2847, main obligations 2027-12-11. **Round 2:** Commission CRA FAQ (updated 2026-09-04) and non-binding guidance C/2026/6013 indicate a browser-only SaaS is not a "product with digital elements", but locally installed components (CLI, IDE plugin, CI action, self-hosted agent) are, and their back-end can count as remote data processing — see Doc 13 §1 Q7. **Still unverified:** OWASP Top 10 2025 exact release date (no official date published; release candidate November 2025) — cite as "OWASP Top 10:2025" without a day/month.
5. Pages were read via summarising fetch tools; vendor benchmarks are vendor-authored.

---

# Appendices (sourced research)


## Appendix A

### 01a - Security and Dependency Tools (competitor / building-block research)

Research date: 2026-11-30. Tags: [VERIFIED: url, accessed 2026-11-30], [ASSUMPTION], [RECOMMENDATION].
Short keys (S1...S30) are expanded in "Sources" (all accessed 2026-11-30). Nothing here is legal advice; every license conclusion needs counsel review before bundling.
Method note: pages were read through a fetch tool that summarises page text; statements are limited to what those summaries stated. Where a page did not state something, it is marked "not publicly verified".

## Summary table

| Product | License | OSS / Commercial | Can we embed? |
|---|---|---|---|
| Snyk | CLI license not verified; service proprietary | Commercial (free tier) | With conditions (integration with customer's own Snyk account only; no bundling) |
| Semgrep | Engine LGPL-2.1; Semgrep-maintained rules: Semgrep Rules License v1.0 (internal business use; no competing SaaS) | OSS engine + proprietary platform/rules | With conditions (engine yes; Semgrep-maintained rules no; write own rules) |
| SonarQube | Community Build LGPL-3.0; Server/Cloud commercial | Mixed | With conditions (Community Build only; no commercial editions) |
| GitHub Advanced Security / CodeQL | CodeQL CLI under GitHub CodeQL Terms; action MIT | Commercial (free on public repos) | N (terms bar offering as hosted service; private-code CI needs GHAS) |
| GitLab security scanning | Platform tiers; analyzers are third-party OSS (license per analyzer) | Commercial platform with OSS analyzers | With conditions (individual OSS analyzers only) |
| Checkmarx One | Not stated; assumed proprietary | Commercial | N (integration only) |
| Veracode | Not stated; assumed proprietary | Commercial | N (integration only) |
| OWASP ZAP | Apache-2.0 | OSS | Y (needs running target; abuse controls) |
| Burp Suite | Not stated; assumed proprietary | Commercial (free Community) | N |
| Trivy | Apache-2.0 | OSS | Y |
| Gitleaks | MIT | OSS (maintenance mode) | Y |
| OWASP Dependency-Check | Apache-2.0 | OSS | Y |
| Renovate | AGPL-3.0-only | OSS (Mend commercial hosting) | With conditions (unmodified separate process; AGPL review) |
| Dependabot | dependabot-core MIT (per repo page) | OSS core; GitHub-hosted service | With conditions (core library only; sandbox needed) |
| Checkov | Apache-2.0 | OSS (Prisma Cloud maintained) | Y |
| Hadolint | GPL-3.0 | OSS | With conditions (unmodified separate process; GPL review) |

Embedding rule of thumb [RECOMMENDATION]: run permissively licensed OSS (Apache-2.0/MIT) as pinned, unmodified binaries in isolated worker containers; treat GPL/AGPL/LGPL tools as separate executables invoked via CLI (no linking), keep license notices, and get counsel sign-off.

---

## Snyk
- Website: https://snyk.io [VERIFIED: S1]
- Purpose: developer-security platform (SCA, SAST, IaC, container, secrets, DAST). [VERIFIED: S1]
- Capabilities: Free plan includes Snyk Open Source, Code, IaC, Container; Enterprise adds Secrets, API and Web (DAST) and "Evo" AI products. [VERIFIED: S1]
- Languages/project types: no list on pages read; CLI examples cite package.json, pom.xml, composer.lock, Terraform, Kubernetes, Docker images. [VERIFIED: S2]
- Integrations: IDE, CLI, SCM; Jira on Team. [VERIFIED: S1]
- Limitations: Free = 5 projects, 100 Code tests/month; test limits apply to private repos; some projects must be built first with package managers on PATH. [VERIFIED: S1, S2]
- Pricing: Free $0; Team from $25/month (up to 10 developers); Enterprise prepaid credits (1 credit = $1), contact sales. [VERIFIED: S1]
- OSS vs commercial: commercial SaaS; CLI repo exists but license not stated on page read: not publicly verified. [VERIFIED: S2]
- API: REST (JSON:API, OpenAPI 3.0.3) and V1 API, mostly Enterprise plans. [VERIFIED: S3]
- Embedding: N. CLI requires authentication to Snyk's service. [VERIFIED: S2] Bundling a competitor's cloud-backed CLI is unsuitable. [RECOMMENDATION]
- Worth implementing: PR-level fix suggestions, usage/test-limit transparency. [RECOMMENDATION]
- Do not replicate: per-contributor/day credit pricing complexity. [RECOMMENDATION]
- Gap/opportunity: findings-centric; an end-to-end verified-fix loop on a repo/ZIP with simple pricing is differentiating. [ASSUMPTION]

## Semgrep
- Website: https://semgrep.dev [VERIFIED: S4]
- Purpose: SAST, SCA, secrets, AI-assisted workflows. [VERIFIED: S4]
- Capabilities: Code (SAST), Supply Chain (SCA), Secrets, Guardian, Agentic Workflows. [VERIFIED: S4]
- Languages: SAST GA incl. C#, Go, Java, JS/TS, Kotlin, Python, C/C++, Ruby, Scala, Swift, Rust, PHP, Terraform, Elixir; many experimental. SCA GA for 13 languages listed. [VERIFIED: S5]
- Integrations: GitHub/GitLab sign-in on free tier; others not verified here. [VERIFIED: S4]
- Limitations: interfile dataflow listed for C#, Go, Java, JS, Kotlin, Python, TS, C/C++; which tier gates it is not stated on the page read. [VERIFIED: S5]
- Pricing: Free up to 10 contributors / 10 repos; Teams from $30/contributor/month (Secrets $15); Enterprise custom. [VERIFIED: S4]
- License: engine LGPL-2.1; Semgrep Code etc. proprietary under Terms of Service. [VERIFIED: S6]
- Rules license: Semgrep-maintained rules under Semgrep Rules License v1.0: internal business use only; vendors may not use them in competing products or SaaS. Third-party registry rules inherit their source license (e.g., Trail of Bits = AGPL-3.0). [VERIFIED: S6]
- API: not publicly verified in this pass.
- Embedding: With conditions. Engine (LGPL) in a worker is feasible; do NOT ship Semgrep-maintained rules in our SaaS; write our own or use permissively licensed rules. [VERIFIED: S6 for restriction; RECOMMENDATION for approach] Semgrep points to partnerships@semgrep.com for use in other solutions. [VERIFIED: S6]
- Worth implementing: custom pattern rules, uniform findings model. [RECOMMENDATION]
- Do not replicate: contributor-based billing. [RECOMMENDATION]
- Gap: no turnkey rule corpus for us; LLM-assisted rule/fix layer over our own rules is an opening. [ASSUMPTION]

## SonarQube (Server / Cloud / Community Build)
- Website: https://www.sonarsource.com [VERIFIED: S7]
- Purpose: code quality and security analysis. [VERIFIED: S7]
- Capabilities: commercial editions add branch/PR analysis, SCA, architecture management, taint analysis (SAST), secrets, IaC; AI agents are separate subscriptions. [VERIFIED: S8, S7]
- Languages: "more than 40"; Community Build supports a subset (list not stated). Cloud Team 35+, Enterprise 45+. [VERIFIED: S7, S8]
- Integrations/API: not verified in this pass.
- Limitations: branch/PR analysis and several security features are not in Community Build. [VERIFIED: S8]
- Pricing: Server editions priced per instance/year by LOC (amounts not on page); Cloud: Developers free (private up to 50k LOC), Team from $34/month (up to 100k LOC), Enterprise custom; free for OSS maintainers. [VERIFIED: S7]
- License: Community Build LGPL-3.0 (SonarSource copyright); Server/Cloud commercial. [VERIFIED: S8]
- Embedding: With conditions. Only Community Build is redistributable (LGPL-3.0 obligations); it needs a server + database, which is heavy for per-job workers [ASSUMPTION]. Commercial editions cannot be bundled. [VERIFIED: S8]
- Worth implementing: quality gates, "new code" focus. [RECOMMENDATION]
- Do not replicate: LOC-metered licensing. [RECOMMENDATION]
- Gap: AI remediation is an add-on ("Remediation Agent") [VERIFIED: S7]; verified fixes are not described.

## GitHub Advanced Security (CodeQL, secret scanning, Dependabot)
- Website/docs: https://docs.github.com/en/code-security [VERIFIED: S10]
- Purpose: code scanning, secret scanning, dependency security inside GitHub. [VERIFIED: S10]
- Capabilities: CodeQL code scanning, Copilot Autofix, AI Scan for languages CodeQL does not cover, secret scanning/push protection, Dependabot, dependency review. [VERIFIED: S10]
- Languages: list not stated on pages read; build modes none/autobuild/manual noted. [VERIFIED: S11]
- Integrations: native to GitHub. [VERIFIED: S10]
- Limitations: Code Security / Secret Protection sold to Team and Enterprise Cloud orgs; some features free for public repos. [VERIFIED: S10]
- Pricing: Team $4/user/month, Enterprise $21/user/month; Code Security and Secret Protection show "See pricing" (no figure on page read). [VERIFIED: S12]
- License: CodeQL Action MIT; CodeQL CLI under GitHub CodeQL Terms. [VERIFIED: S11]
- CodeQL Terms: permitted for OSS analysis and CI on OSS hosted on GitHub.com; prohibited for private/non-OSS code CI unless paid GHAS license; may not offer the software as a hosted service for others. [VERIFIED: S13]
- API: not verified in this pass.
- Embedding: N. Hosting CodeQL in our SaaS conflicts with the stated terms. [VERIFIED: S13]
- Worth implementing: SARIF import/export, Autofix-style fix PRs, GitHub as input channel. [RECOMMENDATION]
- Do not replicate: GitHub-only lock-in. [RECOMMENDATION]
- Gap: ZIP and non-GitHub inputs, cross-host scope. [ASSUMPTION]

## GitLab security scanning
- Website: https://about.gitlab.com [VERIFIED: S14]
- Purpose: scanners in CI/CD with vulnerability management. [VERIFIED: S15]
- Capabilities: scans source, dependencies, libraries, containers; runtime testing via fuzzing; results in MRs and IDEs. [VERIFIED: S15]
- Languages (SAST): C, C++, C#, Go, Java, JS, Kotlin, ObjC, PHP, Python, Ruby, Scala, Swift, TS; Apex, Elixir, Groovy via standard analyzers; Dart, Rust beta in Advanced SAST. [VERIFIED: S16]
- Integrations: GitLab CI, MRs, IDEs. [VERIFIED: S15]
- Limitations: Advanced SAST, vulnerability management, ruleset customization are Ultimate-only; Free/Premium get basic OSS analyzers. [VERIFIED: S16]
- Pricing: Free $0; Premium $29/user/month billed annually; Ultimate contact us. [VERIFIED: S14]
- License: standard analyzers are "based on open-source scanners" (Semgrep-based with GitLab-managed rules, PMD-Apex, Sobelow, SpotBugs/find-sec-bugs, Kubesec); individual licenses not stated on page read; platform license not verified. [VERIFIED: S16]
- API: not verified in this pass.
- Embedding: With conditions: only the underlying OSS analyzers, each under its own license (GitLab-managed Semgrep rules: license not verified, check). Platform itself: N. [RECOMMENDATION]
- Worth implementing: inline MR findings, auto-resolution of simple findings. [RECOMMENDATION]
- Do not replicate: tier-gating of core fix flows. [RECOMMENDATION]
- Gap: tied to GitLab pipelines. [ASSUMPTION]

## Checkmarx (Checkmarx One)
- Website: https://checkmarx.com [VERIFIED: S17]
- Purpose: enterprise AppSec platform. [VERIFIED: S17]
- Capabilities: Fusion SAST, SCA, secrets, IaC, API security, container security, malicious packages, LLM scanner, ASPM, Triage Assist, Remediation Assist, Developer Assist, MCP; DAST listed only as "DAST for AI". [VERIFIED: S17]
- Languages: page lists PHP, Python, C#, C++ and some frameworks (likely incomplete). [VERIFIED: S17]
- Integrations: VS Code, JetBrains, Visual Studio, Eclipse; GitHub, GitLab, Azure DevOps, Bitbucket; Jenkins, Bamboo, TeamCity; Jira, Slack, Teams. [VERIFIED: S17]
- Pricing: not publicly verified (demo-led). [VERIFIED: S17]
- License: proprietary commercial. [ASSUMPTION]
- API: public docs URL tried returned 404; not verified.
- Limitations: not stated publicly beyond marketing.
- Embedding: N. (ZAP is branded "by Checkmarx" yet independent OSS. [VERIFIED: S18])
- Worth implementing: attackability-first triage ranking, merge-ready fix suggestions. [RECOMMENDATION]
- Do not replicate: sales-gated opaque model. [RECOMMENDATION]
- Gap: self-serve audit for one-off repos. [ASSUMPTION]

## Veracode
- Website: https://www.veracode.com [VERIFIED: S19]
- Purpose: AppSec platform. [VERIFIED: S19]
- Capabilities: SAST, DAST, SCA, Container/IaC, Fix (AI remediation using expert reference patches), Package Firewall, Risk Manager (ASPM), training, PTaaS. [VERIFIED: S19]
- Languages: "100s of languages and frameworks" claim, no list. [VERIFIED: S19]
- Integrations: "over 40 tools" claim for SAST. [VERIFIED: S19]
- Limitations/Pricing: not publicly verified (contact sales). [VERIFIED: S19]
- License: proprietary. [ASSUMPTION]
- API: docs URL tried returned 404; not verified.
- Embedding: N.
- Worth implementing: expert-curated fix patterns, policy/compliance reporting. [RECOMMENDATION]
- Do not replicate: services-heavy enterprise bundling. [RECOMMENDATION]
- Gap: transparent self-serve pricing, fast time-to-first-report. [ASSUMPTION]

## OWASP ZAP
- Website: https://www.zaproxy.org [VERIFIED: S18]
- Purpose: web app security scanner (DAST/proxy). [VERIFIED: S18]
- Capabilities: scanning, community add-on marketplace, automation options. [VERIFIED: S18]
- Project types: black-box web apps/APIs, language-agnostic. [ASSUMPTION]
- Integrations/API: not verified in detail; repo shows a docker folder and Java API javadoc. [VERIFIED: S20]
- Limitations: needs a running reachable target, so not applicable to static repo/ZIP audit without sandbox deployment. [ASSUMPTION]
- Pricing: free. License: Apache-2.0. Branded "by Checkmarx" but independent OSS. [VERIFIED: S18, S20]
- Embedding: Y (Apache-2.0). Main risk is scanning arbitrary URLs from a multi-tenant SaaS (SSRF/abuse): require ownership verification, allow-lists, egress isolation. [RECOMMENDATION]
- Worth implementing: optional DAST against an ephemeral sandbox. [RECOMMENDATION]
- Do not replicate: GUI proxy workflow. [RECOMMENDATION]
- Gap: bridging static findings to targeted dynamic checks. [ASSUMPTION]

## Burp Suite
- Website: https://portswigger.net/burp [VERIFIED: S21]
- Purpose: web security testing toolkit. [VERIFIED: S21]
- Capabilities: Community (manual tools), Professional (built-in Burp Scanner), Burp AT (agentic AI), Burp Suite DAST (enterprise). [VERIFIED: S21]
- Languages/Integrations/API: not stated on page read; a CI-driven scanning solution is linked. [VERIFIED: S21]
- Pricing: no prices on page; Community free, Professional trial. Pricing page returned 404. Not publicly verified. [VERIFIED: S21]
- License: proprietary. [ASSUMPTION]
- Embedding: N.
- Worth implementing: authenticated-scan session concepts. [RECOMMENDATION]
- Do not replicate: pentester manual workflow. [RECOMMENDATION]
- Gap: little overlap with static audit. [ASSUMPTION]

## Trivy
- Website: https://trivy.dev ; repo https://github.com/aquasecurity/trivy [VERIFIED: S22]
- Purpose: all-in-one scanner. [VERIFIED: S22]
- Capabilities: targets container images, filesystems, remote Git repos, VM images, Kubernetes; finds vulnerabilities, SBOM, IaC misconfigurations, secrets, licenses. [VERIFIED: S22]
- Coverage: many Linux distros; languages C/C++, Dart, .NET, Elixir, Go, Java, Node.js, PHP, Python, Ruby, Rust, Swift, Julia; IaC ARM, CloudFormation, Docker, Helm, Kubernetes, Terraform (page was an older docs version). [VERIFIED: S23]
- Integrations/API/output formats: not verified in this pass.
- Limitations: canary builds not for production. [VERIFIED: S22] Vulnerability DB must be fetched/cached. [ASSUMPTION]
- Pricing: free. License: Apache-2.0. [VERIFIED: S22]
- Embedding: Y. Pin versions, mirror vulnerability DB. [RECOMMENDATION]
- Worth implementing: SBOM + vulnerabilities + IaC + secrets in one pass. [RECOMMENDATION]
- Gap: raw output; no triage or verification. [ASSUMPTION]

## Gitleaks
- Website: https://github.com/gitleaks/gitleaks [VERIFIED: S24]
- Purpose: secret detection. [VERIFIED: S24]
- Capabilities: git history, directory, stdin scans; JSON/CSV/JUnit/SARIF; TOML config, allowlists, baselines, decoding, archive scan. [VERIFIED: S24]
- Languages: language-agnostic. [ASSUMPTION]
- Limitations: maintenance mode; maintainer says feature complete, security patches only, focus shifting to "Betterleaks". [VERIFIED: S24]
- Pricing: free. License: MIT. API: CLI only (no service API stated). [VERIFIED: S24]
- Embedding: Y. Evaluate Betterleaks later. [RECOMMENDATION]
- Worth implementing: history scan, baseline/ignore fingerprints, secret redaction in reports. [RECOMMENDATION]
- Gap: no validity checking or rotation guidance as read. [ASSUMPTION]

## OWASP Dependency-Check
- Website: https://github.com/dependency-check/DependencyCheck [VERIFIED: S25]
- Purpose: SCA via CPE matching to CVEs. [VERIFIED: S25]
- Ecosystems: Java (Maven/Gradle/Ant), .NET (needs .NET 8), Go, Elixir, npm/pnpm/Yarn, Ruby, Rust, Sonatype OSS Index. [VERIFIED: S25]
- Limitations: NVD API key strongly recommended (updates "extremely slow" without); shared-key 403 rate limits; Java 11+; OSS Index needs token; internet required. [VERIFIED: S25]
- Integrations: CLI, Maven, Gradle, Ant, Jenkins, Docker image. [VERIFIED: S25]
- Pricing: free. License: Apache-2.0. API: CLI/plugins only. [VERIFIED: S25]
- Embedding: Y with a shared cached NVD database. [RECOMMENDATION]
- Worth implementing: suppression files. Do not replicate: CPE-only matching (prefer ecosystem advisories). [RECOMMENDATION]
- Gap: noisy results; LLM-assisted triage opportunity. [ASSUMPTION]

## Renovate
- Website: https://github.com/renovatebot/renovate [VERIFIED: S26]
- Purpose: automated dependency-update PRs. [VERIFIED: S26]
- Capabilities: 90+ package managers; age/adoption/pass-rate/merge-confidence details; private registries. [VERIFIED: S26]
- Platforms: GitHub, GitLab, Bitbucket, Azure DevOps, Gitea, Forgejo GA. [VERIFIED: S26]
- Limitations: large configuration surface. [ASSUMPTION]
- Pricing: free Community (cloud and self-hosted); Enterprise paid (amount not verified). [VERIFIED: S26]
- License: AGPL-3.0-only. [VERIFIED: S26]
- Embedding: With conditions. Unmodified separate process is lower risk; modifying and offering it as a network service triggers AGPL obligations. [ASSUMPTION; legal review]
- Worth implementing: grouping/scheduling, update-confidence signals. Do not replicate: full manager matrix. [RECOMMENDATION]
- Gap: updates are not verified against project tests/intent. [ASSUMPTION]

## Dependabot
- Docs: https://docs.github.com/en/code-security [VERIFIED: S10, S27]
- Purpose: vulnerable-dependency alerts, security updates, version updates; on all GitHub plans. [VERIFIED: S10]
- Ecosystems (visible part of truncated list): Bundler, Cargo, Composer, Go modules, Gradle, Maven, npm/pnpm/Bun, NuGet, pip family, Docker, Helm, GitHub Actions, OpenTofu, etc. [VERIFIED: S28]
- License: dependabot-core MIT per repo page; it is a library needing an entrypoint (Dependabot CLI recommended; produces diffs, not PRs); protecting against arbitrary code execution is the integrator's job. [VERIFIED: S27]
- API: via GitHub APIs. [ASSUMPTION]
- Embedding: With conditions: core reusable; hosted service is GitHub-only; sandbox required. [VERIFIED: S27; RECOMMENDATION]
- Worth implementing: security-update PRs, grouped updates. [RECOMMENDATION]
- Gap: no proof that an update preserves behavior. [ASSUMPTION]

## Checkov
- Website: https://github.com/bridgecrewio/checkov [VERIFIED: S29]
- Purpose: IaC / CI config / SCA / secrets scanning. [VERIFIED: S29]
- Frameworks: Terraform, plan, CloudFormation, SAM, Kubernetes, Helm, Kustomize, Dockerfile, Ansible, Bicep, ARM, OpenAPI, GitHub Actions, GitLab CI and more; 1000+ policies. [VERIFIED: S29]
- Output: CLI, CycloneDX, JSON, JUnit, CSV, SARIF, GitHub markdown. [VERIFIED: S29]
- Limitations: may call Prisma Cloud API for remediation links (disable with --skip-download); maintained by Prisma Cloud. [VERIFIED: S29]
- Pricing: free. License: Apache-2.0. [VERIFIED: S29]
- Embedding: Y; run offline in workers. [RECOMMENDATION]
- Worth implementing: policy IDs with guidelines, inline suppressions. [RECOMMENDATION]
- Gap: findings lack project-aware fixes. [ASSUMPTION]

## Hadolint
- Website: https://github.com/hadolint/hadolint [VERIFIED: S30]
- Purpose: Dockerfile linter, ShellCheck on RUN lines. [VERIFIED: S30]
- Output: tty, json, checkstyle, codeclimate, gitlab_codeclimate, gnu, codacy, sonarqube, sarif, junit. [VERIFIED: S30]
- Distribution: prebuilt binaries; images hadolint/hadolint and ghcr.io/hadolint/hadolint. [VERIFIED: S30]
- Limitations: non-POSIX base shells need a pragma; README rule list incomplete; config uses first file found. [VERIFIED: S30]
- Pricing: free. License: GPL-3.0. API: CLI only. [VERIFIED: S30]
- Embedding: With conditions. Invoke unmodified as a separate process, provide GPL notices/source offer; counsel review. [RECOMMENDATION]
- Gap: Dockerfile-only; Trivy and Checkov also cover Dockerfile misconfiguration. [VERIFIED: S22, S29]

---

## Sources (all accessed 2026-11-30)
- S1 https://snyk.io/plans/
- S2 https://github.com/snyk/cli
- S3 https://docs.snyk.io/snyk-api
- S4 https://semgrep.dev/pricing
- S5 https://docs.semgrep.dev/supported-languages
- S6 https://docs.semgrep.dev/licensing
- S7 https://www.sonarsource.com/plans-and-pricing/
- S8 https://github.com/SonarSource/sonarqube
- S9 https://docs.sonarsource.com/sonarqube-server/latest/server-installation/introduction/
- S10 https://docs.github.com/en/code-security/getting-started/github-security-features
- S11 https://github.com/github/codeql-action
- S12 https://github.com/pricing
- S13 https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md
- S14 https://about.gitlab.com/pricing/
- S15 https://docs.gitlab.com/ee/user/application_security/
- S16 https://docs.gitlab.com/user/application_security/sast/
- S17 https://checkmarx.com/product/checkmarx-one/
- S18 https://www.zaproxy.org/
- S19 https://www.veracode.com/products
- S20 https://github.com/zaproxy/zaproxy
- S21 https://portswigger.net/burp
- S22 https://github.com/aquasecurity/trivy
- S23 https://trivy.dev/latest/docs/coverage/
- S24 https://github.com/gitleaks/gitleaks
- S25 https://github.com/dependency-check/DependencyCheck
- S26 https://github.com/renovatebot/renovate
- S27 https://github.com/dependabot/dependabot-core
- S28 https://docs.github.com/en/code-security/dependabot/ecosystems-supported-by-dependabot/supported-ecosystems-and-repositories
- S29 https://github.com/bridgecrewio/checkov
- S30 https://github.com/hadolint/hadolint

Unverified or failed fetches: Burp pricing page (404), Checkmarx API docs (404), Veracode API docs (404), GitHub Code Security per-committer price (not shown), Snyk CLI license, GitLab platform license, API availability for Semgrep/SonarQube/GitLab/GitHub/Trivy.

## Key takeaways for our product
1. Safe embeddable core: Trivy, Checkov, Gitleaks, Dependency-Check, ZAP (Apache-2.0/MIT) as pinned containers; Hadolint (GPL-3.0) and Renovate (AGPL-3.0) only as unmodified separate processes after legal review. [RECOMMENDATION]
2. Do not embed CodeQL (terms bar hosted-service offering and private-code CI without GHAS), SonarQube commercial editions, Snyk, Checkmarx, Veracode or Burp. [VERIFIED: S13 for CodeQL]
3. Semgrep engine is usable, but Semgrep-maintained rules cannot power a competing SaaS; plan our own rule set. [VERIFIED: S6]
4. Competitors stop at detection plus (often tier-gated) AI fix suggestions; our verified-fix loop, ZIP input and transparent pricing are differentiators. [ASSUMPTION]
5. Normalise everything to SARIF/SBOM, mirror vulnerability DBs (NVD key limits), and sandbox any tool that runs package-manager code or scans URLs. [RECOMMENDATION]

---

## Appendix B

### 01b - Performance, Observability, Testing and Static-Quality Tools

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

---

## Appendix C

### 01c - AI Developer/Security Tools and LLM Provider APIs

Research date: 2026-11-30. All "accessed" dates are 2026-11-30.

Tag legend: `[V: url]` = verified on that page, accessed 2026-11-30. `[ASSUMPTION]` = inference, not stated by source. `[RECOMMENDATION]` = analyst proposal for our product. "not publicly verified" = not found on official pages in this research pass.

Method note: official docs/pricing/trust pages were fetched first. Pages were summarised by a fetch tool; where a fetch returned partial content (several large doc pages were truncated at 100k chars) that is stated. Prices change; re-verify before any commercial decision. Several vendor performance claims (false-positive reductions, fix accuracy) are marketing claims and are labelled as such.

---

## 1. Summary tables

### 1.1 Part A - AI developer / security tools

| Product | Primary purpose | Deterministic engine? | AI role | Opens PRs / fixes | Pricing model (public) | OSS? | Public API |
|---|---|---|---|---|---|---|---|
| Claude Code (+ security-guidance plugin, /security-review, Claude Security, Code Review) | Agentic coding CLI; security review of branch diffs; repo-wide AI vuln scan (beta) | Partly (per-edit regex layer in plugin); scan itself is LLM-based | Finds, reasons, patches | Patch files / Claude Code on the web; GH Action posts PR comments and can push commits | Plans from $20/mo (Pro); Claude Security beta only on Enterprise; plugin "available on all plans"; API token billing for Action | Client tool source-available/OSS parts (Action repo is public); service commercial | Yes (Claude API/Agent SDK); Claude Security API not verified |
| GitHub Copilot (Autofix, code review) | Fix suggestions for CodeQL alerts; AI PR review | Yes (CodeQL) for Autofix | Generates fix + explanation | Inline suggestions; can hand to cloud agent to open PR | Copilot Pro $10, Pro+ $39, Max $100 per user/mo (AI Credits); Autofix tied to GitHub Advanced Security terms | No (commercial) | Limited; no public Autofix API verified |
| Cursor (Bugbot) | AI IDE + automated PR reviewer | No | Reviews diffs, autofix via Cloud Agent | Autofix pushes to branch (GitHub/Origin best support) | Individual plans $0 / $8 / $30 / $100 / $200; Teams from $30/user; Bugbot usage-based | No | Bugbot dry-run API mentioned; details not verified |
| CodeRabbit | AI PR review + security scans | Not stated | Review, triage, explain, fix | One-click fixes, fix PRs | $30/$60/$90 per dev/mo (monthly), Enterprise custom; free for public repos | No | Admin APIs on Enterprise |
| Qodo | AI PR review/governance | Not stated | Multi-agent review | Review comments; agent toolbox | Free trial 14d; Pro Team $30/mo incl. 2,000 credits; Enterprise custom | PR-Agent MIT, community-maintained | CLI + MCP server |
| Snyk Code / Agent Fix (DeepCode AI Fix) | SAST + AI fix | Yes (Snyk Code static engine) | Candidate fix generation, engine re-validates | IDE fix; PR fixes not verified on this page | Free $0 (100 Code tests/mo), Team from $25/mo, Enterprise credit-based | No | Yes (Snyk API; not fetched) |
| Semgrep (Multimodal / Assistant) | SAST/SCA/secrets + AI triage and autofix | Yes (Semgrep rules) | Triage, autofix, memories | Autofix creates PR/MR | Free (10 contributors), Teams from $30/contributor/mo per product, Enterprise custom | Core engine is OSS (not re-verified on fetched page); platform commercial | Yes (not fetched) |
| Aikido | All-in-one AppSec platform w/ AI AutoFix | Yes (multiple scanners) | AI SAST, AutoFix, deep PR review | AutoFix PRs | Developer free; Basic $300/mo; Pro $600/mo; Advanced listed $600/mo (unclear); Enterprise custom | Mixed; not verified | Yes (higher limits on Advanced) |
| Endor Labs (AURI) | Dependency/reachability + agent governance + AI SAST | Yes (reachability, SCA) | AI SAST, PR review agents | Suggests fixes; remediation workflows | Not publicly verified (free trial; dev tools described as free) | No | CLI, MCP server |
| Corgea | AI-native SAST + autofix | Yes (also OSS "Sighthound" scanner) | AI SAST, auto-fix, business-logic detection | Fix PRs | Not publicly verified here (14-day trial) | Some OSS tools | MCP/CLI; REST not verified |
| ZeroPath | AI-native AppSec (SAST, SCA, secrets, IaC, DAST) | Not stated | AI SAST, autofix, PR review | Patches/PRs | Not publicly verified (demo only) | Not stated | Not verified |
| DryRun Security | Contextual PR security review | Not stated | Contextual analysis ("SecMap"), NL policies | PR comments / merge control | Not publicly verified (demo only) | No | MCP, API, agent skills |
| Socket | Dependency/supply-chain security | Yes (package analysis) | AI risk analysis, AI autofix | Patch PRs (auto PR: Enterprise) | Free; Team $25, Business $50 per dev/mo; Enterprise custom | Free for OSS projects offered | Yes (MCP server; REST not verified) |

### 1.2 Part B - LLM provider APIs (as of 2026-11-30)

| Dimension | Anthropic Claude API | OpenAI API | Google Gemini API | Ollama | vLLM |
|---|---|---|---|---|---|
| Current models cited | Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5 | gpt-6.2-astra, gpt-6.2-sol, gpt-6, gpt-5.5/5.4 family, mini/nano | Gemini 4 Carbon/Argon/Neon/Hydrogen, 3.x Flash/Pro | User-chosen open models | User-chosen open models |
| Context window | 1M tokens, 128K max output (all four current models) | gpt-6.2-sol: 1.05M context, 922K max input, 128K output (other models not fetched) | Gemini 4 models: 1M in, 64K / 1M out (page shows both); 3.x not stated on page | Default 4,096, configurable | Model/hardware dependent |
| Structured output (JSON schema) | Yes: `output_config.format` json_schema + strict tool use; no recursive schemas, no min/max length/numeric constraints | Yes: `json_schema` strict mode; function-calling strict | Yes: JSON schema; minLength/maxLength etc. silently ignored | Not verified in this pass (fetched page silent) | Yes: xgrammar/guidance backends (JSON schema, regex, EBNF, choice) |
| Tool use | Yes | Yes | Yes (combinable with structured output on Gemini 4/3) | Not verified in this pass | Yes (listed in repo) |
| Prompt caching | Explicit breakpoints; 5m (1.25x write) / 1h (2x write); reads 0.1x (0.05x on Opus 5.5 / Sonnet 5.5) | Automatic; reads 0.1x (0.05x on GPT-6.2/6.1 tiers); GPT-5.6+ has write charge | Implicit (auto) on 2.5+; explicit caching not on Gemini 4; TTL/discount rate not stated on caching page (pricing page lists cached-input prices) | n/a (local KV reuse not verified) | Prefix caching (listed) |
| Batch API | Yes, 50% off, most < 1h; 100k requests/batch; 29-day retention, not ZDR-eligible | Yes, 50% off, 24h window, 50k requests / 200MB per batch; not ZDR-eligible | Yes, 50% off (per pricing page); 2GB input file limit | No | Offline/batch inference by design (not fetched) |
| Trains on API data? | No by default; retained data never used for training without permission | No unless explicit opt-in | Paid: No. Free/unpaid: Yes (may use + human review) | Local: nothing leaves machine | Self-hosted: nothing leaves your infra |
| Retention default | Commercial default 30 days (from search summary of privacy center); conversation content "not retained by default" except Covered Models (30-day) - see 3.1 note | Up to 30 days abuse-monitoring logs | Paid: logged "for a limited period", length not stated; grounding stored 30 days | None | None |
| ZDR available | Yes, per-org by sales; excludes Batch, Files, code execution etc.; Fable/Mythos models need 30-day retention unless authorized | Yes with approval; Batch and Files not eligible | Via Vertex AI/Cloud config (caching must be disabled; abuse-monitoring exception can be requested) | n/a | n/a |
| Certifications (stated) | SOC 2 Type II, ISO 27001:2022, ISO/IEC 42001:2023; HIPAA BAA for eligible products | SOC 2 Type 2, ISO 27001:2022, 27017, 27018, 27701 | Google Cloud: ISO 27001/27017/27018/42001, SOC 1/2/3 stated for Vertex AI; Gemini API (AI Studio) scope not explicitly confirmed | n/a | n/a |
| Rate-limit model | Tiers Start/Build/Scale/Custom; RPM, ITPM, OTPM per model; cache reads do not count toward ITPM; monthly spend caps | Per-model/tier (not fetched in detail) | Tiers Free/1/2/3 by cumulative spend; RPM/TPM/RPD per project | Hardware bound | Hardware bound |
| Price examples (per 1M tokens) | Sonnet 5.5 $2 in / $10 out; Opus 5.5 $4/$20; Fable 5.2 $8/$40; Haiku 5.5 from $0.10/$0.50 | gpt-6.2-sol $2/$10; gpt-6.2-astra $8/$40; gpt-5.4-mini $0.75/$4.50; gpt-5.4-nano $0.20/$1.25 | Gemini 4 Hydrogen $1.50/$7.50; Carbon/Argon $2/$10 rising to $4/$20 on 2026-12-01; 3.5 Flash-Lite $0.30/$2.50 | Free (MIT) + hardware | Free (Apache-2.0) + hardware |

---

## 2. Part A - Product sections

### 2.1 Claude Code (Anthropic), including security review and Claude Security

- **Official website:** https://code.claude.com ; https://claude.com/product/claude-code ; Claude Security: https://claude.ai/security (per search summary) [V: https://claude.com/blog/claude-security-public-beta, accessed 2026-11-30]
- **Purpose:** Agentic coding tool; plus layered security tooling: in-session security-guidance plugin, on-demand `/security-review` of branch changes, Claude Security plugin (multi-agent repo/diff scan with independently reviewed findings and patches), PR Code Review. [V: https://code.claude.com/docs/en/security-guidance, accessed 2026-11-30]
- **Capabilities:**
  - security-guidance plugin: per-edit regex pattern check (no model call), end-of-turn background model review (up to 30 changed files/turn, max 3 consecutive), commit/push agentic review (capped 20/rolling hour); separate-context reviewer rather than self-grading; custom rules via `.claude/claude-security-guidance.md` (8 KB combined cap) and `security-patterns.yaml` (up to 50 rules). [V: https://code.claude.com/docs/en/security-guidance]
  - `/security-review` covers only changes on the current branch; deeper repo scan via Claude Security plugin. [V: same page]
  - Claude Security (hosted): scans codebases, traces data flows across files, each finding has confidence rating, severity, likely impact, reproduction steps; patch instructions open in Claude Code on the Web; export CSV/Markdown; webhooks for Slack/Jira etc.; scope by directory or branch. Public beta announced 2026-04-30 for Enterprise; Team/Max "coming soon" at that date. [V: https://claude.com/blog/claude-security-public-beta]
  - GitHub Action `anthropics/claude-code-action@v1`: @claude mentions, automation prompts, runs review skill, posts inline PR comments; supports Bedrock/Vertex/Foundry auth via OIDC. GitHub-only quick setup; GitLab via separate CI doc. [V: https://code.claude.com/docs/en/github-actions]
- **Languages:** Not restricted (LLM-based); no language list stated. [ASSUMPTION: broad coverage; quality varies]
- **Integrations:** GitHub App (broad permission set incl. Actions, Contents, PRs, Workflows read/write; custom app possible for the Action only), GitLab CI/CD, GitHub Enterprise Server, MCP, hooks/plugins. [V: https://code.claude.com/docs/en/github-actions]
- **Limitations:** Plugin layers never block writes/commits; reviewer "can miss issues"; plugin docs say treat it as one layer of defence-in-depth, not complete; review reads source only, not running service. [V: https://code.claude.com/docs/en/security-guidance] Claude Security: Opus 4.7 cyber safeguards can block high-risk requests (Cyber Verification Program for exceptions); no scan size/quota stated; GitHub/API not mentioned on launch post. [V: https://claude.com/blog/claude-security-public-beta]
- **Pricing model:** Pro $20/mo monthly ($17 annual), Max $100/mo, Team standard $25/seat monthly ($20 annual), Team premium $125 monthly, Enterprise $20/seat/mo annual with 20-seat min plus usage at API rates; Claude Security listed only on Enterprise as beta, not on Team. [V: https://claude.com/pricing] Standalone Claude Security price: not publicly verified. A search summary reports launch credits ("$25,000/mo for two months through 2026-12-31") from secondary press only - [ASSUMPTION/unconfirmed].
- **OSS / commercial:** Commercial service; `claude-code-action` and plugins live in public GitHub repos. [V: https://code.claude.com/docs/en/github-actions]
- **API availability:** Claude API and Agent SDK yes. Claude Security programmatic API: not verified (launch post says not mentioned; a secondary source says a new API arrived in October) - not publicly verified.
- **Integration feasibility:** High as an LLM backend (Claude API) and as a PR-level reviewer we can coexist with. Low as a component to embed (Claude Security is a hosted competing product).
- **Worth implementing:** Claude API provider with structured outputs + prompt caching + batch. Pattern of independent reviewer context and an additive-only custom guidance file. [RECOMMENDATION]
- **Not to replicate:** Pure LLM repo scanning as the primary detector (see 5.1 repeatability evidence). [RECOMMENDATION]
- **Gap:** Findings are LLM-originated; no stated deterministic rule layer for repo-wide scan; no verified SARIF export (launch post); enterprise-only. [V: https://claude.com/blog/claude-security-public-beta]

### 2.2 GitHub Copilot (Autofix and code review)

- **Official website:** https://github.com/features/copilot ; docs https://docs.github.com/en/code-security/code-scanning/managing-code-scanning-alerts/about-autofix-for-codeql-code-scanning
- **Purpose:** Copilot Autofix generates fix suggestions for CodeQL alerts; Copilot code review reviews PRs. [V: docs.github.com URLs above, accessed 2026-11-30]
- **Capabilities (Autofix):** Prompt built from CodeQL SARIF alert data, code around source/sink, first ~10 lines of involved files and query help; suggestion includes diff + explanation; suggestions failing internal testing are not shown; harness of 2,300+ alerts; content filter. [V: Autofix doc]
- **Capabilities (code review):** PR review in any language; agentic context gathering; effort levels Lite/Balanced/Max/Adaptive; can pass fixes to Copilot cloud agent to open a PR (public preview); custom instructions via `.github/copilot-instructions.md`, path-scoped `.instructions.md`, `AGENTS.md`; available in GitHub.com, CLI, mobile, VS Code, Visual Studio, Xcode, JetBrains, Azure DevOps. [V: https://docs.github.com/en/copilot/concepts/agents/code-review]
- **Languages (Autofix):** C#, C/C++, Go, Java/Kotlin, Swift, JS/TS, Python, Ruby, Rust, covering a subset of default and security-extended query suites. [V: Autofix doc]
- **Integrations:** GitHub-native; Azure DevOps for review. [V: code-review doc]
- **Limitations:** Non-deterministic; complex multi-file flows, subtle logic flaws and large files harder; may fail to fix or introduce new issues; dependency changes may be unsafe or fabricated; English-centric. Code review: not guaranteed to spot everything, reviews once by default, dependency files/log/SVG excluded, relies on Actions runners for agentic features, no model switching. [V: both docs]
- **Pricing model:** Copilot individual: Free $0 (no code review), Pro $10, Pro+ $39, Max $100 per user/month in "GitHub AI Credits" (1 credit = $0.01); Business/Enterprise: contact sales on that page. [V: https://github.com/features/copilot/plans] Code review per-review estimates: ~$0.25 Lite, ~$1.50 Balanced, ~$10 Max (excluding Actions minutes). [V: code-review doc] Autofix: enabled by default on CodeQL repos, does not require a Copilot subscription, governed by GitHub Advanced Security terms; a separate price was not named. [V: Autofix doc]
- **OSS / commercial:** Commercial (CodeQL queries are public, engine licensing not re-verified here).
- **API availability:** No public Autofix generation API verified.
- **Integration feasibility:** We can ingest CodeQL SARIF; Autofix is not embeddable. [ASSUMPTION]
- **Worth implementing:** Prompt-construction recipe (alert data + source/sink context + rule help text), "suppress suggestions that fail verification", custom-instructions files. [RECOMMENDATION]
- **Not to replicate:** Default-on silent suggestions without audit trail of verification evidence. [ASSUMPTION]
- **Gap:** Explicit multi-file and logic-flaw weakness; GitHub-only for Autofix; no reproducible verification report exposed to users. [V: Autofix doc limitations]

### 2.3 Cursor (including Bugbot)

- **Official website:** https://cursor.com ; Bugbot docs https://cursor.com/docs/bugbot
- **Purpose:** AI coding IDE plus Bugbot automated PR reviewer for bugs, security issues, code quality. [V: https://cursor.com/docs/bugbot, accessed 2026-11-30]
- **Capabilities:** Auto-run on PR update or on-demand comment; reads prior comments; "Fix in Cursor/Web" links; optional Autofix spawning a Cloud Agent; CI check `Cursor Bugbot` (findings default to `neutral` so merge blocking needs branch protection config); rules via BUGBOT.md and `.cursor/config/bugbot.yaml`; local `/review`. [V: Bugbot doc]
- **Languages:** not stated.
- **Integrations:** GitHub (incl. Enterprise Server), GitLab (incl. self-hosted), Bitbucket (incl. Data Center), Azure DevOps Services, Origin; Autofix new-branch/existing-branch support varies; Azure DevOps lacks Autofix. [V: Bugbot doc]
- **Limitations:** Large PRs skipped; generated files excluded; per-rule truncation (30k chars) and combined cap (100k); skips contents of credential-like files; Autofix needs storage so not available in Legacy Privacy Mode; no separate security-review product described. [V: Bugbot doc]
- **Pricing model:** Cursor pricing page (as fetched) lists individual Free, Plus $8, Premium $30, Super $100, Ultra $200, Teams from $30/user/mo, Enterprise custom; pooled usage refreshed weekly; third-party models billed at API list price; Bugbot included from Premium tier, no standalone price listed. [V: https://cursor.com/pricing] **Caveat:** the fetched pricing page referenced Grok models and "Grok" usage pooling, which is surprising; treat plan names/prices as needing manual re-verification in a browser. Bugbot billing is usage-based after a May 2026 change; legacy seat pricing documented separately. [V: https://cursor.com/docs/bugbot] Per-review rates not officially verified (forum/blogs only).
- **OSS / commercial:** Commercial.
- **API availability:** Bugbot "dry-run API" mentioned; details not verified.
- **Data/compliance:** Privacy Mode (no training when enabled); SOC 2 Type II, ISO/IEC 27001:2022, ISO/IEC 42001:2023, AIUC-1 stated; ZDR not mentioned on that page. [V: https://cursor.com/security]
- **Integration feasibility:** Competitor/peer; we interoperate by running on same PRs. Low embed feasibility.
- **Worth implementing:** CI-check conclusion semantics and an explicit "block merge" severity config; ignore config changes from PR head (read base branch config) as an anti-tampering control. [V for behaviour: Bugbot doc] [RECOMMENDATION to adopt]
- **Not to replicate:** Opaque usage-based per-review pricing (public forum complaints about price clarity - [V: search results list forum threads, not read in full] so treat as indicative only).
- **Gap:** No deterministic scanner layer; PR-diff scope, not whole-repo audit. [ASSUMPTION based on product description]

### 2.4 CodeRabbit

- **Official website:** https://www.coderabbit.ai ; docs https://docs.coderabbit.ai
- **Purpose:** AI code review and "trust layer" for agent-generated code; modules: review, triage, explain, verify (sandbox testing), secure (repo vuln/secrets/dependency scans), coding agent. [V: https://docs.coderabbit.ai/, accessed 2026-11-30]
- **Integrations:** GitHub, GitLab, Azure DevOps, Bitbucket; Jira, Linear; VS Code, Cursor, Windsurf, JetBrains; CLI works with Claude Code, Codex, Gemini etc. [V: docs]
- **Languages:** not stated in fetched content.
- **Plans:** Essentials $30/$24 (monthly/annual) per dev; Team $60/$48; Advanced $90/$72 (adds security-informed prioritisation, security merge blocking, continuous security monitoring); Enterprise contact sales (multi-org, SSO, audit logs, admin APIs, custom deployment). Review rate limits per developer per hour (5/8/10/12). Charged only for developers who open PRs. Free for public repos; 14-day trial. [V: https://www.coderabbit.ai/pricing]
- **Limitations:** Rate limits per hour per developer; 1/5/10/20 linked repos per plan; security features gated to higher tiers. [V: pricing page]
- **Data policy / SOC 2:** not found on fetched pages - not publicly verified here (check trust center). Self-hosting: docs have a section but details not retrieved.
- **OSS / commercial:** Commercial, free for public repos.
- **API:** Admin APIs on Enterprise (pricing page).
- **Feasibility:** Peer product; no embedding.
- **Worth implementing:** Seat-only-for-PR-authors billing idea; "Verify" stage (run the app) as future roadmap. [RECOMMENDATION]
- **Gap:** PR-centric; "Secure" scanning claims are marketing text without published methodology on fetched pages. [ASSUMPTION]

### 2.5 Qodo

- **Official website:** https://www.qodo.ai
- **Purpose:** AI code review and governance; PR review (Qodo Git) and review inside coding agents (Agentic Toolbox CLI/MCP). IDE plugin retired 2026-10-30. [V: https://www.qodo.ai/, accessed 2026-11-30]
- **Platforms:** GitHub (cloud/Enterprise Server), GitLab, Bitbucket (Cloud/Data Center), Azure DevOps; Gerrit on Enterprise. [V: same]
- **Languages:** "All major languages" listed (Python, Java, JS, TS, Go, C#, Swift, Kotlin, Ruby, PHP, C++). [V: same]
- **Security/compliance:** claims zero data retention ("code is analyzed and discarded"), SOC 2 Type II, BYOK (OpenAI, Anthropic, Azure OpenAI, self-hosted models), single-tenant SaaS, on-prem, air-gapped; trust center trust.qodo.ai. [V: same - vendor statements]
- **Pricing:** 14-day free trial; Pro Team $30/mo with 2,000 credits (~19 reviews), credits $0.015, expire monthly, overage up to cap; average review ~ $1.55 stated; Enterprise custom (on-prem/air-gapped, BYOK, audit logs). [V: https://www.qodo.ai/pricing/]
- **OSS:** PR-Agent is MIT-licensed, now described as a community-maintained legacy project; GitHub/GitLab/Bitbucket/Azure DevOps/Gitea; LLMs via OpenAI/Anthropic/Gemini/DeepSeek/Mistral/LiteLLM/Ollama. A `/help_docs` command disabled since v0.36.1 pending a credential-exposure fix. [V: https://github.com/qodo-ai/pr-agent]
- **API:** CLI + MCP.
- **Feasibility:** PR-Agent is a reusable OSS reference; evaluate its license and maintenance risk (community-maintained). [RECOMMENDATION]
- **Worth implementing:** BYOK + on-prem/air-gap options; credits metered by review size. [RECOMMENDATION]
- **Not to replicate:** Retiring surfaces quickly (IDE plugin) can strand customers. [ASSUMPTION]
- **Gap:** Review-focused rather than full-repo audit with deterministic scanners. [ASSUMPTION]

### 2.6 Additional products (verified to exist)

#### 2.6.1 Snyk Code / Snyk Agent Fix (formerly DeepCode AI Fix)
- **Site:** https://snyk.io ; docs https://docs.snyk.io/scan-with-snyk/snyk-code/manage-code-vulnerabilities/fix-code-vulnerabilities-automatically
- **Purpose/capabilities:** Generates fixes for Snyk Code findings. Retrieves human-written fix examples for the CWE from a database of 35,000+ pairs, an LLM proposes candidates, the static analysis engine re-checks that the vulnerability is gone and no new issues appeared; failed candidates feed errors back for retry. Median fix time under 8 s, up to 2 min. [V: Snyk doc, accessed 2026-11-30]
- **Languages:** all languages Snyk Code supports (prompt-based, not language-fine-tuned). [V]
- **Limitations:** single-file fixes only; no suggestion if benchmarks not met; availability by plan not stated on that page. [V]
- **Pricing:** Free $0 (Snyk Code 100 tests/mo, 5 projects); Team from $25/mo (1,000 tests/mo, 100 projects); Enterprise credit-based ($1 per credit; Snyk Code 1.0 credit per active contributor per day). Page does not mention AI fix limits. [V: https://snyk.io/plans/]
- **Evidence (repeatability):** Snyk VulnBench JS 1.0 (vendor benchmark): across 5 identical repetitions, 80 of 161 unmatched LLM findings appeared in only one run; Snyk Code SAST was deterministic. [V: https://snyk.io/blog/snyk-vulnbench-js-1-0-llm-security-review-repeatability/ ; https://arxiv.org/pdf/2606.15762 - read via search summary only, vendor-authored]
- **Worth implementing:** Generate-then-verify-with-engine loop (core to our design). [RECOMMENDATION]
- **Gap:** Single-file fixes; commercial; engine proprietary.

#### 2.6.2 Semgrep (Multimodal / Assistant)
- **Site:** https://semgrep.dev ; docs https://docs.semgrep.dev/semgrep-assistant/overview (renders as "Semgrep Multimodal")
- **Capabilities:** AI autotriage with explanation (also in PR/MR comments), autofix that opens PR/MR for Code and Supply Chain findings, per-project/per-rule "memories" (custom instructions), OpenAI primary with Amazon Bedrock fallback; full scans auto-analyze new Critical/High findings with High/Medium confidence; diff-aware scans analyze up to 10 new findings; AI-powered detection does not support diff-aware scans. Requires Semgrep AppSec Platform. [V: docs.semgrep.dev page, accessed 2026-11-30]
- **Languages:** same as Semgrep Code (list not on fetched page).
- **Pricing:** Free: 10 contributors/10 repos, 60 AI credits; Teams $30/contributor/mo for Code, $30 Supply Chain, $15 Secrets, 20 AI credits/dev/mo; Enterprise custom with 50 AI credits/dev/mo and custom model provider support. [V: https://semgrep.dev/pricing]
- **Data handling:** not covered on fetched page - not publicly verified here.
- **Worth implementing:** "Memories" (org-specific remediation preferences), triage with confidence thresholds. [RECOMMENDATION]
- **Gap:** AI layer tied to platform; AI credits metered per developer.

#### 2.6.3 Aikido Security
- **Site:** https://www.aikido.dev
- **Capabilities:** SCA, SAST and AI SAST, secrets, cloud, IaC, DAST, license risk on free tier; AI AutoFix (10/mo on free, unlimited on paid), PR security review, deep PR review via credits, AI pentesting (credits). [V: https://www.aikido.dev/pricing, accessed 2026-11-30]
- **Pricing:** Developer $0 (2 users, 10 repos); Basic $300/mo; Pro $600/mo; Advanced listed at $600/mo (appears inconsistent with higher limits - confirm); Enterprise tailored; annual 10% off; pentests priced separately (typical ~$4,000). Page was truncated at 100k chars. [V: same]
- **Worth implementing:** Tiered credits for expensive AI features (deep review) separate from base scanning. [RECOMMENDATION]
- **Gap:** Breadth over depth for any one language [ASSUMPTION].

#### 2.6.4 Endor Labs (AURI)
- **Site:** https://www.endorlabs.com
- **Capabilities:** AURI (agent security inventory, policy allow/block/approve for coding agents, audit trail); Develop (MCP/CLI, blocks malicious packages, verifies generated code); Review (AI PR review for architectural risk); Deploy (prebuilt triage/remediation workflows, read-only by default, approval for changes); AI SAST (dataflow across repos/PRs; claims up to 95% fewer false positives - vendor claim); SCA with reachability. [V: https://www.endorlabs.com/, accessed 2026-11-30]
- **Languages:** C/C++, Go, Java, JS, Kotlin, .NET/C#, PHP, Python, Ruby, Rust, Scala, Swift/ObjC, TypeScript, Bazel monorepos. [V]
- **Integrations:** many coding agents, GitHub/GitLab/Bitbucket/Azure DevOps, CI, registries, Jira, Slack, Vanta, Wiz. [V]
- **Pricing:** not publicly verified.
- **Worth implementing:** Reachability-based prioritisation; default read-only remediation with approvals. [RECOMMENDATION]

#### 2.6.5 Corgea
- **Site:** https://corgea.com
- **Capabilities:** AI SAST, dependency (reachability-aware), IaC/container/secrets, SBOM/licenses, attack surface mapping, AI pentest, security design review, business-logic flaw detection, auto-fix (vendor claim "+90% auto-fix accuracy", measurement method not stated). [V: https://corgea.com/, accessed 2026-11-30]
- **Integrations:** GitHub, GitLab, Azure DevOps, Bitbucket, Harness; VS Code, Cursor, VS 2022, IntelliJ; Claude Code, Copilot, Codex; MCP. SOC 2 Type II badge shown. [V]
- **Languages:** not listed. **Pricing:** 14-day Growth trial; prices not retrieved - not publicly verified here. OSS tools: Sighthound (Rust scanner), Retriever. [V]
- **Gap/Not to replicate:** Unsupported accuracy claims. [RECOMMENDATION: publish our own methodology]

#### 2.6.6 ZeroPath
- **Site:** https://zeropath.com
- **Capabilities:** AI SAST for business-logic/auth flaws, SAST autofix ("compiles, passes tests, merges cleanly" - vendor claim), PR reviews, SCA with reachability focus, secrets, IaC, DAST, container scanning, policy engine, AI-BOM. Claims 2x vulnerabilities, 75% fewer false positives (vendor claims). [V: https://zeropath.com/, accessed 2026-11-30]
- **Integrations:** GitHub, GitLab, Bitbucket, Azure DevOps Services, Gerrit; Jira, Linear, Slack. [V]
- **Languages, pricing, data policy:** not publicly verified on fetched page (demo-only).

#### 2.6.7 DryRun Security
- **Site:** https://www.dryrun.security
- **Capabilities:** Adversarial PR review (authz, business logic, prompt injection), DeepScan of repos, SecMap context graph, dependency exploit validation (vendor claim ~92% fewer dependency findings), natural-language custom code policies, secrets/IaC, severity-based merge blocking (page says 88% of customers block). [V: https://www.dryrun.security/, accessed 2026-11-30]
- **Integrations:** GitHub, GitLab; Codex, Claude Code, Cursor, Windsurf via MCP/API/skills. [V]
- **Languages, pricing, data policy:** not publicly verified.
- **Worth implementing:** Natural-language policies compiled to checks; merge-blocking severity gating. [RECOMMENDATION]

#### 2.6.8 Socket
- **Site:** https://socket.dev
- **Capabilities:** Dependency/supply-chain risk (70+ risk types), malicious-package blocking, AI-powered risk analysis (all plans), AI model scanning (Business+), reachability (Team+), MCP server, autofix (all plans), Certified Patches human-reviewed (all plans; automatic patch PRs Enterprise only); OSS scanning 20+ languages; SAST 15+ languages Enterprise only. [V: https://socket.dev/pricing, accessed 2026-11-30]
- **Pricing:** Free $0; Team $25; Business $50 per dev/mo (yearly, up to 20% off); Enterprise custom; developer = committer in last 90 days. GitHub on all plans; GitLab/Bitbucket/Azure DevOps Enterprise only. [V]
- **Worth implementing:** "Human-reviewed patch" concept for high-trust dependency fixes. [RECOMMENDATION]

Dropped: none failed verification; Cursor pricing page contents flagged for manual re-check (see 2.3).

---

## 3. Part B - LLM provider sections

### 3.1 Anthropic Claude API
- **Models and limits:** Fable 5.2 ($8 in / $40 out per MTok), Opus 5.5 ($4/$20), Sonnet 5.5 ($2/$10), Haiku 5.5 (from $0.10/$0.50). All four: 1M context, 128K max output, adaptive thinking. Retirement not sooner than Sep 22 - Nov 9, 2027 depending on model. Mythos models limited-availability via verification programmes. Batch 50% off; Batch supports up to 300k output with a beta header on several models. [V: https://platform.claude.com/docs/en/models/overview]
- **Structured output:** `output_config.format` json_schema and strict tool use on Claude 5 and 4 families. Unsupported: recursive schemas, `oneOf`, numerical and string-length constraints, `additionalProperties` other than false, external `$ref`; `minItems` only 0/1. First request incurs grammar compilation; compiled grammar cached 24 h; schema changes invalidate prompt cache; changing `output_config.format` invalidates conversation cache. [V: https://platform.claude.com/docs/en/build-with-claude/structured-outputs - first 100k of ~113k chars read]
- **Tool use:** supported on all current models. [V: models overview]
- **Prompt caching:** 5-min default, 1-hour optional; write 1.25x / 2x; read 0.1x base (0.05x Opus 5.5/Sonnet 5.5; 0.025x Fable 5.x/Mythos 5.x); min cacheable 512 tokens on 5.5 models; up to 4 breakpoints; hits need identical prefix; parallel first requests will not hit; caches isolated per org/workspace. [V: https://platform.claude.com/docs/en/build-with-claude/prompt-caching - first 100k of ~155k read]
- **Batch API:** 50% discount, most under 1 hour, up to 100,000 requests/batch; 29-day retention, not ZDR-eligible; batch RPM and queue limits by tier (e.g. Start: 200k queued requests). [V: https://platform.claude.com/docs/en/build-with-claude/batch-processing ; https://platform.claude.com/docs/en/api/rate-limits]
- **Data policy (critical for source code):**
  - Retained data never used for training without express permission; conversation content not retained by default except Covered Models which require 30-day retention. [V: https://platform.claude.com/docs/en/manage-claude/api-and-data-retention]
  - Legacy ZDR: per-organisation, via sales; prompts/responses not stored at rest after response; eligible: Messages API, structured outputs (qualified: schema cached up to 24h), prompt caching (in-memory KV for TTL), token counting, 1M context, citations. Not eligible: Batch, Files API, code execution, MCP connector, Managed Agents, Agent Skills. Fable/Mythos models are Covered Models needing 30-day retention (unless Enterprise Frontier Safeguards ZDR, in beta). Flagged content may be retained up to 2 years regardless. [V: same page]
  - Standard commercial retention of 30 days appears in a search summary of Anthropic's privacy centre; the privacy-centre page itself was not fetched - [treat as unconfirmed, re-verify].
  - HIPAA readiness available via Console BAA; do not put PHI in JSON schemas. [V: same]
- **Certifications:** SOC 2 Type II, ISO 27001:2022, ISO/IEC 42001:2023 stated; HIPAA BAA on eligible products; FedRAMP High, CSA STAR, NIST 800-171 also listed; reports via Trust Center request. [V: https://trust.anthropic.com]
- **Rate limits/pricing model:** Org tiers Start ($500/mo spend cap), Build ($1,000), Scale ($200,000), Custom; per model RPM/ITPM/OTPM, token-bucket; cache reads do not count toward ITPM; ramp limits can 429 on sharp usage growth (batch exempt); example Start tier Sonnet 5.5: 4,000 RPM, 2M ITPM, 400k OTPM; Fable 5.2 Start: 4,000 RPM, 500k ITPM, 100k OTPM. Per-workspace limits available. Evaluation tier for new orgs has lower limits. [V: https://platform.claude.com/docs/en/api/rate-limits]
- **Supply notes for cost control:** Fable 5.2 limits are 4-5x tighter than Sonnet/Opus at same tier; Fable/Mythos need 30-day retention, which conflicts with a ZDR promise to customers. [V from tables above] [RECOMMENDATION: default to Sonnet 5.5/Haiku 5.5 tiers for ZDR-promised workloads; reserve Opus 5.5 for hard triage]. Cloud routes exist (Bedrock, Google Cloud, Foundry, Claude Platform on AWS) which can give alternative capacity and different data-processor terms. [V: models overview + retention page]
- **API availability / feasibility:** Public, SDKs; high feasibility. Worth implementing as primary provider. [RECOMMENDATION]
- **Limitation:** JSON-schema subset smaller than OpenAI/Gemini in some respects; no numeric/length constraints, so validate in our code. [V]

### 3.2 OpenAI API
- **Models/prices (per 1M tokens, short context):** gpt-6.2-astra $8 in / $0.40 cached / $40 out; gpt-6.2-sol $2/$0.10/$10; gpt-6-sol $2/$0.20/$10; gpt-5.5 $5/$0.50/$30; gpt-5.4 $2.50/$0.25/$15; gpt-5.4-mini $0.75/$0.075/$4.50; gpt-5.4-nano $0.20/$0.02/$1.25. Batch = half of standard; Flex being wound down; Priority renamed "Fast mode" on 2026-07-30. [V: https://developers.openai.com/api/docs/pricing]
- **Context:** gpt-6.2-sol 1,050,000 context, 922,000 max input, 128,000 output; structured outputs, function calling, caching, batch supported. Other models not fetched. [V: https://developers.openai.com/api/docs/models/gpt-6.2-sol]
- **Structured outputs:** `json_schema` with `strict: true` in `text.format`, or function calling strict; refusals and incomplete responses must be handled; supported-schema restriction list was beyond the fetched portion (page ~153k chars, 100k read) - not verified. [V: https://developers.openai.com/api/docs/guides/structured-outputs]
- **Prompt caching:** automatic by default; 0.1x read (0.05x on GPT-6.2 Astra/Sol, 6.1 Sol/Terra); GPT-5.6+ min prefix 1,024 tokens, writes 1.25x (30 min) or 2.5x (12 h); earlier models: in_memory or 24h retention. [V: https://developers.openai.com/api/docs/guides/prompt-caching]
- **Batch:** 50% off, 24h window only, 50,000 requests / 200 MB per batch, 2,000 batches/hour; batch jobs do not count toward standard rate limits. [V: https://developers.openai.com/api/docs/guides/batch]
- **Data policy:** API data not used for training unless opted in; abuse-monitoring logs up to 30 days; ZDR and Modified Abuse Monitoring require approval; ZDR forces `store=false`; ZDR-eligible: Chat Completions, Responses, Embeddings etc.; not eligible: Files, Batches, Vector Stores, Assistants, Fine-tuning, Evals, Agents; project-level controls; data residency and EKM available. [V: https://developers.openai.com/api/docs/guides/your-data]
- **Certifications:** SOC 2 Type 2, ISO/IEC 27001:2022 (API, ChatGPT Enterprise/Edu), 27017, 27018, 27701. The 2026 SOC 2 update does not name the API; refers to a Product Compliance Status page - confirm API scope. [V: https://trust.openai.com]
- **Rate limits:** per-model tiered limits not fetched in this pass - not publicly verified here.
- **Supply notes:** flagship models priced similar to Anthropic's at the top ($8/$40) with cheap mini/nano tiers useful for bulk triage. [V: pricing page] Batch + ZDR are mutually exclusive on both Anthropic and OpenAI, so "ZDR customers" cannot use the 50% batch discount. [V: both retention pages] [RECOMMENDATION: per-tenant policy flag routes ZDR tenants to synchronous calls]

### 3.3 Google Gemini API
- **Models/prices (paid, per 1M tokens):** Gemini 4 Carbon/Argon $2 in / $10 out now, rising to $4/$20 on 2026-12-01; Neon $3/$15; Hydrogen $1.50/$7.50; 3.8 Flash $0.75/$3.75 (rises to $1.50/$7.50 on 2027-01-01); 3.5 Flash-Lite $0.30/$2.50; 3.1 Pro Preview $2/$12 (<=200k). Batch 50% off. Deprecated 2.5 Pro/Flash re-routed on 2026-12-01. Page truncated at 100k of ~118k. [V: https://aistudio.google.com/docs/pricing]
- **Context:** Gemini 4 models 1M input, output limit shown as "64K / 1M" (ambiguous on page); 3.x limits not on the page. [V: https://aistudio.google.com/docs/models]
- **Structured output:** JSON schema; supports enum, min/max, min/maxItems, prefixItems; silently ignores minLength/maxLength/uniqueItems etc.; large/deeply nested schemas can 400; combinable with built-in tools on Gemini 4/3 (preview). [V: https://aistudio.google.com/docs/structured-output]
- **Caching:** implicit caching on 2.5+ (min 4,096 tokens on Gemini 4); explicit caching not supported for Gemini 4 or the Interactions API; TTL and discount rate not on caching page. [V: https://aistudio.google.com/docs/caching] Pricing page lists cached-input prices (e.g. Gemini 4 Carbon $0.10 vs $2.00 input). [V: pricing page]
- **Data policy:** Unpaid services: Google may use inputs/outputs to improve products and human reviewers may read them ("Do not submit sensitive, confidential, or personal information"). Paid services: not used to improve products; logged "for a limited period" (duration not stated) for abuse detection; grounding with Google Search stores data 30 days. [V: https://aistudio.google.com/docs/terms] ZDR is a Vertex AI configuration (disable caching, abuse-monitoring exception, `store=false` for Interactions API, no Search grounding), per search results of Google docs; not fetched directly - verify. [https://docs.cloud.google.com/vertex-ai/generative-ai/docs/data-governance - search result only]
- **Certifications:** Google Cloud AI trust page (via search summary) cites ISO 27001/27017/27018/42001 and SOC 1/2/3; whether Gemini API via AI Studio is within SOC scope is not stated explicitly (developer-forum question). The trust page fetch returned no content. [Partially verified; treat Gemini API (AI Studio) certification coverage as not publicly verified.]
- **Rate limits:** tiers Free, 1 (billing linked), 2 ($100 cumulative + 3 days), 3 ($1,000 + 30 days); RPM/TPM/RPD per project; rolling spend limits; batch 100 concurrent jobs, 2 GB input. [V: https://aistudio.google.com/docs/rate-limits]
- **Supply notes:** Scheduled price increases on 2026-12-01 and 2027-01-01 materially change cost models; free tier must never be used for customer code. [V: pricing page + terms]
- **Feasibility/worth:** Good fallback and cheap bulk model (Flash-Lite class); require paid tier/Vertex for customer code. [RECOMMENDATION]

### 3.4 Local models: Ollama and vLLM
- **Ollama:** MIT-licensed local runner with REST API and Python/JS clients. Local runs do not send prompts to Ollama; cloud models are a separate path, can be disabled (`OLLAMA_NO_CLOUD=1`). Default context 4,096; `OLLAMA_NUM_PARALLEL` default 1 on most backends; queue 512. Structured outputs and tool calling: not confirmed from fetched pages - not publicly verified in this pass. [V: https://docs.ollama.com/faq ; https://github.com/ollama/ollama]
- **vLLM:** Apache-2.0 serving engine; OpenAI-compatible server (also Anthropic Messages API and gRPC); structured outputs via xgrammar or guidance (JSON schema, regex, choice, EBNF grammar, structural tags); prefix caching, tool calling and reasoning parsers listed. [V: https://docs.vllm.ai/en/latest/features/structured_outputs.html ; https://github.com/vllm-project/vllm]
- **Cost/supply:** no per-token fee; cost = GPU hardware/ops [ASSUMPTION]; quality depends on chosen open-weight model (not evaluated here).
- **Data policy:** data never leaves customer infrastructure when self-hosted [ASSUMPTION - follows from deployment model]. Ideal for "air-gapped / no code leaves your VPC" tier. [RECOMMENDATION]
- **Feasibility:** both expose OpenAI-compatible endpoints [V for vLLM; Ollama OpenAI compatibility not verified here], so a single OpenAI-compat adapter can cover them. [RECOMMENDATION]
- **Limitation:** open models typically weaker at complex multi-file security reasoning than frontier APIs [ASSUMPTION - not benchmarked here]; grammar-constrained decoding behaviour differs across backends (regex syntax noted in vLLM docs). [V: vLLM docs]

### 3.5 Provider-abstraction layer implications (cross-provider)
[RECOMMENDATION] Capability matrix per provider/model must be data-driven: `{json_schema_subset, strict_tools, cache_mode(explicit|implicit|auto), batch, zdr_eligible_features, min_cache_tokens, context, max_output, price_card, data_policy_tier}`.
- Schemas must be authored in the intersection subset: no recursion, no `oneOf`, avoid min/max/length constraints, `additionalProperties:false`, then validated again in our own code (Gemini silently ignores some constraints; Anthropic rejects them with 400). [V: Anthropic and Gemini structured-output pages]
- Never put customer-specific text in schema names/enums/patterns (schemas are cached up to 24h separately from content on Anthropic). [V: Anthropic retention page]
- Per-tenant data-policy flag drives routing: ZDR-tenant -> only ZDR-eligible features/models (no Batch, no Files API, no Fable/Mythos unless authorised; Gemini via Vertex with caching settings; OpenAI with approved ZDR). [V: retention pages]
- Free tiers (Gemini unpaid) are forbidden for customer code. [V: Gemini terms]

---

## 4. Cost-control notes (supply and pricing mechanics that matter)

1. Caching changes economics most: Anthropic cache reads 0.05x-0.1x and excluded from ITPM; OpenAI auto 0.05x-0.1x; Gemini implicit. Put static instructions + rule catalogue first, per-finding content last. Anthropic needs a 512-4,096 token minimum depending on model and a wait for the first response before parallel hits. [V: caching pages]
2. Batch = 50% on all three clouds but not ZDR-eligible (Anthropic, OpenAI) - decide per tenant. [V]
3. Pricing volatility: Gemini price rises dated 2026-12-01 and 2027-01-01; OpenAI Flex discontinued for new models; Cursor and Bugbot moved to usage billing in 2026 (per its docs). [V: respective pages]
4. Rate-limit throttles: Anthropic Start tier caps (spend cap $500/mo; Fable ITPM 500k) and ramp limits on sudden bulk jobs; need job queue with exponential ramp. [V: rate-limits page]
5. Tier model: Haiku 5.5 / gpt-5.4-nano / Flash-Lite for pre-filter; Sonnet 5.5 / gpt-6.2-sol for triage and fix; Opus 5.5 / Fable 5.2 only on hard cases. [RECOMMENDATION; model quality not benchmarked in this research]
6. Competitor price anchors: AI review is priced ~$30/dev/mo (CodeRabbit Essentials, Qodo Pro Team), avg ~$1.50/review; Copilot code review est. $1.50 Balanced; Semgrep Code $30/contributor; Socket $25-50/dev; Snyk Team from $25/mo. [V: pricing pages above]

---

## 5. Part C - Gaps and opportunities

### 5.1 Evidence-based gaps

| # | Gap | Evidence | Tag |
|---|---|---|---|
| G1 | LLM-only scanning is not repeatable: identical repeated runs surface different unmatched findings; deterministic SAST is stable | Snyk VulnBench JS 1.0 (vendor benchmark, small JS apps) [V: snyk.io blog / arXiv 2606.15762 via search summary]; Harness LLMScanBench report via Futurum (secondary) | Evidence plus caveat: vendor-authored |
| G2 | Fix generators are single-file or struggle with multi-file flows | Snyk: single-file only [V: Snyk doc]; Copilot Autofix: complex multi-file data flows and large files harder [V: GitHub doc] | Verified limitation |
| G3 | Suggestions can be wrong/unsafe; humans must review; dependency fixes may be fabricated | [V: GitHub Autofix doc] | Verified |
| G4 | Vendor accuracy numbers lack disclosed methodology (+90% autofix accuracy, 75% fewer FPs, up to 95% fewer FPs) | Corgea, ZeroPath, Endor Labs pages state claims without method [V pages] | Verified absence on pages |
| G5 | Claude Security is Enterprise-only beta, no verified SARIF export or public API on launch post | [V: claude.com blog; claude.com/pricing] | Verified |
| G6 | PR-diff scope dominates (Bugbot, Copilot review, CodeRabbit, Qodo); whole-repo ZIP/legacy audit with a structured, scored report is not their primary product | Product descriptions [V pages] | [ASSUMPTION: inference from positioning; not tested] |
| G7 | Merge-blocking / CI semantics vary; Bugbot findings are "neutral" by default | [V: Bugbot doc] | Verified |
| G8 | Data-retention promises are fragmented: ZDR excludes Batch/Files; some frontier models require 30-day retention; Gemini free tier trains on data | [V: Anthropic/OpenAI/Google pages] | Verified |
| G9 | Usage-based opaque pricing complaints (Bugbot) | Forum threads appear in search; not read in full | Weak evidence |
| G10 | AI inside platform scanner tied to credits/platform (Semgrep credits, Aikido credits) | [V pricing pages] | Verified |

### 5.2 Opportunities for our platform

All below are [RECOMMENDATION] unless stated.
1. **Deterministic-first pipeline:** run scanners (SAST, SCA, secrets, IaC) to produce stable finding IDs; LLM only for triage/explanation/fix, never as sole detector. Directly addresses G1. Store scanner version, rule ID, model ID, prompt hash, seed/params per finding.
2. **Verification-gated fixes with evidence:** after LLM patch, re-run the originating scanner + build + tests; show a verification report in the PR (what ran, pass/fail). Snyk does engine re-check for single files [V]; we extend to multi-file + tests (addresses G2/G3).
3. **Variance measurement:** run triage N times or at temperature-controlled settings and report agreement; flag unstable findings. [ASSUMPTION that this is feasible cost-wise with batch/caching; to be prototyped]
4. **Publish evaluation methodology** and benchmark results on public vulnerable corpora (addresses G4); avoid unmeasured accuracy claims.
5. **Whole-repo / ZIP audit report** (scored, exportable SARIF + PDF/Markdown) as the primary artefact, with PR bot as delivery (G5/G6).
6. **Tenant data-policy tiers:** (a) ZDR synchronous only, (b) standard with batch, (c) BYO-key, (d) self-hosted vLLM/Ollama air-gapped. Make the tier visible and auditable (G8). Qodo already offers BYOK/on-prem/air-gapped [V], so this is table stakes at enterprise level.
7. **Natural-language custom policies + "memories"** (DryRun, Semgrep) as org-level guidance; keep additive-only semantics like Claude's guidance file so users cannot accidentally disable core checks [V: security-guidance doc].
8. **Transparent pricing** by audit size/repo with spend cap, avoiding per-review opacity.
9. **Read config from base branch** for PR checks to prevent PR-head tampering (as Bugbot does) [V: Bugbot doc]; plus explicit merge-gate status with configurable severity.

### 5.3 Do not replicate
- LLM-only repo scan as the source of truth (G1).
- Auto-applying fixes without a visible verification record (G3).
- Marketing accuracy numbers with no method (G4).
- Reliance on a single model/provider or on beta/preview features for ZDR customers (Batch/Files/code execution are non-ZDR on Anthropic; check equivalents on others).

---

## 6. Sources (all accessed 2026-11-30)

Anthropic / Claude
- https://platform.claude.com/docs/en/models/overview
- https://platform.claude.com/docs/en/build-with-claude/structured-outputs
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- https://platform.claude.com/docs/en/build-with-claude/batch-processing
- https://platform.claude.com/docs/en/manage-claude/api-and-data-retention
- https://platform.claude.com/docs/en/api/rate-limits
- https://trust.anthropic.com
- https://code.claude.com/docs/en/security
- https://code.claude.com/docs/en/security-guidance
- https://code.claude.com/docs/en/github-actions
- https://claude.com/blog/claude-security-public-beta
- https://claude.com/pricing
OpenAI
- https://developers.openai.com/api/docs/pricing
- https://developers.openai.com/api/docs/guides/your-data
- https://developers.openai.com/api/docs/guides/structured-outputs
- https://developers.openai.com/api/docs/guides/prompt-caching
- https://developers.openai.com/api/docs/guides/batch
- https://developers.openai.com/api/docs/models/gpt-6.2-sol
- https://trust.openai.com
Google
- https://aistudio.google.com/docs/pricing
- https://aistudio.google.com/docs/terms
- https://aistudio.google.com/docs/structured-output
- https://aistudio.google.com/docs/rate-limits
- https://aistudio.google.com/docs/caching
- https://aistudio.google.com/docs/models
- https://cloud.google.com/security/compliance/ai-trust-and-transparency (fetch returned no content; claims from search summary only)
- https://docs.cloud.google.com/vertex-ai/generative-ai/docs/data-governance (search result summary only)
Local
- https://docs.ollama.com/faq
- https://github.com/ollama/ollama
- https://docs.vllm.ai/en/latest/features/structured_outputs.html
- https://github.com/vllm-project/vllm
Tools
- https://docs.github.com/en/code-security/code-scanning/managing-code-scanning-alerts/about-autofix-for-codeql-code-scanning
- https://docs.github.com/en/copilot/concepts/agents/code-review
- https://github.com/features/copilot/plans
- https://cursor.com/pricing
- https://cursor.com/docs/bugbot
- https://cursor.com/security
- https://www.coderabbit.ai/pricing
- https://docs.coderabbit.ai/
- https://www.qodo.ai/ ; https://www.qodo.ai/pricing/
- https://github.com/qodo-ai/pr-agent
- https://docs.snyk.io/scan-with-snyk/snyk-code/manage-code-vulnerabilities/fix-code-vulnerabilities-automatically
- https://snyk.io/plans/
- https://docs.semgrep.dev/semgrep-assistant/overview ; https://semgrep.dev/pricing
- https://www.aikido.dev/pricing
- https://www.endorlabs.com/
- https://corgea.com/
- https://zeropath.com/
- https://www.dryrun.security/
- https://socket.dev/pricing
Evidence (search-result level, not read in full)
- https://snyk.io/blog/snyk-vulnbench-js-1-0-llm-security-review-repeatability/
- https://arxiv.org/pdf/2606.15762
- https://arxiv.org/pdf/2610.23035
- https://futurumgroup.com/?p=96718

---

## 7. Key takeaways

1. **Provider layer:** Anthropic, OpenAI and Gemini all offer JSON-schema output, tool use, caching, 50% batch and ~1M context; the schema subsets differ, so author to the intersection and re-validate in code.
2. **Data policy is the routing key:** none train on paid API data by default (Gemini free tier does). ZDR excludes Batch/Files on Anthropic and OpenAI, and Anthropic's Fable/Mythos models require 30-day retention. Build a per-tenant policy flag that gates models and features.
3. **Cost levers:** prompt caching (reads 0.05-0.1x, excluded from Anthropic ITPM), tiered model routing, batch for non-ZDR tenants; watch dated Gemini price rises (2026-12-01, 2027-01-01).
4. **Competitive pattern:** AI review tools price ~$30/dev/mo or ~$1.50/review and focus on PR diffs; scanner-backed fixers (Snyk, Semgrep, Copilot Autofix) validate with an engine but are single-file or struggle with multi-file flows.
5. **Differentiator:** deterministic-first scanning + LLM triage + multi-file, test-verified fix PRs with published methodology and variance measurement, offered with auditable data-policy tiers (ZDR, BYOK, self-hosted).
6. **Open verification items:** Cursor pricing page content (Grok references), Anthropic standard 30-day retention (privacy-centre page not fetched), Gemini API certification scope, OpenAI rate limits and structured-schema limits, Ollama tool/structured-output support, pricing for ZeroPath/DryRun/Endor/Corgea.

---

## Appendix D

### 01d - Industry Standards and Compliance Research

Prepared 2026-11-30. All "accessed" dates are 2026-11-30.

Tag legend: **[VERIFIED: url]** = read on the official page on 2026-11-30. **[ASSUMPTION]** = background knowledge or secondary source, not confirmed on an official page. **[RECOMMENDATION]** = our design proposal. Where an official page did not state a date, that is stated explicitly and no date is invented.

Module key: 01 AppSec, 02 AuthN/Z, 03 API, 04 DB, 05 Dependencies, 06 Secrets, 07 Perf, 09 Code quality, 13 Infra, 15 Accessibility, 16 SEO/web quality, 18 Privacy, 20 AI/LLM security, 21 Prod readiness.

---

## 1. Summary table

| Standard | Current version / edition | Date | Status of evidence |
|---|---|---|---|
| OWASP Top 10 | 2025 (A01 Broken Access Control ... A10 Mishandling of Exceptional Conditions) | Exact release date not stated on official pages; press reports conflict (Nov 2025 vs Feb 2026) | [VERIFIED] edition; date unresolved |
| OWASP ASVS | 5.0.0 | 30 May 2025 | [VERIFIED] |
| OWASP WSTG | v4.2 stable; v5.0 in development | Date not stated | [VERIFIED] version |
| OWASP API Security Top 10 | 2023 (latest on official site; 2019 is the prior edition) | 2023 | [VERIFIED] |
| OWASP SAMM | v2 (no v2.1 found) | Not verified | Partly [VERIFIED] |
| CWE Top 25 | 2025 | Page last updated 15 Dec 2025 (release date not stated) | [VERIFIED] |
| NIST SSDF | SP 800-218 v1.1 (Final) ; Rev.1 / v1.2 is an Initial Public Draft | v1.1: Feb 2022. Draft: 17 Dec 2025, comments closed 30 Jan 2026 | [VERIFIED]; no final 1.2 found |
| NIST CSF | 2.0 (CSWP 29) | 26 Feb 2024 | [VERIFIED] via nist.gov news search |
| SLSA | v1.2 (Approved); Build Track and Source Track | Date not stated | [VERIFIED] version |
| WCAG | 2.2 W3C Recommendation; WCAG 3.0 is a Working Draft | 2.2: 12 Dec 2024. 3.0 WD: 10 Sep 2026 | [VERIFIED] |
| Core Web Vitals | LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1 at p75; INP replaced FID in 2024 | 2024 | [VERIFIED] |
| OpenAPI Specification | 3.2.1 and 3.2.0 listed as latest; 3.1.2 latest 3.1.x | Release dates not stated | [VERIFIED] versions |
| OAuth 2.0 | RFC 6749 / 6750 (background) | 2012 | [ASSUMPTION] |
| OAuth 2.1 | draft-ietf-oauth-v2-1-17, still an Internet-Draft | 31 Oct 2026 | [VERIFIED] |
| OAuth Security BCP | RFC 9700 (BCP 240) | January 2025 | [VERIFIED] |
| OpenID Connect | Core 1.0 incorporating errata set 2 | 15 Dec 2023 | [VERIFIED] |
| Docker best practices | Living docs, no version | n/a | [VERIFIED] |
| Kubernetes Pod Security Standards | Privileged / Baseline / Restricted; enforced by Pod Security Admission | Living docs | [VERIFIED] |
| CIS Benchmarks | Docker v1.9.0; Kubernetes v2.1.0 per Nov 2026 CIS blog (CIS product page still showed 2.0.1) | Nov 2026 update | Conflicting; verify before pinning |
| OWASP Top 10 for LLM Apps | 2025 edition (LLM01-LLM10); site also links an "LLM Top 10 for 2026" not described on the page | 2025 | [VERIFIED] 2025; 2026 unverified |
| OWASP Top 10 for Agentic Applications | 2026 edition, published 9 Dec 2025 (ASI-numbered) | 9 Dec 2025 | Secondary sources; official page not read |
| CVSS | v4.0 | Nov 2023 | [VERIFIED] |
| EPSS | Daily scores, 30-day exploitation probability; model version not stated on page | n/a | [VERIFIED] semantics |
| CISA KEV | Live catalog, 1,808 entries on access date; JSON and CSV feeds | continuous | [VERIFIED] |
| CISA SSVC | Decision outcomes Track / Track* / Attend / Act | n/a | [VERIFIED] |
| CycloneDX | 1.7 (ECMA-424 published 2025-12-10) | 1.7: 2025-10-21 | [VERIFIED] |
| SPDX | 3.0 listed; ISO/IEC 5962:2021 refers to the earlier 2.x line | Page updated 2025-08-05 | [VERIFIED] |
| OpenSSF Scorecard | 19 default checks, 0-10 score | Release version not stated | [VERIFIED] |
| SARIF | 2.1.0 (OASIS Standard, errata 01) | 27 Mar 2020; errata 28 Aug 2023 | [VERIFIED] |
| GDPR | Regulation (EU) 2016/679 | 2016 | [ASSUMPTION] (fetch failed) |
| CCPA/CPRA | Regulation package incl. cybersecurity audits, risk assessments, ADMT adopted Sept 2025; consolidated regs effective 1 Jan 2026 | Sept 2025 | [VERIFIED] partly |
| EU Cyber Resilience Act | Reporting obligations from 11 Sep 2026; main obligations from 11 Dec 2027 | see section | Secondary sources |
| SOC 2 | AICPA Trust Services Criteria; exposure drafts of proposed 2027 criteria dated 16 Nov 2026 | Nov 2026 | [VERIFIED] partly |

---

## 2. Per-standard sections

### 2.1 OWASP Top 10 (2025)
- URL: https://owasp.org/www-project-top-ten/ and https://top10.owasp.org/2025
- Version: 2025. Page states "The most current released version is the OWASP Top 10 2025." [VERIFIED: https://owasp.org/www-project-top-ten/, accessed 2026-11-30]
- Categories: A01 Broken Access Control, A02 Security Misconfiguration, A03 Software Supply Chain Failures, A04 Cryptographic Failures, A05 Injection, A06 Insecure Design, A07 Authentication Failures, A08 Software or Data Integrity Failures, A09 Security Logging and Alerting Failures, A10 Mishandling of Exceptional Conditions. [VERIFIED: https://top10.owasp.org/2025]
- Release date: not on the official pages. Secondary coverage points to Nov 2025 and one source says Feb 2026; treat the date as unresolved and cite "2025 edition". [ASSUMPTION]
- Covers: awareness-level web-app risk categories (data-informed, not a standard to certify against).
- Modules: 01 (primary), 02 (A01, A07), 05 (A03), 06/04 (A04), 13 (A02), 21 (A09, A10).
- Use: **taxonomy tag** on findings (A0x:2025), plus reporting rollups. [RECOMMENDATION] Do not use as a checklist for "compliance"; it is a risk list. Keep a mapping table so legacy 2021 tags can still be rendered for customers who ask. 

### 2.2 OWASP ASVS 5.0.0
- URL: https://asvs.owasp.org/
- Latest stable ASVS 5.0.0, published 30 May 2025. [VERIFIED: https://asvs.owasp.org/]
- Level structure (L1-L3) was not on the fetched page; confirm from the 5.0.0 document before encoding. [ASSUMPTION: levels exist as in prior versions]
- Covers: testable verification requirements across auth, session, access control, validation, crypto, API, config, etc.
- Modules: 01, 02, 03, 04, 06, 13, 18 (data protection chapters), 21.
- Use: **primary checklist / requirement taxonomy** for AppSec and AuthN/Z. Tag findings with ASVS requirement IDs (v5.0.0-x.y.z). Pin the version in every report. [RECOMMENDATION] Report "ASVS requirements with scanner evidence / without evidence / not assessable", never "ASVS compliant".

### 2.3 OWASP WSTG
- URL: https://owasp.org/www-project-web-security-testing-guide/
- Latest stable v4.2; v5.0 under development, not stable. Release date not stated. [VERIFIED: that URL]
- Covers: manual and dynamic web testing methodology.
- Modules: 01, 02, 03 (as test-case reference).
- Use: source of **test-case identifiers** (WSTG-xxx) for "Not assessed by static scan; recommend manual test" items. [RECOMMENDATION]

### 2.4 OWASP API Security Top 10 (2023)
- URL: https://owasp.org/API-Security/ (redirects to https://api-security.owasp.org/)
- Edition 2023 is the latest shown; no newer edition mentioned; 2019 is the earlier. [VERIFIED: https://api-security.owasp.org/editions/2023/en/0x00-header]
- Category list (API1-API10:2023) was not fetched here; take from the official site when implementing. Not reproduced to avoid error.
- Modules: 03 (primary), 02 (BOLA, BFLA, broken auth), 01.
- Use: taxonomy tag for Module 03. [RECOMMENDATION]

### 2.5 OWASP SAMM
- URL: https://owaspsamm.org/
- Only SAMM v2 confirmed; home page gave no version/date; a search found no v2.1. [VERIFIED partly: https://owaspsamm.org/release-notes-v2/ appeared in search; page itself not read]
- Covers: organizational software-assurance maturity (governance, design, implementation, verification, operations). Not code-scannable.
- Modules: 21 (process readiness questions only).
- Use: **out of scan scope**; optional questionnaire in a "process maturity" add-on. [RECOMMENDATION]

### 2.6 CWE and CWE Top 25 (2025)
- URL: https://cwe.mitre.org/top25/
- Latest list 2025; page "last updated 15 December 2025" (formal release date not stated; the main /top25/ page showed 29 Jan 2026 as last-updated). [VERIFIED: https://cwe.mitre.org/top25/archive/2025/2025_cwe_top25.html]
- Top 10: CWE-79 XSS, CWE-89 SQLi, CWE-352 CSRF, CWE-862 Missing Authorization, CWE-787 OOB Write, CWE-22 Path Traversal, CWE-416 UAF, CWE-125 OOB Read, CWE-78 OS Command Injection, CWE-94 Code Injection. [VERIFIED: same URL]
- Modules: 01, 02, 03, 04, 05, 06 (CWE-798 etc.), 09.
- Use: **primary finding taxonomy tag** (CWE-ID), the join key to CVE/NVD, SARIF `taxa`, and OWASP mappings. Flag Top-25 membership as a minor prioritization hint only. [RECOMMENDATION]

### 2.7 NIST SSDF
- URL: https://csrc.nist.gov/pubs/sp/800/218/final
- SP 800-218 v1.1, Final, Feb 2022 (finalized 02/03/22). [VERIFIED: https://csrc.nist.gov/pubs/sp/800/218/final]
- SP 800-218 Rev.1 (SSDF 1.2): Initial Public Draft published 17 Dec 2025, comments closed 30 Jan 2026; no final found as of a May 2026 NIST presentation that still showed a draft. [VERIFIED: https://csrc.nist.gov/pubs/sp/800/218/r1/ipd] Final status could not be confirmed; re-check https://csrc.nist.gov/projects/ssdf/publications.
- Reported changes in the draft (new PO.6 process improvement, PS.4 additions) come from a third-party blog. [ASSUMPTION]
- Covers: secure development practices (PO, PS, PW, RV groups).
- Modules: 21, 05, 06, 09, 13; also a framing for OUR customers' attestation needs (US federal supplier context via EO 14306 reference on the draft page).
- Use: **checklist / mapping layer** for the "readiness" report (which SSDF practices have code-level evidence). Evidence of practices like code review or dependency hygiene is partial only. [RECOMMENDATION]

### 2.8 NIST CSF 2.0
- URL: https://www.nist.gov/cyberframework
- CSF 2.0 (CSWP 29), released 26 Feb 2024; six functions including Govern. [VERIFIED: https://www.nist.gov/news-events/news/2024/02/nist-releases-version-20-landmark-cybersecurity-framework via search result]
- Modules: 21, 13 (high-level only).
- Use: executive-summary framing only; scanner evidence maps to a handful of Protect/Detect subcategories. [RECOMMENDATION]

### 2.9 SLSA
- URL: https://slsa.dev/spec/
- SLSA v1.2, status Approved; Build Track and Source Track. Release date not stated; level definitions not shown on fetched page. [VERIFIED: https://slsa.dev/spec/]
- Modules: 05, 13, 21.
- Use: **checklist** for CI/CD provenance signals (pinned actions, provenance attestations, protected branches, signed artifacts). A repository scan can only evidence part of build-track claims; Source Track needs platform settings we may not see. Report "indicators", not "SLSA Level N". [RECOMMENDATION]

### 2.10 WCAG 2.2 and 3.0
- URL: https://www.w3.org/TR/WCAG22/ and https://www.w3.org/TR/wcag-3.0/
- WCAG 2.2: W3C Recommendation, 12 Dec 2024. [VERIFIED: https://www.w3.org/TR/WCAG22/]
- WCAG 3.0: Working Draft dated 10 Sep 2026, not a Candidate Recommendation. [VERIFIED: https://www.w3.org/TR/wcag-3.0/]
- Modules: 15 (primary), 16.
- Use: **taxonomy tag** (SC number + level A/AA/AAA); target AA of 2.2. Do not tag against 3.0. Automated tools detect only a minority of WCAG issues; most findings are "Potential / Not assessed (manual)". [ASSUMPTION on the proportion; widely cited but not verified here]

### 2.11 Core Web Vitals
- URL: https://web.dev/articles/vitals
- Metrics: LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1, at the 75th percentile, segmented mobile/desktop. INP became stable in 2024, replacing FID. [VERIFIED: https://web.dev/articles/vitals]
- Modules: 07, 16.
- Use: **thresholds for performance findings**. Source-code scanning gives only lab/heuristic signals; field data (CrUX/RUM) is what the thresholds govern. Label code-derived items "Potential". [RECOMMENDATION]

### 2.12 OpenAPI
- URL: https://spec.openapis.org/oas/
- Published versions listed: v3.2.1, v3.2.0, v3.1.2, v3.1.1, v3.1.0, v3.0.x, v2.0. Page gave no release dates. [VERIFIED: https://spec.openapis.org/oas/]
- Modules: 03.
- Use: **input format**: parse OAS 3.0/3.1/3.2 specs to enumerate endpoints, auth schemes and schemas for spec-vs-code drift and security-scheme checks. Support 3.0.x and 3.1.x (still common) plus 3.2. [RECOMMENDATION]

### 2.13 OAuth 2.0, OAuth 2.1, BCP, OIDC
- OAuth 2.0 core: RFC 6749/6750 (2012) from background knowledge. [ASSUMPTION]
- OAuth 2.1: draft-ietf-oauth-v2-1-17, dated 31 Oct 2026, still an Internet-Draft (expires 4 May 2027). [VERIFIED: https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/] Do not cite as an RFC.
- Security BCP: RFC 9700 / BCP 240, January 2025. [VERIFIED: https://www.rfc-editor.org/info/rfc9700]
- OIDC Core 1.0 with errata set 2, 15 Dec 2023, Final. [VERIFIED: https://openid.net/specs/openid-connect-core-1_0.html]
- Modules: 02, 03.
- Use: **checklist** for Module 02 (PKCE required for public clients, no implicit/ROPC grants, exact redirect URI matching, state/nonce validation, short-lived tokens, token storage). Treat 2.1 as direction, RFC 9700 as the citable authority. [RECOMMENDATION]

### 2.14 Docker
- URL: https://docs.docker.com/build/building/best-practices/
- No versioned standard. Security-relevant practices: minimal trusted base images, multi-stage builds, digest pinning, non-root `USER`, no secrets in layers/ENV, `.dockerignore`, checksum-verified `ADD`, regular rebuilds. [VERIFIED: that URL]
- CIS Docker Benchmark v1.9.0 (supports Docker 29.x) per CIS Nov 2026 update blog. [VERIFIED via search result: https://www.cisecurity.org/insights/blog/cis-benchmarks-november-2026-update; page body not read]
- Modules: 13, 06, 05.
- Use: **checklist** for Dockerfile static rules; CIS Docker items that need a running host are "Not assessed". [RECOMMENDATION]

### 2.15 Kubernetes security
- URL: https://kubernetes.io/docs/concepts/security/pod-security-standards/
- PSS: Privileged, Baseline, Restricted (cumulative), enforced per namespace via Pod Security Admission labels (enforce/audit/warn). [VERIFIED: that URL]
- CIS Kubernetes Benchmark: sources conflict (v2.1.0 in Nov 2026 CIS blog vs 2.0.1 on product page). Pin only after checking the CIS site. [VERIFIED conflict]
- Modules: 13.
- Use: static manifest/Helm checks mapped to PSS Baseline/Restricted fields (privileged, hostPath, hostNetwork, capabilities, runAsNonRoot, seccomp). CIS node/control-plane items are runtime and out of scope for a repo scan. [RECOMMENDATION]

### 2.16 OWASP Top 10 for LLM Applications and Agentic AI
- URL: https://genai.owasp.org/llm-top-10/
- 2025 edition: LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM03 Supply Chain, LLM04 Data and Model Poisoning, LLM05 Improper Output Handling, LLM06 Excessive Agency, LLM07 System Prompt Leakage, LLM08 Vector and Embedding Weaknesses, LLM09 Misinformation, LLM10 Unbounded Consumption. [VERIFIED: https://genai.owasp.org/llm-top-10/]
- The page navigation also links "LLM Top 10 for 2026" and "Agentic Top 10 2026"; their contents were not retrievable. Check before treating 2025 as the latest.
- Agentic Applications Top 10 (2026 edition) published 9 Dec 2025 with ASI-style numbering, per search results. [ASSUMPTION: secondary sources; official resource page https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/ not read]
- Modules: 20 (primary), 06 (LLM02), 05 (LLM03), 01 (LLM05).
- Use: **taxonomy tag** for Module 20 (LLM0x:2025, ASIxx). Also applies to OUR own product because we send customer code to LLMs (prompt injection via scanned code is a first-class threat; see section 5). [RECOMMENDATION]

### 2.17 CVSS v4.0
- URL: https://www.first.org/cvss/
- v4.0 officially published, initial release Nov 2023; no numbered 4.0.x found; user guide/FAQ/examples updated since. [VERIFIED: https://www.first.org/cvss/]
- Modules: all vulnerability-type findings (01-06, 13).
- Use: **severity input**. CVSS-B (Base) from NVD/vendors for known CVEs; for first-party code findings we compute a *proposed* vector only when evidence supports each metric, and label it as such. Retain v3.1 scores when only those exist. [RECOMMENDATION]

### 2.18 EPSS
- URL: https://www.first.org/epss/
- Estimates probability a published CVE is exploited in the next 30 days; 0-1 score plus percentile, daily, generated by Empirical Security. Model version not stated on page. [VERIFIED: https://www.first.org/epss/]
- Modules: 05 (CVE-based findings only).
- Use: **prioritization input** for Module 05; not applicable to first-party code findings (no CVE). Snapshot score and date with each finding since it changes daily. [RECOMMENDATION]

### 2.19 CISA KEV and SSVC
- URL: https://www.cisa.gov/known-exploited-vulnerabilities-catalog
- KEV: authoritative list of exploited-in-the-wild CVEs, recommended as an input to prioritization; 1,808 entries on 2026-11-30; JSON, CSV, and schema feeds; entries reference BOD 26-04 (not BOD 22-01) on the page. [VERIFIED: that URL]
- SSVC: outcomes Track, Track*, Attend, Act; decision points exploitation, technical impact, automatable, mission prevalence, public well-being impact. [VERIFIED: https://www.cisa.gov/stakeholder-specific-vulnerability-categorization-ssvc]
- Modules: 05 (primary), 13.
- Use: KEV membership is a **hard escalator** (floor severity) for reachable dependency findings. SSVC is a model for the final decision tree. [RECOMMENDATION]

### 2.20 SBOM: CycloneDX and SPDX
- CycloneDX 1.7 released 2025-10-21; ECMA-424 published 2025-12-10. [VERIFIED: https://cyclonedx.org/specification/overview/]
- SPDX 3.0 listed as current document version; described as ISO/IEC 5962:2021 standard; page updated 2025-08-05, no release dates. [VERIFIED: https://spdx.dev/use/specifications/] Note: ISO 5962:2021 corresponds to the 2.x line (background). [ASSUMPTION]
- Modules: 05.
- Use: **both an input and an output**. Ingest customer SBOMs; export our own inventory as CycloneDX 1.x (primary) with SPDX optional. Mark components "declared" vs "resolved" vs "observed". [RECOMMENDATION]

### 2.21 OpenSSF Scorecard
- URL: https://github.com/ossf/scorecard
- 19 default checks across Critical/High/Medium/Low risk tiers, each 0-10, aggregated by weighted average (10/7.5/5/2.5). Release version not stated. [VERIFIED: that URL]
- Modules: 05, 13, 21.
- Use: **dependency health signal** (maintained, signed releases, branch protection) and a checklist for the customer's own repo hygiene. Signal only, never a severity on its own. [RECOMMENDATION]

### 2.22 SARIF 2.1.0
- URL: https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html
- OASIS Standard 27 Mar 2020; "Plus Errata 01" dated 28 Aug 2023; no later version seen on that page. [VERIFIED: that URL]
- Modules: all.
- Use: **import/export interchange format** (ingest third-party SAST output; export our findings with `taxa` for CWE, `rank`, `properties` for our classification and confidence). [RECOMMENDATION]

### 2.23 Privacy law touchpoints: GDPR and CCPA/CPRA
- GDPR: Regulation (EU) 2016/679. EUR-Lex fetch returned empty, so content below is background knowledge. [ASSUMPTION]
- CCPA/CPRA: CPPA lists the "CCPA Updates, Insurance, Cybersecurity Audits, Risk Assessments, and ADMT Regulations" package as adopted Sept 2025; consolidated CCPA regulations labeled effective 1 Jan 2026; specific effective dates of the audit/risk/ADMT rules not stated on the page. [VERIFIED: https://cppa.ca.gov/regulations/]
- Modules: 18.
- What a scanner CAN evidence (code-level indicators): PII-like fields in schemas and logs, third-party trackers/SDKs and cookies set before consent, missing consent hooks, absence of deletion/export endpoints, plaintext PII storage, unencrypted transport, data sent to analytics/LLM vendors, hard-coded region-agnostic retention. [RECOMMENDATION]
- What it CANNOT evidence: lawful basis, DPIA adequacy, records of processing, DPAs/contracts, actual retention in production, data-subject-request handling, cross-border transfer mechanisms, notice accuracy, whether data is actually personal data, organizational measures.
- **Caveat (must appear in every Module 18 report): code scanning never proves legal compliance; findings are technical indicators for review by qualified privacy counsel.** [RECOMMENDATION]

### 2.24 EU Cyber Resilience Act (CRA)
- Reporting obligations (Art. 14) apply from 11 Sep 2026, including to products already on the EU market; main obligations (Annex I essential requirements, vulnerability handling) apply from 11 Dec 2027. Staged reporting: early warning, notification, final report. [ASSUMPTION: law-firm and Commission-linked search results; the Commission page https://digital-strategy.ec.europa.eu/en/policies/cra-reporting was listed but not read. Single Reporting Platform status was reported inconsistently.]
- Relevance to US: (a) Customers who ship "products with digital elements" in the EU may use our output as supporting evidence for vulnerability handling and SBOM duties (SBOM requirement is part of CRA technical documentation, background). [ASSUMPTION] (b) We are a SaaS: pure SaaS is generally outside CRA scope except where remote data processing is part of a product with digital elements; whether our scanner CLI/agent, if distributed, is in scope needs legal review. [ASSUMPTION - legal question]
- Modules: 05, 21.
- Use: offer an optional "CRA readiness evidence" view (SBOM, known vulnerabilities, vulnerability disclosure policy file, update mechanism indicators), labeled as indicators. [RECOMMENDATION]

### 2.25 SOC 2
- AICPA: SOC 2 reports on controls over security, availability, processing integrity, confidentiality, privacy; exposure drafts of proposed 2027 Trust Services Criteria dated 16 Nov 2026. Type I/II distinction not on the fetched page (background: point-in-time vs period). [VERIFIED partly: https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2]
- Relevance to US: customers (enterprises) will ask for OUR SOC 2 report before sending source code; we should plan for it early. [RECOMMENDATION]
- Relevance to customers: our output can be supporting evidence for some change-management and vulnerability-management controls, not a SOC 2 assessment. We must not claim "SOC 2 compliant" for customers. [RECOMMENDATION]

---

## 3. Mapping matrix (standard x module)

P = primary mapping, S = supporting, T = tag/taxonomy use, I = input/format, - = none.

| Standard | 01 AppSec | 02 AuthN/Z | 03 API | 04 DB | 05 Deps | 06 Secrets | 07 Perf | 09 Quality | 13 Infra | 15 A11y | 16 SEO/Web | 18 Privacy | 20 AI/LLM | 21 Prod |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| OWASP Top 10 2025 | P,T | P,T | S | S | P,T (A03) | S | - | - | P,T (A02) | - | - | S | S | S |
| ASVS 5.0.0 | P | P | P | S | S | S | - | - | S | - | - | S | - | S |
| WSTG 4.2 | S | S | S | - | - | - | - | - | - | - | - | - | - | - |
| API Top 10 2023 | S | S | P,T | - | - | - | - | - | - | - | - | - | - | - |
| SAMM v2 | - | - | - | - | - | - | - | - | - | - | - | - | - | S |
| CWE Top 25 / CWE | P,T | T | T | T | T | T | - | T | S | - | - | - | T | - |
| NIST SSDF | S | - | - | - | S | S | - | S | S | - | - | - | - | P |
| NIST CSF 2.0 | - | - | - | - | - | - | - | - | S | - | - | - | - | S |
| SLSA 1.2 | - | - | - | - | P | - | - | - | P | - | - | - | - | S |
| WCAG 2.2 | - | - | - | - | - | - | - | - | - | P,T | S | - | - | - |
| Core Web Vitals | - | - | - | - | - | - | P | - | - | - | P | - | - | S |
| OpenAPI | - | - | I,P | - | - | - | - | - | - | - | - | - | - | - |
| OAuth/OIDC/RFC 9700 | - | P | P | - | - | S | - | - | - | - | - | - | - | - |
| Docker docs/CIS | - | - | - | - | S | S | - | - | P | - | - | - | - | S |
| K8s PSS/CIS | - | - | - | - | - | - | - | - | P | - | - | - | - | S |
| LLM Top 10 / Agentic | S | - | - | - | S | S | - | - | - | - | - | S | P,T | - |
| CVSS v4 | P | P | P | P | P | S | - | - | P | - | - | - | S | - |
| EPSS | - | - | - | - | P | - | - | - | S | - | - | - | - | - |
| CISA KEV / SSVC | - | - | - | - | P | - | - | - | S | - | - | - | - | S |
| CycloneDX / SPDX | - | - | - | - | P,I | - | - | - | S | - | - | - | S | S |
| OpenSSF Scorecard | - | - | - | - | S | - | - | - | S | - | - | - | - | S |
| SARIF 2.1.0 | I | I | I | I | I | I | I | I | I | I | I | I | I | I |
| GDPR / CCPA | - | - | - | S | - | S | - | - | - | - | S | P | S | S |
| EU CRA | - | - | - | - | S | - | - | - | - | - | - | - | - | S |
| SOC 2 | - | - | - | - | - | - | - | - | - | - | - | S | - | S |

---

## 4. Severity and prioritization methodology [RECOMMENDATION]

### 4.1 Principle
Severity is computed from evidence-bearing inputs by deterministic rules. An AI model may propose, explain, and draft, but **may not set or raise a severity on its own authority**.

### 4.2 Inputs
1. **Technical severity (CVSS v4.0)**: use published CVSS-B for CVE-backed findings. For first-party findings, compute a proposed vector only for metrics we can justify from code evidence; mark it "estimated". Keep Threat (E) and Environmental metrics separate from Base, per CVSS's own distinction between Base and the supplemental/threat/environmental groups. [ASSUMPTION on metric-group semantics from background knowledge; the fetched FIRST page did not describe them]
2. **Likelihood of exploitation**: EPSS probability (30-day, daily) and KEV membership (exploited in the wild). KEV is a strong signal; EPSS is a probability, not a certainty. [VERIFIED semantics: first.org/epss, cisa.gov KEV]
3. **Reachability**: is the vulnerable function/endpoint reachable from an entry point (call-graph or route analysis), is it behind authentication, is it only in test/dev code. Reachability can downgrade a dependency CVE (not-reachable) or upgrade a first-party finding (unauthenticated route).
4. **Confidence**: how strong the evidence is (see 5). Confidence gates what is shown as a "finding" and does not itself raise severity.
5. **Context/asset criticality**: customer-supplied tags (internet-facing, handles PII/payments), modeled on SSVC "mission prevalence" and "public well-being impact" decision points. [VERIFIED decision points: cisa.gov SSVC]

### 4.3 Suggested rules (starting point, to be tuned with data)
- KEV-listed and reachable -> Critical floor; KEV-listed and reachability unknown -> High floor with "verify reachability" action.
- Known CVE with EPSS above a tunable threshold and CVSS >= 7 -> raise one band; not reachable -> lower one band with the reason recorded.
- First-party injection/authz findings: severity from CVSS estimate plus route exposure; unauthenticated + confirmed -> High or Critical by impact.
- Secrets: verified-live credential -> Critical/High by privilege; unverified or test-pattern -> Potential, Low.
- Always store: the raw inputs, their timestamps, and the rule that fired, so any severity is reproducible.
- Map the result to an SSVC-style action label (Act / Attend / Track* / Track) for operational triage. [RECOMMENDATION]

### 4.4 Why AI opinion alone must not set severity
- LLMs are non-deterministic: the same finding can receive different severities across runs, which breaks reproducibility and trend reporting.
- They can hallucinate vulnerabilities, reachability, or exploit paths, and are persuasive when wrong.
- They cannot observe EPSS/KEV/real deployment context unless those are supplied as data; they have no ground truth.
- Source code under audit is untrusted input and can contain text that manipulates the model (prompt injection, LLM01:2025), so a model-set severity is attackable. [VERIFIED category: genai.owasp.org]
- Customers and auditors need an explainable, challengeable chain; "the model said so" is not one.
- Permitted AI roles: triage assist (suggest FP-candidates), de-duplication, explanation, remediation drafts, proposing CVSS metric values that a rule engine or reviewer confirms. AI output carries its own confidence field and is labelled as AI-generated.

---

## 5. Finding classification taxonomy [RECOMMENDATION]

| Class | Definition | Evidence required | Shown in headline counts? |
|---|---|---|---|
| **Confirmed** | Issue demonstrated: deterministic rule match with data-flow or config evidence, a verified secret, a dependency version matching an advisory, or a reproduced exploit/test. | Concrete evidence artifact (location, trace, advisory ID, verification result) | Yes |
| **Likely** | Strong static evidence but a link is unproven (e.g., tainted sink found, sanitizer presence ambiguous; reachability unknown). | Rule match plus partial path | Yes, separately |
| **Potential** | Heuristic or pattern-only; needs human review or runtime context (e.g., missing header that may be set at the proxy; possible a11y issue; performance smell). | Pattern match | Separate bucket, not in risk score |
| **FP-candidate** | The tool or reviewer believes it is probably a false positive (test fixture, dead code, mitigated). Kept for audit trail, suppressible with reason. | Reason recorded; reviewer ID if human-confirmed | No |
| **Not assessed** | A check that could not run (missing language support, no runtime access, unparseable files, size limits, manual-only control). Must list what and why. | Coverage log entry | N/A, shown as coverage gap |
| **Not applicable** | The control does not apply to this system (no API, no containers, no user data). Needs justification (detected by absence or declared by customer). | Detection rationale | N/A |

Rules: (1) A clean report must state coverage ("assessed X of Y checks; Z not assessed") so absence of findings is never read as assurance. (2) "Not applicable" must never be inferred silently from a failed scan. (3) Class and severity are independent fields; classification moves with evidence, severity moves with the inputs in section 4. (4) Every finding carries tags: CWE, OWASP Top 10 2025/API 2023/LLM 2025 as relevant, ASVS requirement, and standard versions used. (5) The platform's own security posture matters: we process third-party source code, so scanned content is treated as hostile (sandboxed execution, no instruction-following from repo content, LLM output validated against schema, tenant isolation, retention limits, and a clear DPA). [RECOMMENDATION]

---

## 6. Sources (all accessed 2026-11-30)

Official pages fetched:
- https://owasp.org/www-project-top-ten/
- https://top10.owasp.org/2025
- https://asvs.owasp.org/
- https://owasp.org/www-project-web-security-testing-guide/
- https://api-security.owasp.org/editions/2023/en/0x00-header
- https://owaspsamm.org/
- https://cwe.mitre.org/top25/
- https://cwe.mitre.org/top25/archive/2025/2025_cwe_top25.html
- https://genai.owasp.org/llm-top-10/
- https://slsa.dev/spec/
- https://csrc.nist.gov/pubs/sp/800/218/final
- https://csrc.nist.gov/pubs/sp/800/218/r1/ipd
- https://www.nist.gov/cyberframework
- https://www.w3.org/TR/WCAG22/
- https://www.w3.org/TR/wcag-3.0/
- https://web.dev/articles/vitals
- https://spec.openapis.org/oas/
- https://www.rfc-editor.org/info/rfc9700
- https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/
- https://openid.net/specs/openid-connect-core-1_0.html
- https://www.first.org/cvss/
- https://www.first.org/epss/
- https://www.cisa.gov/known-exploited-vulnerabilities-catalog
- https://www.cisa.gov/stakeholder-specific-vulnerability-categorization-ssvc
- https://cyclonedx.org/specification/overview/
- https://spdx.dev/use/specifications/
- https://github.com/ossf/scorecard
- https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html
- https://kubernetes.io/docs/concepts/security/pod-security-standards/
- https://docs.docker.com/build/building/best-practices/
- https://cppa.ca.gov/regulations/
- https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2

Seen only as search results (not read in full; treat as secondary):
- https://www.nist.gov/news-events/news/2024/02/nist-releases-version-20-landmark-cybersecurity-framework (CSF 2.0 date)
- https://csrc.nist.gov/projects/ssdf/publications (SSDF final-status re-check)
- https://www.cisecurity.org/insights/blog/cis-benchmarks-november-2026-update (CIS versions)
- https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/ (agentic Top 10)
- https://digital-strategy.ec.europa.eu/en/policies/cra-reporting and law-firm notes (CRA dates)

Not retrieved: EUR-Lex GDPR text (empty fetch).

---

## 7. Key takeaways

1. Use current editions: OWASP Top 10 **2025**, ASVS **5.0.0** (30 May 2025), CWE Top 25 **2025**, API Top 10 **2023**, LLM Top 10 **2025** plus Agentic 2026, CVSS **v4.0**, WCAG **2.2**, SARIF **2.1.0**. Always record the standard version on each finding.
2. Several things are drafts or unsettled: SSDF 1.2 (draft since Dec 2025, no final found), OAuth 2.1 (Internet-Draft), WCAG 3.0 (Working Draft), WSTG 5.0 (in development). Cite the stable versions (SSDF 1.1, RFC 9700, WCAG 2.2, WSTG 4.2).
3. Open items to verify before release: exact OWASP Top 10 2025 release date; whether a newer LLM Top 10 (2026) supersedes 2025; ASVS level structure; CIS Kubernetes benchmark version (2.0.1 vs 2.1.0); OpenAPI release dates; SSDF Rev.1 final status; SAMM version; CRA applicability to our SaaS (legal review).
4. Severity must be rule-derived from CVSS v4, EPSS, KEV, reachability and context, with confidence as a separate axis. AI assists but never sets severity.
5. Use the six-class taxonomy and always publish coverage ("Not assessed" / "Not applicable"); privacy, SOC 2, CRA and accessibility outputs are indicators for human review, never compliance proof.

---
