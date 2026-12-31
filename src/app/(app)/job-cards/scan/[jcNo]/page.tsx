import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { PageHeader } from "@/components/shell/page-header";
import { ScannedCardUpdate } from "@/components/stage-update/scanned-card-update";
import { formatCommittedDate, formatDate, formatDateTime, formatQty } from "@/lib/format";
import { getItemTimeline } from "@/modules/items/queries";
import { listAllStages, scannedCardDetail } from "@/modules/stage-update/queries";
import { classifyScan, offersUpdate } from "@/modules/stage-update/scan";

export const metadata: Metadata = { title: "Job card · JSS MIS" };

/**
 * The page a scanned job card lands on — CC18.
 *
 * Utkarsh, 31 Dec 2026: "the QR in job card when scanned should redirect to a
 * page where it shows exactly the job card and an option to update the stage."
 *
 * WHAT WAS WRONG WITH WHERE IT LANDED. CC16's QR pointed at
 * /stage-update?card=JC-…, which narrowed the open-items grid to that card's
 * lines. Correct, and the wrong thing: an operator holding the sheet already
 * knows which job it is. He got a filtered table and had to satisfy himself
 * that the row in front of him was the sheet in his hand. This page IS the
 * card — it says so at the top, in the number printed on the paper.
 *
 * WHAT IT SHOWS, which is what Utkarsh chose over the fuller alternative: who
 * it is for, what it is, how much, where it is now, and every stage event so
 * far with the date and who recorded it. Not the paper size, the plate ID or
 * the Pantone — those are printed on the sheet in his hand, and repeating them
 * on a phone is a long scroll for nothing. The history earns its place because
 * it is the one thing the paper cannot tell him: whether somebody already
 * recorded this stage an hour ago.
 *
 * THE GUARD IS TWO RESOURCES, and that is deliberate. Reading the card needs
 * `job_card`; the picker writes a stage event, so it is shown only with
 * `stage_update` write — the same resource updateStageAction checks. CC14 and
 * CC15 both shipped a control gated on one resource whose action checked
 * another, twice in a week, which is why this is spelled out rather than
 * assumed.
 */
export default async function ScannedCardPage({
  params,
}: {
  params: Promise<{ jcNo: string }>;
}) {
  const user = await requireAccess("job_card");
  const mayUpdate = can(user.role, "stage_update", "write");

  const { jcNo } = await params;
  const wanted = decodeURIComponent(jcNo);

  const [card, stages] = await Promise.all([
    scannedCardDetail(wanted),
    mayUpdate ? listAllStages() : Promise.resolve([]),
  ]);

  const backToGrid = mayUpdate ? (
    <Link href="/stage-update" className="underline underline-offset-2">
      all open items
    </Link>
  ) : (
    <Link href="/job-cards" className="underline underline-offset-2">
      all job cards
    </Link>
  );

  const scan = classifyScan(wanted, card);

  if (scan.kind === "not-found") {
    return (
      <div>
        <PageHeader title="Job card" description="Scanned from a printed job card." />
        <div className="mt-4 rounded-md border px-3 py-2.5 text-[13px]">
          <p>
            <span className="font-semibold">No job card “{scan.typed}”.</span> It may have been
            withdrawn, or the number may have been read wrongly. Try {backToGrid}.
          </p>
        </div>
      </div>
    );
  }

  if (!card) return null; // unreachable: classifyScan returns not-found for null.

  // Newest first, every line's events merged — they are one job to the floor.
  const timelines = await Promise.all(card.lines.map((l) => getItemTimeline(l.poItemId)));
  const history = timelines
    .flat()
    .sort((a, b) => new Date(b.eventAt).getTime() - new Date(a.eventAt).getTime());

  const first = card.lines[0];

  return (
    <div className="max-w-2xl">
      <PageHeader
        title={card.jcNo}
        description={
          first
            ? `${first.clientName} · ${card.lines.length === 1 ? first.itemName : `${card.lines.length} items`}`
            : "Scanned from a printed job card."
        }
        actions={
          <span className="text-muted-foreground text-[13px]">
            {card.status}
            {card.holdReason ? ` — ${card.holdReason}` : ""}
          </span>
        }
      />

      {scan.kind === "no-stages" ? (
        <div className="mt-4 rounded-md border px-3 py-2.5 text-[13px]">
          <p>
            <span className="font-semibold">This is a job-work card.</span> It covers a party&rsquo;s
            own material, which is tracked on{" "}
            <Link href="/job-work-in" className="underline underline-offset-2">
              Job Work In
            </Link>{" "}
            by what has come back, not by stages. There is nothing to update here.
          </p>
        </div>
      ) : null}

      {/* What the job is. One block per line; almost always exactly one. */}
      <div className="mt-6 space-y-3">
        {card.lines.map((l) => (
          <section key={l.poItemId} className="rounded-lg border p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">{l.itemName}</p>
                <p className="text-muted-foreground text-[13px]">
                  {l.itemCode} · {l.clientCode} {l.clientName} · PO {l.poInternalNo}
                </p>
              </div>
              {l.currentStageName ? (
                <span
                  className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium"
                  style={{ backgroundColor: `${l.currentStageColour ?? "#999"}22` }}
                >
                  {l.currentStageName}
                </span>
              ) : (
                <span className="text-muted-foreground shrink-0 text-xs">No stage yet</span>
              )}
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">To run</dt>
                <dd className="tabular-nums">{formatQty(l.plannedQty ?? l.orderedQty)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Delivered</dt>
                <dd className="tabular-nums">{formatQty(l.dispatchedQty)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Still owed</dt>
                <dd className="tabular-nums">{formatQty(l.pendingQty)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Committed</dt>
                <dd className={l.isOverdue ? "text-at-risk font-medium" : ""}>
                  {formatCommittedDate(l.committedDate)}
                  {l.isOverdue ? " · overdue" : ""}
                </dd>
              </div>
            </dl>

            {l.itemStatus !== "Open" ? (
              <p className="text-muted-foreground mt-3 text-[13px]">
                This job is {l.itemStatus.toLowerCase()} — nothing left to record against it.
              </p>
            ) : null}
          </section>
        ))}
      </div>

      {/* The update, which is why somebody scanned. */}
      {mayUpdate && offersUpdate(scan) ? (
        <section className="mt-6 rounded-lg border p-4">
          <h2 className="mb-3 font-medium">Update the stage</h2>
          <ScannedCardUpdate lines={card.lines} stages={stages} />
        </section>
      ) : null}

      {mayUpdate && scan.kind === "done" ? (
        <div className="mt-6 rounded-md border px-3 py-2.5 text-[13px]">
          <p>
            <span className="font-semibold">Everything on this card is finished.</span> Nothing is
            left to move — see {backToGrid}.
          </p>
        </div>
      ) : null}

      {/* The one thing the printed sheet cannot tell him. */}
      <section className="mt-6">
        <h2 className="mb-2 font-medium">What has been recorded</h2>
        {history.length === 0 ? (
          <p className="text-muted-foreground text-[13px]">
            Nothing yet. This would be the first entry for this job.
          </p>
        ) : (
          <ol className="divide-y rounded-lg border">
            {history.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                <div>
                  <p className="text-[14px] font-medium">{e.stageName ?? e.stageCode}</p>
                  {e.remarks ? (
                    <p className="text-muted-foreground text-[13px]">{e.remarks}</p>
                  ) : null}
                </div>
                <div className="text-muted-foreground shrink-0 text-right text-[13px]">
                  <p>{formatDateTime(e.eventAt)}</p>
                  {e.enteredByName ? <p className="text-xs">{e.enteredByName}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <p className="text-muted-foreground mt-6 text-[13px]">
        Card raised {formatDate(card.createdAt)}
        {card.plannedDate ? ` · planned for ${formatDate(card.plannedDate)}` : ""}
        {card.machineName ? ` · ${card.machineName}` : ""}.{" "}
        <Link href={`/job-cards/${card.id}`} className="underline underline-offset-2">
          Full card
        </Link>
      </p>
    </div>
  );
}
