# GitHub clone container

Image `audit-github-clone:local`. Used by the `github-ingest` job (`workers/audit-worker/src/jobs/github-ingest.ts`) to fetch one pinned commit of one repository.

## What it does

1. `git init --bare`, then `git fetch --depth <n> https://github.com/<owner>/<repo>.git <sha>` (n = 1, or up to 20000 when history is requested).
2. Refuses oversized repositories (object store size, file count and total blob bytes from `git ls-tree -r -l`) before writing any file.
3. Writes the working tree to `/out/tree` with `git read-tree` + `git checkout-index` (no `git checkout`, no hooks).
4. When history is requested: `git bundle create /out/history.bundle refs/heads/pinned` (only the pinned commit's history, not every branch).
5. Writes `/out/clone-status.json` last: `{"status":"ok","history":"ok|none|failed","historyTruncated":bool,"commitCount":n}` or `{"status":"error","reason":"bad_input|fetch_failed|too_large|checkout_failed"}`.

Everything after this container runs in the worker or in network-less containers: the tree safety walk (`github-tree.ts`), ClamAV over `/out/tree`, packing, and later the Semgrep/Gitleaks/Trivy scans.

## The token

The worker fetches a short-lived installation token (contents:read, restricted to this repository) from `POST /v1/internal/github/clone-token` and passes it ONLY as the environment variable `GIT_AUTH_HEADER` (the full header line). `docker run -e GIT_AUTH_HEADER` (name only, no value) makes Docker copy it from the worker process environment, so the value is not in any argv or log. CAVEAT: Docker records the container's environment, so the value IS visible in `docker inspect <container>` (Config.Env) and to anyone with Docker daemon access while the container runs (it is `--rm`, so it disappears afterwards). Restrict daemon access to the worker host user; the token is repository-scoped, contents:read and expires within an hour. Inside, `clone.sh` hands it to git through `GIT_CONFIG_COUNT/KEY/VALUE` (scoped to `http.https://github.com/.extraheader`) and unsets it. git's stderr is discarded. The token expires within an hour (GitHub's limit for installation tokens).

## Network: read this before production

This is the only container that needs network access, and only to `github.com` on 443.

- **Docker Desktop (local development) cannot enforce a destination allow-list.** The container gets ordinary outbound internet through the default bridge network. That is acceptable for development only.
- **Production needs an egress policy**: put the container on a dedicated network (set `GITHUB_CLONE_DOCKER_NETWORK`) whose firewall, proxy or Kubernetes NetworkPolicy allows only `github.com:443` (plus DNS), and blocks cloud metadata addresses (169.254.169.254) and private ranges. GitHub publishes its address ranges at `https://api.github.com/meta`; prefer a DNS-aware egress proxy because those ranges change.
- The container holds a token that can read one repository for at most an hour. Even so, treat an egress hole as a data-exfiltration path: the repository's own contents are what an attacker would copy out.

## Limits and honesty

- The caps inside the script (`CLONE_MAX_*`) are a first line of defence; the authoritative check is `scanTree` in the worker, which applies `INGEST_LIMITS`.
- The size of the object store can only be checked AFTER the fetch. During the fetch the limits are the worker's wall-clock timeout and the disk quota of the output volume. Mount a size-limited volume on `/out` in production.
- The history bundle is never checked out and never scanned by ClamAV (antivirus cannot see inside packfiles). It is read only by git/gitleaks inside the network-less history container.
- Submodules and Git LFS content are NOT fetched; a repository that depends on them is audited without that content. Say so in the UI where the commit is shown.
- Symlinks in the tree are skipped and counted by the worker; they are never followed.

## Unverified, confirm on the first real run

- Fetching a commit by full SHA from GitHub (this is how common CI checkout actions fetch; not tested here).
- `git checkout-index` with `GIT_DIR` (bare) plus `GIT_WORK_TREE`. If git refuses, replace steps 3 with `git archive` piped into `tar -x` inside the container.
- `git bundle create` from a repository made with `--depth`. If git refuses, the script reports `history: "failed"` and the audit shows the history check as not assessed. The alternative is a full fetch limited by the object-store cap instead of a commit-count cap.
- The Debian tag in the Dockerfile and the missing `@sha256` digest pin.

## Local check (not run in this build)

```
docker build -t audit-github-clone:local workers/github-clone
# Needs a real installation token in $T; never paste it into a command line:
GIT_AUTH_HEADER="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$T" | base64 -w0)" \
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges --user 65532:65532 \
  --tmpfs /tmp:rw,noexec,nosuid,size=256m -v "$PWD/out:/out" \
  -e GIT_AUTH_HEADER -e CLONE_REPO=owner/repo -e CLONE_SHA=<40 hex> -e CLONE_HISTORY=1 \
  audit-github-clone:local
cat out/clone-status.json
```
