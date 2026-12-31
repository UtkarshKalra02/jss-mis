import {
  costingParts,
  costingPieces,
  costingQuantity,
  money,
  readRate,
  type CostingRateEntries,
  type CostingRates,
} from "./rates";

/**
 * The JSS costing engine — section DD, migration 0053.
 *
 * A PURE FUNCTION over typed inputs, with no database and no clock. That is
 * not tidiness: a costing is an argument about money that somebody will
 * dispute six months later with a calculator, and the only way to settle such
 * an argument is a function whose every line can be re-derived from its inputs
 * and shown beside the number. Every worked example in Utkarsh's rulebook is a
 * test in tests/costing-engine.test.ts.
 *
 * THREE RULES SHAPE THE WHOLE FILE.
 *
 * 1. IT NEVER INVENTS A RATE OR A DIMENSION — and since DD10, "a rate" means
 *    every rate, not only paper's. `rates` is a PARTIAL set: whatever was typed
 *    on this costing. A head whose rate is absent is NOT costed and is named in
 *    `missing` instead, by exactly the same mechanism that has always refused to
 *    cost paper without a paper rate. The rulebook's safeguard table is
 *    explicit — missing paper rate: ask; missing UPS with a piece-based
 *    charge: ask; die price, labour, freight, PVC: ask. So anything the person
 *    has not confirmed comes back in `missing` or `unresolved` and is NOT
 *    silently costed at zero and NOT guessed from a typical range. A total
 *    with a hole in it that says where the hole is beats a confident wrong
 *    number, which is the only kind of costing error that reaches a customer.
 *
 * 2. VARNISH AND LAMINATION ARE MUTUALLY EXCLUSIVE. Asked for both, the engine
 *    reports a conflict and costs NEITHER, because charging both is the
 *    specific mistake the rulebook names and picking one for the person is
 *    deciding what the job is.
 *
 * 3. LOCK PASTING IS PER FINISHED PIECE. Side pasting is per sheet. They look
 *    alike, they are both "₹N per 1,000", and getting them the same way round
 *    is wrong by a factor of UPS — four, eight, twelve. Without UPS the engine
 *    refuses to cost it at all.
 *
 * 4. THERE ARE THREE SIZES, AND A QUANTITY FOR EACH. This is DD14, and it
 *    replaces DD12's two-size model, which was wrong.
 *
 *    Utkarsh: "the paper size comes big suppose 25x36, it gets divided into
 *    parts according to job size. And that part has number of Ups per piece."
 *
 *      the SHEET   25″ × 36″, as bought.          Paper, and nothing else.
 *      the PART    cut from the sheet, say        Printing, all four coatings,
 *                  12.5″ × 18″. Runs on the       spot UV, die cutting, side
 *                  press.                         pasting.
 *      the CARTON  10″ × 8″, what was ordered.    The quotation's spec. NOT
 *                                                 costed on — it is what the
 *                                                 customer recognises.
 *
 *    And the quantities chain: `sheets` is what paper is bought by, `parts =
 *    sheets × partsPerSheet` is what the press runs, `pieces = parts × ups` is
 *    what is delivered. UPS IS PER PART. The old code read ups as pieces per
 *    sheet, so a sheet cut four ways with 2 ups a part came out at two cartons
 *    instead of eight.
 *
 *    PARTS PER SHEET OF 1 IS THE IDENTITY. A job that runs on the whole sheet
 *    has one part, the part size is the sheet size, and every figure here is
 *    what it was before DD14 — which is why the rulebook's worked examples are
 *    still the tests of this arithmetic.
 */

export type PrintingType = "Normal" | "LED/UV";
/**
 * Two kinds of plate, not three. Utkarsh, 5 Dec 2026: "Metallic/UV/LED is the
 * same thing." Printing type stays separate and is still asked — a job can be
 * LED/UV printed whatever its plates are, and ₹1,000 against ₹3,000 per 1,000
 * sheets is far too large a gap to infer from a colour count.
 */
export type PlateType = "Normal" | "Metallic/UV";
export type SurfaceFinish =
  | "None"
  | "Matte"
  | "Gloss"
  | "Silver"
  | "Thermal Matte"
  | "Thermal Gloss";
export type PastingType = "None" | "Side" | "Lock" | "Manual";

/**
 * What a person types. Everything optional is optional BECAUSE the rulebook
 * says to ask for it rather than assume — `undefined` means "not confirmed"
 * and 0 means "confirmed as nothing". The distinction is the point: a job with
 * no labour charge and a job whose labour nobody has asked about must not cost
 * the same.
 */
export type CostingInput = {
  /* -- the sheet ---------------------------------------------------------- */
  /** Paper SHEET dimensions in inches — what paper is bought and printed on. */
  sheetLengthIn: number;
  sheetWidthIn: number;
  gsm: number;
  /** Typed every time, by Utkarsh's instruction. No default exists. */
  paperRate?: number;

  /** FULL SHEETS of paper the job needs. Paper is bought by these. */
  actualSheets: number;
  /** Pieces per PART (DD14). Needed by lock pasting and by cost per piece. */
  ups?: number;
  /**
   * THE QUANTITY BEING QUOTED (DD16) — what the customer is buying, and what
   * cost per piece divides by, never the theoretical costing pieces.
   *
   * Not the same as `pieces`, and the gap is the point: 2,200 may run to quote
   * 2,000. Not the actual good output either, which nobody knows when a
   * quotation is priced — that is the field this used to claim to be.
   */
  quotedQty?: number;

  /* -- the part, which is what the press runs ----------------------------- */
  /**
   * The PART in inches — the piece the big sheet is cut into for this job, and
   * the thing that goes through the press, the laminator and the die (DD14).
   *
   * Optional in the type and required by the arithmetic: a job with no coating
   * never needs it, and a job with any of the four coatings cannot be costed
   * without it. Same shape as the foiled area, for the same reason.
   */
  partLengthIn?: number;
  partWidthIn?: number;

  /**
   * How many parts one sheet is cut into. Typed, never derived from the two
   * sizes — `floor(25 ÷ 12.5) × floor(36 ÷ 18)` ignores grain direction and
   * gripper margin, so it is confidently wrong on exactly the jobs where it
   * matters.
   *
   * ONE means the job runs on the whole sheet, and is the default everywhere.
   */
  partsPerSheet?: number;

  /* -- printing ----------------------------------------------------------- */
  printingType?: PrintingType;
  /** Colours by plate type. A mixed job counts each category separately. */
  colours?: Partial<Record<PlateType, number>>;

  /* -- surface ------------------------------------------------------------ */
  lamination?: SurfaceFinish;
  varnish?: boolean;
  hybridUv?: boolean;
  fullUv?: boolean;
  spotUv?: boolean;
  /** The ₹1,000 frame, when it applies. Confirmed, not assumed. */
  spotUvFrame?: boolean;

  /* -- foiling: three separate components --------------------------------- */
  foiling?: boolean;
  /** The area actually foiled, in inches. NOT assumed to be the full sheet. */
  foilAreaLengthIn?: number;
  foilAreaWidthIn?: number;
  /**
   * PARTS that go through foiling, if not all of them — counted in press
   * sheets, like every other running figure since DD14. The column keeps its
   * old name; the form's label does not, because a box called "foiled sheets"
   * on a job cut four ways invites the full-sheet count and charges a quarter.
   */
  foiledSheets?: number;
  /** Confirmed block charge. The rulebook's ₹1,500–₹2,500 is a range, not a rate. */
  foilBlockCharge?: number;

  /* -- tooling and cutting ------------------------------------------------ */
  dieCutting?: boolean;
  /** Confirmed die charge. 0 is legitimate — an existing die costs nothing. */
  dieCharge?: number;
  embossing?: boolean;
  /** How many polymers, if any. */
  embossingPolymers?: number;

  /* -- pasting ------------------------------------------------------------ */
  pasting?: PastingType;
  /** Manual pasting has no rate; this is the confirmed job charge. */
  manualPastingCharge?: number;

  /* -- job-level charges -------------------------------------------------- */
  labour?: number;
  /** Packing is INSIDE freight and forwarding. Never charged twice. */
  freight?: number;
  pvc?: number;
  /**
   * Amounts somebody typed, not rates (31 Dec 2026). Undefined means the job
   * has none — see the note beside the columns in schema/costing.ts for why
   * neither of these is asked about the way labour and freight are.
   */
  hslCoating?: number;
  primer?: number;
};

export type CostLine = {
  /** The cost head, as the sheet prints it. */
  component: string;
  /** How this number was arrived at, in the form somebody can re-check. */
  basis: string;
  amount: number;
};

export type CostingResult = {
  costingSheets: number;
  costingPieces: number | null;
  lines: CostLine[];
  /** The sum of the lines above, which is all it is. */
  total: number;
  costPerSheet: number | null;
  /** Divided by the quantity being quoted, or null when nobody has said. */
  costPerPiece: number | null;
  /** Inputs the rulebook says to ask for. A costing with any of these is NOT FINAL. */
  missing: string[];
  /** Heads that apply but have no confirmed amount yet. */
  unresolved: string[];
  /** Mutually exclusive choices. Nothing in conflict is costed. */
  conflicts: string[];
};

const PLATE_RATE: Record<PlateType, keyof CostingRates> = {
  Normal: "platingNormal",
  "Metallic/UV": "platingMetallicUv",
};

const LAMINATION_DIVISOR: Record<
  Exclude<SurfaceFinish, "None">,
  keyof CostingRates
> = {
  Matte: "laminationMatteDivisor",
  Gloss: "laminationGlossDivisor",
  Silver: "laminationSilverDivisor",
  "Thermal Matte": "laminationThermalDivisor",
  "Thermal Gloss": "laminationThermalDivisor",
};

/** inches × inches, for the area formulas. */
function area(l: number, w: number): number {
  return l * w;
}

function inr(n: number): string {
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * A RATE inside a basis string: grouped, but with decimals only where the rate
 * has them. ₹2,000 and ₹1.25 are both rates; forcing the paisa onto the first
 * gives "4 × ₹250.00" and leaving the grouping off the second gave "₹2000 per
 * 1,000", which on the line that mattered read like a typo for ₹200.
 */
function inrRate(n: number): string {
  return n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

export function computeCosting(
  input: CostingInput,
  rates: CostingRateEntries,
): CostingResult {
  const lines: CostLine[] = [];
  const missing: string[] = [];
  const unresolved: string[] = [];
  const conflicts: string[] = [];

  /**
   * A rate, or null and a note of what is wanted.
   *
   * Every `rates.something` in this function goes through here. That is not
   * ceremony: the old code read the rate directly, which was safe only while
   * the type guaranteed a complete set. Now that a sheet carries whatever was
   * typed, a direct read would multiply by `undefined` and put ₹NaN on a
   * quotation — silently, because NaN propagates through every total without
   * throwing.
   */
  const rate = (key: keyof CostingRates): number | null => {
    const read = readRate(rates, key);
    if ("wanted" in read) {
      missing.push(read.wanted);
      return null;
    }
    return read.value;
  };

  /*
   * THE THREE QUANTITIES, in the order they come from one another (DD14).
   *
   *   SHEETS  what paper is bought by. The rounding slab applies here, where
   *           it always has, so paper is unchanged by DD14.
   *   PARTS   what the press runs: sheets × partsPerSheet. Printing, every
   *           coating, spot UV, die cutting and side pasting are all per part.
   *   PIECES  what is delivered: parts × ups. Lock pasting is per piece.
   *
   * PARTS PER SHEET DEFAULTS TO 1, so a job that runs on the whole sheet gives
   * parts === sheets and every figure is what it was before DD14.
   */
  const Q = costingQuantity(input.actualSheets);
  const partsPerSheet = input.partsPerSheet ?? 1;
  const parts = costingParts(Q, partsPerSheet);
  const sheetArea = area(input.sheetLengthIn, input.sheetWidthIn);
  const pieces = input.ups !== undefined ? costingPieces(parts, input.ups) : null;

  /** How a per-part line shows its working when a sheet is cut up. */
  const perPart = parts === Q
    ? `${Q.toLocaleString("en-IN")} sheets`
    : `${Q.toLocaleString("en-IN")} sheets × ${partsPerSheet} parts = ${parts.toLocaleString("en-IN")}`;

  /*
   * The same, down to finished pieces — the WHOLE chain, every link of it.
   *
   * Lock pasting used to print its own working as `(1,100 sheets × 1 ups)` next
   * to 2,200 pieces, which is not arithmetic anybody can follow: the × 2 parts
   * in the middle was missing, so the only line on the sheet that showed its
   * own derivation showed one that did not produce its own number. The first
   * person to audit a real costing read it as the engine mixing up its units.
   * It was not — but a breakdown nobody can check by hand is not a breakdown.
   */
  const perPiece = (ups: number) =>
    partsPerSheet === 1
      ? `${Q.toLocaleString("en-IN")} sheets × ${ups} ups`
      : `${Q.toLocaleString("en-IN")} sheets × ${partsPerSheet} parts × ${ups} ups`;

  /*
   * The PART's area — the piece the sheet is cut into, which is what actually
   * goes through the laminator (DD14). Null when nobody has given it, and null
   * is not zero: a coating costed on a missing size would come out at ₹0.00 and
   * read as a confirmed answer, which is the one failure this engine exists to
   * refuse. So every coating goes through `requirePartArea()` and is simply not
   * costed while the size is absent, exactly as a head with no rate is not
   * costed.
   */
  const partArea =
    input.partLengthIn !== undefined && input.partWidthIn !== undefined
      ? area(input.partLengthIn, input.partWidthIn)
      : null;
  const partDims = `part ${input.partLengthIn}″ × ${input.partWidthIn}″`;

  /*
   * Asked once, however many coatings want it. Four separate "part size —"
   * lines for one missing pair of numbers is the kind of list people stop
   * reading, and then stop reading the one line that mattered.
   */
  let partSizeAsked = false;
  const requirePartArea = (): number | null => {
    if (partArea !== null) return partArea;
    if (!partSizeAsked) {
      partSizeAsked = true;
      missing.push(
        "Part size — the piece the sheet is cut into, in inches. Lamination, varnish, hybrid UV and full UV all run on the part, not on the full sheet.",
      );
    }
    return null;
  };

  const add = (component: string, basis: string, amount: number) =>
    lines.push({ component, basis, amount: money(amount) });

  /* ---------------------------------------------------------------------- */
  /* Paper — the 500-sheet base, then scaled                                 */
  /* ---------------------------------------------------------------------- */
  if (input.paperRate === undefined) {
    missing.push("Paper rate — typed for every job, never defaulted.");
  } else {
    // L × W × GSM × rate ÷ 3100 is the cost of FIVE HUNDRED sheets. The
    // divisor is 3100 and there is no second factor of two; both are rules
    // somebody has got wrong before, which is why they are stated here.
    const per500 = (sheetArea * input.gsm * input.paperRate) / 3100;
    add(
      "Paper",
      `${input.sheetLengthIn}″ × ${input.sheetWidthIn}″ × ${input.gsm} gsm × ₹${input.paperRate} ÷ 3100 = ₹${inr(money(per500))} per 500 sheets, × ${Q.toLocaleString("en-IN")} ÷ 500`,
      (per500 * Q) / 500,
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Printing and plates                                                     */
  /* ---------------------------------------------------------------------- */
  if (!input.printingType) {
    missing.push("Printing type — normal or LED/UV. They differ threefold.");
  } else {
    const r = rate(
      input.printingType === "LED/UV" ? "printingLedUvPer1000" : "printingNormalPer1000",
    );
    if (r !== null) {
      // PER PART, because the press runs parts (DD14). A sheet cut four ways
      // goes through the press four times.
      add(
        `Printing (${input.printingType})`,
        `₹${inrRate(r)} per 1,000 × ${perPart} ÷ 1,000`,
        (r * parts) / 1000,
      );
    }
  }

  const colours = input.colours ?? {};
  const totalColours = (Object.values(colours) as number[]).reduce((s, n) => s + (n ?? 0), 0);
  if (totalColours === 0) {
    missing.push("Colours and plate type — one plate per colour.");
  } else {
    // Each category separately: the metallic/UV rate REPLACES the normal rate
    // for those colours, it is not a surcharge on top of it.
    for (const type of ["Normal", "Metallic/UV"] as PlateType[]) {
      const n = colours[type] ?? 0;
      if (n <= 0) continue;
      const r = rate(PLATE_RATE[type]);
      if (r !== null) add(`Plates (${type})`, `${n} × ₹${inrRate(r)}`, n * r);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Surface — varnish XOR lamination                                        */
  /* ---------------------------------------------------------------------- */
  const wantsLamination = Boolean(input.lamination && input.lamination !== "None");

  if (wantsLamination && input.varnish) {
    conflicts.push(
      "Varnish and lamination are both ticked. A job has one or the other — say which, and neither is costed until you do.",
    );
  } else if (wantsLamination) {
    const finish = input.lamination as Exclude<SurfaceFinish, "None">;
    const divisor = rate(LAMINATION_DIVISOR[finish]);
    const a = requirePartArea();
    if (divisor !== null && a !== null) {
      const perPartCost = a / divisor;
      add(
        `Lamination (${finish})`,
        `${partDims} ÷ ${divisor} = ₹${inr(money(perPartCost))} per part × ${perPart}`,
        perPartCost * parts,
      );
    }
  } else if (input.varnish) {
    const divisor = rate("varnishDivisor");
    const a = requirePartArea();
    if (divisor !== null && a !== null) {
      const perPartCost = a / divisor;
      add(
        "Varnish",
        `${partDims} ÷ ${divisor} = ₹${inr(money(perPartCost))} per part × ${perPart}`,
        perPartCost * parts,
      );
    }
  }

  /* Hybrid UV follows SILVER's divisor, not Full UV's. */
  if (input.hybridUv) {
    const divisor = rate("hybridUvDivisor");
    const a = requirePartArea();
    if (divisor !== null && a !== null) {
      const perPartCost = a / divisor;
      add(
        "Hybrid UV",
        `${partDims} ÷ ${divisor} = ₹${inr(money(perPartCost))} per part × ${perPart}`,
        perPartCost * parts,
      );
    }
  }

  if (input.fullUv) {
    const divisor = rate("fullUvDivisor");
    const a = requirePartArea();
    if (divisor !== null && a !== null) {
      const perPartCost = a / divisor;
      add(
        "Full UV",
        `${partDims} ÷ ${divisor} = ₹${inr(money(perPartCost))} per part × ${perPart}`,
        perPartCost * parts,
      );
    }
  }

  /*
   * Spot UV reads NO size, and that is a decision rather than an omission.
   * Utkarsh named it among the heads that "take that size", and asked directly
   * whether it should become an area formula he kept it flat: ₹1.25 a sheet,
   * plus the frame. So the job size is recorded and printed on the quotation
   * for a spot-UV job, and the arithmetic does not use it.
   */
  if (input.spotUv) {
    const perPartRate = rate("spotUvPerSheet");
    if (perPartRate !== null) {
      add(
        "Spot UV",
        `₹${inrRate(perPartRate)} × ${perPart} parts`,
        perPartRate * parts,
      );
    }
    if (input.spotUvFrame === undefined) {
      // The frame is TWO questions, not one: whether it applies, and what it
      // costs. Asked in that order, so a job with no frame never asks the rate.
      unresolved.push("Spot UV frame — confirm whether a frame applies to this job.");
    } else if (input.spotUvFrame) {
      const frame = rate("spotUvFrame");
      if (frame !== null) {
        add("Spot UV frame", `₹${inrRate(frame)}, confirmed as applicable`, frame);
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Coatings typed by hand                                                   */
  /*                                                                          */
  /* Here rather than beside labour and freight so the breakdown reads in the  */
  /* order the sheet is actually made: coatings sit with the other surface     */
  /* work, not after freight. Both follow PVC — silence means none, so neither */
  /* goes in `unresolved`.                                                    */
  /* ---------------------------------------------------------------------- */
  if (input.hslCoating !== undefined) {
    add(
      "HSL coating",
      input.hslCoating === 0 ? "Confirmed as nil" : `₹${inr(input.hslCoating)}, confirmed`,
      input.hslCoating,
    );
  }

  if (input.primer !== undefined) {
    add(
      "Primer",
      input.primer === 0 ? "Confirmed as nil" : `₹${inr(input.primer)}, confirmed`,
      input.primer,
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Foiling — three components, shown separately                            */
  /* ---------------------------------------------------------------------- */
  if (input.foiling) {
    if (input.foilAreaLengthIn === undefined || input.foilAreaWidthIn === undefined) {
      missing.push(
        "Foiling area dimensions — the area actually foiled, which is not assumed to be the whole sheet.",
      );
    } else {
      const factor = rate("foilingAreaFactor");
      if (factor !== null) {
        const foilArea = area(input.foilAreaLengthIn, input.foilAreaWidthIn);
        add(
          "Foiling (area)",
          `${input.foilAreaLengthIn}″ × ${input.foilAreaWidthIn}″ × ${factor}`,
          foilArea * factor,
        );
      }
    }

    const running = rate("foilingRunningPerSheet");
    if (running !== null) {
      // Blank means all of them, and "all of them" is the PARTS that run,
      // not the uncut sheets.
      const foiled = input.foiledSheets ?? parts;
      add(
        "Foiling (running)",
        `₹${inrRate(running)} × ${foiled.toLocaleString("en-IN")} foiled parts`,
        running * foiled,
      );
    }

    if (input.foilBlockCharge === undefined) {
      unresolved.push("Foiling block charge — typically ₹1,500–₹2,500, and that is a range, not a rate.");
    } else {
      add("Foiling (block)", `₹${inr(input.foilBlockCharge)}, confirmed`, input.foilBlockCharge);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Die, die cutting, embossing                                             */
  /* ---------------------------------------------------------------------- */
  if (input.dieCharge === undefined) {
    unresolved.push(
      "Die charge — confirm it. An existing die is ₹0; a new one is whatever was agreed, not the middle of a range.",
    );
  } else {
    add("Die", input.dieCharge === 0 ? "Existing die, ₹0 confirmed" : `₹${inr(input.dieCharge)}, confirmed`, input.dieCharge);
  }

  if (input.dieCutting) {
    const r = rate("dieCuttingPer1000");
    if (r !== null) {
      // The die cuts a PART, not the uncut sheet.
      add(
        "Die cutting",
        `₹${inrRate(r)} per 1,000 × ${perPart} ÷ 1,000`,
        (r * parts) / 1000,
      );
    }
  }

  if (input.embossing) {
    const r = rate("embossingPer1000");
    if (r !== null) {
      // Embossed on the part, like every other press and finishing pass.
      add(
        "Embossing",
        `₹${inrRate(r)} per 1,000 × ${perPart} ÷ 1,000`,
        (r * parts) / 1000,
      );
    }
    const polymers = input.embossingPolymers ?? 0;
    if (polymers > 0) {
      const polymerRate = rate("embossingPolymer");
      if (polymerRate !== null) {
        add("Embossing polymer", `${polymers} × ₹${inrRate(polymerRate)}`, polymers * polymerRate);
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Folding and pasting — the sheets/pieces distinction                     */
  /* ---------------------------------------------------------------------- */
  if (input.pasting === "Side") {
    const r = rate("sidePastingPer1000Sheets");
    if (r !== null) {
      // "Per 1,000 sheets" means per 1,000 PARTS — the thing that is handled.
      add(
        "Side pasting",
        `₹${inrRate(r)} per 1,000 PARTS × ${perPart} ÷ 1,000`,
        (r * parts) / 1000,
      );
    }
  } else if (input.pasting === "Lock") {
    if (pieces === null) {
      // Refused, not approximated. Costing lock pasting per sheet understates
      // it by a factor of UPS, and UPS is four to twelve.
      missing.push(
        "UPS — lock pasting is charged per 1,000 FINISHED PIECES, so it cannot be costed from a sheet count.",
      );
    } else {
      const r = rate("lockPastingPer1000Pieces");
      if (r !== null) {
        add(
          "Lock pasting",
          `₹${inrRate(r)} per 1,000 PIECES × ${perPiece(input.ups!)} = ${pieces.toLocaleString("en-IN")} pieces ÷ 1,000`,
          (r * pieces) / 1000,
        );
      }
    }
  } else if (input.pasting === "Manual") {
    if (input.manualPastingCharge === undefined) {
      unresolved.push("Manual pasting — no rate exists. Confirm the job's labour or charge.");
    } else {
      add("Manual pasting", `₹${inr(input.manualPastingCharge)}, confirmed`, input.manualPastingCharge);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Job-level charges. Undefined is a question; zero is an answer.           */
  /* ---------------------------------------------------------------------- */
  if (input.labour === undefined) {
    unresolved.push("Labour — job-specific. Confirm the amount, or confirm there is none.");
  } else {
    add("Labour", input.labour === 0 ? "Confirmed as nil" : `₹${inr(input.labour)}, confirmed`, input.labour);
  }

  if (input.freight === undefined) {
    unresolved.push(
      "Freight and forwarding — confirm the amount. Packing is inside it, so nothing is added for packing.",
    );
  } else {
    add(
      "Freight and forwarding",
      input.freight === 0 ? "Confirmed as nil" : `₹${inr(input.freight)}, confirmed (packing included)`,
      input.freight,
    );
  }

  /*
   * PVC IS THE ONE JOB CHARGE THAT IS NOT ASKED ABOUT, and the asymmetry is
   * deliberate. Every job has labour and freight, so silence about either is a
   * question worth putting in `unresolved`. A PVC window applies to a minority
   * of cartons, so asking "confirm the PVC charge, or confirm there is none" on
   * every costing would be noise — and noise in that list is what makes people
   * stop reading it. Left out, there is no PVC on this job.
   */
  if (input.pvc !== undefined) {
    add(
      "PVC",
      input.pvc === 0 ? "Confirmed as nil" : `₹${inr(input.pvc)}, confirmed`,
      input.pvc,
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Totals. The total is the sum of the lines and nothing else.             */
  /* ---------------------------------------------------------------------- */
  const total = money(lines.reduce((sum, l) => sum + l.amount, 0));

  if (input.ups === undefined) {
    missing.push(
      "UPS — pieces per PART, not per sheet. Without it there are no finished pieces to cost against.",
    );
  }
  if (input.quotedQty === undefined) {
    /*
     * `missing`, not `unresolved`, since DD16. The two lists mean different
     * things: `missing` is an INPUT the rulebook says to ask for, `unresolved`
     * is a head that applies to this job but has no confirmed amount. A
     * quantity to quote is an input, and the person taking the enquiry has it
     * on the day — it only sat in the other list while this field claimed to
     * be a measurement of something that had not happened yet.
     */
    missing.push(
      "Quantity being quoted — what the customer is buying. Cost per piece divides by this, not by sheets × ups.",
    );
  }

  return {
    costingSheets: Q,
    costingPieces: pieces,
    lines,
    total,
    /*
     * PER FULL PAPER SHEET, deliberately, because that is the unit somebody
     * holds in their hand and the unit paper is bought in. Cost per PART would
     * be this divided by partsPerSheet, and showing both invites reading the
     * wrong one. Cost per piece below is the figure a price is built from.
     */
    costPerSheet: Q > 0 ? money(total / Q) : null,
    costPerPiece:
      input.quotedQty && input.quotedQty > 0 ? money(total / input.quotedQty) : null,
    missing: [...new Set(missing)],
    unresolved: [...new Set(unresolved)],
    conflicts,
  };
}

/* -------------------------------------------------------------------------- */
/* Price — the layer above cost (DD6)                                         */
/* -------------------------------------------------------------------------- */

/**
 * Two formulas, and the rulebook is right that they are not interchangeable.
 *
 *   markup        selling = cost + cost × pct        "add 20% to cost"
 *   gross margin  selling = cost ÷ (1 − pct)         "earn 20% ON THE SALE"
 *
 * At 20% on a ₹100 cost those are ₹120 and ₹125. Asking which is meant is not
 * pedantry — it is the difference between the margin somebody thinks they are
 * making and the one they are. A costing stores which mode it used.
 */
export type MarginMode = "markup" | "gross_margin";

export function sellingPrice(
  totalCost: number,
  marginPct: number,
  mode: MarginMode,
): { sellingPrice: number; profit: number; basis: string } {
  if (mode === "gross_margin") {
    if (marginPct >= 100) {
      // 100% gross margin divides by zero; above it, the price goes negative.
      // Neither is a quotation, so it is refused rather than printed.
      throw new Error("A gross margin of 100% or more has no selling price.");
    }
    const price = money(totalCost / (1 - marginPct / 100));
    return {
      sellingPrice: price,
      profit: money(price - totalCost),
      basis: `cost ÷ (1 − ${marginPct}%) — ${marginPct}% of the SELLING price`,
    };
  }
  const price = money(totalCost * (1 + marginPct / 100));
  return {
    sellingPrice: price,
    profit: money(price - totalCost),
    basis: `cost + ${marginPct}% of cost`,
  };
}
