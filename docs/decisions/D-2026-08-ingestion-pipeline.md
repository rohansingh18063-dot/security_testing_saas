# D-2026-08: ZIP ingestion pipeline (trusted worker, network-less sandbox, no DB credentials)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-08
Date: 2026-11-30
Decision:
  1. Flow (Doc 04 zone 2):
     web uploads ZIP -> API streams it to S3 bucket 'uploads'
       (key tenants/{orgId}/uploads/{uploadId}.zip) with a size cap and a sha256
     -> API inserts an uploads row (status 'uploaded') and enqueues a BullMQ job on queue 'ingest'
     -> ingest worker (a trusted host process, NOT inside the sandbox) downloads the zip to a temp dir
     -> worker runs the validator sandbox container (audit-ingest-sandbox:local, network none)
     -> if accepted, worker runs the antivirus container (audit-clamav:local, network none) over
        the extracted tree
     -> worker packs the tree to tar.gz and uploads it to bucket 'workspaces'
        (key tenants/{orgId}/snapshots/{snapshotKeyUuid}.tar.gz)
     -> worker calls the API internal endpoint POST /v1/internal/ingest/result with a signed job token
     -> API records accepted/rejected and, if accepted, the snapshot row.
  2. Untrusted bytes are parsed only inside a container started with network none. The API never
     opens, lists or extracts the archive; it checks only the first 4 bytes ('PK\x03\x04') and
     streams the rest to S3.
  3. The worker has NO database credentials. It reports through the API using a job token:
     base64url(JSON{orgId,uploadId,exp}) + '.' + base64url(HMAC-SHA256(INGEST_JOB_SECRET, payloadPart)),
     compared in constant time. The API signs it when it enqueues the job; the token names one
     org and one upload only and expires. The API re-checks that the upload exists, belongs to that
     org and is in a state that allows the result. The endpoint is idempotent (a retried job
     cannot create a second snapshot).
  4. Extraction defences (validator, workers/ingest-sandbox; every rule has a rejection code):
     - central directory read first; first-bytes and format check (not_a_zip, empty_archive)
     - encrypted entries refused (encrypted_entry); only stored and deflate accepted
       (unsupported_compression)
     - limits from @audit/shared INGEST_LIMITS: zip size, file count, per-file and total
       uncompressed size, compression ratio (zip_too_large, too_many_files, file_too_large,
       uncompressed_too_large, compression_ratio). Sizes are enforced on the bytes actually
       written, not only on the sizes the archive declares, because declared sizes can lie
     - overlapping entries refused (overlapping_entries), the usual zip-bomb construction
     - path rules: no '..' segments (path_traversal), no absolute or drive-letter paths
       (absolute_path), depth and length caps (path_too_deep, path_too_long), bad names
       (invalid_filename), names that collide after case-folding or normalisation (name_collision)
     - symlinks and special files (devices, FIFOs, sockets) refused, never created
       (symlink_entry, special_file)
     - the output path is resolved and checked to stay under the output directory before every write
     - extraction runs as a non-root user, read-only root filesystem, dropped capabilities, memory,
       CPU, pids and wall-clock limits, tmpfs or a size-capped volume for output
     - the validator never throws on hostile input: it returns a rejected manifest. Unexpected
       failures become internal_error, not a crash that leaves a half-extracted tree behind
     - nested archives are stored as ordinary files and are not extracted
  5. Antivirus is a separate container (ClamAV), network none, run only after validation accepts.
     Signatures are pre-downloaded by scripts/clamav-update-db (the only step with network) into
     CLAMAV_DB_DIR and mounted read-only. A hit rejects the upload with malware_detected. The
     tree is scanned, not the raw zip, so the scanner never parses attacker-controlled container
     structure itself.
  6. Docker-socket warning: the worker launches containers through the docker CLI (DOCKER_BIN).
     Anything that can reach the docker socket has root on the host. So the worker is trusted code:
     it must never run attacker-supplied code, never put the docker socket into a sandbox
     container, never build docker arguments from archive contents (paths and names are passed as
     fixed arguments or mounted directories, never interpolated into a shell string), and should
     run on its own host or VM in production, not next to the API. A socket proxy that allows only
     'run' with a fixed image list, or rootless docker, is the next hardening step.
Options considered:
  - A. Extract inside the API process: rejected. A parser bug or a zip bomb would run in the process
    that holds sessions, DB access and secrets.
  - B. Worker extracts directly on the host without a container: rejected. A parser exploit would
    then run in the worker, which holds S3 credentials and the docker socket.
  - C. Worker with its own DB credentials: rejected. It would hold a second path to tenant data
    outside DbService.withTenant and RLS context (D-2026-05); a compromised worker could read
    other tenants. The signed job token limits damage to one upload.
  - D. Run ClamAV in the same container as the validator: rejected. It would need signature data
    and a much larger image in the container that parses hostile input, and one failure would
    hide the other.
  - E. Run clamd as a long-lived network service: rejected for now. More moving parts and a
    network path; one-shot clamscan per job is simpler and slower, which is acceptable at alpha
    volume.
  - F. Separate Kubernetes or microVM sandbox (gVisor, Firecracker): better isolation, too
    heavy for Sprint 2. Revisit before the external review.
Evidence (links to docs/spikes/reports):
  - docs/04-system-architecture-and-infrastructure.md (zone 2), docs/05 threat model, docs/14 Sprint 2
  - workers/ingest-worker, workers/ingest-sandbox, workers/clamav, apps/api/src/ingest
  - Hostile-archive corpus and tests: written, not run (docs/sprint-2-status.md).
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - The worker needs docker on its host; local development needs Docker running.
  - No per-job scoped S3 credentials yet: the worker uses one S3 key pair for both buckets.
  - The internal endpoint is protected by the signed token plus network restriction (it must not be
    exposed publicly); it is outside session and CSRF protection by design.
  - INGEST_JOB_SECRET must be a long random value in production and rotated like any signing key.
  - Rejection details shown to users must not echo raw archive paths unescaped (the web escapes them).
  - Antivirus signature freshness is not checked yet (docs/sprint-2-status.md known gaps).
Review date: 2027-01-15
```
