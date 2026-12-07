# Partner FAQ (honest answers)

Status: DRAFT, 2026-12-02, for sharing with design partners once counsel has read it. Every answer states what is and is not true at the time of writing. Update the date and the "Verified" notes before each share. No compliance or readiness claims are made here.

## What is this product, in one paragraph?
A code audit service. You give it a repository (read-only) or a ZIP, and it runs a fixed set of scanners and rules over the source and reports findings, what it could not check, and a coverage-aware score. In the pilot it only reads your code. It does not run it, change it, or touch your running systems.

## Enterprise controls

**Do you support SSO?** Not yet. Single sign-on (OIDC) is a Phase 7 item. Code for it exists but has never been tested against a real identity provider. Partners who need SSO before starting are out of scope for this beta.

**Do you enforce MFA?** Users can enrol TOTP authenticator apps today. Organisation-wide enforcement is not available yet (Phase 7). In the pilot, MFA for every user is a written requirement and we check enrolment manually.

**Per-tenant encryption keys? BYOK?** No. Today your data is isolated by database row-level security and per-tenant storage prefixes, not by a key of your own. Per-tenant keys and bring-your-own-key are Phase 7 and the design is not final (key service vendor undecided).

**Self-hosted or customer-chosen LLM?** No. In the pilot AI is either off or limited to providers with a recorded zero-data-retention contract. Self-hosted and BYOK model options are Phase 7.

**Data residency?** Not guaranteed. We will tell you the hosting region in the agreement. A residency setting exists only as a record and is not a promise that data stays in a region.

**SOC 2?** We do not have a SOC 2 report and are not in an audit period. We are preparing readiness work only. We will not call the product compliant or certified.

**Penetration test?** No external pen test yet. An independent review of the upload and isolation design is a condition of the pilot starting (gate G3). A full pen test must be closed before general availability.

**Uptime SLA?** None. The service is run by one person on best effort during business hours.

## Your data

**Does AI see our code?** Not unless you choose it. Default for the pilot is AI off. If you opt in, only providers with a zero-data-retention contract may receive code, secret values are redacted before sending, and AI output is a labelled annotation that can never change a finding's severity or status. The AI connection is not live-tested against a real vendor yet.

**Can you run our code or open pull requests?** Not in the pilot. Running code (Mode B), fix pull requests and scans of live systems are switched off until separate safety gates are passed and you opt in individually.

**How is access limited?** GitHub: a read-only App on the repositories you pick. ZIP: scanned for malware and unpacked in a container with no network. Your data is separated by tenant in the database and storage (test evidence: 955 isolation checks and a 56-case hostile-archive suite passed; not yet reviewed by an outside party).

**Can you see our source?** By design, support staff access only when you grant it. As the sole operator, the founder has technical access to the infrastructure; this is stated in the agreement and access is logged where the product supports it. [CONFIRM with counsel and before first partner.]

**Deleting data?** You can delete source on demand (owner only). Default retention is 30 days for source, 90 for reports. Limitations: findings and reports follow their own retention, backups keep copies until they expire, and one known gap (deleting the history bundle and manifest copies) must be closed before the pilot starts. We will confirm deletion in writing with exact scope.

**Are secrets in our code exposed?** The product is built so a secret value is never stored, logged or shown; findings show location and type with the value masked. This is tested against fixtures, not proven for all secret formats.

## What the score means

**What does a score mean?** It summarises the findings from the checks that actually ran, weighted by severity and confidence, shown together with coverage. The formula and weights are visible in the app and stored with each report so old reports are reproducible.

**What it does not mean:**
- It is not a statement that the code is secure, compliant, or ready for production.
- A high score with low coverage is hidden. Below 80% coverage the score reads "n/a, insufficient coverage".
- A score of 100 is impossible unless every planned check ran, including all mandatory ones.
- "Not assessed" is not a pass, and an unsupported language is not a clean language.
- Weights and the 80% threshold are judgement calls, initial and tunable.
- Comparisons between different projects or languages are weak.

**Production readiness?** A verdict (Not ready, Conditionally ready, Ready based on assessed scope). It is never "ready" if a mandatory check failed or was not assessed.

## Accuracy and limitations (plain numbers, first run on 2026-12-01)

Measured on our own synthetic test applications, not on real-world code:
- Secrets: 9 of 9 planted secrets found, no false positives.
- Dependencies: 9 of 9 vulnerable packages found, no false positives (results move with the vulnerability database date; fixtures use hand-written lockfiles).
- Application security (JS/TS, Python): 13 of 14 planted issues found, precision 0.81 overall. One fixture (a blog app) missed our 0.8 per-fixture precision gate (0.67), mostly because hard-coded secrets are reported twice. One access-control flaw was missed, because "route has no authorisation check" cannot be decided by pattern.
- Infrastructure (Docker, Terraform and similar): no accuracy baseline yet.
- Several newer modules (auth, API, database, error handling, AI/LLM security, and others) are deterministic rule sets that were written but whose accuracy has not been measured. Treat their findings as leads.

Limitations to expect:
- Languages: JavaScript/TypeScript and Python first. Other languages get line counts only.
- Dependency checks need a lockfile. ZIP uploads cannot check git history.
- Static analysis only: no running code, so performance and runtime behaviour are estimates or "not measured".
- Business logic, privacy and backup modules need human evidence and never pass automatically.
- False positives and false negatives will occur. Reports always contain a limitations section; read it.
- Incremental scans are not available; every scan is a full scan.
- Licence classification is informational, not legal advice.
- Tested on a Windows development machine with synthetic data; no Linux production run, real GitHub App run, or real-browser test had been completed when this was written. [UPDATE this line as those close.]
- The product name, public pages and detection-methodology page are not final.

## Process

**What do you want from us?** Weekly feedback, labelled findings (true or false positive), notes on what was confusing, and an honest view on whether it would earn a place in your process. See weekly-feedback-template.md.

**What happens to what we report?** True misses and false positives become synthetic test cases (never your code) that the product must pass in future releases. See accuracy-feedback-process.md.

**What happens at the end?** You can export your reports and ask for deletion. If both sides want to continue, you are offered conversion to a paid agreement after general availability; no price is committed during the pilot.
