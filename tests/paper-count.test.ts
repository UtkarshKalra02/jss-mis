import { describe, expect, it } from "vitest";

import {
  isManualBundle,
  paperCount,
  paperQuantityLine,
  paperQtyIn,
  paperQtyOut,
  paperWorking,
  partsLine,
  sheetsInBundle,
  SHEETS_PER_BUNDLE,
} from "@/modules/job-cards/paper";

/**
 * The paper detail arithmetic — decision J18.
 *
 * No database, no session, no browser, on F25's reasoning: this is the sum the
 * floor will check against a calculator, and the argument a year from now is
 * far easier to settle against a test than against a rendered form.
 */

describe("the trade's bundles", () => {
  it("holds the fixed sheet counts the godown deals in", () => {
    // These are trade facts, not settings. If one of them changes, it is
    // because somebody decided to change it, and this test should be the
    // thing that makes them say so out loud.
    expect(SHEETS_PER_BUNDLE.Packet).toBe(100);
    expect(SHEETS_PER_BUNDLE.Ream).toBe(500);
    expect(SHEETS_PER_BUNDLE.Gross).toBe(144);
  });
});

describe("paperCount", () => {
  it("multiplies bundles into parent sheets, then parts into press sheets", () => {
    // The worked example: 5 packets, cut in 2.
    const c = paperCount({ qty: 5, bundle: "Packet", parts: 2 });

    expect(c.parentSheets).toBe(500);
    expect(c.pressSheets).toBe(1000);
    expect(c.sheetsPerBundle).toBe(100);
  });

  it("treats a blank parts box as uncut rather than unknown", () => {
    // Most jobs are not cut at all, so both figures are the same number and
    // that is the honest answer, not a gap.
    for (const parts of [null, undefined, 1]) {
      const c = paperCount({ qty: 3, bundle: "Ream", parts });
      expect(c.parentSheets).toBe(1500);
      expect(c.pressSheets).toBe(1500);
    }
  });

  it("counts a gross as 144, not 100 and not 500", () => {
    const c = paperCount({ qty: 2, bundle: "Gross", parts: 3 });
    expect(c.parentSheets).toBe(288);
    expect(c.pressSheets).toBe(864);
  });

  it("computes nothing from a quantity with no bundle", () => {
    // 5 of what? The database refuses the same pair (job_card_paper_bundle_
    // required) and the form says so in words. Guessing a bundle here would
    // print a sheet count nobody chose.
    const c = paperCount({ qty: 5, bundle: null, parts: 2 });
    expect(c.parentSheets).toBeNull();
    expect(c.pressSheets).toBeNull();
  });

  it("reports the bundle size before a quantity is typed", () => {
    // So the dropdown can show its multiplier the moment it is chosen.
    const c = paperCount({ qty: null, bundle: "Ream", parts: null });
    expect(c.sheetsPerBundle).toBe(500);
    expect(c.parentSheets).toBeNull();
  });

  it("refuses to turn a typo into a press run of zero", () => {
    // Zero or negative parts is not "cut into nothing", it is a mistake. Fall
    // back to uncut rather than printing 0 sheets on the card the floor works
    // from. The check constraint refuses to store it either way.
    for (const parts of [0, -2]) {
      const c = paperCount({ qty: 4, bundle: "Packet", parts });
      expect(c.parentSheets).toBe(400);
      expect(c.pressSheets).toBe(400);
    }
  });

  it("computes nothing from a quantity of zero or less", () => {
    for (const qty of [0, -5]) {
      expect(paperCount({ qty, bundle: "Packet", parts: 2 }).parentSheets).toBeNull();
    }
  });
});

describe("how the figures explain themselves", () => {
  it("shows the working behind the parent-sheet total", () => {
    expect(paperWorking({ qty: 5, bundle: "Packet" })).toBe("5 packets × 100");
    expect(paperWorking({ qty: 1, bundle: "Ream" })).toBe("1 ream × 500");
  });

  it("says the quantity the way the godown says it", () => {
    expect(paperQuantityLine({ paperQty: 5, paperBundle: "Packet" })).toBe("5 packets");
    expect(paperQuantityLine({ paperQty: 1, paperBundle: "Gross" })).toBe("1 gross");

    // Gross does not pluralise. "2 grosss" reads as a bug in the system
    // rather than as a quantity.
    expect(paperQuantityLine({ paperQty: 2, paperBundle: "Gross" })).toBe("2 gross");
    expect(paperWorking({ qty: 2, bundle: "Gross" })).toBe("2 gross × 144");
    expect(paperQuantityLine({ paperQty: null, paperBundle: "Ream" })).toBeNull();
  });
});

describe("partsLine", () => {
  it("says uncut the same way whether parts is blank or one", () => {
    // The same fact. Two spellings of it on one card invites somebody to read
    // a difference into it that is not there.
    expect(partsLine(null)).toBe("1 (uncut)");
    expect(partsLine(undefined)).toBe("1 (uncut)");
    expect(partsLine(1)).toBe("1 (uncut)");
  });

  it("prints the count when the sheet really is cut", () => {
    expect(partsLine(2)).toBe("2");
    expect(partsLine(8)).toBe("8");
  });
});


/**
 * The manual bundle (V1).
 *
 * J18's fixed table stays exactly as it was — a Packet is still 100 sheets,
 * including on the fifty cards already entered — and a fourth bundle carries
 * its size on the row. Most of what matters here is that the two models never
 * mix: a fixed bundle ignores a typed size, and a manual one computes nothing
 * until it has one, rather than falling back to a guess.
 */
describe("a bundle whose size is typed in", () => {
  it("counts 5 bundles of 460", () => {
    const c = paperCount({ qty: 5, bundle: "Bundle", sheetsPerBundle: 460, parts: null });
    expect(c.sheetsPerBundle).toBe(460);
    expect(c.parentSheets).toBe(2300);
    expect(c.pressSheets).toBe(2300);
  });

  it("still cuts, like any other bundle", () => {
    const c = paperCount({ qty: 5, bundle: "Bundle", sheetsPerBundle: 460, parts: 2 });
    expect(c.parentSheets).toBe(2300);
    expect(c.pressSheets).toBe(4600);
  });

  it("knows nothing until the size is typed, and does not guess one", () => {
    for (const typed of [null, undefined, 0, -10]) {
      const c = paperCount({ qty: 5, bundle: "Bundle", sheetsPerBundle: typed, parts: null });
      expect(c.parentSheets).toBeNull();
      expect(c.pressSheets).toBeNull();
      expect(c.sheetsPerBundle).toBeNull();
    }
  });

  it("leaves the fixed bundles exactly as J18 set them", () => {
    expect(SHEETS_PER_BUNDLE.Packet).toBe(100);
    expect(SHEETS_PER_BUNDLE.Ream).toBe(500);
    expect(SHEETS_PER_BUNDLE.Gross).toBe(144);
    expect(SHEETS_PER_BUNDLE.Bundle).toBeNull();
  });

  it("ignores a typed size on a fixed bundle rather than letting it win", () => {
    // The database refuses to store this combination at all; if one ever
    // reaches the arithmetic, the table is still the answer.
    const c = paperCount({ qty: 5, bundle: "Packet", sheetsPerBundle: 460, parts: null });
    expect(c.sheetsPerBundle).toBe(100);
    expect(c.parentSheets).toBe(500);
  });

  it("shows its working with the typed size", () => {
    expect(paperWorking({ qty: 5, bundle: "Bundle", sheetsPerBundle: 460 })).toBe("5 bundles × 460");
    expect(paperWorking({ qty: 1, bundle: "Bundle", sheetsPerBundle: 460 })).toBe("1 bundle × 460");
    expect(paperWorking({ qty: 5, bundle: "Bundle", sheetsPerBundle: null })).toBeNull();
  });

  it("resolves the size from one place, whichever kind it is", () => {
    expect(sheetsInBundle("Ream", null)).toBe(500);
    expect(sheetsInBundle("Ream", 460)).toBe(500);
    expect(sheetsInBundle("Bundle", 460)).toBe(460);
    expect(sheetsInBundle("Bundle", null)).toBeNull();
    expect(sheetsInBundle(null, 460)).toBeNull();
  });

  it("knows which kind needs a typed size", () => {
    expect(isManualBundle("Bundle")).toBe(true);
    for (const b of ["Packet", "Ream", "Gross", null, undefined] as const) {
      expect(isManualBundle(b)).toBe(false);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Ups — section Y                                                            */
/* -------------------------------------------------------------------------- */

describe("pieces off the run", () => {
  /** 5 packets = 500 parent sheets; cut into 2 = 1,000 press sheets. */
  const base = { qty: 5, bundle: "Packet" as const, parts: 2 };

  it("multiplies press sheets by ups", () => {
    const c = paperCount({ ...base, ups: 4 });
    expect(c.parentSheets).toBe(500);
    expect(c.pressSheets).toBe(1_000);
    expect(c.pieces).toBe(4_000);
  });

  it("counts an uncut sheet the same way", () => {
    const c = paperCount({ qty: 1, bundle: "Ream", parts: null, ups: 6 });
    expect(c.pressSheets).toBe(500);
    expect(c.pieces).toBe(3_000);
  });

  /**
   * THE RULE THIS FEATURE TURNS ON. Absent ups is NOT single-up. Every card
   * entered before section Y has no ups, and defaulting them to 1 would make
   * the pieces figure a confident wrong answer on exactly the rows nobody has
   * checked — the committed_date rule (F8), and the same reason v_job_opening
   * reports NULL rather than false for an unrecorded confirmation (W1).
   */
  it("reports nothing when ups is unrecorded, rather than assuming one up", () => {
    for (const ups of [undefined, null]) {
      const c = paperCount({ ...base, ups });
      expect(c.pieces).toBeNull();
      // The two figures that never depended on ups are unaffected.
      expect(c.parentSheets).toBe(500);
      expect(c.pressSheets).toBe(1_000);
    }
  });

  it("treats zero and negative ups as a typo, not as a piece count", () => {
    for (const ups of [0, -3]) {
      expect(paperCount({ ...base, ups }).pieces).toBeNull();
    }
  });

  it("still reports nothing at all when the bundle is missing", () => {
    const c = paperCount({ qty: 5, bundle: null, parts: 2, ups: 4 });
    expect(c.parentSheets).toBeNull();
    expect(c.pressSheets).toBeNull();
    expect(c.pieces).toBeNull();
  });

  it("reports nothing for a manual bundle whose size nobody has typed (V1)", () => {
    const c = paperCount({ qty: 5, bundle: "Bundle", sheetsPerBundle: null, parts: 2, ups: 4 });
    expect(c.pieces).toBeNull();
  });

  it("works off a manual bundle's typed size", () => {
    const c = paperCount({ qty: 2, bundle: "Bundle", sheetsPerBundle: 460, parts: 1, ups: 3 });
    expect(c.parentSheets).toBe(920);
    expect(c.pressSheets).toBe(920);
    expect(c.pieces).toBe(2_760);
  });

  it("reports nothing when the quantity is missing, even with ups typed", () => {
    const c = paperCount({ qty: null, bundle: "Packet", parts: 2, ups: 4 });
    expect(c.pieces).toBeNull();
    expect(c.sheetsPerBundle).toBe(100);
  });
});

/* -------------------------------------------------------------------------- */
/* Half and quarter bundles — 31 Dec 2026                                      */
/*                                                                             */
/* Utkarsh: "Add something like we can use .5 paper units as well in the job    */
/* card." The quantity became numeric(12,2) in 0068 because an integer column   */
/* does not REFUSE a fraction, it rounds one — 2.5 became 3 on the dev branch,  */
/* which is 500 sheets out of nothing in the figure the godown issues against.  */
/* -------------------------------------------------------------------------- */

describe("half and quarter bundles", () => {
  it("counts a half of each fixed bundle exactly", () => {
    // Every fixed bundle size divides cleanly by a quarter, so none of these
    // needs rounding at all — which is the reason quarters were the step
    // chosen rather than arbitrary decimals.
    expect(paperCount({ qty: 2.5, bundle: "Packet", parts: null }).parentSheets).toBe(250);
    expect(paperCount({ qty: 2.5, bundle: "Ream", parts: null }).parentSheets).toBe(1250);
    expect(paperCount({ qty: 2.5, bundle: "Gross", parts: null }).parentSheets).toBe(360);

    expect(paperCount({ qty: 0.5, bundle: "Ream", parts: null }).parentSheets).toBe(250);
    expect(paperCount({ qty: 0.25, bundle: "Ream", parts: null }).parentSheets).toBe(125);
    expect(paperCount({ qty: 0.75, bundle: "Packet", parts: null }).parentSheets).toBe(75);
    expect(paperCount({ qty: 0.25, bundle: "Gross", parts: null }).parentSheets).toBe(36);
  });

  it("carries the fraction through parts and ups", () => {
    const c = paperCount({ qty: 2.5, bundle: "Ream", parts: 2, ups: 4 });
    expect(c.parentSheets).toBe(1250);
    expect(c.pressSheets).toBe(2500);
    expect(c.pieces).toBe(10_000);
  });

  it("floors a fraction that lands between two sheets", () => {
    /*
     * The only way to a fractional sheet count: a MANUAL bundle of an odd
     * size. 2.5 × 7 is 17.5, and there is no half of a sheet to hand over —
     * printing "17.5 sheets" on a card at the press is not a number anybody
     * can act on. Down rather than nearest, because rounding up invents a
     * sheet that is not in the godown.
     */
    expect(paperCount({ qty: 2.5, bundle: "Bundle", sheetsPerBundle: 7, parts: null }).parentSheets).toBe(17);
    expect(paperCount({ qty: 0.5, bundle: "Bundle", sheetsPerBundle: 9, parts: null }).parentSheets).toBe(4);

    // And the floor does not disturb a case that was already whole — which is
    // what makes it safe on every card that existed before 0068.
    expect(paperCount({ qty: 3, bundle: "Bundle", sheetsPerBundle: 7, parts: null }).parentSheets).toBe(21);
    expect(paperCount({ qty: 2.5, bundle: "Bundle", sheetsPerBundle: 8, parts: null }).parentSheets).toBe(20);
  });

  it("says a fractional quantity the way the godown says it", () => {
    expect(paperQuantityLine({ paperQty: 2.5, paperBundle: "Ream" })).toBe("2.5 reams");
    expect(paperQuantityLine({ paperQty: 0.5, paperBundle: "Packet" })).toBe("0.5 packets");
    // Gross still does not pluralise, fraction or not.
    expect(paperQuantityLine({ paperQty: 1.5, paperBundle: "Gross" })).toBe("1.5 gross");
    expect(paperWorking({ qty: 2.5, bundle: "Ream" })).toBe("2.5 reams × 500");
  });
});

describe("the numeric boundary", () => {
  it("turns a stored numeric string into a number, and back", () => {
    // The driver hands a numeric back as "2.50". One conversion in each
    // direction, so there is a single answer to what shape a paper quantity
    // is at each side of the database.
    expect(paperQtyIn("2.50")).toBe(2.5);
    expect(paperQtyIn("5.00")).toBe(5);
    expect(paperQtyIn("0.25")).toBe(0.25);
    expect(paperQtyIn(null)).toBeNull();
    expect(paperQtyIn(undefined)).toBeNull();

    expect(paperQtyOut(2.5)).toBe("2.50");
    expect(paperQtyOut(5)).toBe("5.00");
    expect(paperQtyOut(null)).toBeNull();
  });

  it("refuses to hand NaN downstream", () => {
    /*
     * NaN would not stop anywhere: it would multiply through every figure in
     * paperCount and print "NaN sheets" on a card at the press. Null at the
     * boundary is the only place it can be caught once.
     */
    expect(paperQtyIn("not a number")).toBeNull();
    expect(paperQtyIn("")).toBeNull();
    expect(paperQtyOut(Number.NaN)).toBeNull();
    expect(paperQtyOut(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("round-trips a half without drift", () => {
    for (const q of [0.25, 0.5, 0.75, 1, 2.5, 17.25, 9_999_999]) {
      expect(paperQtyIn(paperQtyOut(q))).toBe(q);
    }
  });
});
