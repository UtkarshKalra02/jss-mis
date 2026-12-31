import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { PageHeader } from "@/components/shell/page-header";
import { StageUpdateScreen } from "@/components/stage-update/stage-update-screen";
import { listAllStages, listItemsToUpdate, runCardCounts } from "@/modules/stage-update/queries";

export const metadata: Metadata = { title: "Stage update · JSS MIS" };

/**
 * Spec 6.7. PLANNER on a laptop, FLOOR on a phone.
 *
 * This is Ajay's landing route — FLOOR has no dashboard, and this is the better
 * phone experience than one he could not act on anyway.
 *
 * ?card=JC-2026-0042 WAS what the QR carried (CC16), and it narrowed this grid
 * to that card's lines. CC18 moved the scan target to the card's own page, so
 * the parameter now REDIRECTS there: every sheet printed between 30 and 31
 * December carries the old URL in ink and cannot be reissued.
 *
 * The redirect is unconditional, a number matching nothing included. The card
 * page says "no job card JC-…" better than this screen did, and sorting it out
 * in two places is how they come to disagree.
 *
 * SO THE SCAN HANDLING IS GONE FROM HERE, not left behind a parameter that no
 * longer arrives. classifyScan and showsGrid went with it, and cardByNumber
 * with them — dead code that still compiles is the thing that gets copied.
 */
export default async function StageUpdatePage({
  searchParams,
}: {
  searchParams: Promise<{ card?: string }>;
}) {
  await requireAccess("stage_update", "write");

  const { card: typed } = await searchParams;
  if (typed?.trim()) {
    redirect(`/job-cards/scan/${encodeURIComponent(typed.trim())}`);
  }

  const [rows, stages] = await Promise.all([listItemsToUpdate(), listAllStages()]);

  /*
   * Gang counts come from what is ON SCREEN. Counting a plate's members across
   * the whole order book would print "3 jobs on this plate" beside a row that
   * is the only one the operator can see.
   */
  const runIds = [...new Set(rows.map((r) => r.pressRunId).filter((id): id is string => !!id))];
  const cardCounts = Object.fromEntries(await runCardCounts(runIds));

  return (
    <div>
      <PageHeader
        title="Stage update"
        description="Overdue first, then whatever is due soonest. Moving a job backwards is allowed — it is recorded as a new event, never by undoing the old one. Jobs printed together on one plate are grouped; open the run to move any of them."
        actions={
          <span className="text-muted-foreground text-[13px] tabular-nums">
            {rows.length} open item{rows.length === 1 ? "" : "s"}
          </span>
        }
      />

      <div className="mt-6">
        <StageUpdateScreen rows={rows} stages={stages} runCardCounts={cardCounts} />
      </div>
    </div>
  );
}
