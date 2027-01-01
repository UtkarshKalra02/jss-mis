-- ===========================================================================
-- DOWN for 0072.
--
-- Dropping this table discards every permission change an administrator has
-- made, and the system falls back to the defaults in src/auth/roles.ts. That
-- is the correct behaviour for a rollback — the code that reads the table is
-- going away with it — but it is not recoverable, so read the rows out first
-- if any have been set:
--
--   select role, resource, access from role_permission where deleted_at is null;
-- ===========================================================================

DROP INDEX IF EXISTS "role_permission_role_idx";
DROP INDEX IF EXISTS "role_permission_role_resource_key";
DROP TABLE IF EXISTS "role_permission";
