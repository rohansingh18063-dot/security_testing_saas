-- 0035_github_installation_proof.sql
-- GitHub installation-ownership proof (D-2026-27 open decision 1, OWNER-DECISIONS item 5).
-- Until now an installation_id could be linked by whoever completed the callback with a valid signed state; nothing
-- proved that the linking user controls that installation. The callback now requires GitHub's OAuth-on-install `code`,
-- exchanges it, and checks GET /user/installations. This migration adds the storage that flow needs:
--   1. github_install_state_nonces: makes the signed install state SINGLE-USE (replay -> callback 'invalid_state').
--   2. github_installation_proofs: APPEND-ONLY evidence (which GitHub user proved control, and when).
-- The global unique index on installation_id (0020) is kept untouched. Same RLS style as 0016/0020: ENABLE + FORCE,
-- tenant_isolation for audit_app, migrator_all for audit_migrator. audit_app gets no UPDATE/DELETE on either table.
-- Existing links made before this migration have no proof row (legacy); they are not deleted here.
BEGIN;

CREATE TABLE IF NOT EXISTS github_install_state_nonces (
  nonce   text PRIMARY KEY CHECK (length(nonce) BETWEEN 8 AND 128),
  org_id  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS github_install_state_nonces_used_idx ON github_install_state_nonces (used_at);

CREATE TABLE IF NOT EXISTS github_installation_proofs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  installation_id     bigint NOT NULL CHECK (installation_id > 0),
  -- Deliberately NO foreign key: the evidence outlives an unlink (the installation row is deleted on unlink).
  installation_row_id uuid,
  linked_by_user_id   uuid NOT NULL,
  github_user_id      bigint NOT NULL CHECK (github_user_id > 0),
  github_login        text NOT NULL CHECK (length(github_login) BETWEEN 1 AND 100),
  state_nonce         text NOT NULL UNIQUE CHECK (length(state_nonce) BETWEEN 8 AND 128),
  verified_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS github_installation_proofs_org_inst_idx
  ON github_installation_proofs (org_id, installation_id, verified_at DESC);

-- ---- RLS: github_install_state_nonces
ALTER TABLE github_install_state_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_install_state_nonces FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON github_install_state_nonces FROM audit_app;
GRANT SELECT, INSERT ON github_install_state_nonces TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON github_install_state_nonces;
CREATE POLICY tenant_isolation ON github_install_state_nonces TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON github_install_state_nonces;
CREATE POLICY migrator_all ON github_install_state_nonces TO audit_migrator USING (true) WITH CHECK (true);

-- ---- RLS: github_installation_proofs (append-only for audit_app)
ALTER TABLE github_installation_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_installation_proofs FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON github_installation_proofs FROM audit_app;
GRANT SELECT, INSERT ON github_installation_proofs TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON github_installation_proofs;
CREATE POLICY tenant_isolation ON github_installation_proofs TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON github_installation_proofs;
CREATE POLICY migrator_all ON github_installation_proofs TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
