import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { paperQtyIn } from "./paper";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import {
  jobCardItem,
  client,
  design,
  jobCard,
  machine,
  material,
  poItem,
  pressRun,
  purchaseOrder,
} from "@/db/schema";
import { vPoItemStatus } from "@/db/views";
import { matchesEveryTerm } from "@/lib/search";
import { poAwaitedSql } from "@/modules/purchase-orders/queries";
import type { PaperBundle } from "./paper";

/**
 * Reads for job cards.
 *
 * A job card is a DOCUMENT, and almost everything on it belongs to something
 * else — the item, its purchase order, its client, its design. So the queries
 * here are wide joins rather than a row plus five lookups: the card is only
 * ever read in order to print it or to look at what was printed, and both need
 * the whole thing at once.
 */

type Runner = typeof db | Tx;

const LIVE = isNull(jobCard.deletedAt);

/**
 * A card the floor could still be working from.
 *
 * Completed and Cancelled are history, and burying this week's six cards under
 * two years of them is the failure the Item Tracker's open-only default exists
 * to prevent (F22).
 *
 * ONE LIST, EXPORTED, because the second copy of it was wrong. On 23 Dec 2026
 * the job-work card picker was written with a hand-typed
 * `status in ('Planned', 'Released', 'On Hold')` — and 'Released' is not a
 * job_card_status. Postgres rejected the whole query, so Job Work In threw a
 * server error for every role that can write to it. A raw sql`` template is
 * invisible to tsc; `inArray(jobCard.status, …)` is not. Anything that needs
 * "open cards" imports this and goes through the query builder.
 */
export const OPEN_JOB_CARD_STATUSES = ["Planned", "In Process", "On Hold"] as const;

export type JobCardDetail = {
  id: string;
  jcNo: string;
  plannedQty: number | null;
  plannedDate: string | null;
  status: string;
  holdReason: string | null;
  notes: string | null;

  paperSupplyBy: string | null;
  plateSupplyBy: string | null;
  plateJobId: string | null;
  machineId: string | null;
  machineName: string | null;
  machineSheetSize: string | null;

  checklistPaper: boolean;
  checklistPlates: boolean;
  checklistColour: boolean;

  paperSize: string | null;
  paperGsm: string | null;
  paperFinish: string | null;
  /** The paper in the store this card names, when the picker chose one (O2). */
  materialId: string | null;
  materialSku: string | null;
  paperQty: number | null;
  paperBundle: PaperBundle | null;
  paperSheetsPerBundle: number | null;
  paperParts: number | null;
  ups: number | null;
  paperRemarks: string | null;

  execNoOfColours: string | null;
  execPantone: string | null;

  fabricationRemarks: string | null;

  finalQty: number | null;
  wastageQty: number | null;
  executionRemarks: string | null;

  createdAt: Date;

  pressRunId: string | null;
  runNo: string | null;
  runDate: string | null;
  runMachine: string | null;

  /*
   * ALL NULLABLE SINCE 0062, because a card line may be anchored to a party's
   * consignment instead of a PO item. On a card whose only line is a
   * consignment there is no order, no client and no item code — not "unknown",
   * genuinely none — and the screens say so rather than printing an empty band
   * where a client name belongs.
   *
   * This is the type talking honestly about a shape the database now permits.
   * It was `string` and inner-joined until the attach control was built, which
   * meant such a card could not be fetched at all.
   */
  poItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  orderedQty: number | null;
  committedDate: string | null;
  itemStatus: string | null;

  purchaseOrderId: string | null;
  poInternalNo: string | null;
  clientPoNo: string | null;
  /** N1: the order has no client PO number yet. Printed as such. */
  poAwaited: boolean;
  poDate: string | null;

  clientId: string | null;
  clientCode: string | null;
  clientName: string | null;

  designId: string | null;
  designCode: string | null;
  designJobName: string | null;
  designJobSize: string | null;
  designGsm: string | null;
  designPaperType: string | null;
  designPrintType: string | null;
  designNoOfColours: string | null;
  designMaterialId: string | null;
};

/**
 * One job card, with everything printed on it.
 *
 * The design columns come back even when `design_id` is null — spec 6.3 makes
 * the design optional on a PO item, and a card for an item with no design is
 * a card whose paper detail is printed blank for hand entry (J5), not an
 * error.
 */
export async function getJobCard(
  id: string,
  runner: Runner = db,
): Promise<JobCardDetail | null> {
  const [row] = await runner
    .select({
      id: jobCard.id,
      jcNo: jobCard.jcNo,
      plannedQty: jobCardItem.plannedQty,
      plannedDate: jobCard.plannedDate,
      status: jobCard.status,
      holdReason: jobCard.holdReason,
      notes: jobCard.notes,

      paperSupplyBy: jobCard.paperSupplyBy,
      plateSupplyBy: jobCard.plateSupplyBy,
      plateJobId: jobCard.plateJobId,
      machineId: jobCard.machineId,
      machineName: machine.name,
      machineSheetSize: machine.sheetSize,

      checklistPaper: jobCard.checklistPaper,
      checklistPlates: jobCard.checklistPlates,
      checklistColour: jobCard.checklistColour,

      paperSize: jobCard.paperSize,
      paperGsm: jobCard.paperGsm,
      paperFinish: jobCard.paperFinish,
      materialId: jobCard.materialId,
      materialSku: material.sku,
      paperQty: jobCard.paperQty,
      paperBundle: jobCard.paperBundle,
      paperSheetsPerBundle: jobCard.paperSheetsPerBundle,
      paperParts: jobCard.paperParts,
      ups: jobCard.ups,
      paperRemarks: jobCard.paperRemarks,

      execNoOfColours: jobCard.execNoOfColours,
      execPantone: jobCard.execPantone,

      fabricationRemarks: jobCard.fabricationRemarks,

      finalQty: jobCard.finalQty,
      wastageQty: jobCard.wastageQty,
      executionRemarks: jobCard.executionRemarks,

      createdAt: jobCard.createdAt,

      pressRunId: jobCard.pressRunId,
      runNo: pressRun.runNo,
      runDate: pressRun.runDate,
      runMachine: pressRun.machine,

      poItemId: poItem.id,
      itemCode: poItem.itemCode,
      itemName: poItem.itemName,
      orderedQty: poItem.orderedQty,
      committedDate: poItem.committedDate,
      itemStatus: poItem.status,

      purchaseOrderId: purchaseOrder.id,
      poInternalNo: purchaseOrder.internalNo,
      clientPoNo: purchaseOrder.poNo,
      poAwaited: poAwaitedSql,
      poDate: purchaseOrder.poDate,

      clientId: client.id,
      clientCode: client.code,
      clientName: client.name,

      designId: design.id,
      designCode: design.designCode,
      designJobName: design.jobName,
      designJobSize: design.jobSize,
      designGsm: design.gsm,
      designPaperType: design.paperType,
      designPrintType: design.printType,
      designNoOfColours: design.noOfColours,
      /** The design's usual paper (O6) — the picker's default on this card. */
      designMaterialId: design.materialId,
    })
    .from(jobCard)
    /*
     * THE CARD'S FIRST ITEM (J25). A card may cover several; this screen shows
     * one set of item columns, so it takes the earliest added. The full list
     * comes from `jobCardItems()`.
     */
    .innerJoin(jobCardItem, and(eq(jobCardItem.jobCardId, jobCard.id), isNull(jobCardItem.deletedAt)))
    /*
     * LEFT, NOT INNER, SINCE 0062 — and this was a real bug for the hours
     * between 0062 landing and the attach control being built.
     *
     * A card line may now be anchored to a party's consignment instead of a PO
     * item, so po_item_id can be NULL. Inner-joined, a card whose ONLY line is
     * a consignment returned no row at all: /job-cards/[id] would have 404'd
     * and the printed sheet with it, on exactly the card this feature exists to
     * create. Nothing caught it because nothing could create such a card until
     * there was a button to do it.
     *
     * Everything downstream of po_item is nullable as a result, and both
     * screens fall back to the consignment's party and description.
     */
    .leftJoin(poItem, eq(poItem.id, jobCardItem.poItemId))
    .leftJoin(purchaseOrder, eq(purchaseOrder.id, poItem.purchaseOrderId))
    .leftJoin(client, eq(client.id, purchaseOrder.clientId))
    .leftJoin(design, eq(design.id, poItem.designId))
    .leftJoin(material, eq(material.id, jobCard.materialId))
    .leftJoin(pressRun, eq(pressRun.id, jobCard.pressRunId))
    .leftJoin(machine, eq(machine.id, jobCard.machineId))
    .where(and(eq(jobCard.id, id), LIVE))
    /*
     * A MIXED CARD — some PO items, some consignments — must still print its PO
     * header. Without `nulls last` the row chosen is whichever was added first,
     * so a card could lose its client band depending on the order somebody
     * happened to attach things in.
     */
    .orderBy(sql`${jobCardItem.poItemId} nulls last`, asc(jobCardItem.createdAt))
    .limit(1);

  // paper_qty is numeric since 0068, so the driver hands back "2.50". One
  // conversion here rather than a Number() at each of the places that read it.
  return row ? { ...row, paperQty: paperQtyIn(row.paperQty) } : null;
}

/** The raw row, for actions that check before writing. */
export async function getJobCardRecord(id: string, runner: Runner = db) {
  const [row] = await runner
    .select()
    .from(jobCard)
    .where(and(eq(jobCard.id, id), LIVE))
    .limit(1);

  return row ?? null;
}

/*
 * The stage-based fabrication checklist used to live here, and is gone.
 *
 * It printed every `is_process` stage with an empty box for the floor to tick,
 * which was right while the system held no fabrication detail. It cannot
 * express the card's real vocabulary: three laminations under one LAMINATION
 * stage, two UV lines under one UV stage, and Varnish and Embossing under no
 * stage at all. `printedChecklist` in src/modules/fabrication/queries.ts is
 * the replacement, and it carries each line's ANSWER as well as its tick (J8).
 */


/**
 * How many live cards this item already has.
 *
 * Drives the second-card warning (J3). Not a constraint: spec section 3 says a
 * PO item may have several job cards for repeat and split runs, so this counts
 * in order to ask a question, never to refuse.
 *
 * CANCELLED CARDS ARE NOT COUNTED (J12). A cancelled card is one that was
 * raised and then withdrawn — it did not run, and warning "this item already
 * has a card" on the strength of one somebody deliberately cancelled would
 * make the warning noise, which is how a warning stops being read.
 */
export async function liveCardCountFor(
  poItemId: string,
  runner: Runner = db,
  excludeId?: string,
): Promise<number> {
  const [row] = await runner
    .select({ n: count() })
    .from(jobCard)
    .innerJoin(jobCardItem, and(eq(jobCardItem.jobCardId, jobCard.id), isNull(jobCardItem.deletedAt)))
    .where(
      and(
        eq(jobCardItem.poItemId, poItemId),
        LIVE,
        ne(jobCard.status, "Cancelled"),
        excludeId ? ne(jobCard.id, excludeId) : undefined,
      ),
    );

  return row?.n ?? 0;
}

export type ReleasableItem = {
  poItemId: string;
  itemCode: string;
  itemName: string;
  clientCode: string;
  clientName: string;
  pendingQty: number;
  committedDate: string | null;
  currentStageName: string | null;
  cardCount: number;
};

/**
 * The one item a release form is being opened for.
 *
 * Read through `v_po_item_status` rather than `po_item`, so `pending_qty` has
 * exactly one definition (non-negotiable 2) and the default planned quantity
 * on the form is the same number the Item Tracker shows.
 */
export async function releasableItem(
  poItemId: string,
  runner: Runner = db,
): Promise<ReleasableItem | null> {
  const [row] = await runner
    .select({
      poItemId: vPoItemStatus.poItemId,
      itemCode: vPoItemStatus.itemCode,
      itemName: vPoItemStatus.itemName,
      /** Section Z — defaults Paper supplied by to Party on release. */
      isJobWork: vPoItemStatus.isJobWork,
      clientCode: vPoItemStatus.clientCode,
      clientName: vPoItemStatus.clientName,
      pendingQty: vPoItemStatus.pendingQty,
      committedDate: vPoItemStatus.committedDate,
      currentStageName: vPoItemStatus.currentStageName,
    })
    .from(vPoItemStatus)
    .where(eq(vPoItemStatus.poItemId, poItemId))
    .limit(1);

  if (!row) return null;

  return { ...row, cardCount: await liveCardCountFor(poItemId, runner) };
}

export type ItemJobCardRow = {
  id: string;
  jcNo: string;
  plannedQty: number | null;
  plannedDate: string | null;
  status: string;
  finalQty: number | null;
  wastageQty: number | null;
  machineName: string | null;
  pressRunId: string | null;
};

/**
 * The cards on one item, for the Item Tracker panel.
 *
 * Supersedes `getItemJobCards` in the items module, which returned four
 * columns for a table that never rendered because nothing created a card. The
 * extra columns are the ones somebody opening the tracker actually wants:
 * what ran, on what, and what came off.
 */
export async function jobCardsForItem(
  poItemId: string,
  runner: Runner = db,
): Promise<ItemJobCardRow[]> {
  return runner
    .select({
      id: jobCard.id,
      jcNo: jobCard.jcNo,
      // This item's share of the card, not the card's total (J25).
      plannedQty: jobCardItem.plannedQty,
      plannedDate: jobCard.plannedDate,
      status: jobCard.status,
      finalQty: jobCard.finalQty,
      wastageQty: jobCard.wastageQty,
      machineName: machine.name,
      pressRunId: jobCard.pressRunId,
    })
    .from(jobCard)
    .innerJoin(jobCardItem, and(eq(jobCardItem.jobCardId, jobCard.id), isNull(jobCardItem.deletedAt)))
    .leftJoin(machine, eq(machine.id, jobCard.machineId))
    .where(and(eq(jobCardItem.poItemId, poItemId), LIVE))
    .orderBy(desc(jobCard.plannedDate), desc(jobCard.createdAt));
}

/** The presses a job card may be ticked against (J10). */
export async function machineOptions(runner: Runner = db) {
  return runner
    .select({
      id: machine.id,
      name: machine.name,
      sheetSize: machine.sheetSize,
    })
    .from(machine)
    .where(and(isNull(machine.deletedAt), eq(machine.isActive, true)))
    .orderBy(asc(machine.sequence), asc(machine.name));
}

export type JobCardListRow = {
  id: string;
  jcNo: string;
  plannedDate: string | null;
  status: string;
  plannedQty: number | null;
  finalQty: number | null;
  itemCode: string;
  itemName: string;
  clientCode: string;
  clientName: string;
  machineName: string | null;
  pressRunId: string | null;
};

/**
 * The job card list — every card, newest planned first.
 *
 * One search box across card number, item, client and machine, on the same
 * reasoning as the Item Tracker (F24): somebody asked to reprint "the
 * Fertilina card" has a fragment, not a field name.
 */
export async function searchJobCards(
  query: string,
  opts: { openOnly?: boolean; limit?: number } = {},
): Promise<JobCardListRow[]> {
  /*
   * Every term has to match something, so typing more words narrows the list
   * — the same rule Stage Update searches by. Status is included because it is
   * a column on this grid and "on hold" is a question people ask of it; it is
   * cast to text first, since Postgres has no ILIKE for an enum.
   */
  const matches = matchesEveryTerm(query, (like) => [
    ilike(jobCard.jcNo, like),
    ilike(poItem.itemCode, like),
    ilike(poItem.itemName, like),
    ilike(client.code, like),
    ilike(client.name, like),
    ilike(machine.name, like),
    sql`${jobCard.status}::text ilike ${like}`,
  ]);

  const openOnly = opts.openOnly ? inArray(jobCard.status, OPEN_JOB_CARD_STATUSES) : undefined;

  return db
    .select({
      id: jobCard.id,
      jcNo: jobCard.jcNo,
      plannedDate: jobCard.plannedDate,
      status: jobCard.status,
      plannedQty: jobCardItem.plannedQty,
      finalQty: jobCard.finalQty,
      itemCode: poItem.itemCode,
      itemName: poItem.itemName,
      clientCode: client.code,
      clientName: client.name,
      machineName: machine.name,
      pressRunId: jobCard.pressRunId,
    })
    .from(jobCard)
    /*
     * ONE ROW PER CARD, showing its first item. A card covering three items is
     * one document and belongs on this grid once; the items are listed on the
     * card itself (J25).
     */
    .innerJoin(jobCardItem, and(eq(jobCardItem.jobCardId, jobCard.id), isNull(jobCardItem.deletedAt)))
    .innerJoin(poItem, eq(poItem.id, jobCardItem.poItemId))
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, poItem.purchaseOrderId))
    .innerJoin(client, eq(client.id, purchaseOrder.clientId))
    .leftJoin(machine, eq(machine.id, jobCard.machineId))
    .where(and(LIVE, matches, openOnly))
    .orderBy(sql`${jobCard.plannedDate} desc nulls last`, desc(jobCard.createdAt))
    .limit(opts.limit ?? 200);
}

export type ReleasableRow = {
  poItemId: string;
  itemCode: string;
  itemName: string;
  /** Section Z — defaults Paper supplied by to Party on release. */
  isJobWork: boolean;
  clientCode: string;
  clientName: string;
  poInternalNo: string;
  pendingQty: number;
  committedDate: string | null;
  /** From the view, so it is measured against today_ist() and not a JS clock. */
  daysToCommitted: number | null;
  currentStageName: string | null;
  isOverdue: boolean;
  cards: number;
};

/**
 * Items a job card could be raised against — the picker on /job-cards/new.
 *
 * Every OPEN item with quantity still owed, most urgent first, in the same
 * order the Item Tracker and Stage Update use. Items that already have a card
 * are included and say so: a second card is legitimate for a split or repeat
 * run (J3), so this counts in order to inform rather than to filter.
 */
export async function releasableItems(query = "", limit = 200): Promise<ReleasableRow[]> {
  const matches = matchesEveryTerm(query, (like) => [
    ilike(vPoItemStatus.itemCode, like),
    ilike(vPoItemStatus.itemName, like),
    ilike(vPoItemStatus.clientCode, like),
    ilike(vPoItemStatus.clientName, like),
    ilike(vPoItemStatus.poInternalNo, like),
  ]);

  return db
    .select({
      poItemId: vPoItemStatus.poItemId,
      itemCode: vPoItemStatus.itemCode,
      itemName: vPoItemStatus.itemName,
      /** Section Z — defaults Paper supplied by to Party on release. */
      isJobWork: vPoItemStatus.isJobWork,
      clientCode: vPoItemStatus.clientCode,
      clientName: vPoItemStatus.clientName,
      poInternalNo: vPoItemStatus.poInternalNo,
      pendingQty: vPoItemStatus.pendingQty,
      committedDate: vPoItemStatus.committedDate,
      daysToCommitted: vPoItemStatus.daysToCommitted,
      currentStageName: vPoItemStatus.currentStageName,
      isOverdue: vPoItemStatus.isOverdue,
      /*
       * Live cards already on this item. Written with an explicit table name
       * rather than drizzle's `${column}` interpolation — in a correlated
       * subquery that renders bare names and silently compares a column to
       * itself, which is the bug H7 documents and that shipped twice.
       */
      cards: sql<number>`(
        select count(*)::int
          from job_card jc
          join job_card_item jci on jci.job_card_id = jc.id
        where jci.po_item_id = v_po_item_status.po_item_id
          and jci.deleted_at is null
          and jc.deleted_at is null
      )`,
    })
    .from(vPoItemStatus)
    .where(and(eq(vPoItemStatus.status, "Open"), gt(vPoItemStatus.pendingQty, 0), matches))
    .orderBy(
      desc(vPoItemStatus.isOverdue),
      sql`${vPoItemStatus.committedDate} asc nulls last`,
      asc(vPoItemStatus.itemCode),
    )
    .limit(limit);
}

/**
 * The items a bulk release is about to put on one plate (J20).
 *
 * ONE QUERY, not `releasableItem()` in a loop. Five items meant five round
 * trips to Neon over a websocket before anything was written, and the checks
 * they feed are all-or-nothing anyway — there is no point discovering the
 * fifth failure four queries after the first.
 *
 * Read through `v_po_item_status` for the same reason the single release is:
 * `pending_qty` has exactly one definition (non-negotiable 2), and the
 * quantity defaulted onto each row must be the number the Item Tracker shows.
 *
 * Missing ids are simply absent from the result. The caller compares what it
 * asked for against what came back and names what it could not find, which is
 * a better message than "one of those items is gone".
 *
 * THAT CONTRACT IS WHY THE IDS ARE FILTERED FIRST. These arrive in a URL, and
 * `po_item_id in ('abc')` against a uuid column does not return no rows — it
 * throws 22P02, which in a server component is an unhandled error and a 500
 * page rather than the "choose again" message the caller already writes. An id
 * that cannot exist is absent from the result, which is what the caller is
 * already prepared for. Duplicates collapse for the same reason: asking twice
 * is one question.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function releasableItemsByIds(
  poItemIds: readonly string[],
  runner: Runner = db,
): Promise<ReleasableItem[]> {
  const ids = [...new Set(poItemIds.filter((id) => UUID.test(id)))];
  if (ids.length === 0) return [];

  const rows = await runner
    .select({
      poItemId: vPoItemStatus.poItemId,
      itemCode: vPoItemStatus.itemCode,
      itemName: vPoItemStatus.itemName,
      /** Section Z — defaults Paper supplied by to Party on release. */
      isJobWork: vPoItemStatus.isJobWork,
      clientCode: vPoItemStatus.clientCode,
      clientName: vPoItemStatus.clientName,
      pendingQty: vPoItemStatus.pendingQty,
      committedDate: vPoItemStatus.committedDate,
      currentStageName: vPoItemStatus.currentStageName,
    })
    .from(vPoItemStatus)
    .where(inArray(vPoItemStatus.poItemId, ids));

  // Live card counts for all of them at once, so J3's second-card question can
  // be asked once for the batch rather than five times.
  const counts = await runner
    .select({ poItemId: jobCardItem.poItemId, n: count() })
    .from(jobCardItem)
    .innerJoin(jobCard, eq(jobCard.id, jobCardItem.jobCardId))
    .where(and(inArray(jobCardItem.poItemId, ids), isNull(jobCardItem.deletedAt), LIVE))
    .groupBy(jobCardItem.poItemId);

  const byItem = new Map(
    counts.filter((c) => c.poItemId !== null).map((c) => [c.poItemId!, Number(c.n)]),
  );

  return rows.map((r) => ({ ...r, cardCount: byItem.get(r.poItemId) ?? 0 }));
}

/** The PO items a job card covers, in the order they were added (J25). */
export async function jobCardItemIds(
  jobCardId: string,
  runner: Runner = db,
): Promise<string[]> {
  const rows = await runner
    .select({ poItemId: jobCardItem.poItemId })
    .from(jobCardItem)
    .where(
      and(
        eq(jobCardItem.jobCardId, jobCardId),
        isNull(jobCardItem.deletedAt),
        // A card may now also cover a party's consignment (0062), whose rows
        // carry no po_item_id. Said explicitly rather than left to the type:
        // this function promises PO items and must keep promising only those.
        isNotNull(jobCardItem.poItemId),
      ),
    )
    .orderBy(asc(jobCardItem.createdAt));

  return rows.map((r) => r.poItemId!);
}

export type JobCardItemRow = {
  poItemId: string;
  plannedQty: number | null;
  itemCode: string;
  itemName: string;
  clientCode: string;
  clientName: string;
  orderedQty: number;
  committedDate: string | null;
};

/**
 * Every item on a job card, with what the card plans for each (J25).
 *
 * Read through `v_po_item_status` for the ordered quantity and committed date,
 * so the card screen shows the same numbers as the Item Tracker.
 */
export async function jobCardItems(
  jobCardId: string,
  runner: Runner = db,
): Promise<JobCardItemRow[]> {
  return runner
    .select({
      // From the VIEW, not from job_card_item. The column became nullable in
      // 0062 when a card gained a second kind of anchor; the view's own id
      // cannot be null, and the inner join below already restricts this query
      // to PO-item lines, so reading it here is honest rather than an assertion.
      poItemId: vPoItemStatus.poItemId,
      plannedQty: jobCardItem.plannedQty,
      itemCode: vPoItemStatus.itemCode,
      itemName: vPoItemStatus.itemName,
      clientCode: vPoItemStatus.clientCode,
      clientName: vPoItemStatus.clientName,
      orderedQty: vPoItemStatus.orderedQty,
      committedDate: vPoItemStatus.committedDate,
    })
    .from(jobCardItem)
    .innerJoin(vPoItemStatus, eq(vPoItemStatus.poItemId, jobCardItem.poItemId))
    .where(and(eq(jobCardItem.jobCardId, jobCardId), isNull(jobCardItem.deletedAt)))
    .orderBy(asc(jobCardItem.createdAt));
}

