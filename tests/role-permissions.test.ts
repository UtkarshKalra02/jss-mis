import { describe, expect, it } from "vitest";

import { ACCESS, can, allowedResources, RESOURCES, type Role } from "@/auth/roles";
import { auditedInsert, SYSTEM_ACTOR, type Tx } from "@/db/audit";
import { rolePermission } from "@/db/schema";
import { PAIRS } from "@/modules/permissions/constants";
import { overridesFor, sheetFor } from "@/modules/permissions/queries";

import { expectFailure, inRollback } from "./helpers";

/**
 * Permissions an administrator can change — 0072.
 *
 * Utkarsh, 1 Jan 2027: *"Make an admin panel so I can take and give perms to
 * people. Only available to ADMIN."*
 */

const set = (tx: Tx, role: Role, resource: string, access: string) =>
  auditedInsert(
    SYSTEM_ACTOR,
    rolePermission,
    { role, resource, access } as never,
    tx,
  );

describe("a bare role still answers from the code", () => {
  it("ignores the database entirely", async () => {
    await inRollback(async (tx) => {
      await set(tx, "FLOOR", "quotation", "write");
      /*
       * THE POINT OF KEEPING BOTH SHAPES. The 1,300-odd tests that pin this
       * matrix are asserting the DESIGN. If a row in a database branch could
       * change their answer, they would stop testing the design and start
       * testing whatever somebody last clicked.
       */
      expect(ACCESS.FLOOR.quotation).toBeUndefined();
      expect(can("FLOOR", "quotation")).toBe(false);
      expect(can("FLOOR", "quotation", "write")).toBe(false);
    });
  });
});

describe("what an override does", () => {
  it("grants something the code withholds", () => {
    expect(can("FLOOR", "quotation", "write")).toBe(false);
    expect(can({ role: "FLOOR", grants: { quotation: "write" } }, "quotation", "write")).toBe(true);
  });

  it("takes away something the code grants, which plain absence cannot", () => {
    expect(can("ADMIN", "client", "write")).toBe(true);
    expect(can({ role: "ADMIN", grants: { client: "none" } }, "client")).toBe(false);
    expect(can({ role: "ADMIN", grants: { client: "none" } }, "client", "write")).toBe(false);
  });

  it("narrows write down to read", () => {
    const narrowed = { role: "ADMIN" as Role, grants: { client: "read" as const } };
    expect(can(narrowed, "client", "read")).toBe(true);
    expect(can(narrowed, "client", "write")).toBe(false);
  });

  it("leaves every other resource alone", () => {
    const one = { role: "FLOOR" as Role, grants: { quotation: "write" as const } };
    for (const r of RESOURCES) {
      if (r === "quotation") continue;
      expect(can(one, r), r).toBe(can("FLOOR", r));
    }
  });

  it("changes what the sidebar offers", () => {
    const before = allowedResources("FLOOR");
    const after = allowedResources({ role: "FLOOR", grants: { quotation: "write" } });
    expect(after).toContain("quotation");
    expect(after.length).toBe(before.length + 1);
  });
});

describe("the database refuses what would lock everybody out", () => {
  it("will not let ADMIN lose the admin screen", async () => {
    await inRollback(async (tx) => {
      for (const level of ["none", "read", "create"]) {
        const refused = await expectFailure(tx, (sp) => set(sp, "ADMIN", "admin", level));
        expect(refused.threw, level).toBe(true);
        expect(refused.message).toContain("role_permission_admin_keeps_admin");
      }
    });
  });

  it("does let ADMIN keep it at write, and does let other roles be changed", async () => {
    await inRollback(async (tx) => {
      await set(tx, "ADMIN", "admin", "write");
      await set(tx, "ACCOUNTS", "admin", "none");
      const sheet = await sheetFor("ACCOUNTS", tx);
      expect(sheet.cells.find((c) => c.resource === "admin")?.effective).toBe("none");
    });
  });

  it("refuses an access word that is not a level", async () => {
    await inRollback(async (tx) => {
      const refused = await expectFailure(tx, (sp) => set(sp, "FLOOR", "material", "superuser"));
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("role_permission_access_known");
    });
  });

  it("refuses the same cell twice", async () => {
    await inRollback(async (tx) => {
      await set(tx, "FLOOR", "material", "none");
      const refused = await expectFailure(tx, (sp) => set(sp, "FLOOR", "material", "read"));
      expect(refused.threw).toBe(true);
      expect(refused.message).toMatch(/role_permission_role_resource_key|duplicate key/i);
    });
  });
});

describe("reading the sheet", () => {
  it("shows the default beside what is in force, and marks only what changed", async () => {
    await inRollback(async (tx) => {
      await set(tx, "FLOOR", "quotation", "write");
      const sheet = await sheetFor("FLOOR", tx);

      const q = sheet.cells.find((c) => c.resource === "quotation")!;
      expect(q.fallback).toBe("none");
      expect(q.effective).toBe("write");
      expect(q.changed).toBe(true);

      expect(sheet.changedCount).toBe(1);
      expect(sheet.cells.filter((c) => c.changed).map((c) => c.resource)).toEqual(["quotation"]);
      expect(sheet.cells).toHaveLength(RESOURCES.length);
    });
  });

  it("skips a row naming a resource that no longer exists in the code", async () => {
    await inRollback(async (tx) => {
      /*
       * Renaming a resource in code leaves its old row behind. Carrying it
       * would mean a grant for a screen nobody can find, sitting in the list
       * inviting somebody to "fix" it. It is ignored instead — by the panel
       * AND by the guard, which is the half that matters.
       */
      await set(tx, "FLOOR", "a_screen_that_was_renamed", "write");
      const grants = await overridesFor("FLOOR", tx);
      expect(Object.keys(grants)).toEqual([]);
      const sheet = await sheetFor("FLOOR", tx);
      expect(sheet.changedCount).toBe(0);
    });
  });
});

describe("the pairing warnings", () => {
  it("every pair names two resources that really exist", () => {
    for (const p of PAIRS) {
      expect(RESOURCES, p.needs).toContain(p.needs);
      expect(RESOURCES, p.alsoNeeds).toContain(p.alsoNeeds);
      expect(p.why.length).toBeGreaterThan(30);
    }
  });

  it("fires when a role has one half of a pair without the other", async () => {
    await inRollback(async (tx) => {
      /* FLOOR may write job work in; take away the party list it needs. */
      await set(tx, "FLOOR", "job_work_party", "none");
      const sheet = await sheetFor("FLOOR", tx);
      const w = sheet.warnings.find((x) => x.alsoNeeds === "job_work_party");
      expect(w, "expected a warning about the party list").toBeDefined();
      expect(w!.needs).toBe("job_work_in");
    });
  });

  it("stays quiet when neither half is granted", async () => {
    await inRollback(async (tx) => {
      await set(tx, "DATA_ENTRY", "job_work_party", "none");
      const sheet = await sheetFor("DATA_ENTRY", tx);
      /* DATA_ENTRY has no job_work_in either, so there is nothing to warn about. */
      expect(sheet.warnings.filter((w) => w.alsoNeeds === "job_work_party")).toEqual([]);
    });
  });
});
