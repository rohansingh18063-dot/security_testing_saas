# ClamAV scan container

Scans the extracted upload tree after the validator accepts it. Image tag: `audit-clamav:local`.

## How it runs

- Input: the tree mounted read-only at `/scan`; signature DB mounted read-only at `/db`.
- Output: `/out/av.json` with `{ "result": "clean" | "infected" | "error", "infected": [{ "path", "signature" }] }`.
- The container always exits 0. The ingest worker reads the JSON. Treat `error` (or a missing file) as a failure, never as clean.
- No network, read-only root, all capabilities dropped. Use `scripts/run-clamav.sh` / `.ps1`.

## Signature database (separate, network-enabled step)

The scan container has no network, so it cannot fetch signatures. Download them first with
`scripts/clamav-update-db.sh` (or `.ps1`). It runs `freshclam` in a throwaway container WITH network
and writes into `CLAMAV_DB_DIR` (default `./.cache/clamav-db`). That is the only network step.
Re-run it regularly (daily is typical); scans use whatever is in the folder at the time.
An empty folder makes every scan return `error`.

## Unverified items (check on first build)

- Flag spellings for the pinned ClamAV version (`clamscan --help`).
- That `freshclam` runs cleanly as uid 65532 with the upstream image's default config.
- Image tag and digest pins (TODO in the Dockerfile).
- Files over `--max-filesize` are skipped by clamscan, not reported. The validator already caps files at the same size.
