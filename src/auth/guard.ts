import { and, eq, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";

import { db } from "@/db";
import { appUser, rolePermission } from "@/db/schema";

import { currentUser } from "./index";
import {
  can,
  RESOURCES,
  type Access,
  type Grants,
  type Resource,
  type Role,
} from "./roles";

export type ActiveUser = {
  id: string;
  username: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
  /**
   * What an administrator has changed for this person's role, loaded on this
   * request. Empty means the defaults in roles.ts stand, which is the normal
   * case — the table holds differences only.
   */
  grants: Grants;
};

/**
 * Re-reads the signed-in user from the database.
 *
 * The session is a JWT, because Auth.js does not support database sessions
 * with the credentials provider. That means the role and the account status
 * inside it are a SNAPSHOT taken at sign-in, and stay frozen for the life of
 * the token — up to eight hours here.
 *
 * Trusting that snapshot has consequences that are unacceptable for an
 * internal system where access changes are a normal administrative act:
 * deactivating someone would not take effect until their token expired, and
 * demoting a role would leave the old permissions live for the rest of the
 * day. Both fail open, and neither is visible to whoever made the change.
 *
 * So every guarded page pays one indexed lookup to ask the database who this
 * person is NOW. That is the cost of making "deactivate this account" mean
 * what it says.
 */
async function readActiveUser(): Promise<ActiveUser | null> {
  const session = await currentUser();
  if (!session) return null;

  const [row] = await db
    .select({
      id: appUser.id,
      username: appUser.username,
      name: appUser.name,
      role: appUser.role,
      isActive: appUser.isActive,
      mustChangePassword: appUser.mustChangePassword,
    })
    .from(appUser)
    .where(and(eq(appUser.id, session.id), isNull(appUser.deletedAt)))
    .limit(1);

  // Deleted, deactivated, or an id that no longer resolves — all mean the
  // token outlived the account it describes.
  if (!row || !row.isActive) return null;

  /*
   * The second lookup, for the same reason as the first: a permission change
   * has to mean something before the token expires. It is indexed on role and
   * returns only the cells an administrator has actually changed — normally
   * none at all.
   *
   * A resource no longer in the code is SKIPPED rather than carried. Renaming
   * one in code would otherwise leave a row granting something that no longer
   * exists, and nothing would ever say so.
   */
  const overrides = await db
    .select({ resource: rolePermission.resource, access: rolePermission.access })
    .from(rolePermission)
    .where(and(eq(rolePermission.role, row.role), isNull(rolePermission.deletedAt)));

  const known = new Set<string>(RESOURCES);
  const grants: Grants = {};
  for (const o of overrides) {
    if (!known.has(o.resource)) continue;
    grants[o.resource as Resource] = o.access as Access | "none";
  }

  return {
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    mustChangePassword: row.mustChangePassword,
    grants,
  };
}

/**
 * The guard every protected page and server action starts with.
 *
 * requireUser() alone is NOT enough — it proves somebody is signed in, not
 * that they are allowed on this screen. A page that only calls requireUser()
 * is reachable by any authenticated user who types the URL, regardless of what
 * the role matrix says. That is how a screen ends up hidden from the sidebar
 * but open to everyone, which is what happened with FLOOR and /dashboard.
 *
 * Returns the user so callers get authentication, freshness, and authorization
 * in one line, leaving no reason to reach for a weaker helper.
 */
export async function requireAccess(
  resource: Resource,
  access: Access = "read",
): Promise<ActiveUser> {
  const user = await readActiveUser();
  if (!user) redirect("/login");
  if (!can(user, resource, access)) redirect("/forbidden");
  return user;
}

/** Authentication and freshness only, for pages with no single resource. */
export async function requireActiveUser(): Promise<ActiveUser> {
  const user = await readActiveUser();
  if (!user) redirect("/login");
  return user;
}
