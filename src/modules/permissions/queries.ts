import { and, eq, isNull } from "drizzle-orm";

import { ACCESS, RESOURCES, type Access, type Resource, type Role } from "@/auth/roles";
import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { rolePermission } from "@/db/schema";

type Runner = typeof db | Tx;

import { levelOf, PAIRS, type Level } from "./constants";

export type Cell = {
  resource: Resource;
  /** What roles.ts says, which is what "reset" puts back. */
  fallback: Level;
  /** What is in force now. */
  effective: Level;
  changed: boolean;
};

export type RoleSheet = {
  role: Role;
  cells: Cell[];
  changedCount: number;
  /** Pairings this role currently half-satisfies, in the order PAIRS lists them. */
  warnings: { needs: Resource; alsoNeeds: Resource; why: string }[];
};

/** Every override an administrator has set, for one role. */
export async function overridesFor(
  role: Role,
  runner: Runner = db,
): Promise<Partial<Record<Resource, Level>>> {
  const rows = await runner
    .select({ resource: rolePermission.resource, access: rolePermission.access })
    .from(rolePermission)
    .where(and(eq(rolePermission.role, role), isNull(rolePermission.deletedAt)));

  const known = new Set<string>(RESOURCES);
  const out: Partial<Record<Resource, Level>> = {};
  for (const r of rows) {
    /* A resource that no longer exists in code is ignored rather than shown.
       It cannot be acted on, and listing it would invite someone to "fix" a
       row that means nothing. */
    if (!known.has(r.resource)) continue;
    out[r.resource as Resource] = r.access as Level;
  }
  return out;
}

/** The whole sheet for one role, defaults and changes side by side. */
export async function sheetFor(role: Role, runner: Runner = db): Promise<RoleSheet> {
  const set = await overridesFor(role, runner);

  const cells: Cell[] = RESOURCES.map((resource) => {
    const fallback = levelOf(ACCESS[role]?.[resource] as Access | undefined);
    const effective = set[resource] ?? fallback;
    return { resource, fallback, effective, changed: set[resource] !== undefined };
  });

  const level = new Map(cells.map((c) => [c.resource, c.effective] as const));
  const warnings = PAIRS.filter(
    (p) => level.get(p.needs) !== "none" && level.get(p.alsoNeeds) === "none",
  ).map((p) => ({ needs: p.needs, alsoNeeds: p.alsoNeeds, why: p.why }));

  return {
    role,
    cells,
    changedCount: cells.filter((c) => c.changed).length,
    warnings,
  };
}

/** How many cells each role has had changed. Drives the landing list. */
export async function changedCounts(runner: Runner = db): Promise<Record<string, number>> {
  const rows = await runner
    .select({ role: rolePermission.role, resource: rolePermission.resource })
    .from(rolePermission)
    .where(isNull(rolePermission.deletedAt));

  const known = new Set<string>(RESOURCES);
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (!known.has(r.resource)) continue;
    out[r.role] = (out[r.role] ?? 0) + 1;
  }
  return out;
}
