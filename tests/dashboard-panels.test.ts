import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { NAV, visibleGroups } from "@/components/shell/nav";
import {
  CONSUMPTION_DAYS,
  OUTPUT_MONTHS,
  materialConsumption,
  monthlyOutput,
  orderSplit,
} from "@/modules/dashboard/queries";

import { inRollback } from "./helpers";

/**
 * The dashboard panels and the module rail — section P12.
 *
 * The panels are read-only aggregates over the whole database, so most of
 * these assert INVARIANTS rather than figures: the slices add up, the chart
 * has one column per month, an adjustment is not consumption. A test that
 * asserted "108 delivered" would fail the next time anybody dispatched
 * anything, and would be testing the dev database rather than the code.
 */

/* -------------------------------------------------------------------------- */
/* The rail                                                                    */
/* -------------------------------------------------------------------------- */

describe("the nav groups", () => {
  it("gives every group a unique key", () => {
    const keys = NAV.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("drops a module whose every screen is out of reach", () => {
    // A FLOOR user has no admin and no clients, so Setup must not appear as
    // an empty rail icon.
    const forFloor = visibleGroups(["dashboard", "stage_update"]);
    expect(forFloor.map((g) => g.key)).toEqual(["dashboard", "production"]);
  });
});

/* -------------------------------------------------------------------------- */
/* The panels                                                                  */
/* -------------------------------------------------------------------------- */

describe("the order book", () => {
  it("splits every item into exactly one slice", async () => {
    const s = await orderSplit();
    expect(s.delivered + s.inProduction + s.notStarted + s.cancelled).toBe(s.total);
  });

  it("counts an item with nothing delivered as open, not delivered", async () => {
    await inRollback(async (tx) => {
      const before = await orderSplit(tx);

      await tx.execute(sql`
        with c as (
          insert into client (code, name) values ('TST-SPLIT', 'Split test') returning id
        ),
        p as (
          insert into purchase_order (internal_no, client_id, po_date)
          select 'TST/SPLIT/1', c.id, current_date from c returning id
        )
        insert into po_item (item_code, purchase_order_id, item_name, ordered_qty, committed_date)
        select 'TST-SPLIT-1', p.id, 'Split test item', 1000, current_date + 10 from p
      `);

      const after = await orderSplit(tx);
      expect(after.total).toBe(before.total + 1);
      expect(after.delivered).toBe(before.delivered);
      // No stage event yet, so it is open but not on the floor.
      expect(after.notStarted).toBe(before.notStarted + 1);
    });
  }, 60_000);
});

describe("monthly output", () => {
  it("returns one column per month, ending with this one", async () => {
    const months = await monthlyOutput();
    expect(months).toHaveLength(OUTPUT_MONTHS);

    const [{ month: first }] = months;
    const last = months.at(-1)!.month;
    expect(new Date(last).getTime()).toBeGreaterThan(new Date(first).getTime());

    // Every month present, none skipped, even at zero.
    const gaps = months.filter((m) => typeof m.qty !== "number");
    expect(gaps).toEqual([]);
  });

  it("ignores a draft challan", async () => {
    await inRollback(async (tx) => {
      const before = await monthlyOutput(tx);
      const total = (rows: { qty: number }[]) => rows.reduce((n, r) => n + r.qty, 0);

      await tx.execute(sql`
        with c as (
          insert into client (code, name) values ('TST-DRAFT', 'Draft test') returning id
        ),
        p as (
          insert into purchase_order (internal_no, client_id, po_date)
          select 'TST/DRAFT/1', c.id, current_date from c returning id
        ),
        i as (
          insert into po_item (item_code, purchase_order_id, item_name, ordered_qty, committed_date)
          select 'TST-DRAFT-1', p.id, 'Draft test item', 500, current_date from p returning id
        ),
        d as (
          insert into dispatch (dispatch_no, client_id, dispatch_date, status)
          select 'TST/DN/DRAFT', c.id, current_date, 'Draft' from c returning id
        )
        insert into dispatch_line (dispatch_id, po_item_id, qty)
        select d.id, i.id, 500 from d, i
      `);

      // A challan that has not been issued has not dispatched anything.
      expect(total(await monthlyOutput(tx))).toBe(total(before));
    });
  }, 60_000);
});

describe("store consumption", () => {
  /*
   * THIS TEST USED TO READ WHATEVER WAS IN THE DEV DATABASE, and on 16 Dec
   * 2026 it started failing on its own. The panel reads a rolling
   * CONSUMPTION_DAYS window; the newest material_issue on dev is dated
   * 16 Sep 2026; ninety days after that is 15 Dec. So it passed on the 15th by
   * one day and returned an empty list on the 16th, and the assertion that
   * there is a first line to inspect failed — with nothing in the code having
   * changed. A test whose result depends on how long ago somebody seeded the
   * database is testing the calendar.
   *
   * It now issues its own stock inside the window, in a rolled-back
   * transaction, the way the adjustment test beside it already did.
   */
  it("reports each category in its own unit and never a percentage", async () => {
    await inRollback(async (tx) => {
      /*
         A batch that actually has something left. Issuing more than a batch
         holds is refused by the store's own trigger — correctly — so the
         fixture asks the stock view rather than guessing a quantity.
      */
      const [batch] = (
        await tx.execute<{ id: string }>(sql`
          select s.batch_id as id
          from v_material_batch_stock s
          where s.qty_remaining >= 1
          order by s.qty_remaining desc
          limit 1
        `)
      ).rows;
      if (!batch) return; // No stock on this database; nothing to prove.

      await tx.execute(sql`
        insert into material_issue (issue_no, batch_id, issued_on, qty)
        values ('TST-ISS-SHAPE', ${batch.id}, today_ist(), 1)
      `);

      const lines = await materialConsumption(tx);

      // The fixture guarantees there is something to look at, so an empty
      // list is now a real failure rather than an aged-out database.
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) {
        expect(l.units).not.toBe("");
        expect(l.qty).toBeGreaterThan(0);
      }
      // The shape itself is the assertion: adding sheets to kilos to get a
      // share is the thing this panel refuses to do.
      expect("share" in lines[0]!).toBe(false);
    });
  }, 60_000);

  it("does not count a stock adjustment as consumption", async () => {
    await inRollback(async (tx) => {
      const before = await materialConsumption(tx);
      const paper = before.find((l) => l.category === "Paper");

      const [batch] = (
        await tx.execute<{ id: string }>(sql`
          select b.id from material_batch b
          join material m on m.id = b.material_id
          where b.deleted_at is null and m.deleted_at is null
          limit 1
        `)
      ).rows;
      if (!batch) return; // No stock on this database; nothing to prove.

      await tx.execute(sql`
        insert into material_adjustment (adjustment_no, batch_id, adjusted_on, qty, reason)
        values ('TST-ADJ-1', ${batch.id}, today_ist(), 500, 'Count correction')
      `);

      const after = await materialConsumption(tx);
      expect(after.find((l) => l.category === "Paper")?.qty).toBe(paper?.qty);
    });
  }, 60_000);

  it("reads a window, not all of history", () => {
    // Named rather than hard-coded on the panel, and the same 90 days the
    // store's own average-daily-consumption setting uses.
    expect(CONSUMPTION_DAYS).toBe(90);
  });
});
