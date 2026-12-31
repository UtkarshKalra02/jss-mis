import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns, MONEY } from "./_shared";
import { client } from "./reference";
import {
  costingMarginModeEnum,
  costingPastingEnum,
  costingPrintingTypeEnum,
  costingStatusEnum,
  costingSurfaceEnum,
} from "./enums";
import { appUser } from "./users";
import type { CostingRateEntries } from "@/modules/costing/rates";

/**
 * Costing — section DD, migration 0053.
 *
 * Asked for by Utkarsh on 5 Dec 2026 by pasting the factory's own costing
 * rulebook, with two instructions that shape this table more than anything
 * else: paper rates are typed every time rather than kept in a master, and the
 * quotation carries a price and specifications but NO GST, because "it willl go
 * in the bill".
 *
 * WHAT IS HERE AND WHAT IS NOT. The inputs of a costing, and the rates that
 * costing used. No computed amount at all — not a line, not the total, not the
 * selling price. Those come from computeCosting() and sellingPrice() in
 * src/modules/costing/, which are pure functions over exactly these columns.
 * That is non-negotiable 2 applied to money: a stored total is a second
 * definition of the arithmetic, and the first time it disagrees with the engine
 * nobody can say which one is the costing.
 *
 * WHY THE RATES ARE STORED, which looks like the opposite of that rule. A rate
 * is not derived from anything; it is a fact about what was agreed on the day,
 * like confirmed_at or a petty cash amount. Freezing it onto the sheet is what
 * makes the sheet re-derivable forever: correct the paper rate tomorrow and
 * every costing already taken still computes the figure the customer was
 * quoted. A quotation that silently re-prices itself six months later is worse
 * than no quotation at all.
 *
 * NULLABLE EVERYWHERE THE RULEBOOK SAYS "ASK". The rulebook's safeguard table
 * is explicit: missing paper rate, ask; missing UPS with a piece-based charge,
 * ask; die price, labour, freight, PVC, ask. So `undefined` here means nobody
 * has said, and 0 means somebody has said there is none — and the engine treats
 * the two completely differently. A column that defaulted those to zero would
 * turn every unasked question into a confident wrong answer, which is the only
 * kind of costing error that reaches a customer.
 */

/**
 * The rate snapshot, as it is stored.
 *
 * PARTIAL, since DD10: a sheet carries the rates somebody typed on it and no
 * others. An absent rate is not a gap to be filled in on read — it is a head
 * the engine will decline to cost and will ask about, which is the whole reason
 * Utkarsh asked for rates to be entered by hand while they are unverified.
 *
 * jsonb rather than twenty-one columns because it is read and written whole by
 * one function and never queried field by field — and because a rulebook that
 * grows a twenty-second rate should not need a migration before a job can be
 * costed with it.
 */
export type StoredCostingRates = CostingRateEntries;

export const costingSheet = pgTable(
  "costing_sheet",
  {
    ...baseColumns(),

    /** CST-2026-0001. */
    costingNo: text().notNull(),

    /**
     * OPTIONAL, deliberately. A costing is often taken before the customer is a
     * customer — that is what a quotation is for. When it IS a client, this is
     * the client master's row, so the quotation prints the name the rest of the
     * system knows them by; `clientName` carries the typed name otherwise.
     */
    clientId: uuid().references(() => client.id),
    clientName: text(),

    jobName: text().notNull(),
    product: text(),

    /* -- the sheet -------------------------------------------------------- */

    /** PAPER sheet inches, not the carton's. numeric so 22.5" is sayable. */
    sheetLengthIn: numeric({ precision: 8, scale: 2 }).notNull(),
    sheetWidthIn: numeric({ precision: 8, scale: 2 }).notNull(),
    gsm: integer().notNull(),
    paperType: text(),

    /**
     * NULLABLE, which cuts against Utkarsh's "put it in every time".
     *
     * It is entered every time a costing is TAKEN. A draft saved while somebody
     * rings the supplier has no rate yet, and that is exactly the NOT FINAL
     * state the rulebook describes. The rule bites at approval instead, where
     * the constraint below requires it.
     */
    paperRate: numeric(MONEY),

    actualSheets: integer().notNull(),

    /* -- the part, and the job ------------------------------------------- */

    /**
     * THREE SIZES, and this table holds all of them (DD14). Utkarsh: "the paper
     * size comes big suppose 25x36, it gets divided into parts according to job
     * size. And that part has number of Ups per piece."
     *
     * The PART is the piece the sheet is cut into — what the press runs, what
     * the laminator coats, what the die cuts. Every per-1,000 rate and all four
     * coatings are charged on it.
     *
     * Nullable, because a job with no lamination, varnish, hybrid UV or full UV
     * never needs the size. When one of those applies the engine refuses to
     * cost it without one — the same place every other "ask, do not assume"
     * rule bites, rather than a constraint that would block saving a
     * half-filled draft.
     */
    partLengthIn: numeric({ precision: 8, scale: 2 }),
    partWidthIn: numeric({ precision: 8, scale: 2 }),

    /**
     * How many parts one sheet is cut into. TYPED, never derived from the two
     * sizes: `floor(25 ÷ 12.5) × floor(36 ÷ 18)` ignores grain direction and
     * gripper margin, so it is confidently wrong on exactly the jobs where it
     * matters.
     *
     * DEFAULT 1 is the identity — a job that runs on the whole sheet has one
     * part, and then every figure is what it was before DD14. That is also what
     * makes 0055 safe on a row that predates it.
     */
    partsPerSheet: integer().notNull().default(1),

    /**
     * The FINISHED CARTON in inches. Recorded and printed on the quotation's
     * specification, because it is the size the customer recognises — and NOT
     * costed on by anything. DD12 had the coatings dividing this; DD14 moved
     * them to the part, which is what physically goes through the machine.
     */
    jobLengthIn: numeric({ precision: 8, scale: 2 }),
    jobWidthIn: numeric({ precision: 8, scale: 2 }),

    /** Pieces per sheet. Lock pasting and cost per piece both refuse without it. */
    ups: integer(),

    /**
     * THE QUANTITY BEING QUOTED — what the customer is buying (DD16).
     *
     * Cost per piece divides by THIS, never by sheets × ups: the rulebook's own
     * example quotes 15,200, not the 16,000 that theoretically run. It was
     * called `good_finished_qty` until 0056 and described as what actually came
     * out good, which cannot be known when a quotation is priced — and
     * approval, which issues the quotation, requires it. Utkarsh, 6 Dec 2026:
     * "it's the quantity being quoted."
     */
    quotedQty: integer(),

    /* -- printing --------------------------------------------------------- */

    printingType: costingPrintingTypeEnum(),

    /**
     * Colours in TWO categories, not three (DD12). Utkarsh: "Metallic/UV/LED is
     * the same thing" — so metallic and UV, which the rulebook listed apart and
     * priced identically at ₹350, are one count against one plate rate.
     *
     * Still counted separately from normal, because that rate differs (₹250)
     * and a metallic plate REPLACES the normal rate for that colour rather
     * than adding to it.
     */
    coloursNormal: integer().notNull().default(0),
    coloursMetallicUv: integer().notNull().default(0),

    /* -- surface ---------------------------------------------------------- */

    lamination: costingSurfaceEnum().notNull().default("None"),
    varnish: boolean().notNull().default(false),
    hybridUv: boolean().notNull().default(false),
    fullUv: boolean().notNull().default(false),
    spotUv: boolean().notNull().default(false),

    /** Null: nobody has said whether the ₹1,000 frame applies. The engine asks. */
    spotUvFrame: boolean(),

    /* -- foiling, three separate components ------------------------------- */

    foiling: boolean().notNull().default(false),
    /** The area actually foiled. NOT assumed to be the whole sheet. */
    foilAreaLengthIn: numeric({ precision: 8, scale: 2 }),
    foilAreaWidthIn: numeric({ precision: 8, scale: 2 }),
    /** Sheets that go through foiling, when not all of them do. */
    foiledSheets: integer(),
    /** Confirmed. The rulebook's ₹1,500–₹2,500 is a range, not a rate. */
    foilBlockCharge: numeric(MONEY),

    /* -- tooling and cutting ---------------------------------------------- */

    /**
     * Null is unconfirmed; 0 is "existing die, nothing to charge". Both are
     * real answers and they are not the same answer, which is why this is not
     * `default(0)`.
     */
    dieCharge: numeric(MONEY),
    dieCutting: boolean().notNull().default(false),
    embossing: boolean().notNull().default(false),
    embossingPolymers: integer().notNull().default(0),

    /* -- pasting ---------------------------------------------------------- */

    pasting: costingPastingEnum().notNull().default("None"),
    /** Manual pasting has no rate; this is the confirmed charge for the job. */
    manualPastingCharge: numeric(MONEY),

    /* -- coatings typed by hand ------------------------------------------- */

    /*
     * Utkarsh, 31 Dec 2026: "Add HSL Coating and Primer cost as well
     * (optional) in costing which will be added manually."
     *
     * BOTH ARE AMOUNTS, NOT RATES, and that is the whole design. The rulebook
     * carries no rate for either, so there is nothing to multiply by an area
     * or a sheet count — the person costing the job types what it costs. They
     * follow PVC rather than lamination: absent means there is none, and the
     * engine does not put either in `unresolved`, because a coating that
     * applies to a minority of jobs would otherwise add two questions to
     * every costing that has nothing to do with it, and noise in that list is
     * what stops people reading it.
     *
     * NOT made exclusive with lamination or varnish. That exclusivity exists
     * because the rulebook names charging varnish AND lamination as the
     * mistake to prevent; it says nothing about these, and refusing a
     * combination nobody has told me is wrong would reject real jobs.
     */
    hslCoating: numeric(MONEY),
    primer: numeric(MONEY),

    /* -- job-level charges ------------------------------------------------ */

    labour: numeric(MONEY),
    /** Packing is INSIDE freight and forwarding. Never charged twice. */
    freight: numeric(MONEY),
    pvc: numeric(MONEY),

    /* -- the rates this sheet used ---------------------------------------- */

    /**
     * NOT NULL, and `{}` is a legitimate value — a costing saved before any
     * rate was typed. The column being required is what stops a sheet existing
     * with no record at all of what it was costed on; it does not require that
     * the record be complete.
     */
    rates: jsonb().$type<StoredCostingRates>().notNull(),

    /* -- price ------------------------------------------------------------ */

    marginPct: numeric({ precision: 6, scale: 2 }),
    marginMode: costingMarginModeEnum().notNull().default("gross_margin"),

    /* -- approval --------------------------------------------------------- */

    status: costingStatusEnum().notNull().default("Draft"),
    approvedAt: timestamp({ withTimezone: true }),
    approvedBy: uuid().references(() => appUser.id),

    /**
     * QT-2026-0001, allocated when an approved costing becomes a quotation.
     * The QT series has existed in numbering.ts since Phase 2 and had never
     * been used by anything.
     */
    quotationNo: text(),
    quotedAt: timestamp({ withTimezone: true }),

    notes: text(),
  },
  (t) => [
    /*
     * EXPLICIT IS NULL / IS NOT NULL ON EVERY TERM, the 0045/0046 lesson: a
     * CHECK PASSES when its expression evaluates to NULL, so `col > 0` on a
     * nullable column admits nulls silently and is not a rule at all.
     */
    check("costing_sheet_job_name_not_blank", sql`length(btrim(${t.jobName})) > 0`),

    check(
      "costing_sheet_sheet_positive",
      sql`${t.sheetLengthIn} is not null and ${t.sheetLengthIn} > 0
          and ${t.sheetWidthIn} is not null and ${t.sheetWidthIn} > 0
          and ${t.gsm} is not null and ${t.gsm} > 0
          and ${t.actualSheets} is not null and ${t.actualSheets} > 0`,
    ),

    check("costing_sheet_paper_rate_positive", sql`${t.paperRate} is null or ${t.paperRate} > 0`),

    check(
      "costing_sheet_counts_positive",
      sql`(${t.ups} is null or ${t.ups} > 0)
          and (${t.quotedQty} is null or ${t.quotedQty} > 0)
          and (${t.foiledSheets} is null or ${t.foiledSheets} > 0)`,
    ),

    check(
      "costing_sheet_colours_not_negative",
      sql`${t.coloursNormal} is not null and ${t.coloursNormal} >= 0
          and ${t.coloursMetallicUv} is not null and ${t.coloursMetallicUv} >= 0
          and ${t.embossingPolymers} is not null and ${t.embossingPolymers} >= 0`,
    ),

    /*
     * The job size, by the 0045 lesson: a CHECK passes when its expression is
     * NULL, so "is null or > 0" has to be written out for each term or a null
     * length with a given width would slip through.
     */
    check(
      "costing_sheet_job_size_positive",
      sql`(${t.jobLengthIn} is null or ${t.jobLengthIn} > 0)
          and (${t.jobWidthIn} is null or ${t.jobWidthIn} > 0)
          and (${t.partLengthIn} is null or ${t.partLengthIn} > 0)
          and (${t.partWidthIn} is null or ${t.partWidthIn} > 0)`,
    ),

    /*
     * At least one part to a sheet. Zero would make parts zero and every
     * per-part head free, which is the silent kind of wrong.
     */
    check(
      "costing_sheet_parts_per_sheet_positive",
      sql`${t.partsPerSheet} is not null and ${t.partsPerSheet} >= 1`,
    ),

    /*
     * BOTH or NEITHER. One dimension alone is not a size, and the engine would
     * read it as no size at all and refuse to cost the coating — a refusal
     * whose cause is invisible on the screen, because the box that IS filled in
     * looks answered.
     */
    check(
      "costing_sheet_job_size_complete",
      sql`(${t.jobLengthIn} is null) = (${t.jobWidthIn} is null)
          and (${t.partLengthIn} is null) = (${t.partWidthIn} is null)`,
    ),

    /*
     * Zero is legitimate on every one of these — an existing die costs
     * nothing, a job with no freight is a real job — so the bound is on the
     * sign. Whether an amount has been CONFIRMED is the engine's business, and
     * it asks for each one by name.
     */
    check(
      "costing_sheet_charges_not_negative",
      sql`(${t.dieCharge} is null or ${t.dieCharge} >= 0)
          and (${t.foilBlockCharge} is null or ${t.foilBlockCharge} >= 0)
          and (${t.manualPastingCharge} is null or ${t.manualPastingCharge} >= 0)
          and (${t.labour} is null or ${t.labour} >= 0)
          and (${t.freight} is null or ${t.freight} >= 0)
          and (${t.pvc} is null or ${t.pvc} >= 0)
          and (${t.hslCoating} is null or ${t.hslCoating} >= 0)
          and (${t.primer} is null or ${t.primer} >= 0)`,
    ),

    check(
      "costing_sheet_foil_area_positive",
      sql`(${t.foilAreaLengthIn} is null or ${t.foilAreaLengthIn} > 0)
          and (${t.foilAreaWidthIn} is null or ${t.foilAreaWidthIn} > 0)`,
    ),

    /*
     * VARNISH AND LAMINATION ARE MUTUALLY EXCLUSIVE, at the database and not
     * only in the engine. The rulebook names charging both as the mistake to
     * prevent, and a rule that lives in one language is a rule a script walks
     * around.
     */
    check(
      "costing_sheet_varnish_xor_lamination",
      sql`${t.varnish} is not null and ${t.lamination} is not null
          and not (${t.varnish} = true and ${t.lamination} <> 'None')`,
    ),

    /*
     * A gross margin of 100% has no selling price and above it the price is
     * negative. Markup has no such ceiling, so the bound is on the mode.
     */
    check(
      "costing_sheet_margin_sane",
      sql`${t.marginPct} is null
          or (${t.marginPct} >= 0 and (${t.marginMode} = 'markup' or ${t.marginPct} < 100))`,
    ),

    /*
     * Approval is all of its facts or none of them. A sheet that is Approved
     * with nobody's name on it is the thing an approval exists to prevent, and
     * one with no margin or no paper rate is not a price.
     */
    check(
      "costing_sheet_approval_complete",
      sql`(${t.status} = 'Draft' and ${t.approvedAt} is null and ${t.approvedBy} is null)
          or (${t.status} = 'Approved'
              and ${t.approvedAt} is not null
              and ${t.approvedBy} is not null
              and ${t.paperRate} is not null
              and ${t.marginPct} is not null)`,
    ),

    /*
     * A quotation number without a date, or a date without a number, means one
     * of the two writes was lost. A quotation off an unapproved costing is a
     * price nobody signed off.
     */
    check(
      "costing_sheet_quotation_paired",
      sql`(${t.quotationNo} is null and ${t.quotedAt} is null)
          or (${t.quotationNo} is not null
              and ${t.quotedAt} is not null
              and ${t.status} = 'Approved')`,
    ),

    /* Partial, as everywhere else: a voided sheet must not hold its number
     * hostage, and two live sheets must never share one. */
    uniqueIndex("costing_sheet_no_key")
      .on(t.costingNo)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex("costing_sheet_quotation_no_key")
      .on(t.quotationNo)
      .where(sql`${t.deletedAt} is null and ${t.quotationNo} is not null`),

    index("costing_sheet_client_idx").on(t.clientId),
    index("costing_sheet_status_idx").on(t.status),
  ],
);
