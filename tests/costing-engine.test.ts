import { describe, expect, it } from "vitest";

import { computeCosting, sellingPrice, type CostingInput } from "@/modules/costing/engine";
import {
  RULEBOOK_RATES,
  costingPieces,
  costingQuantity,
  money,
  type CostingRateEntries,
} from "@/modules/costing/rates";

/**
 * The costing engine — section DD.
 *
 * EVERY WORKED EXAMPLE IN THE RULEBOOK IS A TEST HERE. Utkarsh's costing
 * document of 5 Dec 2026 states its formulas and then works most of them
 * through on a 28″ × 40″ sheet at 4,000 sheets. Those numbers are the
 * specification — ₹11,380.65 for 500 sheets of 350 gsm at ₹90, ₹25,600 of
 * silver lamination, ₹4,000 of lock pasting — and if this file ever disagrees
 * with one of them, the engine is wrong, not the rulebook.
 *
 * Which is the point of testing it this way round. A costing is an argument
 * about money that somebody will have months later with a calculator, and the
 * rulebook's examples are the only independent check that exists.
 */

const SHEET = { sheetLengthIn: 28, sheetWidthIn: 40, gsm: 350 };

/*
 * THE PART, SET EQUAL TO THE SHEET, ONE TO A SHEET. Worth stating because it
 * looks like a fudge and is the opposite.
 *
 * Since DD14 there are three sizes and the coatings divide the PART's area,
 * with every per-1,000 rate charged per part. The rulebook's worked examples
 * predate all of that and assume the job runs on the whole sheet — which is
 * exactly `partsPerSheet: 1` with the part equal to the sheet. So this is not
 * a contrivance to keep old numbers passing; it is the identity case of the new
 * model, and that the rulebook's figures fall out of it unchanged is the
 * evidence DD14 did not break the arithmetic.
 *
 * The tests under "parts" below pin the change itself: cutting a sheet moves
 * printing, the coatings, die cutting and pasting, and ups counts per part.
 */
const PART_AS_SHEET = { partLengthIn: 28, partWidthIn: 40, partsPerSheet: 1 };

/** Everything confirmed as nil, so a test can add back only what it is about. */
const NOTHING_PENDING = {
  dieCharge: 0,
  labour: 0,
  freight: 0,
} satisfies Partial<CostingInput>;

/**
 * The rulebook's own figures, which is what these tests are checking the
 * arithmetic against. NOT what a real costing is given — since DD10 a costing
 * carries only the rates somebody typed, and the `rates: {}` cases at the
 * bottom of this file are the tests for that.
 */
function cost(over: Partial<CostingInput>) {
  return computeCosting(
    { ...SHEET, ...PART_AS_SHEET, actualSheets: 4000, ...NOTHING_PENDING, ...over } as CostingInput,
    RULEBOOK_RATES,
  );
}

/** The same job, with a chosen subset of the rates available. */
function costWith(rates: CostingRateEntries, over: Partial<CostingInput>) {
  return computeCosting(
    { ...SHEET, ...PART_AS_SHEET, actualSheets: 4000, ...NOTHING_PENDING, ...over } as CostingInput,
    rates,
  );
}

/** One line's amount, by component name. */
function line(result: ReturnType<typeof cost>, component: string): number {
  const found = result.lines.find((l) => l.component === component);
  if (!found) throw new Error(`no line "${component}" — got ${result.lines.map((l) => l.component).join(", ")}`);
  return found.amount;
}

/* -------------------------------------------------------------------------- */
/* 1. Quantity rounding — the rule the rest of the sheet depends on           */
/* -------------------------------------------------------------------------- */

describe("the quantity rounding table", () => {
  it("costs the actual quantity up to 3,300", () => {
    expect(costingQuantity(1)).toBe(1);
    expect(costingQuantity(2750)).toBe(2750);
    expect(costingQuantity(3300)).toBe(3300);
  });

  it("costs 3,301–4,000 as 4,000", () => {
    expect(costingQuantity(3301)).toBe(4000);
    expect(costingQuantity(3500)).toBe(4000); // the rulebook's own example
    expect(costingQuantity(4000)).toBe(4000);
  });

  it("rounds above 4,000 up to the next whole thousand", () => {
    expect(costingQuantity(4001)).toBe(5000);
    expect(costingQuantity(5001)).toBe(6000);
    expect(costingQuantity(6001)).toBe(7000);
  });

  it("leaves exact multiples alone", () => {
    expect(costingQuantity(5000)).toBe(5000);
    expect(costingQuantity(6000)).toBe(6000);
    expect(costingQuantity(7000)).toBe(7000);
  });

  it("keeps going past the end of the printed table", () => {
    // The table stops at 7,000. The RULE does not, and the rule is what is
    // implemented: anything above 4,000 goes up to the next slab.
    expect(costingQuantity(7001)).toBe(8000);
    expect(costingQuantity(23_400)).toBe(24_000);
  });

  it("turns costing sheets into finished pieces through ups", () => {
    expect(costingPieces(4000, 4)).toBe(16_000);
  });
});

/* -------------------------------------------------------------------------- */
/* 2. The rulebook's worked examples, one by one                              */
/* -------------------------------------------------------------------------- */

describe("paper", () => {
  it("matches the rulebook: 28 × 40, 350 gsm, ₹90, 4,000 sheets", () => {
    const r = cost({ paperRate: 90 });
    // L × W × GSM × rate ÷ 3100 = ₹11,380.65 for 500 sheets; × 8 for 4,000.
    expect(line(r, "Paper")).toBeCloseTo(91_045.16, 2);
    // And the basis says where the 500 came from, for whoever re-checks it.
    expect(r.lines[0]!.basis).toContain("÷ 3100");
    expect(r.lines[0]!.basis).toContain("per 500 sheets");
  });

  it("scales from the 500-sheet base, not from a rounded one", () => {
    // Rounding the base first gives ₹91,045.20 — twopence out, and wrong.
    const r = cost({ paperRate: 90 });
    expect(line(r, "Paper")).not.toBeCloseTo(91_045.2, 2);
  });

  it("refuses to cost paper at all without a rate", () => {
    const r = cost({});
    expect(r.lines.some((l) => l.component === "Paper")).toBe(false);
    expect(r.missing.join(" ")).toContain("Paper rate");
  });
});

describe("printing and plates", () => {
  it("costs LED/UV at ₹3,000 per 1,000 — ₹12,000 at 4,000 sheets", () => {
    const r = cost({ printingType: "LED/UV" });
    expect(line(r, "Printing (LED/UV)")).toBe(12_000);
  });

  it("costs normal printing at ₹1,000 per 1,000", () => {
    const r = cost({ printingType: "Normal" });
    expect(line(r, "Printing (Normal)")).toBe(4000);
  });

  it("charges one plate per colour, at the rate for its type", () => {
    expect(line(cost({ colours: { Normal: 4 } }), "Plates (Normal)")).toBe(1000);
    expect(line(cost({ colours: { "Metallic/UV": 5 } }), "Plates (Metallic/UV)")).toBe(1750);
  });

  /*
   * ONE SPECIAL CATEGORY, NOT TWO. Utkarsh: "Metallic/UV/LED is the same
   * thing." The rulebook had already given metallic and UV ₹350 each, so this
   * assertion would have held before the merge too — what the merge removes is
   * the chance of splitting six colours across two boxes and reading the sheet
   * as though they were different processes.
   */
  it("prices metallic, UV and LED the same, because they are one thing", () => {
    const six = line(cost({ colours: { "Metallic/UV": 6 } }), "Plates (Metallic/UV)");
    expect(six).toBe(2100);
    expect(six).toBe(6 * RULEBOOK_RATES.platingMetallicUv);
  });

  it("counts each plate category separately on a mixed job", () => {
    const r = cost({ colours: { Normal: 4, "Metallic/UV": 1 } });
    expect(line(r, "Plates (Normal)")).toBe(1000);
    expect(line(r, "Plates (Metallic/UV)")).toBe(350);
    // The metallic rate REPLACES the normal one for that colour; it is not
    // ₹250 + ₹350. Five colours this way are ₹1,350, never ₹1,600.
    expect(line(r, "Plates (Normal)") + line(r, "Plates (Metallic/UV)")).toBe(1350);
  });
});

describe("the area processes, and the three UVs that are not each other", () => {
  // The rulebook's figures, reproduced on the identity case — one part to a
  // sheet, the part being the sheet. See PART_AS_SHEET at the top, and "the
  // part" below for the change itself.
  it("silver lamination: 28 × 40 ÷ 175 = ₹6.40 a sheet, ₹25,600 at 4,000", () => {
    const r = cost({ lamination: "Silver" });
    expect(line(r, "Lamination (Silver)")).toBe(25_600);
    expect(r.lines.find((l) => l.component === "Lamination (Silver)")!.basis).toContain("₹6.40");
  });

  it("matte and gloss divide by 300, thermal by 150", () => {
    expect(line(cost({ lamination: "Matte" }), "Lamination (Matte)")).toBeCloseTo(14_933.33, 2);
    expect(line(cost({ lamination: "Gloss" }), "Lamination (Gloss)")).toBeCloseTo(14_933.33, 2);
    expect(line(cost({ lamination: "Thermal Matte" }), "Lamination (Thermal Matte)")).toBeCloseTo(
      29_866.67,
      2,
    );
  });

  it("hybrid UV follows SILVER's divisor of 175, not Full UV's 400", () => {
    const r = cost({ hybridUv: true });
    expect(line(r, "Hybrid UV")).toBe(25_600);
    // If this ever equals the Full UV figure, the two have been confused.
    expect(line(r, "Hybrid UV")).not.toBe(11_200);
  });

  it("full UV divides by 400: ₹2.80 a sheet, ₹11,200 at 4,000", () => {
    expect(line(cost({ fullUv: true }), "Full UV")).toBe(11_200);
  });

  it("varnish divides by 1,000: ₹1.12 a sheet, ₹4,480 at 4,000", () => {
    expect(line(cost({ varnish: true }), "Varnish")).toBe(4480);
  });

  it("spot UV is ₹1.25 a sheet plus the ₹1,000 frame when confirmed", () => {
    const r = cost({ spotUv: true, spotUvFrame: true });
    expect(line(r, "Spot UV")).toBe(5000);
    expect(line(r, "Spot UV frame")).toBe(1000);
    expect(line(r, "Spot UV") + line(r, "Spot UV frame")).toBe(6000);
  });

  it("asks about the spot UV frame rather than assuming it", () => {
    const r = cost({ spotUv: true });
    expect(r.lines.some((l) => l.component === "Spot UV frame")).toBe(false);
    expect(r.unresolved.join(" ")).toContain("frame");
  });
});

/* -------------------------------------------------------------------------- */
/* Parts — DD14                                                                */
/* -------------------------------------------------------------------------- */

describe("the part, which is what the press actually runs", () => {
  /** The 28″ × 40″ sheet cut four ways, 2 cartons to a part. */
  const CUT = { partLengthIn: 14, partWidthIn: 20, partsPerSheet: 4 };

  const cut = (over: Partial<CostingInput>) =>
    computeCosting(
      { ...SHEET, ...CUT, actualSheets: 4000, ...NOTHING_PENDING, ...over } as CostingInput,
      RULEBOOK_RATES,
    );

  it("runs the press once per part, so cutting a sheet four ways costs four times", () => {
    // 4,000 sheets x 4 = 16,000 parts through the press, at ₹1,000 a thousand.
    const r = cut({ printingType: "Normal" });
    expect(line(r, "Printing (Normal)")).toBe(16_000);
    expect(line(cost({ printingType: "Normal" }), "Printing (Normal)")).toBe(4000);
  });

  it("shows its working, so the x4 is on the sheet rather than implied", () => {
    const r = cut({ printingType: "Normal" });
    const basis = r.lines.find((l) => l.component === "Printing (Normal)")!.basis;
    expect(basis).toContain("4,000 sheets × 4 parts = 16,000");
  });

  it("coats the part's area, not the sheet's, and once per part", () => {
    // 14 x 20 = 280 sq in ÷ 175 = ₹1.60 a part x 16,000 = ₹25,600 — the same
    // total as the uncut sheet, which is the arithmetic being self-consistent:
    // four parts of a quarter the area cost what one whole sheet costs.
    const r = cut({ lamination: "Silver" });
    expect(line(r, "Lamination (Silver)")).toBe(25_600);
    expect(r.lines.find((l) => l.component === "Lamination (Silver)")!.basis).toContain(
      "part 14″ × 20″",
    );
  });

  it("counts ups PER PART, which is the half of it that costs money", () => {
    // 4,000 sheets x 4 parts x 2 ups = 32,000 cartons. Read as pieces per
    // sheet it would be 8,000 — a factor of four, and the factor lands on lock
    // pasting and on cost per piece.
    const r = cut({ ups: 2 });
    expect(r.costingPieces).toBe(32_000);
    expect(costingPieces(costingQuantity(4000) * 4, 2)).toBe(32_000);
  });

  it("charges lock pasting on those pieces", () => {
    // ₹250 per 1,000 finished pieces x 32,000.
    const r = cut({ ups: 2, pasting: "Lock" });
    expect(line(r, "Lock pasting")).toBe(8000);
  });

  it("die cuts, embosses and side pastes per part", () => {
    expect(line(cut({ dieCutting: true }), "Die cutting")).toBe(4800);
    expect(line(cut({ embossing: true }), "Embossing")).toBe(4800);
    expect(line(cut({ pasting: "Side" }), "Side pasting")).toBe(1600);
  });

  it("leaves paper on the full sheet, which is what is bought", () => {
    // The rulebook's ₹11,380.65 per 500 sheets, scaled to 4,000 — unmoved by
    // how the sheet is cut up afterwards.
    expect(line(cut({ paperRate: 90 }), "Paper")).toBeCloseTo(91_045.16, 2);
  });

  it("treats one part to a sheet as the identity, whatever else is on the job", () => {
    const over: Partial<CostingInput> = {
      printingType: "Normal",
      lamination: "Silver",
      dieCutting: true,
      ups: 2,
      paperRate: 90,
    };
    const one = computeCosting(
      { ...SHEET, ...PART_AS_SHEET, actualSheets: 4000, ...NOTHING_PENDING, ...over } as CostingInput,
      RULEBOOK_RATES,
    );
    const absent = computeCosting(
      {
        ...SHEET,
        partLengthIn: 28,
        partWidthIn: 40,
        actualSheets: 4000,
        ...NOTHING_PENDING,
        ...over,
      } as CostingInput,
      RULEBOOK_RATES,
    );
    // Omitting partsPerSheet entirely must mean 1, not 0 — zero parts would
    // make every per-part head free and the total would look plausible.
    expect(absent.total).toBe(one.total);
    expect(absent.total).toBeGreaterThan(0);
  });

  it("never multiplies a per-piece charge by the parts twice over", () => {
    // Lock pasting is per piece and pieces already include the parts. If the
    // engine applied parts again it would be 4x this.
    const r = cut({ ups: 2, pasting: "Lock" });
    expect(line(r, "Lock pasting")).toBe((250 * 32_000) / 1000);
  });

  /*
   * THE FAILURE THIS GUARDS, unchanged in shape from DD12 and now about the
   * part: a coating costed on a missing size would come out at ₹0.00 and read
   * as a confirmed answer, which is the single thing this engine exists to
   * refuse.
   */
  it("refuses to cost a coating with no part size, and says so once", () => {
    const r = computeCosting(
      {
        ...SHEET,
        actualSheets: 4000,
        ...NOTHING_PENDING,
        lamination: "Silver",
        hybridUv: true,
        fullUv: true,
      } as CostingInput,
      RULEBOOK_RATES,
    );
    expect(r.lines.map((l) => l.component)).not.toContain("Lamination (Silver)");
    expect(r.lines.map((l) => l.component)).not.toContain("Hybrid UV");
    expect(r.lines.map((l) => l.component)).not.toContain("Full UV");

    const asks = r.missing.filter((m) => m.startsWith("Part size"));
    expect(asks).toHaveLength(1);
    expect(asks[0]).toContain("not on the full sheet");
  });

  it("never asks for it on a job with no coating", () => {
    const r = computeCosting(
      { ...SHEET, actualSheets: 4000, ...NOTHING_PENDING, printingType: "Normal" } as CostingInput,
      RULEBOOK_RATES,
    );
    expect(r.missing.some((m) => m.startsWith("Part size"))).toBe(false);
  });

  it("treats one dimension alone as no size, rather than squaring the one it has", () => {
    const r = computeCosting(
      { ...SHEET, partLengthIn: 14, actualSheets: 4000, ...NOTHING_PENDING, fullUv: true } as CostingInput,
      RULEBOOK_RATES,
    );
    expect(r.lines.map((l) => l.component)).not.toContain("Full UV");
    expect(r.missing.some((m) => m.startsWith("Part size"))).toBe(true);
  });

  it("costs the carton's size at nothing at all — it is specification only", () => {
    const withCarton = cut({ lamination: "Silver", jobLengthIn: 10, jobWidthIn: 8 } as Partial<CostingInput>);
    const without = cut({ lamination: "Silver" });
    expect(withCarton.total).toBe(without.total);
  });
});

describe("varnish and lamination are mutually exclusive", () => {
  it("costs NEITHER when both are asked for, and says so", () => {
    const r = cost({ varnish: true, lamination: "Silver" });
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toContain("one or the other");
    expect(r.lines.some((l) => l.component.startsWith("Lamination"))).toBe(false);
    expect(r.lines.some((l) => l.component === "Varnish")).toBe(false);
  });

  it("does not treat hybrid UV as the thing varnish conflicts with", () => {
    // Hybrid UV sits on top of a laminate; it is not an alternative to it.
    const r = cost({ lamination: "Silver", hybridUv: true });
    expect(r.conflicts).toEqual([]);
    expect(line(r, "Lamination (Silver)")).toBe(25_600);
    expect(line(r, "Hybrid UV")).toBe(25_600);
  });
});

describe("die, die cutting and embossing", () => {
  it("costs die cutting at ₹300 per 1,000 — ₹1,200 at 4,000", () => {
    expect(line(cost({ dieCutting: true }), "Die cutting")).toBe(1200);
  });

  it("never picks a die charge out of the ₹1,500–₹2,500 range", () => {
    const r = computeCosting(
      { ...SHEET, actualSheets: 4000, labour: 0, freight: 0 } as CostingInput,
      RULEBOOK_RATES,
    );
    expect(r.lines.some((l) => l.component === "Die")).toBe(false);
    expect(r.unresolved.join(" ")).toContain("Die charge");
  });

  it("takes ₹0 as a real answer — an existing die costs nothing", () => {
    const r = cost({ dieCharge: 0 });
    expect(line(r, "Die")).toBe(0);
    expect(r.unresolved.join(" ")).not.toContain("Die charge");
  });

  it("costs embossing at ₹300 per 1,000, plus ₹1,500 a polymer: ₹2,700", () => {
    const r = cost({ embossing: true, embossingPolymers: 1 });
    expect(line(r, "Embossing")).toBe(1200);
    expect(line(r, "Embossing polymer")).toBe(1500);
    expect(line(r, "Embossing") + line(r, "Embossing polymer")).toBe(2700);
  });
});

describe("foiling, in its three separate components", () => {
  it("shows area, running and block as three lines", () => {
    const r = cost({
      foiling: true,
      foilAreaLengthIn: 4,
      foilAreaWidthIn: 3,
      foilBlockCharge: 1500,
    });
    expect(line(r, "Foiling (area)")).toBe(30); // 4 × 3 × 2.5
    expect(line(r, "Foiling (running)")).toBe(6000); // ₹1.50 × 4,000
    expect(line(r, "Foiling (block)")).toBe(1500);
  });

  it("will not assume the foiled area is the whole sheet", () => {
    const r = cost({ foiling: true, foilBlockCharge: 1500 });
    expect(r.lines.some((l) => l.component === "Foiling (area)")).toBe(false);
    expect(r.missing.join(" ")).toContain("Foiling area dimensions");
  });

  it("runs on the foiled sheets when fewer than the whole job", () => {
    const r = cost({
      foiling: true,
      foilAreaLengthIn: 2,
      foilAreaWidthIn: 2,
      foiledSheets: 1000,
      foilBlockCharge: 2000,
    });
    expect(line(r, "Foiling (running)")).toBe(1500);
  });

  it("leaves the block charge unresolved rather than taking the middle of the range", () => {
    const r = cost({ foiling: true, foilAreaLengthIn: 2, foilAreaWidthIn: 2 });
    expect(r.lines.some((l) => l.component === "Foiling (block)")).toBe(false);
    expect(r.unresolved.join(" ")).toContain("block charge");
  });
});

/* -------------------------------------------------------------------------- */
/* 3. The pasting rule — per sheet versus per finished piece                   */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* The working shown must produce the amount shown                            */
/* -------------------------------------------------------------------------- */

/**
 * THE FIRST COSTING ANYBODY ACTUALLY LOOKED AT, 5 Dec 2026.
 *
 * A 25″ × 30″ sheet at 380 gsm, cut into two 25″ × 15″ parts, one carton to a
 * part, 1,100 sheets. It was audited by eye against the rulebook and reported
 * as the engine "mixing up sheets, parts, ups and finished pieces" — three of
 * the four findings traced back to this screen.
 *
 * TWO OF THEM WERE NOT THE ENGINE. Printing came out at ₹4,400 and die cutting
 * at ₹1,320 because the rates TYPED on that costing were ₹2,000 and ₹600
 * against master figures of ₹1,000 and ₹300 — both exactly double, both
 * faithfully used. That is what the deviation warning is for, and it is tested
 * in costing-form.
 *
 * THE THIRD ONE WAS REAL, and it is what this block pins: lock pasting printed
 * its own working as `(1,100 sheets × 1 ups)` beside 2,200 pieces. The × 2
 * parts was missing, so the only line on the sheet that showed its derivation
 * showed one that did not produce its own number — and a breakdown nobody can
 * check by hand is the one thing this screen exists to provide.
 */
const AUDITED = {
  sheetLengthIn: 25,
  sheetWidthIn: 30,
  gsm: 380,
  paperRate: 90,
  partLengthIn: 25,
  partWidthIn: 15,
  partsPerSheet: 2,
  actualSheets: 1100,
  ups: 1,
  quotedQty: 2000,
  printingType: "Normal",
  colours: { Normal: 4, "Metallic/UV": 0 },
  lamination: "Gloss",
  dieCutting: true,
  dieCharge: 1500,
  pasting: "Lock",
  labour: 0,
  freight: 1000,
} satisfies Partial<CostingInput>;

function audited() {
  return computeCosting(AUDITED as CostingInput, RULEBOOK_RATES);
}

describe("the working shown beside an amount", () => {
  it("spells out every link from sheets to pieces, not sheets × ups", () => {
    const basis = audited().lines.find((l) => l.component === "Lock pasting")!.basis;

    // The chain in full: 1,100 × 2 × 1 = 2,200. Somebody with a calculator
    // must be able to get from the left of this string to the right of it.
    expect(basis).toContain("1,100 sheets × 2 parts × 1 ups");
    expect(basis).toContain("2,200 pieces");
    // The old string, which claimed 1,100 × 1 beside 2,200.
    expect(basis).not.toContain("(1,100 sheets × 1 ups)");
  });

  it("gets the amount right as well, so the string is not the only fix", () => {
    const r = audited();
    expect(r.costingPieces).toBe(2200);
    // ₹250 per 1,000 finished pieces × 2,200.
    expect(line(r, "Lock pasting")).toBe(550);
    // Cost per piece divides by GOOD pieces — 2,000, not the 2,200 that ran.
    expect(r.costPerPiece).toBe(money(r.total / 2000));
    expect(r.costPerPiece).not.toBe(money(r.total / 2200));
  });

  it("holds at the rulebook rates the audit said were right", () => {
    const r = audited();
    // The two the audit flagged. ₹1,000 and ₹300 per 1,000 PARTS — 2,200 of
    // them, not 1,100: DD14, confirmed again on 5 Dec 2026.
    expect(line(r, "Printing (Normal)")).toBe(2200);
    expect(line(r, "Die cutting")).toBe(660);
    // And the ones it confirmed, which must not have moved.
    expect(line(r, "Paper")).toBeCloseTo(18203.23, 2);
    expect(line(r, "Plates (Normal)")).toBe(1000);
    expect(line(r, "Lamination (Gloss)")).toBe(2750);
  });

  it("asks for ups in the unit ups is actually in", () => {
    const r = computeCosting({ ...AUDITED, ups: undefined } as CostingInput, RULEBOOK_RATES);
    // "pieces per sheet" was the wording DD14 made wrong, and wrong by a
    // factor of partsPerSheet in the one place a person reads the unit.
    expect(r.missing.join(" ")).toContain("per PART");
    expect(r.missing.join(" ")).not.toContain("UPS — pieces per sheet");
  });
});

describe("folding and pasting", () => {
  it("side pasting is ₹100 per 1,000 SHEETS — ₹400 at 4,000", () => {
    expect(line(cost({ pasting: "Side" }), "Side pasting")).toBe(400);
  });

  it("lock pasting is ₹250 per 1,000 PIECES — ₹4,000 at 4,000 sheets × 4 ups", () => {
    const r = cost({ pasting: "Lock", ups: 4 });
    expect(line(r, "Lock pasting")).toBe(4000);
    // Never ₹250 per 1,000 sheets, which would be ₹1,000 — out by the ups.
    expect(line(r, "Lock pasting")).not.toBe(1000);
    expect(r.lines.find((l) => l.component === "Lock pasting")!.basis).toContain("PIECES");
  });

  it("refuses lock pasting without ups instead of costing it per sheet", () => {
    const r = cost({ pasting: "Lock" });
    expect(r.lines.some((l) => l.component === "Lock pasting")).toBe(false);
    expect(r.missing.join(" ")).toContain("lock pasting is charged per 1,000 FINISHED PIECES");
  });

  it("asks for the manual pasting charge, which has no rate", () => {
    const r = cost({ pasting: "Manual" });
    expect(r.unresolved.join(" ")).toContain("Manual pasting");
    expect(line(cost({ pasting: "Manual", manualPastingCharge: 3000 }), "Manual pasting")).toBe(3000);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. The safeguards: undefined is a question, zero is an answer               */
/* -------------------------------------------------------------------------- */

describe("what it asks for rather than inventing", () => {
  it("asks for labour and freight, and takes nil as confirmed", () => {
    const bare = computeCosting(
      { ...SHEET, actualSheets: 4000 } as CostingInput,
      RULEBOOK_RATES,
    );
    expect(bare.unresolved.join(" ")).toContain("Labour");
    expect(bare.unresolved.join(" ")).toContain("Freight");

    const nil = cost({});
    expect(line(nil, "Labour")).toBe(0);
    expect(line(nil, "Freight and forwarding")).toBe(0);
  });

  it("says packing is inside freight, so nobody adds it twice", () => {
    const r = cost({ freight: 5000 });
    expect(r.lines.find((l) => l.component === "Freight and forwarding")!.basis).toContain(
      "packing included",
    );
  });

  it("leaves PVC off the sheet entirely until it is confirmed", () => {
    expect(cost({}).lines.some((l) => l.component === "PVC")).toBe(false);
    expect(line(cost({ pvc: 2400 }), "PVC")).toBe(2400);
  });

  /* ------------------------------------------------------------------ */
  /* HSL coating and primer — 31 Dec 2026                                  */
  /*                                                                       */
  /* "Add HSL Coating and Primer cost as well (optional) in costing which   */
  /* will be added manually." Built on the PVC pattern deliberately: both   */
  /* are amounts with no rate behind them, so silence means the job has     */
  /* none and neither may nag on a costing it has nothing to do with.       */
  /* ------------------------------------------------------------------ */

  it("leaves HSL coating and primer off the sheet entirely until they are typed", () => {
    const bare = cost({});
    expect(bare.lines.some((l) => l.component === "HSL coating")).toBe(false);
    expect(bare.lines.some((l) => l.component === "Primer")).toBe(false);

    expect(line(cost({ hslCoating: 1850 }), "HSL coating")).toBe(1850);
    expect(line(cost({ primer: 640 }), "Primer")).toBe(640);
  });

  it("never asks for either of them, the way it asks for labour and freight", () => {
    /*
     * The asymmetry IS the feature. Labour and freight are on every job, so
     * silence about them is a question. A coating on a minority of jobs would
     * put two dead questions on every costing, and noise in that list is what
     * makes people stop reading it — which is how a real unresolved head gets
     * missed.
     */
    // labour and freight back to UNANSWERED. The shared fixture confirms them
    // as nil so that other tests can ignore them, which means `cost({})` has
    // an empty unresolved list — the contrast this test is about only exists
    // once they are genuinely unanswered again.
    const r = cost({ labour: undefined, freight: undefined });
    expect(r.unresolved.join(" ")).toContain("Labour");
    expect(r.unresolved.join(" ")).toContain("Freight");
    expect(r.unresolved.join(" ")).not.toContain("HSL");
    expect(r.unresolved.join(" ")).not.toContain("Primer");
    expect(r.missing.join(" ")).not.toContain("HSL");
    expect(r.missing.join(" ")).not.toContain("Primer");
  });

  it("treats a typed zero as an answer, not as silence", () => {
    const r = cost({ hslCoating: 0, primer: 0 });
    expect(line(r, "HSL coating")).toBe(0);
    expect(line(r, "Primer")).toBe(0);
    expect(r.lines.find((l) => l.component === "HSL coating")!.basis).toContain("nil");
    expect(r.lines.find((l) => l.component === "Primer")!.basis).toContain("nil");
  });

  it("adds both into the total, and nothing else changes", () => {
    const before = cost({ labour: 0, freight: 0 });
    const after = cost({ labour: 0, freight: 0, hslCoating: 1850, primer: 640 });
    expect(after.total - before.total).toBeCloseTo(2490, 2);
  });

  it("puts them with the surface work, not after freight", () => {
    /*
     * Order is not cosmetic here: these lines are read off a printed
     * breakdown by somebody checking a quotation against how the job is
     * actually made. A coating listed after freight and forwarding reads as
     * an afterthought nobody can place.
     */
    const r = cost({ labour: 0, freight: 0, hslCoating: 1850, primer: 640, varnish: true });
    const at = (c: string) => r.lines.findIndex((l) => l.component === c);
    expect(at("HSL coating")).toBeGreaterThan(-1);
    expect(at("HSL coating")).toBeLessThan(at("Labour"));
    expect(at("Primer")).toBeLessThan(at("Labour"));
    expect(at("HSL coating")).toBeLessThan(at("Freight and forwarding"));
  });

  it("asks for ups and for the quantity being quoted", () => {
    const r = cost({});
    expect(r.missing.join(" ")).toContain("UPS");
    /*
     * `missing`, not `unresolved`, since DD16 — the quantity being quoted is
     * an INPUT somebody has on the day, not a head with no confirmed amount.
     * It sat in the other list only while the field claimed to be a
     * measurement of output that had not happened yet, which is the thing a
     * quotation cannot wait for.
     */
    expect(r.missing.join(" ")).toContain("Quantity being quoted");
    expect(r.unresolved.join(" ")).not.toContain("Quantity being quoted");
    expect(r.costPerPiece).toBeNull();
  });

  it("will not approve, but will not call it a measurement either", () => {
    // The trap DD16 closed: approval issues the quotation, so it cannot wait
    // on what came out good. It CAN wait on what is being sold.
    const r = cost({});
    expect(r.missing.join(" ")).not.toContain("came out good");
    expect(r.missing.join(" ")).toContain("what the customer is buying");
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Totals and per-unit figures                                             */
/* -------------------------------------------------------------------------- */

describe("the total, and what it divides by", () => {
  it("totals exactly the lines it printed", () => {
    const r = cost({
      paperRate: 90,
      printingType: "LED/UV",
      colours: { Normal: 5 },
      lamination: "Silver",
      hybridUv: true,
      dieCharge: 1500,
      dieCutting: true,
      pasting: "Lock",
      ups: 4,
    });
    const sum = r.lines.reduce((s, l) => s + l.amount, 0);
    expect(r.total).toBeCloseTo(sum, 2);
    // Somebody re-adding the column with a calculator gets the same figure.
    expect(r.total).toBeCloseTo(
      91_045.16 + 12_000 + 1250 + 25_600 + 25_600 + 1500 + 1200 + 4000,
      2,
    );
  });

  it("divides cost per sheet by the COSTING quantity, not the actual one", () => {
    const r = cost({ actualSheets: 3500, paperRate: 90 });
    expect(r.costingSheets).toBe(4000);
    expect(r.costPerSheet).toBeCloseTo(r.total / 4000, 2);
  });

  it("divides cost per piece by THE QUANTITY QUOTED, not sheets × ups", () => {
    const r = cost({ paperRate: 90, ups: 4, quotedQty: 15_200 });
    // 16,000 run; 15,200 are being sold, and the customer pays per those.
    expect(r.costingPieces).toBe(16_000);
    expect(r.costPerPiece).toBeCloseTo(r.total / 15_200, 2);
    expect(r.costPerPiece).not.toBeCloseTo(r.total / 16_000, 4);
  });
});

/* -------------------------------------------------------------------------- */
/* 6. Price — and the two margin formulas that are not the same               */
/* -------------------------------------------------------------------------- */

describe("selling price", () => {
  it("adds a markup to cost", () => {
    const r = sellingPrice(100, 20, "markup");
    expect(r.sellingPrice).toBe(120);
    expect(r.profit).toBe(20);
  });

  it("earns a gross margin ON THE SALE, which is a different number", () => {
    const r = sellingPrice(100, 20, "gross_margin");
    expect(r.sellingPrice).toBe(125);
    expect(r.profit).toBe(25);
    // 20% of the SELLING price, which is what "20% margin" usually means.
    expect(r.profit / r.sellingPrice).toBeCloseTo(0.2, 6);
  });

  it("refuses a gross margin of 100% or more, which has no price", () => {
    expect(() => sellingPrice(100, 100, "gross_margin")).toThrow();
    expect(() => sellingPrice(100, 140, "gross_margin")).toThrow();
  });
});

/* -------------------------------------------------------------------------- */
/* 9. Rates that were not typed (DD10)                                        */
/* -------------------------------------------------------------------------- */

/**
 * *Utkarsh, 5 Dec 2026: "it should just calculate and give the rates above. But
 * for final calculation rates should be entered manually for now, we can change
 * it afterwards."*
 *
 * So the engine takes whatever rates were typed on the costing and nothing
 * else. What it must do with an absent one is the same thing it has always done
 * with an absent paper rate: say so, and leave the head uncosted. What it must
 * NEVER do is multiply by `undefined` — NaN propagates through every total
 * silently and would print ₹NaN on a quotation.
 */
describe("a rate that was not typed", () => {
  it("is asked for, by the name the form uses", () => {
    const r = costWith({}, { printingType: "Normal", colours: { Normal: 4 } });

    expect(r.missing.join(" ")).toContain("Printing rate, normal (₹ per 1,000 sheets)");
    expect(r.missing.join(" ")).toContain("Plate rate, normal (₹ per plate)");
  });

  it("leaves that head off the sheet rather than costing it at zero", () => {
    const r = costWith({}, { printingType: "Normal", colours: { Normal: 4 } });

    expect(r.lines.map((l) => l.component)).not.toContain("Printing (Normal)");
    expect(r.lines.map((l) => l.component)).not.toContain("Plates (Normal)");
  });

  it("never produces NaN, whatever is absent", () => {
    // Everything turned on, no rates at all: the shape most likely to divide by
    // undefined somewhere.
    const r = costWith(
      {},
      {
        printingType: "LED/UV",
        colours: { Normal: 2, "Metallic/UV": 2 },
        lamination: "Silver",
        hybridUv: true,
        fullUv: true,
        spotUv: true,
        spotUvFrame: true,
        foiling: true,
        foilAreaLengthIn: 4,
        foilAreaWidthIn: 3,
        foilBlockCharge: 1500,
        dieCutting: true,
        embossing: true,
        embossingPolymers: 1,
        pasting: "Lock",
        ups: 4,
        quotedQty: 15_000,
        pvc: 0,
      },
    );

    expect(Number.isNaN(r.total)).toBe(false);
    expect(r.total).toBe(1500); // the confirmed block charge, and nothing else
    expect(Number.isNaN(r.costPerSheet ?? 0)).toBe(false);
    expect(Number.isNaN(r.costPerPiece ?? 0)).toBe(false);
  });

  it("costs the heads whose rates ARE there and asks only about the rest", () => {
    const r = costWith(
      { printingNormalPer1000: 1000, platingNormal: 250 },
      { printingType: "Normal", colours: { Normal: 4 }, dieCutting: true },
    );

    expect(line(r, "Printing (Normal)")).toBe(4000);
    expect(line(r, "Plates (Normal)")).toBe(1000);
    expect(r.lines.map((l) => l.component)).not.toContain("Die cutting");
    expect(r.missing.join(" ")).toContain("Die cutting rate");
    expect(r.missing.join(" ")).not.toContain("Printing rate");
  });

  it("refuses a rate of zero as a rate, unlike a charge of zero", () => {
    /*
     * The one place the two rules differ, and it matters. An existing die
     * really does cost ₹0 and the sheet says "Existing die, ₹0 confirmed". A
     * PLATE RATE of ₹0 is a half-filled box, and costing four plates at nothing
     * because of it would be the silent wrong number this module exists to
     * prevent.
     */
    const r = costWith({ platingNormal: 0 }, { colours: { Normal: 4 } });

    expect(r.lines.map((l) => l.component)).not.toContain("Plates (Normal)");
    expect(r.missing.join(" ")).toContain("Plate rate, normal");

    // And the charge, for contrast: zero IS the answer.
    expect(line(cost({ dieCharge: 0 }), "Die")).toBe(0);
  });

  it("asks whether a spot UV frame applies before asking what one costs", () => {
    // Two questions in order. A job with no frame must never be asked the rate.
    const undecided = costWith({ spotUvPerSheet: 1.25 }, { spotUv: true });
    expect(undecided.unresolved.join(" ")).toContain("confirm whether a frame applies");
    expect(undecided.missing.join(" ")).not.toContain("Spot UV frame");

    const noFrame = costWith({ spotUvPerSheet: 1.25 }, { spotUv: true, spotUvFrame: false });
    expect(noFrame.missing.join(" ")).not.toContain("Spot UV frame");

    const wantsFrame = costWith({ spotUvPerSheet: 1.25 }, { spotUv: true, spotUvFrame: true });
    expect(wantsFrame.missing.join(" ")).toContain("Spot UV frame (₹ once)");
  });

  it("asks for a rate only when the head applies", () => {
    // No foiling, no embossing, no pasting: the sheet must not ask for their
    // rates. A list of twenty-one wanted rates is a list nobody reads.
    const r = costWith({}, { printingType: "Normal", colours: { Normal: 1 } });
    const asked = r.missing.join(" ");

    expect(asked).not.toContain("Foiling");
    expect(asked).not.toContain("Embossing");
    expect(asked).not.toContain("pasting");
    expect(asked).not.toContain("Lamination");
  });
});
