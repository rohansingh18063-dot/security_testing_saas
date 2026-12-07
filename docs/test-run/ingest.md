# Ingest test run (ingest-worker, ingest-sandbox, ingestion-corpus)

Commands and results
- workers/ingest-worker: `pnpm exec tsc --noEmit` first FAIL (pack.ts TS2724 tar.Stats), fixed, now PASS. `pnpm test` PASS 10/10 (2 files).
- workers/ingest-sandbox: `tsc --noEmit` PASS. `pnpm test` PASS 128/128. `pnpm build` (tsup, as Dockerfile) PASS, dist/cli.js 223 KB.
- tests/ingestion-corpus: `pnpm install --dir tests/ingestion-corpus --ignore-workspace` ok (reports ERR_PNPM_IGNORED_BUILDS for esbuild scripts; modules were installed and vitest runs; owner may run `pnpm approve-builds` there). `pnpm test` first 43/45 (2 failures), final PASS 56/56 (45 original + 11 new Windows-name cases). All hostile cases rejected with expected code; outDir empty and nothing written outside the temp root.
- CLI smoke: bundle copied as cli.mjs, `node cli.mjs --zip ok.zip ...` accepted and extracted; zip containing `CON` rejected invalid_filename, nothing extracted. No Docker used.

Fixes
- workers/ingest-worker/src/pack.ts: filter cast used removed `tar.Stats`; now derived from `Parameters<typeof tar.create>`.
- sandbox plan.ts/extract.ts: yauzl validateEntrySizes fired in readEntry for encrypted stored entries, masking `encrypted_entry` as `not_a_zip`. Plan phase now opens with validateEntrySizes=false and does its own stored-size check (after encryption check); extraction still opens with both strict options on (openZip got a third param).
- sandbox extract.ts: yauzl does not verify CRC-32; wrong CRC was ACCEPTED. Added streaming CRC-32 (own table, no zlib.crc32 dependency) compared with the central directory value; mismatch gives `not_a_zip` (test accepts internal_error or not_a_zip).
- sandbox checks.ts/plan.ts: new checkWindowsNames, applied to extracted (non-excluded) entries: reserved device names (CON/PRN/AUX/NUL/COM1-9/LPT1-9, any extension, any case), trailing dot/space, and < > : " | ? *. Rejects with existing code `invalid_filename`. Backslashes and drive letters were already rejected (existing cases). Excluded paths (node_modules, .git) are not checked, so vendored files like aux.js there do not reject an upload.
- corpus src/cases.ts: 11 new Windows-name cases.

Notes for owner
- The corpus is slow (~90 s) because random-bytes/plain-text cases take 17-18 s each (likely scanning/reading in the not-a-zip path); not investigated.
- Behaviour change: an upload containing a real file named e.g. con.js, or a name with ':' or '?', is now rejected (policy choice; relax in checkWindowsNames if too strict).
- No public contract changes (no CONTRACT-CHANGES entry needed).
