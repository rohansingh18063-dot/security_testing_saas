# D-2026-32: rustfs as the local S3-compatible object store (replaces MinIO)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-32
Date: 2026-12-01
Decision:
  1. Local compose uses rustfs/rustfs (service `s3`, container audit-s3-rustfs, volume rustfs_data) instead of
     minio/minio. Ports unchanged: 127.0.0.1:59000 (S3 API) and 59001 (console). Project name stays `audit`.
  2. Buckets uploads, workspaces, reports are created by one-shot `s3-init` (mc `mb --ignore-existing`).
  3. Health check: curl -sf http://localhost:9000/health (the image ships curl).
  4. Credentials stay the fake S3_ACCESS_KEY / S3_SECRET_KEY from .env.
Why: minio/minio and minio/mc images could not be pulled (Docker Hub denied, quay.io 401). rustfs was already
  running and working end to end.
Open / risks: image uses :latest (pin a digest); licence and S3 coverage (multipart, presigned URLs, lifecycle)
  not reviewed; s3-init image (chainguard minio-client) pullability unverified; production store is a separate choice.
Supersedes: the "MinIO locally" wording in D-2026-01 (local only).
```
