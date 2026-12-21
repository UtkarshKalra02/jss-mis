import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, auditedSoftDelete, type Tx } from "@/db/audit";
import { jobWorkOut, jobWorkReceipt, vendor } from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";
import {
  getJobWork,
  jobWorkRegister,
  receiptsFor,
  vendorLoad,
} from "@/modules/job-work-out/queries";
import {
  MAX_QTY,
  parseReceive,
  parseSendOut,
  receiveSchema,
  sendOutSchema,
  vendorSchema,
} from "@/modules/job-work-out/validation";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * Work sent OUTSIDE — section P17.
 *
 * NOT tests/job-work.test.ts, which is section Z and a different thing
 * entirely. "Job work" means two opposite movements in this factory and both
 * are the normal Indian usage:
 *
 *   section Z  — the CLIENT sends their own material and asks for a process,
 *                so no PO is ever coming (purchase_order.is_job_work).
 *   section P17 — WE send material out to a vendor for a process and want it
 *                back (this file, job_work_out).
 *
 * The two share a name and nothing else. This file was very nearly written over
 * the top of that one.
 *
 * The register's whole value is one computed figure: sent minus what came back.
 * Most of these tests are about that number staying honest across partial
 * returns, voids and over-delivery, because on paper challans it is the number
 * nobody totals.
 */

const TIMEOUT = 60_000;

/** A consignment, with its vendor, against a real open PO item. */
async function makeConsignment(
  tx: Tx,
  opts: { sentQty?: number; sentAt?: string; expectedBack?: string | null } = {},
) {
  const [item] = (
    await tx.execute<{ id: string }>(sql`
      select id from po_item where deleted_at is null and status = 'Open' limit 1
    `)
  ).rows;
  if (!item) return null;

  const v = await auditedInsert(
    SYSTEM_ACTOR,
    vendor,
    { name: uniq("Test Laminators ") },
    tx,
  );

  const out = await auditedInsert(
    SYSTEM_ACTOR,
    jobWorkOut,
    {
      challanNo: await allocateNumber(tx, "JW", "2026-09-01"),
      poItemId: item.id,
      stageCode: "LAMINATION",
      vendorId: v.id,
      sentAt: new Date(opts.sentAt ?? "2026-12-10T10:00:00+05:30"),
      sentQty: opts.sentQty ?? 10_000,
      unit: "Sheet",
      expectedBack: opts.expectedBack ?? null,
    },
    tx,
  );

  return { item, vendor: v, out };
}

async function receive(tx: Tx, outId: string, qty: number, at: string) {
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkReceipt,
    { jobWorkOutId: outId, receivedAt: new Date(at), receivedQty: qty },
    tx,
  );
}

/* -------------------------------------------------------------------------- */
/* The balance                                                                 */
/* -------------------------------------------------------------------------- */

describe("what is still out", () => {
  it("counts a fresh consignment as entirely outstanding", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      const row = await getJobWork(made.out.id, tx);
      expect(row).not.toBeNull();
      expect(row!.sentQty).toBe(10_000);
      expect(row!.receivedQty).toBe(0);
      expect(row!.balanceQty).toBe(10_000);
      expect(row!.receipts).toBe(0);
      expect(row!.isClosed).toBe(false);
    });
  }, TIMEOUT);

  it("adds up partial returns and leaves the shortfall visible", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      await receive(tx, made.out.id, 6_000, "2026-12-12T11:00:00+05:30");
      let row = (await getJobWork(made.out.id, tx))!;
      expect(row.receivedQty).toBe(6_000);
      expect(row.balanceQty).toBe(4_000);
      expect(row.isClosed).toBe(false);

      await receive(tx, made.out.id, 3_900, "2026-12-14T11:00:00+05:30");
      row = (await getJobWork(made.out.id, tx))!;
      expect(row.receivedQty).toBe(9_900);
      expect(row.receipts).toBe(2);

      // THE WHOLE POINT OF THE REGISTER. A hundred sheets did not come back,
      // and the consignment stays open saying so rather than rounding itself
      // closed because "most of it" returned.
      expect(row.balanceQty).toBe(100);
      expect(row.isClosed).toBe(false);
    });
  }, TIMEOUT);

  it("closes only when the receipts actually add up", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      await receive(tx, made.out.id, 10_000, "2026-12-12T11:00:00+05:30");
      const row = (await getJobWork(made.out.id, tx))!;
      expect(row.balanceQty).toBe(0);
      expect(row.isClosed).toBe(true);
      // Days out is not claimed once it is back: "it was out 2 days" and "it has
      // been out 2 days" are different statements and only the second chases.
      expect(row.daysOut).toBeNull();
    });
  }, TIMEOUT);

  it("shows a negative balance rather than hiding an over-delivery", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      await receive(tx, made.out.id, 10_400, "2026-12-12T11:00:00+05:30");
      const row = (await getJobWork(made.out.id, tx))!;

      // Not clamped with GREATEST. More came back than went out, which means
      // somebody mistyped or two consignments were returned on one challan —
      // exactly the mistake worth finding.
      expect(row.balanceQty).toBe(-400);
      expect(row.isClosed).toBe(true);
    });
  }, TIMEOUT);

  it("gives the quantity back when a return is voided", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      const rc = await receive(tx, made.out.id, 10_000, "2026-12-12T11:00:00+05:30");
      expect((await getJobWork(made.out.id, tx))!.isClosed).toBe(true);

      await auditedSoftDelete(SYSTEM_ACTOR, jobWorkReceipt, rc.id, tx);

      const row = (await getJobWork(made.out.id, tx))!;
      expect(row.receivedQty).toBe(0);
      expect(row.balanceQty).toBe(10_000);
      expect(row.isClosed).toBe(false);

      // The voided row stays readable, struck through on screen.
      const history = await receiptsFor(made.out.id, tx);
      expect(history).toHaveLength(1);
      expect(history[0]!.voided).toBe(true);
      expect(history[0]!.receivedQty).toBe(10_000);
    });
  }, TIMEOUT);
});

/* -------------------------------------------------------------------------- */
/* Chasing                                                                     */
/* -------------------------------------------------------------------------- */

describe("the chase list", () => {
  it("calls a consignment overdue only when a date was promised", async () => {
    await inRollback(async (tx) => {
      const promised = await makeConsignment(tx, {
        sentAt: "2026-12-01T10:00:00+05:30",
        expectedBack: "2026-12-05",
      });
      if (!promised) return;
      expect((await getJobWork(promised.out.id, tx))!.isOverdue).toBe(true);

      const unpromised = await makeConsignment(tx, { sentAt: "2026-12-01T10:00:00+05:30" });
      if (!unpromised) return;

      // Equally old, and NOT overdue, because nobody agreed a day. Inventing
      // one would turn "we never agreed" into "they are late" (A2).
      const row = (await getJobWork(unpromised.out.id, tx))!;
      expect(row.expectedBack).toBeNull();
      expect(row.isOverdue).toBe(false);
      expect(row.daysOut).toBeGreaterThan(0);
    });
  }, TIMEOUT);

  it("puts what is still out above what has come back", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;
      await receive(tx, made.out.id, 10_000, "2026-12-12T11:00:00+05:30");

      const stillOut = await makeConsignment(tx, { sentAt: "2026-12-11T10:00:00+05:30" });
      if (!stillOut) return;

      const register = await jobWorkRegister(tx);
      const openRows = register.filter((r) => !r.isClosed);
      const closedRows = register.filter((r) => r.isClosed);

      // Every open consignment sorts before every closed one. The screen is
      // open to answer "what do I chase", not "what happened recently".
      if (openRows.length > 0 && closedRows.length > 0) {
        const firstClosed = register.findIndex((r) => r.isClosed);
        const lastOpen = register.map((r) => r.isClosed).lastIndexOf(false);
        expect(lastOpen).toBeLessThan(firstClosed);
      }
    });
  }, TIMEOUT);

  it("totals what is out per vendor", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx, { sentAt: "2026-12-01T10:00:00+05:30" });
      if (!made) return;

      const load = await vendorLoad(tx);
      const mine = load.find((l) => l.vendorId === made.vendor.id);
      expect(mine).toBeDefined();
      expect(mine!.openConsignments).toBe(1);
      expect(mine!.oldestDaysOut).toBeGreaterThan(0);
    });
  }, TIMEOUT);
});

/* -------------------------------------------------------------------------- */
/* What the database refuses                                                   */
/* -------------------------------------------------------------------------- */

describe("the register refuses", () => {
  it("a return dated before the material left", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      const { threw, message } = await expectFailure(tx, (sp) =>
        receive(sp, made.out.id, 100, "2026-11-01T10:00:00+05:30"),
      );

      // The trigger, not a CHECK: the two timestamps live in different tables
      // and a CHECK cannot reach across a foreign key.
      expect(threw).toBe(true);
      expect(message).toContain("before the material was sent");
    });
  }, TIMEOUT);

  it("a promised return date that falls before the sending", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      const { threw, message } = await expectFailure(tx, (sp) =>
        sp.execute(sql`
          update job_work_out set expected_back = '2026-12-01' where id = ${made.out.id}
        `),
      );
      expect(threw).toBe(true);
      expect(message).toContain("job_work_out_expected_after_sent");
    });
  }, TIMEOUT);

  it("a consignment of nothing", async () => {
    await inRollback(async (tx) => {
      const made = await makeConsignment(tx);
      if (!made) return;

      const { threw } = await expectFailure(tx, (sp) =>
        sp.execute(sql`update job_work_out set sent_qty = 0 where id = ${made.out.id}`),
      );
      expect(threw).toBe(true);
    });
  }, TIMEOUT);

  it("a vendor with a blank name", async () => {
    await inRollback(async (tx) => {
      const { threw } = await expectFailure(tx, (sp) =>
        sp.execute(sql`insert into vendor (name) values ('   ')`),
      );
      expect(threw).toBe(true);
    });
  }, TIMEOUT);

  it("two live vendors with the same name, however it is capitalised", async () => {
    await inRollback(async (tx) => {
      const name = uniq("Shree Lamination ");
      await auditedInsert(SYSTEM_ACTOR, vendor, { name }, tx);

      const { threw } = await expectFailure(tx, (sp) =>
        sp.execute(sql`insert into vendor (name) values (${name.toUpperCase()})`),
      );

      // The entire reason a vendor master exists: in free text, "Shree
      // Lamination" and "SHREE LAMINATION" are two vendors forever and no
      // per-vendor question can be answered.
      expect(threw).toBe(true);
    });
  }, TIMEOUT);
});

/* -------------------------------------------------------------------------- */
/* What the forms refuse                                                       */
/* -------------------------------------------------------------------------- */

describe("the forms", () => {
  // REAL-SHAPED UUIDs. zod 4's `uuid()` enforces the RFC version and variant
  // nibbles, so the lazy 1111-1111-1111 placeholder is rejected as malformed —
  // which cost twenty minutes of thinking the schema was broken when the
  // fixture was.
  const base = {
    poItemId: "11111111-1111-4111-8111-111111111111",
    stageCode: "LAMINATION",
    vendorId: "22222222-2222-4222-8222-222222222222",
    sentAt: "2026-12-10T10:00",
    sentQty: "10000",
    unit: "Sheet",
  };

  it("take a quantity typed with commas", () => {
    const parsed = sendOutSchema.safeParse({ ...base, sentQty: "10,000" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(Number(parsed.data.sentQty)).toBe(10_000);
  });

  it("refuse a fraction of a sheet", () => {
    expect(sendOutSchema.safeParse({ ...base, sentQty: "9900.5" }).success).toBe(false);
  });

  it("refuse a quantity of zero", () => {
    expect(sendOutSchema.safeParse({ ...base, sentQty: "0" }).success).toBe(false);
  });

  it("refuse a promise to return it before it went", () => {
    const parsed = sendOutSchema.safeParse({ ...base, expectedBack: "2026-12-09" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]!.path).toEqual(["expectedBack"]);
    }
  });

  it("accept a promise for the same day it went out", () => {
    expect(sendOutSchema.safeParse({ ...base, expectedBack: "2026-12-10" }).success).toBe(true);
  });

  it("accept a datetime with or without seconds, since browsers differ", () => {
    expect(sendOutSchema.safeParse({ ...base, sentAt: "2026-12-10T10:00" }).success).toBe(true);
    expect(sendOutSchema.safeParse({ ...base, sentAt: "2026-12-10T10:00:30" }).success).toBe(true);
  });

  it("guard against a slipped key without capping real work", () => {
    // UNVERIFIED, and deliberately far above anything this factory sends
    // anywhere — CC11 is the lesson behind that: a cap invented as a typo guard
    // refused real money for weeks and bent the record around itself.
    expect(sendOutSchema.safeParse({ ...base, sentQty: String(MAX_QTY) }).success).toBe(true);
    expect(sendOutSchema.safeParse({ ...base, sentQty: String(MAX_QTY + 1) }).success).toBe(false);
  });

  it("read a form the way the server will", () => {
    const fd = new FormData();
    fd.set("poItemId", base.poItemId);
    fd.set("stageCode", "LAMINATION");
    fd.set("vendorId", base.vendorId);
    fd.set("sentAt", "2026-12-10T10:00");
    fd.set("sentQty", "10,000");
    fd.set("unit", "Sheet");
    fd.set("expectedBack", "");
    fd.set("vendorChallanNo", "");

    const parsed = parseSendOut(fd);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      // Blank optional fields become null, not "".
      expect(parsed.data.expectedBack).toBeNull();
      expect(parsed.data.vendorChallanNo).toBeNull();
      expect(parsed.data.jobCardId).toBeNull();
    }
  });

  it("refuse a return of nothing", () => {
    expect(
      receiveSchema.safeParse({
        jobWorkOutId: base.poItemId,
        receivedAt: "2026-12-12T10:00",
        receivedQty: "0",
      }).success,
    ).toBe(false);
  });

  it("take a return typed with commas", () => {
    const fd = new FormData();
    fd.set("jobWorkOutId", base.poItemId);
    fd.set("receivedAt", "2026-12-12T10:00");
    fd.set("receivedQty", "9,900");
    const parsed = parseReceive(fd);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(Number(parsed.data.receivedQty)).toBe(9_900);
  });

  it("require a vendor to have a name worth reading", () => {
    expect(vendorSchema.safeParse({ name: "S" }).success).toBe(false);
    expect(vendorSchema.safeParse({ name: "Shree Lamination" }).success).toBe(true);
  });
});
