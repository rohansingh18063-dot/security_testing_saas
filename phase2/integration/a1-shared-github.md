# a1-shared-github integration notes

Staged: phase2/packages/shared/src/github-api.ts and github-api.test.ts. Copy both to packages/shared/src/.

## Shared barrel (packages/shared/src/index.ts)
Add: `export * from './github-api.js';`
Exports: GITHUB_INGEST_QUEUE, GITHUB_HISTORY_COMMIT_CAP, GITHUB_ENV_VARS, CommitShaSchema, shortSha, isValidRepoFullName, RepoFullNameSchema, isValidBranchName, BranchNameSchema, GithubPermissionsSchema, GithubInstallationDto(+Schema), GithubRepoDto(+Schema), GithubBranchDto(+Schema), GithubCommitDto(+Schema), firstLineOfMessage, ProjectFromGithubRequestSchema, SyncRequestSchema, AutoSyncRequestSchema, GithubInstallUrlResponseSchema, GithubIngestJobData (interface) + GithubIngestJobDataSchema, CloneTokenRequestSchema, CloneTokenResponse (interface), GithubIngestResultRequestSchema, permissionLabel.
Verify with tsc that no name clashes with the existing barrel.

## Env vars (apps/api env.schema.ts; owner a3)
| name | rule | fake example |
|---|---|---|
| GITHUB_APP_ID | digits | 123456 |
| GITHUB_APP_SLUG | [a-z0-9-]+ | example-audit-app |
| GITHUB_APP_PRIVATE_KEY | PEM, may contain literal \n | -----BEGIN RSA PRIVATE KEY-----\nFAKE\n-----END RSA PRIVATE KEY----- |
| GITHUB_WEBHOOK_SECRET | min 32 chars | fake-webhook-secret-0000000000000000 |
| GITHUB_STATE_SECRET | min 32 chars | fake-state-secret-00000000000000000 |
| GITHUB_API_BASE | url, default https://api.github.com | https://api.github.com |

Suggest making all optional together (integration disabled when unset).

## Not needed from this part
No npm dependencies (zod is already a dependency of @audit/shared). No Nest modules, runners, token scopes ('github' scope belongs to a3/a4), menu links, CI jobs, IMPLEMENTED_MODULES or MODULE_CHECKS changes, or main.ts changes. The webhook raw-body requirement and route-order notes belong to a3.

## Decisions other parts must know
- DTO ids are strings. GithubInstallationDto.id is OUR row uuid; GitHub's installation id stays server-side. GithubRepoDto.id is GitHub's numeric repo id as a digit string; ProjectFromGithubRequest.repoId is the same form, installationId is our row id.
- GithubIngestJobData has one optional extra field `wantHistory?: boolean` (superset of the contract; ignore if unused). Producers should validate with GithubIngestJobDataSchema.
- Branch names are validated strictly (no leading '-', no control/space/~^:?*[\ chars, no '..', '@{', '//', '.lock', dot-leading segments) so they are safe as git arguments. Still never pass them through a shell.
- GithubIngestResultRequestSchema adds cross-field rules: accepted requires snapshot + manifest + avResult 'clean'; rejected requires a manifest or avResult 'infected'; error requires errorMessage (max 500). history.commitCount max 20000.
- Repo/owner regexes follow GitHub's documented rules from memory and are an injection filter only (uncertainty noted in code).
- Extra helpers beyond the contract: CloneTokenRequestSchema/Response, AutoSyncRequestSchema, GithubInstallUrlResponseSchema, shortSha, permissionLabel, firstLineOfMessage.

## Live files read
packages/shared/src/ingest.ts (IngestManifestSchema), packages/shared/src/index.ts, deps-api.test.ts (test style), packages/shared/package.json.
