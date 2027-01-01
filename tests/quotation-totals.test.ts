import { describe, expect, it } from "vitest";

import {
  lineAmount,
  quotationTotal,
  rateIn,
  rateOut,
  toleranceRange,
  type ItemLine,
} from "@/modules/quotations/totals";
import {
  namesAClient,
  quotationSchema,
  readQuotationForm,
} from "@/modules/quotations/validation";

/**
 * The quotation's arithmetic — section EE.
 *
 * No database, no session, no browser, on F25's reasoning: this is the sum the
 * customer checks against a calculator.
 */

const item = (lineNo: number, itemName: string, qs: [number, number | null][]): ItemLine => ({
  lineNo,
  itemName,
  quantities: qs.map(([qty, ratePerUnit]) => ({ qty, ratePerUnit })),
});

describe("what one quoted quantity comes to", () => {
  it("multiplies the quantity by the rate", () => {
    expect(lineAmount({ qty: 2000, ratePerUnit: 12.5 })).toBe(25_000);
    expect(lineAmount({ qty: 15_200, ratePerUnit: 2.5673 })).toBe(39_022.96);
  });

  it("keeps all four decimals until the last step", () => {
    /*
     * The whole reason the rate is numeric(14,4). Rounding the RATE to the
     * paisa first gives ₹39,064 — forty-one rupees of difference created purely
     * by rounding early, on one line of one quotation.
     */
    const exact = lineAmount({ qty: 15_200, ratePerUnit: 2.5673 })!;
    const roundedEarly = Math.round(2.57 * 15_200 * 100) / 100;
    expect(exact).toBe(39_022.96);
    expect(roundedEarly).toBe(39_064);
    expect(roundedEarly - exact).toBeCloseTo(41.04, 2);
  });

  it("has no amount when nobody has priced it", () => {
    expect(lineAmount({ qty: 2000, ratePerUnit: null })).toBeNull();
  });
});

describe("the ±10%", () => {
  it("brackets the quantity both ways", () => {
    expect(toleranceRange(10_000)).toEqual({ min: 9000, max: 11_000 });
    expect(toleranceRange(15_200)).toEqual({ min: 13_680, max: 16_720 });
    expect(toleranceRange(2000)).toEqual({ min: 1800, max: 2200 });
  });

  it("gives whole pieces, because half a carton cannot be delivered", () => {
    const r = toleranceRange(1005);
    expect(Number.isInteger(r.min)).toBe(true);
    expect(Number.isInteger(r.max)).toBe(true);
    // Nearest in BOTH directions — the factory gets no quiet headroom and the
    // customer is not quietly narrowed.
    expect(r).toEqual({ min: 905, max: 1106 });
  });
});

describe("what a quotation totals to", () => {
  it("totals one item at one quantity", () => {
    const t = quotationTotal([item(1, "Mono carton", [[2000, 12.5]])]);
    expect(t).toEqual({ kind: "total", amount: 25_000 });
  });

  it("totals several items, each at one quantity", () => {
    const t = quotationTotal([
      item(1, "Mono carton", [[2000, 12.5]]),
      item(2, "Insert card", [[2000, 3.25]]),
    ]);
    expect(t).toEqual({ kind: "total", amount: 31_500 });
  });

  it("REFUSES to total a quotation quoted at several quantities", () => {
    /*
     * The case the whole function exists for. 5,000 and 10,000 of the same
     * carton are alternatives the customer chooses between; adding them quotes
     * for buying both, which nobody is being offered. On a screen that is
     * embarrassing — on a document a customer signs it is a number the factory
     * can be held to.
     */
    const t = quotationTotal([item(1, "Mono carton", [[5000, 13], [10_000, 11.5]])]);
    expect(t.kind).toBe("alternatives");
    if (t.kind === "alternatives") expect(t.reason).toContain("Mono carton");
  });

  it("refuses even when only one of several items has options", () => {
    const t = quotationTotal([
      item(1, "Mono carton", [[2000, 12.5]]),
      item(2, "Insert card", [[2000, 3.25], [4000, 2.9]]),
    ]);
    expect(t.kind).toBe("alternatives");
    if (t.kind === "alternatives") {
      expect(t.reason).toContain("Insert card");
      expect(t.reason).not.toContain("Mono carton");
    }
  });

  it("refuses a part-priced quotation rather than totalling the priced half", () => {
    // A total over only the priced lines reads as a complete, cheaper offer.
    const t = quotationTotal([
      item(1, "Mono carton", [[2000, 12.5]]),
      item(2, "Insert card", [[2000, null]]),
    ]);
    expect(t.kind).toBe("incomplete");
    if (t.kind === "incomplete") expect(t.reason).toContain("Insert card");
  });

  it("says empty rather than zero", () => {
    // ₹0.00 on a quotation reads as "free", not as "nothing has been entered".
    expect(quotationTotal([])).toEqual({ kind: "empty" });
    expect(quotationTotal([item(1, "Mono carton", [])])).toEqual({ kind: "empty" });
  });

  it("matches the column a customer adds up off the page", () => {
    /*
     * Summed from the already-rounded line amounts on purpose. Summing the
     * unrounded products is more accurate and would disagree with the printed
     * lines by a paisa — and a total that does not match the column above it is
     * the one error on a quotation nobody forgives.
     */
    const items = [
      item(1, "A", [[333, 1.1111]]),
      item(2, "B", [[333, 1.1111]]),
      item(3, "C", [[333, 1.1111]]),
    ];
    const t = quotationTotal(items);
    const printed = items.flatMap((i) => i.quantities).map((q) => lineAmount(q)!);
    expect(printed).toEqual([370, 370, 370]);
    expect(t).toEqual({ kind: "total", amount: 1110 });
  });
});

describe("the numeric boundary", () => {
  it("round-trips a four-decimal rate without drift", () => {
    for (const r of [2.5673, 12.5, 0.0001, 99_999.9999]) {
      expect(rateIn(rateOut(r))).toBe(r);
    }
  });

  it("treats a blank as absent, not as a rate of nought", () => {
    // Number("") is 0. A free quotation is not what a blank box means.
    expect(rateIn("")).toBeNull();
    expect(rateIn("   ")).toBeNull();
    expect(rateIn(null)).toBeNull();
    expect(rateIn("not a number")).toBeNull();
    expect(rateOut(Number.NaN)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */

describe("reading the typed form back", () => {
  function fd(pairs: [string, string][]) {
    const f = new FormData();
    for (const [k, v] of pairs) f.append(k, v);
    return f;
  }

  it("keeps each specification with its own item when a middle row was removed", () => {
    /*
     * THE BUG THIS DESIGN EXISTS TO AVOID.
     *
     * The screen lets somebody delete item 2 of 3. If the reader counted rows
     * from zero it would find items at 0 and 1 and read line 3's fields into
     * line 2's slot — so the carton's specification would print under the
     * label's name, on a document going to a customer. Driving off the
     * declared line numbers makes a gap a gap.
     */
    const form = fd([
      ["quoteDate", "2026-12-31"],
      ["itemLines", "1,3"],
      ["item.1.name", "Mono carton"],
      ["item.1.specs", "300 gsm FBB"],
      ["item.1.qtyRows", "0"],
      ["item.1.qty.0", "10,000"],
      ["item.1.rate.0", "2.5673"],
      /* Line 2's fields are still in the DOM-shaped payload and must be ignored. */
      ["item.2.name", "Deleted label"],
      ["item.2.specs", "should not appear anywhere"],
      ["item.2.qtyRows", "0"],
      ["item.2.qty.0", "999"],
      ["item.3.name", "Shipper box"],
      ["item.3.specs", "5 ply"],
      ["item.3.qtyRows", "0"],
      ["item.3.qty.0", "500"],
      ["item.3.rate.0", "41.0000"],
    ]);

    const parsed = quotationSchema.parse(readQuotationForm(form));
    expect(parsed.items.map((i) => i.lineNo)).toEqual([1, 3]);
    expect(parsed.items[0]!.itemName).toBe("Mono carton");
    expect(parsed.items[0]!.specifications).toBe("300 gsm FBB");
    expect(parsed.items[1]!.itemName).toBe("Shipper box");
    expect(parsed.items[1]!.specifications).toBe("5 ply");
    expect(JSON.stringify(parsed)).not.toContain("should not appear anywhere");
  });

  it("reads several quantities under one item", () => {
    const form = fd([
      ["quoteDate", "2026-12-31"],
      ["itemLines", "1"],
      ["item.1.name", "Mono carton"],
      ["item.1.qtyRows", "0,1,2"],
      ["item.1.qty.0", "5000"],
      ["item.1.rate.0", "13"],
      ["item.1.qty.1", "10000"],
      ["item.1.rate.1", "11.5"],
      ["item.1.qty.2", "20000"],
      ["item.1.rate.2", "10.25"],
    ]);
    const parsed = quotationSchema.parse(readQuotationForm(form));
    expect(parsed.items[0]!.quantities.map((q) => q.qty)).toEqual([5000, 10_000, 20_000]);
    expect(parsed.items[0]!.quantities.map((q) => q.ratePerUnit)).toEqual([13, 11.5, 10.25]);
  });

  it("strips the commas a person types into a quantity", () => {
    const form = fd([
      ["quoteDate", "2026-12-31"],
      ["itemLines", "1"],
      ["item.1.name", "Mono carton"],
      ["item.1.qtyRows", "0"],
      ["item.1.qty.0", " 1,50,000 "],
      ["item.1.rate.0", "2.1"],
    ]);
    // Indian grouping, as it is typed. Number("1,50,000") is NaN.
    const parsed = quotationSchema.parse(readQuotationForm(form));
    expect(parsed.items[0]!.quantities[0]!.qty).toBe(150_000);
  });

  it("treats a blank rate as not yet priced, never as free", () => {
    const form = fd([
      ["quoteDate", "2026-12-31"],
      ["itemLines", "1"],
      ["item.1.name", "Mono carton"],
      ["item.1.qtyRows", "0"],
      ["item.1.qty.0", "10000"],
      ["item.1.rate.0", ""],
    ]);
    /* Number("") is 0, and a zero rate on a quotation reads as free. */
    const parsed = quotationSchema.parse(readQuotationForm(form));
    expect(parsed.items[0]!.quantities[0]!.ratePerUnit).toBeUndefined();
  });

  it("refuses the same quantity twice on one item", () => {
    const form = fd([
      ["quoteDate", "2026-12-31"],
      ["itemLines", "1"],
      ["item.1.name", "Mono carton"],
      ["item.1.qtyRows", "0,1"],
      ["item.1.qty.0", "10000"],
      ["item.1.rate.0", "2.5"],
      ["item.1.qty.1", "10000"],
      ["item.1.rate.1", "2.9"],
    ]);
    const result = quotationSchema.safeParse(readQuotationForm(form));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/same quantity|twice|once/i);
  });

  it("refuses a quotation with no items at all", () => {
    const result = quotationSchema.safeParse(
      readQuotationForm(fd([["quoteDate", "2026-12-31"], ["itemLines", ""]])),
    );
    expect(result.success).toBe(false);
  });

  it("refuses an item with no name", () => {
    const form = fd([
      ["quoteDate", "2026-12-31"],
      ["itemLines", "1"],
      ["item.1.name", "   "],
      ["item.1.qtyRows", "0"],
      ["item.1.qty.0", "10000"],
    ]);
    const result = quotationSchema.safeParse(readQuotationForm(form));
    expect(result.success).toBe(false);
  });

  it("knows whether a client has been named", () => {
    expect(namesAClient({ clientId: "abc" })).toBe(true);
    expect(namesAClient({ clientName: "Someone" })).toBe(true);
    expect(namesAClient({ clientName: "   " })).toBe(false);
    expect(namesAClient({})).toBe(false);
  });
});
