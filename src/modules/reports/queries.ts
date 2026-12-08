import { sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";

/**
 * The weekly delivery report — on-time delivery, week by week, and the items
 * that missed.
 *
 * READS `v_otd` AND NOTHING ELSE. The 30-day tile on the dashboard reads the
 * same view, so the two can never disagree about whether a given delivery was
 * on time: there is one definition of "late" in this system and it lives in
 * the view. A second definition written here would be a second answer to the
 * only question the factory actually asks.
 *
 * Every boundary goes through `today_ist()` (C10). A week is Monday to Sunday,
 * which is what `date_trunc('week', ...)` gives in Postgres, and a delivery
 * falls in the week of its FULFILMENT date — the last dispatch that completed
 * the item — not the week it was ordered or promised.
 */

type Runner = typeof db | Tx;

/** How many weeks the trend covers, including the one still running. */
export const REPORT_WEEKS = 12;

export type OtdWeek = {
  /** Monday, ISO date. */
  weekStart: string;
  /** Sunday, ISO date. */
  weekEnd: string;
  total: number;
  onTime: number;
  late: number;
  /** Null when nothing was delivered that week — never 0. */
  percent: number | null;
  /**
   * True for the week in progress. The bar is real but incomplete, and a
   * report that lets it be read as a finished week invites a Monday morning
   * panic about a number that has three days left to run.
   */
  isPartial: boolean;
};

export type OtdMiss = {
  poItemId: string;
  itemCode: string;
  itemName: string;
  clientName: string;
  committedDate: string;
  fulfilmentDate: string;
  daysLate: number;
  orderedQty: number;
};

type WeekRow = {
  week_start: string;
  week_end: string;
  total: number;
  on_time: number;
  is_partial: boolean;
};

/**
 * On-time delivery for each of the last `weeks` weeks, oldest first.
 *
 * ZERO-FILLED from `generate_series`, not from whatever weeks happen to have
 * rows. A week the factory delivered nothing in is a fact about the factory
 * and has to appear; dropping it would silently close the gap and make a
 * fortnight's silence look like continuous delivery.
 */
export async function otdWeekly(
  weeks: number = REPORT_WEEKS,
  runner: Runner = db,
): Promise<OtdWeek[]> {
  const span = (weeks - 1) * 7;

  const result = await runner.execute<WeekRow>(sql`
    with series as (
      select generate_series(
               date_trunc('week', today_ist()::timestamp)::date - ${span}::integer,
               date_trunc('week', today_ist()::timestamp)::date,
               interval '7 days'
             )::date as week_start
    )
    select
      s.week_start::text                     as week_start,
      (s.week_start + 6)::text               as week_end,
      count(o.po_item_id)::int               as total,
      count(*) filter (where o.on_time)::int as on_time,
      (s.week_start = date_trunc('week', today_ist()::timestamp)::date) as is_partial
    from series s
    left join v_otd o
      on date_trunc('week', o.fulfilment_date::timestamp)::date = s.week_start
    group by s.week_start
    order by s.week_start
  `);

  return result.rows.map((row) => ({
    weekStart: row.week_start,
    weekEnd: row.week_end,
    total: row.total,
    onTime: row.on_time,
    late: row.total - row.on_time,
    // Same rule as the dashboard tile: no deliveries is not 0% performance.
    percent: row.total === 0 ? null : (row.on_time / row.total) * 100,
    isPartial: row.is_partial,
  }));
}

/**
 * The items that missed their committed date in one week, worst first.
 *
 * This is the half of the report somebody can act on. A percentage says the
 * week was bad; this says which five jobs made it bad, for which client, and
 * by how many days.
 */
export async function otdMisses(weekStart: string, runner: Runner = db): Promise<OtdMiss[]> {
  const result = await runner.execute<{
    po_item_id: string;
    item_code: string;
    item_name: string;
    client_name: string;
    committed_date: string;
    fulfilment_date: string;
    days_late: number;
    ordered_qty: number;
  }>(sql`
    select
      po_item_id::text      as po_item_id,
      item_code,
      item_name,
      client_name,
      committed_date::text  as committed_date,
      fulfilment_date::text as fulfilment_date,
      days_late,
      ordered_qty
    from v_otd
    where date_trunc('week', fulfilment_date::timestamp)::date = ${weekStart}::date
      and not on_time
    order by days_late desc, client_name, item_code
  `);

  return result.rows.map((row) => ({
    poItemId: row.po_item_id,
    itemCode: row.item_code,
    itemName: row.item_name,
    clientName: row.client_name,
    committedDate: row.committed_date,
    fulfilmentDate: row.fulfilment_date,
    daysLate: row.days_late,
    orderedQty: row.ordered_qty,
  }));
}

/**
 * The Monday of the last COMPLETE week, which is what the report opens on.
 *
 * Defaulting to the running week would put a two-day sample at the top of a
 * report titled "last week", and the first number anybody reads would be the
 * least reliable one on the page.
 */
export function lastCompleteWeek(weeks: OtdWeek[]): OtdWeek | null {
  const complete = weeks.filter((w) => !w.isPartial);
  return complete.length === 0 ? null : complete[complete.length - 1]!;
}
