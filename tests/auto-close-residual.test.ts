import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, type Tx } from "@/db/audit";
import { dispatch, dispatchLine, poItem, purchaseOrder } from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";

import { inRollback, uniq } from "./helpers";

/**
 * Small residuals close themselves once the month turns (T1).
 *
 * MOST OF THESE TESTS ASSERT THAT IT DOES NOT FIRE. The rule's whole risk is
 * closing something it should not — an order nobody printed, a promise that
 * has not come due, a residual that is still worth running — and those are
 * silent failures: an item simply stops appearing on the pending list and
 * nobody goes looking for it. The one happy path is the easy part.
 *
 * Run against the real database, because the rule lives in a plpgsql function
 * fired by triggers. A mock would test the mock.
 */

/** A client, an order, and one item committed `monthsAgo` months back. */
async function makeItem(
  tx: Tx,
  opts: { orderedQty: number; monthsAgo: number | null },
) {
  const [c] = (
    await tx.execute(
      sql`insert into client (code, name) values (${uniq("AC")}, 'Auto Close Co') returning id`,
    )
  ).rows as { id: string }[];

  const order = await auditedInsert(
    SYSTEM_ACTOR,
    purchaseOrder,
    {
      internalNo: await allocateNumber(tx, "PO", "2026-01-05"),
      clientId: c!.id,
      poDate: "2026-01-05",
    },
    tx,
  );

  /*
   * Committed date is built from today_ist(), never a typed date (C10) — and
   * by whole months, because the rule compares month to month. "One month ago"
   * on the 31st has to land inside the previous month, so this takes the first
   * of the month and steps back, rather than subtracting 30 days.
   */
  const committed =
    opts.monthsAgo === null
      ? null
      : (
          (
            await tx.execute(sql`
              select (date_trunc('month', today_ist()) - (${opts.monthsAgo}::integer || ' month')::interval
                     )::date::text as d
            `)
          ).rows as { d: string }[]
        )[0]!.d;

  const item = await auditedInsert(
    SYSTEM_ACTOR,
    poItem,
    {
      itemCode: await allocateNumber(tx, "ITM", "2026-01-05"),
      purchaseOrderId: order.id,
      itemName: "Auto close carton",
      orderedQty: opts.orderedQty,
      committedDate: committed,
    },
    tx,
  );

  return { clientId: c!.id, itemId: item.id };
}

async function deliver(tx: Tx, clientId: string, itemId: string, qty: number) {
  const [d] = (await tx.execute(sql`select today_ist()::text as d`)).rows as { d: string }[];

  const head = await auditedInsert(
    SYSTEM_ACTOR,
    dispatch,
    {
      dispatchNo: await allocateNumber(tx, "DN", d!.d),
      clientId,
      dispatchDate: d!.d,
      status: "Dispatched",
    },
    tx,
  );

  await auditedInsert(
    SYSTEM_ACTOR,
    dispatchLine,
    { dispatchId: head.id, poItemId: itemId, qty },
    tx,
  );
}

async function statusOf(tx: Tx, itemId: string): Promise<string> {
  const rows = (
    await tx.execute(sql`select status from po_item where id = ${itemId}`)
  ).rows as { status: string }[];
  return rows[0]!.status;
}

describe("auto-closing a small residual", () => {
  /*
   * REWRITTEN FOR 0065 (31 Dec 2026). Every test in this block used to deliver
   * 8,900 of 10,000 — a 1,100 residual — and three of them went on passing
   * after the percentage test landed FOR THE WRONG REASON: 1,100 is 11% of
   * 10,000, so they were refusing to close on the share rather than on the
   * month or the missing committed date they were named for. A test that
   * passes for a reason it does not name is worse than one that fails.
   *
   * So each test below uses a residual that is unambiguously inside or outside
   * the test it is about, and nothing else.
   */

  it("closes a residual that is small in both senses", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 9_200);
      // 800 pending: 8% of the order, and under 1,500 pieces.
      expect(await statusOf(tx, itemId)).toBe("Closed");
    });
  });

  /*
   * THE CASE 0043 WAS WRITTEN FOR NO LONGER CLOSES, and that is worth a test
   * of its own rather than a comment. Its header reads: "The case it is for:
   * 10,000 ordered, 8,900 delivered, 1,100 still owed. That 1,100 is never
   * going to be printed." That residual is ELEVEN per cent, so Utkarsh's 10%
   * threshold excludes the founding example by one point.
   *
   * Pinned deliberately. The threshold is a setting, so if this turns out to
   * be the wrong line it is one row in Admin — but nobody should discover the
   * change by noticing a job that stopped retiring itself.
   */
  it("does NOT close an eleven per cent residual, the original 0043 example", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 8_900);
      // 1,100 pending: under 1,500 pieces, but 11% of the order.
      expect(await statusOf(tx, itemId)).toBe("Open");
    });
  });

  /*
   * THE BOUNDARY, pinned because it is the roundest case somebody will try.
   * "Owed below 10%" is read strictly: 1,000 of 10,000 is AT 10%, not below it,
   * so it stays open. The piece threshold has always been strict in the same
   * way (pending < 1500), so the pair are consistent.
   *
   * Two tests in manual-close.test.ts were built on a 1,000-of-10,000 residual
   * and silently stopped testing what they named when this landed, which is why
   * the case is now written down here.
   */
  it("does NOT close a residual sitting exactly on the share, only below it", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 9_000);
      expect(await statusOf(tx, itemId)).toBe("Open");

      // One piece fewer owed and it is below the line, so it goes.
      await deliver(tx, clientId, itemId, 1);
      expect(await statusOf(tx, itemId)).toBe("Closed");
    });
  });

  it("does NOT close an item nobody has delivered against", async () => {
    await inRollback(async (tx) => {
      // 1,200 ordered is under the piece threshold from the day it is placed.
      // The share test now refuses it too — a whole order is 100% owed — but
      // the dispatched > 0 guard stays as the thing that states the intent.
      const { itemId } = await makeItem(tx, { orderedQty: 1_200, monthsAgo: 1 });
      expect(await statusOf(tx, itemId)).toBe("Open");
    });
  });

  it("does NOT close a residual that is still worth printing", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 7_000);
      // 3,000 pending — over both thresholds.
      expect(await statusOf(tx, itemId)).toBe("Open");
    });
  });

  /* ---------------------------------------------------------------------- */
  /* Both tests must hold — 0065                                             */
  /* ---------------------------------------------------------------------- */

  /*
   * THE SMALL-ORDER END. These three were sitting on production on 31 Dec,
   * about to be written off by the piece threshold alone: 290 of 1,000 (29%),
   * 1,000 of 3,000 (33%) and 1,105 of 5,000 (22%). Abandoning a third of an
   * order because the balance happens to be under 1,500 pieces is not what the
   * rule was for.
   */
  it.each([
    { ordered: 1_000, delivered: 710, pct: 29 },
    { ordered: 3_000, delivered: 2_000, pct: 33 },
    { ordered: 5_000, delivered: 3_895, pct: 22 },
  ])(
    "does NOT close $ordered ordered with $pct% owed, though the pieces are few",
    async ({ ordered, delivered }) => {
      await inRollback(async (tx) => {
        const { clientId, itemId } = await makeItem(tx, { orderedQty: ordered, monthsAgo: 1 });
        await deliver(tx, clientId, itemId, delivered);
        expect(await statusOf(tx, itemId)).toBe("Open");
      });
    },
  );

  /*
   * THE LARGE-ORDER END. 10% of a 108,000-piece order is 10,800 pieces — two
   * such orders were open on 31 Dec. The share test alone would abandon that
   * much product with nobody deciding, so the piece threshold stays as the
   * ceiling.
   */
  it("does NOT close a 9% residual that is thousands of pieces", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 108_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 98_000);
      // 10,000 pending: 9.3% of the order, but far over 1,500 pieces.
      expect(await statusOf(tx, itemId)).toBe("Open");
    });
  });

  /* ---------------------------------------------------------------------- */
  /* The month wait is gone — 0065                                           */
  /* ---------------------------------------------------------------------- */

  /*
   * Utkarsh, 31 Dec: "close on quantity alone". Until 0065 a balance was held
   * open until its committed month had passed, so a promise still in date was
   * never written off early. Both of the tests below ASSERTED THE OPPOSITE
   * until today.
   */
  it("closes while the committed date is still in this month", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 0 });
      await deliver(tx, clientId, itemId, 9_200);
      expect(await statusOf(tx, itemId)).toBe("Closed");
    });
  });

  it("closes an item with no committed date at all", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: null });
      await deliver(tx, clientId, itemId, 9_200);
      // F8 keeps such an item out of OTD; it no longer keeps it out of the rule.
      expect(await statusOf(tx, itemId)).toBe("Closed");
    });
  });

  /* ---------------------------------------------------------------------- */

  it("leaves Cancelled alone — it is a human decision", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await tx.execute(sql`select set_config('jss.allow_status_write', 'on', true)`);
      await tx.execute(sql`update po_item set status = 'Cancelled' where id = ${itemId}`);
      await tx.execute(sql`select set_config('jss.allow_status_write', 'off', true)`);

      await deliver(tx, clientId, itemId, 9_200);
      expect(await statusOf(tx, itemId)).toBe("Cancelled");
    });
  });

  it("records why it closed, and what share was written off", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 9_200);

      const rows = (
        await tx.execute(sql`
          select after from audit_log
          where table_name = 'po_item' and record_id = ${itemId}
            and after ->> 'status' = 'Closed'
          order by changed_at desc limit 1
        `)
      ).rows as { after: Record<string, unknown> }[];

      expect(rows[0]!.after).toMatchObject({
        status: "Closed",
        reason: "short_closed",
        pendingWrittenOff: 800,
      });
      // The share too, so the row says which test let it through (0065).
      expect(Number(rows[0]!.after.pendingPctOfOrdered)).toBeCloseTo(8, 1);
    });
  });

  it("obeys the piece threshold rather than a hardcoded 1500", async () => {
    await inRollback(async (tx) => {
      // Dropped to 500, an 800 residual is no longer few enough to retire.
      await tx.execute(
        sql`update app_setting set value = '500' where key = 'auto_close_pending_below'`,
      );
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 9_200);
      expect(await statusOf(tx, itemId)).toBe("Open");
    });
  });

  it("obeys the percentage threshold rather than a hardcoded 10", async () => {
    await inRollback(async (tx) => {
      // Raised to 15, the 11% residual 0043 was written for retires again.
      await tx.execute(
        sql`update app_setting set value = '15' where key = 'auto_close_pending_below_pct'`,
      );
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 8_900);
      expect(await statusOf(tx, itemId)).toBe("Closed");
    });
  });

  it("switches the rule off entirely at zero per cent", async () => {
    await inRollback(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '0' where key = 'auto_close_pending_below_pct'`,
      );
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 9_200);
      expect(await statusOf(tx, itemId)).toBe("Open");
    });
  });

  /*
   * MANUAL CLOSING STAYS — Utkarsh said so explicitly on 31 Dec, and CC17 had
   * just widened who may do it. A person's decision is read first and the
   * arithmetic never overturns it, in either direction: a manually closed job
   * with a large balance stays closed.
   */
  it("leaves a manually closed job closed, whatever the arithmetic says", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 2_000);
      expect(await statusOf(tx, itemId)).toBe("Open");

      const [u] = (
        await tx.execute(
          sql`insert into app_user (username, name, role, is_active)
              values (${uniq("u")}, 'Auto Close', 'ADMIN'::user_role, true) returning id`,
        )
      ).rows as { id: string }[];
      await tx.execute(
        sql`update po_item
               set closed_manually_at = now(), closed_by = ${u!.id},
                   close_reason = 'Client does not want the balance.'
             where id = ${itemId}`,
      );
      await tx.execute(sql`select recompute_for_po_item(${itemId}::uuid)`);

      expect(await statusOf(tx, itemId)).toBe("Closed");
    });
  });

  it("counts a short-closed item in OTD, judged on its last dispatch", async () => {
    await inRollback(async (tx) => {
      const { clientId, itemId } = await makeItem(tx, { orderedQty: 10_000, monthsAgo: 1 });
      await deliver(tx, clientId, itemId, 9_200);

      const rows = (
        await tx.execute(sql`
          select on_time, days_late, fulfilment_date::text as fulfilment_date
          from v_otd where po_item_id = ${itemId}
        `)
      ).rows as { on_time: boolean; days_late: number }[];

      // Delivered this month against a promise from last month: counted, and
      // counted as late. Before 0043 the row was absent entirely.
      expect(rows).toHaveLength(1);
      expect(rows[0]!.on_time).toBe(false);
    });
  });
});
