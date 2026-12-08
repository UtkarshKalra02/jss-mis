import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns, MONEY } from "./_shared";
import { toolConditionEnum, toolStatusEnum, toolTypeEnum } from "./enums";
import { design } from "./order";
import { client } from "./reference";

/* -------------------------------------------------------------------------- */
/* tooling                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * JOB KITTING — the physical tooling the factory owns: plates, foil blocks,
 * dies and embossing blocks.
 *
 * THE NAME IS A LABEL, NOT A FEATURE (decision I10). "Job Kitting" is what
 * this register is called on screen; it is NOT the BMP kitting gate, which is
 * the check that material, plate, die and artwork are all ready before a job
 * starts. That gate is a future checklist hanging off `job_card` and is
 * recorded in BACKLOG.md. This table answers "where is the die", and nothing
 * in it knows whether a job is ready to run.
 *
 * ONE TABLE WITH A TYPE DISCRIMINATOR, not four near-identical tables
 * (decision I1). Every question anybody actually asks of a piece of tooling is
 * the same question for all four kinds: where is it, what condition is it in,
 * whose job is it for, what replaced it. Four tables would mean four screens,
 * four queries, and four places to forget a filter — and the day somebody wants
 * "everything in rack 3" they would need a union of all four.
 *
 * WHAT THE REGISTER IS FOR CHANGED IN 0058 (P15). It used to answer "where is
 * the die for X" — `location` was required on everything that had arrived and
 * shown in the grid without opening a row. Utkarsh replaced that with "did the
 * die we ordered turn up, and when": `ordered_date` and `received_date` are
 * the fields it is read for now, and location, size, colour, ink, Pantone and
 * the replacement link were dropped. Paragraphs below that still argue from
 * the old purpose are left standing where the reasoning still holds for what
 * remains.
 *
 * NO ISSUE/RETURN WORKFLOW (I5). `status` is set by hand. A checkout system
 * would be a daily-discipline burden nobody agreed to carry, and a half-kept
 * one is worse than none because it still looks authoritative.
 */
export const tooling = pgTable(
  "tooling",
  {
    ...baseColumns(),

    /** PLT/FBL/DIE/EMB-YYYY-NNNN, from the shared allocator (C7, I2). */
    toolNo: text().notNull(),

    toolType: toolTypeEnum().notNull(),

    /**
     * The design this tooling was made for, when it was made for one.
     *
     * Nullable because some tooling is generic. Note the cardinality: a tool
     * belongs to at most ONE design, so "which designs use it" is at most one
     * answer (I4). Tooling genuinely shared between designs would need a
     * junction table, which is a deliberate later change rather than something
     * to assume.
     */
    designId: uuid().references(() => design.id),

    /**
     * Whose tooling it is.
     *
     * DERIVED FROM THE DESIGN whenever a design is linked, and enforced by a
     * database trigger rather than only in the action (migration 0015, I3). A
     * tool pointing at one client's design while naming another client is the
     * kind of disagreement nobody notices until a die is sent to the wrong
     * customer, and the rule has to hold for a psql session too (F11).
     *
     * Still stored rather than always derived, because tooling with no design
     * can still belong to a client.
     */
    clientId: uuid().references(() => client.id),

    /** What it is, in Punit's words. "OLD DIE (FERTILINA TAB 60)". */
    name: text().notNull(),




    /*
     * `location` USED TO LIVE HERE and was dropped in 0058 (P15), along with
     * size, colour, ink, pantone_no and replaces_tool_id.
     *
     * It was the field this register existed for — I10 and I11 say so — and a
     * CHECK required it on every tool that had arrived. Utkarsh replaced that
     * purpose: the register now answers "did the die we ordered turn up, and
     * when", not "where is it". He was shown that hiding the fields gives an
     * identical screen while keeping the data, and that dropping them cuts
     * against the "nothing is deleted" rule in his own brief, and chose to
     * drop them. The down file restores the columns and cannot restore a
     * single value.
     */

    /**
     * When the tool was ordered from the vendor, and when it arrived.
     *
     * Both nullable, for different reasons. `orderedDate` is null for tooling
     * that predates the register or that nobody placed an order for — the old
     * dies in the racks were never ordered through anything. `receivedDate` is
     * null while a tool is still on order, which is the state this register
     * now exists to make visible: an ordered date with no received date is the
     * overdue list.
     *
     * NOTHING TIES EITHER TO `status`. The obvious CHECK — received implies
     * not Ordered — is wrong the moment somebody fills the arrival date before
     * changing the dropdown, which is the normal order of events when both sit
     * on one form (I6's reasoning). The one CHECK that does exist is
     * arithmetic: received cannot precede ordered.
     */
    orderedDate: date(),
    receivedDate: date(),

    condition: toolConditionEnum().notNull().default("Good"),
    status: toolStatusEnum().notNull().default("In House"),

    madeDate: date(),
    vendor: text(),
    cost: numeric(MONEY),

    /**
     * Manual entry. There is no automatic impression counting anywhere in this
     * system and nothing here implies there is — a number that looks measured
     * and is typed is worse than a blank (A2's reasoning).
     */
    impressionsUsed: integer(),

    lastUsedDate: date(),


    remarks: text(),
  },
  (t) => [
    uniqueIndex("tooling_no_key")
      .on(t.toolNo)
      .where(sql`${t.deletedAt} is null`),

    index("tooling_type_idx").on(t.toolType),
    index("tooling_design_idx").on(t.designId),
    index("tooling_client_idx").on(t.clientId),
    index("tooling_status_idx").on(t.status),
    index("tooling_condition_idx").on(t.condition),

    check(
      "tooling_impressions_non_negative",
      sql`${t.impressionsUsed} is null or ${t.impressionsUsed} >= 0`,
    ),
    check("tooling_cost_non_negative", sql`${t.cost} is null or ${t.cost} >= 0`),

    check("tooling_name_not_blank", sql`length(trim(${t.name})) > 0`),

    /** "What have we ordered that has not come" — the list the dates exist for. */
    index("tooling_awaiting_idx")
      .on(t.orderedDate)
      .where(sql`${t.receivedDate} is null and ${t.deletedAt} is null`),

    /** Arithmetic, not workflow: no sequence of real events arrives early. */
    check(
      "tooling_received_after_ordered",
      sql`${t.orderedDate} is null or ${t.receivedDate} is null
          or ${t.receivedDate} >= ${t.orderedDate}`,
    ),
  ],
);

export type Tooling = typeof tooling.$inferSelect;
export type NewTooling = typeof tooling.$inferInsert;
