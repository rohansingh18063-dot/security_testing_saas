-- 0020_github_installation_unique.sql
-- Phase 2 / GitHub installation ownership (reviewer decision, conservative variant).
-- 0016 made (org_id, installation_id) unique, so two orgs could link the SAME GitHub App installation and the webhook
-- fanned out to every linked org. An installation_id is a small integer anyone can guess, so an attacker org that
-- linked a victim's installation could browse and ingest the victim's repositories. First link wins: this adds a
-- GLOBAL unique index on installation_id. The service additionally refuses the link up front (callback reason
-- 'conflict') and maps a 23505 race on this index to the same answer.
-- NOT a proof of ownership: that needs GitHub's OAuth-on-install step (GET /user/installations), which is not built.
-- Same style as 0016: one transaction, IF NOT EXISTS, nothing granted or revoked (index only).
BEGIN;

-- Fail with a readable message (and change nothing) if data from before this rule already has duplicates.
-- Resolve by unlinking the installation in the org that does not own it, then re-run the migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM github_installations GROUP BY installation_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'github_installations has an installation_id linked by more than one org; unlink the duplicates first'
      USING ERRCODE = '23505';
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS github_installations_installation_id_uq
  ON github_installations (installation_id);

-- The plain index from 0016 is now redundant (the unique index serves github_webhook_find_org's lookup).
DROP INDEX IF EXISTS github_installations_installation_idx;

COMMIT;
