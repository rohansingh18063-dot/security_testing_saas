# D-2026-09: ZIP ingestion limits

Status: Proposed - owner to confirm

```
Decision ID: D-2026-09
Date: 2026-11-30
Decision:
  The limits below are the single source of truth in @audit/shared (src/ingest.ts, INGEST_LIMITS).
  The API, the worker and the validator all import them; none keeps its own copy. They are
  PROVISIONAL: they are starting values, not measured ones, and are to be calibrated under
  docs/13 section 8 (calibration plan for provisional numbers) with real uploads.

  | Limit | Value | Why this number |
  |---|---|---|
  | maxZipBytes | 104857600 (100 MiB) | Most source repositories without build output and media are far below this. Bounds upload time, S3 storage and the worker temp disk. |
  | maxUncompressedBytes | 524288000 (500 MiB) | Five times the zip cap. Bounds extraction disk and scan time, and caps the damage of a bomb that passes the ratio check. |
  | maxFiles | 20000 | A large monorepo without node_modules fits; node_modules or vendored trees usually exceed it, which is wanted: they should not be uploaded. Bounds inode use and scan time. |
  | maxFileBytes | 52428800 (50 MiB) | A single source file this large is almost always data or a binary. Also bounds per-file memory and hashing time. |
  | maxRatio | 100 | Uncompressed size / compressed size per entry. Ordinary source compresses 3x to 10x; 100x is far outside that and typical of bombs (a 42 KB zip can expand to GBs). Low enough to catch bombs early, high enough for large repetitive data files. |
  | maxPathDepth | 40 | Deeper than any normal project tree; stops path-depth tricks and tools that recurse. |
  | maxPathLength | 255 | Whole relative path, in bytes after UTF-8 encoding. Common filesystem and tool limit (PATH_MAX is longer, but 255 keeps Windows tooling and the tar snapshot safe). |
  | maxNameLength | 255 | One path segment; the usual per-name filesystem limit (ext4, NTFS). |

  Rejections name the limit that was hit (REJECTION_INFO in @audit/shared gives a plain-language
  message and a fix), so a user with a legitimate large repo knows what to remove.
Options considered:
  - A. Higher caps (1 GiB zip): rejected for alpha; storage, scan time and abuse risk with no data
    showing customers need it.
  - B. Lower caps (25 MiB zip): rejected; likely to reject normal repositories that contain a few
    images or fonts.
  - C. Per-plan limits: deferred; there are no plans in Phase 1.
  - D. Ratio limit on the whole archive only: rejected; per-entry ratio catches a single bomb entry
    hidden among normal files. The total uncompressed cap still applies to the whole archive.
Evidence (links to docs/spikes/reports):
  - docs/13 section 8 (calibration plan); docs/05 threat model (zip bomb, path traversal)
  - No measurement yet: no real upload, timing or disk figure exists. The numbers above are
    judgement, and "typical compression of source is 3x to 10x" is from general knowledge, unmeasured.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Calibrate with: size distribution of the fixture repos and design-partner uploads, extraction
    and scan time on the alpha VM, worker disk headroom. Record a calibration report and update this file.
  - The web upload screen shows the zip cap; keep it reading INGEST_LIMITS, not a literal.
  - The API enforces maxZipBytes while streaming (StorageLimitError -> zip_too_large); an
    upstream proxy body limit must be at least this large.
  - Changing a limit changes which uploads are accepted: it is a behaviour change to note in
    release notes, and the hostile-archive corpus must be re-checked.
Review date: 2027-01-15
```
