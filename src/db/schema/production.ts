import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns } from "./_shared";
import { jobCardStatusEnum, paperBundleEnum, planKindEnum, supplyByEnum } from "./enums";
import { material } from "./materials";
import { poItem } from "./order";
import { stage } from "./reference";
import { appUser } from "./users";

/* -------------------------------------------------------------------------- */
/* machine                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The presses. A short, seeded list the job card ticks one of.
 *
 * This started as free text on `job_card`, on the reasoning that there was no
 * machine master and inventing one would be a table nobody maintains. The
 * paper job card settled it: Machine Detail there is a printed TICK LIST of
 * the actual presses, not a blank. A master exists — it has just been on
 * paper.
 *
 * A TABLE RATHER THAN AN ENUM, for the reason stages are a table (C3): the
 * list belongs to this factory and changes when a press is bought or sold,
 * which should be a row rather than a migration and a deploy.
 */
export const machine = pgTable(
  "machine",
  {
    ...baseColumns(),

    code: text().notNull(),

    /** As the floor says it: "SM-72 — 6 Colour". */
    name: text().notNull(),

    /** Sheet size the press takes, printed beside the name: 20" x 28.5". */
    sheetSize: text(),

    sequence: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("machine_code_key")
      .on(t.code)
      .where(sql`${t.deletedAt} is null`),
    index("machine_sequence_idx").on(t.sequence),
  ],
);

/* -------------------------------------------------------------------------- */
/* press_run                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * One trip through the press — a plate that ran on a machine on a day.
 *
 * Exists to represent GANGING: three to eight times a month, items from
 * DIFFERENT clients are printed together on one plate to fill a sheet. Until
 * now the system could not say so, so the Item Tracker implied every job ran
 * standalone, which was false about roughly one job in twenty.
 *
 * IT SITS ABOVE JOB CARDS, NOT BELOW THEM. `job_card.po_item_id` is unchanged
 * and still NOT NULL: one job card is still exactly one PO item (spec section
 * 3). What ganging adds is that several job cards may point at the same press
 * run. Nothing about the one-item-per-card rule is loosened — see decision H1.
 *
 * CROSS-CLIENT IS THE POINT, and this table therefore has NO client column and
 * NO cross-client constraint. The triggers from migration 0001 that refuse a
 * mixed-client dispatch or invoice (C8) deliberately do not extend here: on a
 * challan a second client is a mistake, and on a plate it is the whole reason
 * the plate exists. Anybody later "fixing" that inconsistency would be breaking
 * this feature (H3).
 *
 * There is deliberately no status column. See H5: "open" on the add-to-run
 * screen means RECENT, because a press run is a thing that happened on a date
 * rather than a thing that is open or closed, and inventing a lifecycle nobody
 * asked for is how a minority-case feature grows a workflow.
 */
export const pressRun = pgTable(
  "press_run",
  {
    ...baseColumns(),

    /** PR-YYYY-NNNN, financial year, from the shared allocator (C7). */
    runNo: text().notNull(),

    runDate: date().notNull(),

    /**
     * Free text, and nullable, because there is no machine master to reference.
     * A text column that is honest about being a note beats a foreign key to a
     * table that does not exist.
     */
    machine: text(),

    /**
     * Which press, as a foreign key (J15).
     *
     * `machine` above is the original free text from H1 and is left readable
     * for any row that predates this. Nothing writes it any more; the screens
     * prefer `machine_id` and fall back. Dropping it would be a second
     * destructive migration a day after 0021, for a column that costs nothing
     * where it is.
     */
    machineId: uuid().references(() => machine.id),

    /* ---------------------------------------------------------------------- */
    /* The sheet — shared by every job ganged onto it                          */
    /* ---------------------------------------------------------------------- */

    /**
     * ONE sheet, entered once, for the whole plate (J15).
     *
     * These are the same facts `job_card` carries, and they are here because a
     * ganged run has ONE of each: one parent sheet, one plate, one supply
     * arrangement. Holding them per card would let two cards on one plate
     * disagree about what they are printing on, and the wrong one would always
     * be whichever nobody updated — the failure I7 removed design.die_id to
     * avoid.
     *
     * THE RULE THAT KEEPS THEM HONEST: when a card is on a run, the RUN wins.
     * A card's own paper and plate columns go dormant while it is ganged, one
     * direction, no ambiguity. `resolvedSheet()` in the job-cards module is the
     * only place that resolution happens.
     */
    paperSize: text(),
    paperGsm: text(),
    paperFinish: text(),
    /*
     * QUARTERS ALLOWED (31 Dec 2026). Half a ream is a real quantity in a
     * godown, so this is numeric, not integer — and the type matters more than
     * the validator: Postgres ROUNDS on assignment to integer rather than
     * refusing, so 2.5 reams reaching an integer column became 3, which is 500
     * sheets out of nowhere in the figure the godown issues against.
     *
     * Read back as a string by the driver and converted to a number at the
     * query boundary, the way costing handles money. Everything downstream —
     * paperCount(), the printed card — still takes a number.
     */
    paperQty: numeric({ precision: 12, scale: 2 }),
    paperBundle: paperBundleEnum(),
    /**
     * Sheets in one bundle, when the bundle is the manual kind (V1).
     *
     * NULL for Packet, Ream and Gross, whose sizes are fixed in paper.ts —
     * enforced by `*_sheets_per_bundle_pairing`, so a Packet carrying a size
     * of 460 is not a row this database will hold. That mutual exclusion is
     * how J18's objection survives a typed size: still one source, never two.
     */
    paperSheetsPerBundle: integer(),
    paperParts: integer(),
    paperRemarks: text(),

    plateJobId: text(),
    paperSupplyBy: supplyByEnum(),
    plateSupplyBy: supplyByEnum(),

    /* ---------------------------------------------------------------------- */
    /* Transcribed back from the printed run sheet                             */
    /* ---------------------------------------------------------------------- */

    /**
     * ONE set of figures for the whole plate, not one per client.
     *
     * The press produced a number of sheets; how that divides between the
     * clients on it is a separate question, and often does not need answering.
     * Where it does, the per-card figures are still there and optional — the
     * run sheet leaves space to write the split by hand and this remark is
     * where it gets typed (J15).
     */
    finalQty: integer(),
    wastageQty: integer(),
    executionRemarks: text(),

    notes: text(),
  },
  (t) => [
    uniqueIndex("press_run_no_key")
      .on(t.runNo)
      .where(sql`${t.deletedAt} is null`),
    index("press_run_date_idx").on(t.runDate),

    check("press_run_final_qty_non_negative", sql`${t.finalQty} is null or ${t.finalQty} >= 0`),
    check(
      "press_run_wastage_qty_non_negative",
      sql`${t.wastageQty} is null or ${t.wastageQty} >= 0`,
    ),
    check("press_run_paper_qty_positive", sql`${t.paperQty} is null or ${t.paperQty} > 0`),
    /*
     * Multiples of a quarter: halves and quarters, nothing else. numeric(12,2)
     * on its own would admit 2.37 reams, which is not a thing anybody hands
     * over and which would print 1,185 sheets off a typo. One line to loosen.
     */
    check(
      "press_run_paper_qty_quarter",
      sql`${t.paperQty} is null or mod(${t.paperQty}, 0.25) = 0`,
    ),
    check("press_run_paper_parts_positive", sql`${t.paperParts} is null or ${t.paperParts} > 0`),
    // Same pairing rule as the card's — see job_card_paper_bundle_required.
    /**
     * V1. A manual bundle must say its size; a fixed one must not. Both halves
     * matter — without the ELSE, a Packet could carry a 460 beside it and the
     * screen would have to choose which to believe.
     *
     * Written against `paper_bundle::text` rather than the enum value, as the
     * migration is: drizzle-kit applies pending migrations in one transaction,
     * and Postgres will not let an enum value be used in the transaction that
     * added it.
     */
    check(
      "press_run_sheets_per_bundle_pairing",
      sql`case when ${t.paperBundle}::text = 'Bundle'
            then ${t.paperSheetsPerBundle} is not null and ${t.paperSheetsPerBundle} > 0
            else ${t.paperSheetsPerBundle} is null end`,
    ),
    check(
      "press_run_paper_bundle_required",
      sql`${t.paperQty} is null or ${t.paperBundle} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_card                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One job card covers exactly ONE po_item, but a po_item may have several job
 * cards — repeat runs and split runs.
 *
 * Since press runs (H1) a job card may ALSO belong to a gang, which is a
 * grouping above this table rather than a loosening of it: po_item_id is still
 * NOT NULL and still singular.
 */
export const jobCard = pgTable(
  "job_card",
  {
    ...baseColumns(),

    /** JC-YYYY-NNNN, financial year. */
    jcNo: text().notNull(),

    /**
     * WHICH ITEMS THIS CARD COVERS LIVES IN `job_card_item` (J25).
     *
     * It used to be `po_item_id` here, NOT NULL, one card to one item — spec
     * section 3's spine rule. A card now covers one or more, because a repeat
     * of the same printing was costing a whole new card each time.
     *
     * Quantity moved with it: a card covering three items has three
     * quantities, and one column could only hold a total that agreed with none
     * of them.
     */

    /** Which day it is scheduled to run. */
    plannedDate: date(),

    status: jobCardStatusEnum().notNull().default("Planned"),
    holdReason: text(),
    notes: text(),

    /* ---------------------------------------------------------------------- */
    /* The printed card                                                        */
    /* ---------------------------------------------------------------------- */

    /**
     * Who supplies the paper, and who supplies the plate.
     *
     * Both nullable, because both are genuinely unknown on a card released
     * before anybody has decided — and a default of 'Press' would be a guess
     * printed as a fact on the sheet the floor works from.
     */
    paperSupplyBy: supplyByEnum(),
    plateSupplyBy: supplyByEnum(),

    /** The plate's own identifier, as the party or the platemaker gave it. */
    plateJobId: text(),

    /**
     * Which press. A tick on the paper card, so a foreign key here.
     *
     * Replaced the free-text `machine_detail` this table carried for two days:
     * the paper job card prints a tick list of the actual presses, which means
     * the machine master the free text was excused by does exist. See J10.
     */
    machineId: uuid().references(() => machine.id),

    /* ---------------------------------------------------------------------- */
    /* Typed in when the card is made — the pen-written half of the paper form  */
    /* ---------------------------------------------------------------------- */

    /**
     * The card's top-left check list: paper, plates, colour.
     *
     * Three ticks that are, on paper, the readiness gate the BMP calls kitting
     * — is the material here, is the plate made, is the colour settled. They
     * are recorded, not enforced: nothing refuses to print a card with all
     * three clear, because the paper form never did either (J11).
     */
    checklistPaper: boolean().notNull().default(false),
    checklistPlates: boolean().notNull().default(false),
    checklistColour: boolean().notNull().default(false),

    /**
     * The card's PAPER DETAIL band.
     *
     * NOT derived from the design, and that is not duplication. `design.job_size`
     * is the FINISHED size of the job; `paper_size` here is the parent sheet the
     * run prints on — 25" x 36" against a carton a fraction of that. They are
     * different facts about different things, and the sheet is a decision made
     * per run out of what stock is in the building.
     */
    paperSize: text(),
    paperGsm: text(),
    paperFinish: text(),

    /**
     * WHICH paper, from the stock master (O2) — chosen on the release form
     * from what is in the store, nearest GSM first.
     *
     * Nullable: cards released before the master existed, and a paper the
     * store does not hold (party-supplied, say), keep the three text fields
     * above and nothing else. When this is set the three are filled from it,
     * so the printed card reads the same either way.
     *
     * Setting this DOES NOT MOVE STOCK (O3). The issue is a separate row a
     * person enters, offered pre-filled from the card's page.
     */
    materialId: uuid().references(() => material.id),

    /**
     * How much paper, in the bundles the godown deals in (J18).
     *
     * `paper_qty` counts BUNDLES, not sheets — 5 means five packets or five
     * reams depending on `paper_bundle`, and the two are meaningless apart,
     * which the check constraint below enforces rather than leaves to the form.
     *
     * `paper_parts` is how many pieces each parent sheet is cut into before it
     * reaches the press. 1 and null both mean uncut.
     *
     * NEITHER TOTAL IS STORED. Parent sheets and press sheets are both derived
     * by `paperCount()` wherever they are shown, on non-negotiable 2's rule:
     * a stored total is right until somebody corrects the quantity.
     */
    /*
     * QUARTERS ALLOWED (31 Dec 2026). Half a ream is a real quantity in a
     * godown, so this is numeric, not integer — and the type matters more than
     * the validator: Postgres ROUNDS on assignment to integer rather than
     * refusing, so 2.5 reams reaching an integer column became 3, which is 500
     * sheets out of nowhere in the figure the godown issues against.
     *
     * Read back as a string by the driver and converted to a number at the
     * query boundary, the way costing handles money. Everything downstream —
     * paperCount(), the printed card — still takes a number.
     */
    paperQty: numeric({ precision: 12, scale: 2 }),
    paperBundle: paperBundleEnum(),
    /**
     * Sheets in one bundle, when the bundle is the manual kind (V1).
     *
     * NULL for Packet, Ream and Gross, whose sizes are fixed in paper.ts —
     * enforced by `*_sheets_per_bundle_pairing`, so a Packet carrying a size
     * of 460 is not a row this database will hold. That mutual exclusion is
     * how J18's objection survives a typed size: still one source, never two.
     */
    paperSheetsPerBundle: integer(),
    paperParts: integer(),

    /**
     * How many finished pieces are printed on one press sheet (section Y).
     *
     * The third multiplier in the chain J18 started, and the one that makes the
     * card answer "will this run make enough?":
     *
     *   parent sheets = bundles × sheets-per-bundle   — what leaves the godown
     *   press sheets  = parent sheets × parts         — the run length
     *   pieces        = press sheets × ups            — what the client gets
     *
     * NULL means NOT RECORDED, not 1. Every card entered before this genuinely
     * has no ups, and defaulting them to single-up would assert something about
     * them that nobody has checked — the committed_date rule (F8). `parts` can
     * default to 1 because uncut is a real state; a sheet with no ups is not.
     *
     * The pieces figure itself is never stored. `paperCount()` derives it
     * wherever it is shown, like the other two totals (non-negotiable 2).
     */
    ups: integer(),

    paperRemarks: text(),

    /**
     * The card's JOB EXECUTION band, minus the three that stay blank.
     *
     * Number of colours and the Pantone shade are decided before the sheet is
     * printed and are therefore printed on it. Final quantity, wastage and the
     * execution remark are the only things on the page left empty (J4).
     *
     * `exec_size` and `exec_planning` were dropped in J18. The size on this
     * band duplicated the paper detail band's, and the planning note said what
     * `planned_date` and the fabrication answers already said.
     *
     * `exec_pantone` is free text and is NOT `tooling.pantone_no`. That one
     * identifies a physical ink or plate in the register; this one tells the
     * press what to mix for this run, and must print whether or not a tooling
     * row exists — which for most cards it does not.
     */
    execNoOfColours: text(),
    execPantone: text(),

    /** The card's Fabrication Detail remarks line. Printed, not hand-written. */
    fabricationRemarks: text(),

    /* ---------------------------------------------------------------------- */
    /* Transcribed back from the paper card after the run                      */
    /* ---------------------------------------------------------------------- */

    /**
     * WRITTEN BY HAND ON THE FLOOR FIRST, then typed in.
     *
     * These three are the only fields on this table that exist to be filled in
     * AFTER the card has been printed and worked from. The printed card leaves
     * them blank on purpose (decision J4) — the numbers do not exist when the
     * sheet goes out — and somebody transcribes them afterwards so the record
     * is not only on paper.
     *
     * `final_qty` is NOT capped at planned_qty. Over-runs are ordinary on a
     * press, and a constraint that refuses the true number would be answered
     * by typing a false one.
     */
    finalQty: integer(),
    wastageQty: integer(),
    executionRemarks: text(),

    /**
     * The gang this card was printed in, when it was ganged at all.
     *
     * NULLABLE, and that is the design rather than a convenience: the
     * overwhelming majority of job cards are not ganged and must stay exactly
     * as they were. A null here means "printed on its own", which is both the
     * common case and the honest default for every card that already exists.
     */
    pressRunId: uuid().references(() => pressRun.id),
  },
  (t) => [
    uniqueIndex("job_card_no_key")
      .on(t.jcNo)
      .where(sql`${t.deletedAt} is null`),
    index("job_card_press_run_idx").on(t.pressRunId),
    index("job_card_material_idx").on(t.materialId),
    index("job_card_planned_date_idx").on(t.plannedDate),
    index("job_card_status_idx").on(t.status),

    // A job card on hold without a reason is a job card nobody can unblock.
    check(
      "job_card_hold_reason_required",
      sql`${t.status} <> 'On Hold' or (${t.holdReason} is not null and length(trim(${t.holdReason})) > 0)`,
    ),

    // Non-negative, and nothing more. A ceiling on final_qty would refuse a
    // genuine over-run; see the column comment.
    check("job_card_final_qty_non_negative", sql`${t.finalQty} is null or ${t.finalQty} >= 0`),
    check(
      "job_card_wastage_qty_non_negative",
      sql`${t.wastageQty} is null or ${t.wastageQty} >= 0`,
    ),
    check("job_card_paper_qty_positive", sql`${t.paperQty} is null or ${t.paperQty} > 0`),
    /* Quarters only — see press_run_paper_qty_quarter. */
    check(
      "job_card_paper_qty_quarter",
      sql`${t.paperQty} is null or mod(${t.paperQty}, 0.25) = 0`,
    ),
    check("job_card_paper_parts_positive", sql`${t.paperParts} is null or ${t.paperParts} > 0`),

    /**
     * Zero ups is not "none per sheet", it is a typo — and it would make the
     * pieces figure read zero, which looks like a finished answer rather than
     * a missing one (section Y).
     */
    check("job_card_ups_positive", sql`${t.ups} is null or ${t.ups} > 0`),

    // A quantity with no bundle is not a fact — 5 of what? The pair travels
    // together or not at all, and the database says so rather than trusting
    // every form that will ever write here.
    /**
     * V1. A manual bundle must say its size; a fixed one must not. Both halves
     * matter — without the ELSE, a Packet could carry a 460 beside it and the
     * screen would have to choose which to believe.
     *
     * Written against `paper_bundle::text` rather than the enum value, as the
     * migration is: drizzle-kit applies pending migrations in one transaction,
     * and Postgres will not let an enum value be used in the transaction that
     * added it.
     */
    check(
      "job_card_sheets_per_bundle_pairing",
      sql`case when ${t.paperBundle}::text = 'Bundle'
            then ${t.paperSheetsPerBundle} is not null and ${t.paperSheetsPerBundle} > 0
            else ${t.paperSheetsPerBundle} is null end`,
    ),
    check(
      "job_card_paper_bundle_required",
      sql`${t.paperQty} is null or ${t.paperBundle} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* stage_event — APPEND ONLY                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The source of truth for where anything is.
 *
 * NEVER UPDATE OR DELETE A ROW IN THIS TABLE. `current_stage` is derived by
 * taking the latest event per po_item (non-negotiable 1). If these rows are
 * mutable, the stage history stops being a history and OTD investigations
 * become unanswerable — "it says PRINTING now, but when did it get there?"
 *
 * Corrections are made by appending a new event, not by editing an old one.
 *
 * Deliberately does not use baseColumns(): no updated_at, no updated_by, no
 * deleted_at, because none of those operations are permitted here (C6).
 */
export const stageEvent = pgTable(
  "stage_event",
  {
    id: uuid().primaryKey().defaultRandom(),

    poItemId: uuid()
      .notNull()
      .references(() => poItem.id),

    jobCardId: uuid().references(() => jobCard.id),

    stageCode: text()
      .notNull()
      .references(() => stage.code),

    /**
     * When it ACTUALLY happened on the floor, not when someone got round to
     * typing it. These differ routinely — Ajay updates stages in batches — and
     * WIP ageing is wrong if you use the typing time.
     */
    eventAt: timestamp({ withTimezone: true }).notNull(),

    enteredBy: uuid().references(() => appUser.id),
    remarks: text(),

    /** When the row was written. Kept alongside event_at precisely because
     *  the two are not the same thing and the gap is sometimes evidence. */
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Spec section 4.4. This index is what makes "latest event per item"
    // fast, and every derived stage lookup depends on it.
    index("stage_event_po_item_event_at_idx").on(t.poItemId, t.eventAt.desc()),
    index("stage_event_stage_code_idx").on(t.stageCode),
    index("stage_event_job_card_idx").on(t.jobCardId),
  ],
);

export type Machine = typeof machine.$inferSelect;
export type PressRun = typeof pressRun.$inferSelect;
export type JobCard = typeof jobCard.$inferSelect;
export type StageEvent = typeof stageEvent.$inferSelect;
export type NewStageEvent = typeof stageEvent.$inferInsert;

/* -------------------------------------------------------------------------- */
/* job_card_item                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Which PO items a job card covers — decision J25.
 *
 * This REPLACES `job_card.po_item_id` and supersedes the line in spec section 3
 * that reads "one job card covers exactly ONE po_item". A repeat of the same
 * printing was costing a whole new card, and adding the second item to the card
 * that already describes the job is what the floor actually does.
 *
 * WHAT DID NOT CHANGE, and this is the load-bearing half: stage events, dispatch
 * lines, committed dates and OTD all still hang off `po_item`, not off the card.
 * So the items on one card keep their own stage histories and move
 * independently — they diverge the moment they come off the press, one to
 * lamination and another straight to die-cut — and Stage Update still shows one
 * row per item. The card groups what is printed together; it does not merge the
 * things that are owed separately.
 *
 * Cross-client is allowed here by construction rather than by exception. C8's
 * guard is on dispatch lines and invoice lines, which hang off the item, so a
 * card carrying two clients' items breaks no document rule — the same position
 * a press run is in (H3).
 *
 * `planned_qty` lives here because a card covering three items has three of
 * them. A single column on the card could only hold a total, and a total that
 * agrees with none of the three is worse than no number.
 */
export const jobCardItem = pgTable(
  "job_card_item",
  {
    ...baseColumns(),

    jobCardId: uuid()
      .notNull()
      .references(() => jobCard.id, { onDelete: "cascade" }),

    /**
     * The PO item this line covers — or NULL, when the line covers a party's
     * consignment instead (0062).
     *
     * IT WAS NOT NULL UNTIL 22 DEC 2026, and that was spec section 3's spine
     * rule: everything the floor does hangs off an order. 0061 kept a party's
     * material out of job cards for exactly that reason, because a card for
     * goods nobody ordered would have meant inventing a po_item — which
     * pollutes every order report, the on-time measure and the client summary.
     *
     * That reasoning was right about the METHOD and wrong about the
     * CONCLUSION. The floor still needs a sheet of paper telling it what to do
     * with a party's board. So a second anchor sits beside this one and a CHECK
     * requires EXACTLY ONE of them: a card line is either a line of an order or
     * a consignment from a party, never both and never neither.
     *
     * WHY EVERY EXISTING REPORT IS SAFE: v_po_item_status and the four views
     * behind it reach this table through po_item_id. A row whose po_item_id is
     * NULL does not match those joins, so it is invisible to on-time delivery,
     * the client summary and job opening BY CONSTRUCTION — not because each
     * query was carefully updated. Nothing downstream needed changing.
     */
    poItemId: uuid().references(() => poItem.id),

    /**
     * The consignment this line covers, when it is not a PO item.
     *
     * Declared as a plain uuid rather than a typed reference to avoid a circular
     * import: job-work-in.ts does not import production.ts, and production.ts
     * importing it back would close the loop. The foreign key is real and lives
     * in the migration.
     */
    jobWorkInId: uuid(),

    /** May be less than ordered_qty when a run is split. */
    plannedQty: integer(),
  },
  (t) => [
    // PARTIAL, like the rest of the schema (C5): a removed item can be added
    // back and that is a genuine insert, not a resurrection.
    uniqueIndex("job_card_item_key")
      .on(t.jobCardId, t.poItemId)
      .where(sql`${t.deletedAt} is null`),
    index("job_card_item_po_item_idx").on(t.poItemId),

    // The same uniqueness on the other anchor: a card cannot cover one
    // consignment twice (0062).
    uniqueIndex("job_card_item_job_work_in_key")
      .on(t.jobCardId, t.jobWorkInId)
      .where(sql`${t.deletedAt} is null and ${t.jobWorkInId} is not null`),
    index("job_card_item_job_work_in_idx").on(t.jobWorkInId),

    /**
     * Exactly one anchor. Without this, a nullable po_item_id would let a card
     * line point at nothing at all, which would render as a blank row on the
     * printed card the floor works from.
     */
    check("job_card_item_one_anchor", sql`num_nonnulls(${t.poItemId}, ${t.jobWorkInId}) = 1`),
    check(
      "job_card_item_planned_qty_positive",
      sql`${t.plannedQty} is null or ${t.plannedQty} > 0`,
    ),
  ],
);


/* -------------------------------------------------------------------------- */
/* plan_entry                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * ONE LINE OF THE DAY'S PLAN — decision M1.
 *
 * The 6pm meeting plans PO ITEMS, not job cards: a card is often raised on
 * the morning the job runs, so a board that could only date an existing card
 * left most of the meeting's work unplannable. An entry is an item, a day, and
 * what happens to it that day — a station (Production) or the gate
 * (Dispatch) — in a sequence the meeting can reshuffle at will.
 *
 * WHAT IS STORED IS A DECISION, NOT A DERIVATION. The plan is a human input
 * with no other source, so writing it down does not touch non-negotiables 1
 * and 2: the item's stage and its pending quantity are still read from the
 * view. `stage_code` here is where the meeting SAID the job goes tomorrow,
 * which may differ from where it is sitting tonight.
 *
 * `sequence` is the order within (day, kind). An urgent job is inserted and
 * the rest shift; there is no "priority" column because a position is one.
 *
 * Rows are soft-deleted (non-negotiable 7); taking a job off the plan is a
 * removal that stays in the audit log.
 */
export const planEntry = pgTable(
  "plan_entry",
  {
    ...baseColumns(),

    planDate: date().notNull(),
    poItemId: uuid()
      .notNull()
      .references(() => poItem.id),
    kind: planKindEnum().notNull(),

    /**
     * Where the job goes that day. Required for Production, null for Dispatch.
     * A foreign key to the stage's CODE, like stage_event, because codes are
     * immutable (C2) and the floor plan is grouped by them.
     */
    stageCode: text().references(() => stage.code),

    /** Which press, when the station is one. Optional even then. */
    machineId: uuid().references(() => machine.id),

    /** Order within the day and kind; lower runs first. */
    sequence: integer().notNull().default(0),

    /**
     * How many pieces. For Dispatch it defaults to the pending quantity when
     * added and is edited for a partial. Null on Production, where the
     * quantity is the card's business.
     */
    plannedQty: integer(),

    notes: text(),
  },
  (t) => [
    // An item is on a day's plan once per station (or once for dispatch).
    // PARTIAL, like the rest of the schema (C5).
    uniqueIndex("plan_entry_key")
      .on(t.planDate, t.kind, t.poItemId, sql`coalesce(${t.stageCode}, '')`)
      .where(sql`${t.deletedAt} is null`),
    index("plan_entry_day_idx").on(t.planDate, t.kind, t.sequence),
    index("plan_entry_po_item_idx").on(t.poItemId),
    check(
      "plan_entry_kind_stage",
      sql`(${t.kind} = 'Production' and ${t.stageCode} is not null)
          or (${t.kind} = 'Dispatch' and ${t.stageCode} is null and ${t.machineId} is null)`,
    ),
    check(
      "plan_entry_planned_qty_positive",
      sql`${t.plannedQty} is null or ${t.plannedQty} > 0`,
    ),
  ],
);
