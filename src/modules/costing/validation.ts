import { z } from "zod";

import {
  costingMarginModeEnum,
  costingPastingEnum,
  costingPrintingTypeEnum,
  costingSurfaceEnum,
} from "@/db/schema/enums";

import { RATE_LABELS, type CostingRateEntries, type CostingRates } from "./rates";

/**
 * Costing input validation — section DD.
 *
 * ONE RULE SHAPES THIS WHOLE FILE: a blank box means NOBODY HAS SAID, and it
 * must not become a zero. The engine treats `undefined` and `0` completely
 * differently — a job with no labour charge and a job whose labour nobody has
 * asked about are different jobs — so every optional number here resolves to
 * `undefined` when the field is absent or blank and NEVER to 0.
 *
 * That is why there is no `z.coerce.number()` anywhere below. `Number("")` is
 * 0, `Number(null)` is 0 and `Number("1,250")` is NaN; coercion would turn an
 * empty box into a confirmed zero and a comma into a hole, which are the two
 * worst outcomes available. Everything is parsed from its text.
 *
 * THE TRI-STATE BOX. `spotUvFrame` is not a checkbox, because a checkbox has
 * two states and this question has three: yes, no, and nobody has decided. An
 * unticked box would silently mean "no frame" and quietly drop ₹1,000 off a
 * quotation. It is a select with a blank option, and the blank is preserved all
 * the way to the column.
 */

export const printingTypes = costingPrintingTypeEnum.enumValues;
export const surfaces = costingSurfaceEnum.enumValues;
export const pastings = costingPastingEnum.enumValues;
export const marginModes = costingMarginModeEnum.enumValues;

export type PrintingTypeValue = (typeof printingTypes)[number];
export type SurfaceValue = (typeof surfaces)[number];
export type PastingValue = (typeof pastings)[number];
export type MarginModeValue = (typeof marginModes)[number];

/* -------------------------------------------------------------------------- */
/* Field builders                                                              */
/* -------------------------------------------------------------------------- */

/** Absent (null from FormData) or blank becomes undefined, never 0 or "". */
const blankToUndefined = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? undefined : v;

/**
 * A number a person typed. Commas and spaces are stripped because people type
 * them; anything else is refused rather than guessed.
 */
function numberField(message: string, opts: { max: number; decimals?: 0 | 2 }) {
  const pattern = opts.decimals === 0 ? /^\d+$/ : /^\d+(\.\d{1,2})?$/;
  return z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
    z
      .string()
      .regex(pattern, message)
      .transform(Number)
      .refine((n) => n > 0, message)
      .refine(
        (n) => n <= opts.max,
        `That looks like a typo — ${opts.max.toLocaleString("en-IN")} is the most this box takes.`,
      ),
  );
}

/**
 * An OPTIONAL measurement in inches. Blank means unanswered, never zero — a
 * carton of 0″ would be costed, an unanswered one is asked for by the engine.
 */
function optionalInches(message: string) {
  return z.preprocess(
    (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
    z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, message)
      .transform(Number)
      .refine((n) => n > 0 && n <= 200, message)
      .optional(),
  );
}

/**
 * A charge, which may legitimately be ZERO — an existing die costs nothing, a
 * job with no freight is a real job. Blank still means unconfirmed.
 */
function chargeField(label: string, max = 10_000_000) {
  return z.preprocess(
    (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
    z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, `Enter ${label} in rupees, or leave it blank if nobody has said.`)
      .transform(Number)
      .refine((n) => n <= max, `That ${label} looks like a typo.`)
      .optional(),
  );
}

/** A count that may be absent. Zero is refused: a count of zero is a blank. */
function countField(message: string, max: number) {
  return z.preprocess(
    (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
    z
      .string()
      .regex(/^\d+$/, message)
      .transform(Number)
      .refine((n) => n > 0, message)
      .refine((n) => n <= max, `That looks like a typo — ${max.toLocaleString("en-IN")} at most.`)
      .optional(),
  );
}

/** Colours, where 0 IS the answer: this job has no metallic colour. */
const colourCount = z.preprocess(
  (v) => (v === null || v === undefined || v === "" ? "0" : v),
  z
    .string()
    .regex(/^\d+$/, "Colours are a whole number.")
    .transform(Number)
    .refine((n) => n <= 12, "Twelve colours is more than the press has."),
);

/**
 * A checkbox. FormData gives "on" when ticked and **null** when not, and null
 * is not undefined — the trap that once refused every delegation status
 * change. Both absent forms are read as false here on purpose: for these the
 * question genuinely is a yes or a no, unlike the frame below.
 */
const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

/** The three-state answer: "" unanswered, "yes", "no". */
const triState = z.preprocess(
  (v) => (v === "yes" ? true : v === "no" ? false : undefined),
  z.boolean().optional(),
);

const optionalText = (max: number) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

/* -------------------------------------------------------------------------- */
/* The sheet                                                                   */
/* -------------------------------------------------------------------------- */

export const costingSheetSchema = z
  .object({
    /** Either an existing client or a typed name, or neither — see below. */
    clientId: z.preprocess(blankToUndefined, z.string().uuid().optional()),
    clientName: optionalText(200),

    jobName: z
      .string()
      .trim()
      .min(2, "Give the job a name — this is what the quotation will say.")
      .max(200),
    product: optionalText(200),

    /* the sheet */
    sheetLengthIn: numberField("Enter the paper sheet length in inches, like 25 or 22.5.", {
      max: 200,
    }),
    sheetWidthIn: numberField("Enter the paper sheet width in inches, like 36.", { max: 200 }),
    gsm: numberField("Enter the GSM, like 300.", { max: 2000, decimals: 0 }),
    paperType: optionalText(120),

    /**
     * OPTIONAL HERE, required to approve. Utkarsh's instruction is that the
     * rate is typed every time a costing is taken — and a draft saved while
     * somebody rings the supplier has not been taken yet. That is the
     * rulebook's own NOT FINAL state, so the form allows it and the approval
     * refuses it.
     */
    paperRate: z.preprocess(
      (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
      z
        .string()
        .regex(/^\d+(\.\d{1,2})?$/, "Enter the paper rate in rupees per kg, like 85.")
        .transform(Number)
        .refine((n) => n > 0, "A paper rate of zero is not a rate.")
        .refine((n) => n <= 100_000, "That paper rate looks like a typo.")
        .optional(),
    ),

    actualSheets: numberField("Enter how many sheets the job actually needs.", {
      max: 10_000_000,
      decimals: 0,
    }),

    /*
     * THE PART (DD14) — the piece the sheet is cut into, which the press runs
     * and the laminator coats. Optional, because a job with no coating never
     * needs it; the engine asks when a coating applies.
     */
    partLengthIn: optionalInches("Enter the part length in inches, like 18 or 12.5."),
    partWidthIn: optionalInches("Enter the part width in inches, like 12.5."),
    partsPerSheet: z.preprocess(
      (v) => (v === null || v === undefined || v === "" ? "1" : v),
      z
        .string()
        .regex(/^\d+$/, "Parts per sheet is a whole number — 1 if the job runs on the whole sheet.")
        .transform(Number)
        .refine((n) => n >= 1, "A sheet yields at least one part.")
        .refine((n) => n <= 64, "Sixty-four parts to a sheet looks like a typo."),
    ),

    /* The finished carton. Recorded and printed; costed on by nothing. */
    jobLengthIn: optionalInches("Enter the finished carton length in inches, like 10 or 9.5."),
    jobWidthIn: optionalInches("Enter the finished carton width in inches, like 8."),
    ups: countField("Pieces per part is a whole number.", 10_000),
    quotedQty: countField("The quantity being quoted is a whole number.", 100_000_000),

    /* printing */
    printingType: z.preprocess(blankToUndefined, z.enum(printingTypes).optional()),
    coloursNormal: colourCount,
    coloursMetallicUv: colourCount,

    /* surface */
    lamination: z.enum(surfaces).default("None"),
    varnish: checkbox,
    hybridUv: checkbox,
    fullUv: checkbox,
    spotUv: checkbox,
    spotUvFrame: triState,

    /* foiling */
    foiling: checkbox,
    foilAreaLengthIn: z.preprocess(
      (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
      z
        .string()
        .regex(/^\d+(\.\d{1,2})?$/, "Enter the foiled area length in inches.")
        .transform(Number)
        .refine((n) => n > 0 && n <= 200, "Enter the foiled area length in inches.")
        .optional(),
    ),
    foilAreaWidthIn: z.preprocess(
      (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s]/g, "") : v),
      z
        .string()
        .regex(/^\d+(\.\d{1,2})?$/, "Enter the foiled area width in inches.")
        .transform(Number)
        .refine((n) => n > 0 && n <= 200, "Enter the foiled area width in inches.")
        .optional(),
    ),
    foiledSheets: countField("Foiled sheets is a whole number.", 10_000_000),
    foilBlockCharge: chargeField("the foil block charge"),

    /* tooling and cutting */
    dieCharge: chargeField("the die charge"),
    dieCutting: checkbox,
    embossing: checkbox,
    embossingPolymers: colourCount,

    /* pasting */
    pasting: z.enum(pastings).default("None"),
    manualPastingCharge: chargeField("the manual pasting charge"),

    /* job-level */
    labour: chargeField("labour"),
    freight: chargeField("freight and forwarding"),
    pvc: chargeField("the PVC charge"),

    /*
     * Amounts, not rates (31 Dec 2026). Blank means the job has none, which
     * is why neither appears in the engine's `unresolved` list — see the note
     * on the columns in schema/costing.ts.
     */
    hslCoating: chargeField("the HSL coating charge"),
    primer: chargeField("the primer charge"),

    /* price */
    marginPct: z.preprocess(
      (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s%]/g, "") : v),
      z
        .string()
        .regex(/^\d+(\.\d{1,2})?$/, "Enter the margin as a percentage, like 20.")
        .transform(Number)
        .refine((n) => n >= 0, "A negative margin is a loss, not a margin.")
        .refine((n) => n < 1000, "That margin looks like a typo.")
        .optional(),
    ),
    marginMode: z.enum(marginModes).default("gross_margin"),

    notes: optionalText(2000),
  })
  .superRefine((v, ctx) => {
    /*
     * VARNISH AND LAMINATION. Said here as well as in the engine and in the
     * database, because this is the only one of the three places that can name
     * the box to untick. The engine reports the conflict and costs neither; the
     * CHECK refuses the row; this refuses the save.
     */
    if (v.varnish && v.lamination !== "None") {
      ctx.addIssue({
        code: "custom",
        path: ["varnish"],
        message:
          "Varnish and lamination are alternatives, not extras. Pick one — charging both is the mistake the costing sheet exists to prevent.",
      });
    }

    /*
     * A gross margin of 100% has no selling price: cost ÷ (1 − 1) divides by
     * zero, and above it the price goes negative. Markup has no such ceiling,
     * so this depends on which formula was chosen.
     */
    if (
      v.marginMode === "gross_margin" &&
      v.marginPct !== undefined &&
      v.marginPct >= 100
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["marginPct"],
        message:
          "A gross margin of 100% or more has no selling price. Use markup if you meant to multiply the cost.",
      });
    }

    /*
     * THE JOB SIZE IS BOTH OR NEITHER, which the database also refuses. Here is
     * the only one of the two places that can point at the empty box, and the
     * failure it prevents is quiet: one dimension typed reads to the engine as
     * no size at all, so the coatings go uncosted while the filled-in box makes
     * the screen look answered.
     */
    for (const [l, w, what] of [
      ["jobLengthIn", "jobWidthIn", "A carton size"],
      ["partLengthIn", "partWidthIn", "A part size"],
    ] as const) {
      if ((v[l] === undefined) !== (v[w] === undefined)) {
        ctx.addIssue({
          code: "custom",
          path: [v[l] === undefined ? l : w],
          message: `${what} needs both dimensions. Give the other one, or clear both.`,
        });
      }
    }

    /*
     * LOCK PASTING NEEDS UPS, because the rate is per 1,000 FINISHED PIECES
     * while side pasting is per 1,000 sheets. Without ups the two are wrong by
     * a factor of four, eight or twelve, and the engine refuses to cost it at
     * all. Refusing here instead means the person is asked while the form is
     * still in front of them.
     */
    if (v.pasting === "Lock" && v.ups === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["ups"],
        message:
          "Lock pasting is charged per finished piece, so it needs pieces per sheet. Enter ups.",
      });
    }

    /* A client is either picked from the master or typed. Neither is allowed —
     * a costing is often taken before there is a customer — but both would
     * leave two names on one quotation. */
    if (v.clientId && v.clientName) {
      ctx.addIssue({
        code: "custom",
        path: ["clientName"],
        message: "Either pick an existing client or type a name, not both.",
      });
    }
  });

export type CostingSheetInput = z.infer<typeof costingSheetSchema>;

/* -------------------------------------------------------------------------- */
/* The rates, typed per costing (DD10)                                        */
/* -------------------------------------------------------------------------- */

/**
 * One box per rate, all optional, none defaulted.
 *
 * SEPARATE FROM THE SHEET SCHEMA ABOVE on purpose. The sheet's fields describe
 * the JOB; these describe what the factory charges, and the two have different
 * lifetimes — the plan is that these eventually come from the rate master again
 * ("we can change it afterwards"), at which point this schema stops being
 * posted by the form and nothing about the job's own fields changes.
 *
 * A rate of ZERO IS REFUSED, which is the opposite of the rule for a charge. An
 * existing die really can cost ₹0; a plate rate of ₹0 is a box somebody
 * half-filled, and costing a head at nothing because of it would be exactly the
 * silent wrong number this module is built to avoid.
 */
const rateField = (label: string) =>
  z.preprocess(
    (v) => blankToUndefined(typeof v === "string" ? v.replace(/[,\s₹]/g, "") : v),
    z
      .string()
      .regex(/^\d+(\.\d{1,4})?$/, `${label} — enter a number, or leave it blank.`)
      .transform(Number)
      .refine((n) => n > 0, `${label} — a rate of zero is not a rate. Leave it blank instead.`)
      .refine((n) => n <= 1_000_000, `${label} — that looks like a typo.`)
      .optional(),
  );

/** Built from RATE_LABELS, so a new rate cannot be left off the form. */
export const RATE_FIELDS = Object.keys(RATE_LABELS) as (keyof CostingRates)[];

export const costingRatesSchema = z.object(
  Object.fromEntries(
    RATE_FIELDS.map((key) => [key, rateField(RATE_LABELS[key])]),
  ) as Record<keyof CostingRates, ReturnType<typeof rateField>>,
);

/**
 * Reads the rate boxes out of a posted form.
 *
 * Four decimal places are allowed where two are allowed elsewhere: a divisor
 * is not money and ₹1.25 a sheet already needs two, so refusing a third would
 * be refusing a rate somebody genuinely has.
 */
export function parseCostingRates(formData: FormData) {
  const raw: Record<string, unknown> = {};
  for (const key of RATE_FIELDS) raw[key] = formData.get(`rate_${key}`);
  return costingRatesSchema.safeParse(raw);
}

/** Drops the keys nobody typed, so the snapshot holds only real answers. */
export function toRateEntries(parsed: Record<string, number | undefined>): CostingRateEntries {
  const entries: CostingRateEntries = {};
  for (const key of RATE_FIELDS) {
    const value = parsed[key];
    if (value !== undefined) entries[key] = value;
  }
  return entries;
}

/**
 * Reads a costing out of a posted form.
 *
 * Lives here rather than in the action so the FormData contract is testable
 * with a real FormData. That is the only way the null-versus-undefined traps
 * above are ever caught: a hand-written object is what the author already
 * believes the form posts, which is exactly the belief that is wrong.
 */
export function parseCostingSheet(formData: FormData) {
  const f = (name: string) => formData.get(name);

  return costingSheetSchema.safeParse({
    clientId: f("clientId"),
    clientName: f("clientName"),
    jobName: f("jobName"),
    product: f("product"),

    sheetLengthIn: f("sheetLengthIn"),
    sheetWidthIn: f("sheetWidthIn"),
    gsm: f("gsm"),
    paperType: f("paperType"),
    paperRate: f("paperRate"),

    actualSheets: f("actualSheets"),
    partLengthIn: f("partLengthIn"),
    partWidthIn: f("partWidthIn"),
    partsPerSheet: f("partsPerSheet"),
    jobLengthIn: f("jobLengthIn"),
    jobWidthIn: f("jobWidthIn"),
    ups: f("ups"),
    quotedQty: f("quotedQty"),

    printingType: f("printingType"),
    coloursNormal: f("coloursNormal"),
    coloursMetallicUv: f("coloursMetallicUv"),

    lamination: f("lamination") ?? "None",
    varnish: f("varnish"),
    hybridUv: f("hybridUv"),
    fullUv: f("fullUv"),
    spotUv: f("spotUv"),
    spotUvFrame: f("spotUvFrame"),

    foiling: f("foiling"),
    foilAreaLengthIn: f("foilAreaLengthIn"),
    foilAreaWidthIn: f("foilAreaWidthIn"),
    foiledSheets: f("foiledSheets"),
    foilBlockCharge: f("foilBlockCharge"),

    dieCharge: f("dieCharge"),
    dieCutting: f("dieCutting"),
    embossing: f("embossing"),
    embossingPolymers: f("embossingPolymers"),

    pasting: f("pasting") ?? "None",
    manualPastingCharge: f("manualPastingCharge"),

    labour: f("labour"),
    freight: f("freight"),
    pvc: f("pvc"),
    hslCoating: f("hslCoating"),
    primer: f("primer"),

    marginPct: f("marginPct"),
    marginMode: f("marginMode") ?? "gross_margin",

    notes: f("notes"),
  });
}

export const costingIdSchema = z.object({ id: z.string().uuid() });

export function parseCostingId(formData: FormData) {
  return costingIdSchema.safeParse({ id: formData.get("id") });
}
