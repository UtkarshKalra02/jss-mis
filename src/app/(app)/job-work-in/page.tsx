import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { PageHeader } from "@/components/shell/page-header";
import { BillingForm } from "@/components/job-work-in/billing-form";
import { ReceiveInForm } from "@/components/job-work-in/receive-in-form";
import {
  AttachToCardForm,
  DetachFromCard,
  RaiseCardForm,
} from "@/components/job-work-in/card-link-form";
import { ProcessList } from "@/components/job-work-in/process-form";
import { RemoveConsignment } from "@/components/job-work-in/receive-in-form";
import { ReturnForm, VoidReturn } from "@/components/job-work-in/return-form";
import { Badge } from "@/components/ui/badge";
import { fabricationVocabulary } from "@/modules/fabrication/queries";
import { machineOptions } from "@/modules/job-cards/queries";
import { getGsmTolerancePct, listPaperOptions } from "@/modules/materials/queries";
import { formatDate } from "@/lib/format";
import {
  cardsFor,
  cardsForPicker,
  jobWorkInRegister,
  partiesForPicker,
  processStages,
  processesFor,
  returnsFor,
  unbilledJobs,
  type JobWorkInRow,
  type returnsFor as ReturnsFor,
} from "@/modules/job-work-in/queries";

export const metadata: Metadata = { title: "Job work in · JSS MIS" };

/**
 * Job work coming IN — section P19.
 *
 * Utkarsh, 22 Dec 2026: "make another full section for job work that comes in,
 * what process, what party, another database for the job work party. The
 * payment follow ups for that and all."
 *
 * THE MIRROR OF SENT OUTSIDE. There, we give material to a vendor and chase
 * them for it. Here, a party gives material to us and chases US — so the screen
 * leads with what is still in the building, oldest first, and flags anything we
 * promised back and have not returned. That column is our failure, not theirs,
 * and is worth seeing before they ring to ask.
 *
 * THE SECOND BLOCK IS THE QUIET LEAK: work that has gone back and was never
 * billed. Nobody notices an unraised bill, because the floor's job is finished
 * and the paperwork has no owner until somebody asks. It sits at the top of this
 * screen rather than only on the accountant's, because the person who sent the
 * material back is the person who knows the job is done.
 *
 * NO MONEY ON THIS SCREEN BEYOND DATES AND REFERENCES, by decision (22 Dec
 * 2026). Brief rule 5 keeps Busy the book of record; the bill number here is a
 * pointer to Busy's document and never a copy of its figures. The due date is
 * computed from the party's own payment terms, which is how "past terms" is
 * answerable without an amount.
 *
 * WHO SEES WHAT. `job_work_in` is the register and mirrors `job_work_out`;
 * `job_work_billing` is narrower and is Pradeep's. The forms are not rendered
 * for people who may not use them — not as the security boundary, which is the
 * action and the audit wrapper, but so the screen does not offer what the server
 * will refuse.
 */
export default async function JobWorkInPage() {
  const user = await requireAccess("job_work_in");
  const mayWrite = can(user, "job_work_in", "write");
  /*
   * Raising or attaching a card touches job_card, and FLOOR may write this
   * register while only READING job cards. Both actions check both resources;
   * this is the screen agreeing with them rather than offering a refusal.
   */
  const mayRaiseCard = mayWrite && can(user, "job_card", "write");
  /*
   * Creating a party is job_work_party, not job_work_in. FLOOR may record a
   * party's material and may not create the party — so the "+ New" button is
   * hidden from them rather than offered and then refused.
   */
  const mayAddParty = can(user, "job_work_party", "write");
  const mayBill = can(user, "job_work_billing", "write");

  /* The card form's own lookups, fetched only for somebody who can raise one —
     a reader has no form to fill and four queries would be four queries wasted
     on every load of this register. */
  const [register, unbilled, parties, stages, openCards, vocabulary, machines, papers, gsmTolerance] =
    await Promise.all([
      jobWorkInRegister(),
      unbilledJobs(),
      mayWrite ? partiesForPicker() : Promise.resolve([]),
      mayWrite ? processStages() : Promise.resolve([]),
      mayRaiseCard ? cardsForPicker() : Promise.resolve([]),
      mayRaiseCard ? fabricationVocabulary() : Promise.resolve([]),
      mayRaiseCard ? machineOptions() : Promise.resolve([]),
      mayRaiseCard ? listPaperOptions() : Promise.resolve([]),
      mayRaiseCard ? getGsmTolerancePct() : Promise.resolve(0),
    ]);

  const here = register.filter((r) => !r.isComplete);
  const gone = register.filter((r) => r.isComplete);

  const histories = new Map(
    await Promise.all(register.map(async (r) => [r.id, await returnsFor(r.id)] as const)),
  );

  /*
   * Only fetched for consignments that actually carry a card, so a register of
   * two hundred rows does not become two hundred extra queries for the usual
   * case of no card at all.
   */
  const cards = new Map(
    await Promise.all(
      register
        .filter((r) => r.jobCards > 0)
        .map(async (r) => [r.id, await cardsFor(r.id)] as const),
    ),
  );

  /*
   * Only for the consignments still in the building. A party's processes can be
   * amended while their material is here; once it has all gone back, the list
   * is a record of what was done and the register's own summary says it.
   */
  const processes = new Map(
    await Promise.all(
      register
        .filter((r) => !r.isComplete)
        .map(async (r) => [r.id, await processesFor(r.id)] as const),
    ),
  );

  return (
    <div className="space-y-8">
      <PageHeader
        title="Job work in"
        description={
          <>
            A party&apos;s own material, here for a process — what arrived, what went back,
            and whether it has been billed.
          </>
        }
      />

      {/* ------------------------------------------------------------------ */}
      {/* Done and not billed — the leak                                      */}
      {/* ------------------------------------------------------------------ */}
      {unbilled.length > 0 && mayBill ? (
        <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/40">
          <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Finished, not billed ({unbilled.length})
          </h2>
          <ul className="space-y-1">
            {unbilled.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 text-[13px]">
                <span className="font-mono font-medium">{r.challanNo}</span>
                <span>{r.partyName}</span>
                <span className="text-muted-foreground">{r.processes ?? "no process recorded"}</span>
                <span className="text-muted-foreground">
                  {r.receivedQty.toLocaleString("en-IN")} {r.unit}
                </span>
                {r.lastReturnedAt ? (
                  <span className="font-medium text-amber-800 dark:text-amber-300">
                    went back {formatDate(r.lastReturnedAt.slice(0, 10))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-amber-900/80 dark:text-amber-200/80">
            Their material has gone back and no bill is recorded against it. Raise it in Busy, then
            put the date and number on the consignment below.
          </p>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Still here                                                          */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          Still here{here.length > 0 ? ` (${here.length})` : ""}
        </h2>

        {here.length === 0 ? (
          <div className="text-muted-foreground space-y-1 text-[13px]">
            <p>No party&apos;s material is with us at the moment.</p>
            {/* SAYS WHERE TO START. An empty screen that only reports emptiness
                leaves somebody guessing which of two screens comes first. */}
            {mayWrite ? (
              <p>
                Record an arrival below — if the party is not on the list yet, use{" "}
                <span className="font-medium">+ New</span> beside the party box, or set them up in
                full under{" "}
                <Link href="/job-work-parties" className="underline">
                  Job work parties
                </Link>
                .
              </p>
            ) : null}
          </div>
        ) : (
          <ul className="space-y-4">
            {here.map((r) => (
              <li key={r.id} className="rounded-lg border p-4">
                <Consignment row={r} />
                {/* Amendable while the material is here (23 Dec 2026): the
                    actions shipped with 0062 and nothing rendered them, so the
                    processes were frozen at the moment of saving. */}
                <ProcessList
                  jobWorkInId={r.id}
                  rows={processes.get(r.id) ?? []}
                  stages={stages}
                  mayWrite={mayWrite}
                />
                <Cards
                  rows={cards.get(r.id) ?? []}
                  challanNo={r.challanNo}
                  mayDetach={mayRaiseCard}
                />
                {mayWrite ? (
                  <div className="mt-4 border-t pt-4">
                    <ReturnForm jobWorkInId={r.id} balanceQty={r.balanceQty} unit={r.unit} />
                  </div>
                ) : null}
                {/*
                  TWO WAYS ONTO A CARD, and raising its own comes first.
                  Utkarsh asked for job work to have a card of its own (24 Dec),
                  which is now the ordinary case; putting the consignment on an
                  existing production card is the exception kept below it.

                  Gated on `mayRaiseCard`, not `mayWrite`: FLOOR may write this
                  register but only read job cards, and the action refuses them.
                  Offering a button that redirects to /forbidden is a worse way
                  to learn a permission than not seeing the button.
                */}
                {mayRaiseCard ? (
                  <div className="mt-4 border-t pt-4">
                    <RaiseCardForm
                      jobWorkInId={r.id}
                      challanNo={r.challanNo}
                      receivedQty={r.receivedQty}
                      machines={machines}
                      fabricationOptions={vocabulary}
                      papers={papers}
                      gsmTolerancePct={gsmTolerance}
                    />
                  </div>
                ) : null}
                {/* The control that was missing when 0062 shipped: the rules and
                    the action existed, but nothing could reach them. */}
                {mayRaiseCard ? (
                  <div className="mt-4 border-t pt-4">
                    <AttachToCardForm jobWorkInId={r.id} cards={openCards} />
                  </div>
                ) : null}
                <Returns rows={histories.get(r.id) ?? []} unit={r.unit} mayWrite={mayWrite} />
                {/*
                  LAST, AND ON ITS OWN. Utkarsh, 1 Jan 2027: "There should be an
                  option to remove job work if added by mistake as well." Until
                  now an arrival could be recorded and never unrecorded.

                  It sits below everything else, separated, because it is the
                  one control on this card that says the material is not here —
                  the opposite of the rest of the card. The action refuses if a
                  return, a job card or a bill exists against it and says which
                  to undo first, so nothing is destroyed by a mis-click.
                */}
                {mayWrite ? (
                  <div className="mt-4 border-t pt-4">
                    <RemoveConsignment
                      id={r.id}
                      challanNo={r.challanNo}
                      partyName={r.partyName}
                      qty={r.receivedQty}
                      unit={r.unit}
                    />
                    <span className="text-muted-foreground ml-3 text-xs">
                      Only if this arrival was recorded by mistake.
                    </span>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Record an arrival                                                   */}
      {/* ------------------------------------------------------------------ */}
      {mayWrite ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Record material arriving</h2>
          <ReceiveInForm parties={parties} stages={stages} mayAddParty={mayAddParty} />
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Gone back — now a billing question                                  */}
      {/* ------------------------------------------------------------------ */}
      {gone.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Gone back ({gone.length})</h2>
          <ul className="space-y-4">
            {gone.map((r) => (
              <li key={r.id} className="rounded-lg border p-4">
                <Consignment row={r} />
                {/* Read-only here: the work is done and the card ran. Showing it
                    is how somebody answers "which card did that go on?" months
                    later. */}
                <Cards rows={cards.get(r.id) ?? []} challanNo={r.challanNo} mayDetach={false} />
                <Returns rows={histories.get(r.id) ?? []} unit={r.unit} mayWrite={mayWrite} />
                {mayBill ? (
                  <div className="mt-4 border-t pt-4">
                    <BillingForm
                      jobWorkInId={r.id}
                      billedOn={r.billedOn}
                      billRef={r.billRef}
                      paidOn={r.paidOn}
                      paymentRef={r.paymentRef}
                      paymentTermsDays={r.paymentTermsDays}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Consignment({ row: r }: { row: JobWorkInRow }) {
  const qty = (n: number) => n.toLocaleString("en-IN");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-[13px] font-medium">{r.challanNo}</span>
        <span className="text-[13px] font-medium">{r.partyName}</span>
        <Badge variant="secondary">{r.processes ?? "no process recorded"}</Badge>
        {/* A card the floor can work from. Stage tracking is deliberately
            absent — Utkarsh chose "card only, no stages" — so this says a card
            exists and nothing about progress through it. */}
        {r.jobCards > 0 ? (
          <Badge variant="outline">
            {r.jobCards === 1 ? "1 job card" : `${r.jobCards} job cards`}
          </Badge>
        ) : null}
        {/* Late back to THEM. Our failure, named as such. */}
        {r.isLateBack ? <Badge variant="destructive">Late back to them</Badge> : null}
        {r.needsBilling ? <Badge variant="outline">Not billed</Badge> : null}
        {r.paymentOverdue ? (
          <Badge variant="destructive">
            Payment {r.daysPastTerms}d past terms
          </Badge>
        ) : null}
        {r.paidOn ? <Badge variant="secondary">Paid</Badge> : null}
      </div>

      <p className="text-[13px]">{r.description}</p>

      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
        <span>
          Arrived {formatDate(r.receivedAt.slice(0, 10))} at{" "}
          {new Date(r.receivedAt).toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
        <span>
          {qty(r.receivedQty)} {r.unit} in
        </span>
        <span>
          {qty(r.returnedQty)} back
          {r.returns > 1 ? ` in ${r.returns} lots` : ""}
        </span>
        {r.balanceQty > 0 ? (
          <span className="font-medium text-amber-700 dark:text-amber-400">
            {qty(r.balanceQty)} still here
          </span>
        ) : r.balanceQty < 0 ? (
          <span className="text-destructive font-medium">
            {qty(Math.abs(r.balanceQty))} MORE went back than arrived — check the figures
          </span>
        ) : (
          <span className="font-medium text-emerald-700 dark:text-emerald-400">All returned</span>
        )}
        {r.daysIn !== null ? <span>{r.daysIn}d here</span> : null}
        {r.promisedBack ? <span>Promised back {formatDate(r.promisedBack.slice(0, 10))}</span> : null}
        {r.theirChallanNo ? <span>Their challan {r.theirChallanNo}</span> : null}
        {r.billedOn ? (
          <span>
            Billed {formatDate(r.billedOn.slice(0, 10))} · {r.billRef}
            {r.paymentDueOn ? ` · due ${formatDate(r.paymentDueOn.slice(0, 10))}` : ""}
          </span>
        ) : null}
        {r.paidOn ? (
          <span className="font-medium text-emerald-700 dark:text-emerald-400">
            Paid {formatDate(r.paidOn.slice(0, 10))} · {r.paymentRef}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** What went back. Voided rows stay, struck through. */
function Returns({
  rows,
  unit,
  mayWrite,
}: {
  rows: Awaited<ReturnType<typeof ReturnsFor>>;
  unit: string;
  mayWrite: boolean;
}) {
  if (rows.length === 0) return null;

  return (
    <ol className="mt-3 space-y-1 border-t pt-3">
      {rows.map((rt) => (
        <li
          key={rt.id}
          className={`flex flex-wrap items-center gap-x-3 text-[13px] ${
            rt.voided ? "text-muted-foreground line-through" : ""
          }`}
        >
          <span>
            {rt.returnedQty.toLocaleString("en-IN")} {unit} back
          </span>
          <span className="text-muted-foreground">
            {formatDate(rt.returnedAt.slice(0, 10))} at{" "}
            {new Date(rt.returnedAt).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {rt.ourChallanNo ? (
            <span className="text-muted-foreground">on {rt.ourChallanNo}</span>
          ) : null}
          {rt.remarks ? <span className="text-muted-foreground">{rt.remarks}</span> : null}
          {rt.voided ? <span className="no-underline">(voided)</span> : null}
          {mayWrite && !rt.voided ? (
            <VoidReturn id={rt.id} qty={rt.returnedQty} unit={unit} />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * The job cards covering a consignment (0062).
 *
 * SAYS WHAT A CARD DOES NOT DO, once, where somebody will read it: a job-work
 * card prints and is worked from, but never reaches Stage Update or the
 * planning board. Utkarsh chose "card only, no stages", and a limit that is
 * only in the commit message is a limit somebody discovers at the press.
 */
function Cards({
  rows,
  challanNo,
  mayDetach,
}: {
  rows: Awaited<ReturnType<typeof cardsFor>>;
  challanNo: string;
  /**
   * job_card write, not job_work_in write. Taking a consignment off a card
   * changes what that card prints, so it is a card write — and FLOOR only reads
   * cards. The action checks the same two resources.
   */
  mayDetach: boolean;
}) {
  if (rows.length === 0) return null;

  return (
    <ul className="mt-3 space-y-1 border-t pt-3">
      {rows.map((c) => (
        <li key={c.lineId} className="flex flex-wrap items-center gap-x-3 text-[13px]">
          <Link href={`/job-cards/${c.id}`} className="font-mono font-medium hover:underline">
            {c.jcNo}
          </Link>
          <Badge variant="secondary">{c.status}</Badge>
          {c.plannedDate ? (
            <span className="text-muted-foreground">
              planned {formatDate(c.plannedDate.slice(0, 10))}
            </span>
          ) : null}
          {c.machineName ? <span className="text-muted-foreground">{c.machineName}</span> : null}
          {c.plannedQty !== null ? (
            <span className="text-muted-foreground">
              {c.plannedQty.toLocaleString("en-IN")} to run
            </span>
          ) : null}
          {mayDetach ? (
            <DetachFromCard lineId={c.lineId} jcNo={c.jcNo} challanNo={challanNo} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
