# 01a - Security and Dependency Tools (competitor / building-block research)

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
