# PDF reports: design decision

Status: built, not run. Owner: key 6b-pdf-breadth.

## Decision

Render PDFs with a small built-in, dependency-free writer (`pdf-writer.ts`) driven by the same `ReportManifest`
as HTML/JSON/CSV (`report-pdf-renderer.ts`). No headless browser, no PDF library.

## Options considered

| Option | For | Against |
|---|---|---|
| Headless browser (Chromium/Playwright) rendering the HTML report | Reuses the HTML layout exactly | Runs a full browser engine on data that includes customer-controlled strings (file paths, titles, evidence). Needs its own isolated worker image, sandbox flags, a font set (fonts differ per image, so bytes differ), and a network-off proof. Output is not byte-deterministic (embedded timestamps, font subsetting). Large image and slow start. A browser CVE becomes a report-path CVE. |
| Third-party pure-JS PDF library (pdfkit, pdf-lib, pdfmake) | Less code of our own | New supply-chain dependency on the report path; versions cannot be verified here (build-only: nothing may be installed). Libraries embed fonts and creation metadata by default; determinism needs per-library care. |
| **Built-in writer (chosen)** | No dependency, no process, no network, no parser of untrusted input. Byte-deterministic (fixed object order, no compression, date from the manifest). Output has no links, scripts, actions, attachments or images by construction, so "no external fetch at render time" is true of the code, not a configuration. Runs in the API process in milliseconds. Easy to unit test by reading the bytes. | Plain layout (Helvetica, text blocks, no charts or tables with borders). Latin/ASCII only: other characters print as `?`. Wrap widths come from a built-in Helvetica table (marked TODO to verify against the AFM). |

If a branded, richer layout is wanted later, switch to the isolated-browser option behind the same service
interface: it must then be its own worker with no network, a read-only filesystem and the five checks in
`report-pdf-renderer.spec.ts` re-run against its output. That is a new decision, not a drop-in.

## Guarantees and where each is enforced

| Guarantee | Code | Test | DB |
|---|---|---|---|
| Limitations (all of them) on page 1, before any other detail | renderer lays out banner, limitations, then facts; throws `PdfLayoutError` (service returns 422, nothing stored) if they do not fit at any font size down to 7 pt | "puts every limitation on page 1", "throws instead of moving..." | `limitations_on_first_page` CHECK true |
| Zero assessed modules never reads as clean | `pdfStatementOf` (shared) gives `NOTHING WAS ASSESSED`; the findings section never prints "No issues found in assessed scope" unless a module completed | "zero assessed modules..." (2 tests) | `statement_kind='nothing_assessed'` iff `assessed_module_count=0` |
| Outcome words | banner text never uses clean / secure / safe / passed | `usesForbiddenOutcomeWord` tests | n/a |
| No secret value | manifest is masked by `buildReportManifest`; renderer scrubs every dynamic string again (`scrubText`), module 06 evidence must be the fixed mask, paths are scrubbed per segment, only exact hashes/UUIDs pass through | "no secret value can appear in the bytes" | `masking_applied` CHECK true |
| Determinism | no clock or randomness; creation date = `manifest.generatedAt` | "is deterministic" | `manifest_hash` shared with the other formats |
| No external fetch / active content | standard fonts by name, no images, no URI/JS/Launch/OpenAction objects | "contains nothing that can fetch, run or open anything" | n/a |
| Signed 5-minute download | same HMAC `ReportLinkService` (report id + user id + expiry), session also required, object key read from the DB row | service spec | n/a |
| Tenant isolation | `DbService.withTenant`, bound parameters, RLS ENABLE+FORCE on `report_pdf_meta`, parent trigger | service spec | migration 0030 |

## Known limits (stated in the product, not hidden)

- Findings beyond `PDF_MAX_FINDINGS` (2000) are not drawn; the PDF says how many were left out and points to CSV/JSON.
- Non-ASCII text (for example paths in other scripts) prints as `?`. Use the JSON report for exact strings.
- A very long mixed letter-and-digit run inside a title or evidence is masked by `scrubText` even when it was harmless.
  This is the same trade-off the manifest already makes for evidence.
- PDF viewers differ slightly in line metrics; wrapping uses a conservative 3% safety margin.
