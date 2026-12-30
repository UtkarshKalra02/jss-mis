import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { jobCard, jobCardItem, poItem, pressRun, stage } from "@/db/schema";
import { vPoItemStatus } from "@/db/views";

import type { StageOption } from "./precedence";

export type StageUpdateRow = {
  poItemId: string;
  itemCode: string;
  itemName: string;
  clientCode: string;
  clientName: string;
  poInternalNo: string;
  orderedQty: number;
  pendingQty: number;
  jobType: "New" | "Repeat";
  priority: string;
  currentStage: string | null;
  currentStageName: string | null;
  currentStageColour: string | null;
  currentStageSequence: number | null;
  currentStageSince: Date | null;
  committedDate: string | null;
  daysToCommitted: number | null;
  isOverdue: boolean;
  isAtRisk: boolean;
  /** Stage codes from the item's design route. Empty when it has none (F4). */

  /**
   * The press run this item's job card was printed in, when it was ganged.
   *
   * Null for the overwhelming majority — ganging is three to eight jobs a
   * month (H1) — and those rows render exactly as they always have. It is here
   * so the screen can COLLAPSE a shared plate into one row (H8); the data
   * itself is untouched, per client and per job card as H1 built it.
   */
  pressRunId: string | null;
  runNo: string | null;
  runDate: string | null;
  runMachine: string | null;
};

/**
 * Every open item with work still owed — spec 6.7's grid.
 *
 * Ordered the same way the Item Tracker orders: overdue first, then the
 * nearest commitment. Two screens that disagree about what is urgent are two
 * screens somebody has to reconcile in their head.
 *
 */
export async function listItemsToUpdate(): Promise<StageUpdateRow[]> {
  /*
   * The press run for each item, at most one row per item.
   *
   * An item may have several job cards (spec section 3 — split and repeat
   * runs), so this takes the most recently planned card that is actually on a
   * run. DISTINCT ON is what keeps one item to one row; a plain join would
   * duplicate an item across two plates and put it on the screen twice.
   */
  const gang = db
    .selectDistinctOn([jobCardItem.poItemId], {
      poItemId: jobCardItem.poItemId,
      pressRunId: pressRun.id,
      runNo: pressRun.runNo,
      runDate: pressRun.runDate,
      runMachine: pressRun.machine,
    })
    .from(jobCard)
    .innerJoin(
      jobCardItem,
      and(eq(jobCardItem.jobCardId, jobCard.id), isNull(jobCardItem.deletedAt)),
    )
    .innerJoin(pressRun, eq(pressRun.id, jobCard.pressRunId))
    .where(and(isNull(jobCard.deletedAt), isNull(pressRun.deletedAt)))
    .orderBy(
      jobCardItem.poItemId,
      sql`${jobCard.plannedDate} desc nulls last`,
      desc(jobCard.createdAt),
    )
    .as("gang");

  return db
    .select({
      poItemId: vPoItemStatus.poItemId,
      itemCode: vPoItemStatus.itemCode,
      itemName: vPoItemStatus.itemName,
      clientCode: vPoItemStatus.clientCode,
      clientName: vPoItemStatus.clientName,
      poInternalNo: vPoItemStatus.poInternalNo,
      orderedQty: vPoItemStatus.orderedQty,
      pendingQty: vPoItemStatus.pendingQty,
      jobType: vPoItemStatus.jobType,
      priority: vPoItemStatus.priority,
      currentStage: vPoItemStatus.currentStage,
      currentStageName: vPoItemStatus.currentStageName,
      currentStageColour: vPoItemStatus.currentStageColour,
      currentStageSequence: vPoItemStatus.currentStageSequence,
      currentStageSince: vPoItemStatus.currentStageSince,
      committedDate: vPoItemStatus.committedDate,
      daysToCommitted: vPoItemStatus.daysToCommitted,
      isOverdue: vPoItemStatus.isOverdue,
      isAtRisk: vPoItemStatus.isAtRisk,
      pressRunId: gang.pressRunId,
      runNo: gang.runNo,
      runDate: gang.runDate,
      runMachine: gang.runMachine,
    })
    .from(vPoItemStatus)
    .innerJoin(poItem, eq(poItem.id, vPoItemStatus.poItemId))
    .leftJoin(gang, eq(gang.poItemId, vPoItemStatus.poItemId))
    .where(and(eq(vPoItemStatus.status, "Open"), gt(vPoItemStatus.pendingQty, 0)))
    .orderBy(
      desc(vPoItemStatus.isOverdue),
      sql`${vPoItemStatus.committedDate} asc nulls last`,
      asc(vPoItemStatus.itemCode),
    );
}

/**
 * Every active stage, in sequence order.
 *
 * NOT filtered by is_process (F18). That flag decides what a DESIGN's route may
 * contain; this screen has to offer everything, because a job has to be moved
 * to READY and to DISPATCHED and neither is a manufacturing step.
 */
export async function listAllStages(): Promise<StageOption[]> {
  return db
    .select({
      code: stage.code,
      name: stage.name,
      colour: stage.colour,
      sequence: stage.sequence,
      isOptional: stage.isOptional,
      appliesTo: stage.appliesTo,
    })
    .from(stage)
    .where(and(isNull(stage.deletedAt), eq(stage.isActive, true)))
    .orderBy(asc(stage.sequence));
}

/**
 * How many live job cards each of these runs holds, in total.
 *
 * Needed because Stage Update only ever shows OPEN work: a plate that carried
 * three jobs shows two rows once one of them has been delivered, and a header
 * reading "3 jobs" against two visible rows is a worse lie than no number at
 * all. The screen says "2 of 3 jobs shown" instead.
 *
 * Written with an explicit table name rather than drizzle's `${column}`
 * interpolation. In a single-table query drizzle renders column references
 * bare, so a correlated subquery silently compares a column to itself and
 * every count comes back zero with no error anywhere — the bug H7 documents
 * and that shipped twice before it was found.
 */
export async function runCardCounts(runIds: readonly string[]): Promise<Map<string, number>> {
  if (runIds.length === 0) return new Map();

  const rows = await db
    .select({
      pressRunId: jobCard.pressRunId,
      cards: sql<number>`count(*)::int`,
    })
    .from(jobCard)
    .where(and(inArray(jobCard.pressRunId, [...runIds]), isNull(jobCard.deletedAt)))
    .groupBy(jobCard.pressRunId);

  return new Map(rows.filter((r) => r.pressRunId !== null).map((r) => [r.pressRunId!, r.cards]));
}

/**
 * What a scanned job card points at.
 *
 * `poItemIds` are the order lines on the card. It is EMPTY for a card raised
 * against a party's consignment (0062): those carry no PO item, cannot reach
 * this screen by decision ("card only, no stages", 29 Dec), and so the caller
 * has to tell the operator that rather than show them an empty grid. The two
 * cases are distinguished by `isJobWorkOnly`, because "this card has no stages"
 * and "everything on this card is finished" look identical otherwise and mean
 * opposite things.
 *
 * Deleted cards are not found, so a scan of a withdrawn sheet says the card
 * does not exist instead of quietly resolving to its lines.
 */
export type ScannedCard = {
  id: string;
  jcNo: string;
  poItemIds: string[];
  isJobWorkOnly: boolean;
};

export async function cardByNumber(jcNo: string): Promise<ScannedCard | null> {
  const trimmed = jcNo.trim();
  if (trimmed === "") return null;

  /*
   * Matched case-insensitively and without surrounding space. The number
   * reaches this function three ways — scanned, typed on a phone keyboard that
   * capitalises, or pasted — and "jc-2026-0042" is not a different card.
   */
  const [card] = await db
    .select({ id: jobCard.id, jcNo: jobCard.jcNo })
    .from(jobCard)
    .where(and(sql`upper(${jobCard.jcNo}) = upper(${trimmed})`, isNull(jobCard.deletedAt)))
    .limit(1);

  if (!card) return null;

  const lines = await db
    .select({ poItemId: jobCardItem.poItemId })
    .from(jobCardItem)
    .where(and(eq(jobCardItem.jobCardId, card.id), isNull(jobCardItem.deletedAt)));

  const poItemIds = lines
    .map((l) => l.poItemId)
    .filter((id): id is string => id !== null);

  return {
    id: card.id,
    jcNo: card.jcNo,
    poItemIds,
    /*
     * Lines exist but none of them is an order line — so every line on this
     * card is a consignment. A card with NO lines at all is not job-work-only;
     * it is an empty card, which is its own (pre-existing) oddity.
     */
    isJobWorkOnly: lines.length > 0 && poItemIds.length === 0,
  };
}
