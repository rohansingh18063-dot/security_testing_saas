# D-2026-41: PDF reports (Phase 6b)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-41
Date: 2026-12-02
Decision:
  1. PDF is produced by a small server-side writer with a plain text layout (Helvetica, no HTML-to-PDF, no headless browser) from the SAME manifest as HTML, JSON and CSV (`buildManifest` is exported from the original; the staged copy is deleted, C24). Migration 0030 widens the `reports.format` CHECK to include pdf.
  2. API: `POST reports/pdf`, `GET reports/pdf/:id/link`, download with a short-lived signed token (same signed-link rule as D-2026-23). The required 'limitations' section is always included. Text only, no external resources.
  3. A branded layout would need an isolated-browser worker: a separate decision.
Options considered: Plain text layout (chosen) vs branded layout through an isolated browser (deferred). PDFs hidden from the generic reports list vs one unified list with a format badge (open).
Evidence (links to docs/spikes/reports): docs/phase37/notes/6b-pdf-breadth.md; plan C10, C24. Helvetica width table is from memory; no first visual check yet.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Verify wrapping against the AFM on first run and view page 1 with all limitations. Update docs/09 reports page and D-2026-23 if the list is unified.
Open decisions:
  - Plain text acceptable for v1, or branded layout?
  - Show PDFs in the generic reports list or hide them?
  - Which builder runs semgrep for 02/11/19 breadth (answered by `withBreadth`, to confirm).
  - Accuracy report URL and what the PDF may claim.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
