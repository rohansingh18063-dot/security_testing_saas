# Threat model summary

Date written: 2026-12-02. Source: docs/05 (design-stage threat model, dated 2026-11-30). Evidence IDs (E-nn) are in evidence-index.md.

Honest limits, stated first:
- docs/05 is a design-stage model. It has not been reviewed by an independent security engineer. It does not claim completeness.
- No penetration test, no independent sandbox escape test and no external review has happened. The external review brief (E-11) is a draft; nothing is booked.
- Local test passes show that the code does what we wrote. They do not show that it resists a skilled attacker.
- Controls marked "off" are built but disabled, so they protect nothing until their gate passes.

Status words: Tested locally = implemented and exercised by tests or runs on the developer machine. Code only = written, not run. Not built = does not exist. Design = decided in docs, no code or environment yet.

## Assets and adversaries (docs/05 sections 1 and 2)

Crown jewels: customer source and snapshots; GitHub App key and tokens; LLM and KMS keys; findings and secret evidence; credentials, sessions, MFA seeds; integrity of scan results.
Adversaries: malicious tenant; malicious repo author (prompt injection, scanner exploits); external attacker; abuser of live scans; compromised dependency or scanner image; insider; LLM provider exposure.

## Top threats and controls

| ID | Threat | Controls in the build | State | Evidence |
|---|---|---|---|---|
| T06 | Cross-tenant data access (the worst case) | Postgres RLS ENABLE + FORCE on every `org_id` table with USING and WITH CHECK on a transaction-local setting; app DB role is not superuser, not BYPASSRLS, owns no tables; org taken from session or job token only; wrong-org resources return 404; server-built object keys; CI matrix test for each tenant table | Tested locally: 955 isolation tests pass on Postgres 16 with migrations 0001-0020; end-to-end foreign-org requests returned 404. Phase 3-7 tables (0021-0034): test run pending, UNVERIFIED. Not yet run in hosted CI; no 30-day history | E-06, E-08, E-10 sections 2 |
| T01, T02 | Zip bomb, path traversal, symlinks in uploads | Streaming extraction with byte, ratio, file-count, depth and nested limits; reject `..`, absolute, drive paths, NUL, links, devices; CRC check; Windows reserved names; sandbox with no network, read-only root, non-root | Tested locally: 56/56 corpus; real container probe by hand (no network, read-only, uid 65532). Not automated: egress probe and kill-on-timeout inside a running container. Linux not tested | E-05 |
| T03 | Malware in upload | ClamAV scan required before snapshot is usable; scan error fails closed | Tested locally (EICAR detected in container; on this host Defender deletes EICAR on host paths so the file ends as `error`, which is still fail closed) | E-05 |
| T04 | Scanner exploitation by crafted source | Scanner containers: no network, read-only root and workspace, caps dropped, resource limits, no secrets in env, timeouts map to `error`; Semgrep rules only from server-configured directory | Argument builder and its test assert flags (tested locally). Hardened runs worked on Docker Desktop. Not a seccomp or gVisor-class sandbox in Phase 1; no escape test | E-05, E-04 |
| T05 | Malicious code in Mode B build and tests | gVisor sandbox design, four-condition gate (flag, G4 report reference, org opt-in, acknowledgement), append-only run records | Code only. Flag OFF. Gate G4 NOT MET: needs an independent escape test. Never to be run outside our own fixtures | E-13 (sandbox-gate-G4.md) |
| T07 | Prompt injection steering AI | Fixed hardened preamble, random delimiters around customer text, no tools, strict schema, reply rejected if it contains severity or status keys, injection signals logged but never change results | Code only (AI OFF). Unit tests written; never run against a real model. Red-team corpus measurement not done | E-13 (llm-gateway.md) |
| T09 | Source or secrets leaked to an LLM vendor | Default tier `zdr_only`; per-org opt-in; allow-listed providers per tier; redaction then re-scan then block; no silent fallback to weaker tier; no free or consumer keys | Code only (AI OFF). No vendor contract exists in the repo (UNVERIFIED). Redaction is heuristic and can miss formats | E-13 |
| T14 | Secret evidence leakage (reports, logs, LLM) | Four masking layers: gitleaks `--redact`, adapter drops raw text, API re-masks, DB CHECK constraint; reports and CSV use masked data only; log policy | Tested locally: no fixture secret found in any API response, report or scan output in end-to-end runs; history scan finds a deleted secret with no secret text in output | E-08, E-10 section 3 |
| T12 | Account takeover | Argon2id; same message for unknown email and wrong password; login throttle 5 per 15 min via Redis; session cookie HttpOnly, hashed server-side, idle timeout; TOTP MFA with replay block and recovery codes; CSRF guard global | Unit and end-to-end tested for login, logout, CSRF 403. TOTP RFC 6238 vectors pass. Not tested: brute-force sequence against real Redis, fail-open when Redis is down, a real browser. Enforced org MFA and OIDC SSO are code only | E-07, E-08, E-10 sections 6, 7 |
| T10 | GitHub App key or token theft, over-scope | Read-only default; short-lived installation tokens fetched by the control plane; write only on opt-in; write flow creates a new branch only, never merges | Read path tested against a fake GitHub only. Not tested with a real App. Token visible in `docker inspect` on the local clone container. Write path code only, OFF | E-09, E-04, E-13 |
| T16 | Result tampering ("fake passed") | Per-job signed tokens bound to one audit; schema validation; module state guard; missing or failed result is `error`, not `passed`; "verified resolved" only with evidence | Tested locally in unit tests and end-to-end. Fault-injection suite not present | E-07, E-08 |
| T11 | Web vulnerabilities in our own app | Helmet on API; strict CSP with nonce in web middleware; bound SQL parameters; closed allowlists for dynamic SQL; HTML report with escaping and no script; CSV formula protection | CSP checked statically only; not in a real browser. Our product has not yet audited itself in CI (dogfood never ran). No external pen test | E-10, E-03 |
| T17 | Insider access to customer code | Staff support access is customer-granted, scoped, time-limited, logged and visible to the customer | Code only. Staff identity is a token with no MFA (D-2026-45 open decision). No production exists | E-14 |
| T18 | Retention and deletion failure | Org retention policy; owner-only typed-name deletion; worker deletes server-derived keys; completion believed only if no row remains undeleted | Partly tested: deletion worker ran and logged. Actual object removal and sweeper not verified; history bundle and manifest deletion not implemented; sweeper not scheduled; backups do not exist | E-03, E-15 |
| T13 | Live-scan abuse | Domain verification, attestation, caps, private and metadata range blocking, kill switches, audit trail | Code only. Flag OFF. Gate G5 NOT MET; legal review not done | E-13 |
| T15 | Compromised scanner image or dependency | Pinned image tags, scanner manifest, own dependency scanning planned | Partial: tags pinned; digests recorded but not yet in FROM lines; no signing, no SBOM or provenance for our own artifacts; quality image has no lockfile; CI not run | E-04, E-16 |
| T19 | Cost abuse and DoS | Size limits; per-org LLM budgets; SSE caps | Partial. Plan quotas and per-tenant concurrency limits: UNVERIFIED. No load test | E-17 |
| T08 | Malicious AI-generated patch | Human approval, diff shown, no auto-merge, new branch only, dependency changes flagged | Code only, OFF, gate G4 NOT MET | E-13 |
| T20 | License exposure from embedded tools | Scanners run as separate container processes; own rules | Counsel review not done | E-12 |

## Residual risks we are not hiding

1. Sandbox escape cannot be excluded. Customer code is not executed in the beta configuration (Mode B off), but scanners still parse hostile input in Docker containers with a shared kernel on the local setup.
2. Scanners and AI have false negatives; the product does not claim complete detection. Current baseline: Secrets 9/9 and Dependencies 9/9 on our fixtures; the AppSec precision gate now passes on vuln-next-blog (1.00) after the JWT rule narrowing (docs/test-run/semgrep-jwt-narrow.md; overall figure not recomputed); module 13 has no baseline. Fixtures are our own and small.
3. Sending code to a third-party model is a risk reduced by tiers, not removed.
4. Internal endpoints: `/v1/internal/*` accepts large bodies before the token check and must be blocked at the network edge at deploy time.
5. GitHub installation ownership proof is missing. Today the first org to link an installation wins. This blocks real customers on GitHub; ZIP-only partners are not affected by it.
6. No production environment, backup, restore test, on-call, incident runbook or tabletop exists (E-12).

## Verification still required before G3 (docs/12 section 2a)

Independent review of ingestion and isolation closed; threat-model review by an independent engineer; DPA and sub-processor list signed off by counsel; hosted CI history; restore test; kill-switch exercises. None is done today.
