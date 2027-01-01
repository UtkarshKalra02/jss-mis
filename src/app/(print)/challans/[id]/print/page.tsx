import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { PrintLetterhead } from "@/components/brand/print-letterhead";
import { PrintBar } from "@/components/job-cards/print-button";
import { formatDate } from "@/lib/format";
import { CHALLAN_COPIES } from "@/modules/challans/constants";
import { getChallan, type ChallanRow } from "@/modules/challans/queries";

export const metadata: Metadata = { title: "Challan · print" };

/**
 * THE PRINTED CHALLAN — 0071, three copies.
 *
 * Utkarsh, 31 Dec 2026: *"I need all challans which are made to be made here as
 * well. Or if made on paper type the details in the system. So no challan is
 * lost. And challan should have 3 copies when printed."*
 *
 * THREE FULL PAGES, not three panels. Each copy is signed for and kept by a
 * different person, so each needs its own signature block — a third of a page
 * gives none of them room, and a challan nobody can sign is not a challan.
 *
 * NO MONEY ANYWHERE ON IT. Rule 5, and it is also what a delivery challan IS:
 * goods moving without a sale. Quantities and descriptions only. The sheet says
 * so on its face, so nobody reads it as a bill.
 */

function Field({
  label,
  value,
  width,
}: {
  label: string;
  value: string | null;
  width?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="print-label">{label}</p>
      {value && value.trim() !== "" ? (
        <p className="print-value whitespace-pre-line">{value}</p>
      ) : (
        /* A line to write on, never an invented value. */
        <span className="print-rule" style={{ minWidth: width ?? "8rem" }} />
      )}
    </div>
  );
}

function Copy({ doc, copyLabel, last }: { doc: ChallanRow; copyLabel: string; last: boolean }) {
  const recorded = doc.origin === "Written on paper";

  return (
    <article className={`print-sheet ${last ? "" : "print-copy-break"}`}>
      {recorded ? (
        /*
         * A CHALLAN THAT ALREADY LEFT ON PAPER.
         *
         * Utkarsh asked for these to be marked: the goods went out with a
         * handwritten challan, and this is the system's record of it. Printing
         * it as though it were the document is how a vendor ends up holding two
         * challans for one consignment and a checkpost sees two numbers.
         */
        <div className="print-box mb-3 border-2 px-3 py-2 text-center">
          <p className="text-[11pt] font-bold tracking-wide uppercase">
            Record of a challan already issued
          </p>
          <p className="print-hint mt-0.5">
            This consignment went out on a challan written by hand. This sheet is the
            record of it — do not hand it over as a second copy.
          </p>
        </div>
      ) : null}

      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
        <PrintLetterhead withGstin />

        <div className="text-right">
          <p className="text-[13pt] font-bold tracking-[0.06em] uppercase">Delivery Challan</p>
          <p className="text-[13pt] font-bold tabular-nums">{doc.challanNo}</p>
          <p className="text-[9pt]">Date: {formatDate(doc.challanDate)}</p>
          {/*
            WHICH COPY THIS IS, in a filled bar so the three are told apart in a
            stack without reading them. print.css sets print-color-adjust:
            exact, so the fill survives the printer.
          */}
          <p className="mt-1 bg-black px-2 py-0.5 text-[9.5pt] font-bold tracking-wide text-white uppercase">
            {copyLabel}
          </p>
        </div>
      </header>

      {/* Why the goods are moving. On a challan this is the legal point of the
          document, not a note — goods move without a sale only for a stated
          reason. */}
      <p className="mt-2 text-[10pt]">
        <span className="print-label">Purpose</span>{" "}
        <span className="font-bold">{doc.kind}</span>
      </p>

      <section className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5">
        <div className="print-box px-2 py-1.5">
          <p className="print-section-title mb-1">Consignee</p>
          <p className="text-[11pt] font-bold">{doc.partyName}</p>
          <div className="mt-1 space-y-1">
            <Field label="Address" value={doc.partyAddress} width="100%" />
            <Field label="GSTIN" value={doc.partyGstin} />
          </div>
        </div>

        <div className="print-box px-2 py-1.5">
          <p className="print-section-title mb-1">Despatch</p>
          <div className="space-y-1">
            <Field label="Ship to" value={doc.shipTo ?? doc.partyAddress} width="100%" />
            <Field label="Vehicle no." value={doc.vehicleNo} />
            <Field label="Transporter" value={doc.transporter} />
            {/* Recorded, never computed — it is raised on the portal, not here. */}
            <Field label="E-way bill no." value={doc.ewayBillNo} />
          </div>
        </div>
      </section>

      <section className="mt-3">
        <table className="w-full border-collapse text-[9.5pt]">
          <thead>
            <tr>
              <th className="w-8 border border-black px-1 py-1 text-left">#</th>
              <th className="border border-black px-2 py-1 text-left">Description of goods</th>
              <th className="w-28 border border-black px-2 py-1 text-right">Quantity</th>
              <th className="w-20 border border-black px-2 py-1 text-left">Unit</th>
            </tr>
          </thead>
          <tbody>
            {doc.items.map((line) => (
              <tr key={line.id} className="print-avoid-break align-top">
                <td className="border border-black px-1 py-1 tabular-nums">{line.lineNo}</td>
                <td className="border border-black px-2 py-1">
                  <p className="whitespace-pre-line">{line.description}</p>
                  {line.remarks ? (
                    <p className="print-hint mt-0.5 whitespace-pre-line">{line.remarks}</p>
                  ) : null}
                </td>
                <td className="border border-black px-2 py-1 text-right font-bold tabular-nums">
                  {/* Quarters print as quarters — half a ream really does go out. */}
                  {line.qty.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                </td>
                <td className="border border-black px-2 py-1">{line.unit}</td>
              </tr>
            ))}
            {/* Two ruled rows, so something added at the gate can be written in
                rather than squeezed into a margin. */}
            {[0, 1].map((i) => (
              <tr key={`blank-${i}`}>
                <td className="border border-black px-1 py-2.5" />
                <td className="border border-black px-2 py-2.5" />
                <td className="border border-black px-2 py-2.5" />
                <td className="border border-black px-2 py-2.5" />
              </tr>
            ))}
          </tbody>
        </table>

        <p className="mt-1.5 text-[9.5pt] font-medium">
          Not a tax invoice. Goods sent on this challan are not a sale, and no amount is
          charged on it.
        </p>
        {doc.remarks ? (
          <p className="mt-1 whitespace-pre-line text-[9pt]">
            <span className="print-label">Remarks</span> {doc.remarks}
          </p>
        ) : null}
      </section>

      <section className="mt-8 flex items-end justify-between print-avoid-break">
        <div className="text-[9pt]">
          <p className="print-label">Received the goods above in good order</p>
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
  );
}

export default async function ChallanPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAccess("challan");

  const { id } = await params;
  const doc = await getChallan(id);
  if (!doc) notFound();

  return (
    <>
      <PrintBar backHref={`/challans/${id}`} backLabel={doc.challanNo} />
      {CHALLAN_COPIES.map((label, i) => (
        <Copy
          key={label}
          doc={doc}
          copyLabel={label}
          last={i === CHALLAN_COPIES.length - 1}
        />
      ))}
    </>
  );
}
