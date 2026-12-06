/**
 * The JSS costing rates — section DD.
 *
 * NOTHING IN THIS FILE IS APPLIED TO A COSTING. Read that first, because the
 * figures below look exactly like defaults and are not.
 *
 * *Utkarsh, 5 Dec 2026: "it should just calculate and give the rates above. But
 * for final calculation rates should be entered manually for now, we can change
 * it afterwards."*
 *
 * So every PRICE is typed on the costing that uses it — the paper rate, which he
 * had already said that about, and the rupee rates for printing, plates, die
 * cutting, spot UV, foiling, embossing and pasting. The engine takes
 * `CostingRateEntries` (a PARTIAL set) and refuses to cost any head whose rate
 * is absent, reporting it as wanted instead of reaching for a figure. That is
 * the point: these numbers came out of the rulebook and NONE of them has been
 * checked against a supplier bill, so a system that applied them quietly would
 * be producing confident unverified prices.
 *
 * THE SEVEN DIVISORS ARE THE EXCEPTION, at his correction — see PREFILLED_RATES
 * below. A divisor is a property of the process rather than a price, so it
 * arrives in the box already filled in and is typed over when a job differs.
 *
 * WHAT RULEBOOK_RATES IS FOR, then. Two things, neither of them arithmetic:
 *
 *   1. It is the recorded value of what the rulebook said, in a file with a
 *      diff attached, so "what did we think the plate rate was in December"
 *      has an answer.
 *   2. It sits behind the `costing_*` app_setting rows as their code default,
 *      and those rows are what the FORM SHOWS AS A HINT beside each rate box —
 *      "the rulebook said ₹250" — without filling the box in. A hint has to be
 *      read and typed; a default gets accepted without being looked at, which
 *      is the failure this change exists to prevent.
 *
 * "We can change it afterwards" is the other half: when the rates have been
 * confirmed against real jobs, switching back to the master driving the
 * calculation is one change in `createCostingAction`. The snapshot on each
 * sheet means nothing already quoted moves when that happens.
 */

/**
 * Divisors are per square inch; rates are rupees.
 *
 * WHICH AREA a divisor divides is NOT a property of the rate — it is a property
 * of the head, and since DD12 the four coatings divide the JOB's area while
 * paper uses the PAPER SHEET's. The labels below say "L × W" without saying
 * whose, deliberately: the engine owns that, and spelling a size into a rate
 * label would be the second place it is written down.
 */
export type CostingRates = {
  /* -- printing ---------------------------------------------------------- */
  /** Per 1,000 sheets. */
  printingNormalPer1000: number;
  printingLedUvPer1000: number;

  /* -- plates, one per colour -------------------------------------------- */
  platingNormal: number;
  /**
   * ONE rate for metallic, UV and LED. Utkarsh, 5 Dec 2026: "Metallic/UV/LED
   * is the same thing." The rulebook had already said so without noticing —
   * it listed metallic and UV separately and gave both ₹350.
   */
  platingMetallicUv: number;

  /* -- area processes: rate per sheet = L × W ÷ divisor ------------------- */
  laminationMatteDivisor: number;
  laminationGlossDivisor: number;
  laminationSilverDivisor: number;
  laminationThermalDivisor: number;
  hybridUvDivisor: number;
  varnishDivisor: number;
  fullUvDivisor: number;

  /* -- cutting and finishing --------------------------------------------- */
  dieCuttingPer1000: number;
  spotUvPerSheet: number;
  spotUvFrame: number;
  foilingAreaFactor: number;
  foilingRunningPerSheet: number;
  embossingPer1000: number;
  embossingPolymer: number;

  /* -- folding and pasting ------------------------------------------------ */
  sidePastingPer1000Sheets: number;
  /** PER 1,000 FINISHED PIECES, not sheets. The rule that is got wrong. */
  lockPastingPer1000Pieces: number;
};

export const RULEBOOK_RATES: CostingRates = {
  printingNormalPer1000: 1000,
  printingLedUvPer1000: 3000,

  platingNormal: 250,
  platingMetallicUv: 350,

  laminationMatteDivisor: 300,
  laminationGlossDivisor: 300,
  laminationSilverDivisor: 175,
  laminationThermalDivisor: 150,
  // Hybrid UV follows SILVER, not Full UV. The rulebook calls this out twice
  // because the two are easy to confuse and differ by more than a factor of 2.
  hybridUvDivisor: 175,
  varnishDivisor: 1000,
  fullUvDivisor: 400,

  dieCuttingPer1000: 300,
  spotUvPerSheet: 1.25,
  spotUvFrame: 1000,
  foilingAreaFactor: 2.5,
  foilingRunningPerSheet: 1.5,
  embossingPer1000: 300,
  embossingPolymer: 1500,

  sidePastingPer1000Sheets: 100,
  lockPastingPer1000Pieces: 250,
};

/**
 * The quantity rounding table, as a rule rather than a lookup.
 *
 *   up to 3,300      the actual quantity
 *   3,301 – 4,000    4,000
 *   above 4,000      the next whole 1,000
 *
 * An exact multiple is unchanged — 5,000 stays 5,000, which falls out of the
 * ceiling rather than needing a case. The rulebook's table stops at 7,000; the
 * rule it states ("round upwards to the next 1,000-sheet slab") does not, so
 * 7,001 costs at 8,000 and this is written as the rule, not the table.
 */
export const ROUNDING_THRESHOLD = 3300;

export function costingQuantity(actualSheets: number): number {
  if (!Number.isFinite(actualSheets) || actualSheets <= 0) return 0;
  const sheets = Math.ceil(actualSheets);
  if (sheets <= ROUNDING_THRESHOLD) return sheets;
  return Math.ceil(sheets / 1000) * 1000;
}

/**
 * PARTS the costing quantity yields — the press sheets (DD14).
 *
 * Utkarsh: "the paper size comes big suppose 25x36, it gets divided into parts
 * according to job size. And that part has number of Ups per piece." So a
 * 25″ × 36″ sheet cut four ways gives four parts, and it is the PART that goes
 * through the press, the laminator and the die.
 *
 * ONE is the identity and the default. A job that runs on the whole sheet has
 * one part, and then every figure in this engine is what it was before DD14 —
 * which is why the rulebook's worked examples are still the tests.
 */
export function costingParts(costingSheets: number, partsPerSheet: number): number {
  if (!Number.isFinite(partsPerSheet) || partsPerSheet < 1) return costingSheets;
  return costingSheets * Math.floor(partsPerSheet);
}

/**
 * Finished pieces. UPS IS PER PART, not per sheet (DD14) — his words, "that
 * part has number of Ups per piece".
 *
 * This took an argument called `costingSheets` before and multiplied by ups,
 * which silently dropped the parts: a 25 × 36 sheet cut four ways with 2 ups a
 * part yields EIGHT cartons a sheet, and the old arithmetic said two.
 */
export function costingPieces(costingParts: number, ups: number): number {
  return costingParts * ups;
}

/** Rupees, to the paisa. Every line is rounded here and totals sum the rounded
 *  lines, so what the sheet lists is what the sheet adds up. */
export function money(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Where each rate is overridden, if it is — one app_setting key per field.
 *
 * WHY A MAP RATHER THAN A DERIVED KEY. Turning `sidePastingPer1000Sheets` into
 * `costing_side_pasting_per_1000_sheets` with a regex is four lines and works
 * until a field name has a digit in a new place. These are the words the
 * database actually stores; spelling them out means a rename is a type error
 * and a mismatch with migration 0053 is a failing test (tests/costing-rates)
 * rather than a rate that silently stops being overridable.
 *
 * `satisfies Record<keyof CostingRates, string>` is what makes adding a rate to
 * the type above fail to compile until it is given a key here.
 */
export const RATE_SETTING_KEYS = {
  printingNormalPer1000: "costing_printing_normal_per_1000",
  printingLedUvPer1000: "costing_printing_led_uv_per_1000",

  platingNormal: "costing_plating_normal",
  platingMetallicUv: "costing_plating_metallic_uv",

  laminationMatteDivisor: "costing_lamination_matte_divisor",
  laminationGlossDivisor: "costing_lamination_gloss_divisor",
  laminationSilverDivisor: "costing_lamination_silver_divisor",
  laminationThermalDivisor: "costing_lamination_thermal_divisor",
  hybridUvDivisor: "costing_hybrid_uv_divisor",
  varnishDivisor: "costing_varnish_divisor",
  fullUvDivisor: "costing_full_uv_divisor",

  dieCuttingPer1000: "costing_die_cutting_per_1000",
  spotUvPerSheet: "costing_spot_uv_per_sheet",
  spotUvFrame: "costing_spot_uv_frame",
  foilingAreaFactor: "costing_foiling_area_factor",
  foilingRunningPerSheet: "costing_foiling_running_per_sheet",
  embossingPer1000: "costing_embossing_per_1000",
  embossingPolymer: "costing_embossing_polymer",

  sidePastingPer1000Sheets: "costing_side_pasting_per_1000_sheets",
  lockPastingPer1000Pieces: "costing_lock_pasting_per_1000_pieces",
} as const satisfies Record<keyof CostingRates, string>;

/**
 * Overlays stored settings onto the defaults.
 *
 * Pure, so the overlay can be tested without a database — reading the settings
 * is rate-settings.ts's job. A value that does not parse as a positive finite
 * number is IGNORED and named in `rejected` rather than throwing: a typo in one
 * setting row must not take the whole costing screen down, and it must not
 * silently become NaN either, which would print "₹NaN" on a quotation.
 *
 * A DIVISOR OF ZERO IS REJECTED for the obvious reason. Every rate here is
 * either a price or a divisor and neither is meaningfully zero, so one rule
 * covers both: it must be > 0.
 */
export function applyRateOverrides(
  stored: Readonly<Record<string, string>>,
  base: CostingRates = RULEBOOK_RATES,
): { rates: CostingRates; overridden: string[]; rejected: string[] } {
  const rates = { ...base };
  const overridden: string[] = [];
  const rejected: string[] = [];

  for (const [field, key] of Object.entries(RATE_SETTING_KEYS) as [
    keyof CostingRates,
    string,
  ][]) {
    const raw = stored[key];
    if (raw === undefined) continue;

    const value = Number(raw.trim());
    if (!Number.isFinite(value) || value <= 0) {
      rejected.push(key);
      continue;
    }

    if (value !== rates[field]) overridden.push(key);
    rates[field] = value;
  }

  return { rates, overridden, rejected };
}

/**
 * A partial set of rates: what one costing sheet actually carries.
 *
 * The engine takes this rather than `CostingRates`, and the difference is the
 * whole of DD10. A complete set would mean every rate always has a number, and
 * the only way to get that is to default the ones nobody typed — which is what
 * this module no longer does. Absent means absent, and the engine says so.
 */
export type CostingRateEntries = Partial<CostingRates>;

/**
 * What each rate is called where a person has to type it.
 *
 * One list, used twice: as the label on the form, and as the sentence the
 * engine puts in `missing` when the rate is not there. Two copies of this
 * wording would drift, and the two readers are the same person — somebody
 * looking at "Lamination divisor (silver)" on the sheet needs to find the box
 * with that name on the form.
 *
 * The units are IN the label on purpose. "Printing rate: 1000" is ambiguous
 * between per sheet and per thousand by a factor of a thousand, and that is the
 * kind of mistake that reaches a customer.
 */
export const RATE_LABELS = {
  printingNormalPer1000: "Printing rate, normal (₹ per 1,000 sheets)",
  printingLedUvPer1000: "Printing rate, LED/UV (₹ per 1,000 sheets)",

  platingNormal: "Plate rate, normal (₹ per plate)",
  platingMetallicUv: "Plate rate, metallic/UV/LED (₹ per plate)",

  laminationMatteDivisor: "Lamination divisor, matte (L × W ÷ this = ₹ per sheet)",
  laminationGlossDivisor: "Lamination divisor, gloss (L × W ÷ this = ₹ per sheet)",
  laminationSilverDivisor: "Lamination divisor, silver (L × W ÷ this = ₹ per sheet)",
  laminationThermalDivisor: "Lamination divisor, thermal (L × W ÷ this = ₹ per sheet)",
  hybridUvDivisor: "Hybrid UV divisor (L × W ÷ this = ₹ per sheet)",
  varnishDivisor: "Varnish divisor (L × W ÷ this = ₹ per sheet)",
  fullUvDivisor: "Full UV divisor (L × W ÷ this = ₹ per sheet)",

  dieCuttingPer1000: "Die cutting rate (₹ per 1,000 sheets)",
  spotUvPerSheet: "Spot UV rate (₹ per sheet)",
  spotUvFrame: "Spot UV frame (₹ once)",
  foilingAreaFactor: "Foiling area factor (foiled L × W × this)",
  foilingRunningPerSheet: "Foiling running rate (₹ per foiled sheet)",
  embossingPer1000: "Embossing rate (₹ per 1,000 sheets)",
  embossingPolymer: "Embossing polymer (₹ each)",

  sidePastingPer1000Sheets: "Side pasting rate (₹ per 1,000 SHEETS)",
  lockPastingPer1000Pieces: "Lock pasting rate (₹ per 1,000 FINISHED PIECES)",
} as const satisfies Record<keyof CostingRates, string>;

/**
 * The rates that arrive in the box already filled in.
 *
 * *Utkarsh, 5 Dec 2026: "No, the fixed divisors should be pre entered unless
 * changed."* — correcting DD10, which had left every rate blank.
 *
 * HE IS DRAWING A LINE I HAD MISSED, and it is the right line. These twenty-one
 * figures are not one kind of thing:
 *
 *   A DIVISOR IS A PROPERTY OF THE PROCESS. `25″ × 36″ ÷ 175` is how the
 *   factory converts a sheet's area into what the lamination on it costs. It
 *   comes from the machine and the material and it does not move because a
 *   supplier changed a price. Asking somebody to type 175 on every costing is
 *   asking them to re-derive a constant, and the predictable result is a typo
 *   in a figure nobody was thinking about.
 *
 *   A RUPEE RATE IS A PRICE. ₹1,000 per 1,000 sheets of printing, ₹250 a plate,
 *   ₹1.25 a sheet of spot UV — these are what the factory charges or pays this
 *   month, they are exactly the figures that drift, and they are the ones that
 *   have never been checked against a bill. Those stay blank, and typing one is
 *   the act of confirming it. That is the whole of DD10 and it is unchanged.
 *
 * WHAT IS NOT IN THIS SET, and worth saying because it looks like it should be:
 * `foilingAreaFactor`. It reads like a divisor's twin — foiled L × W × 2.5 —
 * but the rulebook says its basis is confirmed per job, so it belongs with the
 * prices. One line to move if that turns out to be wrong.
 *
 * "UNLESS CHANGED" IS THE OTHER HALF. Prefilled is not fixed: the box is an
 * ordinary editable box, the value lands in that sheet's own snapshot like any
 * other, and a job that genuinely laminates differently is typed over.
 */
export const PREFILLED_RATES: ReadonlySet<keyof CostingRates> = new Set([
  "laminationMatteDivisor",
  "laminationGlossDivisor",
  "laminationSilverDivisor",
  "laminationThermalDivisor",
  "hybridUvDivisor",
  "varnishDivisor",
  "fullUvDivisor",
]);

/**
 * Reads one rate off a partial set, or reports it as wanted.
 *
 * Lives here rather than inside the engine so that "a rate is absent" has ONE
 * definition. Absent, not a number, not finite, or not positive are all the
 * same answer — there is no rate — and in particular a stored `0` is refused
 * rather than silently costing a head at nothing. That is the opposite of the
 * rule for a CHARGE, where 0 is a legitimate confirmed answer, and the two must
 * not be confused: an existing die really can cost ₹0, while a plate rate of ₹0
 * is a box somebody half-filled.
 */
/**
 * How far a typed rate may sit from the master figure before the sheet says so.
 *
 * WHY THIS EXISTS. The first costing anybody looked at had printing typed at
 * ₹2,000 per 1,000 and die cutting at ₹600, against master figures of ₹1,000
 * and ₹300 — both exactly double. The box had said "The rulebook says 1,000"
 * right underneath, the engine used the ₹2,000 faithfully, and the costing came
 * out ₹3,300 heavy with nothing anywhere on the screen pointing at it. Typing a
 * rate IS the act of confirming it (DD10) and that does not change; what was
 * missing is that a confirmed figure and a slipped finger look identical
 * afterwards.
 *
 * A QUARTER, as the threshold. A job genuinely priced a little differently —
 * ₹1,200 where the standard is ₹1,000 — must not nag, and the mistakes worth
 * catching are not small: a doubling, a halving, a dropped or extra zero. 25%
 * sits clear of the first and catches all of the second. IT IS A JUDGEMENT, not
 * a measured figure: nobody has counted how far real JSS rates spread from the
 * standard, and when somebody has, this is the one number to change.
 *
 * IT WARNS AND NEVER BLOCKS, at Utkarsh's instruction (5 Dec 2026). A rate that
 * really is double for this job has to be typeable without asking anybody's
 * permission, so this returns a list to show and has no bearing on whether a
 * costing is final or can be approved.
 */
export const RATE_DEVIATION = 0.25;

export type RateDeviation = {
  field: keyof CostingRates;
  label: string;
  typed: number;
  master: number;
  /** +1.0 means typed at double the master figure. */
  ratio: number;
};

/**
 * Typed rates that sit well away from the master figures.
 *
 * Derived, never stored — like every other number on a costing sheet. The
 * master figures move when the settings move, so this is the answer AS OF NOW,
 * and an old costing whose rate was standard when it was taken will start
 * showing a deviation if the standard changes underneath it. That is correct:
 * the question it answers is "is this figure the one we use?", and that is a
 * question about today.
 */
export function rateDeviations(
  entries: CostingRateEntries,
  master: Readonly<Partial<CostingRates>>,
): RateDeviation[] {
  const out: RateDeviation[] = [];

  for (const field of Object.keys(RATE_LABELS) as (keyof CostingRates)[]) {
    const typed = entries[field];
    const standard = master[field];
    if (typeof typed !== "number" || !Number.isFinite(typed) || typed <= 0) continue;
    if (typeof standard !== "number" || !Number.isFinite(standard) || standard <= 0) continue;

    const ratio = typed / standard - 1;
    if (Math.abs(ratio) <= RATE_DEVIATION) continue;

    out.push({ field, label: RATE_LABELS[field], typed, master: standard, ratio });
  }

  return out;
}

export function readRate(
  rates: CostingRateEntries,
  key: keyof CostingRates,
): { value: number } | { wanted: string } {
  const v = rates[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    return { wanted: `${RATE_LABELS[key]} — type it on the costing; nothing is assumed.` };
  }
  return { value: v };
}
