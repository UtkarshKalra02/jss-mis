import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, auditedUpdate, type Tx } from "@/db/audit";
import { design, tooling } from "@/db/schema";
import { allocateNumber, financialYearStart } from "@/lib/numbering";
import { searchTooling, toolingForDesign } from "@/modules/tooling/queries";
import { arrivalLabel, daysOnOrder, isAwaited } from "@/modules/tooling/arrival";
import { parseToolingForm, TOOL_TYPE_PREFIX } from "@/modules/tooling/validation";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * The tooling register, against the real database.
 *
 * Two things here exist only in Postgres and cannot be tested anywhere else:
 * the trigger that derives client_id from the design (I3), and the CHECK
 * constraints — which after 0058 are the name, the numbers, and the rule that
 * a tool cannot arrive before it was ordered (P15).
 *
 * THE TESTS FOR LOCATION, THE REPLACEMENT CHAIN AND INK/PANTONE WERE DELETED
 * with the columns they covered, not skipped. A skipped test for a dropped
 * column is a reminder of nothing; the down file for 0058 is the record of
 * what the schema used to hold.
 */

async function makeClient(tx: Tx, name: string): Promise<string> {
  const [row] = (
    await tx.execute(
      sql`insert into client (code, name) values (${uniq("TL")}, ${name}) returning id`,
    )
  ).rows as { id: string }[];
  return row!.id;
}

async function makeDesign(tx: Tx, clientId: string, jobName: string) {
  return auditedInsert(
    SYSTEM_ACTOR,
    design,
    {
      designCode: uniq("DSN"),
      clientId,
      jobName,
    },
    tx,
  );
}

async function makeTool(
  tx: Tx,
  over: Partial<{
    toolType: "PLATE" | "FOIL_BLOCK" | "DIE" | "EMBOSS_BLOCK";
    name: string;
    designId: string | null;
    clientId: string | null;
    condition: "Good" | "Worn" | "Damaged" | "Scrapped";
    status: "Ordered" | "In House" | "With Vendor" | "Issued to Floor" | "Lost";
    orderedDate: string | null;
    receivedDate: string | null;
    vendor: string | null;
  }> = {},
) {
  const toolType = over.toolType ?? "DIE";
  return auditedInsert(
    SYSTEM_ACTOR,
    tooling,
    {
      toolNo: await allocateNumber(tx, TOOL_TYPE_PREFIX[toolType], "2026-05-01"),
      toolType,
      name: over.name ?? "Test die",
      designId: over.designId ?? null,
      clientId: over.clientId ?? null,
      condition: over.condition ?? "Good",
      status: over.status ?? "In House",
      orderedDate: over.orderedDate ?? null,
      receivedDate: over.receivedDate ?? null,
      vendor: over.vendor ?? null,
    },
    tx,
  );
}

describe("tool numbers", () => {
  it("uses a different prefix per type, from the shared allocator", () => {
    expect(TOOL_TYPE_PREFIX).toEqual({
      PLATE: "PLT",
      FOIL_BLOCK: "FBL",
      DIE: "DIE",
      EMBOSS_BLOCK: "EMB",
    });
  });

  it("allocates PREFIX-YYYY-NNNN from the made date, not from today", async () => {
    // F10: a die cut in March belongs to that financial year whether it is
    // entered that week or a year later.
    await inRollback(async (tx) => {
      expect(await allocateNumber(tx, "DIE", "2026-05-01")).toMatch(/^DIE-2026-\d{4}$/);
      expect(await allocateNumber(tx, "PLT", "2026-03-20")).toMatch(/^PLT-2025-\d{4}$/);
      expect(await allocateNumber(tx, "FBL", "2026-05-01")).toMatch(/^FBL-2026-\d{4}$/);
      expect(await allocateNumber(tx, "EMB", "2026-05-01")).toMatch(/^EMB-2026-\d{4}$/);
      expect(financialYearStart("2026-03-20")).toBe(2025);
    });
  });

  it("keeps its own series per prefix", async () => {
    await inRollback(async (tx) => {
      const die = await allocateNumber(tx, "DIE", "2026-05-01");
      const plate = await allocateNumber(tx, "PLT", "2026-05-01");
      // Two series, not one shared counter.
      expect(die.split("-")[2]).toBe(plate.split("-")[2]);
    });
  });
});

describe("client_id is derived from the design (I3)", () => {
  it("takes the client from the design, ignoring what was passed", async () => {
    // The trigger exists so a psql session cannot create the disagreement
    // either — a tool naming one client while pointing at another client's
    // design is invisible until the die is sent to the wrong customer.
    await inRollback(async (tx) => {
      const right = await makeClient(tx, "Design Owner Co");
      const wrong = await makeClient(tx, "Somebody Else Co");
      const d = await makeDesign(tx, right, "Owner carton");

      const tool = await makeTool(tx, { designId: d.id, clientId: wrong });

      const [row] = await tx.select().from(tooling).where(eq(tooling.id, tool.id));
      expect(row!.clientId).toBe(right);
      expect(row!.clientId).not.toBe(wrong);
    });
  });

  it("corrects the client when the design is changed later", async () => {
    await inRollback(async (tx) => {
      const a = await makeClient(tx, "First Co");
      const b = await makeClient(tx, "Second Co");
      const designA = await makeDesign(tx, a, "A carton");
      const designB = await makeDesign(tx, b, "B carton");

      const tool = await makeTool(tx, { designId: designA.id });
      await auditedUpdate(SYSTEM_ACTOR, tooling, tool.id, { designId: designB.id }, tx);

      const [row] = await tx.select().from(tooling).where(eq(tooling.id, tool.id));
      expect(row!.clientId).toBe(b);
    });
  });

  it("leaves the client alone on generic tooling with no design", async () => {
    // Tooling with no design can still belong to a client, which is why the
    // column is stored rather than always read through the design.
    await inRollback(async (tx) => {
      const c = await makeClient(tx, "Generic Tooling Co");
      const tool = await makeTool(tx, { designId: null, clientId: c });

      const [row] = await tx.select().from(tooling).where(eq(tooling.id, tool.id));
      expect(row!.clientId).toBe(c);
    });
  });
});

describe("what the database refuses", () => {
  it("refuses a tool that arrived before it was ordered", async () => {
    await inRollback(async (tx) => {
      const result = await expectFailure(tx, (sp) =>
        makeTool(sp, { orderedDate: "2026-05-10", receivedDate: "2026-05-09" }),
      );
      expect(result.threw).toBe(true);
      expect(result.message).toContain("tooling_received_after_ordered");
    });
  });

  it("allows arrival on the same day it was ordered", async () => {
    await inRollback(async (tx) => {
      const tool = await makeTool(tx, {
        orderedDate: "2026-05-10",
        receivedDate: "2026-05-10",
      });
      expect(tool.receivedDate).toBe("2026-05-10");
    });
  });

  it("allows either date alone — an old die was never ordered, a new one has not come", async () => {
    await inRollback(async (tx) => {
      const onOrder = await makeTool(tx, { status: "Ordered", orderedDate: "2026-05-10" });
      expect(onOrder.receivedDate).toBeNull();

      const legacy = await makeTool(tx, { receivedDate: "2020-01-01" });
      expect(legacy.orderedDate).toBeNull();
    });
  });

  it("refuses a blank name", async () => {
    await inRollback(async (tx) => {
      const result = await expectFailure(tx, (sp) => makeTool(sp, { name: " " }));
      expect(result.message).toContain("tooling_name_not_blank");
    });
  });

  it("refuses negative impressions and cost", async () => {
    await inRollback(async (tx) => {
      const tool = await makeTool(tx);

      const impressions = await expectFailure(tx, (sp) =>
        auditedUpdate(SYSTEM_ACTOR, tooling, tool.id, { impressionsUsed: -1 }, sp),
      );
      expect(impressions.message).toContain("tooling_impressions_non_negative");

      const cost = await expectFailure(tx, (sp) =>
        auditedUpdate(SYSTEM_ACTOR, tooling, tool.id, { cost: "-5.00" }, sp),
      );
      expect(cost.message).toContain("tooling_cost_non_negative");
    });
  });
});

describe("finding a tool", () => {
  it("searches by VENDOR, which is what the register is for now (P15)", async () => {
    await inRollback(async (tx) => {
      const vendor = uniq("Modern Dies ");
      await makeTool(tx, { name: "Findable die", vendor, orderedDate: "2026-05-01" });

      const found = await searchTooling({ query: vendor }, tx);
      expect(found.map((t) => t.vendor)).toContain(vendor);
    });
  });

  it("searches by name, tool number, client and design too", async () => {
    await inRollback(async (tx) => {
      const c = await makeClient(tx, uniq("Searchable Client "));
      const d = await makeDesign(tx, c, uniq("Searchable Job "));
      const tool = await makeTool(tx, { designId: d.id, name: uniq("Searchable Die ") });

      for (const q of [tool.toolNo, tool.name, d.designCode, d.jobName]) {
        const found = await searchTooling({ query: q }, tx);
        expect(found.map((t) => t.id), q).toContain(tool.id);
      }
    });
  });

  it("filters by type, condition and status independently", async () => {
    await inRollback(async (tx) => {
      const vendor = uniq("Filter Dies ");
      await makeTool(tx, { toolType: "DIE", condition: "Good", vendor });
      await makeTool(tx, { toolType: "PLATE", condition: "Damaged", status: "Lost", vendor });

      const dies = await searchTooling({ query: vendor, toolType: "DIE" }, tx);
      expect(dies).toHaveLength(1);
      expect(dies[0]!.toolType).toBe("DIE");

      const damaged = await searchTooling({ query: vendor, condition: "Damaged" }, tx);
      expect(damaged).toHaveLength(1);

      const lost = await searchTooling({ query: vendor, status: "Lost" }, tx);
      expect(lost).toHaveLength(1);
    });
  });

  it("ignores a nonsense filter from a hand-edited URL rather than throwing", async () => {
    await inRollback(async (tx) => {
      const found = await searchTooling({ toolType: "NOT_A_TYPE" }, tx);
      expect(found).toHaveLength(0);
    });
  });

  it("never returns a removed tool", async () => {
    await inRollback(async (tx) => {
      const vendor = uniq("Deleted Dies ");
      const tool = await makeTool(tx, { vendor });
      await tx.update(tooling).set({ deletedAt: new Date() }).where(eq(tooling.id, tool.id));

      expect(await searchTooling({ query: vendor }, tx)).toHaveLength(0);
    });
  });

  it("lists the tooling attached to one design", async () => {
    await inRollback(async (tx) => {
      const c = await makeClient(tx, "Panel Co");
      const d = await makeDesign(tx, c, "Panel carton");

      await makeTool(tx, { designId: d.id, toolType: "DIE", receivedDate: "2026-04-04" });
      await makeTool(tx, { designId: d.id, toolType: "PLATE", orderedDate: "2026-05-05" });
      await makeTool(tx, { designId: null, receivedDate: "2026-06-06" });

      const attached = await toolingForDesign(d.id, tx);
      expect(attached).toHaveLength(2);
      // The arrival dates and the condition come back with the row, so the
      // design screen does not have to open the register to answer "has it
      // come" (P15, replacing I8's "where is it").
      expect(attached.map((t) => t.receivedDate ?? t.orderedDate).sort()).toEqual([
        "2026-04-04",
        "2026-05-05",
      ]);
      expect(attached.every((t) => t.condition.length > 0)).toBe(true);
    });
  });
});

describe("the tooling form contract", () => {
  const base = () => {
    const form = new FormData();
    form.set("toolType", "DIE");
    form.set("name", "Fertilina die");
    form.set("condition", "Good");
    form.set("status", "In House");
    return form;
  };

  it("accepts a form with only the required fields rendered", () => {
    // G10: FormData.get() returns null for a field the form did not render,
    // and neither date is rendered as required.
    const parsed = parseToolingForm(base());
    expect(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues)).toBe(true);
  });

  it("refuses arrival before order, with a sentence rather than a constraint name", () => {
    const form = base();
    form.set("orderedDate", "2026-05-10");
    form.set("receivedDate", "2026-05-09");
    const parsed = parseToolingForm(form);

    expect(parsed.success).toBe(false);
    expect(parsed.success === false && parsed.error.issues[0]!.message).toContain(
      "cannot have arrived before",
    );
  });

  it("accepts both dates blank — neither is required", () => {
    const form = base();
    form.set("orderedDate", "");
    form.set("receivedDate", "");
    const parsed = parseToolingForm(form);
    expect(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues)).toBe(true);
  });

  it("treats an empty optional field the same as an absent one", () => {
    const form = base();
    form.set("cost", "");
    form.set("designId", "");
    form.set("impressionsUsed", "");

    const parsed = parseToolingForm(form);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.cost).toBeUndefined();
    expect(parsed.success && parsed.data.designId).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/* Ordered, and receiving a tool (I11, rebuilt by P15)                         */
/* -------------------------------------------------------------------------- */

describe("the outstanding list", () => {
  it("puts tools still on order above tools that arrived", async () => {
    await inRollback(async (tx) => {
      const vendor = uniq("Sort Dies ");
      const arrived = await makeTool(tx, {
        vendor,
        name: "Arrived die",
        orderedDate: "2026-01-01",
        receivedDate: "2026-01-20",
      });
      const waiting = await makeTool(tx, {
        vendor,
        name: "Waiting die",
        status: "Ordered",
        orderedDate: "2026-02-01",
      });

      const rows = await searchTooling({ query: vendor }, tx);
      const order = rows.map((t) => t.id);
      expect(order.indexOf(waiting.id)).toBeLessThan(order.indexOf(arrived.id));
    });
  });

  it("puts the oldest outstanding order at the very top", async () => {
    await inRollback(async (tx) => {
      const vendor = uniq("Age Dies ");
      const newer = await makeTool(tx, {
        vendor,
        name: "Newer order",
        status: "Ordered",
        orderedDate: "2026-03-01",
      });
      const older = await makeTool(tx, {
        vendor,
        name: "Older order",
        status: "Ordered",
        orderedDate: "2026-01-01",
      });

      const order = (await searchTooling({ query: vendor }, tx)).map((t) => t.id);
      expect(order.indexOf(older.id)).toBeLessThan(order.indexOf(newer.id));
    });
  });
});

/* -------------------------------------------------------------------------- */
/* How arrival reads on screen                                                 */
/* -------------------------------------------------------------------------- */

describe("the arrival label", () => {
  const base = { status: "In House", orderedDate: null, receivedDate: null };

  it("says when it arrived, once it has", () => {
    expect(arrivalLabel({ ...base, receivedDate: "2026-05-20" })).toContain("Received");
  });

  it("names the vendor and says it is outstanding while it is", () => {
    const label = arrivalLabel({
      ...base,
      status: "Ordered",
      orderedDate: "2026-05-01",
      vendor: "Modern Dies",
    });
    expect(label).toContain("Modern Dies");
    expect(label).toContain("not received");
  });

  it("never renders a blank for a tool with no dates at all", () => {
    // The old dies already in the racks. Not missing data — never ordered.
    expect(arrivalLabel(base).length).toBeGreaterThan(0);
    expect(arrivalLabel({ ...base, status: "Ordered" })).toBe("On order");
  });

  it("knows a tool is still awaited, and stops once it lands", () => {
    expect(isAwaited({ ...base, status: "Ordered", orderedDate: "2026-05-01" })).toBe(true);
    expect(
      isAwaited({ ...base, status: "Ordered", orderedDate: "2026-05-01", receivedDate: "2026-05-09" }),
    ).toBe(false);
    expect(isAwaited(base)).toBe(false);
  });

  it("counts days on order only while it is actually out", () => {
    const today = new Date("2026-05-11T00:00:00");
    expect(daysOnOrder({ ...base, status: "Ordered", orderedDate: "2026-05-01" }, today)).toBe(10);

    // Arrived, so there is no count to show.
    expect(
      daysOnOrder({ ...base, orderedDate: "2026-05-01", receivedDate: "2026-05-09" }, today),
    ).toBeNull();

    // Never ordered.
    expect(daysOnOrder(base, today)).toBeNull();
  });

  it("never reports a negative wait for an order dated in the future", () => {
    const today = new Date("2026-05-01T00:00:00");
    expect(daysOnOrder({ ...base, status: "Ordered", orderedDate: "2026-05-10" }, today)).toBe(0);
  });
});
