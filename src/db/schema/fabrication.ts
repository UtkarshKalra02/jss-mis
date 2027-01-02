import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns } from "./_shared";
import { stage } from "./reference";
import { fabricationScopeEnum } from "./enums";
import { design } from "./order";
import { jobCard } from "./production";

/* -------------------------------------------------------------------------- */
/* fabrication_option — the vocabulary                                         */
/* -------------------------------------------------------------------------- */

/**
 * WHAT IS DONE TO THE PAPER, as its own vocabulary.
 *
 * THIS IS NOT THE STAGE LIST, and the distinction is the whole reason this
 * table exists. `stage` answers "where is this job?" — a position on the floor
 * somebody moves an item through. Fabrication answers "what is done to it?" —
 * a specification, decided once, printed on the card.
 *
 * They are not one-to-one and cannot be forced to be. The paper job card this
 * replaces lists THREE laminations (normal, thermal, silver) under what the
 * stage table calls one LAMINATION stage, two UV lines under one UV stage, and
 * four pasting lines under one PASTING stage. It also lists Varnish and
 * Embossing, which have no stage at all. Hanging a detail column off the
 * design's route could express none of that: there was one row per stage, and
 * "which lamination" needs three.
 *
 * So `stage.applies_to` keeps deciding which STAGES a job passes through, and
 * this decides what is DONE to it. Neither is derived from the other, because
 * on this floor they genuinely are not. (The per-design route this once
 * contrasted with was removed in J22; the separation it argues for stands, and
 * is the reason THIS table survived and that one did not.)
 *
 * SEEDED FROM THE PAPER CARD, verbatim, in migration 0019. It is a table
 * rather than an enum for the same reason `stage` is (C3): the vocabulary
 * belongs to this factory, and a new finishing process should be a row rather
 * than a migration and a deploy.
 */
export const fabricationOption = pgTable(
  "fabrication_option",
  {
    ...baseColumns(),

    /** Stable identifier, referenced from seeds and print layout order. */
    code: text().notNull(),

    /**
     * Printed verbatim on the job card.
     *
     * "N. Lamination" is kept exactly as the paper form writes it. It most
     * likely abbreviates "Normal", as distinct from the Thermal and Silver
     * lamination rows beside it — but that reading is UNCONFIRMED, so the
     * label carries the form's own words rather than an expansion nobody has
     * verified (A2's rule about unmeasured data applies to vocabulary too).
     */
    label: text().notNull(),

    /**
     * Where the VALUE is decided — not where the option is chosen.
     *
     * Whether a design is foiled at all is always a design decision. Whether
     * the foil is gold or silver is too. But new-die-or-old is a fact about
     * THIS RUN: the design does not change between orders, and the die stops
     * being new after the first one. Storing that against the design would
     * print "new die" on every card for the next three years.
     *
     *   Design — the value belongs to the design and is reused every order.
     *   Run    — the value belongs to the job card and is set per run.
     *   None   — the option is a plain tick with no value at all.
     */
    valueScope: fabricationScopeEnum().notNull(),

    /** FOILING's "Other" needs somewhere to say what the other foil was. */
    allowsFreeText: boolean().notNull().default(false),

    /**
     * Which stage this option happens at (0074). Many options to one stage.
     *
     * The comment at the top of this file says stage and fabrication "are not
     * one-to-one and cannot be forced to be", and that stands. What it argued
     * against was hanging a detail column off the design's ROUTE, which had one
     * row per stage and so could not hold three laminations. THIS is the other
     * direction: each option happens at one stage, and a stage hosts several.
     * Three laminations at LAMINATION, four pastings at PASTING — that fits in
     * a column, and it is the direction the floor actually runs.
     *
     * It exists so a job-work process can offer the right kinds for a stage
     * (0073). Without it a picker would happily record "stage LAMINATION, kind
     * Binding" and nothing could object.
     *
     * NULLABLE, because two options genuinely have no stage: Varnish and
     * Binding are on the paper job card and not in the stage list at all. A
     * guessed stage would put varnishing at a floor position that does not
     * exist, so they stay null and are recorded in BACKLOG.
     */
    stageCode: text().references(() => stage.code),

    /** Print and form order, following the paper card top to bottom. */
    sequence: integer().notNull(),

    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("fabrication_option_code_key")
      .on(t.code)
      .where(sql`${t.deletedAt} is null`),
    index("fabrication_option_sequence_idx").on(t.sequence),
    index("fabrication_option_stage_idx")
      .on(t.stageCode)
      .where(sql`${t.deletedAt} is null`),
  ],
);

/* -------------------------------------------------------------------------- */
/* fabrication_option_value — the allowed answers                              */
/* -------------------------------------------------------------------------- */

/**
 * The values one option may take: Matt/Gloss, Gold/Silver/Other, New/Old.
 *
 * A CHILD TABLE RATHER THAN A `text[]` COLUMN, and that is load-bearing rather
 * than tidy. With the values as rows, a selection can carry a real foreign key
 * to them — and a COMPOSITE key at that, so the database itself refuses a
 * design claiming "Gold" lamination. An array column could only be checked by
 * a trigger, which is more code enforcing the same rule less directly.
 *
 * Same reasoning that turned `design.processes text[]` into a junction table
 * (C1): a relationship the database can enforce beats one the application
 * remembers to. That junction table is gone (J22) but the reasoning is not.
 */
export const fabricationOptionValue = pgTable(
  "fabrication_option_value",
  {
    ...baseColumns(),

    optionId: uuid()
      .notNull()
      .references(() => fabricationOption.id, { onDelete: "cascade" }),

    /** Printed as written: "Matt", "Gloss", "Wet", "Gold", "New". */
    value: text().notNull(),

    sequence: integer().notNull(),
  },
  (t) => [
    unique("fabrication_option_value_key").on(t.optionId, t.value),
    /**
     * Redundant on its own — `id` is already the primary key — and required so
     * that a selection can point at (option_id, value_id) as a pair. That is
     * what makes "this value belongs to this option" a foreign key rather than
     * a hope.
     */
    unique("fabrication_option_value_id_option_key").on(t.id, t.optionId),
    index("fabrication_option_value_option_idx").on(t.optionId),
  ],
);

/* -------------------------------------------------------------------------- */
/* design_fabrication — what this design has done to it                        */
/* -------------------------------------------------------------------------- */

/**
 * The design's fabrication specification.
 *
 * One row per option that applies. Design-scope options carry their value
 * here; run-scope ones carry only the tick, and their value arrives on the job
 * card.
 *
 * THE UNIQUE INDEX IS PARTIAL, and that is the fix for F17 rather than a
 * detail. The old `design_process` carried a FULL unique constraint, so a
 * soft-deleted route row stayed visible to it and re-adding a removed process
 * had to RESTORE the old row. Carrying a value on a row with that behaviour
 * would mean removing Foiling and adding it back six months later silently
 * resurrects "Gold" — indistinguishable, on screen and in print, from somebody
 * having chosen it.
 *
 * Here the index is `UNIQUE ... WHERE deleted_at IS NULL`, which is the
 * convention every other natural key in this schema uses (C5). A removed row
 * is invisible to the constraint, so re-adding is a genuine INSERT and the
 * value starts empty. Nothing stale can come back, because there is nothing to
 * come back to.
 */
export const designFabrication = pgTable(
  "design_fabrication",
  {
    ...baseColumns(),

    designId: uuid()
      .notNull()
      .references(() => design.id, { onDelete: "cascade" }),

    optionId: uuid()
      .notNull()
      .references(() => fabricationOption.id),

    /** Null for run-scope options, and for options that take no value. */
    valueId: uuid(),

    /** Only for FOILING → Other. */
    otherText: text(),
  },
  (t) => [
    uniqueIndex("design_fabrication_key")
      .on(t.designId, t.optionId)
      .where(sql`${t.deletedAt} is null`),
    index("design_fabrication_option_idx").on(t.optionId),

    /**
     * The value must belong to the option it is recorded against. Enforced as
     * a composite foreign key rather than in TypeScript, on F11's reasoning: a
     * rule that lives only in the application is a rule the import script does
     * not have and a psql session does not have at all.
     */
    foreignKey({
      columns: [t.valueId, t.optionId],
      foreignColumns: [fabricationOptionValue.id, fabricationOptionValue.optionId],
      name: "design_fabrication_value_fk",
    }),

    check(
      "design_fabrication_other_text_blank_or_set",
      sql`${t.otherText} is null or length(trim(${t.otherText})) > 0`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_card_fabrication — what THIS RUN did                                    */
/* -------------------------------------------------------------------------- */

/**
 * Run-scope fabrication values: new die or old, new hybrid UV plate or old,
 * new embossing block or old.
 *
 * These are on the card and not on the design because the design does not
 * change between orders and the tooling does. The first run needs a new die;
 * every run after it uses the same die, older. A flag on the design would be
 * right once and wrong forever after — the failure A2 names for unmeasured
 * numbers, in a different costume.
 *
 * SINCE J24 THE CARD ANSWERS THE WHOLE BLOCK, not only the run-scope questions
 * a design opened. Designs are not linked to purchase orders in practice, so
 * gating the card's fabrication on a design meant most cards reached the floor
 * with no finishing named at all — the question this system exists to stop
 * somebody walking across the floor to ask.
 */
export const jobCardFabrication = pgTable(
  "job_card_fabrication",
  {
    ...baseColumns(),

    jobCardId: uuid()
      .notNull()
      .references(() => jobCard.id, { onDelete: "cascade" }),

    optionId: uuid()
      .notNull()
      .references(() => fabricationOption.id),

    valueId: uuid(),

    otherText: text(),

    /**
     * Whether this job actually has this process.
     *
     * THREE STATES ARE NEEDED, WHICH IS WHY THIS IS NOT JUST ROW-PRESENCE. A
     * card with no row for an option has no opinion and falls through to the
     * design. A row with `applies` true says this job has the process; a row
     * with it false says it does NOT, which is the only way a card can turn
     * off something its design has ticked (J24). Without the column, "no
     * opinion" and "explicitly off" would be the same absent row.
     */
    applies: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("job_card_fabrication_key")
      .on(t.jobCardId, t.optionId)
      .where(sql`${t.deletedAt} is null`),
    index("job_card_fabrication_option_idx").on(t.optionId),

    foreignKey({
      columns: [t.valueId, t.optionId],
      foreignColumns: [fabricationOptionValue.id, fabricationOptionValue.optionId],
      name: "job_card_fabrication_value_fk",
    }),
  ],
);

export type FabricationOption = typeof fabricationOption.$inferSelect;
export type FabricationOptionValue = typeof fabricationOptionValue.$inferSelect;
export type DesignFabrication = typeof designFabrication.$inferSelect;
export type JobCardFabrication = typeof jobCardFabrication.$inferSelect;
