# D-2026-17: Offline vulnerability database for the Dependencies scan

Status: Proposed - owner to confirm

```
Decision ID: D-2026-17
Date: 2026-12-01
Decision:
  1. The Trivy scan container has NO network (D-2026-16). The vulnerability database is
     downloaded by a separate, network-enabled step (scripts/trivy-update-db.sh / .ps1) into the
     host directory TRIVY_CACHE_DIR (default ./.cache/trivy). Expected layout:
     <TRIVY_CACHE_DIR>/db/trivy.db and <TRIVY_CACHE_DIR>/db/metadata.json.
  2. The audit worker mounts TRIVY_CACHE_DIR READ-ONLY at /db-ro. Trivy needs a writable cache,
     so scan.sh copies /db-ro to /tmp/cache (a per-scan tmpfs, 512m) before scanning. The shared
     host copy is therefore never modified by a scan, and one customer's scan cannot affect the
     next one.
  3. The runner reads <TRIVY_CACHE_DIR>/db/metadata.json (UpdatedAt, DownloadedAt, Version,
     NextUpdate; field names unverified) defensively: size cap 64 KiB, JSON.parse in try/catch.
     It reports the DB timestamps with every audit (stored in audit_dependency_scans).
  4. Freshness is computed by dbFreshness() in @audit/shared from the DB's UpdatedAt:
     fresh <= 3 days (DB_FRESH_DAYS), aging <= 7 days (DB_STALE_DAYS), stale > 7 days,
     unknown when there is no timestamp.
  5. Display: the Dependencies page always shows the DB date and age next to the vulnerability
     result. "No known vulnerabilities" is worded as "in the assessed packages, with the database
     of <date>". When the level is stale or unknown the known_vulnerabilities check keeps its
     outcome but its reason carries the code 'vuln_db_stale' and a plain warning. Never "secure"
     or "up to date".
  6. A missing database is an ERROR, not a clean result: ModuleError kind 'tool', reason code
     'vuln_db_missing', text "Vulnerability database not downloaded. Run scripts/trivy-update-db".
     A scan without a database would otherwise report zero vulnerabilities.
Options considered:
  - A. Separate download step, read-only mount, copy per scan (chosen): scan stays offline; the
    only networked code is the small update script.
  - B. Let the scan container download the DB: rejected, breaks the no-network rule and makes
    scanned-repository content and the download share one process.
  - C. Mount the shared cache read-write: rejected, concurrent scans would corrupt or poison it.
  - D. Bake the DB into the image: rejected, goes stale quickly and the image becomes large.
  - E. Run Trivy in client/server mode with a DB-holding server: possible later; more moving parts.
Evidence (links to docs/spikes/reports):
  - docs/14 Sprint 5 ("vuln-DB freshness timestamp"), D-2026-16, workers/scanners/trivy/README.md
  - Nothing run yet (docs/sprint-5-status.md). Trivy flag spellings, metadata.json field names
    and the on-disk cache layout are unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Someone must run scripts/trivy-update-db regularly (daily is sensible); until it is
    scheduled, freshness will degrade and the page will say so.
  - Copying the DB per scan costs time and disk (the DB is hundreds of MB; size unverified).
    The 512m tmpfs may be too small; this would surface as a 'tool' error.
  - The 3/7 day thresholds are provisional.
  - Download relies on the upstream DB registry being reachable from the update host.
Review date: 2027-01-15
```
