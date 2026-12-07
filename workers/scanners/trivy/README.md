# Trivy engine (module 05, Dependencies)

Reads lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `requirements.txt`,
`Pipfile.lock`, `poetry.lock`, ...) and reports known-vulnerable packages, licences, the package
inventory and a CycloneDX SBOM. It only reads files. It never installs or runs the project.

Files: `Dockerfile`, `scan.sh` (container entrypoint), `src/adapter.ts` (parsers),
`samples/raw-output.json` (illustrative, hand-written, not real scanner output or real advisory
data; package names are real, versions and advisory text are examples).

## Lockfiles are required

Trivy resolves exact versions only from lockfiles. A `package.json` or `pyproject.toml` with no
lockfile is **not assessed**: it produces no result in `trivy.json`, so `ecosystemsFromResults`
does not list it and the worker marks that ecosystem `assessed: false` (`no_lockfile`).
"No known vulnerabilities" therefore always means "in the assessed packages, with the database of
<date>".

## The offline database and why it is copied

The scan container has **no network**. A separate, network-enabled step downloads the DB:
`scripts/trivy-update-db.sh|.ps1` (no customer data mounted). It writes the Trivy cache layout
`<TRIVY_CACHE_DIR>/db/trivy.db` and `<TRIVY_CACHE_DIR>/db/metadata.json`; the worker reads
`metadata.json` to show how old the data is.

The scan mounts that directory read-only at `/db-ro`. `scan.sh` copies it to `/tmp/cache` first,
because Trivy writes lock/metadata state next to the DB and fails on a read-only mount. The copy
also guarantees a scan can never modify the shared DB. `/tmp` is a tmpfs (the worker gives this
scanner 512m; the DB is a few hundred MB, so a smaller tmpfs will fail the copy).

```
# 1. Refresh (network ON, no customer data)
scripts/trivy-update-db.sh

# 2. Scan (network OFF), what the worker does through runScannerContainer
docker run --rm --network none --read-only --tmpfs /tmp:size=512m --cap-drop ALL \
  --security-opt no-new-privileges -v <target>:/scan:ro -v <cachedir>:/db-ro:ro \
  -v <outdir>:/out audit-scanner-trivy:local
```

Outputs: `/out/trivy.json` (vulns, licences, `--list-all-pkgs` inventory) and `/out/sbom.cdx.json`.

## Adapter exports

- `trivyAdapter.parse` -> `NormalizedFinding[]` for module 05, with the `package` field. Title is
  `<name> <version>: <advisory title>` (200 chars), description max 1000, confidence `confirmed`,
  no evidence snippet and no raw payload. When Trivy lists several fixed versions, the one on the
  installed major line is used, else the first.
- `parseInventory`, `parseLicenses`, `ecosystemsFromResults`: never throw, return empty arrays on
  malformed input, cap string lengths. Licence results carry no version or ecosystem, so they are
  merged into the inventory by package name only.
- Ecosystem mapping: `npm`/`yarn`/`pnpm`/`node-pkg` -> `npm`; `pip`/`pipenv`/`poetry`/`uv`/
  `python-pkg` -> `pypi`; anything else lowercased.

## Unverified (checked by reading only, never run)

- Flag spellings in `scan.sh`: `--skip-java-db-update`, `--offline-scan`, `--list-all-pkgs`,
  `--format cyclonedx`, `--skip-db-update`. Confirm with `trivy fs --help` on the first build.
- JSON field names (`Packages[].Relationship`, `Packages[].Licenses`, `Results[].Licenses[]`,
  `CVSS.<source>.V3Score`) and that `Target` is relative to `/scan`.
- `metadata.json` field names (`UpdatedAt`, `DownloadedAt`, `Version`, `NextUpdate`).
- The `sh`, `cp -R` and `--chmod` support in the upstream Alpine image and Docker build.
- Image pin by digest is still a TODO.
- Licence data is a summary of what Trivy found in package metadata, not legal advice.

## Config mode (module 13, Infrastructure)

`scan.sh config` runs `trivy config` on `/scan` (Dockerfile, Kubernetes, Terraform, Compose, CI
files) and writes `/out/trivy-config.json`. `scan.sh` with no argument or `deps` keeps the
dependency behaviour above unchanged. Any other argument exits 2.

- Adapter: `src/config-adapter.ts` exports `trivyConfigAdapter` (registry key `trivy-config`,
  module `13`). `ruleId` = `AVDID` or `ID`; title max 200; description = description/message plus
  "How to fix: <resolution>" (max 1000); severity mapped (UNKNOWN -> info); confidence `likely`;
  line = `CauseMetadata.StartLine` (0 = none); `cwe` empty; sorted; max 2000 findings; never throws
  (malformed input gives an empty list). Passed checks (`Status` other than FAIL) are skipped.
- Sample: `samples/raw-config-output.json` (hand-written, illustrative).
- No vulnerability DB is required, so `/db-ro` is optional in this mode.

### Offline risk (unverified)

Trivy may download its misconfiguration checks bundle at runtime. With no network that fails or
silently falls back, depending on version. `scan.sh` passes `--skip-check-update` (Trivy >= 0.57;
older: `--skip-policy-update`) so it should use the checks embedded in the binary or a bundle in
the cache. Not run here. Pre-download option: run `trivy config --cache-dir <dir>` once with
network on a folder of sample config files, then mount `<dir>` read-only at `/db-ro`;
`scan.sh config` copies it to `/tmp/cache`. If the first real scan returns zero findings on a
fixture with a known bad Dockerfile, suspect this first.
