import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { PrintLetterhead } from "@/components/brand/print-letterhead";
import { PrintBar } from "@/components/job-cards/print-button";
import { formatDate, formatINRPrecise, formatQty } from "@/lib/format";
import { derive, getCosting } from "@/modules/costing/queries";

export const metadata: Metadata = { title: "Quotation · print" };

/**
 * THE PRINTED QUOTATION — section DD, and the only costing surface a customer
 * ever sees.
 *
 * WHAT IS ON IT, in Utkarsh's words on 5 Dec 2026: *"that doc shouldn't have
 * everything, just final cost after margin (no GST right now it willl go in the
 * bill) and the specifications of that job and should have JSS letterhead"*. So
 * the sheet carries the letterhead, who it is for, what the job is, what it
 * costs them, and nothing else.
 *
 * WHAT IS DELIBERATELY ABSENT, each for its own reason:
 *
 *   - THE COMPONENT BREAKDOWN. Not "left off for tidiness": the breakdown is
 *     the factory's cost structure. Paper, plates, lamination and labour line
 *     by line tells a customer what the margin is and what to argue about. The
 *     breakdown is the internal sheet; this is the price.
 *   - THE COST, THE MARGIN AND THE PROFIT. Same reason, more so.
 *   - GST. R1 and Utkarsh both: the tax goes on the bill, which Busy raises.
 *     A quotation that showed a tax figure would be a document this system is
 *     not allowed to produce.
 *   - A GSTIN, A PHONE NUMBER AND AN EMAIL. The system holds no GSTIN and the
 *     contact details on the reference stationery belong to another company.
 *     Both are ruled lines or absent rather than invented — see the letterhead
 *     component.
 *   - VALIDITY AND PAYMENT TERMS as stated facts. Nobody has told me what
 *     JSS's are, and a quotation that commits the factory to terms it never
 *     agreed is worse than one with a line to write them on.
 *
 * AN UNAPPROVED COSTING PRINTS AS "NOT A QUOTATION", loudly. A draft has no
 * quotation number and its figures can still change; paper outlives the screen
 * it came from, so the sheet has to say which kind it is. Same reasoning as the
 * challan's draft band.
 */
export default async function QuotationPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAccess("costing");

  const { id } = await params;
  const found = await getCosting(id, { includeVoided: true });
  if (!found) notFound();

  const { sheet, clientLabel } = found;
  const { result, price } = derive(sheet);

  const issued = sheet.status === "Approved" && sheet.quotationNo !== null;
  const voided = sheet.deletedAt !== null;

  /*
   * The rate per piece, when a quantity has been quoted.
   *
   * Derived from the PRICE, not from the cost — it is the same figure the
   * customer would get dividing the total themselves, and a quotation for
   * 15,200 cartons as a single lump sum is not a quotation anybody can
   * compare. Divided by THE QUANTITY BEING QUOTED, which is what the customer
   * is buying (DD16); dividing by sheets × ups would quote a rate against the
   * 16,000 that run rather than the 15,200 being sold.
   */
  const ratePerPiece =
    price !== null && sheet.quotedQty
      ? price.sellingPrice / sheet.quotedQty
      : null;

  const specs: { label: string; value: string }[] = [
    {
      label: "Paper",
      value: [
        sheet.paperType,
        `${trim(sheet.sheetLengthIn)}" × ${trim(sheet.sheetWidthIn)}"`,
        `${sheet.gsm} gsm`,
      ]
        .filter(Boolean)
        .join(", "),
    },
    /*
     * The CARTON, which is the one size the customer recognises — they ordered
     * a 10" x 8" box, not a part off a 25" x 36" sheet. The sheet and the part
     * are how the factory makes it; printing them here would invite questions
     * about the make-ready rather than about the box (DD7, DD14).
     */
    ...(sheet.jobLengthIn && sheet.jobWidthIn
      ? [
          {
            label: "Size",
            value: `${trim(sheet.jobLengthIn)}" × ${trim(sheet.jobWidthIn)}"`,
          },
        ]
      : []),
    {
      label: "Printing",
      value:
        [
          sheet.printingType,
          plural(sheet.coloursNormal, "colour"),
          sheet.coloursMetallicUv > 0 ? `${sheet.coloursMetallicUv} metallic/UV` : null,
        ]
          .filter(Boolean)
          .join(", ") || "—",
    },
    {
      label: "Lamination / coating",
      value:
        [
          sheet.lamination === "None" ? null : sheet.lamination,
          sheet.varnish ? "Varnish" : null,
          sheet.hybridUv ? "Hybrid UV" : null,
          sheet.fullUv ? "Full UV" : null,
          sheet.spotUv ? "Spot UV" : null,
        ]
          .filter(Boolean)
          .join(", ") || "None",
    },
    {
      label: "Finishing",
      value:
        [
          sheet.dieCutting ? "Die cutting" : null,
          sheet.embossing ? "Embossing" : null,
          sheet.foiling ? "Foiling" : null,
          sheet.pasting === "None" ? null : `${sheet.pasting} pasting`,
        ]
          .filter(Boolean)
          .join(", ") || "None",
    },
  ];

  const quantityLabel = sheet.quotedQty
    ? `${formatQty(sheet.quotedQty)} pieces`
    : `${formatQty(result.costingSheets)} sheets`;

  return (
    <>
      <PrintBar backHref={`/costing/${id}`} backLabel={sheet.costingNo} />

      <article className="print-sheet">
        {/* A draft is not a quotation, and a voided one was withdrawn. Either
            printing as an ordinary quotation is a piece of paper that offers a
            price the factory has not agreed. */}
        {!issued || voided ? (
          <div className="print-box mb-3 border-2 px-3 py-2 text-center">
            <p className="text-[13pt] font-bold tracking-[0.08em] uppercase">
              {voided ? "Withdrawn — not a quotation" : "Draft — not a quotation"}
            </p>
            <p className="print-hint mt-0.5">
              {voided
                ? "This costing was voided. The price below is not offered."
                : "This costing has not been approved. It carries no quotation number and the figures can still change."}
            </p>
          </div>
        ) : null}

        {/* ---------------------------------------------------------------- */}
        {/* Letterhead                                                        */}
        {/* ---------------------------------------------------------------- */}
        <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
          <PrintLetterhead />

          <div className="text-right">
            <p className="text-[13pt] font-bold tracking-[0.06em] uppercase">Quotation</p>
            <p className="text-[13pt] font-bold tabular-nums">
              {sheet.quotationNo ?? sheet.costingNo}
            </p>
            <p className="text-[9pt]">
              Date: {formatDate(sheet.quotedAt ?? sheet.createdAt)}
            </p>
          </div>
        </header>

        {/* ---------------------------------------------------------------- */}
        {/* Who it is for                                                     */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-3">
          <p className="print-label">To</p>
          <p className="text-[12pt] font-bold">{clientLabel ?? ""}</p>
          {clientLabel ? null : (
            /* No client on the costing. A ruled line rather than a blank
               space, so the sheet is usable as a form. */
            <span className="print-rule" style={{ minWidth: "60%" }} />
          )}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* The job and its specification                                     */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-4">
          <p className="print-section-title">Specification</p>

          <table className="mt-1 w-full border-collapse text-[10pt]">
            <tbody>
              <SpecRow label="Job" value={sheet.jobName} bold />
              {sheet.product ? <SpecRow label="Product" value={sheet.product} /> : null}
              <SpecRow label="Quantity" value={quantityLabel} bold />
              {specs.map((s) => (
                <SpecRow key={s.label} label={s.label} value={s.value} />
              ))}
            </tbody>
          </table>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* The price. One figure, and the rate it works out at.              */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-5">
          <p className="print-section-title">Price</p>

          {price === null ? (
            <p className="print-box mt-1 px-3 py-2 text-[11pt]">
              No price has been set on this costing.
            </p>
          ) : (
            <table className="mt-1 w-full border-collapse text-[11pt]">
              <tbody>
                {ratePerPiece !== null ? (
                  <tr>
                    <td className="border border-black px-2 py-1.5">
                      Rate per piece
                      <span className="print-hint block">
                        for {formatQty(sheet.quotedQty)} pieces
                      </span>
                    </td>
                    <td className="w-40 border border-black px-2 py-1.5 text-right tabular-nums">
                      {/* Four decimals, because a carton rate is ₹2.5673 and
                          rounding it to the paisa moves the total by rupees
                          over fifteen thousand pieces. */}
                      ₹{ratePerPiece.toFixed(4)}
                    </td>
                  </tr>
                ) : null}
                <tr>
                  <td className="border-2 border-black px-2 py-2 text-[12pt] font-bold">
                    Total
                  </td>
                  <td className="w-40 border-2 border-black px-2 py-2 text-right text-[13pt] font-bold tabular-nums">
                    {formatINRPrecise(price.sellingPrice)}
                  </td>
                </tr>
              </tbody>
            </table>
          )}

          {/* The one tax statement on the document, and it is a statement that
              there is no tax figure here — not a calculation of one. */}
          <p className="mt-1.5 text-[9.5pt] font-medium">
            Prices are exclusive of GST. GST will be charged as applicable on the invoice.
          </p>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Terms — ruled, not invented                                       */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-5">
          <p className="print-section-title">Terms</p>
          <div className="mt-1 space-y-1.5 text-[9.5pt]">
            <p>
              Validity <span className="print-rule" style={{ minWidth: "12rem" }} />
            </p>
            <p>
              Payment <span className="print-rule" style={{ minWidth: "12rem" }} />
            </p>
            <p>
              Delivery <span className="print-rule" style={{ minWidth: "12rem" }} />
            </p>
            <p className="print-hint">
              Quoted against the specification above. A change to the paper, the quantity or the
              finishing changes the price.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Signatures                                                        */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-10 flex items-end justify-between gap-8 text-[9.5pt]">
          <div className="w-1/2">
            <span className="print-rule block" style={{ minWidth: "100%" }} />
            <p className="mt-1">For JSS The Print Zone</p>
          </div>
          <div className="w-1/2 text-right">
            <span className="print-rule block" style={{ minWidth: "100%" }} />
            <p className="mt-1">Accepted by {clientLabel ?? "the customer"}</p>
          </div>
        </section>
      </article>
    </>
  );
}

function SpecRow({
  label,
  value,
  bold = false,
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <tr>
      <th className="w-44 border border-black px-2 py-1 text-left align-top font-medium">
        {label}
      </th>
      <td className={`border border-black px-2 py-1 align-top ${bold ? "font-bold" : ""}`}>
        {value}
      </td>
    </tr>
  );
}

function trim(value: string): string {
  return value.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
}

function plural(n: number, word: string): string | null {
  return n > 0 ? `${n} ${word}${n === 1 ? "" : "s"}` : null;
}
