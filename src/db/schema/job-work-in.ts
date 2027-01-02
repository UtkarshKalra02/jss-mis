import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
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
import { fabricationOption, fabricationOptionValue } from "./fabrication";
import { stage } from "./reference";

/* -------------------------------------------------------------------------- */
/* job_work_party                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The parties who send US material for a process (0062).
 *
 * ITS OWN MASTER, NOT A FLAG ON `client`. 0061 put these on the client table
 * behind a `does_job_work` boolean, because a company doing both regular
 * printing and job work would otherwise become two rows nothing can total. That
 * trade-off was put to Utkarsh and he chose one list; three hours later he chose
 * the other way — "the party shouldn't be existing clients please, make a
 * separate for the inwards job work" — and the cost is unchanged and recorded
 * in DECISIONS. A party who is also a client is two records, and no screen adds
 * their printing to their job work.
 *
 * LEANER THAN `client` ON PURPOSE. No credit limit, no client_type, no enquiry
 * history, no importer provenance: a party sends material and gets billed, and
 * those columns would be present and forever null. What it keeps is the half
 * somebody asks about — how to reach them, where the bill goes, how long they
 * get to pay.
 *
 * `code` is TYPED, not generated, exactly like `client.code`. The office
 * already names parties the way it names clients, and a generated scheme would
 * be a second convention nobody asked for.
 */
export const jobWorkParty = pgTable(
  "job_work_party",
  {
    ...baseColumns(),

    code: text().notNull(),
    name: text().notNull(),

    gstin: text(),
    addressLine1: text(),
    addressLine2: text(),
    city: text(),
    state: text(),
    pincode: text(),

    contactName: text(),
    contactPhone: text(),
    contactEmail: text(),

    /**
     * Their own terms, no longer borrowed from a client row.
     *
     * The whole payment-chasing feature rests on this number: the due date is
     * billed_on + this, computed in the view, which is what lets the system say
     * "24 days past terms" WITHOUT holding a rupee figure that could disagree
     * with Busy. Same default as client.payment_terms_days so the maths reads
     * identically on both sides of the house.
     */
    paymentTermsDays: integer().notNull().default(30),

    isActive: boolean().notNull().default(true),
    notes: text(),
  },
  (t) => [
    // PARTIAL, like every unique index in this schema (C5): a removed party's
    // code can be used again, and that is an insert, not a resurrection.
    uniqueIndex("job_work_party_code_key")
      .on(t.code)
      .where(sql`${t.deletedAt} is null`),

    // Case-insensitive, like the vendor master (P17). "Shree Packaging" and
    // "SHREE PACKAGING" are one party, and finding that out after six months
    // of challans is how a master stops being a master.
    uniqueIndex("job_work_party_name_key")
      .on(sql`lower(trim(${t.name}))`)
      .where(sql`${t.deletedAt} is null`),

    index("job_work_party_active_idx")
      .on(t.isActive)
      .where(sql`${t.deletedAt} is null`),

    check("job_work_party_name_not_blank", sql`length(trim(${t.name})) > 0`),
    check("job_work_party_code_not_blank", sql`length(trim(${t.code})) > 0`),
    // A 0-day party pays on billing, which is a real arrangement. Negative is
    // not.
    check("job_work_party_terms_non_negative", sql`${t.paymentTermsDays} >= 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_in                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A consignment of a party's material, here for one or more processes (P19).
 *
 * THE THIRD THING IN THIS SYSTEM CALLED JOB WORK. Read this before adding a
 * fourth, because two of them already collided once — P17's test file was very
 * nearly written over the top of section Z's:
 *
 *   `purchase_order.isJobWork` (section Z) — an ORDER with no PO coming. A fact
 *       about paperwork.
 *   `jobWorkOut` (P17) — WE send material to a vendor and want it back.
 *   `jobWorkIn` (P19, here) — a PARTY sends material to US and wants it back.
 *
 * The first and the third overlap and are deliberately NOT merged: one says
 * "no PO is coming for this order", the other says "their goods are physically
 * on our floor".
 *
 * NO AMOUNT, AND THERE WILL NOT BE ONE. Asked whether payment tracking should
 * carry figures, Utkarsh chose dates and references, so brief rule 5 holds and
 * Busy stays the book of record. `bill_ref` is a POINTER to Busy's document,
 * never a copy of its contents. A test asserts that no column here contains
 * amount, rate, value, total, taxable or gst — not as a style check, but as the
 * record of why it must not.
 *
 * THE PROCESS LIVES IN `jobWorkInProcess`, not here. It was a single
 * `stage_code` for three hours, until Utkarsh said "multiple processes can also
 * be done for job work". The column was DROPPED rather than kept beside the new
 * table: two answers to one question, and every screen would have to choose
 * which to believe.
 */
export const jobWorkIn = pgTable(
  "job_work_in",
  {
    ...baseColumns(),

    /** JWI-YYYY-NNNN, financial year scoped. */
    challanNo: text().notNull(),

    partyId: uuid()
      .notNull()
      .references(() => jobWorkParty.id),

    /** Their docket number, so a clerk can find the paperwork they sent with it. */
    theirChallanNo: text(),

    /**
     * What arrived, TYPED rather than picked.
     *
     * Their material has no item code here — we never ordered it — so there is
     * nothing to choose from. NOT NULL and not blank, because a consignment
     * with no description is a row nobody can match to the pallet it refers to.
     */
    description: text().notNull(),

    receivedAt: timestamp({ withTimezone: true }).notNull(),
    receivedQty: integer().notNull(),
    unit: materialUnitEnum().notNull().default("Sheet"),

    /** When we said they would get it back. Nullable: often nothing is agreed. */
    promisedBack: date(),

    /* ---------------------------------------------------------------------- */
    /* Money, as far as this system is allowed to know it                       */
    /* ---------------------------------------------------------------------- */

    billedOn: date(),
    billRef: text(),
    paidOn: date(),
    paymentRef: text(),

    remarks: text(),
  },
  (t) => [
    uniqueIndex("job_work_in_challan_key")
      .on(t.challanNo)
      .where(sql`${t.deletedAt} is null`),
    index("job_work_in_party_idx").on(t.partyId),
    index("job_work_in_received_at_idx").on(t.receivedAt.desc()),

    check("job_work_in_qty_positive", sql`${t.receivedQty} > 0`),
    check("job_work_in_description_not_blank", sql`length(trim(${t.description})) > 0`),

    // We cannot promise material back before it arrived.
    check(
      "job_work_in_promised_after_received",
      sql`${t.promisedBack} is null
          or ${t.promisedBack} >= ((${t.receivedAt} at time zone 'Asia/Kolkata')::date)`,
    ),

    // Both halves of a pair or neither. A bill number with no date is half a
    // record that no screen can report on honestly.
    check(
      "job_work_in_bill_both_or_neither",
      sql`(${t.billedOn} is null) = (${t.billRef} is null)`,
    ),
    check(
      "job_work_in_payment_both_or_neither",
      sql`(${t.paidOn} is null) = (${t.paymentRef} is null)`,
    ),
    // Money against no invoice is Busy's business, not ours.
    check(
      "job_work_in_paid_needs_bill",
      sql`${t.paidOn} is null or (${t.billedOn} is not null and ${t.paidOn} >= ${t.billedOn})`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_in_process                                                         */
/* -------------------------------------------------------------------------- */

/**
 * What is being done to their material — one row per process (0062).
 *
 * Utkarsh, 22 Dec 2026: "multiple processes can also be done for job work." A
 * party sends printed board for lamination AND die-cutting AND pasting, and a
 * single stage_code could only name one of the three.
 *
 * SOFT-DELETABLE, unlike the payment chase log. A process added in error is a
 * wrong statement about what we are doing, not a record of something that
 * happened, so it is removable — and the removal is visible, like every other
 * soft delete here.
 *
 * `seq` is the order the floor works them in. NULLABLE, because a party who
 * sends sheets for lamination alone has no order to state, and defaulting it to
 * 1 would assert a sequence nobody decided (the committed_date rule, F8).
 */
export const jobWorkInProcess = pgTable(
  "job_work_in_process",
  {
    ...baseColumns(),

    jobWorkInId: uuid()
      .notNull()
      .references(() => jobWorkIn.id, { onDelete: "cascade" }),

    stageCode: text()
      .notNull()
      .references(() => stage.code),

    /**
     * WHICH KIND of process, in the factory's own vocabulary (0073).
     *
     * Utkarsh, 1 Jan 2027: *"in the processes list what type of processes to be
     * happening, like Lamination (Matt or Gloss)."* A stage could say
     * LAMINATION and never which lamination — and the stage list is the wrong
     * place to fix that, because it answers "where is this job on the floor".
     * `fabrication_option` already answers "what is done to the paper", seeded
     * verbatim from the paper job card, with Matt/Gloss under each lamination.
     * This points at that vocabulary rather than a second one.
     *
     * Nullable: a consignment for plain printing has a stage and no kind to
     * state, and refusing to record it until somebody invents one would be
     * worse than an unstated kind.
     */
    fabricationOptionId: uuid().references(() => fabricationOption.id),

    /**
     * The chosen value — Matt, Gloss, Normal, Wet.
     *
     * Its foreign key is COMPOSITE, declared in the table's extras below, to
     * (id, option_id) rather than (id). That is the whole reason 0019 made the
     * values a child table instead of a `text[]`: the database itself refuses a
     * process claiming "Gold" lamination, rather than the application
     * remembering to.
     */
    fabricationValueId: uuid(),

    seq: integer(),
    notes: text(),
  },
  (t) => [
    /*
     * One consignment cannot carry the same process twice — but THREE
     * lamination options map to one LAMINATION stage, so a party sending
     * sheets for matt lamination and silver lamination needs two rows on that
     * stage. The old index on (consignment, stage) made that impossible.
     *
     * NULLS NOT DISTINCT is what keeps both halves true. Without it, NULLs do
     * not conflict, so "lamination, kind unstated" could be recorded twice:
     *
     *   (consignment, LAMINATION, null) twice      -> still refused
     *   (consignment, LAMINATION, two kinds)       -> now allowed
     *
     * Partial, so a removed process can be added back.
     */
    uniqueIndex("job_work_in_process_key")
      .on(t.jobWorkInId, t.stageCode, t.fabricationOptionId)
      .where(sql`${t.deletedAt} is null`),
    index("job_work_in_process_stage_idx").on(t.stageCode),
    index("job_work_in_process_option_idx")
      .on(t.fabricationOptionId)
      .where(sql`${t.deletedAt} is null`),

    foreignKey({
      name: "job_work_in_process_value_belongs_to_option",
      columns: [t.fabricationValueId, t.fabricationOptionId],
      foreignColumns: [fabricationOptionValue.id, fabricationOptionValue.optionId],
    }),

    /* A value with no option is not a half-answer, it is an unreadable row:
       nothing could say what the value is a value OF. */
    check(
      "job_work_in_process_value_needs_option",
      sql`${t.fabricationValueId} is null or ${t.fabricationOptionId} is not null`,
    ),

    check("job_work_in_process_seq_positive", sql`${t.seq} is null or ${t.seq} > 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_in_return                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Their material going back, in however many lots it goes back in.
 *
 * SOFT-DELETABLE, and that is the difference between this and the chase log
 * below. A return carries a QUANTITY, so a wrong one moves the balance and must
 * be correctable; the correction is a void that stays on the record, struck
 * through, with who did it and when. A chase carries only words, and the
 * correction for wrong words is the next note.
 */
export const jobWorkInReturn = pgTable(
  "job_work_in_return",
  {
    ...baseColumns(),

    jobWorkInId: uuid()
      .notNull()
      .references(() => jobWorkIn.id, { onDelete: "cascade" }),

    returnedAt: timestamp({ withTimezone: true }).notNull(),
    returnedQty: integer().notNull(),

    /**
     * Our challan, the one that went out with their goods.
     *
     * FREE-TYPED TEXT UNTIL 0071, which made it the only outgoing document in
     * this system with no series behind it. The form no longer asks: the
     * challan register allocates CHL-YYYY-NNNN and the action writes it here,
     * in the same transaction as the return.
     *
     * Still nullable, because returns recorded before 0071 have no challan row
     * to take a number from.
     */
    ourChallanNo: text(),
    remarks: text(),
  },
  (t) => [
    index("job_work_in_return_job_idx").on(t.jobWorkInId),
    check("job_work_in_return_qty_positive", sql`${t.returnedQty} > 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* job_work_party_followup                                                     */
/* -------------------------------------------------------------------------- */

/**
 * One payment chase against a PARTY (P19, re-keyed by 0062).
 *
 * AGAINST THE PARTY, NOT THE BILL. One phone call settles everything a party
 * owes. Keyed per bill, this would make somebody ring the same accounts
 * department three times, or — far likelier — log one call against one bill and
 * leave the other two looking unchased.
 *
 * APPEND-ONLY, by trigger. What somebody said on the phone is not editable
 * afterwards.
 */
export const jobWorkPartyFollowup = pgTable(
  "job_work_party_followup",
  {
    ...baseColumns(),

    partyId: uuid()
      .notNull()
      .references(() => jobWorkParty.id),

    chasedAt: timestamp({ withTimezone: true }).notNull(),

    /** What they said. NOT NULL: a call with no note is a tally, not a record. */
    note: text().notNull(),

    /** The date they gave, if they gave one. Nullable — most calls get nothing. */
    promisedPayBy: date(),
  },
  (t) => [
    index("job_work_party_followup_party_idx").on(t.partyId, t.chasedAt.desc()),
    check("job_work_party_followup_note_not_blank", sql`length(trim(${t.note})) > 0`),
    // A promise to pay on a day that has already gone is a typo.
    check(
      "job_work_party_followup_promise_not_past",
      sql`${t.promisedPayBy} is null
          or ${t.promisedPayBy} >= ((${t.chasedAt} at time zone 'Asia/Kolkata')::date)`,
    ),
  ],
);

export type JobWorkParty = typeof jobWorkParty.$inferSelect;
export type NewJobWorkParty = typeof jobWorkParty.$inferInsert;
export type JobWorkIn = typeof jobWorkIn.$inferSelect;
export type NewJobWorkIn = typeof jobWorkIn.$inferInsert;
export type JobWorkInProcess = typeof jobWorkInProcess.$inferSelect;
export type JobWorkInReturn = typeof jobWorkInReturn.$inferSelect;
export type JobWorkPartyFollowup = typeof jobWorkPartyFollowup.$inferSelect;
