# @audit/ingest-sandbox

Validates and extracts an uploaded ZIP. The archive is treated as hostile. This code runs inside a
container with no network, so even a bug here cannot reach the database, the storage keys or the internet.
It is defence in depth: several independent checks guard against the same attacks.

```
node dist/cli.js --zip /in/upload.zip --out /out/tree --manifest /out/manifest.json
```

The CLI exits 0 whenever a manifest was written (the worker reads `status` and `rejection.code`).
It exits 2 only if it could not write the manifest. Programmatic use: `validateArchive(zipPath, outDir, limits?)`,
which never throws for hostile input and returns a rejected manifest instead.

`pnpm build` (tsup) produces one self-contained `dist/cli.js` with `@audit/shared` and `yauzl` bundled, so the
image needs only Node and that file.

## Two phases

1. **Plan** (`plan.ts`, rules in `checks.ts`): reads metadata only, writes nothing. Every entry is vetted.
2. **Extract** (`extract.ts`): streams bytes to disk, re-checking limits on the real data.

If anything fails, everything written under `outDir` is removed and a rejected manifest is returned.
Messages never include file contents; entry names are shown with control characters replaced.

## Defences, and why

| Defence | Code | Why |
|---|---|---|
| Zip file size cap, minimum size | `zip_too_large`, `not_a_zip` | Cheap first gate before any parsing. |
| Entry-count cap (raw count capped at 10x `maxFiles`, extracted files at `maxFiles`) | `too_many_files` | Memory and inode exhaustion. Skipped folders like `node_modules` do not count against the real limit. |
| Name normalisation: NUL, control and bidi-override characters, backslashes, leading `/`, drive letters, `..`, empty names | `invalid_filename`, `absolute_path`, `path_traversal` | Zip Slip: writing outside the target folder. Windows-style `a\..\x` is classified as traversal even though Linux treats `\` as a normal character. |
| Path depth, path length, name length (UTF-8 bytes) | `path_too_deep`, `path_too_long` | Filesystem limits and tools that choke on extreme paths. |
| Case-insensitive, NFC-normalised collision detection (also file vs folder) | `name_collision` | `README` vs `readme`, or precomposed vs decomposed `e`-acute, would overwrite each other on macOS/Windows, or make later tools disagree about what a file is. |
| Unix mode in external attributes: symlink, device, fifo, socket | `symlink_entry`, `special_file` | A link planted first and a file written through it is the classic way out of the sandbox directory. We never create links, and refuse archives that contain them. |
| Encryption flags (bit 0, bit 6, bit 13) | `encrypted_entry` | We cannot inspect encrypted content, so it must not slip into the scan. |
| Only stored (0) and deflate (8) | `unsupported_compression` | Fewer decoders means less attack surface. |
| Per-file size, total size, compression ratio from the central directory, before extracting | `file_too_large`, `uncompressed_too_large`, `compression_ratio` | Rejects obvious zip bombs without writing a byte. Ratio checks apply from 1 MiB up, because tiny repetitive files compress well legitimately. |
| The same limits enforced on real bytes while streaming (a counting transform aborts mid-file) | same codes | Declared sizes can lie. A file that produces more than it declared, more than the per-file limit, or pushes the total over the limit is stopped immediately. yauzl's `validateEntrySizes` is a second layer. |
| Overlap detection: entries sorted by offset must not overlap, using central-directory sizes and again using real local header lengths | `overlapping_entries` | Overlapping entries share compressed bytes, which makes small archives unpack to huge output. |
| Central directory vs local header: method, encryption flag, name length, name, sizes | `overlapping_entries` | Tools that trust different copies of the metadata can be fooled. A mismatch means a crafted archive. |
| Entries must lie inside the file | `not_a_zip` | Truncated or corrupt archives. |
| yauzl with `strictFileNames`, `validateEntrySizes`, `decodeStrings`, `lazyEntries` | various | The plan pass relaxes `strictFileNames` only so we can report our own precise code; extraction runs fully strict. |
| Final path re-resolved and checked with `startsWith(outDir + sep)` | `path_traversal` | Second line of defence if name normalisation ever has a gap. |
| Files opened with flag `wx`, mode `0644`; folders `0755`; no links ever created | `name_collision` | Never overwrite, never follow an existing link, never produce an executable file. |
| The archive must still match the plan during extraction | `overlapping_entries` | Guards against the file changing between phases. |

Exclusions (not rejections): `.git/`, `node_modules/`, `__MACOSX/` and `.DS_Store` are skipped and counted in
`stats.excludedReasons`. Their sizes do not count toward limits because they are never read, but every
integrity check above still applies to them. A file over `maxFileBytes` is a rejection, never a silent skip.

Zero extracted files gives `empty_archive`. Corrupt, truncated or non-zip input gives `not_a_zip`.
Anything unexpected gives `internal_error` with a generic detail (the raw error goes to stderr only).

## Content hash

`contentHash` is the hex sha256 of the text made of one line per file, `path` NUL `sha256hex` newline, sorted by
path in plain code-point order (not locale order). The same files always give the same hash, whatever the
archive's own ordering or compression.

## Not covered here

- Antivirus scanning runs in a separate container over the extracted tree (the ingest worker).
- Nothing in the extracted tree is ever executed.
- Limits: `INGEST_LIMITS` from `@audit/shared`; tests can pass a `Partial<IngestLimits>` to override.
- Version pins in `package.json` (yauzl, tsup) were written without an install and need confirming.
- No test builds a real ZIP yet. `src/checks.test.ts` covers the pure rules; an end-to-end fixture test of
  `validateArchive` (bomb, traversal, symlink, overlapping entries) should be added once tests may run.
