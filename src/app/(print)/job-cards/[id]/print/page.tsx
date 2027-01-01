import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { PrintLetterhead } from "@/components/brand/print-letterhead";
import { PrintBar } from "@/components/job-cards/print-button";
import { PO_AWAITED_TEXT } from "@/components/purchase-orders/po-awaited";
import { formatCommittedDate, formatDate, formatQty } from "@/lib/format";
import { qrSvg, scanUrlFor } from "@/lib/qr";
import {
  designSelections,
  fabricationVocabulary,
  jobCardSelections,
  printedChecklist,
  type PrintedFabricationLine,
} from "@/modules/fabrication/queries";
import { getJobCard, jobCardItems } from "@/modules/job-cards/queries";
import { consignmentsOnCard } from "@/modules/job-work-in/queries";
import { gangInfoFor, getPressRun } from "@/modules/press-runs/queries";
import { paperCount, paperQuantityLine, partsLine } from "@/modules/job-cards/paper";
import { resolvedSheet } from "@/modules/press-runs/sheet";
import { toolingForDesign } from "@/modules/tooling/queries";
import { arrivalLabel } from "@/modules/tooling/arrival";

export const metadata: Metadata = { title: "Job card · print" };

/**
 * THE PRINTED JOB CARD — one A4 sheet that replaces the paper form entirely.
 *
 * It prints and the challan does not, and that is not an inconsistency (J7):
 * print what is read by somebody who cannot open a screen. A challan is
 * handled at a desk with the system already open; a job card is read at a
 * press by people with no screen and no reason to have one.
 *
 * EXACTLY ONE THING ON THIS PAGE IS BLANK: final quantity, wastage and the run
 * remark, for the floor to write after the job runs and for somebody to
 * transcribe back afterwards (J4). Everything else is decided before the sheet
 * is printed and is therefore ON the sheet — the paper spec, the fabrication
 * checklist with its answers, the machine, the supply arrangements. A rule to
 * write on anywhere else would mean a fact living on paper only, which is the
 * thing this document exists to end.
 *
 * The band order follows the paper card so the floor recognises it: header and
 * check list, the job, supply and machine, paper detail, fabrication, job
 * execution, signatures.
 */
export default async function JobCardPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAccess("job_card");

  const { id } = await params;
  const card = await getJobCard(id);
  if (!card) notFound();

  const [vocabulary, cardFab, tooling, gangs] = await Promise.all([
    fabricationVocabulary(),
    jobCardSelections(id),
    card.designId ? toolingForDesign(card.designId) : Promise.resolve([]),
    gangInfoFor([id]),
  ]);

  const designFab = card.designId ? await designSelections(card.designId) : new Map();
  const checklist = printedChecklist(vocabulary, designFab, cardFab);
  const gang = gangs.get(id);

  /*
   * THE RUN WINS (J15). A ganged card prints the sheet it is actually on, not
   * whatever its own columns happen to hold — two answers to "what am I
   * printing on" is the failure I7 removed design.die_id to avoid.
   */
  const run = card.pressRunId ? await getPressRun(card.pressRunId) : null;
  const items = await jobCardItems(id);
  /*
   * A card may cover a party's consignment (0062). `jobCardItems` returns
   * PO-item lines only, so a job-work card printed with an EMPTY JOB BAND until
   * this was added — the worst place in the system for a blank, because the
   * sheet is what the floor holds.
   */
  const consignments = await consignmentsOnCard(id);

  /*
   * IS THIS A PARTY'S CARD OR OURS?
   *
   * A card with no PO item behind it and a consignment on it exists only for
   * somebody else's material. Utkarsh, 31 Dec 2026, on the five detail bands:
   * *"Don't remove those 5 bands. Because sometimes we order the paper or plate
   * for job work. But it should be distinguishably different from the current
   * Job Card of JSS."*
   *
   * So nothing is hidden. JSS does buy paper and make plates for job work, and
   * a card that dropped those bands would be a card the floor cannot record
   * them on. What changes is how the sheet announces itself.
   *
   * A card carrying BOTH a PO item and a consignment stays an ordinary job
   * card: it is our job, with a party's material attached to it.
   */
  const isJobWorkCard = !card.poItemId && consignments.length > 0;

  const sheet = resolvedSheet(
    card,
    run ? { ...run, machineName: run.machineName ?? run.machine } : null,
  );

  // Derived here, never stored (J18) — see paperCount's comment.
  //
  // `ups` comes off the CARD, not off `sheet`. resolvedSheet() answers what
  // this is printing ON, and ups is not a property of the sheet: cartons
  // ganged onto one plate each have their own. Taking it from the run would
  // print the same piece count on every card of a gang (section Y).
  const paper = paperCount({
    qty: sheet.paperQty,
    bundle: sheet.paperBundle,
    sheetsPerBundle: sheet.paperSheetsPerBundle,
    parts: sheet.paperParts,
    ups: card.ups,
  });

  /*
   * THE QR THAT PUTS THIS SHEET ON THE PHONE IN THE OPERATOR'S HAND (CC16).
   *
   * Measured 29 Dec: 2.1 stage events per item, and two thirds of all events
   * are PO_RECEIVED or DISPATCHED. The floor has made ONE entry since August —
   * stage data is being typed in the office, which is why the middle of the
   * process is invisible. The card is already in the operator's hand; this
   * makes it the way in.
   *
   * Only on a card with an order behind it. A card raised against a party's
   * consignment has no stages at all by decision (29 Dec), so a code leading
   * to a screen that can only say "nothing to update here" is worse than no
   * code — the operator scans, gets refused, and stops trusting the square.
   *
   * The origin comes from the request rather than an env var, so this is right
   * on localhost, on jss-mis.vercel.app and on whatever domain comes next,
   * with nothing to configure and nothing to forget.
   */
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const scanUrl = host && card.poItemId ? scanUrlFor(`${proto}://${host}`, card.jcNo) : null;
  /*
   * 100px is about 26mm printed. The URL encodes to a 29-module symbol, so
   * that is ~0.9mm a module: readable by a phone camera at arm's length in
   * press-room light, which a tidier 15mm square is not.
   */
  const scanQr = scanUrl ? qrSvg(scanUrl, 100) : null;

  // The paper form runs its fabrication list in two columns. Split down the
  // middle so the sheet reads the way the one it replaces does.
  const half = Math.ceil(checklist.length / 2);
  const leftColumn = checklist.slice(0, half);
  const rightColumn = checklist.slice(half);

  return (
    <>
      <PrintBar backHref={`/job-cards/${card.id}`} backLabel={card.jcNo} />

      <article className="print-sheet">
        {/* ---------------------------------------------------------------- */}
        {/* Header — letterhead, title, number, check list                    */}
        {/* ---------------------------------------------------------------- */}
        <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
          <PrintLetterhead />

          <div className="flex items-start gap-3">
            <div className="text-right">
              {/*
                REVERSED OUT, not merely reworded.
                
                The two kinds of card sit in the same tray and are read at arm's
                length by somebody whose hands are inky. A different word in the
                same typeface is not a difference you notice across a room; a
                solid black bar is. print.css sets `print-color-adjust: exact`
                on the sheet, so the fill survives the printer — without it this
                would come out white text on white paper.
              */}
              {isJobWorkCard ? (
                <p className="bg-black px-2 py-1 text-[13pt] font-bold tracking-[0.06em] text-white uppercase">
                  Job Work Card
                </p>
              ) : (
                <p className="text-[13pt] font-bold tracking-[0.06em] uppercase">Job Card</p>
              )}
              <p className="text-[13pt] font-bold tabular-nums">{card.jcNo}</p>
              <p className="text-[9pt]">Date: {formatDate(card.plannedDate ?? card.createdAt)}</p>
              {isJobWorkCard ? (
                /* Said once at the top, where the number is read. */
                <p className="text-[8.5pt] font-medium">Not our material</p>
              ) : null}
            </div>

            {scanQr ? (
              <div className="print-avoid-break w-[100px] shrink-0 text-center">
                {/*
                  The markup is this server's own: qrSvg builds it from a URL it
                  assembled itself out of the system-allotted card number. No
                  part of it comes from anything a user typed.
                */}
                <div dangerouslySetInnerHTML={{ __html: scanQr }} />
                <p className="mt-0.5 text-[6.5pt] leading-tight">Scan to update stage</p>
              </div>
            ) : null}
          </div>
        </header>

        {/* The paper card's top-left check list. Recorded, not enforced. */}
        <p className="mt-2 flex items-baseline gap-4 text-[10pt]">
          <span className="print-section-title">Check list</span>
          <Tick on={card.checklistPaper} label="Paper" />
          <Tick on={card.checklistPlates} label="Plates" />
          <Tick on={card.checklistColour} label="Colour" />
        </p>

        {/* ---------------------------------------------------------------- */}
        {/* The job                                                           */}
        {/* ---------------------------------------------------------------- */}
        {/*
          A CARD WITH NO ORDER BEHIND IT PRINTS A DIFFERENT BAND (0062).
          Not the same band with blanks in it: there is no client, no item code,
          no purchase order and no committed date, because the goods are a
          party's own and nobody ordered them from us. Printing the ordinary
          band with four empty cells would read as missing data rather than as
          work of a different kind, and an operator would go looking for it.
        */}
        {card.poItemId ? (
          <section className="print-avoid-break print-box mt-2">
            <Row>
              <Cell label="Client" value={`${card.clientCode} — ${card.clientName}`} grow />
              <Cell label="Item code" value={card.itemCode} />
            </Row>
            <Row>
              <Cell label="Job name" value={card.itemName} grow />
              <Cell label="Design" value={card.designCode} />
            </Row>
            <Row last>
              <Cell
                label="Purchase order"
                value={
                  card.clientPoNo
                    ? `${card.poInternalNo}  (client PO ${card.clientPoNo})`
                    : card.poAwaited
                      ? `${card.poInternalNo}  (${PO_AWAITED_TEXT})`
                      : card.poInternalNo
                }
                grow
              />
              <Cell label="Committed" value={formatCommittedDate(card.committedDate)} />
              <Cell label="Ordered" value={formatQty(card.orderedQty)} />
              <Cell label="To run" value={formatQty(card.plannedQty)} strong />
            </Row>
          </section>
        ) : consignments.length > 0 ? (
          /*
            border-2, where our own job's band is a single rule. The party's
            name is the single most important fact on this sheet — run the wrong
            material and it is somebody else's stock that is spoiled, not ours.
          */
          <section className="print-avoid-break print-box mt-2 border-2">
            <Row>
              <Cell
                label="Job work for"
                value={`${consignments[0]!.partyCode} — ${consignments[0]!.partyName}`}
                grow
              />
              <Cell label="Their challan" value={consignments[0]!.theirChallanNo ?? "—"} />
            </Row>
            <Row>
              <Cell label="What arrived" value={consignments[0]!.description} grow />
              <Cell label="Our challan" value={consignments[0]!.challanNo} />
            </Row>
            <Row last>
              <Cell label="Process" value={consignments[0]!.processes ?? "—"} grow />
              <Cell
                label="Received"
                value={`${formatQty(consignments[0]!.receivedQty)} ${consignments[0]!.unit}`}
              />
              <Cell label="To run" value={formatQty(card.plannedQty)} strong />
            </Row>
          </section>
        ) : null}

        {/* ---------------------------------------------------------------- */}
        {/* The other jobs on this card (J25)                                 */}
        {/* ---------------------------------------------------------------- */}
        {/* A card may cover several items. The block above describes the
            first; everything else it is printed with is listed here, because
            an operator who cannot see the second job will run the quantity for
            the first. Each carries its own committed date, since they are owed
            separately however they are printed. */}
        {items.length > 1 ? (
          <section className="print-avoid-break print-box mt-2">
            <h2 className="print-section-title px-2 pt-1.5">
              Also on this card — {items.length - 1} more job
              {items.length === 2 ? "" : "s"}
            </h2>

            {items.slice(1).map((i, n) => (
              <div key={i.poItemId} className="flex border-t border-neutral-400">
                <Cell label={`${n + 2}. Client`} value={`${i.clientCode} — ${i.clientName}`} />
                <Cell label="Item" value={`${i.itemCode} — ${i.itemName}`} grow />
                <Cell label="Committed" value={formatCommittedDate(i.committedDate)} />
                <Cell label="To run" value={formatQty(i.plannedQty)} strong />
              </div>
            ))}
          </section>
        ) : null}

        {/* ---------------------------------------------------------------- */}
        {/* A party's material on this card (0062)                            */}
        {/* ---------------------------------------------------------------- */}
        {/* THE MATERIAL IS NOT OURS, and the sheet says so where the operator
            will see it. Every consignment is listed — including the first when
            the card also covers PO items, because in that case the band above
            describes the ordered job and this material would otherwise appear
            nowhere at all. Quantities are what ARRIVED, not what was ordered,
            since nobody ordered it. */}
        {consignments.length > 0 ? (
          <section className="print-avoid-break print-box mt-2">
            <h2 className="print-section-title px-2 pt-1.5">
              Job work — a party&apos;s own material
              {card.poItemId ? null : " (this card is job work only)"}
            </h2>

            {(card.poItemId ? consignments : consignments.slice(1)).map((c, n) => (
              <div key={c.lineId} className="flex border-t border-neutral-400">
                <Cell label={`${n + 1}. Party`} value={`${c.partyCode} — ${c.partyName}`} />
                <Cell label="What arrived" value={c.description} grow />
                <Cell label="Process" value={c.processes ?? "—"} />
                <Cell label="Received" value={`${formatQty(c.receivedQty)} ${c.unit}`} strong />
              </div>
            ))}

            <p className="border-t border-neutral-400 px-2 py-1 text-[9pt]">
              Return their material on our challan when the process is done. Do not issue it to
              stock.
            </p>
          </section>
        ) : null}

        {/* Ganging. On the sheet because the operator has to know the plate is
            shared before it goes on the press — H2 keeps the JOBS independent,
            which is exactly why the plate needs saying out loud. */}
        {gang ? (
          <p className="print-box mt-2 px-2 py-1 text-[10pt]">
            <span className="font-bold">GANGED</span> — printed on run{" "}
            <span className="font-bold tabular-nums">{gang.runNo}</span> (
            {formatDate(gang.runDate)})
            {gang.others > 0
              ? ` together with ${gang.others} other job${gang.others === 1 ? "" : "s"}. Do not treat the sheet as this job alone.`
              : "."}
            {" "}
            <span className="font-bold">
              The run sheet for {gang.runNo} is the document the press works from; this card
              covers only this client&rsquo;s job.
            </span>
          </p>
        ) : null}

        {/* ---------------------------------------------------------------- */}
        {/* Supply and machine — the card's PROCESS HOUSE band                */}
        {/* ---------------------------------------------------------------- */}
        <section className="print-avoid-break print-box mt-2 px-2 py-1.5">
          <div className="grid grid-cols-3 gap-x-4">
            <SupplyBy label="Paper supply by" value={sheet.paperSupplyBy} />
            <SupplyBy label="Plate supply by" value={sheet.plateSupplyBy} />
            <div>
              <Slot blankAsRule={isJobWorkCard} label="Plate / job ID" value={sheet.plateJobId} />
            </div>
          </div>

          <p className="mt-2 flex items-baseline gap-2 border-t border-neutral-400 pt-1.5">
            <span className="print-section-title">Machine</span>
            <span className="print-value">
              {sheet.machineName ?? "—"}
              {sheet.machineSheetSize ? ` · ${sheet.machineSheetSize}` : ""}
            </span>
          </p>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Paper detail — the PARENT SHEET, not the finished size            */}
        {/* ---------------------------------------------------------------- */}
        <section className="print-avoid-break print-box mt-2 px-2 py-1.5">
          <h2 className="print-section-title mb-1.5">
            Paper detail{sheet.fromRun ? ` — from run ${sheet.runNo}` : ""}
          </h2>
          <div className="grid grid-cols-5 gap-x-4">
            <Slot blankAsRule={isJobWorkCard} label="Size" value={sheet.paperSize} />
            <Slot blankAsRule={isJobWorkCard} label="GSM" value={sheet.paperGsm} />
            <Slot blankAsRule={isJobWorkCard} label="Matt / gloss" value={sheet.paperFinish} />
            <Slot blankAsRule={isJobWorkCard} label="Quantity" value={paperQuantityLine(sheet)} />
            <Slot blankAsRule={isJobWorkCard} label="Remarks" value={sheet.paperRemarks} />
          </div>

          {/* Every figure on the sheet the floor works from: the godown reads
              the parent count, the cutter and the press read press sheets, and
              the operator reads ups and pieces (J18, section Y). The five
              columns were already here; ups and pieces fill the two that were
              standing empty. */}
          <div className="mt-1.5 grid grid-cols-5 gap-x-4 border-t border-neutral-400 pt-1.5">
            <Slot label="Parent sheets" value={formatQty(paper.parentSheets)} />
            <Slot label="Parts" value={partsLine(sheet.paperParts)} />
            <Slot label="Press sheets" value={formatQty(paper.pressSheets)} />
            <Slot label="Ups" value={card.ups === null ? null : String(card.ups)} />
            <Slot label="Pieces" value={formatQty(paper.pieces)} />
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Fabrication — every line, carrying its ANSWER                     */}
        {/* ---------------------------------------------------------------- */}
        <section className="print-avoid-break print-box mt-2 px-2 py-1.5">
          <h2 className="print-section-title mb-1.5">Fabrication detail</h2>

          {/* Every option prints, applying or not: the shape of the list is
              part of what the floor reads. What has changed from the paper form
              is that a ticked line carries its answer — "Foiling ✓ — Gold" —
              where the paper card carried a ruled blank (J8). */}
          <div className="grid grid-cols-2 gap-x-6">
            <ul className="space-y-1">
              {leftColumn.map((line) => (
                <FabricationRow key={line.optionId} line={line} />
              ))}
            </ul>
            <ul className="space-y-1">
              {rightColumn.map((line) => (
                <FabricationRow key={line.optionId} line={line} />
              ))}
            </ul>
          </div>

          {card.fabricationRemarks ? (
            <p className="mt-2 border-t border-neutral-400 pt-1.5 text-[10pt]">
              <span className="print-label">Remarks:</span> {card.fabricationRemarks}
            </p>
          ) : null}

          {tooling.length > 0 ? (
            <div className="mt-2 border-t border-neutral-400 pt-1.5">
              <p className="print-label">Job kitting — plates, dies &amp; blocks</p>
              <ul className="mt-1 space-y-0.5 text-[10pt]">
                {tooling.map((t) => (
                  <li key={t.id}>
                    <span className="font-bold tabular-nums">{t.toolNo}</span> · {t.name} ·{" "}
                    {/* Whether it is here yet. I8 wanted the rack on this sheet so
                        somebody could fetch the die; 0058 dropped location (P15), so
                        the sheet now says whether there is a die to fetch at all. */}
                    <span className="font-bold">{arrivalLabel(t)}</span>
                    {t.condition !== "Good" ? ` · ${t.condition}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Job execution — three cells blank, everything else printed        */}
        {/* ---------------------------------------------------------------- */}
        <section className="print-avoid-break print-box mt-2">
          <h2 className="print-section-title px-2 pt-1.5">Job execution</h2>

          <div className="mt-1 flex border-t border-neutral-400">
            <Cell label="No. of col." value={card.execNoOfColours} />
            <Cell label="Pantone" value={card.execPantone} grow />
          </div>

          {/* THE ONLY BLANK SECTION ON THE PAGE. These three do not exist when
              the sheet goes out, so they are written by hand at the press and
              typed back into the system afterwards (J4). */}
          <div className="flex border-t border-neutral-400">
            <BlankCell label="Final qty." />
            <BlankCell label="Wastage" />
            <BlankCell label="Remarks" grow />
          </div>
        </section>

        <footer className="print-avoid-break mt-3 grid grid-cols-3 gap-x-8">
          {["Operator", "Supervisor", "Checked by"].map((role) => (
            <div key={role}>
              <div className="print-hairline mt-7" />
              <p className="print-label mt-1">{role}</p>
            </div>
          ))}
        </footer>

        <p className="mt-3 text-[8pt] text-neutral-600">
          {card.jcNo} · printed from JSS MIS. Final quantity, wastage and remarks are written
          on this sheet by hand and typed back into the system afterwards. Everything else
          here is already recorded.
        </p>
      </article>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Sheet primitives                                                            */
/* -------------------------------------------------------------------------- */

/** One fabrication line: a box, the process, and what was decided about it. */
function FabricationRow({ line }: { line: PrintedFabricationLine }) {
  return (
    <li className="flex items-baseline gap-1.5 text-[10.5pt]">
      <span className="print-check">{line.applies ? "✓" : ""}</span>
      <span className={line.applies ? "font-bold" : "text-neutral-600"}>{line.label}</span>
      {line.detail ? <span>— {line.detail}</span> : null}
      {/* An answer nobody has given. NOT a rule to write on — the card screen
          warns about this before the sheet is printed (J8). */}
      {line.awaitingValue ? <span className="text-neutral-600">— not recorded</span> : null}
    </li>
  );
}

function Tick({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="print-check">{on ? "✓" : ""}</span> {label}
    </span>
  );
}

function Row({ children, last }: { children: React.ReactNode; last?: boolean }) {
  return <div className={`flex ${last ? "" : "border-b border-neutral-400"}`}>{children}</div>;
}

function Cell({
  label,
  value,
  grow,
  strong,
}: {
  label: string;
  value: string | null;
  grow?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={`min-w-0 border-r border-neutral-400 px-2 py-1 last:border-r-0 ${grow ? "flex-1" : ""}`}
    >
      <p className="print-label">{label}</p>
      <p className={`print-value ${strong ? "font-bold" : ""}`}>
        {value && value.trim() !== "" ? value : "—"}
      </p>
    </div>
  );
}

/**
 * A cell that is empty ON PURPOSE.
 *
 * The three run figures, and nothing else on the sheet. Given real height so
 * there is somewhere to write — the difference between a blank the floor fills
 * and a blank that reads as missing data.
 */
function BlankCell({ label, grow }: { label: string; grow?: boolean }) {
  return (
    <div
      className={`min-w-0 border-r border-neutral-400 px-2 py-1 last:border-r-0 ${grow ? "flex-1" : ""}`}
    >
      <p className="print-label">{label}</p>
      {/* Real writing room. A 7mm gap is a label with nothing under it; this
          is a box somebody can put a figure in with a pen. */}
      <div className="h-10" />
    </div>
  );
}

/** A recorded field. Prints its value, or an em dash where nothing was given. */
function Slot({
  label,
  value,
  blankAsRule,
}: {
  label: string;
  value: string | null;
  /**
   * On a job work card, an empty paper figure is a BLANK TO FILL IN, not a
   * fact that is missing.
   *
   * Utkarsh keeps these bands because *"sometimes we order the paper or plate
   * for job work"* — and a party's consignment has no design and no press run
   * behind it, so the system holds nothing to print. A dash reads as "not
   * applicable" and gets skipped; a ruled line reads as "write it here". The
   * same rule as the quotation's unstated terms and the letterhead's absent
   * GSTIN: a space to write in, never an invented value.
   */
  blankAsRule?: boolean;
}) {
  const filled = value !== null && value.trim() !== "";
  return (
    <div>
      <p className="print-label">{label}</p>
      {filled ? (
        <p className="print-value mt-0.5">{value}</p>
      ) : blankAsRule ? (
        <p className="mt-0.5">
          <span className="print-rule block" style={{ minHeight: "1.1rem" }} />
        </p>
      ) : (
        <p className="print-value mt-0.5">—</p>
      )}
    </div>
  );
}

/** Press / Party, as two tick boxes, with the recorded answer marked. */
function SupplyBy({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="text-[10.5pt]">
      <p className="print-label">{label}</p>
      <p className="mt-0.5">
        <span className="inline-flex items-baseline gap-1.5">
          <span className="print-check">{value === "Press" ? "✓" : ""}</span> Press
        </span>
        <span className="ml-4 inline-flex items-baseline gap-1.5">
          <span className="print-check">{value === "Party" ? "✓" : ""}</span> Party
        </span>
      </p>
    </div>
  );
}
