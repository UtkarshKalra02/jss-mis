import { z } from "zod";

/**
 * Input validation for the quotation document (section EE).
 *
 * Utkarsh, 31 Dec 2026: *"There should be an option to print a PI or Quotation
 * PDF which has: The Client, Date, Ref No, Item Name (Could be multiple as
 * well), along with items there should be specifications (all types manually),
 * Qty (Can quote on multiple qties of the same item), +-10%, Total Cost."*
 *
 * The rules that carry weight are each said twice — once here, where the person
 * can still fix it, and once in the database, where it cannot be bypassed:
 *
 *   1. An item has a name. Blank is a line nobody can price (CHECK).
 *   2. A quantity is a positive whole number (CHECK).
 *   3. The same quantity twice on one item is a typo, not two offers (index).
 *   4. A rate is not negative (CHECK).
 *   5. An ISSUED quotation says who it is for (CHECK).
 *   6. Validity, where stated, is a positive number of days (CHECK).
 *
 * THERE IS NO TAX FIGURE IN THIS FILE. Rule 5 of the brief: Busy is the book of
 * record for money, and tonight's own answer was "Quotation only, no PI". The
 * sheet states that prices exclude GST; it never computes any.
 */

/** "8,000" and "8 000" are how a quantity gets typed. CC11's lesson. */
export const QTY_NOISE = /[,\s]/g;

/**
 * UNVERIFIED — a guard against a slipped key, not a measured ceiling. Copied
 * from the job-work registers deliberately, so the number is in one shape
 * across the system. CC11 is why the caution is written down: a cap invented as
 * a typo guard refused real money for weeks before anybody said so.
 */
export const MAX_QTY = 10_000_000;

/**
 * UNVERIFIED. A rate per piece, not a total — ₹10,000 for one carton would be
 * extraordinary. Generous enough for a per-kilo or per-sheet rate.
 */
export const MAX_RATE = 100_000;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.");

const trimmed = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.string().max(4000).optional(),
);

const trimmedTo = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().max(max).optional());

/** Blank becomes undefined, never 0. A blank box is a question, not a zero. */
const blankToUndefined = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

export const qtyField = z.preprocess(
  (v) => (typeof v === "string" ? blankToUndefined(v.replace(QTY_NOISE, "")) : v),
  z.coerce
    .number()
    .int("Quantity goes in whole pieces, like 8000.")
    .positive("Quantity must be more than zero.")
    .max(MAX_QTY, `That is over ${MAX_QTY.toLocaleString("en-IN")} — check the figure.`),
);

export const rateField = z.preprocess(
  (v) => (typeof v === "string" ? blankToUndefined(v.replace(QTY_NOISE, "")) : v),
  z.coerce
    .number()
    .nonnegative("A rate cannot be negative.")
    .max(MAX_RATE, `That is over ₹${MAX_RATE.toLocaleString("en-IN")} a piece — check the figure.`)
    /*
     * FOUR DECIMALS, matching numeric(14,4) in the database. A carton rate is
     * ₹2.5673 and rounding it to the paisa moves the total by rupees over
     * fifteen thousand pieces. Tested on the value times 10,000 rather than
     * with a modulo, so a float is never asked whether 2.5673 × 10000 is
     * exactly an integer by a route that can drift.
     */
    .refine((n) => Number.isInteger(Math.round(n * 10_000)) && Number(n.toFixed(4)) === n, {
      message: "A rate goes to at most four decimal places, like 2.5673.",
    })
    .optional(),
);

/** One quoted quantity, and the rate at that quantity. */
export const quotationQtySchema = z.object({
  qty: qtyField,
  ratePerUnit: rateField,
});

/** One item, and every quantity it is quoted at. */
export const quotationItemSchema = z.object({
  lineNo: z.coerce.number().int().positive(),
  itemName: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string().min(1, "An item needs a name.").max(300),
  ),
  /* Typed, all of it. See the schema comment for why this is one block. */
  specifications: trimmed,
  remarks: trimmedTo(1000),
  quantities: z
    .array(quotationQtySchema)
    .min(1, "Give at least one quantity for this item.")
    .max(12, "Twelve quantities on one item is more options than anybody reads.")
    /* Rule 3, said here so the person sees the box rather than a unique-index error. */
    .refine((qs) => new Set(qs.map((q) => q.qty)).size === qs.length, {
      message: "The same quantity appears twice on this item.",
    }),
});

export const quotationSchema = z.object({
  quoteDate: isoDate,
  clientId: z.preprocess(blankToUndefined, z.string().uuid().optional()),
  clientName: trimmedTo(300),
  clientRef: trimmedTo(120),
  subject: trimmedTo(300),

  /* The four terms only JSS knows. Blank prints a ruled line, never a guess. */
  validityDays: z.preprocess(
    blankToUndefined,
    z.coerce
      .number()
      .int("Validity goes in whole days.")
      .positive("Validity must be more than zero days.")
      .max(365, "A quotation valid beyond a year is not a quotation.")
      .optional(),
  ),
  paymentTerms: trimmedTo(500),
  deliveryTerms: trimmedTo(500),
  freightTerms: trimmedTo(500),
  extraTerms: trimmed,
  notes: trimmed,

  items: z
    .array(quotationItemSchema)
    .min(1, "A quotation needs at least one item.")
    .max(40, "Forty items is a price list, not a quotation.")
    .refine((is) => new Set(is.map((i) => i.lineNo)).size === is.length, {
      message: "Two items have the same line number.",
    }),
});

export type QuotationInput = z.infer<typeof quotationSchema>;
export type QuotationItemInput = z.infer<typeof quotationItemSchema>;

/**
 * Rule 5, checked where the person can still act on it.
 *
 * The CHECK in the database only bites on ISSUE, because a draft may be started
 * with nothing on it. This is the same rule, said at the moment somebody
 * presses the button that sends it.
 */
export function namesAClient(input: {
  clientId?: string;
  clientName?: string;
}): boolean {
  return Boolean(input.clientId) || Boolean(input.clientName?.trim());
}

/**
 * Reads the form's repeating rows back into items and their quantities.
 *
 * The browser posts flat names — `item.2.qty.1.rate` — because a form cannot
 * post a tree. One function turns them back, so the shape the validator sees is
 * the shape the database stores and nothing in between has to guess.
 */
export function readQuotationForm(fd: FormData): unknown {
  const f = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : undefined;
  };

  const items: unknown[] = [];
  /*
   * Driven by the LINE NUMBERS THE FORM DECLARES rather than by counting, so a
   * removed row in the middle does not silently shift every line below it onto
   * a neighbour's specification.
   */
  for (const lineNo of (f("itemLines") ?? "").split(",").filter(Boolean)) {
    const p = `item.${lineNo}`;
    const quantities: unknown[] = [];
    for (const qi of (f(`${p}.qtyRows`) ?? "").split(",").filter(Boolean)) {
      quantities.push({ qty: f(`${p}.qty.${qi}`), ratePerUnit: f(`${p}.rate.${qi}`) });
    }
    items.push({
      lineNo,
      itemName: f(`${p}.name`),
      specifications: f(`${p}.specs`),
      remarks: f(`${p}.remarks`),
      quantities,
    });
  }

  return {
    quoteDate: f("quoteDate"),
    clientId: f("clientId"),
    clientName: f("clientName"),
    clientRef: f("clientRef"),
    subject: f("subject"),
    validityDays: f("validityDays"),
    paymentTerms: f("paymentTerms"),
    deliveryTerms: f("deliveryTerms"),
    freightTerms: f("freightTerms"),
    extraTerms: f("extraTerms"),
    notes: f("notes"),
    items,
  };
}
