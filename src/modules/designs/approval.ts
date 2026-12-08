import { and, desc, eq } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { designApprovalEvent } from "@/db/schema";

import { foldRounds, type ApprovalEvent, type ApprovalHistory } from "./approval-types";

export {
  foldRounds,
  formatTurnaround,
  type ApprovalEvent,
  type ApprovalHistory,
  type ApprovalRound,
} from "./approval-types";

/**
 * Reading an artwork approval history — migration 0057, P14.
 *
 * THE TURNAROUND IS DERIVED, NEVER STORED. It is the gap between a Sent event
 * and the decision that answered it, computed from the rows every time. A
 * stored figure would be a second copy of something the events already say,
 * and the two would disagree the first time anybody appended a correcting
 * event.
 *
 * A ROUND is one send and the decision that closed it. Rounds are what a
 * printer actually experiences: artwork out, comments back, artwork out again.
 * A design can sit in several — the total is the sum of the closed ones, and
 * an open round (sent, no answer yet) is reported separately because it is
 * still running and adding it to a total would make that total move on its
 * own.
 */

type Runner = typeof db | Tx;

/** Every event for one design, newest first, folded into rounds. */
export async function approvalHistory(
  designId: string,
  runner: Runner = db,
  now: Date = new Date(),
): Promise<ApprovalHistory> {
  const rows = await runner
    .select({
      id: designApprovalEvent.id,
      kind: designApprovalEvent.kind,
      eventAt: designApprovalEvent.eventAt,
      enteredBy: designApprovalEvent.enteredBy,
      note: designApprovalEvent.note,
    })
    .from(designApprovalEvent)
    .where(eq(designApprovalEvent.designId, designId))
    .orderBy(desc(designApprovalEvent.eventAt));

  return foldRounds(rows, now);
}

/** The most recent event of one kind, for "sent on …" without the whole list. */
export async function lastEventOfKind(
  designId: string,
  kind: string,
  runner: Runner = db,
): Promise<ApprovalEvent | null> {
  const [row] = await runner
    .select({
      id: designApprovalEvent.id,
      kind: designApprovalEvent.kind,
      eventAt: designApprovalEvent.eventAt,
      enteredBy: designApprovalEvent.enteredBy,
      note: designApprovalEvent.note,
    })
    .from(designApprovalEvent)
    .where(and(eq(designApprovalEvent.designId, designId), eq(designApprovalEvent.kind, kind)))
    .orderBy(desc(designApprovalEvent.eventAt))
    .limit(1);

  return row ?? null;
}

