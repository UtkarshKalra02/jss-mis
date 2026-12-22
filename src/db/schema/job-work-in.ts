import { sql } from "drizzle-orm";
import {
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
import { client, stage } from "./reference";

/* -------------------------------------------------------------------------- */
/* job_work_in                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Job work coming IN — a party's material, our process (section P19).
 *
 * THE THIRD THING IN THIS SYSTEM CALLED JOB WORK. Read this before adding a
 * fourth, because two of them already collided once:
 *
 *   `purchase_order.isJobWork` (section Z) — an ORDER with no PO coming. A fact
 *       about paperwork.
 *   `jobWorkOut` (P17) — WE send material to a vendor and want it back.
 *   `jobWorkIn` (here, P19) — a PARTY sends US material and wants it back.
 *
 * The flag and this table are deliberately NOT merged. One says "no PO is
 * coming for this order", the other says "their goods are physically on our
 * floor". Related, not the same.
 *
 * NO AMOUNTS, BY DECISION (22 Dec 2026). Asked whether payment tracking should
 * carry figures, Utkarsh chose dates and references only, so billing here is a
 * date and a bill number. Rule 5 keeps Busy the book of record: this register
 * can say a bill is twenty-four days past terms and can never say what it is
 * worth. The due date comes from `client.paymentTermsDays`, which already
 * exists, so no money has to be stored to answer the question that matters.
 *
 * THE PARTY IS A CLIENT. One list with a flag (`client.doesJobWork`), not a
 * second party table — a company that does regular printing and job work stays
 * one row, so their history totals. A separate table would have made them two
 * rows nothing can add up, which is the exact failure the vendor master was
 * created to fix.
 */
export const jobWorkIn = pgTable(
  "job_work_in",
  {
    ...baseColumns(),

    /**
     * JWI-YYYY-NNNN — a fourth series, not CH, JW or GRN.
     *
     * CH numbers our dispatches, JW numbers goods we send out, GRN numbers
     * material we bought. This numbers goods SOMEBODY ELSE OWNS sitting on our
     * floor, which is none of those.
     */
    challanNo: text().notNull(),

    clientId: uuid()
      .notNull()
      .references(() => client.id),

    /** Their docket, so a clerk can match our record to what came with the lorry. */
    theirChallanNo: text(),

    /**
     * DESCRIBED, NOT PICKED FROM A CATALOGUE.
     *
     * Their material is not one of our `poItem`s — we never ordered it and it
     * has no item code here. A foreign key to `poItem` would have forced
     * somebody to invent an order for goods that were never bought, which is
     * the same mistake as inventing a PO number for a job-work order (section
     * Z) and exactly what `isJobWork` exists to avoid.
     */
    description: text().notNull(),

    stageCode: text()
      .notNull()
      .references(() => stage.code),

    receivedAt: timestamp({ withTimezone: true }).notNull(),
    receivedQty: integer().notNull(),
    unit: materialUnitEnum().notNull(),

    /**
     * What we promised THEM. The mirror of `jobWorkOut.expectedBack`, nullable
     * for the same reason: sometimes no day was agreed, and inventing one turns
     * "we never said" into "we are late" (A2).
     */
    promisedBack: date(),

    /* ---- Billing and payment: DATES AND REFERENCES ONLY ---- */

    /** The date the bill was raised in Busy. Paired with `billRef` by a CHECK. */
    billedOn: date(),
    /** The bill number FROM BUSY. A reference to the record, never a copy of it. */
    billRef: text(),
    /** When it was settled. Cannot precede `billedOn`, cannot exist without one. */
    paidOn: date(),
    paymentRef: text(),

    remarks: text(),
  },
  (t) => [
    uniqueIndex("job_work_in_challan_key")
      .on(t.challanNo)
      .where(sql`${t.deletedAt} is null`),
    index("job_work_in_client_idx").on(t.clientId),
    index("job_work_in_received_at_idx").on(t.receivedAt.desc()),

    check("job_work_in_qty_positive", sql`${t.receivedQty} > 0`),
    check("job_work_in_description_not_blank", sql`btrim(${t.description}) <> ''`),
    check(
      "job_work_in_promised_after_received",
      sql`${t.promisedBack} is null or ${t.promisedBack} >= (${t.receivedAt} at time zone 'Asia/Kolkata')::date`,
    ),
    // A reference without a date, or a date without a reference, is half a
    // record that no screen can report on honestly.
    check(
      "job_work_in_bill_both_or_neither",
      sql`(${t.billedOn} is null) = (${t.billRef} is null or btrim(${t.billRef}) = '')`,
    ),
    // Money against no invoice is Busy's business, not this register's.
    check(
      "job_work_in_paid_needs_bill",
      sql`${t.paidOn} is null or (${t.billedOn} is not null and ${t.paidOn} >= ${t.billedOn})`,
    ),
    check(
      "job_work_in_payment_both_or_neither",
      sql`(${t.paidOn} is null) = (${t.paymentRef} is null or btrim(${t.paymentRef}) = '')`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_in_return                                                          */
/* -------------------------------------------------------------------------- */

/**
 * What went back to them, as a HISTORY (section P19).
 *
 * Their eight thousand sheets go back in three lots over a fortnight, and one
 * date column cannot hold that — the long version of this argument is on
 * `jobWorkReceipt`, which faced the identical problem pointing the other way.
 *
 * SOFT-DELETABLE, not append-only, also for that table's reason: it carries a
 * QUANTITY, and there is no "record the opposite" for 400 sheets that were
 * really 4,000. A void that leaves the wrong figure visible and struck through
 * is the honest correction.
 */
export const jobWorkInReturn = pgTable(
  "job_work_in_return",
  {
    ...baseColumns(),

    jobWorkInId: uuid()
      .notNull()
      .references(() => jobWorkIn.id),

    returnedAt: timestamp({ withTimezone: true }).notNull(),
    returnedQty: integer().notNull(),

    /** Our delivery challan for sending their goods back, if one was raised. */
    ourChallanNo: text(),

    remarks: text(),
  },
  (t) => [
    index("job_work_in_return_in_idx").on(t.jobWorkInId),
    index("job_work_in_return_at_idx").on(t.returnedAt.desc()),

    check("job_work_in_return_qty_positive", sql`${t.returnedQty} > 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* client_payment_followup                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Chasing a party for money (section P19).
 *
 * KEYED TO THE PARTY, NOT THE BILL, by decision (22 Dec 2026): "it should show
 * on accountant screen which party to follow up for payments." One phone call
 * covers everything they owe, and a log that made somebody record the same call
 * against three separate bills is a log that stops being kept.
 *
 * APPEND-ONLY, like `jobWorkFollowup` and for the same reason: it records that
 * a conversation happened and carries no quantity to mistype by a factor of
 * ten. The correction for a wrong one is the next one.
 *
 * NOT SCOPED TO JOB WORK, although job work is why it exists. A payment chase
 * is a payment chase, and if regular invoices ever reach this system the table
 * is already the right shape. What it will never hold is an amount.
 */
export const clientPaymentFollowup = pgTable(
  "client_payment_followup",
  {
    ...baseColumns(),

    clientId: uuid()
      .notNull()
      .references(() => client.id),

    chasedAt: timestamp({ withTimezone: true }).notNull(),
    note: text().notNull(),

    /**
     * When THEY said they would pay. Nullable: the commonest outcome of ringing
     * an accounts department is no commitment at all.
     */
    promisedPayBy: date(),
  },
  (t) => [
    index("client_payment_followup_client_idx").on(t.clientId),
    index("client_payment_followup_chased_at_idx").on(t.chasedAt.desc()),

    check("client_payment_followup_note_not_blank", sql`btrim(${t.note}) <> ''`),
    check(
      "client_payment_followup_promise_not_past",
      sql`${t.promisedPayBy} is null or ${t.promisedPayBy} >= (${t.chasedAt} at time zone 'Asia/Kolkata')::date`,
    ),
  ],
);

export type JobWorkIn = typeof jobWorkIn.$inferSelect;
export type NewJobWorkIn = typeof jobWorkIn.$inferInsert;
export type JobWorkInReturn = typeof jobWorkInReturn.$inferSelect;
export type NewJobWorkInReturn = typeof jobWorkInReturn.$inferInsert;
export type ClientPaymentFollowup = typeof clientPaymentFollowup.$inferSelect;
export type NewClientPaymentFollowup = typeof clientPaymentFollowup.$inferInsert;
