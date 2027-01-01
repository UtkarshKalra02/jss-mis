import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns } from "./_shared";
import { materialUnitEnum } from "./enums";
import { poItem } from "./order";
import { jobCard } from "./production";
import { stage } from "./reference";

/* -------------------------------------------------------------------------- */
/* vendor                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The vendor master this system has never had (section P17).
 *
 * `grn.vendor` is free text and has been since the store was built. That was
 * the right call there — "a text column that is honest about being a note
 * beats a foreign key to a table that does not exist", as press_run.machine
 * puts it — but free text cannot answer a question, and outside job work is
 * nothing but questions: who is slowest, what is out with Shree right now,
 * which laminator loses the most sheets. In free text, "Shree Lamination",
 * "Shri Laminations" and "shree lam" are three vendors forever.
 *
 * NOT YET USED BY grn. Moving the store's existing free-text vendors onto this
 * master is a backfill over real rows, and bundling one into a feature
 * migration is how a quiet destructive mistake happens. BACKLOG records it.
 */
export const vendor = pgTable(
  "vendor",
  {
    ...baseColumns(),

    name: text().notNull(),

    /**
     * For chasing. A vendor you cannot telephone is a vendor you cannot follow
     * up, and following up is the entire purpose of the register below.
     */
    phone: text(),
    contact: text(),

    remarks: text(),
    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("vendor_name_key")
      .on(sql`lower(btrim(${t.name}))`)
      .where(sql`${t.deletedAt} is null`),
    check("vendor_name_not_blank", sql`btrim(${t.name}) <> ''`),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_out                                                                */
/* -------------------------------------------------------------------------- */

/**
 * One consignment of job material leaving the building (section P17).
 *
 * Utkarsh, 21 Dec 2026: "Please add sent outside for work time/date/qty/where,
 * and received when, that too."
 *
 * "JOB WORK" MEANS TWO OPPOSITE THINGS IN THIS FACTORY, and both are the normal
 * Indian usage. Section Z is the CLIENT sending their own material and asking
 * for a process, so no PO is ever coming — that is `purchase_order.is_job_work`
 * and it says nothing about anything leaving. THIS is the other direction: we
 * send material OUT to a vendor and want it back. Everything here carries `out`
 * in its name for that reason, down to the route and the resource key, and
 * section Z's test file was nearly written over the top of while this was built.
 *
 * WHAT WAS MISSING. `grn` records goods arriving from a vendor; nothing
 * recorded goods leaving. Sheets go out for lamination on a paper challan and
 * come back days later, and between those two moments the system had nothing
 * to say — not where they were, not how many went, not whether the same number
 * returned.
 *
 * IT HANGS OFF po_item, NOT job_card, and this is the load-bearing choice.
 * `stage_event` hangs off the item, and `job_card_item` says why outright: the
 * items on one card "diverge the moment they come off the press, one to
 * lamination and another straight to die-cut". A consignment sent out IS one
 * of those divergences. Hanging it off the card would force two items that
 * went to different vendors on different days to share one row.
 *
 * `stageCode` ANSWERS "WHAT IS BEING DONE" and is not a second vocabulary.
 * LAMINATION, UV, HYBRID_UV, FOILING, EMBOSSING and PASTING are already stages
 * a job passes through; a consignment out for lamination is that stage
 * happening somewhere else. fabrication_option's comment warns at length
 * against duplicating a process list — this duplicates none of it.
 *
 * NO MONEY, BY DECISION. Rule 5 makes Busy the book of record for accounts.
 * Asked whether a rate or the vendor's bill belonged here, Utkarsh chose
 * neither. `vendorChallanNo` is a reference so a clerk holding the vendor's
 * paperwork can find this row; what the work cost is Busy's answer alone.
 *
 * DIES ARE NOT ON THIS REGISTER. `tool_status` already carries 'With Vendor' as
 * a bare status with no history behind it, and the same argument for a history
 * applies. Put to Utkarsh, who chose job material only for now (21 Dec 2026).
 */
export const jobWorkOut = pgTable(
  "job_work_out",
  {
    ...baseColumns(),

    /**
     * The number of the challan this consignment went out on.
     *
     * CHL-YYYY-NNNN since 0071, from the challan register. It was JW before
     * that, and the JW series stops being allocated — one register, one gapless
     * sequence, so a missing challan is a missing number somebody can ask
     * about.
     *
     * KEPT HERE RATHER THAN READ FROM THE REGISTER, and that is a considered
     * trade rather than laziness: v_job_work_outstanding reads this column, and
     * normalising it away means rebuilding a sixty-line view that the whole
     * Sent Outside register is drawn from. The number is allocated ONCE, in the
     * same transaction that writes the challan, and written to both rows there.
     * Nothing updates it afterwards, so the two cannot drift.
     */
    challanNo: text().notNull(),

    poItemId: uuid()
      .notNull()
      .references(() => poItem.id),

    jobCardId: uuid().references(() => jobCard.id),

    stageCode: text()
      .notNull()
      .references(() => stage.code),

    vendorId: uuid()
      .notNull()
      .references(() => vendor.id),

    /**
     * A TIMESTAMP, NOT A DATE, as asked — "sent outside for work time/date".
     *
     * It follows stage_event.event_at exactly: when it ACTUALLY left the floor,
     * not when somebody got round to typing it. A tempo leaves at a time of
     * day, and the gap between leaving and being recorded is sometimes itself
     * the evidence.
     */
    sentAt: timestamp({ withTimezone: true }).notNull(),

    sentQty: integer().notNull(),

    /**
     * Reusing the store's own unit list rather than inventing a parallel one.
     * A laminator takes Sheets and a pasting vendor takes Pc, and the same job
     * sends both at different stages — so the unit belongs on the consignment,
     * not on the item.
     */
    unit: materialUnitEnum().notNull(),

    /**
     * The promise. Nullable because sometimes there isn't one, and inventing a
     * date would turn "we never agreed a day" into "they are late" (A2).
     */
    expectedBack: date(),

    /** THEIR paperwork. A reference, never an amount — see above. */
    vendorChallanNo: text(),

    remarks: text(),
  },
  (t) => [
    uniqueIndex("job_work_out_challan_key")
      .on(t.challanNo)
      .where(sql`${t.deletedAt} is null`),
    index("job_work_out_po_item_idx").on(t.poItemId),
    index("job_work_out_vendor_idx").on(t.vendorId),
    index("job_work_out_sent_at_idx").on(t.sentAt.desc()),

    check("job_work_out_qty_positive", sql`${t.sentQty} > 0`),
    check(
      "job_work_out_expected_after_sent",
      sql`${t.expectedBack} is null or ${t.expectedBack} >= (${t.sentAt} at time zone 'Asia/Kolkata')::date`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_receipt                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The returns, as a HISTORY (section P17).
 *
 * NOT A received_date COLUMN ON job_work_out, and that is the second
 * load-bearing choice. Ten thousand sheets go for lamination; six thousand come
 * back on Tuesday, three thousand nine hundred on Thursday, and a hundred never
 * come back at all. One date column cannot hold that — the Tuesday delivery
 * would either overwrite the Thursday one or block it, and the hundred missing
 * sheets stay invisible either way. Partial returns are not an edge case in
 * outside job work; they are the normal shape of it.
 *
 * This is the lesson 0057 learned about artwork approval, which was a status
 * until it had to become a history.
 *
 * SOFT-DELETABLE, NOT APPEND-ONLY, unlike stage_event and
 * design_approval_event. Those record that something happened, and the remedy
 * for a wrong one is to record what really happened next. A receipt carries a
 * QUANTITY, and there is no "enter the opposite" for 400 sheets that were
 * really 4,000 — so a void that leaves the wrong row visible and struck through
 * is the honest correction, exactly as petty_cash does it.
 *
 * A receipt cannot predate the sending. That is enforced by the
 * job_work_receipt_after_sent trigger rather than a CHECK, because the two
 * timestamps live in different tables and a CHECK cannot reach across a
 * foreign key.
 */
export const jobWorkReceipt = pgTable(
  "job_work_receipt",
  {
    ...baseColumns(),

    jobWorkOutId: uuid()
      .notNull()
      .references(() => jobWorkOut.id),

    receivedAt: timestamp({ withTimezone: true }).notNull(),
    receivedQty: integer().notNull(),

    remarks: text(),
  },
  (t) => [
    index("job_work_receipt_out_idx").on(t.jobWorkOutId),
    index("job_work_receipt_at_idx").on(t.receivedAt.desc()),

    check("job_work_receipt_qty_positive", sql`${t.receivedQty} > 0`),
  ],
);

export type Vendor = typeof vendor.$inferSelect;
export type NewVendor = typeof vendor.$inferInsert;
export type JobWorkOut = typeof jobWorkOut.$inferSelect;
export type NewJobWorkOut = typeof jobWorkOut.$inferInsert;
export type JobWorkReceipt = typeof jobWorkReceipt.$inferSelect;
export type NewJobWorkReceipt = typeof jobWorkReceipt.$inferInsert;

/* -------------------------------------------------------------------------- */
/* job_work_followup                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The chasing (section P18).
 *
 * P17 could say a consignment was late. It could not say whether anybody had
 * done anything about it, which meant a consignment nobody had touched in three
 * weeks looked exactly like one chased this morning — both merely "overdue".
 * Utkarsh asked for follow-up updates, timely; this is the record of them.
 *
 * APPEND-ONLY, unlike `jobWorkReceipt` above. The distinction is the one that
 * table's own comment draws: a receipt carries a QUANTITY and there is no
 * "record the opposite" for 400 sheets that were really 4,000, so a void that
 * leaves the wrong row struck through is the honest correction. A follow-up
 * carries no quantity — it records that a conversation happened. The remedy for
 * a wrong one is the remedy for a wrong stage event: record what really
 * happened next. So this follows stage_event and design_approval_event.
 *
 * THE PROMISE MOVES, AND THE HISTORY KEEPS THE SLIPPAGE. `promisedBack` on the
 * newest follow-up that carries one supersedes `jobWorkOut.expectedBack` as the
 * date lateness is measured against — a vendor who promised Tuesday, was rung
 * on Wednesday and then promised Friday is due on Friday. The original stays
 * where it is, so "promised three times, slipped three times" is still
 * readable; it simply stops being what the screen calls late.
 *
 * WHEN A CHASE IS DUE is computed in `v_job_work_outstanding`, not here, and
 * reads `job_work_chase_after_days` from app_setting. See the migration header:
 * that figure is UNVERIFIED and deliberately tunable, because the last two
 * thresholds invented in this system were both wrong.
 */
export const jobWorkFollowup = pgTable(
  "job_work_followup",
  {
    ...baseColumns(),

    jobWorkOutId: uuid()
      .notNull()
      .references(() => jobWorkOut.id),

    /**
     * When the chase HAPPENED, not when it was typed. Same reasoning as
     * jobWorkOut.sentAt: somebody rings at 11am and records it at 6pm, and
     * "last chased" is a claim about the call.
     */
    chasedAt: timestamp({ withTimezone: true }).notNull(),

    /**
     * What they said. REQUIRED — a follow-up with nothing in it cannot be told
     * apart from not having rung at all, which is the single distinction this
     * table exists to make.
     */
    note: text().notNull(),

    /**
     * The new date they gave, if they gave one. Nullable because the commonest
     * outcome of a chase is no answer, and recording a date nobody offered
     * would turn "they did not pick up" into "they promised Tuesday" (A2).
     */
    promisedBack: date(),
  },
  (t) => [
    index("job_work_followup_out_idx").on(t.jobWorkOutId),
    index("job_work_followup_chased_at_idx").on(t.chasedAt.desc()),

    check("job_work_followup_note_not_blank", sql`btrim(${t.note}) <> ''`),
    check(
      "job_work_followup_promise_not_past",
      sql`${t.promisedBack} is null or ${t.promisedBack} >= (${t.chasedAt} at time zone 'Asia/Kolkata')::date`,
    ),
  ],
);

export type JobWorkFollowup = typeof jobWorkFollowup.$inferSelect;
export type NewJobWorkFollowup = typeof jobWorkFollowup.$inferInsert;
