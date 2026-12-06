import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import {
  ApproveCosting,
  RestoreCosting,
  VoidCosting,
} from "@/components/costing/costing-actions";
import { Button } from "@/components/ui/button";
import { formatDate, formatDateTime, formatINRPrecise, formatQty } from "@/lib/format";
import { derive, getCosting, ratesOf } from "@/modules/costing/queries";
import { loadSuggestedRates } from "@/modules/costing/rate-settings";
import { rateDeviations } from "@/modules/costing/rates";

export const metadata: Metadata = { title: "Costing sheet · JSS MIS" };

/**
 * THE COSTING SHEET (section DD).
 *
 * WHAT MAKES THIS SCREEN WORTH ANYTHING is the `basis` column. Every line says
 * how it was arrived at — "25 × 36 ÷ 175 × 5,000", "4 plates × ₹350" — because
 * a costing is an argument about money that somebody will dispute six months
 * later with a calculator, and a column of totals cannot be checked. The engine
 * produces the basis string beside each amount; this page only lays it out.
 *
 * NOTHING HERE IS READ FROM A STORED TOTAL. There are none. The lines, the
 * total, the cost per sheet and per piece and the selling price are all
 * computed from the row's inputs and the row's own frozen rates on every
 * render.
 *
 * THE THREE LISTS AT THE TOP ARE THE POINT OF THE NOT-FINAL STATUS. `missing`
 * is an input the rulebook says to ask for; `unresolved` is a head that applies
 * but has no confirmed amount; `conflicts` is a pair of mutually exclusive
 * choices, and nothing in conflict is costed at all. A costing with any of the
 * three cannot be approved, and the sheet says which in the words of the thing
 * that is wanted.
 */
export default async function CostingSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const user = await requireAccess("costing");

  const { id } = await params;
  const { saved } = await searchParams;

  // Voided sheets are shown here and nowhere else: this is where the "put it
  // back" button lives, and a voided quotation number is exactly the thing
  // somebody comes looking for.
  const found = await getCosting(id, { includeVoided: true });
  if (!found) notFound();

  /*
   * The master rates AS OF NOW, only to compare against. Nothing on this page
   * is costed with them — the sheet's own frozen snapshot does that, and must,
   * or an old costing would stop re-deriving to the figure that was quoted.
   */
  const master = await loadSuggestedRates();

  const { sheet, clientLabel, raisedBy, approvedByName } = found;
  const { result, price, incomplete } = derive(sheet);

  const mayWrite = can(user.role, "costing", "write");
  const voided = sheet.deletedAt !== null;
  const approved = sheet.status === "Approved";

  const quantityWasRounded = result.costingSheets !== sheet.actualSheets;

  /*
   * Rates typed well away from the standard. A warning and never a bar: the
   * first real costing had printing at double the master figure with nothing
   * on the screen saying so, and ₹3,300 of a ₹30,000 costing turned on it.
   */
  const deviations = rateDeviations(ratesOf(sheet), master.rates);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <Link href="/costing" className="text-muted-foreground text-xs hover:underline">
          ← Costing
        </Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">
              {sheet.costingNo}
              {voided ? (
                <span className="text-muted-foreground ml-2 text-sm font-normal">voided</span>
              ) : null}
            </h1>
            <p className="text-muted-foreground mt-0.5 text-sm">
              {sheet.jobName}
              {clientLabel ? ` · ${clientLabel}` : ""}
              {sheet.product ? ` · ${sheet.product}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mayWrite && !voided && !approved ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/costing/${sheet.id}/edit`}>Edit</Link>
              </Button>
            ) : null}
            {approved && sheet.quotationNo ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/costing/${sheet.id}/quotation`}>Print the quotation</Link>
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {saved ? (
        <p className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {saved}
        </p>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Status band — says which of the rulebook's three states this is     */}
      {/* ------------------------------------------------------------------ */}
      <div
        className={
          voided
            ? "rounded-md border px-3 py-2.5 text-sm"
            : approved
              ? "rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-sm"
              : incomplete
                ? "rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm"
                : "rounded-md border px-3 py-2.5 text-sm"
        }
      >
        {voided ? (
          <p>
            <span className="font-semibold">Voided</span> — it keeps its number and is not a live
            costing.
            {sheet.quotationNo
              ? ` ${sheet.quotationNo} will not be reissued to anything else.`
              : ""}
          </p>
        ) : approved ? (
          <p>
            <span className="font-semibold">Approved</span> as {sheet.quotationNo} on{" "}
            {formatDateTime(sheet.approvedAt)}
            {approvedByName ? ` by ${approvedByName}` : ""}. These figures are fixed — a
            correction is a fresh costing.
          </p>
        ) : incomplete ? (
          <div className="space-y-1.5">
            <p className="font-semibold">Not final — inputs required</p>
            {result.conflicts.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-5">
                {result.conflicts.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : null}
            {result.missing.length + result.unresolved.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-5">
                {[...result.missing, ...result.unresolved].map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
            <p className="text-muted-foreground text-xs">
              Nothing above is costed at zero. The total below is the total of what IS known.
            </p>
          </div>
        ) : (
          <p>
            <span className="font-semibold">Draft</span> — every input the sheet needs is
            answered.
            {sheet.marginPct === null
              ? " Set a margin and it can be approved."
              : " It can be approved."}
          </p>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Rates typed away from the standard — said out loud, never blocking  */}
      {/* ------------------------------------------------------------------ */}
      {deviations.length > 0 ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm">
          <p className="font-semibold">
            {deviations.length === 1
              ? "One rate on this costing is not the standard figure"
              : `${deviations.length} rates on this costing are not the standard figures`}
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {deviations.map((d) => (
              <li key={d.field}>
                {d.label} — typed{" "}
                <span className="font-semibold">{formatINRPrecise(d.typed)}</span>, standard{" "}
                {formatINRPrecise(d.master)} ({d.ratio > 0 ? "+" : ""}
                {Math.round(d.ratio * 100)}%)
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-1.5 text-xs">
            A job can genuinely be priced differently, so this is a note and not a bar — the
            figures above are the ones this costing was taken with. Check them against the bill
            before the quotation goes out.
          </p>
        </div>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* The specification                                                   */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Specification</h2>
        <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
          <Row
            label="Paper sheet"
            value={`${trim(sheet.sheetLengthIn)}" × ${trim(sheet.sheetWidthIn)}" · ${sheet.gsm} gsm${
              sheet.paperType ? ` · ${sheet.paperType}` : ""
            }`}
          />
          <Row
            label="Paper rate"
            value={sheet.paperRate ? `₹${trim(sheet.paperRate)} per kg` : "not confirmed"}
          />
          <Row
            label="Part"
            value={
              sheet.partLengthIn && sheet.partWidthIn
                ? `${trim(sheet.partLengthIn)}" × ${trim(sheet.partWidthIn)}" · ${sheet.partsPerSheet} per sheet`
                : `not given · ${sheet.partsPerSheet} per sheet`
            }
          />
          <Row
            label="Carton"
            value={
              sheet.jobLengthIn && sheet.jobWidthIn
                ? `${trim(sheet.jobLengthIn)}" × ${trim(sheet.jobWidthIn)}"`
                : "not given"
            }
          />
          <Row
            label="Sheets"
            value={
              quantityWasRounded
                ? `${formatQty(sheet.actualSheets)} needed · costed at ${formatQty(result.costingSheets)}`
                : `${formatQty(sheet.actualSheets)}`
            }
          />
          {/*
            * THE WHOLE CHAIN, spelled out. This row used to read "1 up · 2,200
            * from the costing quantity" on a job of 1,100 sheets cut two ways,
            * and 1 × 1,100 is not 2,200: the × 2 parts was left out, so the row
            * looked like the engine contradicting itself. It was not — pieces
            * are parts × ups and always were — but a reader has no way to know
            * that from a figure whose working is missing a term.
            */}
          <Row
            label="Pieces"
            value={
              sheet.ups
                ? result.costingPieces === null
                  ? `${sheet.ups} up per part`
                  : `${formatQty(result.costingSheets)} sheets × ${sheet.partsPerSheet} part${sheet.partsPerSheet === 1 ? "" : "s"} × ${sheet.ups} up = ${formatQty(result.costingPieces)} pieces`
                : "ups not given"
            }
          />
          <Row
            label="Good finished"
            value={sheet.goodFinishedQty ? formatQty(sheet.goodFinishedQty) : "not given"}
          />
          <Row
            label="Printing"
            value={[
              sheet.printingType ?? "type not said",
              colours(sheet.coloursNormal, "normal"),
              colours(sheet.coloursMetallicUv, "metallic/UV"),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <Row
            label="Surface"
            value={
              [
                sheet.lamination === "None" ? null : sheet.lamination,
                sheet.varnish ? "varnish" : null,
                sheet.hybridUv ? "hybrid UV" : null,
                sheet.fullUv ? "full UV" : null,
                sheet.spotUv ? "spot UV" : null,
              ]
                .filter(Boolean)
                .join(" · ") || "none"
            }
          />
          <Row
            label="Finishing"
            value={
              [
                sheet.dieCutting ? "die cutting" : null,
                sheet.embossing ? "embossing" : null,
                sheet.foiling ? "foiling" : null,
                sheet.pasting === "None" ? null : `${sheet.pasting.toLowerCase()} pasting`,
              ]
                .filter(Boolean)
                .join(" · ") || "none"
            }
          />
        </dl>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* The breakdown                                                       */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">What it costs</h2>
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Head</th>
                <th className="px-3 py-2 font-medium">How</th>
                <th className="px-3 py-2 text-right font-medium">₹</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.length === 0 ? (
                <tr>
                  <td colSpan={3} className="text-muted-foreground px-3 py-6 text-center">
                    Nothing is costable yet.
                  </td>
                </tr>
              ) : (
                result.lines.map((line) => (
                  <tr key={line.component} className="border-t">
                    <td className="px-3 py-2 align-top font-medium">{line.component}</td>
                    {/* The basis is the whole reason this table exists rather
                        than a single total. It is what somebody checks. */}
                    <td className="text-muted-foreground px-3 py-2 align-top">{line.basis}</td>
                    <td className="px-3 py-2 text-right align-top tabular-nums">
                      {formatINRPrecise(line.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="bg-muted/30 border-t-2">
                <td className="px-3 py-2 font-semibold" colSpan={2}>
                  Total cost
                </td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">
                  {formatINRPrecise(result.total)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="text-muted-foreground text-xs">
          Each line is rounded to the paisa and the total is the sum of the lines above it, so
          the sheet adds up exactly as printed.
        </p>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Unit costs and the price                                            */}
      {/* ------------------------------------------------------------------ */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 rounded-md border p-3">
          <h2 className="text-sm font-semibold">Per unit</h2>
          <dl className="space-y-1.5 text-[13px]">
            <Row
              label="Per sheet"
              value={
                result.costPerSheet === null
                  ? "—"
                  : `${formatINRPrecise(result.costPerSheet)} · over ${formatQty(result.costingSheets)} costing sheets`
              }
            />
            <Row
              label="Per piece"
              value={
                result.costPerPiece === null
                  ? "needs the good finished quantity"
                  : `${formatINRPrecise(result.costPerPiece)} · over ${formatQty(sheet.goodFinishedQty)} good pieces`
              }
            />
          </dl>
        </div>

        <div className="space-y-2 rounded-md border p-3">
          <h2 className="text-sm font-semibold">Price</h2>
          {price === null ? (
            <p className="text-muted-foreground text-[13px]">
              No margin set. A costing without one is a cost, not a price.
            </p>
          ) : (
            <dl className="space-y-1.5 text-[13px]">
              <Row label="Margin" value={`${trim(sheet.marginPct)}% · ${price.basis}`} />
              <Row label="Profit" value={formatINRPrecise(price.profit)} />
              <Row
                label="Selling price"
                value={<span className="font-semibold">{formatINRPrecise(price.sellingPrice)}</span>}
              />
            </dl>
          )}
          <p className="text-muted-foreground text-xs">No GST. That goes on the bill.</p>
        </div>
      </section>

      {sheet.notes ? (
        <section className="space-y-1.5">
          <h2 className="text-sm font-semibold">Notes</h2>
          <p className="text-[13px] whitespace-pre-wrap">{sheet.notes}</p>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Actions                                                             */}
      {/* ------------------------------------------------------------------ */}
      {mayWrite ? (
        <section className="flex flex-wrap items-start gap-6 border-t pt-4">
          {voided ? (
            <RestoreCosting id={sheet.id} />
          ) : (
            <>
              {approved ? null : <ApproveCosting id={sheet.id} blocked={incomplete} />}
              <VoidCosting id={sheet.id} quotationNo={sheet.quotationNo} />
            </>
          )}
        </section>
      ) : null}

      <p className="text-muted-foreground border-t pt-4 text-xs">
        Taken {formatDate(sheet.createdAt)}
        {raisedBy ? ` by ${raisedBy}` : ""}. The rates it was taken with are stored on the sheet,
        so this costing re-derives to the same figures however the rate master changes.
      </p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted-foreground w-36 shrink-0">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** "25.00" reads as noise; "25" is what somebody typed. */
function trim(value: string | null): string {
  if (value === null) return "";
  return value.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
}

function colours(n: number, kind: string): string | null {
  return n > 0 ? `${n} ${kind}` : null;
}
