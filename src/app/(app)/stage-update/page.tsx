import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { PageHeader } from "@/components/shell/page-header";
import { StageUpdateScreen } from "@/components/stage-update/stage-update-screen";
import {
  cardByNumber,
  listAllStages,
  listItemsToUpdate,
  runCardCounts,
} from "@/modules/stage-update/queries";
import { classifyScan, showsGrid } from "@/modules/stage-update/scan";

export const metadata: Metadata = { title: "Stage update · JSS MIS" };

/**
 * Spec 6.7. PLANNER on a laptop, FLOOR on a phone.
 *
 * This is Ajay's landing route — FLOOR has no dashboard, and this is the better
 * phone experience than one he could not act on anyway.
 *
 * ?card=JC-2026-0042 is what the QR on the printed job card carries (CC16). It
 * narrows the grid to that card's lines, so an operator who has just scanned the
 * sheet in his hand sees those lines and nothing else. The four things a scan
 * can mean are sorted out by classifyScan, which is where they are tested.
 */
export default async function StageUpdatePage({
  searchParams,
}: {
  searchParams: Promise<{ card?: string }>;
}) {
  await requireAccess("stage_update", "write");

  const { card: typed } = await searchParams;

  const [rows, stages, card] = await Promise.all([
    listItemsToUpdate(),
    listAllStages(),
    typed?.trim() ? cardByNumber(typed) : Promise.resolve(null),
  ]);

  const onCard = card && !card.isJobWorkOnly ? new Set(card.poItemIds) : null;
  const visible = onCard ? rows.filter((r) => onCard.has(r.poItemId)) : rows;
  const scan = classifyScan(typed, card, onCard ? visible.length : rows.length);

  /*
   * Gang counts come from what is ON SCREEN. Counting a plate's members across
   * the whole order book would print "3 jobs on this plate" beside a row that
   * is the only one the operator can see.
   */
  const runIds = [...new Set(visible.map((r) => r.pressRunId).filter((id): id is string => !!id))];
  const cardCounts = Object.fromEntries(await runCardCounts(runIds));

  const showAll = (
    <Link href="/stage-update" className="underline underline-offset-2">
      Show all open items
    </Link>
  );

  return (
    <div>
      <PageHeader
        title="Stage update"
        description="Overdue first, then whatever is due soonest. Moving a job backwards is allowed — it is recorded as a new event, never by undoing the old one. Jobs printed together on one plate are grouped; open the run to move any of them."
        actions={
          <span className="text-muted-foreground text-[13px] tabular-nums">
            {visible.length} open item{visible.length === 1 ? "" : "s"}
          </span>
        }
      />

      {scan.kind === "none" ? null : (
        <div className="mt-4 rounded-md border px-3 py-2.5 text-[13px]">
          {scan.kind === "not-found" ? (
            <p>
              <span className="font-semibold">No job card “{scan.typed}”.</span> It may have been
              withdrawn, or the number may have been read wrongly. Every open item is listed below.
            </p>
          ) : scan.kind === "no-stages" ? (
            <p>
              <span className="font-semibold">{scan.jcNo} is a job-work card.</span> It covers a
              party’s own material, which is tracked on{" "}
              <Link href="/job-work-in" className="underline underline-offset-2">
                Job Work In
              </Link>{" "}
              by what has come back, not by stages. Nothing to update here.
            </p>
          ) : scan.kind === "done" ? (
            <p>
              <span className="font-semibold">Everything on {scan.jcNo} is delivered.</span> Nothing
              is left to move. {showAll}
            </p>
          ) : (
            <p>
              <span className="font-semibold">Showing {scan.jcNo} only.</span> {showAll}
            </p>
          )}
        </div>
      )}

      {showsGrid(scan) ? (
        <div className="mt-6">
          <StageUpdateScreen rows={visible} stages={stages} runCardCounts={cardCounts} />
        </div>
      ) : null}
    </div>
  );
}
