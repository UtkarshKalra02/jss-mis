import type { Metadata } from "next";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { BillingForm } from "@/components/job-work-in/billing-form";
import { ReceiveInForm } from "@/components/job-work-in/receive-in-form";
import { ReturnForm, VoidReturn } from "@/components/job-work-in/return-form";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import {
  jobWorkInRegister,
  partiesForPicker,
  processStages,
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
  const mayWrite = can(user.role, "job_work_in", "write");
  const mayBill = can(user.role, "job_work_billing", "write");

  const [register, unbilled, parties, stages] = await Promise.all([
    jobWorkInRegister(),
    unbilledJobs(),
    mayWrite ? partiesForPicker() : Promise.resolve([]),
    mayWrite ? processStages() : Promise.resolve([]),
  ]);

  const here = register.filter((r) => !r.isComplete);
  const gone = register.filter((r) => r.isComplete);

  const histories = new Map(
    await Promise.all(register.map(async (r) => [r.id, await returnsFor(r.id)] as const)),
  );

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Job work in</h1>
        <p className="text-muted-foreground text-[13px]">
          A party&apos;s own material, here for a process — what arrived, what went back, and
          whether it has been billed.
        </p>
      </header>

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
          <p className="text-muted-foreground text-[13px]">
            No party&apos;s material is with us at the moment.
          </p>
        ) : (
          <ul className="space-y-4">
            {here.map((r) => (
              <li key={r.id} className="rounded-lg border p-4">
                <Consignment row={r} />
                {mayWrite ? (
                  <div className="mt-4 border-t pt-4">
                    <ReturnForm jobWorkInId={r.id} balanceQty={r.balanceQty} unit={r.unit} />
                  </div>
                ) : null}
                <Returns rows={histories.get(r.id) ?? []} unit={r.unit} mayWrite={mayWrite} />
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
          <ReceiveInForm parties={parties} stages={stages} />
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
