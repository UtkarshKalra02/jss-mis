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
import { enquiryLostReasonEnum, enquiryStatusEnum, quotationStatusEnum } from "./enums";
import { client } from "./reference";
import { appUser } from "./users";

/* -------------------------------------------------------------------------- */
/* enquiry_source                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Where an enquiry came from — a TABLE, not an enum.
 *
 * The build spec asked for "enum, ADMIN-editable lookup", which cannot both be
 * true: changing a Postgres enum is a migration and a deploy, so an admin
 * screen over one would be a lie. This follows `stage` instead, which is the
 * pattern already established for a list the factory owns rather than the
 * code — and which non-negotiable 5 exists to protect. The day somebody starts
 * getting work through Instagram, that is a row, not a release.
 *
 * Deactivated rather than deleted, for the same reason a stage is: enquiries
 * already recorded against a source must keep reading correctly after it stops
 * being offered on the form.
 */
export const enquirySource = pgTable(
  "enquiry_source",
  {
    ...baseColumns(),

    /** REFERRAL, INDIAMART. Stable; the display name is what gets edited. */
    code: text().notNull(),
    name: text().notNull(),

    sequence: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("enquiry_source_code_key")
      .on(t.code)
      .where(sql`${t.deletedAt} is null`),
    index("enquiry_source_sequence_idx").on(t.sequence),
  ],
);

/* -------------------------------------------------------------------------- */
/* enquiry                                                                     */
/* -------------------------------------------------------------------------- */

export const enquiry = pgTable(
  "enquiry",
  {
    ...baseColumns(),

    /** ENQ-YYYY-NNNN, financial year. */
    enquiryNo: text().notNull(),

    clientId: uuid()
      .notNull()
      .references(() => client.id),

    /**
     * Defaults to today in IST, not UTC. An enquiry taken at 9pm in Delhi is
     * 15:30 UTC the SAME day, and `current_date` on a UTC server would file it
     * under yesterday — which would also hand it the wrong financial year
     * every 31 March. Same reasoning as `today_ist()` in the derived views.
     */
    enquiryDate: date()
      .notNull()
      .default(sql`today_ist()`),

    sourceId: uuid()
      .notNull()
      .references(() => enquirySource.id),

    /** Who sent them, when the source is a referral. Free text by design. */
    referredBy: text(),

    /** Free text, NOT a design FK — at enquiry stage there is no design yet. */
    itemDescription: text().notNull(),
    qty: integer(),

    /**
     * THE CLIENT'S STATED ASK, and nothing more.
     *
     * It must never be copied into `po_item.committed_date`. What a client
     * asks for and what this factory commits to are different numbers, and
     * OTD is measured against the second one — silently promoting an ask into
     * a commitment would make the factory late against a date nobody here ever
     * agreed to.
     */
    clientRequiredDate: date(),

    /**
     * An enquiry that never converts stays in the system as 'Lost' rather
     * than being deleted — the quote-to-win rate is meaningless without the
     * losses.
     */
    status: enquiryStatusEnum().notNull().default("Open"),
    lostReason: enquiryLostReasonEnum(),
    lostNotes: text(),

    /** Set when status moves to Won, Lost or Dropped. */
    closedAt: date(),

    ownerUserId: uuid()
      .notNull()
      .references(() => appUser.id),
  },
  (t) => [
    uniqueIndex("enquiry_no_key")
      .on(t.enquiryNo)
      .where(sql`${t.deletedAt} is null`),
    index("enquiry_client_idx").on(t.clientId),
    index("enquiry_status_idx").on(t.status),
    index("enquiry_source_idx").on(t.sourceId),
    index("enquiry_owner_idx").on(t.ownerUserId),

    // Spec section 4.2: lost_reason is required when status = Lost. Enforced
    // in the database, not only in the form, so a bulk update or a script
    // cannot produce a Lost enquiry with no explanation.
    //
    // The blank-string half of the old check is gone with the text column —
    // an enum cannot hold one.
    check(
      "enquiry_lost_reason_required",
      sql`${t.status} <> 'Lost' or ${t.lostReason} is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* quotation                                                                   */
/* -------------------------------------------------------------------------- */

export const quotation = pgTable(
  "quotation",
  {
    ...baseColumns(),

    /**
     * QT-YYYY-NNNN, financial year. NULL WHILE A DRAFT.
     *
     * Allocated on ISSUE, not on creation. Taking a number the moment somebody
     * starts typing means a discarded draft leaves a hole in the series — and a
     * gap in an outgoing numbered document is the kind of thing a customer or
     * an auditor asks about, with no answer but "somebody changed their mind".
     * The costing sheet already works this way: no quotation number until it is
     * approved.
     *
     * Several drafts hold NULL at once, which the unique index allows because
     * Postgres does not treat NULLs as equal. `quotation_issued_has_number` is
     * the other half: nothing goes out without one.
     */
    quoteNo: text(),

    /**
     * NULLABLE SINCE 0070. A quotation no longer has to come from an enquiry:
     * the office types one for a customer who rang up, and the enquiry pipeline
     * this column was built for has two rows and no screen.
     *
     * Kept rather than dropped because it is the one link back to where the ask
     * came from, and the pipeline may yet be finished.
     */
    enquiryId: uuid().references(() => enquiry.id),

    quoteDate: date().notNull(),
    validUntil: date(),

    /*
     * WHO IT IS FOR. Either a linked client or a typed name — the costing
     * sheet's pattern, because a quotation is often the first document a new
     * customer ever gets, before anybody has made them a client record.
     *
     * The CHECK only bites once the document has been ISSUED: a draft may be
     * started with nothing on it at all.
     */
    clientId: uuid().references(() => client.id),
    clientName: text(),

    /** Their reference — the enquiry number or email subject they quoted at us. */
    clientRef: text(),

    /** "Quotation for printing of mono cartons" — the one-line what-this-is. */
    subject: text(),

    /**
     * NULL MEANS DRAFT, and the printed sheet says so in a band across the top.
     *
     * Paper outlives the screen it came from. A half-finished quotation that
     * printed like a finished one is the same failure the costing sheet's
     * "NOT A QUOTATION" band exists to prevent.
     */
    issuedAt: timestamp({ withTimezone: true }),

    /*
     * THE FOUR TERMS ONLY JSS KNOWS.
     *
     * The standing clauses — GST excluded, ±10% tolerance, approved proof,
     * shade variation, tooling, jurisdiction — are identical on every
     * quotation and live in the print component so they cannot drift apart.
     *
     * These four are stored because nobody has told me what JSS's are, and a
     * quotation that commits the factory to terms it never agreed is worse
     * than one with a ruled line to write them on. Same rule the letterhead
     * already follows for the GSTIN it does not have.
     */
    validityDays: integer(),
    paymentTerms: text(),
    deliveryTerms: text(),
    freightTerms: text(),
    /** Anything specific to this job. Free text, printed as typed. */
    extraTerms: text(),

    status: quotationStatusEnum().notNull().default("Draft"),
    notes: text(),
  },
  (t) => [
    uniqueIndex("quotation_no_key")
      .on(t.quoteNo)
      .where(sql`${t.deletedAt} is null`),
    index("quotation_enquiry_idx").on(t.enquiryId),
    check(
      "quotation_issued_needs_client",
      sql`${t.issuedAt} is null
          or ${t.clientId} is not null
          or nullif(btrim(coalesce(${t.clientName}, '')), '') is not null`,
    ),
    check(
      "quotation_validity_days_positive",
      sql`${t.validityDays} is null or ${t.validityDays} > 0`,
    ),
    check(
      "quotation_issued_has_number",
      sql`${t.issuedAt} is null
          or nullif(btrim(coalesce(${t.quoteNo}, '')), '') is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* quotation_item                                                              */
/* -------------------------------------------------------------------------- */

/**
 * One item on a quotation. A quotation may carry several.
 */
export const quotationItem = pgTable(
  "quotation_item",
  {
    ...baseColumns(),

    quotationId: uuid()
      .notNull()
      .references(() => quotation.id),

    /**
     * The order the lines print in — typed, not the insert order, so a line
     * can be moved without rewriting its neighbours.
     */
    lineNo: integer().notNull(),

    itemName: text().notNull(),

    /**
     * EVERY SPECIFICATION, TYPED. Utkarsh: "specifications (all types
     * manually)".
     *
     * One free-text block per item rather than thirty columns, because a
     * quotation's specification is whatever the job needs said about it:
     * board, GSM and ply for a carton; size, pages and binding for a book.
     * Neither list is the other's, and a form that insisted on one would make
     * the other unquotable. The costing sheet holds the structured version for
     * the jobs it covers; this document is deliberately not limited to those.
     */
    specifications: text(),

    remarks: text(),
  },
  (t) => [
    uniqueIndex("quotation_item_line_key")
      .on(t.quotationId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index("quotation_item_quotation_idx").on(t.quotationId),
    check("quotation_item_line_no_positive", sql`${t.lineNo} > 0`),
    check(
      "quotation_item_name_not_blank",
      sql`nullif(btrim(${t.itemName}), '') is not null`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* quotation_item_qty                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A quantity this item is quoted at, and the rate at that quantity.
 *
 * SEVERAL ROWS FOR ONE ITEM ARE ALTERNATIVES, NOT LINES THAT ADD UP. Utkarsh:
 * "Can quote on multiple qties of the same item" — 5,000 at one rate, 10,000 at
 * a better one, and the customer picks. Summing them would produce a number
 * that means nothing, on a document a customer may sign, so the printed sheet
 * refuses to total a quotation that carries any item with more than one.
 */
export const quotationItemQty = pgTable(
  "quotation_item_qty",
  {
    ...baseColumns(),

    quotationItemId: uuid()
      .notNull()
      .references(() => quotationItem.id),

    qty: integer().notNull(),

    /**
     * FOUR DECIMALS, not two. A carton rate is ₹2.5673, and rounding it to the
     * paisa moves the total by rupees over fifteen thousand pieces — the same
     * reason the costing quotation already prints a rate to four places.
     *
     * THE LINE AMOUNT IS NOT STORED. It is always qty × rate, computed where it
     * is shown, so the sheet cannot disagree with itself about its own
     * arithmetic. A stored total beside a rate is two sources of truth for one
     * figure, which is the bug 0070 removed from `quotation` itself.
     */
    ratePerUnit: numeric({ precision: 14, scale: 4 }),
  },
  (t) => [
    /* The same quantity twice on one item is a typo, not two offers. */
    uniqueIndex("quotation_item_qty_key")
      .on(t.quotationItemId, t.qty)
      .where(sql`${t.deletedAt} is null`),
    index("quotation_item_qty_item_idx").on(t.quotationItemId),
    check("quotation_item_qty_positive", sql`${t.qty} > 0`),
    check(
      "quotation_item_qty_rate_not_negative",
      sql`${t.ratePerUnit} is null or ${t.ratePerUnit} >= 0`,
    ),
  ],
);

export type Enquiry = typeof enquiry.$inferSelect;
export type EnquirySource = typeof enquirySource.$inferSelect;
export type Quotation = typeof quotation.$inferSelect;
export type QuotationItem = typeof quotationItem.$inferSelect;
export type QuotationItemQty = typeof quotationItemQty.$inferSelect;
