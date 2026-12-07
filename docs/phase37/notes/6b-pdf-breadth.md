# Integration note: 6b-pdf-breadth (Phase 6: PDF reports and T2 breadth)

Status: built, nothing run. Staged under `phase37/`; copy each path to the same path in the repo.

## 1. Files to copy (same relative path)

- `apps/api/src/reports-pdf/**` (module, controller, service, renderer, writer, keys, DESIGN.md, 2 specs)
- `apps/api/db/migrations/0030_report_pdf.sql`
- `packages/shared/src/reports-pdf.ts`
- `rules/semgrep/breadth/**` (17 rules: 10 Java, 7 Go; fixtures; README)
- `workers/audit-worker/src/runners/breadth/**` (rule table, language detect, 2 tests)

## 2. Shared barrel (`packages/shared/src/index.ts`)

Add `export * from './reports-pdf.js';`. New names (all prefixed PDF_/Pdf/pdf, no clash with reports.ts):
`PDF_REPORT_FORMAT, PDF_RENDERER_ID, PDF_RENDERER_VERSION, PDF_LINK_TTL_SECONDS, PDF_MAX_FINDINGS, PdfReportCreateRequestSchema, pdfStatementOf, usesForbiddenOutcomeWord, PDF_FORBIDDEN_OUTCOME_WORDS`
and types `PdfStatement, PdfStatementKind, PdfRenderMeta, PdfReportDto, PdfReportLinkResponse, PdfReportCreateRequest`.
`reports-pdf.ts` imports `ReportManifest` from `./reports.js` and `zod` (already a shared dependency).
Do NOT add `'pdf'` to `REPORT_FORMATS` in `reports.ts`: that would make `ReportCreateRequestSchema` accept pdf on the
old endpoint, which has no PDF renderer. PDF has its own create endpoint.

## 3. Nest

- `app.module.ts`: import `ReportsPdfModule` from `./reports-pdf/reports-pdf.module`, listed AFTER `ReportsModule`.
- Routes (global `/v1` prefix, `SessionGuard`, POST under the global CsrfGuard):
  `POST /v1/reports/pdf {auditId}`, `GET /v1/reports/pdf`, `GET /v1/reports/pdf/:id/link`, `GET /v1/reports/pdf/:id/download?token=`.
  Route order: all have a literal `pdf` segment before the id, so they cannot be captured by ReportsController's
  `reports/:id/...` routes (different segment count). No ordering constraint, but keep the module after ReportsModule.
- `main.ts`: nothing.
- The service imports read-only from `../reports/` (`report-gather`, `report-link.service`, `report-types`). Its
  `buildManifest` is a copy of the private one in `ReportsService`. TODO(integrator): export the original and delete
  the copy so PDF and other formats can never drift (they must produce the same `manifest_hash` for the same audit and time).

## 4. Edits to existing live files (small, optional but recommended)

1. `apps/api/src/reports/reports.service.ts` `list()`: add `AND r.format <> 'pdf'` to the WHERE (PDFs have their own list;
   otherwise they appear in the generic list typed as html/json/csv).
2. `apps/api/src/reports/report-keys.ts` + `report-types.ts`: only needed if you want the generic
   `GET /v1/reports/:id/download` to serve PDFs too. Without it, a pdf id on that route returns 500 (the closed
   format map has no entry). Safer alternative to adding it: in `ReportsService.loadRow` add `AND format <> 'pdf'` so the
   generic route answers 404 for PDFs. Pick one; the PDF routes work either way.
3. Report retention sweep: confirm it deletes by `object_key` and not by format (it should; PDF rows are ordinary `reports` rows).
   `report_pdf_meta` rows go with the report via `ON DELETE CASCADE` (migrator-owned job).

## 5. Migration 0030

- Replaces the CHECK on `reports.format` (found by definition, not by name) with `html|json|csv|pdf`.
- New `report_pdf_meta`: RLS ENABLE+FORCE, USING+WITH CHECK on `app.current_org_id`, `audit_app` gets SELECT, INSERT only
  (append-only), migrator policy, parent trigger (same org, same audit, report format is pdf).
- DB-enforced rules: `limitations_on_first_page` and `masking_applied` must be true;
  `statement_kind='nothing_assessed'` exactly when `assessed_module_count=0`; `assessed_scope` requires
  `not_assessed_module_count=0`; truncation flag must match listed < total.
- Depends on 0012 (`reports`) and 0001/0002 tables (`organizations`, `audits`). It has its own trigger function, so no dependency on 0007.

## 6. Env vars

None new. Uses existing `REPORT_URL_SECRET` (min 32 chars, already in env.schema). No feature flag: PDF is a rendering
of data the user can already download. No network at render time (see DESIGN.md).

## 7. npm dependencies

None (no PDF library, no headless browser). Decision and alternatives in `apps/api/src/reports-pdf/DESIGN.md`.

## 8. Worker: breadth rule packs

`workers/scanners/semgrep/Dockerfile` runs `semgrep scan --config /rules` and `RULES_DIR` is `rules/semgrep`, so
Semgrep recurses into `rules/semgrep/breadth/` AUTOMATICALLY. Consequences the integrator must handle:

1. **Module 01 would receive breadth findings** unless filtered. In `runners/appsec.ts`, before posting, drop findings for which
   `breadthRuleOf(f.ruleId) !== null` (import from `./breadth/breadth-rules.js`), or they land under module 01. Check how the
   semgrep adapter fills `ruleId` (it may carry the config-path prefix; `breadthRuleOf` handles the last dot segment).
2. **Who posts modules 02/11/19?** The 02/11/19 runners (other builders) should call the shared semgrep result, or run semgrep
   with `--config /rules/breadth`, and post with `partitionByBreadthModule(findings).byModule['02'|'11'|'19']` under their own
   `moduleId`. Until a runner for that module posts its bucket, the module stays `not_assessed`. Never post breadth findings
   under a module whose runner did not complete.
3. Applicability: `scanBreadth` + `breadthApplicability` (in `breadth/language-detect.ts`) answer "no Java/Go source" honestly
   (`no_java_or_go_source`, only on a complete walk). `appsec/language-scan.ts` today answers `no_supported_source_files` for
   Java/Go-only projects: either extend its extension map with `java`/`go` or call `breadthApplicability` as well. Do not report
   module 01 `not_applicable` for a Java-only repo if the breadth pack ran.
4. Evidence: `breadthEvidenceUnsafe(ruleId)` is true for credential-bearing rules (hardcoded key/secret, log-sensitive-variable) and
   for unknown ids. The adapter must store no source line for those (same handling as CWE-798 today).
5. Registrations: no new queue, token scope or runner id from this key. `IMPLEMENTED_MODULES` / `MODULE_CHECKS`: no entries here;
   the 02/11/19 owners stage theirs in `checks-<key>.ts`. Suggested check ids for them (so the rule table maps cleanly):
   02 `authn.config`, 11 `errors.disclosure` and `logging.sensitive`, 19 `reliability.timeouts` and `reliability.swallowed_errors`.
6. CI (suggested job `semgrep-breadth-rules`, after the semgrep image exists):
   `semgrep --validate --config rules/semgrep/breadth` then `semgrep --test --config rules/semgrep/breadth/java rules/semgrep/breadth/tests/java`
   and the same for `go`. None of this has been run. A rule that fails its fixtures is removed, not loosened.
7. Python 09/10: notes only, in `rules/semgrep/breadth/README.md`. Python-only projects keep `not_assessed / language_not_supported` for 09/10.

## 9. Web (not owned here; for the reports-page owner)

- Reports page: "Download PDF" button -> `POST /v1/reports/pdf` -> `GET /v1/reports/pdf/:id/link` -> open the returned relative URL. Show
  `statementKind` as a text badge: `nothing_assessed` = "Nothing was assessed", `partial` = "Partial assessment",
  `assessed_scope` = "Assessed scope only". Never a green "clean/passed" style. Plain-language help: PDFs are plain text-based, latin
  characters only, at most 2000 findings (rest in CSV/JSON).
- Menu: no new link (extends the existing Reports page).

## 10. Legally / product sensitive

- The PDF is the document most likely to be forwarded. It carries the full limitations list on page 1 and the
  "not a certification" footer on every page. Do not add logos, badges, "approved", "certified", "compliant" or score stamps without a
  decision record. Banner wording is fixed in `pdfStatementOf` and tested for forbidden words (clean, secure, safe, passed).
- PDF text is plain Helvetica text, no hyperlinks (a link in a forwarded PDF would be a click-tracking or phishing surface).

## 11. Gate/flag behaviour

No flag; none of the five safety gates applies. No AI is used (the existing limitation "No AI or language model was used" stays true
for PDF). If AI narrative is later added to reports (Phase 3), it needs its own labelled section and a limitation update; the PDF
renderer would then need an "AI-generated" label on that section.

## 12. Open questions

1. Is a plain text layout acceptable for v1, or does the owner want a branded layout? (A branded layout means the isolated-browser option in DESIGN.md: a new worker, new decision.)
2. Helvetica width table is from memory: verify against the AFM on first run (only wrapping depends on it). The first visual check should be page 1 with all limitations at default size.
3. Should the generic reports list show PDFs (option 4.1 hides them) or one unified list with a format badge?
4. Which builder owns running semgrep for 02/11/19 (section 8.2)? This note assumes they consume `partitionByBreadthModule`.
5. Rule validity: 17 rules have never been parsed by Semgrep. Expect a few pattern fixes at first validation.

## INTEGRATION FIX: poster for breadth findings of modules 02/11/19 (resolves C17 / open question 4)
Staged: `workers/audit-worker/src/runners/breadth/breadth-runner.ts` (+ `.test.ts`). It exports `withBreadth(baseRunner, moduleId)`.
In `runners/index.ts`, where the 3d runners are registered, wrap them instead of registering them bare:
```ts
registry.set('02', withBreadth(authzRunner, '02'));
registry.set('11', withBreadth(errorsLoggingRunner, '11'));
registry.set('19', withBreadth(reliabilityRunner, '19'));
```
Behaviour: base runner first (unchanged); then, only when `breadthApplicability` says Java/Go source exists, one sandboxed semgrep pass over `RULES_DIR/breadth`, posting ONLY that module's bucket (module chosen by `breadth-rules.ts`, no source line stored for credential rules). A Java/Go-only repo becomes `completed` for the languages actually scanned; a failed breadth pass throws (never a silent "no findings"). Section 8.2 above is therefore satisfied; items 8.1 (filter in the module 01 runner) and 8.3 still apply.
