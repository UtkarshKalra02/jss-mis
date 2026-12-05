import Image from "next/image";

/**
 * THE LETTERHEAD, in one place.
 *
 * It was in five: the job card, the challan, the press run, the floor plan and
 * the pending-work list each carried their own copy of the mark, the company
 * name and the address, and the quotation (section DD) would have been the
 * sixth. Five copies of an address is five chances for one of them to be the
 * old one — and the two comments that matter most here were already drifting,
 * because they explain what must NOT be printed and only some copies said it.
 *
 * TWO THINGS ARE DELIBERATELY NOT ON THIS LETTERHEAD, and both are the kind of
 * omission that looks like an oversight until it is written down:
 *
 *   - NO PHONE, EMAIL, WEBSITE OR ISO LINE. The reference stationery this was
 *     built from carries them, and they belong to a DIFFERENT COMPANY. Putting
 *     them on a JSS document would send a customer to somebody else.
 *   - NO GSTIN. The system does not hold one. A plausible-looking number on an
 *     outgoing document is far worse than a ruled line for somebody to fill
 *     in, so documents that need one get the line (`withGstin`) and nothing
 *     else.
 *
 * Only the LEFT block lives here. Each document keeps its own title, number and
 * dates on the right, because those differ in shape from sheet to sheet and a
 * component with seven slots would be harder to read than the markup it
 * replaced. What is shared is what must never differ.
 */

export const JSS_NAME = "JSS THE PRINT ZONE";

/** As given. Plot 39 is the unit; the rest is the estate. */
export const JSS_ADDRESS_LINES = [
  "Plot No. 39, DSIDC, Scheme-1, Okhla Industrial Area, Phase-II,",
  "New Delhi-110020 (India)",
] as const;

export function PrintLetterhead({
  /**
   * "address": the postal address, for anything that leaves the building or is
   * read by somebody outside it — challan, job card, press run, quotation.
   *
   * "internal": a line saying so instead, for sheets that must never be handed
   * to a customer — the floor plan and the pending-work list. Printing the
   * company's address on an internal working list invites exactly that.
   */
  variant = "address",
  /** The wording of the internal warning; translated on the floor plan. */
  internalLabel = "Internal — not for issue to a customer",
  /** A ruled GSTIN line. See the note above on why it is ruled and not filled. */
  withGstin = false,
}: {
  variant?: "address" | "internal";
  internalLabel?: string;
  withGstin?: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      {/* The real mark. Colour adjustment is forced in print.css, or the
          browser drops it to save ink. */}
      <Image src="/jss-logo.png" alt="" width={44} height={44} priority />

      <div>
        <h1 className="text-[15pt] leading-tight font-bold tracking-tight">{JSS_NAME}</h1>

        {variant === "address" ? (
          <p className="text-[8pt] leading-snug">
            {JSS_ADDRESS_LINES[0]}
            <br />
            {JSS_ADDRESS_LINES[1]}
          </p>
        ) : (
          <p className="print-label mt-0.5">{internalLabel}</p>
        )}

        {withGstin ? (
          <p className="print-label mt-1">
            GSTIN <span className="print-rule" style={{ minWidth: "9rem" }} />
          </p>
        ) : null}
      </div>
    </div>
  );
}
