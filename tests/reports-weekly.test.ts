import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, type Tx } from "@/db/audit";
import { dispatch, dispatchLine, poItem, purchaseOrder } from "@/db/schema";
import {
  REPORT_WEEKS,
  lastCompleteWeek,
  otdMisses,
  otdWeekly,
} from "@/modules/reports/queries";

import { inRollback, uniq } from "./helpers";

/**
 * The weekly delivery report.
 *
 * Like the dashboard tests, these run against the real database, because what
 * is being asserted is that the SQL agrees with `v_otd` — the exclusions the
 * view already makes (no committed date, cancelled) are deliberately not
 * restated here. Restating them would produce a test that agrees with itself.
 *
 * Nothing asserts a figure. "72% in the week of 1 December" would fail the
 * next time anybody dispatched anything. What is pinned is the shape, the
 * arithmetic, and the boundary: which week a delivery lands in, and what a
 * week with nothing in it reports.
 */

/*
 * The fixtures below mint their own codes with `uniq` rather than calling
 * `allocateNumber`. That allocator is one INSERT ... ON CONFLICT DO UPDATE, so
 * Postgres holds a row lock on the series until the transaction ends — and
 * these transactions are long, because each one runs two twelve-week
 * aggregates over v_otd. Real series numbers would buy this file nothing and
 * make every other test that raises a document wait behind it.
 */

/** A client, an order, and one item committed on an explicit date. */
async function makeItem(tx: Tx, committedDate: string | null) {
  const [c] = (
    await tx.execute(
      sql`insert into client (code, name) values (${uniq("WK")}, 'Weekly Co') returning id`,
    )
  ).rows as { id: string }[];

  const order = await auditedInsert(
    SYSTEM_ACTOR,
    purchaseOrder,
    {
      internalNo: uniq("WK/PO/"),
      clientId: c!.id,
      poDate: "2026-01-05",
    },
    tx,
  );

  const item = await auditedInsert(
    SYSTEM_ACTOR,
    poItem,
    {
      itemCode: uniq("WK-ITM-"),
      purchaseOrderId: order.id,
      itemName: "Weekly carton",
      orderedQty: 1000,
      committedDate,
    },
    tx,
  );

  return { clientId: c!.id, itemId: item.id };
}

/** Dispatches the whole quantity on an explicit date, completing the item. */
async function dispatchOn(tx: Tx, clientId: string, itemId: string, date: string) {
  const head = await auditedInsert(
    SYSTEM_ACTOR,
    dispatch,
    {
      dispatchNo: uniq("WK/CH/"),
      clientId,
      dispatchDate: date,
      status: "Dispatched",
    },
    tx,
  );

  await auditedInsert(
    SYSTEM_ACTOR,
    dispatchLine,
    { dispatchId: head.id, poItemId: itemId, qty: 1000, rate: null },
    tx,
  );
}

/** Adds days to an ISO date in SQL, so the week maths never touches a JS clock. */
async function shift(tx: Tx, date: string, days: number): Promise<string> {
  const rows = (
    await tx.execute(sql`select (${date}::date + ${days}::integer)::text as d`)
  ).rows as { d: string }[];
  return rows[0]!.d;
}

/* -------------------------------------------------------------------------- */
/* Shape                                                                       */
/* -------------------------------------------------------------------------- */

describe("the weekly trend", () => {
  it("returns one row per week, oldest first, with no gaps", async () => {
    const weeks = await otdWeekly();
    expect(weeks).toHaveLength(REPORT_WEEKS);

    for (let i = 1; i < weeks.length; i++) {
      const previous = Date.parse(weeks[i - 1]!.weekStart);
      const current = Date.parse(weeks[i]!.weekStart);
      // Exactly seven days. A missing week would show up as fourteen.
      expect(current - previous).toBe(7 * 24 * 60 * 60 * 1000);
    }
  });

  it("starts every week on a Monday and ends it on the Sunday", async () => {
    for (const w of await otdWeekly()) {
      // getUTCDay: 1 is Monday, 0 is Sunday. The strings are plain dates.
      expect(new Date(w.weekStart).getUTCDay()).toBe(1);
      expect(new Date(w.weekEnd).getUTCDay()).toBe(0);
      expect(Date.parse(w.weekEnd) - Date.parse(w.weekStart)).toBe(6 * 24 * 60 * 60 * 1000);
    }
  });

  it("marks exactly one week as still running, and it is the last", async () => {
    const weeks = await otdWeekly();
    const partial = weeks.filter((w) => w.isPartial);
    expect(partial).toHaveLength(1);
    expect(partial[0]!.weekStart).toBe(weeks.at(-1)!.weekStart);
  });

  it("opens on the week before the one still running", async () => {
    const weeks = await otdWeekly();
    const last = lastCompleteWeek(weeks);
    expect(last).not.toBeNull();
    expect(last!.isPartial).toBe(false);
    expect(last!.weekStart).toBe(weeks.at(-2)!.weekStart);
  });
});

/* -------------------------------------------------------------------------- */
/* Arithmetic                                                                  */
/* -------------------------------------------------------------------------- */

describe("each week's numbers", () => {
  it("never claims more on time than delivered, and splits the rest as late", async () => {
    for (const w of await otdWeekly()) {
      expect(w.onTime).toBeLessThanOrEqual(w.total);
      expect(w.late).toBe(w.total - w.onTime);
    }
  });

  it("has no percentage for a week with no deliveries — not a zero", async () => {
    for (const w of await otdWeekly()) {
      if (w.total === 0) {
        expect(w.percent).toBeNull();
      } else {
        expect(w.percent).toBeCloseTo((w.onTime / w.total) * 100, 10);
      }
    }
  });

  it("agrees with v_otd over the same span, because both read one view", async () => {
    const weeks = await otdWeekly();
    const from = weeks[0]!.weekStart;
    const to = weeks.at(-1)!.weekEnd;

    const [row] = (
      await (
        await import("@/db")
      ).db.execute(sql`
        select count(*)::int as n
        from v_otd
        where fulfilment_date >= ${from}::date and fulfilment_date <= ${to}::date
      `)
    ).rows as { n: number }[];

    expect(weeks.reduce((n, w) => n + w.total, 0)).toBe(row!.n);
  });
});

/* -------------------------------------------------------------------------- */
/* Which week a delivery lands in                                              */
/* -------------------------------------------------------------------------- */

describe("a delivery", () => {
  it("counts in the week its last dispatch completed it, and shows as a miss", async () => {
    await inRollback(async (tx) => {
      const before = lastCompleteWeek(await otdWeekly(REPORT_WEEKS, tx))!;
      const target = before;

      // Committed the Monday, delivered the Wednesday: three days late.
      const delivered = await shift(tx, target.weekStart, 2);
      const { clientId, itemId } = await makeItem(tx, target.weekStart);
      await dispatchOn(tx, clientId, itemId, delivered);

      const after = (await otdWeekly(REPORT_WEEKS, tx)).find(
        (w) => w.weekStart === target.weekStart,
      )!;
      expect(after.total).toBe(before.total + 1);
      expect(after.late).toBe(before.late + 1);
      expect(after.onTime).toBe(before.onTime);

      const misses = await otdMisses(target.weekStart, tx);
      const mine = misses.find((m) => m.poItemId === itemId);
      expect(mine).toBeDefined();
      expect(mine!.daysLate).toBe(2);
      expect(mine!.fulfilmentDate).toBe(delivered);
    });
  }, 60_000);

  it("that met its date counts in the week and stays out of the misses", async () => {
    await inRollback(async (tx) => {
      const before = lastCompleteWeek(await otdWeekly(REPORT_WEEKS, tx))!;
      const target = before;

      // Committed the Sunday, delivered the Wednesday: four days early.
      const delivered = await shift(tx, target.weekStart, 2);
      const { clientId, itemId } = await makeItem(tx, target.weekEnd);
      await dispatchOn(tx, clientId, itemId, delivered);

      const after = (await otdWeekly(REPORT_WEEKS, tx)).find(
        (w) => w.weekStart === target.weekStart,
      )!;
      expect(after.total).toBe(before.total + 1);
      expect(after.onTime).toBe(before.onTime + 1);
      expect(after.late).toBe(before.late);

      const misses = await otdMisses(target.weekStart, tx);
      expect(misses.find((m) => m.poItemId === itemId)).toBeUndefined();
    });
  }, 60_000);

  it("nobody promised a date for is in neither the week nor the misses (F8)", async () => {
    await inRollback(async (tx) => {
      const before = lastCompleteWeek(await otdWeekly(REPORT_WEEKS, tx))!;
      const target = before;

      const delivered = await shift(tx, target.weekStart, 2);
      const { clientId, itemId } = await makeItem(tx, null);
      await dispatchOn(tx, clientId, itemId, delivered);

      const after = (await otdWeekly(REPORT_WEEKS, tx)).find(
        (w) => w.weekStart === target.weekStart,
      )!;
      expect(after.total).toBe(before.total);
      expect(after.late).toBe(before.late);

      const misses = await otdMisses(target.weekStart, tx);
      expect(misses.find((m) => m.poItemId === itemId)).toBeUndefined();
    });
  }, 60_000);

  it("delivered on a Sunday stays in that week, not the next one", async () => {
    await inRollback(async (tx) => {
      const weeks = await otdWeekly(REPORT_WEEKS, tx);
      const target = lastCompleteWeek(weeks)!;
      const nextStart = weeks.at(-1)!.weekStart;

      const beforeTarget = target.total;
      const beforeNext = weeks.at(-1)!.total;

      // The boundary case the IST rule exists for: the last hour of the week.
      const { clientId, itemId } = await makeItem(tx, target.weekEnd);
      await dispatchOn(tx, clientId, itemId, target.weekEnd);

      const after = await otdWeekly(REPORT_WEEKS, tx);
      expect(after.find((w) => w.weekStart === target.weekStart)!.total).toBe(beforeTarget + 1);
      expect(after.find((w) => w.weekStart === nextStart)!.total).toBe(beforeNext);
    });
  }, 60_000);
});

/* -------------------------------------------------------------------------- */
/* The misses list                                                             */
/* -------------------------------------------------------------------------- */

describe("the misses", () => {
  it("are worst first, so the top of the list is the conversation", async () => {
    await inRollback(async (tx) => {
      const target = lastCompleteWeek(await otdWeekly(REPORT_WEEKS, tx))!;
      const delivered = await shift(tx, target.weekStart, 3);

      // Two misses in the same week, one much later than the other.
      const a = await makeItem(tx, await shift(tx, target.weekStart, -20));
      await dispatchOn(tx, a.clientId, a.itemId, delivered);
      const b = await makeItem(tx, await shift(tx, target.weekStart, 2));
      await dispatchOn(tx, b.clientId, b.itemId, delivered);

      const misses = await otdMisses(target.weekStart, tx);
      const days = misses.map((m) => m.daysLate);
      expect(days).toEqual([...days].sort((x, y) => y - x));

      const first = misses.findIndex((m) => m.poItemId === a.itemId);
      const second = misses.findIndex((m) => m.poItemId === b.itemId);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThan(first);
    });
  }, 60_000);

  it("carry the client and both dates, because a percentage cannot be acted on", async () => {
    await inRollback(async (tx) => {
      const target = lastCompleteWeek(await otdWeekly(REPORT_WEEKS, tx))!;
      const committed = await shift(tx, target.weekStart, -5);
      const delivered = await shift(tx, target.weekStart, 1);

      const { clientId, itemId } = await makeItem(tx, committed);
      await dispatchOn(tx, clientId, itemId, delivered);

      const mine = (await otdMisses(target.weekStart, tx)).find((m) => m.poItemId === itemId)!;
      expect(mine.clientName).toBe("Weekly Co");
      expect(mine.committedDate).toBe(committed);
      expect(mine.fulfilmentDate).toBe(delivered);
      expect(mine.orderedQty).toBe(1000);
      expect(mine.itemName).toBe("Weekly carton");
    });
  }, 60_000);
});
