"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { ACCESS, RESOURCES, ROLES, type Access, type Resource, type Role } from "@/auth/roles";
import { db } from "@/db";
import { auditedInsert, auditedSoftDelete, auditedUpdate, type Actor, type Tx } from "@/db/audit";
import { rolePermission } from "@/db/schema";
import { actionError } from "@/lib/action-error";

import { isLevel, levelOf, type Level } from "./constants";

export type FormState = { ok: boolean; error: string | null; message?: string };

const fail = (error: string): FormState => ({ ok: false, error });

function revalidate() {
  /* Permissions decide what the sidebar shows, so the whole shell is stale. */
  revalidatePath("/", "layout");
}

async function requireAdmin(): Promise<Actor & { role: Role }> {
  const user = await requireAccess("admin", "write");
  return { id: user.id, role: user.role };
}

function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

function isResource(v: unknown): v is Resource {
  return typeof v === "string" && (RESOURCES as readonly string[]).includes(v);
}

/**
 * The two refusals that are about not being locked out, rather than about
 * policy.
 *
 * The database refuses the first of these too. It is checked here as well so
 * the person gets a sentence rather than a constraint name — and the database
 * keeps it because a script or a psql session must not be able to do what the
 * panel will not.
 */
function guardLockout(actor: { role: Role }, role: Role, resource: Resource, level: Level) {
  if (resource !== "admin") return;
  if (level === "write") return;

  if (role === "ADMIN") {
    throw new Error(
      "Admin has to keep the admin screen. Taking it away would lock every administrator out of the only screen that can put it back.",
    );
  }
  if (role === actor.role) {
    throw new Error(
      `You are signed in as ${role}. Taking the admin screen away from your own role would lock you out of this page, and you could not undo it.`,
    );
  }
}

/** Writes one cell, or clears it when the value matches the code default. */
async function setCell(
  tx: Tx,
  actor: Actor,
  role: Role,
  resource: Resource,
  level: Level,
): Promise<"set" | "cleared" | "unchanged"> {
  const [existing] = await tx
    .select({ id: rolePermission.id, access: rolePermission.access })
    .from(rolePermission)
    .where(
      and(
        eq(rolePermission.role, role),
        eq(rolePermission.resource, resource),
        isNull(rolePermission.deletedAt),
      ),
    )
    .limit(1);

  const fallback = levelOf(ACCESS[role]?.[resource] as Access | undefined);

  /*
   * BACK TO THE DEFAULT MEANS NO ROW, NOT A ROW SAYING THE DEFAULT. Storing it
   * would freeze today's design into the database: change the default in code
   * later — which is how every decision in roles.ts is recorded — and a role
   * that was never deliberately changed would silently keep the old answer.
   */
  if (level === fallback) {
    if (!existing) return "unchanged";
    await auditedSoftDelete(actor, rolePermission, existing.id, tx);
    return "cleared";
  }

  if (existing) {
    if (existing.access === level) return "unchanged";
    await auditedUpdate(actor, rolePermission, existing.id, { access: level }, tx);
    return "set";
  }

  await auditedInsert(actor, rolePermission, { role, resource, access: level } as never, tx);
  return "set";
}

/**
 * Saves a whole role's sheet at once.
 *
 * One submit for the role rather than one per cell, because a permission
 * change is usually a sentence — "Punit does job work now" — and that is three
 * or four cells that should land together or not at all.
 */
export async function saveRolePermissionsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAdmin();

    const role = formData.get("role");
    if (!isRole(role)) return fail("Which role?");

    let changed = 0;
    let restored = 0;

    await db.transaction(async (tx) => {
      for (const resource of RESOURCES) {
        const raw = formData.get(`level:${resource}`);
        /* A resource missing from the submission is left exactly as it is —
           a half-rendered form must not clear what it failed to draw. */
        if (raw === null) continue;
        if (!isLevel(raw)) throw new Error(`"${String(raw)}" is not an access level.`);
        if (!isResource(resource)) continue;

        guardLockout(actor, role, resource, raw);

        const outcome = await setCell(tx, actor, role, resource, raw);
        if (outcome === "set") changed += 1;
        if (outcome === "cleared") restored += 1;
      }
    });

    revalidate();

    if (changed === 0 && restored === 0) {
      return { ok: true, error: null, message: "Nothing to change." };
    }
    const parts = [
      changed > 0 ? `${changed} ${changed === 1 ? "permission" : "permissions"} changed` : null,
      restored > 0 ? `${restored} back to the default` : null,
    ].filter(Boolean);
    return {
      ok: true,
      error: null,
      message: `${parts.join(", ")}. It applies the next time they load a page.`,
    };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not save those permissions."));
  }
}

/** Puts one role back to what roles.ts says, by removing every override. */
export async function resetRoleAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAdmin();

    const role = formData.get("role");
    if (!isRole(role)) return fail("Which role?");

    let removed = 0;
    await db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: rolePermission.id })
        .from(rolePermission)
        .where(and(eq(rolePermission.role, role), isNull(rolePermission.deletedAt)));

      for (const r of rows) {
        await auditedSoftDelete(actor, rolePermission, r.id, tx);
        removed += 1;
      }
    });

    revalidate();
    return {
      ok: true,
      error: null,
      message:
        removed === 0
          ? "That role was already on the defaults."
          : `${removed} ${removed === 1 ? "change" : "changes"} undone. ${role} is back to the defaults.`,
    };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not reset that role."));
  }
}
