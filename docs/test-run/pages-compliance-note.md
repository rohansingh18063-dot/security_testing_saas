# Compliance page: progress note (2026-12-07)

Built /settings/compliance as a text-only readiness page. No customer-session compliance API exists: every route in apps/api/src/compliance/staff.controller.ts needs x-staff-token, so the page calls no endpoint. It renders the static control catalogue from @audit/shared with every control "Not assessed", links to evidence the owner can already collect (audit log CSV, support access log, retention, roles, MFA), and states it is NOT SOC 2 attested.

Progress:
- (1) tsc --noEmit: clean.
- (2) vitest: 11 new tests pass; whole web suite 699 passed / 49 files (baseline 688).
- (3) check-no-inline-styles: OK.
- (4) lint: 0 errors, 18 pre-existing warnings (a first run had 2 aria-role errors in my test, fixed).
- (5) pnpm --filter @audit/web build: OK.

Edits outside owned folders: ModuleTheme.ts settings sublink "Compliance readiness" and one stale comment. ENTERPRISE_LINKS not changed (an existing test asserts it has 9 entries and no compliance link). Settings hub card not added (settings/page.tsx not mine).

API gaps:
- No customer endpoint for control catalogue, evidence list or gap assessment (staff token only).
- No owner evidence add endpoint (staff POST only).
- No readiness report download (staff GET assessment only).
- Staff assessment is operator-wide, not per organisation.
- No owner-only actions possible; role gating test asserts none are offered.
