-- ---------------------------------------------------------------------------
-- 0072 — permissions an administrator can change without a developer
--
-- Utkarsh, 1 Jan 2027: "Make an admin panel so I can take and give perms to
-- people. Only available to ADMIN." He chose role-level rather than
-- per-person: one rule per role, so "what can Accounts do" keeps a single
-- answer.
--
-- THIS TABLE HOLDS OVERRIDES ONLY, NOT THE WHOLE MATRIX. An absent row means
-- "use the default written in src/auth/roles.ts". Three reasons:
--
--   1. A new resource added in code arrives with the access it was DESIGNED
--      with. A full snapshot in the database would leave every new screen
--      invisible until somebody noticed and edited a grid.
--   2. "Put it back how it was" is a delete, not a guess at what it was.
--   3. The code stays the documented source of truth, so the decisions written
--      into roles.ts beside each role keep meaning something.
--
-- ADMIN CANNOT LOSE THE ADMIN SCREEN. The CHECK below makes that impossible
-- from the panel, from a script, and from a psql session alike. Without it one
-- wrong click locks every administrator out of the only screen that could undo
-- it, and the way back is a developer with database credentials at night.
-- ---------------------------------------------------------------------------

CREATE TABLE "role_permission" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "role"       "user_role" NOT NULL,
  "resource"   text NOT NULL,
  "access"     text NOT NULL,

  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamptz,

  -- 'none' is a real, stored answer: it is how an administrator TAKES AWAY
  -- something the code grants. Leaving the row out would only restore the
  -- default, which is the opposite of what they asked for.
  CONSTRAINT "role_permission_access_known"
    CHECK ("access" IN ('none', 'read', 'create', 'write')),

  CONSTRAINT "role_permission_resource_not_blank"
    CHECK (btrim("resource") <> ''),

  -- The lockout guard. See the header.
  CONSTRAINT "role_permission_admin_keeps_admin"
    CHECK (NOT ("role" = 'ADMIN' AND "resource" = 'admin' AND "access" <> 'write'))
);

-- One live answer per role and resource. Partial, so a retired override does
-- not stop the same cell being set again later.
CREATE UNIQUE INDEX "role_permission_role_resource_key"
  ON "role_permission" ("role", "resource")
  WHERE "deleted_at" IS NULL;

-- Every guarded page reads this by role, on every request.
CREATE INDEX "role_permission_role_idx"
  ON "role_permission" ("role")
  WHERE "deleted_at" IS NULL;
