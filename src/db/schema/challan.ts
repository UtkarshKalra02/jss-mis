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

import { baseColumns } from "./_shared";
import { challanKindEnum, challanOriginEnum } from "./enums";
import { jobWorkInReturn } from "./job-work-in";
import { jobWorkOut } from "./job-work-out";

/**
 * THE CHALLAN REGISTER — 0071.
 *
 * Utkarsh, 31 Dec 2026: *"Also I need all challans which are made to be made
 * here as well. Or if made on paper type the details in the system. So no
 * challan is lost. And challan should have 3 copies when printed."*
 *
 * ONE REGISTER AND ONE SERIES, not a print page bolted onto each module.
 *
 * The stated goal is that no challan is lost, and a single gapless sequence is
 * what makes a missing one VISIBLE: CHL-2026-0041 absent between 0040 and 0042
 * is a question somebody can ask. Three series, one per kind, cannot be read
 * that way — a gap in any of them looks like a number never reached. `kind`
 * says what the challan is for; the number says only that it is the next one.
 */
export const challan = pgTable(
  "challan",
  {
    ...baseColumns(),

    /**
     * CHL-YYYY-NNNN, financial year scoped.
     *
     * NOT NULL, unlike a quotation's number. A quotation has a draft life
     * before it is sent; a challan does not — the goods are leaving the gate,
     * so it is written at that moment and numbered then.
     */
    challanNo: text().notNull(),
    challanDate: date().notNull(),

    kind: challanKindEnum().notNull(),
    origin: challanOriginEnum().notNull().default("Issued here"),

    /**
     * WHO IT IS GOING TO, as text.
     *
     * Three kinds of counterparty can receive one: a job-work vendor, a party
     * getting their own material back, and anybody else. Rather than three
     * nullable foreign keys and a rule about which is set, the name is stored
     * and the optional links below record which register it came from. The text
     * is what PRINTS, so the sheet cannot change under a party who was renamed
     * after the goods left.
     */
    partyName: text().notNull(),
    partyAddress: text(),
    partyGstin: text(),

    /** Where the goods are going, when that is not the party's own address. */
    shipTo: text(),

    /* For the transporter's copy. */
    vehicleNo: text(),
    transporter: text(),
    ewayBillNo: text(),

    remarks: text(),

    /**
     * OPTIONAL LINKS, so a challan can stand alone.
     *
     * *"a full challan generator for anything that goes out"* — most hang off a
     * movement, but the register has to take the one-off that fits neither.
     */
    jobWorkOutId: uuid().references(() => jobWorkOut.id),
    jobWorkInReturnId: uuid().references(() => jobWorkInReturn.id),
  },
  (t) => [
    uniqueIndex("challan_challan_no_key")
      .on(t.challanNo)
      .where(sql`${t.deletedAt} is null`),
    index("challan_date_idx").on(t.challanDate.desc()),
    index("challan_job_work_out_idx").on(t.jobWorkOutId),
    index("challan_job_work_in_return_idx").on(t.jobWorkInReturnId),

    check("challan_no_not_blank", sql`nullif(btrim(${t.challanNo}), '') is not null`),
    check("challan_party_not_blank", sql`nullif(btrim(${t.partyName}), '') is not null`),
    /*
     * At most ONE movement. Both set would be one piece of paper covering
     * material going out to a vendor and a party's goods going home.
     */
    check(
      "challan_one_movement_at_most",
      sql`num_nonnulls(${t.jobWorkOutId}, ${t.jobWorkInReturnId}) <= 1`,
    ),
  ],
);

/** What is in it. */
export const challanItem = pgTable(
  "challan_item",
  {
    ...baseColumns(),

    challanId: uuid()
      .notNull()
      .references(() => challan.id, { onDelete: "cascade" }),
    lineNo: integer().notNull(),

    /**
     * TYPED, like the job-work-in description.
     *
     * What leaves on a challan is often half-finished goods with no item code:
     * "12,000 printed sheets, 300 gsm, for lamination" is the honest
     * description and no master in this system holds it.
     */
    description: text().notNull(),
    /* numeric, because paper goes in halves (0068) and so does what leaves. */
    qty: numeric({ precision: 14, scale: 2 }).notNull(),
    unit: text().notNull(),
    remarks: text(),
  },
  (t) => [
    uniqueIndex("challan_item_line_key")
      .on(t.challanId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index("challan_item_challan_idx").on(t.challanId),

    check("challan_item_line_no_positive", sql`${t.lineNo} > 0`),
    check("challan_item_qty_positive", sql`${t.qty} > 0`),
    check(
      "challan_item_description_not_blank",
      sql`nullif(btrim(${t.description}), '') is not null`,
    ),
    check("challan_item_unit_not_blank", sql`nullif(btrim(${t.unit}), '') is not null`),
  ],
);
