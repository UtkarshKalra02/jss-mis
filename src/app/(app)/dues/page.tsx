import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { PaymentFollowUpForm } from "@/components/job-work-in/payment-follow-up-form";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import {
  getPaymentChaseAfterDays,
  partyDues,
  paymentFollowUpsFor,
} from "@/modules/job-work-in/queries";

export const metadata: Metadata = { title: "Payment follow-ups · JSS MIS" };

/**
 * Which party to chase for money — section P19, and Pradeep's screen.
 *
 * Utkarsh, 22 Dec 2026: "it should show on accountant screen which party to
 * follow up for payments."
 *
 * ONE ROW PER PARTY, NOT PER BILL, and that is the whole shape of it. One phone
 * call settles everything a party owes, so a list of bills would make somebody
 * ring the same accounts department three times or — far likelier — log one call
 * against one bill and leave the other two looking unchased. The follow-up is
 * recorded against the party for the same reason.
 *
 * THERE IS NO AMOUNT ON THIS SCREEN AND NONE IN THE DATABASE BEHIND IT. Asked
 * whether payment tracking should carry figures, Utkarsh chose dates and
 * references only, so rule 5 holds and Busy stays the book of record. What this
 * screen knows is: a bill exists, it was raised on a date, the party's terms are
 * N days, and nothing has been recorded as paid. From that it can say "24 days
 * past terms" — which is the sentence that gets somebody to pick up the phone —
 * and it can never say what the bill is worth. Open Busy for the figure.
 *
 * WHY A PARTY APPEARS: it is overdue, or it has a bill not yet paid, or it has
 * work finished and unbilled, or its material is still here. The last two are
 * not debts — nothing is owed until a bill exists — but "finished and nobody
 * raised the invoice" is the state most likely to be forgotten, so it is counted
 * rather than hidden.
 */
export default async function DuesPage() {
  const user = await requireAccess("job_work_billing");
  const mayChase = can(user.role, "job_work_billing", "write");

  const [parties, chaseAfter] = await Promise.all([partyDues(), getPaymentChaseAfterDays()]);

  const chaseNow = parties.filter((p) => p.needsPaymentChase);
  const rest = parties.filter((p) => !p.needsPaymentChase);

  const histories = new Map(
    await Promise.all(
      parties.map(async (p) => [p.partyId, await paymentFollowUpsFor(p.partyId)] as const),
    ),
  );

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Payment follow-ups</h1>
        <p className="text-muted-foreground text-[13px]">
          Job-work parties with something outstanding. Dates and bill numbers only — the amounts are
          in Busy.
        </p>
      </header>

      {parties.length === 0 ? (
        <p className="text-muted-foreground text-[13px]">
          Nothing outstanding. No party has material here, unbilled work, or an unpaid bill.
        </p>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Ring these today                                                    */}
      {/* ------------------------------------------------------------------ */}
      {chaseNow.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Waiting on a call ({chaseNow.length})
          </h2>
          <ul className="space-y-4">
            {chaseNow.map((p) => (
              <li
                key={p.partyId}
                className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/40"
              >
                <Party row={p} />
                <Chases rows={histories.get(p.partyId) ?? []} />
                {mayChase ? (
                  <div className="mt-4 border-t border-amber-300 pt-4 dark:border-amber-900">
                    <PaymentFollowUpForm
                      partyId={p.partyId}
                      partyName={p.partyName}
                      chases={p.chases}
                      lastChasedAt={p.lastChasedAt}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-[13px]">
            A party reappears here {chaseAfter} days after a call that produced no date, or the
            moment a promised payment date passes. ADMIN can change that interval in Admin →
            Settings — it is an estimate, not a measurement.
          </p>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Everything else outstanding                                         */}
      {/* ------------------------------------------------------------------ */}
      {rest.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Outstanding, no call due ({rest.length})</h2>
          <ul className="space-y-4">
            {rest.map((p) => (
              <li key={p.partyId} className="rounded-lg border p-4">
                <Party row={p} />
                <Chases rows={histories.get(p.partyId) ?? []} />
                {mayChase ? (
                  <div className="mt-4 border-t pt-4">
                    <PaymentFollowUpForm
                      partyId={p.partyId}
                      partyName={p.partyName}
                      chases={p.chases}
                      lastChasedAt={p.lastChasedAt}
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

function Party({ row: p }: { row: Awaited<ReturnType<typeof partyDues>>[number] }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link href={`/job-work-parties/${p.partyId}`} className="text-[13px] font-medium hover:underline">
          {p.partyName}
        </Link>
        <span className="text-muted-foreground font-mono text-[13px]">{p.partyCode}</span>
        {p.contactPhone ? (
          <span className="text-muted-foreground text-[13px]">
            {p.contactName ? `${p.contactName} · ` : ""}
            {p.contactPhone}
          </span>
        ) : null}
        {/* The "not flagged as job-work" badge used to live here, back when a
            party was a client with a tick. With a party master every row on
            this screen is a party by definition, so there is nothing to flag
            and nothing to warn about. */}
        {p.isActive ? null : <Badge variant="outline">inactive</Badge>}
      </div>

      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
        {p.overdueBills > 0 ? (
          <span className="text-destructive font-medium">
            {p.overdueBills} bill{p.overdueBills === 1 ? "" : "s"} past terms
            {p.worstDaysPastTerms !== null ? `, worst by ${p.worstDaysPastTerms}d` : ""}
          </span>
        ) : null}
        {p.unpaidBills > 0 ? (
          <span>
            {p.unpaidBills} unpaid bill{p.unpaidBills === 1 ? "" : "s"}
          </span>
        ) : null}
        {p.unbilledJobs > 0 ? (
          <span className="font-medium text-amber-700 dark:text-amber-400">
            {p.unbilledJobs} finished, not billed
          </span>
        ) : null}
        {p.jobsInHand > 0 ? (
          <span>
            {p.jobsInHand} still here
          </span>
        ) : null}
        <span>{p.paymentTermsDays}-day terms</span>
        {p.earliestDueOn ? (
          <span>earliest due {formatDate(p.earliestDueOn.slice(0, 10))}</span>
        ) : null}
        {p.lastPromisedPayBy ? (
          <span className="font-medium">
            says will pay by {formatDate(p.lastPromisedPayBy.slice(0, 10))}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The payment chase history. Append-only, so nothing here is struck through —
 * the correction for a wrong note is the next note.
 */
function Chases({ rows }: { rows: Awaited<ReturnType<typeof paymentFollowUpsFor>> }) {
  if (rows.length === 0) return null;

  return (
    <ol className="mt-3 space-y-1 border-t pt-3">
      {rows.map((f) => (
        <li key={f.id} className="flex flex-wrap items-baseline gap-x-3 text-[13px]">
          <span className="text-muted-foreground">
            {formatDate(f.chasedAt.slice(0, 10))} at{" "}
            {new Date(f.chasedAt).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          <span>{f.note}</span>
          {f.promisedPayBy ? (
            <span className="font-medium">said {formatDate(f.promisedPayBy)}</span>
          ) : (
            <span className="text-muted-foreground">no date given</span>
          )}
        </li>
      ))}
    </ol>
  );
}
