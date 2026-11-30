# 01d - Industry Standards and Compliance Research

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
