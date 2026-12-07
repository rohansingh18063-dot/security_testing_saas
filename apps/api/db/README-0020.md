# Migration 0020: global uniqueness of GitHub installations

`github_installations.installation_id` gets a GLOBAL unique index (`github_installations_installation_id_uq`). 0016 only had `UNIQUE (org_id, installation_id)`, so the same GitHub App installation could be linked by several orgs and the webhook fanned out to all of them.

- Why: an `installation_id` is a small guessable integer. First link wins; a second org that tries gets the callback reason `conflict` (the service checks first through `github_webhook_find_org`, and maps a `23505` race on this index to the same answer).
- Not a proof of ownership. The link flow still does not verify that the person controls the GitHub account that owns the installation. That needs the OAuth-on-install step (`GET /user/installations` with the user token). Production blocker, owner decision pending.
- The migration aborts with a readable error if duplicates already exist (unlink them in the org that does not own the installation, then re-run). It also drops the now redundant plain index `github_installations_installation_idx`.
- Index only: no grants, no policy change. One transaction. Run after 0016-0019.
