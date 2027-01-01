import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { PrintLetterhead } from "@/components/brand/print-letterhead";
import { PrintBar } from "@/components/job-cards/print-button";
import { formatDate, formatINRPrecise, formatQty } from "@/lib/format";
import { getQuotation, toItemLines } from "@/modules/quotations/queries";
import { lineAmount, quotationTotal, toleranceRange } from "@/modules/quotations/totals";

export const metadata: Metadata = { title: "Quotation · print" };

/**
 * THE PRINTED QUOTATION — section EE.
 *
 * Utkarsh, 31 Dec 2026: *"There should be an option to print a PI or Quotation
 * PDF which has: The Client, Date, Ref No, Item Name (Could be multiple as
 * well), along with items there should be specifications (all types manually),
 * Qty (Can quote on multiple qties of the same item), +-10%, Total Cost, and
 * add anything which should be there... All on JSS Letterhead."*
 *
 * NO PROFORMA INVOICE, asked and answered the same evening: Busy issues it, and
 * 0066 deleted the dispatch challan hours earlier for exactly that reason. This
 * is one document, headed Quotation, and there is no tax figure anywhere on it.
 *
 * WHAT IS DELIBERATELY ABSENT, each for its own reason:
 *
 *   - GST, AS A FIGURE. Rule 5: the tax goes on the bill, which Busy raises.
 *     The sheet STATES that prices exclude GST; it never computes any.
 *   - A GSTIN, PHONE OR EMAIL. The system holds no GSTIN, and the contact
 *     details on the reference stationery belong to a different company.
 *     A ruled line for somebody to fill in, never an invented number.
 *   - VALIDITY, PAYMENT, DELIVERY AND FREIGHT as stated facts. Nobody has told
 *     me what JSS's are. They are fields, and where one is blank it prints a
 *     ruled line rather than a term the factory never agreed to.
 *   - A GRAND TOTAL, when any item is quoted at more than one quantity. See
 *     below — this is the one that matters most.
 *
 * AN UNISSUED QUOTATION PRINTS AS "NOT A QUOTATION", loudly, and carries no
 * number. Paper outlives the screen it came from, so the sheet has to say which
 * kind it is. The same reasoning as the costing sheet's band.
 */

function Line({ label, value }: { label: string; value: string | null }) {
  return (
    <p className="text-[9.5pt] leading-relaxed">
      <span className="print-label">{label}</span>{" "}
      {value ? (
        <span className="font-medium">{value}</span>
      ) : (
        /* A ruled line, so the sheet is usable as a form. Never a guess. */
        <span className="print-rule" style={{ minWidth: "11rem" }} />
      )}
    </p>
  );
}

export default async function QuotationPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* The same resource the actions check. ACCOUNTS, Amit and ADMIN, nobody else. */
  await requireAccess("quotation");

  const { id } = await params;
  const quote = await getQuotation(id);
  if (!quote) notFound();

  const issued = quote.issuedAt !== null && quote.quoteNo !== null;
  const total = quotationTotal(toItemLines(quote));

  return (
    <>
      <PrintBar backHref={`/quotations/${id}`} backLabel="Back to the quotation" />

      <article className="print-sheet">
        {!issued ? (
          <div className="print-box mb-3 border-2 px-3 py-2 text-center">
            <p className="text-[11pt] font-bold tracking-wide uppercase">Not a quotation</p>
            <p className="print-hint mt-0.5">
              This is a draft. It carries no quotation number and its figures can still change.
            </p>
          </div>
        ) : null}

        {/* ---------------------------------------------------------------- */}
        {/* Letterhead. withGstin, because a quotation is read by somebody who  */}
        {/* may need ours — and a ruled line is the honest version of a number  */}
        {/* this system does not hold.                                         */}
        {/* ---------------------------------------------------------------- */}
        <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
          <PrintLetterhead withGstin />

          <div className="text-right">
            <p className="text-[13pt] font-bold tracking-[0.06em] uppercase">Quotation</p>
            <p className="text-[13pt] font-bold tabular-nums">{quote.quoteNo ?? "—"}</p>
            <p className="text-[9pt]">Date: {formatDate(quote.quoteDate)}</p>
            {quote.validityDays !== null ? (
              <p className="text-[9pt]">Valid for {quote.validityDays} days</p>
            ) : null}
          </div>
        </header>

        {/* ---------------------------------------------------------------- */}
        {/* Who it is for                                                      */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-3 flex items-start justify-between gap-6">
          <div className="min-w-0">
            <p className="print-label">To</p>
            <p className="text-[12pt] font-bold">{quote.clientLabel ?? ""}</p>
            {quote.clientLabel ? null : (
              <span className="print-rule" style={{ minWidth: "18rem" }} />
            )}
          </div>
          <div className="shrink-0 text-right">
            <Line label="Your ref" value={quote.clientRef} />
          </div>
        </section>

        {quote.subject ? (
          <p className="mt-2 text-[10.5pt] font-medium">
            <span className="print-label">Subject</span> {quote.subject}
          </p>
        ) : null}

        {/* ---------------------------------------------------------------- */}
        {/* The items. Specification typed, several quantities allowed.        */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-4">
          <p className="print-section-title">Items and prices</p>

          <table className="mt-1 w-full border-collapse text-[9.5pt]">
            <thead>
              <tr>
                <th className="w-8 border border-black px-1 py-1 text-left">#</th>
                <th className="border border-black px-2 py-1 text-left">Item and specification</th>
                <th className="w-32 border border-black px-2 py-1 text-right">Quantity</th>
                <th className="w-24 border border-black px-2 py-1 text-right">Rate ₹</th>
                <th className="w-28 border border-black px-2 py-1 text-right">Amount ₹</th>
              </tr>
            </thead>
            <tbody>
              {quote.items.map((item) =>
                /*
                 * One row per QUANTITY, with the item cell spanning them. An
                 * item quoted at three quantities is one item offered three
                 * ways, not three items — and repeating the name and the whole
                 * specification three times is how a reader comes to believe
                 * they are being quoted for three separate jobs.
                 */
                (item.quantities.length > 0
                  ? item.quantities
                  : [{ id: `${item.id}-none`, qty: 0, ratePerUnit: null }]
                ).map((q, qi) => {
                  const amount = q.qty > 0 ? lineAmount(q) : null;
                  const band = q.qty > 0 ? toleranceRange(q.qty) : null;
                  return (
                    <tr key={q.id} className="print-avoid-break align-top">
                      {qi === 0 ? (
                        <>
                          <td
                            className="border border-black px-1 py-1 text-left tabular-nums"
                            rowSpan={Math.max(item.quantities.length, 1)}
                          >
                            {item.lineNo}
                          </td>
                          <td
                            className="border border-black px-2 py-1"
                            rowSpan={Math.max(item.quantities.length, 1)}
                          >
                            <p className="text-[10.5pt] font-bold">{item.itemName}</p>
                            {item.specifications ? (
                              /* whitespace-pre-line: typed as lines, printed as lines. */
                              <p className="mt-0.5 whitespace-pre-line text-[9pt] leading-snug">
                                {item.specifications}
                              </p>
                            ) : null}
                            {item.remarks ? (
                              <p className="print-hint mt-0.5 whitespace-pre-line">
                                {item.remarks}
                              </p>
                            ) : null}
                          </td>
                        </>
                      ) : null}

                      <td className="border border-black px-2 py-1 text-right tabular-nums">
                        {q.qty > 0 ? (
                          <>
                            {formatQty(q.qty)}
                            {band ? (
                              /* The ±10% against the number it applies to, not
                                 only in the small print below. */
                              <span className="print-hint block">
                                ±10% → {formatQty(band.min)}–{formatQty(band.max)}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="print-rule" style={{ minWidth: "4rem" }} />
                        )}
                      </td>

                      <td className="border border-black px-2 py-1 text-right tabular-nums">
                        {q.ratePerUnit !== null ? (
                          /* Four decimals — a carton rate is ₹2.5673 and the
                             paisa matters over fifteen thousand pieces. */
                          q.ratePerUnit.toFixed(4)
                        ) : (
                          <span className="print-rule" style={{ minWidth: "3rem" }} />
                        )}
                      </td>

                      <td className="border border-black px-2 py-1 text-right tabular-nums">
                        {amount !== null ? (
                          formatINRPrecise(amount)
                        ) : (
                          <span className="print-rule" style={{ minWidth: "4rem" }} />
                        )}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>

          {/* -------------------------------------------------------------- */}
          {/* The total, or the reason there isn't one.                       */}
          {/* -------------------------------------------------------------- */}
          <div className="mt-2 flex justify-end">
            {total.kind === "total" ? (
              <table className="border-collapse text-[11pt]">
                <tbody>
                  <tr>
                    <td className="border-2 border-black px-3 py-2 text-[12pt] font-bold">
                      Total
                    </td>
                    <td className="w-40 border-2 border-black px-3 py-2 text-right text-[13pt] font-bold tabular-nums">
                      {formatINRPrecise(total.amount)}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : (
              /*
               * NO TOTAL, AND IT SAYS WHY.
               *
               * Several quantities of one item are ALTERNATIVES the customer
               * chooses between. Adding them quotes for buying every option at
               * once, which nobody is being offered — and on a document a
               * customer may sign, that is a figure the factory can be held to.
               */
              <p className="print-box max-w-[26rem] px-3 py-2 text-[9.5pt]">
                {total.kind === "alternatives"
                  ? total.reason
                  : total.kind === "incomplete"
                    ? `${total.reason} The rate against each quantity above is the offer.`
                    : "Nothing has been priced on this quotation yet."}
              </p>
            )}
          </div>

          <p className="mt-1.5 text-[9.5pt] font-medium">
            Prices are exclusive of GST. GST will be charged as applicable on the invoice.
          </p>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Terms. Utkarsh: "add terms and conditions which should be there in  */}
        {/* official quotation."                                               */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-5 print-avoid-break">
          <p className="print-section-title">Terms and conditions</p>

          {/*
            THE FOUR ONLY JSS KNOWS, printed as typed. A blank gets a ruled
            line, because a quotation that commits the factory to terms nobody
            agreed is worse than one with a space to write them in.
          */}
          <div className="mt-1 grid grid-cols-2 gap-x-6 gap-y-0.5">
            <Line
              label="Validity"
              value={quote.validityDays !== null ? `${quote.validityDays} days from the date above` : null}
            />
            <Line label="Payment" value={quote.paymentTerms} />
            <Line label="Delivery" value={quote.deliveryTerms} />
            <Line label="Freight" value={quote.freightTerms} />
          </div>

          {/*
            THE STANDING CLAUSES, identical on every quotation and held here so
            they cannot drift document to document. Each one is either already
            true of this factory or protects it; none of them invents a
            commitment.
          */}
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-[8.5pt] leading-snug">
            <li>Prices are exclusive of GST. GST will be charged as applicable on the invoice.</li>
            <li>
              Quantity delivered may vary by <strong>±10%</strong> of the quantity ordered.
              Billing is on the actual quantity delivered.
            </li>
            <li>
              Printing is carried out against artwork and a proof approved in writing. Changes
              after approval are chargeable and may affect the delivery date.
            </li>
            <li>
              Shade variation within commercial limits is not a ground for rejection.
            </li>
            <li>
              Dies, plates, cylinders and other tooling are charged separately unless stated
              above.
            </li>
            <li>
              Prices are based on paper and material rates current at the date of this
              quotation and are subject to revision if those rates change before the order is
              confirmed.
            </li>
            <li>Subject to Delhi jurisdiction.</li>
          </ol>

          {quote.extraTerms ? (
            <p className="mt-2 whitespace-pre-line text-[9pt] leading-snug">
              {quote.extraTerms}
            </p>
          ) : null}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Signature                                                          */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-8 flex items-end justify-between print-avoid-break">
          <div className="text-[9pt]">
            <p className="print-label">Accepted for and on behalf of the customer</p>
            <span className="print-rule mt-6 block" style={{ minWidth: "14rem" }} />
            <p className="print-hint mt-0.5">Signature, name and date</p>
          </div>

          <div className="text-right text-[9pt]">
            <p className="font-bold">For JSS THE PRINT ZONE</p>
            <span className="print-rule mt-6 block" style={{ minWidth: "14rem" }} />
            <p className="print-hint mt-0.5">Authorised signatory</p>
          </div>
        </section>
      </article>
    </>
  );
}
