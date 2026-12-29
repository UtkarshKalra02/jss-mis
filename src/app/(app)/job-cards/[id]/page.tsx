import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { CardItems } from "@/components/job-cards/card-items";
import { DetachFromCard } from "@/components/job-work-in/card-link-form";
import { ExecutionForm } from "@/components/job-cards/execution-form";
import { JobCardForm } from "@/components/job-cards/job-card-form";
import {
  JobCardStatusPanel,
  RemoveJobCardCard,
} from "@/components/job-cards/job-card-status";
import { Button } from "@/components/ui/button";
import { formatCommittedDate, formatDate, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  designSelections,
  fabricationVocabulary,
  jobCardSelections,
  printedChecklist,
} from "@/modules/fabrication/queries";
import {
  getJobCard,
  jobCardItems,
  machineOptions,
  releasableItems,
} from "@/modules/job-cards/queries";
import { consignmentsOnCard } from "@/modules/job-work-in/queries";
import { getGsmTolerancePct, issuesForJobCard, listPaperOptions } from "@/modules/materials/queries";
import { getPressRun } from "@/modules/press-runs/queries";
import { PaperSheetFigures } from "@/components/job-cards/paper-sheet-figures";
import { resolvedSheet } from "@/modules/press-runs/sheet";
import { toolingForDesign } from "@/modules/tooling/queries";
import { arrivalLabel } from "@/modules/tooling/arrival";

export const metadata: Metadata = { title: "Job card · JSS MIS" };

/**
 * One job card.
 *
 * Everything on this screen except the run figures belongs to something else —
 * the item, its order, its client, its design, and the tooling that design
 * needs. That is the point: a job card is the one place those five things are
 * assembled into a single sheet somebody can work from, and this screen is
 * that assembly on a monitor while `/job-cards/[id]/print` is the same
 * assembly on A4.
 *
 * Reached from the Job Cards list, from the item it belongs to, or from a
 * press run. It briefly had no list screen at all, on the press run's
 * reasoning (H5) — that was wrong for a document the floor works from daily,
 * and the list now exists.
 */
export default async function JobCardPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAccess("job_card");
  const canWrite = can(user.role, "job_card", "write");

  const { id } = await params;
  const card = await getJobCard(id);
  if (!card) notFound();

  const [items, addable, consignments] = await Promise.all([
    jobCardItems(id),
    releasableItems(""),
    // A card may cover a party's consignment instead of, or as well as, PO
    // items (0062). jobCardItems() returns PO-item lines only, so without this
    // a job-work card renders with nothing on it.
    consignmentsOnCard(id),
  ]);

  const [vocabulary, cardFab, tooling, machines, papers, gsmTolerance, paperIssues] =
    await Promise.all([
      fabricationVocabulary(),
      jobCardSelections(id),
      card.designId ? toolingForDesign(card.designId) : Promise.resolve([]),
      machineOptions(),
      listPaperOptions(),
      getGsmTolerancePct(),
      issuesForJobCard(id),
    ]);
  const canIssue = can(user.role, "material", "write");

  const designFab = card.designId ? await designSelections(card.designId) : new Map();
  const checklist = printedChecklist(vocabulary, designFab, cardFab, {
    hasDesign: Boolean(card.designId),
  });

  // The run wins while a card is ganged (J15), so the screen reads what will
  // actually print rather than the card's own dormant columns.
  const run = card.pressRunId ? await getPressRun(card.pressRunId) : null;
  const sheet = resolvedSheet(
    card,
    run ? { ...run, machineName: run.machineName ?? run.machine } : null,
  );

  const applying = checklist.filter((l) => l.applies);

  /*
   * Run-scope questions the design has opened and nobody has answered.
   *
   * The printed card no longer carries a blank rule for these (J8) — the only
   * thing left empty on the page is the run figures — so a missing answer is a
   * GAP rather than an invitation. This screen says so before somebody prints
   * a sheet with a hole in it.
   */
  const unanswered = checklist.filter((l) => l.awaitingValue);

  /*
   * Lines where this card contradicts its design (J24). Two places can answer
   * the fabrication question and the card wins — that trade was made
   * deliberately, on the condition that the screen never lets it happen
   * silently. This is that condition.
   */
  const overridden = checklist.filter((l) => l.overridesDesign);


  return (
    <div className="max-w-4xl">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="page-title tabular-nums">{card.jcNo}</h1>
          <span className="text-[15px]">
            {card.itemName ?? consignments[0]?.description ?? "Job work"}
          </span>
          {/*
            WHAT THIS CARD IS FOR, as a link — not a back arrow. The breadcrumb
            above goes back to Job cards; this goes to the particular item or
            register the card was raised against, which is a different question
            and the one somebody reading a card actually asks.

            A card covering only a party's consignment has no PO item (0062),
            so it points at the register instead. It said "← undefined" and
            404'd before the type was made honest.
          */}
          {card.poItemId ? (
            <Link
              href={`/items/${card.poItemId}`}
              className="text-muted-foreground text-[13px] hover:underline"
            >
              {card.itemCode}
            </Link>
          ) : (
            <Link
              href="/job-work-in"
              className="text-muted-foreground text-[13px] hover:underline"
            >
              Job work in
            </Link>
          )}
          <span
            className={cn(
              "text-[13px]",
              card.status === "On Hold" && "text-at-risk",
              card.status === "Cancelled" && "text-muted-foreground",
              card.status === "Completed" && "text-on-time",
            )}
          >
            {card.status}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* A ganged card's floor document is the RUN sheet — printing both
              is the duplication this feature removes (J15). The card's own
              print stays available and says so on the page. */}
          {card.pressRunId ? (
            <Button asChild size="sm">
              <Link href={`/press-runs/${card.pressRunId}/print`}>Print run sheet</Link>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline">
            <Link href={`/job-cards/${card.id}/print`}>Print job card</Link>
          </Button>
        </div>
      </div>

      <p className="text-muted-foreground mt-1 text-[13px]">
        {card.clientCode} — {card.clientName} ·{" "}
        <Link href={`/purchase-orders/${card.purchaseOrderId}`} className="hover:underline">
          {card.poInternalNo}
        </Link>
        {card.pressRunId ? (
          <>
            {" · "}
            <Link href={`/press-runs/${card.pressRunId}`} className="text-primary hover:underline">
              Ganged on {card.runNo}
            </Link>
          </>
        ) : null}
      </p>

      {card.holdReason ? (
        <p className="bg-at-risk-bg text-at-risk mt-4 rounded-md px-3 py-2 text-[13px]">
          On hold — {card.holdReason}
        </p>
      ) : null}

      {unanswered.length > 0 ? (
        <p className="bg-at-risk-bg text-at-risk mt-4 rounded-md px-3 py-2 text-[13px]">
          {unanswered.length === 1
            ? `${unanswered[0]!.label} has no answer yet, and will print blank.`
            : `${unanswered.length} fabrication answers are missing — ${unanswered
                .map((l) => l.label)
                .join(", ")} — and will print blank.`}
        </p>
      ) : null}

      {overridden.length > 0 ? (
        <p className="text-muted-foreground mt-4 rounded-md border px-3 py-2 text-[13px]">
          This card differs from its design on{" "}
          <span className="font-medium">{overridden.map((l) => l.label).join(", ")}</span>. The
          card wins — it is the document the floor works from — and the design is unchanged.
        </p>
      ) : null}

      {/* Which jobs are printed on this card (J25). */}
      <CardItems
        jobCardId={card.id}
        jcNo={card.jcNo}
        items={items}
        /* Already on the card is not addable — the action refuses it, and
           offering it in the dropdown is an error somebody has to read. */
        addable={addable.filter((a) => !items.some((i) => i.poItemId === a.poItemId))}
        canWrite={canWrite}
      />

      {/* A party's material on this card (0062). */}
      {consignments.length > 0 ? (
        <section className="mt-6 rounded-lg border p-4">
          <h2 className="mb-3 text-sm font-medium">
            Job work on this card ({consignments.length})
          </h2>
          <ul className="space-y-2">
            {consignments.map((c) => (
              <li key={c.lineId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Link
                  href="/job-work-in"
                  className="font-mono text-[13px] font-medium hover:underline"
                >
                  {c.challanNo}
                </Link>
                <span className="text-[13px]">{c.partyName}</span>
                <span className="text-[13px]">{c.description}</span>
                {c.processes ? (
                  <span className="text-muted-foreground text-[13px]">{c.processes}</span>
                ) : null}
                <span className="text-muted-foreground text-[13px]">
                  {c.receivedQty.toLocaleString("en-IN")} {c.unit} in
                </span>
                {c.theirChallanNo ? (
                  <span className="text-muted-foreground text-[13px]">
                    their {c.theirChallanNo}
                  </span>
                ) : null}
                {canWrite ? (
                  <DetachFromCard
                    lineId={c.lineId}
                    jcNo={card.jcNo}
                    challanNo={c.challanNo}
                  />
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-3 text-[13px]">
            Their material, not ours. It does not move through Stage Update — what has come back is
            recorded on the Job Work In register.
          </p>
        </section>
      ) : null}

      {/* The check list from the paper card's top-left corner (J11). */}
      <div className="mt-6 flex flex-wrap items-baseline gap-4 rounded-lg border px-4 py-3 text-[13px]">
        <span className="text-muted-foreground text-xs tracking-wide uppercase">Check list</span>
        {(
          [
            ["Paper", card.checklistPaper],
            ["Plates", card.checklistPlates],
            ["Colour", card.checklistColour],
          ] as const
        ).map(([label, on]) => (
          <span key={label} className={on ? "text-on-time font-medium" : "text-muted-foreground"}>
            {on ? "✓" : "☐"} {label}
          </span>
        ))}
      </div>

      <dl className="mt-3 grid gap-x-8 gap-y-3 rounded-lg border p-4 text-[13px] sm:grid-cols-3">
        <Fact label="Quantity to run" value={formatQty(card.plannedQty)} />
        <Fact label="Ordered" value={formatQty(card.orderedQty)} />
        <Fact label="Committed" value={formatCommittedDate(card.committedDate)} />

        <Fact label="Planned date" value={formatDate(card.plannedDate)} />
        <Fact
          label="Machine"
          value={
            sheet.machineName
              ? `${sheet.machineName}${sheet.machineSheetSize ? ` · ${sheet.machineSheetSize}` : ""}`
              : null
          }
        />
        <Fact label="Plate / Job ID" value={sheet.plateJobId} />

        <Fact label="Paper supplied by" value={sheet.paperSupplyBy} />
        <Fact label="Plate supplied by" value={sheet.plateSupplyBy} />
        <Fact label="Card raised" value={formatDate(card.createdAt)} />
      </dl>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border p-4">
          <h2 className="text-sm font-medium">Paper</h2>
          <p className="text-muted-foreground mt-1 text-[12px]">
            {sheet.fromRun ? (
              <>
                Shared with every job on run{" "}
                <Link href={`/press-runs/${card.pressRunId}`} className="hover:underline">
                  {sheet.runNo}
                </Link>
                , and edited there. This card&rsquo;s own paper fields are ignored while it
                is ganged.
              </>
            ) : (
              <>
                The parent sheet this run prints on, typed on the card — not the design&rsquo;s
                finished size.
              </>
            )}
          </p>
          <dl className="mt-3 grid gap-x-8 gap-y-3 text-[13px] sm:grid-cols-2">
            <Fact label="Size" value={sheet.paperSize} />
            <Fact label="GSM" value={sheet.paperGsm} />
            <Fact label="Matt / gloss" value={sheet.paperFinish} />
            {/* Which paper in the store, when the picker chose one (O2). */}
            <div>
              <dt className="text-muted-foreground text-xs">Stock item</dt>
              <dd className="mt-0.5">
                {card.materialSku && !sheet.fromRun ? (
                  <Link
                    href={`/materials/${card.materialId}`}
                    className="text-primary tabular-nums hover:underline"
                  >
                    {card.materialSku}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <Fact
              label="Quantity"
              value={
                sheet.paperQty !== null && sheet.paperBundle
                  ? `${formatQty(sheet.paperQty)} ${sheet.paperBundle.toLowerCase()}${sheet.paperQty === 1 ? "" : "s"}`
                  : null
              }
            />
            <Fact label="No. of colours" value={card.execNoOfColours} />
            <Fact label="Pantone" value={card.execPantone} />
          </dl>

          {/*
            All three figures, derived here rather than stored (J18, section Y).

            `ups` comes from the CARD and not from `sheet`, even on a ganged
            card. resolvedSheet() answers "what is this printing on", and ups is
            not a property of the sheet — four cartons on one plate have four
            different ups. Reading it off the run would show every ganged card
            the same piece count, and the wrong one.
          */}
          <PaperSheetFigures
            qty={sheet.paperQty}
            bundle={sheet.paperBundle}
            sheetsPerBundle={sheet.paperSheetsPerBundle}
            parts={sheet.paperParts}
            ups={card.ups}
            className="mt-3"
            emptyText="Paper quantity not recorded."
          />
          {card.designId ? (
            <p className="text-muted-foreground mt-3 text-[12px]">
              Design {card.designCode} — {card.designJobName}
              {card.designJobSize ? ` · finished ${card.designJobSize}` : ""}
            </p>
          ) : null}

          {/* Paper issued against this card (O3). Entered by a person, offered
              pre-filled from here; never written by releasing the card. */}
          <div className="mt-4 border-t pt-3">
            <h3 className="text-[12px] font-medium">Issued from the store</h3>
            {paperIssues.length === 0 ? (
              <p className="text-muted-foreground mt-1 text-[12px]">
                Nothing issued against this card yet.
              </p>
            ) : (
              <ul className="mt-1 space-y-0.5 text-[12px]">
                {paperIssues.map((i) => (
                  <li key={i.id} className="tabular-nums">
                    {formatDate(i.issuedOn)} · {i.issueNo} · {formatQty(i.qty)} {i.unit} of{" "}
                    {i.sku} from {i.batchNo}
                  </li>
                ))}
              </ul>
            )}
            {canIssue && !sheet.fromRun ? (
              <Button asChild size="sm" variant="outline" className="mt-2">
                <Link href={`/materials/issue?jobCard=${card.id}`}>
                  {paperIssues.length === 0 ? "Issue paper for this card" : "Issue more"}
                </Link>
              </Button>
            ) : null}
          </div>
        </section>

        <section className="rounded-lg border p-4">
          <h2 className="text-sm font-medium">Fabrication</h2>
          {applying.length === 0 ? (
            <p className="text-muted-foreground mt-3 text-[13px]">
              Nothing recorded on this design. The printed card still lists every process, so
              the shape of the form stays the one the floor knows.
            </p>
          ) : (
            <ul className="mt-3 space-y-1 text-[13px]">
              {applying.map((line) => (
                <li key={line.optionId} className="flex flex-wrap items-baseline gap-x-2">
                  <span>{line.label}</span>
                  <span
                    className={cn(
                      "font-medium",
                      line.awaitingValue && "text-at-risk font-normal italic",
                    )}
                  >
                    {line.detail ?? (line.awaitingValue ? "not answered" : "")}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <h2 className="mt-5 text-sm font-medium">Job kitting</h2>
          {tooling.length === 0 ? (
            <p className="text-muted-foreground mt-2 text-[13px]">
              Nothing in the register against this design.
            </p>
          ) : (
            <ul className="mt-2 space-y-1 text-[13px]">
              {tooling.map((t) => (
                <li key={t.id} className="flex flex-wrap items-baseline gap-x-2">
                  <Link
                    href={`/tooling/${t.id}`}
                    className="text-primary tabular-nums hover:underline"
                  >
                    {t.toolNo}
                  </Link>
                  <span>{t.name}</span>
                  {/* Whether it is here yet. Location went with 0058 (P15); what
                      this line answers now is "can the job run", not "which rack". */}
                  <span className="font-medium">{arrivalLabel(t)}</span>
                  <span
                    className={cn(
                      "text-muted-foreground",
                      t.condition === "Damaged" && "text-overdue",
                      t.condition === "Worn" && "text-at-risk",
                    )}
                  >
                    {t.condition}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {card.fabricationRemarks || card.paperRemarks || card.notes ? (
        <div className="bg-neutral-status-bg text-muted-foreground mt-6 space-y-1 rounded-md px-3 py-2 text-[13px]">
          {card.paperRemarks ? <p>Paper — {card.paperRemarks}</p> : null}
          {card.fabricationRemarks ? <p>Fabrication — {card.fabricationRemarks}</p> : null}
          {card.notes ? <p>{card.notes}</p> : null}
        </div>
      ) : null}

      <div className="mt-6">
        {canWrite ? (
          <ExecutionForm
            id={card.id}
            finalQty={card.finalQty}
            wastageQty={card.wastageQty}
            executionRemarks={card.executionRemarks}
            plannedQty={card.plannedQty}
          />
        ) : (
          <section className="rounded-lg border p-4">
            <h2 className="text-sm font-medium">After the run</h2>
            <dl className="mt-3 grid gap-x-8 gap-y-3 text-[13px] sm:grid-cols-3">
              <Fact label="Final quantity" value={formatQty(card.finalQty)} />
              <Fact label="Wastage" value={formatQty(card.wastageQty)} />
              <Fact label="Remarks" value={card.executionRemarks} />
            </dl>
          </section>
        )}
      </div>

      {/* Where the card is, and the way back out of one raised by mistake
          (J12). Above the edit form, because "cancel this" is a far more
          common thing to want than "correct the sheet size". */}
      {canWrite ? (
        <div className="mt-6">
          <JobCardStatusPanel
            id={card.id}
            status={card.status}
            holdReason={card.holdReason}
          />
        </div>
      ) : null}

      {/* Correcting the card BEFORE it goes to the floor. Deliberately separate
          from the transcription above, so a wastage figure typed a week later
          cannot post a stale copy of the plan over a correction (J6). */}
      {canWrite ? (
        <section className="mt-6 rounded-lg border p-4">
          <h2 className="mb-4 text-sm font-medium">Edit the card</h2>
          <JobCardForm
            mode="edit"
            itemCode={card.itemCode}
            card={card}
            machines={machines}
            fabricationOptions={vocabulary}
            designSelected={designFab}
            cardSelected={cardFab}
            gangedOn={run ? { id: run.id, runNo: run.runNo } : null}
            papers={papers}
            gsmTolerancePct={gsmTolerance}
            preferredMaterialId={card.designMaterialId}
          />
        </section>
      ) : null}

      {canWrite ? (
        <div className="mt-6">
          <RemoveJobCardCard id={card.id} jcNo={card.jcNo} />
        </div>
      ) : null}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5">{value && value.trim() !== "" ? value : "—"}</dd>
    </div>
  );
}
