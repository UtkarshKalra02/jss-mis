import { and, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { client, dispatch, dispatchLine, poItem, stage } from "@/db/schema";
import { vJobOpening, vPoItemStatus, vOtd } from "@/db/views";

/**
 * The dashboard's numbers — spec 6.1.
 *
 * EVERY WINDOW IN THIS FILE GOES THROUGH `today_ist()`, never a JavaScript
 * date (C10). "The last 30 days" and "this month" are day-boundary
 * comparisons, and a server asking a UTC clock what today is gets the wrong
 * answer for four and a half hours every night — which is exactly when a late
 * dispatch would move across the boundary and change OTD.
 *
 * NOTHING HERE COMPUTES A METRIC A VIEW ALREADY DEFINES. OTD comes from
 * `v_otd`, overdue and at-risk from `v_po_item_status`. The one figure with no
 * view behind it is dispatched-this-month, because it needs a monetary value
 * and no view carries one; it is written against `dispatch_line` here and
 * nowhere else.
 */

type Runner = typeof db | Tx;

/** Below this many deliveries in EITHER window, no trend is claimed. */
export const MIN_FOR_TREND = 5;

/** The rolling window, in days, on both sides of the comparison. */
const WINDOW_DAYS = 30;

export type OtdWindow = {
  total: number;
  onTime: number;
  /** Null when the window holds no deliveries at all — never 0. */
  percent: number | null;
};

export type OtdSummary = {
  current: OtdWindow;
  previous: OtdWindow;
  /**
   * Percentage points, current minus previous. NULL when either window is too
   * thin to compare — see MIN_FOR_TREND.
   */
  changePoints: number | null;
};

function windowOf(total: number, onTime: number): OtdWindow {
  return {
    total,
    onTime,
    // A window with no deliveries has no percentage. Returning 0 would be a
    // claim about performance where the truth is "nothing was delivered".
    percent: total === 0 ? null : (onTime / total) * 100,
  };
}

/**
 * On-time delivery over the last 30 days, and the 30 before that.
 *
 * `v_otd` already excludes items with no committed date (F8) and cancelled
 * ones, so nothing here re-filters: an item nobody made a promise about is not
 * a delivery-performance data point in either direction, and that rule lives in
 * one place.
 *
 * Both windows come back from ONE query with FILTER clauses rather than two
 * round trips, so they cannot straddle a midnight between them.
 */
export async function otdSummary(runner: Runner = db): Promise<OtdSummary> {
  const currentFrom = sql`today_ist() - ${WINDOW_DAYS}::integer`;
  const previousFrom = sql`today_ist() - ${WINDOW_DAYS * 2}::integer`;

  const [row] = await runner
    .select({
      currentTotal: sql<number>`count(*) filter (
        where ${vOtd.fulfilmentDate} >= ${currentFrom}
      )::int`,
      currentOnTime: sql<number>`count(*) filter (
        where ${vOtd.fulfilmentDate} >= ${currentFrom} and ${vOtd.onTime}
      )::int`,
      previousTotal: sql<number>`count(*) filter (
        where ${vOtd.fulfilmentDate} >= ${previousFrom}
          and ${vOtd.fulfilmentDate} < ${currentFrom}
      )::int`,
      previousOnTime: sql<number>`count(*) filter (
        where ${vOtd.fulfilmentDate} >= ${previousFrom}
          and ${vOtd.fulfilmentDate} < ${currentFrom}
          and ${vOtd.onTime}
      )::int`,
    })
    .from(vOtd);

  const current = windowOf(row?.currentTotal ?? 0, row?.currentOnTime ?? 0);
  const previous = windowOf(row?.previousTotal ?? 0, row?.previousOnTime ?? 0);

  /*
   * NO ARROW ON THIN DATA. Two deliveries against one is not a trend, and an
   * arrow is read as one — it would swing wildly week to week on a factory
   * doing forty jobs a month and train everybody to ignore it. Both windows
   * have to carry real volume before a direction is claimed.
   */
  const comparable =
    current.percent !== null &&
    previous.percent !== null &&
    current.total >= MIN_FOR_TREND &&
    previous.total >= MIN_FOR_TREND;

  return {
    current,
    previous,
    changePoints: comparable ? current.percent! - previous.percent! : null,
  };
}

export type WorkloadCounts = {
  overdue: number;
  atRisk: number;
  /** Open items with quantity still owed, whatever stage they are at. */
  open: number;
  /** Of those, the ones sitting at a stage that is actual floor work (F18). */
  inProduction: number;
};

/**
 * Overdue, at risk, and how much is actually on the floor.
 *
 * "In production" counts items whose current stage has `is_process = true`.
 * That flag is what separates work happening to PAPER from points in an
 * order's life (F18), so an item sitting at PO_RECEIVED or READY is open but
 * is not in production — which is the distinction somebody reading the tile
 * is asking about.
 *
 * Overdue and at-risk are NOT recomputed here. Both are columns on
 * `v_po_item_status`, both are guaranteed non-null by migration 0006, and the
 * at-risk window is a setting the Admin screen can change (B3) — reproducing
 * either rule in this file is how the dashboard and the item list start
 * disagreeing about what is urgent.
 */
export async function workloadCounts(runner: Runner = db): Promise<WorkloadCounts> {
  const [row] = await runner
    .select({
      overdue: sql<number>`count(*) filter (where ${vPoItemStatus.isOverdue})::int`,
      atRisk: sql<number>`count(*) filter (where ${vPoItemStatus.isAtRisk})::int`,
      open: sql<number>`count(*) filter (
        where ${vPoItemStatus.status} = 'Open' and ${vPoItemStatus.pendingQty} > 0
      )::int`,
      inProduction: sql<number>`count(*) filter (
        where ${vPoItemStatus.status} = 'Open'
          and ${vPoItemStatus.pendingQty} > 0
          and ${stage.isProcess}
      )::int`,
    })
    .from(vPoItemStatus)
    .leftJoin(stage, eq(stage.code, vPoItemStatus.currentStage));

  return {
    overdue: row?.overdue ?? 0,
    atRisk: row?.atRisk ?? 0,
    open: row?.open ?? 0,
    inProduction: row?.inProduction ?? 0,
  };
}

export type DispatchedThisMonth = {
  items: number;
  challans: number;
  /** Rupees. Null when nothing has gone out at all. */
  value: number | null;
  /** Lines whose quantity is counted but whose value could not be. */
  linesWithoutRate: number;
};

/**
 * What left the building this calendar month — spec 6.1's "value + item count".
 *
 * THE ONE FIGURE ON THE DASHBOARD WITH NO VIEW BEHIND IT, because no view
 * carries money. It follows `v_po_item_status`'s own rules about which
 * challans count: soft-deleted and Cancelled ones consume nothing (F22), so
 * they are excluded here in exactly the same terms.
 *
 * The rate falls back from the dispatch line to the PO item, because a line
 * usually carries no rate of its own and the item's is the right one. Lines
 * with neither are COUNTED in the item total and reported separately rather
 * than being silently valued at zero — a total that quietly omits revenue is
 * worse than one that says how much it could not see.
 */
export async function dispatchedThisMonth(
  runner: Runner = db,
): Promise<DispatchedThisMonth> {
  const [row] = await runner
    .select({
      items: sql<number>`count(distinct ${dispatchLine.poItemId})::int`,
      challans: sql<number>`count(distinct ${dispatch.id})::int`,
      value: sql<string | null>`sum(
        ${dispatchLine.qty} * coalesce(${dispatchLine.rate}, ${poItem.rate}, 0)
      )`,
      linesWithoutRate: sql<number>`count(*) filter (
        where ${dispatchLine.rate} is null and ${poItem.rate} is null
      )::int`,
    })
    .from(dispatchLine)
    .innerJoin(dispatch, eq(dispatch.id, dispatchLine.dispatchId))
    .innerJoin(poItem, eq(poItem.id, dispatchLine.poItemId))
    .where(
      and(
        sql`${dispatchLine.deletedAt} is null`,
        sql`${dispatch.deletedAt} is null`,
        sql`${dispatch.status} <> 'Cancelled'`,
        // The calendar month in IST, so a challan dated the 1st does not land
        // in the previous month for anybody reading before 5.30am.
        sql`${dispatch.dispatchDate} >= date_trunc('month', today_ist())::date`,
      ),
    );

  return {
    items: row?.items ?? 0,
    challans: row?.challans ?? 0,
    value: row?.value === null || row?.value === undefined ? null : Number(row.value),
    linesWithoutRate: row?.linesWithoutRate ?? 0,
  };
}

export type WipStage = {
  code: string;
  name: string | null;
  colour: string | null;
  sequence: number | null;
  items: number;
};

/**
 * WIP by stage — spec 6.1's horizontal bar.
 *
 * Counts only, deliberately. `v_wip_ageing` can also say which items are over
 * their stage's target hours, and that is NOT shown here: every seeded target
 * is an unmeasured placeholder (A2), so an "over target" bar would be a
 * confident red claim derived from a number nobody has ever checked. It
 * becomes worth showing on the day the targets are measured.
 *
 * Items with no stage event at all are excluded rather than bucketed as
 * "unknown". F19 makes that state unreachable for anything captured through
 * the app — every item is born with a PO_RECEIVED event — so a bucket for it
 * would be a permanently empty category on the busiest chart on the screen.
 */
export async function wipByStage(runner: Runner = db): Promise<WipStage[]> {
  return runner
    .select({
      code: vPoItemStatus.currentStage,
      name: vPoItemStatus.currentStageName,
      colour: vPoItemStatus.currentStageColour,
      sequence: vPoItemStatus.currentStageSequence,
      items: sql<number>`count(*)::int`,
    })
    .from(vPoItemStatus)
    .where(
      and(
        eq(vPoItemStatus.status, "Open"),
        gt(vPoItemStatus.pendingQty, 0),
        isNotNull(vPoItemStatus.currentStage),
      ),
    )
    .groupBy(
      vPoItemStatus.currentStage,
      vPoItemStatus.currentStageName,
      vPoItemStatus.currentStageColour,
      vPoItemStatus.currentStageSequence,
    )
    .orderBy(vPoItemStatus.currentStageSequence) as Promise<WipStage[]>;
}

/* -------------------------------------------------------------------------- */
/* Today's dispatch                                                            */
/* -------------------------------------------------------------------------- */

export type TodaysChallan = {
  dispatchId: string;
  dispatchNo: string;
  clientCode: string;
  clientName: string;
  status: string;
  /** Distinct items on the challan, and pieces across them. */
  items: number;
  qty: number;
  /** The first line's item name, so the row reads as a job and not a number. */
  firstItemName: string | null;
  vehicleNo: string | null;
};

export type TodaysDispatch = {
  challans: TodaysChallan[];
  /** Across every challan dated today that is not cancelled. */
  items: number;
  qty: number;
  /** Open items whose committed date is today. */
  dueToday: number;
  /** Of those, the ones not yet at READY — `is_at_risk` from the view. */
  dueTodayNotReady: number;
};

/**
 * What went out today and what was promised for today — the everyday panel
 * on the dashboard (L5).
 *
 * THE DATE IS THE CHALLAN'S `dispatch_date` in IST, not when it was typed.
 * A challan back-entered tomorrow for goods that left tonight belongs to
 * tonight, which is also the date OTD reads (F3).
 *
 * A DRAFT COUNTS AS TODAY'S WORK AND SAYS SO. Drafts consume nothing in the
 * views (F22) and are excluded from every quantity figure elsewhere, but a
 * challan somebody is halfway through typing at 5pm is part of the answer to
 * "what is going out today", so it is listed with its status and its pieces
 * are kept out of the totals. Cancelled ones are simply gone.
 *
 * "NOT YET READY" IS THE VIEW'S OWN RULE. `is_at_risk` is true for an open
 * item committed inside the window and not at READY or DISPATCHED, and today
 * is always inside the window (its floor is zero). Reading the flag rather
 * than naming the stage keeps the READY rule in one place — the view — which
 * is what non-negotiable 1 is protecting.
 */
export async function todaysDispatch(runner: Runner = db): Promise<TodaysDispatch> {
  const lines = runner
    .select({
      dispatchId: dispatchLine.dispatchId,
      items: sql<number>`count(distinct ${dispatchLine.poItemId})::int`.as("items"),
      qty: sql<number>`coalesce(sum(${dispatchLine.qty}), 0)::int`.as("qty"),
      firstItemName: sql<string | null>`(array_agg(${poItem.itemName} order by ${dispatchLine.createdAt}))[1]`.as(
        "first_item_name",
      ),
    })
    .from(dispatchLine)
    .innerJoin(poItem, eq(poItem.id, dispatchLine.poItemId))
    .where(isNull(dispatchLine.deletedAt))
    .groupBy(dispatchLine.dispatchId)
    .as("lines");

  const [challans, [due]] = await Promise.all([
    runner
      .select({
        dispatchId: dispatch.id,
        dispatchNo: dispatch.dispatchNo,
        clientCode: client.code,
        clientName: client.name,
        status: dispatch.status,
        items: sql<number>`coalesce(${lines.items}, 0)::int`,
        qty: sql<number>`coalesce(${lines.qty}, 0)::int`,
        firstItemName: lines.firstItemName,
        vehicleNo: dispatch.vehicleNo,
      })
      .from(dispatch)
      .innerJoin(client, eq(client.id, dispatch.clientId))
      .leftJoin(lines, eq(lines.dispatchId, dispatch.id))
      .where(
        and(
          isNull(dispatch.deletedAt),
          sql`${dispatch.status} <> 'Cancelled'`,
          sql`${dispatch.dispatchDate} = today_ist()`,
        ),
      )
      .orderBy(desc(dispatch.dispatchNo)),

    runner
      .select({
        dueToday: sql<number>`count(*) filter (where ${vPoItemStatus.daysToCommitted} = 0)::int`,
        dueTodayNotReady: sql<number>`count(*) filter (
          where ${vPoItemStatus.daysToCommitted} = 0 and ${vPoItemStatus.isAtRisk}
        )::int`,
      })
      .from(vPoItemStatus)
      .where(and(eq(vPoItemStatus.status, "Open"), gt(vPoItemStatus.pendingQty, 0))),
  ]);

  const sent = challans.filter((c) => c.status === "Dispatched");

  return {
    challans,
    items: sent.reduce((n, c) => n + c.items, 0),
    qty: sent.reduce((n, c) => n + c.qty, 0),
    dueToday: due?.dueToday ?? 0,
    dueTodayNotReady: due?.dueTodayNotReady ?? 0,
  };
}

export type StageMove = {
  eventId: string;
  poItemId: string;
  itemCode: string;
  itemName: string;
  clientCode: string;
  clientName: string;
  /** Null for an item's very first event — there is nothing it moved FROM. */
  fromName: string | null;
  toName: string;
  toColour: string;
  eventAt: Date;
  enteredByName: string | null;
  remarks: string | null;
  /** The new stage sits EARLIER in the sequence than the old one: rework. */
  isBackward: boolean;
};

export type StageMoves = {
  moves: StageMove[];
  /** Everything today, including what `moves` was truncated past. */
  total: number;
};

/** Rows rendered on the dashboard. The count line tells the truth about the rest. */
const STAGE_MOVE_LIMIT = 15;

/**
 * What moved stage today, and what it moved FROM — the feed Utkarsh asked for.
 *
 * STAGE_EVENT ONLY RECORDS THE STAGE MOVED TO. There is no `from` column and
 * there should not be one: it would be a second copy of the previous row,
 * free to disagree with it. So the previous stage is derived with `lag()` over
 * each item's own events, which is the same derivation `current_stage` uses
 * and cannot drift from the history (non-negotiable 1).
 *
 * The window runs over EVERY event belonging to an item that moved today, not
 * over today's events alone. Narrowing it first would make the day's first
 * move look like an item's first event and render it with no `from` — wrong
 * for every job that was already running yesterday.
 *
 * THE DAY IS event_at's DAY, NOT created_at's. Ajay updates in batches, so a
 * move that happened yesterday and was typed this morning belongs to
 * yesterday, and this panel will not show it. That is the same rule WIP ageing
 * uses and the reason both columns exist.
 *
 * A BACKWARD MOVE IS NOT A BUG. Stage events are append-only and going
 * backwards is permitted (F4) — rework is real on a shop floor, and a
 * correction appears as a further row rather than replacing the wrong one. The
 * flag exists so the screen can say so rather than render it as ordinary
 * progress.
 */
export async function stageMovesToday(runner: Runner = db): Promise<StageMoves> {
  const rows = await runner.execute<{
    event_id: string;
    po_item_id: string;
    item_code: string;
    item_name: string;
    client_code: string;
    client_name: string;
    from_name: string | null;
    to_name: string;
    to_colour: string;
    /**
     * TEXT, not a Date. `execute` runs raw SQL, so nothing maps Postgres types
     * back the way the query builder does — a timestamptz arrives as a string
     * and `.getTime()` on it throws. It is emitted as explicit ISO-8601 UTC
     * below and turned into a Date here, so the exported type stays honest.
     */
    event_at: string;
    entered_by_name: string | null;
    remarks: string | null;
    is_backward: boolean;
    total: number;
  }>(sql`
    with moved_today as (
      select distinct po_item_id
      from stage_event
      where (event_at at time zone 'Asia/Kolkata')::date = today_ist()
    ),
    with_previous as (
      select
        e.id,
        e.po_item_id,
        e.stage_code,
        e.event_at,
        e.entered_by,
        e.remarks,
        lag(e.stage_code) over (
          partition by e.po_item_id
          order by e.event_at, e.created_at, e.id
        ) as from_code
      from stage_event e
      join moved_today m on m.po_item_id = e.po_item_id
    ),
    todays_moves as (
      select
        w.id            as event_id,
        w.po_item_id,
        i.item_code,
        i.item_name,
        c.code          as client_code,
        c.name          as client_name,
        f.name          as from_name,
        t.name          as to_name,
        t.colour        as to_colour,
        to_char(w.event_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as event_at,
        u.name          as entered_by_name,
        w.remarks,
        coalesce(t.sequence < f.sequence, false) as is_backward
      from with_previous w
      join po_item i        on i.id = w.po_item_id and i.deleted_at is null
      join purchase_order p on p.id = i.purchase_order_id and p.deleted_at is null
      join client c         on c.id = p.client_id
      join stage t          on t.code = w.stage_code
      left join stage f     on f.code = w.from_code
      left join app_user u  on u.id = w.entered_by
      where (w.event_at at time zone 'Asia/Kolkata')::date = today_ist()
    )
    select *, count(*) over ()::int as total
    from todays_moves
    -- event_at is ISO-8601 UTC text by here, which sorts identically to the
    -- timestamp it came from; event_id breaks ties so the order is total.
    order by event_at desc, event_id desc
    limit ${STAGE_MOVE_LIMIT}
  `);

  return {
    moves: rows.rows.map((r) => ({
      eventId: r.event_id,
      poItemId: r.po_item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      clientCode: r.client_code,
      clientName: r.client_name,
      fromName: r.from_name,
      toName: r.to_name,
      toColour: r.to_colour,
      eventAt: new Date(r.event_at),
      enteredByName: r.entered_by_name,
      remarks: r.remarks,
      isBackward: r.is_backward,
    })),
    // count(*) over () is the pre-limit total; with no rows there is no row to
    // read it from, and zero is then the right answer anyway.
    total: rows.rows[0]?.total ?? 0,
  };
}


/* -------------------------------------------------------------------------- */
/* Job opening — SOP Rule 1 (W)                                               */
/* -------------------------------------------------------------------------- */

export type JobOpening = {
  /** Items confirmed in the window that have a confirmation recorded. */
  scored: number;
  onTime: number;
  late: number;
  /** Percentage of `scored` opened within target. Null when nothing is scored. */
  onTimePct: number | null;
  targetWorkingMinutes: number;
  /**
   * Items created in the window with NO confirmation recorded — the importer's
   * rows, and anything entered by a path that predates W. Reported separately
   * and never counted as late, which is the whole point.
   */
  unrecorded: number;
};

/** The window the tile reports on. Thirty days, like the OTD tile. */
const OPENING_WINDOW_DAYS = 30;

/**
 * How well SOP Rule 1 is being kept: of the jobs confirmed recently, how many
 * were opened inside the target.
 *
 * THE WINDOW IS ON opened_at (created_at), not on confirmed_at. An item
 * confirmed six weeks ago and opened yesterday is a failure that belongs to
 * yesterday — it is exactly the case the rule exists to catch, and anchoring
 * on the confirmation would hide it outside the window.
 *
 * `unrecorded` IS NOT `late`. v_job_opening reports null, not false, for rows
 * with no confirmation (W1), and this keeps that separation all the way to the
 * tile. Folding them together would have made "opened late" read as the
 * company's entire history on day one.
 *
 * The target and the shift both come from app_setting (09:30-18:00, Sunday
 * off). Overtime is not counted, so this reads slightly generous (W2).
 */
export async function jobOpening(runner: Runner = db): Promise<JobOpening> {
  const [row] = await runner
    .select({
      scored: sql<number>`count(*) filter (where ${vJobOpening.openedOnTime} is not null)::int`,
      onTime: sql<number>`count(*) filter (where ${vJobOpening.openedOnTime})::int`,
      late: sql<number>`count(*) filter (where ${vJobOpening.openedOnTime} = false)::int`,
      unrecorded: sql<number>`count(*) filter (where ${vJobOpening.confirmedAt} is null)::int`,
      target: sql<number>`max(${vJobOpening.targetWorkingMinutes})::int`,
    })
    .from(vJobOpening)
    /*
     * The boundary is compared as an IST CALENDAR DATE, not by casting the
     * date to a timestamptz. `date::timestamptz` resolves against the session
     * TimeZone — UTC on Neon — which would put the edge of the window at
     * 05:30 IST rather than midnight. Immaterial over thirty days, and
     * exactly the habit C10 exists to stop.
     */
    .where(
      sql`(${vJobOpening.openedAt} at time zone 'Asia/Kolkata')::date
          >= today_ist() - ${OPENING_WINDOW_DAYS}::integer`,
    );

  const scored = row?.scored ?? 0;

  return {
    scored,
    onTime: row?.onTime ?? 0,
    late: row?.late ?? 0,
    onTimePct: scored === 0 ? null : ((row?.onTime ?? 0) / scored) * 100,
    targetWorkingMinutes: row?.target ?? 120,
    unrecorded: row?.unrecorded ?? 0,
  };
}

export { OPENING_WINDOW_DAYS };

/* -------------------------------------------------------------------------- */
/* The panels added in the P12 redesign                                        */
/* -------------------------------------------------------------------------- */

export type OrderSplit = {
  /** Everything owed has gone out. */
  delivered: number;
  /** Open, and standing at a stage that is actual floor work (F18). */
  inProduction: number;
  /** Open, but not yet on the floor — PO received, design, awaiting approval. */
  notStarted: number;
  cancelled: number;
  total: number;
};

/**
 * The order book in four slices, for the donut.
 *
 * DELIBERATELY NOT THE `status` COLUMN ALONE. That enum is Open / Closed /
 * Cancelled (B5), which answers "is anything still owed" and nothing about
 * where the work is — a screen split on it would put a job that is halfway
 * through printing in the same slice as one nobody has looked at. The split
 * people actually read is "done / being made / not started / dropped", so
 * `is_process` does the second cut, exactly as `workloadCounts` does it.
 *
 * `delivered` is Closed rather than "dispatched_qty > 0": an item that went
 * out short is still owed and still in production, which is the whole reason
 * pending_qty exists.
 */
export async function orderSplit(runner: Runner = db): Promise<OrderSplit> {
  const [row] = await runner
    .select({
      delivered: sql<number>`count(*) filter (where ${vPoItemStatus.status} = 'Closed')::int`,
      cancelled: sql<number>`count(*) filter (where ${vPoItemStatus.status} = 'Cancelled')::int`,
      inProduction: sql<number>`count(*) filter (
        where ${vPoItemStatus.status} = 'Open'
          and ${vPoItemStatus.pendingQty} > 0
          and ${stage.isProcess}
      )::int`,
      notStarted: sql<number>`count(*) filter (
        where ${vPoItemStatus.status} = 'Open'
          and ${vPoItemStatus.pendingQty} > 0
          and coalesce(${stage.isProcess}, false) = false
      )::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(vPoItemStatus)
    .leftJoin(stage, eq(stage.code, vPoItemStatus.currentStage));

  return {
    delivered: row?.delivered ?? 0,
    inProduction: row?.inProduction ?? 0,
    notStarted: row?.notStarted ?? 0,
    cancelled: row?.cancelled ?? 0,
    total: row?.total ?? 0,
  };
}

export type OutputMonth = {
  /** First of the month, IST. */
  month: string;
  label: string;
  qty: number;
  challans: number;
};

/** How many months of output the chart shows. */
export const OUTPUT_MONTHS = 6;

/**
 * What actually left the building, by month.
 *
 * ACTUALS ONLY, AND NO TARGET LINE. The screen this was modelled on draws a
 * target above its bars; this factory has no target recorded anywhere, and a
 * line drawn from an invented number would be the one thing on the dashboard
 * that is not a fact. If targets are ever typed in, the line belongs here.
 *
 * Months with nothing dispatched are returned as zero rather than skipped —
 * a gap in a bar chart reads as "no data", and "nothing went out in August"
 * is a different and more interesting statement.
 *
 * Draft challans are excluded, the same rule `todaysDispatch` uses: a challan
 * that has not been issued has not dispatched anything.
 */
export async function monthlyOutput(runner: Runner = db): Promise<OutputMonth[]> {
  const rows = await runner.execute<{
    month: string;
    label: string;
    qty: number;
    challans: number;
  }>(sql`
    with months as (
      select generate_series(
        date_trunc('month', today_ist()) - interval '${sql.raw(String(OUTPUT_MONTHS - 1))} months',
        date_trunc('month', today_ist()),
        interval '1 month'
      )::date as m
    )
    select to_char(months.m, 'YYYY-MM-DD')            as month,
           to_char(months.m, 'Mon')                   as label,
           coalesce(sum(dl.qty), 0)::int              as qty,
           count(distinct d.id)::int                  as challans
    from months
    left join dispatch d
      on d.deleted_at is null
     and d.status = 'Dispatched'
     and date_trunc('month', d.dispatch_date) = months.m
    left join dispatch_line dl
      on dl.dispatch_id = d.id and dl.deleted_at is null
    group by months.m
    order by months.m
  `);

  return rows.rows;
}

export type ConsumptionLine = {
  category: string;
  qty: number;
  /** The unit(s) that quantity is counted in — "Sheet", or "Kg, Ltr". */
  units: string;
};

/** The window the consumption panel reads. Matches `material_adc_window_days`. */
export const CONSUMPTION_DAYS = 90;

/**
 * What the store issued, by category, over the window.
 *
 * ADJUSTMENTS ARE NOT CONSUMPTION, which is the same call `v_material_stock`
 * makes for average daily consumption: a count correction says nothing about
 * how fast a thing gets used, and letting one in would make a stock-take look
 * like a busy month.
 *
 * NO PERCENTAGE, AND THAT IS THE POINT. The screen this panel was modelled on
 * shows "Paper 54.2%", which can only be arrived at by adding sheets to kilos
 * to litres and dividing. Done honestly here the number is 99.6% paper — not
 * because paper is most of the spend but because a sheet is a small thing and
 * there are a great many of them. So the panel returns each category in its
 * OWN units and the bars are scaled against the largest, which compares sizes
 * without claiming they are shares of one total.
 */
export async function materialConsumption(runner: Runner = db): Promise<ConsumptionLine[]> {
  const rows = await runner.execute<{ category: string; qty: number; units: string }>(sql`
    select coalesce(mc.name, 'Uncategorised')          as category,
           sum(mi.qty)::float8                         as qty,
           string_agg(distinct m.unit::text, ', ')     as units
    from material_issue mi
    join material_batch b on b.id = mi.batch_id and b.deleted_at is null
    join material m       on m.id = b.material_id and m.deleted_at is null
    left join material_category mc on mc.id = m.category_id
    where mi.deleted_at is null
      and mi.issued_on >= today_ist() - make_interval(days => ${CONSUMPTION_DAYS})
    group by 1
    order by 2 desc
  `);

  return rows.rows.map((r) => ({
    category: r.category,
    qty: Number(r.qty),
    units: r.units,
  }));
}

export type ActiveOrder = {
  poItemId: string;
  itemCode: string;
  itemName: string;
  clientName: string;
  orderedQty: number;
  pendingQty: number;
  stageName: string | null;
  stageColour: string | null;
  committedDate: string | null;
  isOverdue: boolean;
  isAtRisk: boolean;
};

/** How many rows the active-orders panel shows before sending you to the tracker. */
const ACTIVE_LIMIT = 6;

/**
 * The open items worth looking at first.
 *
 * ORDERED BY URGENCY, NOT BY DATE ENTERED. Overdue first, then at risk, then
 * by how soon it is committed — the same priority the Item Tracker sorts by,
 * because a panel that disagreed with the screen it links to would send
 * people to the wrong six rows.
 *
 * Items with no committed date (F8 historicals) sort last and are never
 * called late, which is the rule everywhere else in the system.
 */
export async function activeOrders(runner: Runner = db): Promise<ActiveOrder[]> {
  return runner
    .select({
      poItemId: vPoItemStatus.poItemId,
      itemCode: vPoItemStatus.itemCode,
      itemName: vPoItemStatus.itemName,
      clientName: vPoItemStatus.clientName,
      orderedQty: vPoItemStatus.orderedQty,
      pendingQty: vPoItemStatus.pendingQty,
      stageName: vPoItemStatus.currentStageName,
      stageColour: vPoItemStatus.currentStageColour,
      committedDate: vPoItemStatus.committedDate,
      isOverdue: vPoItemStatus.isOverdue,
      isAtRisk: vPoItemStatus.isAtRisk,
    })
    .from(vPoItemStatus)
    .where(and(eq(vPoItemStatus.status, "Open"), gt(vPoItemStatus.pendingQty, 0)))
    .orderBy(
      desc(vPoItemStatus.isOverdue),
      desc(vPoItemStatus.isAtRisk),
      sql`${vPoItemStatus.committedDate} asc nulls last`,
    )
    .limit(ACTIVE_LIMIT);
}
