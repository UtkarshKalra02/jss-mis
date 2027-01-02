import { z } from "zod";

import { jobCardStatusEnum, paperBundleEnum, supplyByEnum } from "@/db/schema/enums";

/**
 * Job card form contracts.
 *
 * TWO SEPARATE SCHEMAS, deliberately, because they are filled in by different
 * people at different times and one must never overwrite the other.
 *
 * `releaseSchema` is the plan: what is going to run, on what machine, with
 * whose paper and whose plate. It is typed before the card is printed.
 *
 * `executionSchema` is what actually happened: the final quantity, the
 * wastage, and a note. Those three are written by hand on the printed sheet on
 * the floor and transcribed afterwards (J4). Folding them into one schema
 * would mean a transcription posts the whole card back, and a stale plan field
 * in that submission would silently overwrite a corrected one.
 */

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a real date.");

/**
 * Absent and blank both mean "not given".
 *
 * `FormData.get()` returns null for a field the form did not render, and zod's
 * `.optional()` permits undefined rather than null — the mismatch that broke
 * every save on the delegation status form (G10). Everything optional read out
 * of a FormData goes through here.
 */
function absentOrBlank<T extends z.ZodType>(inner: T) {
  return z.preprocess((v) => (v === null || v === "" ? undefined : v), inner.optional());
}

export const supplyByValues = supplyByEnum.enumValues;
export const paperBundleValues = paperBundleEnum.enumValues;

/**
 * Quantity and bundle travel together or not at all.
 *
 * The same rule as the `job_card_paper_bundle_required` check constraint, said
 * again here so the person sees a sentence rather than a database error. Both
 * exist on purpose: the constraint is what guarantees it (non-negotiable 4),
 * this is what explains it.
 *
 * Applied at the parse sites rather than on `releaseSchema` itself, because a
 * refined schema can no longer be `.extend()`ed and `planSchema` extends it.
 */
export function withPaperPairing<T extends z.ZodObject>(schema: T) {
  return schema.superRefine((value, ctx) => {
    const v = value as {
      paperQty?: number;
      paperBundle?: string;
      paperSheetsPerBundle?: number;
    };
    if (v.paperQty !== undefined && v.paperBundle === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["paperBundle"],
        message: "Choose a bundle — a quantity on its own does not say how much paper.",
      });
    }

    /*
     * V1, and both halves matter. A manual bundle with no size counts nothing;
     * a fixed bundle carrying a size has two numbers claiming to be the same
     * fact, which is exactly what J18 removed `sheets_per_ream` to prevent.
     * The database refuses both combinations; this is the sentence version.
     */
    const manual = v.paperBundle === "Bundle";

    if (manual && v.paperSheetsPerBundle === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["paperSheetsPerBundle"],
        message: "Say how many sheets are in a bundle — 5 bundles says nothing without it.",
      });
    }

    if (!manual && v.paperSheetsPerBundle !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["paperSheetsPerBundle"],
        message:
          "A packet, ream or gross already has a fixed size. Choose Bundle to type your own.",
      });
    }
  });
}

export const releaseSchema = z.object({
  poItemId: z.uuid("Choose an item."),

  /**
   * Nullable in the database and optional here. Phase 4's planning board is
   * what schedules a day; releasing a card before then is legitimate and says
   * only that the job may go to the floor.
   */
  plannedDate: absentOrBlank(isoDate),

  plannedQty: absentOrBlank(
    z.coerce
      .number()
      .int("Quantity must be a whole number.")
      .positive("Quantity must be more than zero.")
      .max(99_999_999),
  ),

  paperSupplyBy: absentOrBlank(z.enum(supplyByValues)),
  plateSupplyBy: absentOrBlank(z.enum(supplyByValues)),
  plateJobId: absentOrBlank(z.string().trim().max(120)),

  /** A tick, not free text — the press list is seeded data (J10). */
  machineId: absentOrBlank(z.uuid()),

  /**
   * The pen-written half of the paper card, typed in when it is made.
   *
   * All optional at the database, because a card released before somebody has
   * chosen the stock is still a real card. The screen says what is still
   * missing rather than the schema refusing to save (J11).
   */
  checklistPaper: absentOrBlank(z.literal("on")),
  checklistPlates: absentOrBlank(z.literal("on")),
  checklistColour: absentOrBlank(z.literal("on")),

  paperSize: absentOrBlank(z.string().trim().max(120)),
  paperGsm: absentOrBlank(z.string().trim().max(60)),
  paperFinish: absentOrBlank(z.string().trim().max(60)),
  /** Which paper in the store, when the picker chose one (O2). Optional. */
  materialId: absentOrBlank(z.uuid()),
  /**
   * How many BUNDLES, and of what. Sheets are derived, never typed (J18).
   */
  paperQty: absentOrBlank(
    z.coerce
      .number()
      .positive("Quantity must be more than zero.")
      .max(9_999_999)
      /*
       * QUARTERS, not whole bundles (31 Dec 2026). Half a ream is a real
       * quantity in a godown. The bound is on the STEP rather than on being
       * whole: 2.37 reams is not something anybody hands over, and it would
       * print 1,185 sheets off a typo. Multiplying by 4 before the test
       * avoids asking a float whether 2.5 %% 0.25 is exactly zero.
       */
      .refine((n) => Number.isInteger(n * 4), {
        message: "Quantity goes in whole bundles or quarters — 2, 2.25, 2.5, 2.75.",
      }),
  ),
  paperBundle: absentOrBlank(z.enum(paperBundleValues)),

  /** Sheets in one bundle — the manual bundle only (V1). */
  paperSheetsPerBundle: absentOrBlank(
    z.coerce
      .number()
      .int("Sheets per bundle must be a whole number.")
      .positive("Sheets per bundle must be more than zero.")
      .max(9_999_999),
  ),

  /** How many pieces each parent sheet is cut into. Blank means uncut. */
  paperParts: absentOrBlank(
    z.coerce
      .number()
      .int("Parts must be a whole number.")
      .positive("Parts must be at least one.")
      .max(1_000),
  ),

  /**
   * Pieces per press sheet (section Y). Blank means NOT RECORDED, never 1 —
   * the pieces figure reports nothing rather than assuming single-up.
   */
  ups: absentOrBlank(
    z.coerce
      .number()
      .int("Ups must be a whole number.")
      .positive("Ups must be at least one.")
      .max(10_000),
  ),

  paperRemarks: absentOrBlank(z.string().trim().max(500)),

  execNoOfColours: absentOrBlank(z.string().trim().max(60)),
  execPantone: absentOrBlank(z.string().trim().max(120)),

  fabricationRemarks: absentOrBlank(z.string().trim().max(1000)),

  notes: absentOrBlank(z.string().trim().max(1000)),

  /**
   * Run-scope fabrication answers — new die or old, and so on.
   *
   * Parallel arrays, one entry per option the DESIGN has that asks a run-scope
   * question. Same shape and same reason as the design form's (F20).
   */
  fabricationOptionIds: z.array(z.string().trim()).default([]),
  fabricationValueIds: z.array(z.string().trim()).default([]),
  /** Every option the form rendered, ticked or not — see cardSelectionsFrom. */
  fabricationSeenOptionIds: z.array(z.string().trim()).default([]),

  /**
   * Ganging, decided while the card is raised (J15).
   *
   * It used to be reachable only after the card existed, from the Item
   * Tracker's job cards panel — which was the only place a card was visible at
   * all (H6). But the decision is made at release: Preeti looks at a small job
   * and asks whether it goes on its own plate or joins somebody else's sheet.
   * Asking afterwards means the card is raised standalone and then corrected.
   *
   * Absent means standalone, which is the overwhelming majority (H1).
   */
  gangPressRunId: absentOrBlank(z.uuid()),
  gangNewRun: absentOrBlank(z.literal("1")),

  /**
   * The second-card acknowledgement (J3).
   *
   * A repeat or split run is legitimate — spec section 3 says a PO item may
   * have several job cards — so a second release warns rather than blocks. It
   * rides on the button's own name/value rather than a state-driven hidden
   * input, for the reason F20 found on the PO form: a click submits before
   * React re-renders, so a state-driven flag arrives one submit late and the
   * form asks the same question twice.
   */
  confirmSecondCard: absentOrBlank(z.literal("1")),
});

export type ReleaseInput = z.infer<typeof releaseSchema>;

/**
 * Editing the plan on a card that already exists.
 *
 * The same fields minus the item, which cannot move: a card covers exactly one
 * PO item (H1) and repointing it would silently rewrite what was printed. And
 * minus the second-card question, which is only asked once.
 *
 * This exists because the card is a DOCUMENT somebody types before printing
 * it, and a typo in the sheet size should not mean removing the card and
 * releasing another — that burns a JC number for a corrected sentence.
 */
export const planSchema = releaseSchema
  .omit({ poItemId: true, confirmSecondCard: true })
  .extend({ id: z.uuid() });

export type PlanInput = z.infer<typeof planSchema>;

/**
 * Every plain field on the card form, named once.
 *
 * parseReleaseForm fails when poItemId is absent — which it is for both of the
 * parsers below, since neither asks for one — and a failed safeParse carries no
 * data, so the spread of `base.data` contributes nothing and EVERY TYPED FIELD
 * IS SILENTLY DROPPED while the parse still reports success. That is the worst
 * shape a bug can have here: a clerk fills in the paper, presses save, is told
 * it worked, and the card is empty.
 *
 * So the raw values are re-read. This list is shared rather than written out
 * per parser, because three copies is three places to add a column and two to
 * forget — and forgetting is invisible, by exactly the mechanism above.
 */
const CARD_FIELDS = [
  "plannedDate",
  "plannedQty",
  "paperSupplyBy",
  "plateSupplyBy",
  "plateJobId",
  "machineId",
  "checklistPaper",
  "checklistPlates",
  "checklistColour",
  "paperSize",
  "paperGsm",
  "paperFinish",
  "materialId",
  "paperQty",
  "paperBundle",
  "paperSheetsPerBundle",
  "paperParts",
  "ups",
  "paperRemarks",
  "execNoOfColours",
  "execPantone",
  "fabricationRemarks",
  "notes",
] as const;

function rawCardFields(formData: FormData) {
  return {
    ...Object.fromEntries(CARD_FIELDS.map((k) => [k, formData.get(k)])),
    fabricationOptionIds: formData.getAll("fabricationOptionId").map(String),
    fabricationValueIds: formData.getAll("fabricationValueId").map(String),
    fabricationSeenOptionIds: formData.getAll("fabricationSeenOptionId").map(String),
  };
}

export function parsePlanForm(formData: FormData) {
  const base = parseReleaseForm(formData);
  return withPaperPairing(planSchema).safeParse({
    ...(base.success ? base.data : {}),
    id: formData.get("id"),
    /* See CARD_FIELDS: without this the whole form is silently discarded. */
    ...rawCardFields(formData),
  });
}

export function parseReleaseForm(formData: FormData) {
  return withPaperPairing(releaseSchema).safeParse({
    poItemId: formData.get("poItemId"),
    plannedDate: formData.get("plannedDate"),
    plannedQty: formData.get("plannedQty"),
    paperSupplyBy: formData.get("paperSupplyBy"),
    plateSupplyBy: formData.get("plateSupplyBy"),
    plateJobId: formData.get("plateJobId"),
    machineId: formData.get("machineId"),
    checklistPaper: formData.get("checklistPaper"),
    checklistPlates: formData.get("checklistPlates"),
    checklistColour: formData.get("checklistColour"),
    paperSize: formData.get("paperSize"),
    paperGsm: formData.get("paperGsm"),
    paperFinish: formData.get("paperFinish"),
    materialId: formData.get("materialId"),
    paperQty: formData.get("paperQty"),
    paperBundle: formData.get("paperBundle"),
    paperParts: formData.get("paperParts"),
    ups: formData.get("ups"),
    paperRemarks: formData.get("paperRemarks"),
    execNoOfColours: formData.get("execNoOfColours"),
    execPantone: formData.get("execPantone"),
    fabricationRemarks: formData.get("fabricationRemarks"),
    notes: formData.get("notes"),
    fabricationOptionIds: formData.getAll("fabricationOptionId").map(String),
    fabricationValueIds: formData.getAll("fabricationValueId").map(String),
    fabricationSeenOptionIds: formData.getAll("fabricationSeenOptionId").map(String),
    gangPressRunId: formData.get("gangPressRunId"),
    gangNewRun: formData.get("gangNewRun"),
    confirmSecondCard: formData.get("confirmSecondCard"),
  });
}

/**
 * The three fields transcribed back off the paper card after the run.
 *
 * `finalQty` is not capped against `plannedQty`. An over-run is ordinary on a
 * press, and a rule refusing the true number would be answered by typing a
 * false one — the same reasoning that made the duplicate PO number a warning
 * rather than a constraint (F7).
 */
/**
 * Raising a card for a party's consignment, with the whole spec typed in
 * (1 Jan 2027).
 *
 * Utkarsh: *"when you make the job work job card, it should give options to
 * add all things manually."* It used to write three columns — the number, the
 * date, and "Planned" — leaving the other twenty-five NULL, so the card was
 * born empty and the printed sheet came out as ruled lines for somebody to
 * fill in by hand. Nothing was inherited because a consignment has no design
 * behind it, and for job work JSS sometimes buys the paper or makes the plate
 * itself.
 *
 * BUILT FROM releaseSchema RATHER THAN RETYPED. The edit form on the card page
 * already accepts every one of these fields; defining a second list here would
 * be two places to add a column and one place to forget. The only difference
 * is the anchor: a consignment instead of a PO item.
 */
export const raiseJobWorkCardSchema = releaseSchema
  .omit({ poItemId: true, confirmSecondCard: true })
  .extend({ jobWorkInId: z.uuid() });

export type RaiseJobWorkCardInput = z.infer<typeof raiseJobWorkCardSchema>;

export function parseRaiseJobWorkCardForm(formData: FormData) {
  return withPaperPairing(raiseJobWorkCardSchema).safeParse({
    jobWorkInId: formData.get("jobWorkInId"),
    /* See CARD_FIELDS. The first draft of this spread parseReleaseForm's data
       and nothing else, which parsed "successfully" and kept exactly one field:
       the consignment id. Measured, not guessed. */
    ...rawCardFields(formData),
  });
}

export const executionSchema = z.object({
  id: z.uuid(),

  finalQty: absentOrBlank(
    z.coerce
      .number()
      .int("Final quantity must be a whole number.")
      .min(0, "Final quantity cannot be negative.")
      .max(99_999_999),
  ),

  wastageQty: absentOrBlank(
    z.coerce
      .number()
      .int("Wastage must be a whole number.")
      .min(0, "Wastage cannot be negative.")
      .max(99_999_999),
  ),

  executionRemarks: absentOrBlank(z.string().trim().max(1000)),
});

export type ExecutionInput = z.infer<typeof executionSchema>;

export function parseExecutionForm(formData: FormData) {
  return executionSchema.safeParse({
    id: formData.get("id"),
    finalQty: formData.get("finalQty"),
    wastageQty: formData.get("wastageQty"),
    executionRemarks: formData.get("executionRemarks"),
  });
}

/**
 * The card's fabrication answers, as selections to write (J24).
 *
 * THREE STATES OUT OF TWO ARRAYS. `fabricationSeenOptionId` carries every
 * option the form actually rendered; `fabricationOptionId` carries the ones
 * that were ticked. Seen and ticked is "this job has it"; seen and not ticked
 * is "this job does NOT", which is the row that overrides a design; not seen at
 * all produces no row, so the card keeps no opinion and the design stands.
 *
 * The seen list is its OWN array rather than a third parallel one, because only
 * ticked options carry values, and pairing ticks against everything would
 * misalign the moment somebody unticks the first row — putting one option's
 * value on another, which the composite foreign key would then refuse in a way
 * nobody could read.
 */
export function cardSelectionsFrom(input: {
  fabricationOptionIds: string[];
  fabricationValueIds: string[];
  fabricationSeenOptionIds: string[];
}) {
  const ticked = new Map(
    input.fabricationOptionIds.map((optionId, i) => [
      optionId,
      input.fabricationValueIds[i]?.length ? input.fabricationValueIds[i]! : null,
    ]),
  );

  // A form that rendered nothing writes nothing, which is how a card raised
  // before this existed keeps deferring to its design.
  const seen = input.fabricationSeenOptionIds.length
    ? input.fabricationSeenOptionIds
    : [...ticked.keys()];

  return [...new Set(seen)].map((optionId) => ({
    optionId,
    applies: ticked.has(optionId),
    valueId: ticked.get(optionId) ?? null,
  }));
}

export const jobCardStatuses = jobCardStatusEnum.enumValues;

/**
 * Moving a card's status, including cancelling it.
 *
 * `holdReason` is required for On Hold and refused everywhere else. The
 * database enforces the first half already — `job_card_hold_reason_required`
 * is a CHECK — and this turns a constraint-violation string into a sentence
 * naming the field, the same way the tooling form does for a self-replacing
 * tool.
 *
 * The mirror of that rule is the one easy to forget: moving OFF On Hold must
 * CLEAR the reason, or a card reads as running while still displaying why it
 * was stopped. Same shape as F16 clearing approved_at when a design moves off
 * Approved.
 */
export const jobCardStatusSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(jobCardStatuses),
    holdReason: absentOrBlank(z.string().trim().max(500)),
  })
  .refine((v) => v.status !== "On Hold" || (v.holdReason?.length ?? 0) > 0, {
    message: "Say why it is on hold — a card on hold with no reason is one nobody can unblock.",
    path: ["holdReason"],
  });

export type JobCardStatusInput = z.infer<typeof jobCardStatusSchema>;

export function parseJobCardStatusForm(formData: FormData) {
  return jobCardStatusSchema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
    holdReason: formData.get("holdReason"),
  });
}

/* -------------------------------------------------------------------------- */
/* Raising several cards on one plate (J20)                                    */
/* -------------------------------------------------------------------------- */

/**
 * The bulk release: several items, one plate, one submit.
 *
 * A SEPARATE SCHEMA FROM `releaseSchema`, not an array of it, because the two
 * describe different things. A single release fills in one card completely.
 * This fills in the PLATE — which is a `press_run` (H1, J15) — and then only
 * the two facts that genuinely differ per item: which item, and how many.
 *
 * Everything else a card can carry (fabrication answers, checklists, notes,
 * colours, Pantone) is deliberately absent. Five items' worth of those on one
 * screen is worse than five trips through the single form, which is the
 * tedium this exists to remove. The cards are raised here and edited
 * individually afterwards.
 *
 * ONE PLANNED DATE FOR THE WHOLE PLATE. One plate is one trip through the
 * press, so the run's date is every card's planned date. There is no per-item
 * date field to disagree with it.
 */
export const bulkReleaseSchema = z
  .object({
    /** The plate's date, and therefore every card's planned date. */
    runDate: isoDate,

    /**
     * At least two. A plate holding one job is an ordinary release, and the
     * single form does it better — the same threshold H8 uses before it
     * collapses a run on Stage Update.
     */
    poItemIds: z
      .array(z.uuid("Choose items from the list."))
      .min(2, "Choose at least two items to put on one plate."),

    /**
     * Planned quantity per item, positionally matched to `poItemIds`.
     *
     * Parallel arrays, the same shape and the same reason as the fabrication
     * answers (F20): a FormData carries repeated fields, not objects. Blank
     * means "all of what is still owed", which the action fills in from the
     * view so there is one definition of pending (non-negotiable 2).
     */
    plannedQtys: z.array(absentOrBlank(
      z.coerce
        .number()
        .int("Quantity must be a whole number.")
        .positive("Quantity must be more than zero.")
        .max(99_999_999),
    )),

    machineId: absentOrBlank(z.uuid()),

    paperSize: absentOrBlank(z.string().trim().max(120)),
    paperGsm: absentOrBlank(z.string().trim().max(60)),
    paperFinish: absentOrBlank(z.string().trim().max(60)),
    paperQty: absentOrBlank(
      z.coerce
        .number()
        .positive("Quantity must be more than zero.")
        .max(9_999_999)
        /*
         * QUARTERS, not whole bundles (31 Dec 2026). Half a ream is a real
         * quantity in a godown. The bound is on the step rather than on
         * being whole: 2.37 reams is not a thing anybody hands over, and it
         * would print 1,185 sheets off a typo. Multiplying by 4 before
         * testing avoids asking a float whether 2.5 % 0.25 is exactly zero.
         */
        .refine((n) => Number.isInteger(n * 4), {
          message: "Quantity goes in whole bundles or quarters — 2, 2.25, 2.5, 2.75.",
        }),
    ),
    paperBundle: absentOrBlank(z.enum(paperBundleValues)),

    /** Sheets in one bundle — the manual bundle only (V1). */
    paperSheetsPerBundle: absentOrBlank(
      z.coerce
        .number()
        .int("Sheets per bundle must be a whole number.")
        .positive("Sheets per bundle must be more than zero.")
        .max(9_999_999),
    ),
    paperParts: absentOrBlank(
      z.coerce
        .number()
        .int("Parts must be a whole number.")
        .positive("Parts must be at least one.")
        .max(1_000),
    ),
    paperRemarks: absentOrBlank(z.string().trim().max(500)),

    plateJobId: absentOrBlank(z.string().trim().max(120)),
    paperSupplyBy: absentOrBlank(z.enum(supplyByValues)),
    plateSupplyBy: absentOrBlank(z.enum(supplyByValues)),

    notes: absentOrBlank(z.string().trim().max(500)),

    /** J3's second-card question, asked once for the whole batch. */
    confirmSecondCards: absentOrBlank(z.literal("1")),
  })
  .superRefine((v, ctx) => {
    // The two arrays are one table read column-wise. A length mismatch means
    // the form and the action disagree about which quantity belongs to which
    // item, and guessing at that would put a quantity on the wrong client's job.
    // The same item twice would raise two numbered cards for one job on one
    // plate. The picker cannot produce it — it holds a Set — but a hand-edited
    // URL can, and a JC number spent on a duplicate is not reclaimable.
    if (new Set(v.poItemIds).size !== v.poItemIds.length) {
      ctx.addIssue({
        code: "custom",
        path: ["poItemIds"],
        message: "The same item is on that plate twice. Choose it once.",
      });
    }

    if (v.plannedQtys.length !== v.poItemIds.length) {
      ctx.addIssue({
        code: "custom",
        path: ["plannedQtys"],
        message: "Those items and quantities do not line up. Reload the page and try again.",
      });
    }

    if (v.paperQty !== undefined && v.paperBundle === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["paperBundle"],
        message: "Choose a bundle — a quantity on its own does not say how much paper.",
      });
    }

    // V1, the same rule the single release and the run sheet carry.
    const manual = v.paperBundle === "Bundle";

    if (manual && v.paperSheetsPerBundle === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["paperSheetsPerBundle"],
        message: "Say how many sheets are in a bundle — 5 bundles says nothing without it.",
      });
    }

    if (!manual && v.paperSheetsPerBundle !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["paperSheetsPerBundle"],
        message:
          "A packet, ream or gross already has a fixed size. Choose Bundle to type your own.",
      });
    }
  });

export type BulkReleaseInput = z.infer<typeof bulkReleaseSchema>;

export function parseBulkReleaseForm(formData: FormData) {
  return bulkReleaseSchema.safeParse({
    runDate: formData.get("runDate"),
    poItemIds: formData.getAll("poItemId").map(String),
    plannedQtys: formData.getAll("plannedQty").map(String),
    ...Object.fromEntries(
      [
        "machineId",
        "paperSize",
        "paperGsm",
        "paperFinish",
        "paperQty",
        "paperBundle",
        "paperSheetsPerBundle",
        "paperParts",
        "paperRemarks",
        "plateJobId",
        "paperSupplyBy",
        "plateSupplyBy",
        "notes",
        "confirmSecondCards",
      ].map((k) => [k, formData.get(k)]),
    ),
  });
}

/* -------------------------------------------------------------------------- */
/* Adding and removing the items a card covers (J25)                           */
/* -------------------------------------------------------------------------- */

/**
 * Putting another item on a card that already exists.
 *
 * The quantity is optional and defaults to what is still owed on that item, the
 * same rule the release form uses — read through the view so there is one
 * definition of pending (non-negotiable 2).
 */
export const addCardItemSchema = z.object({
  jobCardId: z.uuid(),
  poItemId: z.uuid("Choose an item."),
  plannedQty: absentOrBlank(
    z.coerce
      .number()
      .int("Quantity must be a whole number.")
      .positive("Quantity must be more than zero.")
      .max(99_999_999),
  ),
});

export function parseAddCardItemForm(formData: FormData) {
  return addCardItemSchema.safeParse({
    jobCardId: formData.get("jobCardId"),
    poItemId: formData.get("poItemId"),
    plannedQty: formData.get("plannedQty"),
  });
}

export const removeCardItemSchema = z.object({
  jobCardId: z.uuid(),
  poItemId: z.uuid(),
});

export function parseRemoveCardItemForm(formData: FormData) {
  return removeCardItemSchema.safeParse({
    jobCardId: formData.get("jobCardId"),
    poItemId: formData.get("poItemId"),
  });
}

