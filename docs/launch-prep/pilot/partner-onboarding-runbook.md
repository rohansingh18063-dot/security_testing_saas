# Partner onboarding runbook (founder-operated)

Status: DRAFT, 2026-12-02. Use only after gate G3 is met and the pilot agreement is signed (see pilot-term-sheet.md section 0). Steps marked **[VERIFY]** describe behaviour from the specs or code that has not been run in a browser or against a real GitHub App; check them in a dry run on a test org with synthetic code before the first partner.
Screen names follow docs/09 section 2 and 4. Where the live UI differs, fix this runbook, not the product claims.

## Roles
- Founder: operator. Never uses a partner's data for anything but support the partner asked for.
- Partner admin: the person who becomes the org owner. Only owners can run "Delete source now" (D-2026-24); the `admin` role does not exist in live data yet (D-2026-37 note), so use the owner role.

## Step 0. Pre-flight checklist (founder, before inviting anyone)
1. Pilot agreement, DPA and sub-processor list signed.
2. Feature flags confirmed OFF in the partner environment: `FEATURE_MODE_B_ENABLED`, `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED`, `FEATURE_BILLING_ENABLED`. `FEATURE_AI_ENABLED` OFF unless the partner chose `zdr_only` AI and counsel signed the vendor terms.
3. `/v1/internal/*` blocked at the proxy; Postgres and object store not public (OWNER-DECISIONS Part 1 item 3).
4. Retention policy values for this partner agreed (default source 30 days, reports 90 days).
5. A named incident contact and the partner's security contact written down.
6. Dry run completed on a synthetic fixture (fixtures/ directory), including a delete.

## Step 1. Create the organisation
1. Signup is invitation only. **[ASSUMPTION]** The founder creates or enables the partner's signup path; no public signup link exists in the pilot. **[VERIFY]** how invitation-only signup is enforced in the build; if signup is open, restrict it at the proxy or with a flag before the pilot.
2. Partner admin signs up with a work email, a long unique password (Argon2id hashing, D-2026-06).
3. Note: signup currently reveals whether an email exists (known, accepted for alpha, D-2026-06). Tell the partner.
4. Partner admin invites named users by email (member role). Do not create shared accounts.

## Step 2. Enforce MFA (manual policy in the pilot)
Org-wide enforced MFA is a Phase 7 item (staged code, unproven; D-2026-42). In the pilot MFA is **required by agreement, enrolled by each user**:
1. Each user opens Settings, Security, and enrols TOTP (authenticator app); saves recovery codes offline. **[VERIFY]** the staged /settings/security page may replace the live MFA page (known-unknowns).
2. Founder checks every user in the org shows MFA enabled **[VERIFY]** (member list or a read-only database query by the founder as operator; record the check date).
3. A user without MFA after 3 business days: ask the partner admin to remove or suspend them. Record this in the weekly notes.
4. Session idle timeout is 30 minutes (D-2026-25). Tell users.
5. Lock-out: if a user loses the device and the recovery codes, the founder verifies identity with the partner admin out of band before any reset. There is no break-glass tooling yet (D-2026-42); log every reset.

## Step 3a. Connect GitHub read-only
1. Partner org owner installs the GitHub App on the partner's GitHub organisation, selecting **only the repositories to audit**. The App requests contents:read and metadata:read only (Phase 2 has no push code; write scope is a separate decision, D-2026-38). Show the partner the permission screen and have them confirm there is no write permission.
2. In the product: Integrations, GitHub, link the installation. **[VERIFY]** installation-ownership proof must be built and tested first (OWNER-DECISIONS Part 1 item 5). If it is not, use ZIP only.
3. Create a project: pick repository, branch and commit. The audit pins the commit SHA.
4. Revocation: the partner can uninstall the App at any time in GitHub; tell them this. **[VERIFY]** real revoke webhook behaviour was only tested against a fake GitHub.
5. Rate limits and large repos: expect clone failures on very large repos; ZIP limits are provisional (100 MiB zipped, 500 MiB unpacked, 20000 files, D-2026-09). Record any rejection reason for calibration.

## Step 3b. Or upload a ZIP
1. Partner exports a clean archive of the repository (no `.git` directory needed; history checks are "not assessed" for ZIP, D-2026-15).
2. Include the lockfile (package-lock.json, pnpm-lock.yaml, yarn.lock, requirements lock, etc). Without a lockfile, dependency checks show "not assessed" and are never guessed (D-2026-18).
3. Remove anything the partner does not want scanned. The ZIP is scanned for malware (ClamAV) and unpacked only in a no-network container; hostile archives are rejected with a specific reason.
4. Upload in the New Audit wizard. Limits are shown up front.

## Step 4. Run the first audit
1. New Audit wizard: choose the source and the **Quick or Standard** profile.
2. At Plan preview read both lists with the partner: "Will run" and "Will NOT run and why". Expect modules needing Mode B or a live target to appear under "Will NOT run". That is correct for the pilot.
3. Check the data-policy line in the preview: it must say AI is off, or `zdr_only`. If it says anything else, stop and fix policy before starting.
4. Start the audit. Progress is live (SSE with polling fallback, **[VERIFY]** behind the partner's proxy).
5. Typical duration is minutes for a small repo (docs/10: Quick on 50k LOC target 10 minutes p90, provisional).

## Step 5. How to read the results (walk the partner through this on a call)
1. **Five outcomes, always distinct**: Passed, Failed, Not assessed, Not applicable, Error. "Not assessed" is not a pass.
2. **Score tile**: value plus coverage percent. A score only shows if coverage is at least 80%; otherwise it reads "n/a, insufficient coverage". Any skipped mandatory check shows "Partial assessment". 100 is impossible without full coverage. Open "How is this calculated?" to see the formula and weights (docs/09 section 3).
3. **Never read "no issues" as "secure".** The wording is "No issues found in assessed scope".
4. **Production readiness** is a verdict (Not ready, Conditionally ready, Ready based on assessed scope), never "ready" if a mandatory check failed or was not assessed.
5. **Findings**: each shows file and line, scanner, rule version, severity basis and confidence (confirmed, likely, potential). Start with Critical and High that are confirmed or likely.
6. **Hard-coded secrets may appear twice** (modules 01 and 06) until the known adapter fix; secret values are masked and never shown.
7. **Coverage page** lists what was not assessed and why (for example no lockfile, unsupported language, Mode B off).
8. **Reports**: HTML, JSON, CSV, PDF, SARIF. Each includes commit or ZIP hash, timestamp, scanner manifest, not-assessed list and a limitations section. Download links are signed and expire in 5 minutes; generate a new one if expired.
9. If AI is on: AI text carries an "AI-generated" badge, is an annotation only, and never changes severity or status.
10. Teach the partner to label each finding (true positive, false positive, unsure) in the weekly form; see accuracy-feedback-process.md.

## Step 6. How to delete data
Partner-initiated (self-service):
1. Settings, Retention, "Delete source now" for a project. Owner only; type the confirmation text exactly (D-2026-24).
2. What it removes: uploaded source objects and the snapshot for that project. **Known gap [VERIFY]:** the history bundle and file-manifest objects must also be deleted (known-unknowns, "privacy-critical"); do not tell a partner "everything is deleted" until the gap is closed and a deletion has been run and checked in the object store.
3. What it does not remove: findings and reports (they follow report retention, default 90 days), audit log entries, and backups until they expire. **[COUNSEL]** wording of backup retention.
4. Retention: set source retention days in org policy; the sweeper deletes projects whose newest source is older than the cutoff. Retention 0 ("delete when audit finishes") is not implemented.

Founder-run end of pilot (on written request):
1. Confirm the request comes from the partner admin.
2. Export reports for the partner first if wanted.
3. Delete all sources, then reports, then the org's `tenants/{orgId}/` object prefix (D-2026-10), then users and the org. **[VERIFY]** whole-org deletion is a requirement in D-2026-10; confirm it exists or perform it as a documented manual procedure.
4. Verify in the object store that the prefix is empty; record date and method.
5. Send the partner a written confirmation stating what was deleted and the backup expiry date.

## Step 7. Week-1 close-out
1. Hold a 30-minute walkthrough of the first results.
2. Agree which repositories are in scope next.
3. Send the first weekly feedback form (weekly-feedback-template.md).
4. File any product bug the partner found with its audit id (no source in the ticket).
