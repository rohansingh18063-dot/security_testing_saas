# Ingestion corpus

Hostile and well-formed ZIP archives run through `validateArchive`
(`workers/ingest-sandbox/src/validate.ts`). Every archive is **built at test time**
into `os.tmpdir()`; no binary fixtures are committed.

## Run

CI runs it with:

```
pnpm --dir tests/ingestion-corpus test
```

Like `tests/tenant-isolation`, this folder is not a workspace member. Install it with
`pnpm install --dir tests/ingestion-corpus --ignore-workspace`. The validator itself is
imported by relative path, so the root workspace must be installed and `@audit/shared`
built first (`pnpm --filter @audit/shared build`).

## Layout

| File | Purpose |
| --- | --- |
| `src/rawzip.ts` | Minimal ZIP writer with full control of headers: fake sizes, wrong CRC, flag bits, unix modes, forged offsets, truncated central directory. |
| `src/builders.ts` | `yazl` builders for well-formed archives, raw builders for hostile ones, temp-dir and directory-snapshot helpers. |
| `src/cases.ts` | The hostile cases: how to build each one and which rejection code it must produce. |
| `src/harness.ts` | Runs one archive in a fresh temp tree and snapshots the tree before and after. |
| `corpus.test.ts` | Runs every case, plus the accepted-archive tests (determinism, excludes). |
| `coverage.test.ts` | Fails when a code in `REJECTION_CODES` has no case. |

## Assertions on every hostile case

- `validateArchive` resolves (never throws) with a `rejected` manifest and the expected code.
- The manifest parses with `IngestManifestSchema`.
- `outDir` is empty afterwards.
- Nothing outside `outDir` changed: the temp root is listed before and after and compared.

## Adding a code

Add the code to `REJECTION_CODES` in `packages/shared/src/ingest.ts`, then add a case to
`src/cases.ts`. `coverage.test.ts` fails until you do. `malware_detected` (antivirus stage)
and `internal_error` cannot be triggered by an archive and are exempt.
