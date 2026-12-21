import type { Metadata } from "next";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { AddVendorForm } from "@/components/job-work-out/add-vendor-form";
import { ReceiveForm, VoidReceipt } from "@/components/job-work-out/receive-form";
import { SendOutForm } from "@/components/job-work-out/send-out-form";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import {
  activeVendors,
  jobWorkRegister,
  openItemsForSending,
  processStages,
  receiptsFor,
  vendorLoad,
} from "@/modules/job-work-out/queries";

export const metadata: Metadata = { title: "Sent outside · JSS MIS" };

/**
 * Work sent outside — section P17.
 *
 * Utkarsh, 21 Dec 2026: "Please add sent outside for work time/date/qty/where,
 * and received when, that too."
 *
 * WHAT THIS SCREEN IS FOR. One question: what is still out, and with whom. The
 * register leads with consignments that have not come back, oldest at the top,
 * so the first thing on screen is the thing worth a phone call. Everything
 * already settled sits below it.
 *
 * THE SHORTFALL IS THE FIGURE THAT MATTERS and it is computed, never typed.
 * Ten thousand sheets go for lamination and nine thousand nine hundred come
 * back; the hundred that did not are what this register exists to make visible.
 * On paper challans nobody totals that, so it is a cost the factory pays and
 * never sees.
 *
 * THERE IS NO MONEY ON THIS SCREEN, by decision (21 Dec 2026). Rule 5 makes
 * Busy the book of record for accounts, and asked whether a rate or the
 * vendor's bill belonged here, Utkarsh chose neither. The vendor's challan
 * number is here so a clerk can find the paperwork; what the work cost is
 * Busy's answer alone.
 *
 * WHO SEES WHAT. `job_work` mirrors `stage_update` in the role matrix, because
 * a consignment sent out is a stage happening somewhere else. OWNER and
 * ORDER_DESK read: the forms are not rendered for them at all, which is not the
 * security boundary — the action re-checks and the audit wrapper re-checks
 * again — but so the screen does not offer what the server will refuse.
 */
export default async function JobWorkPage() {
  const user = await requireAccess("job_work_out");
  const mayWrite = can(user.role, "job_work_out", "write");

  const [register, vendors, items, stages, load] = await Promise.all([
    jobWorkRegister(),
    activeVendors(),
    mayWrite ? openItemsForSending() : Promise.resolve([]),
    mayWrite ? processStages() : Promise.resolve([]),
    vendorLoad(),
  ]);

  const open = register.filter((r) => !r.isClosed);
  const closed = register.filter((r) => r.isClosed);

  // Every receipt history in one pass, so the table below does not fire a query
  // per row.
  const histories = new Map(
    await Promise.all(
      register.map(async (r) => [r.id, await receiptsFor(r.id)] as const),
    ),
  );

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Sent outside</h1>
        <p className="text-muted-foreground text-[13px]">
          Material that has left the building for a process, and whether the same quantity came
          back.
        </p>
      </header>

      {/* ------------------------------------------------------------------ */}
      {/* What is out, by vendor                                              */}
      {/* ------------------------------------------------------------------ */}
      {load.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Out with</h2>
          <div className="flex flex-wrap gap-2">
            {load.map((v) => (
              <div
                key={v.vendorId}
                className="rounded-md border px-3 py-2 text-[13px] leading-tight"
              >
                <div className="font-medium">{v.vendorName}</div>
                <div className="text-muted-foreground">
                  {v.openConsignments} open
                  {v.oldestDaysOut !== null ? ` · oldest ${v.oldestDaysOut}d` : ""}
                  {v.overdue > 0 ? ` · ${v.overdue} overdue` : ""}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Still out                                                           */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          Still out{open.length > 0 ? ` (${open.length})` : ""}
        </h2>

        {open.length === 0 ? (
          <p className="text-muted-foreground text-[13px]">
            Nothing is out at the moment.
          </p>
        ) : (
          <ul className="space-y-4">
            {open.map((r) => (
              <li key={r.id} className="rounded-lg border p-4">
                <Consignment row={r} />
                {mayWrite ? (
                  <div className="mt-4 border-t pt-4">
                    <ReceiveForm jobWorkOutId={r.id} balanceQty={r.balanceQty} unit={r.unit} />
                  </div>
                ) : null}
                <History rows={histories.get(r.id) ?? []} unit={r.unit} mayWrite={mayWrite} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Send something out                                                  */}
      {/* ------------------------------------------------------------------ */}
      {mayWrite ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Send material out</h2>
          <SendOutForm items={items} stages={stages} vendors={vendors} />
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Back already                                                        */}
      {/* ------------------------------------------------------------------ */}
      {closed.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Back already ({closed.length})</h2>
          <ul className="space-y-4">
            {closed.map((r) => (
              <li key={r.id} className="rounded-lg border p-4 opacity-80">
                <Consignment row={r} />
                <History rows={histories.get(r.id) ?? []} unit={r.unit} mayWrite={mayWrite} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Vendors                                                             */}
      {/* ------------------------------------------------------------------ */}
      {mayWrite ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Vendors</h2>
          <p className="text-muted-foreground text-[13px]">
            {vendors.length === 0
              ? "No vendors yet."
              : `${vendors.length} on the list: ${vendors.map((v) => v.name).join(", ")}.`}
          </p>
          <AddVendorForm />
        </section>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

type Row = Awaited<ReturnType<typeof jobWorkRegister>>[number];

/**
 * One consignment's headline.
 *
 * A NEGATIVE BALANCE IS SHOWN IN RED AND SAID OUT LOUD, rather than clamped to
 * zero. It means more came back than went out — two consignments returned on
 * one challan, or a quantity mistyped — and that is precisely the mistake worth
 * finding.
 */
function Consignment({ row: r }: { row: Row }) {
  const qty = (n: number) => n.toLocaleString("en-IN");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-[13px] font-medium">{r.challanNo}</span>
        <span className="text-[13px]">
          {r.itemCode} — {r.itemName}
        </span>
        <Badge variant="secondary">{r.stageName}</Badge>
        <span className="text-muted-foreground text-[13px]">
          → {r.vendorName}
          {r.vendorPhone ? ` · ${r.vendorPhone}` : ""}
        </span>
        {r.isOverdue ? <Badge variant="destructive">Overdue</Badge> : null}
      </div>

      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
        <span>
          Sent {formatDate(r.sentAt.slice(0, 10))} at{" "}
          {new Date(r.sentAt).toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
        <span>
          {qty(r.sentQty)} {r.unit} out
        </span>
        <span>
          {qty(r.receivedQty)} back
          {r.receipts > 1 ? ` in ${r.receipts} lots` : ""}
        </span>
        {r.balanceQty > 0 ? (
          <span className="font-medium text-amber-700 dark:text-amber-400">
            {qty(r.balanceQty)} still out
          </span>
        ) : r.balanceQty < 0 ? (
          <span className="text-destructive font-medium">
            {qty(Math.abs(r.balanceQty))} MORE back than went out — check the figures
          </span>
        ) : (
          <span className="font-medium text-emerald-700 dark:text-emerald-400">
            All back
          </span>
        )}
        {r.daysOut !== null ? <span>{r.daysOut}d out</span> : null}
        {r.expectedBack ? <span>Promised {formatDate(r.expectedBack)}</span> : null}
        {r.vendorChallanNo ? <span>Their challan {r.vendorChallanNo}</span> : null}
      </div>
    </div>
  );
}

/**
 * The return history.
 *
 * VOIDED RETURNS STAY, struck through. A receipt is voided because somebody
 * typed a quantity wrong, and the wrong figure is part of the record of how the
 * right one came to be there — the same reasoning the petty cash sheet uses.
 */
function History({
  rows,
  unit,
  mayWrite,
}: {
  rows: Awaited<ReturnType<typeof receiptsFor>>;
  unit: string;
  mayWrite: boolean;
}) {
  if (rows.length === 0) return null;

  return (
    <ol className="mt-3 space-y-1 border-t pt-3">
      {rows.map((rc) => (
        <li
          key={rc.id}
          className={`flex flex-wrap items-center gap-x-3 text-[13px] ${
            rc.voided ? "text-muted-foreground line-through" : ""
          }`}
        >
          <span>
            {rc.receivedQty.toLocaleString("en-IN")} {unit} back
          </span>
          <span className="text-muted-foreground">
            {formatDate(rc.receivedAt.slice(0, 10))} at{" "}
            {new Date(rc.receivedAt).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {rc.remarks ? <span className="text-muted-foreground">{rc.remarks}</span> : null}
          {rc.voided ? <span className="no-underline">(voided)</span> : null}
          {mayWrite && !rc.voided ? (
            <VoidReceipt id={rc.id} qty={rc.receivedQty} unit={unit} />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
