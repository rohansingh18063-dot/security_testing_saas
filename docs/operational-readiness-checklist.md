# Operational readiness checklist (docs/11 section 11)

Gate G3 applies before the first design partner. Items marked "extend for G6" must be widened before general availability.
This list does not say the product is ready. It says, item by item, what is true today.

How to read the status column:

- **Not done**: no record of it exists in the repository.
- **Partly**: something exists, named in the notes; the item itself is not finished.
- **Built, not proven**: the code or document exists but has never been exercised in a real environment.
- **Done**: only used when there is a dated record. Nothing in this file is Done yet.

Written 2026-12-01 against the repository as read by the author of the 7d staging work. Items that other Phase 3-7 builders are
staging (kill switches, sandbox, live scans) are NOT merged or run, so they cannot count. Re-check every row against `docs/HANDOFF.md`
before relying on it. Owner of every row is the product owner unless a role is named; assign real names before G3.

## A. The nine items in docs/11 section 11

| # | Item | Status | What exists | What is missing (the next step) | Evidence to file |
|---|---|---|---|---|---|
| 1 | Sandbox pool independently attacked; findings remediated | **Not done** | Ingest sandbox with hostile-ZIP corpus tests (`tests/ingestion-corpus`); Phase 1 security review (`docs/security-review-phase1.md`) and an external review brief (`docs/external-review-brief.md`) are written. | An independent sandbox escape test by someone who did not build it (gate G4). Required before any customer code runs (Mode B). Fix and re-test the findings. | Test report; remediation tickets closed (SOC 2 control SD-01). |
| 2 | Tenant-isolation matrix green in CI for 30 days | **Partly** | `tenant-isolation` CI job runs the cross-tenant matrix against Postgres 16 (`.github/workflows/ci.yml`). Each new table must add a case (PR template). | CI has no 30-day history because the repository has not been running in a hosted CI. Add matrix cases for the 0034 tables (`support_access_*`). Start the 30-day clock. | CI run history export (control AC-04). |
| 3 | Restore test completed with evidence | **Not done** | Nothing. No backup job or restore record was found. | Choose hosting, enable database and object-store backups, restore into a clean environment, record the date, duration and checks done. | Restore test record (controls BR-01, BR-02). |
| 4 | Kill switches exercised | **Not done** | Live-scan kill switch and caps are being built by another Phase 5 builder (staged, not merged). Worker-queue pause is not built. | Merge, then exercise each switch in a staging run and record it. Add a switch for pausing the audit queue. | Dated exercise log per switch. |
| 5 | Incident runbooks + on-call tested via tabletop | **Not done** | Public status page and manual incident posting (this phase, staged). | Write runbooks (suspected data exposure, scanner sandbox escape, leaked worker token, GitHub App key compromise, LLM provider incident). Name an on-call person. Run one tabletop and write down what broke. | Runbooks; tabletop notes (controls IR-01, IR-02, LM-02). |
| 6 | Legal: ToS, DPA, sub-processor list, license review, incident-notification duties | **Not done** | Licence classification exists as "informational, not legal advice" (D-2026-20). Retention and deletion wording is flagged as needing legal input (D-2026-24). The EU Cyber Resilience Act question is open (OWNER-DECISIONS item 7). | A lawyer: terms of service, data processing agreement, sub-processor list (cloud, LLM providers, GitHub), the CRA answer, breach-notification duties per region. Nothing here is legal advice. | Signed documents; sub-processor list (control VM-01). |
| 7 | Accuracy report + limitations published | **Partly** | Phase 1 baselines exist in `docs/accuracy/` (Secrets 9/9 and Dependencies 9/9 on the fixture set; the AppSec gate FAILED at precision 0.67; module 13 has no baseline). A public methodology page with limitations is built here (staged). | Fix the AppSec adapter and re-measure; add a module 13 baseline; publish a report and set `NEXT_PUBLIC_ACCURACY_REPORT_URL`. Until then the page says the report is not published. | Published report URL. |
| 8 | Vendor/LLM terms and pricing re-verified (docs/08 section 8) | **Not done** | Gateway code is staged by Phase 3a with provider terms unverified. | Read the current terms and pricing of each LLM provider you will enable; record the date, the data-retention and training terms, and whether zero data retention is available. Do this before turning `FEATURE_AI_ENABLED` on for anyone. | Dated vendor review (control VM-01). |
| 9 | Status page and security contact live | **Built, not proven** | Public `/status` page and its API are staged here; staff can post incidents by hand. `SECURITY.md` says "TODO: add a contact address before the alpha". | Deploy the page on a host that is separate from the app (a status page that goes down with the app is of little use); set a real security mailbox in `SECURITY.md` and a `security.txt`; post one test incident and resolve it. | Screenshot of a posted and resolved test incident; the contact address. |

## B. Design-partner additions (owner decision 2026-11-30)

| Item | Status | Notes |
|---|---|---|
| Pilot agreement and DPA signed | **Not done** | Needs counsel. |
| Per-partner tenant policy set to `zdr_only` (or AI off) | **Built, not proven** | The policy tiers are staged by Phase 3a. The safe default is `FEATURE_AI_ENABLED=false`; keep it. |
| Mode B, live scans and remediation flags off by default | **Built, not proven** | All five flags default to false in the staged env schema. Confirm in the deployed environment, not just in code. |
| Security questionnaire pack ready | **Not done** | The SOC 2 readiness catalogue (`docs/soc2-readiness.md`) can seed answers, but must not be sent as a compliance claim. |
| Partner-specific incident contacts | **Not done** | Collect a named technical and a named legal contact per partner. |
| Data deleted on exit with a deletion record | **Partly** | "Delete source now" and a retention sweep exist for source objects. History-bundle deletion is not built and backups keep copies (D-2026-24). Do not promise full deletion until this is closed. |

## C. Additions for G6 (before general availability)

| Item | Status | Notes |
|---|---|---|
| Independent penetration test, findings closed | **Not done** | Control SD-01. |
| SOC 2 readiness gap list reviewed with an auditor | **Not done** | The tooling generates a list from recorded evidence. No evidence has been recorded yet, so every control reads "no evidence". |
| Support access exercised end to end | **Built, not proven** | Grant, use, deny, expire and revoke are covered by written tests that have not been run. Run the DB-level cases listed in `support-access.service.spec.ts`. |
| Access review of staff and production access | **Not done** | Control AC-02. |
| Staff token process: generation, storage, rotation | **Not done** | `STAFF_API_TOKENS` holds hashes only. Define who creates tokens and how often they rotate. |
| Hosting, region, backups, TLS, network rules (`/v1/internal/*` and `/v1/staff/*` blocked at the proxy) | **Not done** | OWNER-DECISIONS item 3: hosting is undecided. |
| SLA offered to customers | **Not done** | docs/11 open item 4: derive it from measured history; there is none yet. |

## D. Rules for updating this file

1. Change a status only with a dated link to the evidence. "We think it is fine" is not evidence.
2. Never move an item to Done because a test was written. It moves when the test has been run in the target environment.
3. Do not copy this table into customer material. It is an internal list and some rows are unfinished by design.
