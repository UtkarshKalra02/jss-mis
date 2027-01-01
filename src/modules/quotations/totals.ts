/**
 * The money on a quotation, and the ±10% it is quoted within.
 *
 * NO DATABASE, NO SESSION, NO BROWSER — the same reasoning as the paper
 * arithmetic: this is the sum a customer will check against a calculator, and
 * an argument about it a year from now is far easier to settle against a test
 * than against a rendered page.
 */

/** A quantity this item is quoted at. */
export type QtyLine = {
  qty: number;
  /** Null when nobody has priced this quantity yet. */
  ratePerUnit: number | null;
};

export type ItemLine = {
  lineNo: number;
  itemName: string;
  quantities: QtyLine[];
};

/**
 * What one quoted quantity comes to.
 *
 * NOT STORED ANYWHERE. Always qty × rate, computed where it is shown, so a
 * quotation cannot disagree with itself about its own arithmetic. 0070 dropped
 * `quotation.total_value` for precisely this reason.
 *
 * Rounded to the paisa at the LAST step only: the rate keeps four decimals all
 * the way through, because ₹2.5673 × 15,200 is ₹39,022.96 and ₹2.57 × 15,200 is
 * ₹39,064 — forty-one rupees of difference created purely by rounding early.
 */
export function lineAmount(line: QtyLine): number | null {
  if (line.ratePerUnit === null) return null;
  return Math.round(line.qty * line.ratePerUnit * 100) / 100;
}

/**
 * The ±10% the trade quotes within.
 *
 * Rounded to the nearest whole piece in BOTH directions, which is neutral: the
 * factory is not handed extra headroom by flooring the bottom and ceiling the
 * top, and the customer is not quietly narrowed either. Half a carton cannot be
 * delivered, so a whole number is the only honest output.
 */
export function toleranceRange(qty: number, pct = 10): { min: number; max: number } {
  const slack = (qty * pct) / 100;
  return { min: Math.round(qty - slack), max: Math.round(qty + slack) };
}

export type QuotationTotal =
  | { kind: "total"; amount: number }
  | { kind: "alternatives"; reason: string }
  | { kind: "incomplete"; reason: string }
  | { kind: "empty" };

/**
 * What, if anything, this quotation totals to.
 *
 * THE INTERESTING CASE IS THE ONE THAT REFUSES. "Can quote on multiple qties of
 * the same item" means slab pricing: 5,000 at one rate, 10,000 at a better one.
 * Those are ALTERNATIVES the customer chooses between — adding them produces a
 * figure for buying every option at once, which nobody is being offered.
 *
 * On a screen a wrong total is embarrassing. On a quotation a customer signs it
 * is a number the factory can be held to. So a quotation carrying any item with
 * more than one quantity has NO total, and the sheet says why instead of
 * printing a sum.
 *
 * It also refuses when any quantity has no rate: a part-priced quotation that
 * totalled only its priced lines would read as a complete, cheaper offer.
 */
export function quotationTotal(items: ItemLine[]): QuotationTotal {
  if (items.length === 0) return { kind: "empty" };

  const multi = items.filter((i) => i.quantities.length > 1);
  if (multi.length > 0) {
    const names = multi.map((i) => i.itemName).join(", ");
    return {
      kind: "alternatives",
      reason: `Quoted at more than one quantity (${names}), so there is no single total — the rate against each quantity is the offer.`,
    };
  }

  const flat = items.flatMap((i) => i.quantities);
  if (flat.length === 0) return { kind: "empty" };

  const unpriced = items.filter((i) => i.quantities.some((q) => q.ratePerUnit === null));
  if (unpriced.length > 0) {
    const names = unpriced.map((i) => i.itemName).join(", ");
    return { kind: "incomplete", reason: `No rate yet for ${names}.` };
  }

  /*
   * Summed from the ALREADY-ROUNDED line amounts, which is what the customer
   * adds up off the page. Summing the unrounded products and rounding once at
   * the end is more accurate and would disagree with the printed lines by a
   * paisa or two — and a total that does not match the column above it is the
   * one error on a quotation that nobody forgives.
   */
  const amount = flat.reduce((sum, q) => sum + (lineAmount(q) ?? 0), 0);
  return { kind: "total", amount: Math.round(amount * 100) / 100 };
}

/**
 * Turns the driver's numeric string into a number, at the one boundary.
 *
 * `numeric` comes back as "2.5673". Every reader downstream multiplies it, and
 * a string flowing where a number is expected is right until somebody adds
 * instead of multiplying. The empty string is NOT a zero — `Number("")` is 0,
 * so a blank would otherwise become a rate of nought that nobody typed.
 */
export function rateIn(stored: string | null | undefined): number | null {
  if (stored === null || stored === undefined) return null;
  if (stored.trim() === "") return null;
  const n = Number(stored);
  return Number.isFinite(n) ? n : null;
}

/** And back. Four decimals, matching numeric(14,4). */
export function rateOut(rate: number | null | undefined): string | null {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return null;
  return rate.toFixed(4);
}
