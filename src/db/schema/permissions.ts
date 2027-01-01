import { sql } from "drizzle-orm";
import { pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { baseColumns } from "./_shared";
import { userRoleEnum } from "./enums";

/**
 * role_permission — 0072.
 *
 * Permission changes an administrator makes, OVERLAYING the defaults written
 * in src/auth/roles.ts. Only the differences live here: no row means "use the
 * default", so a resource added in code arrives with the access it was
 * designed with, and "put it back" is a delete rather than a guess.
 *
 * `access` carries one value the code matrix has no word for: 'none'. That is
 * how a grant the code makes gets TAKEN AWAY — leaving the row out would only
 * restore the default, which is the opposite.
 *
 * The database refuses to let ADMIN lose the admin screen. That guard is in
 * the migration rather than only here, so a script or a psql session cannot do
 * what the panel will not.
 */
export const rolePermission = pgTable(
  "role_permission",
  {
    ...baseColumns(),
    role: userRoleEnum().notNull(),
    /* Text, not an enum: the resource list lives in code and grows with it. */
    resource: text().notNull(),
    access: text().notNull(),
  },
  (t) => [
    uniqueIndex("role_permission_role_resource_key")
      .on(t.role, t.resource)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export type RolePermission = typeof rolePermission.$inferSelect;
