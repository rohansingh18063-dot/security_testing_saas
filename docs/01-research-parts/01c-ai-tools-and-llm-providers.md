# 01c - AI Developer/Security Tools and LLM Provider APIs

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
