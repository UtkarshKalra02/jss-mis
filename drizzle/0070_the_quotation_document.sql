-- ---------------------------------------------------------------------------
-- 0070 — the quotation document
--
-- Utkarsh, 31 Dec 2026: "There should be an option to print a PI or Quotation
-- PDF which has: The Client, Date, Ref No, Item Name (Could be multiple as
-- well), along with items there should be specifications (all types manually),
-- Qty (Can quote on multiple qties of the same item), +-10%, Total Cost... All
-- on JSS Letterhead."
--
-- NO PROFORMA INVOICE. Asked and answered the same evening: Busy issues it, and
-- an hour earlier tonight 0066 deleted the dispatch challan for exactly that
-- reason. One document, headed Quotation, with no tax figure on it.
--
-- WHY THIS REUSES `quotation` RATHER THAN ADDING A SECOND TABLE
--
-- `quotation` was built for the phase-5 enquiry pipeline: one enquiry, one
-- rate, one total, and a nav entry that was never shown. It holds ZERO rows in
-- both databases and nothing in src/ reads it. A second table called something
-- like `quote_doc` would leave two tables named for one idea, and the next
-- person would have to find out which one is real. So this widens the one that
-- exists instead:
--
--   enquiry_id  NOT NULL -> nullable   (a quotation can start from nothing)
--   + client_id / client_name          (who it is for, the costing pattern:
--                                       a linked client OR a typed name)
--   + the terms the factory alone knows (see below)
--   + quotation_item, quotation_item_qty
--
-- WHY rate_per_unit AND total_value ARE DROPPED
--
-- The document's total is now the sum of its lines. A `total_value` column
-- sitting beside that sum is two sources of truth for the same money, which is
-- the bug this codebase keeps finding in other shapes. Zero rows in both
-- databases and no reader in src/, so nothing is lost; the down file puts them
-- back. Same judgement Utkarsh gave on the six job-kitting columns: drop them
-- for real rather than leave them to rot.
--
-- WHY SEVERAL QUANTITIES HANG OFF AN ITEM
--
-- "Can quote on multiple qties of the same item" is slab pricing: 5,000 at one
-- rate, 10,000 at a better one. They are ALTERNATIVES the customer chooses
-- between, not lines that add up — which is why the printed sheet refuses to
-- total a quotation that carries any item with more than one quantity. A grand
-- total across alternatives would be a number that means nothing, on a document
-- the customer may sign.
--
-- WHY THE RATE CARRIES FOUR DECIMALS AND THE AMOUNT IS NOT STORED
--
-- A carton rate is ₹2.5673, and rounding it to the paisa moves the total by
-- rupees over fifteen thousand pieces — the same reasoning the costing
-- quotation already prints to four places. The line amount is ALWAYS qty ×
-- rate, computed where it is shown, so the sheet can never disagree with
-- itself about its own arithmetic.
--
-- WHICH TERMS ARE STORED AND WHICH ARE STANDING
--
-- The standing clauses (GST excluded, ±10% tolerance, approved proof, shade
-- variation, tooling, jurisdiction) are the same on every quotation and live in
-- the print component, so they cannot drift between documents.
--
-- These four are STORED because only JSS knows them, and a quotation that
-- commits the factory to terms it never agreed is worse than one with a ruled
-- line to write them on — the same rule the letterhead already follows for the
-- GSTIN it does not have:
--
--   validity_days, payment_terms, delivery_terms, freight_terms
--
-- ADDITIVE except for the two dropped columns, both empty everywhere.
--
-- 0069 ADDED THE 'Draft' LABEL AND MUST BE APPLIED FIRST. It is a separate file
-- because Postgres refuses to use a new value of an existing enum type in the
-- transaction that added it; 0069's header has the error and why.
--
-- BACK IT UP FIRST, even though both are empty, because the drop is real:
--   \copy (select * from quotation) to 'quotation-before-0069.csv' csv header
-- ---------------------------------------------------------------------------

-- Postgres 18.7 on both branches, checked: ADD VALUE and then using that value
-- as a column DEFAULT inside ONE transaction works here. Verified against the
-- dev branch in a real transaction before this was written, because on older
-- servers the new label cannot be referenced until the transaction commits and
-- this migration would have failed at the next statement.

-- A typed quotation starts as a draft. The old default of 'Sent' would have
-- meant every half-written document claimed to have gone to the customer.
ALTER TABLE "quotation" ALTER COLUMN "status" SET DEFAULT 'Draft';
--> statement-breakpoint

ALTER TABLE "quotation" ALTER COLUMN "enquiry_id" DROP NOT NULL;
--> statement-breakpoint

-- THE NUMBER IS ALLOCATED ON ISSUE, NOT ON CREATION.
--
-- quote_no was NOT NULL, which forced a QT number to be taken the moment
-- somebody started typing. Discard that draft and the series has a hole in it —
-- and a gap in an outgoing numbered document series is the kind of thing a
-- customer or an auditor asks about, with no answer except "somebody changed
-- their mind". The costing sheet already solved this the same way: the draft
-- carries no quotation number and gets one on approval.
--
-- Several drafts therefore hold NULL at once, which the unique index allows —
-- Postgres does not treat NULLs as equal.
ALTER TABLE "quotation" ALTER COLUMN "quote_no" DROP NOT NULL;
--> statement-breakpoint


ALTER TABLE "quotation" DROP COLUMN "rate_per_unit";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN "total_value";
--> statement-breakpoint

ALTER TABLE "quotation" ADD COLUMN "client_id" uuid REFERENCES "client"("id");
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "client_name" text;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "client_ref" text;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "subject" text;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "issued_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "validity_days" integer;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "payment_terms" text;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "delivery_terms" text;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "freight_terms" text;
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "extra_terms" text;
--> statement-breakpoint

-- A document that has gone to a customer must say who it went to. Written
-- `is null or ... or ...` because a CHECK PASSES when its expression is NULL,
-- which is how 0045 and 0046 both let a null through.
ALTER TABLE "quotation" ADD CONSTRAINT "quotation_issued_needs_client"
  CHECK (
    "issued_at" is null
    or "client_id" is not null
    or nullif(btrim(coalesce("client_name", '')), '') is not null
  );
--> statement-breakpoint

ALTER TABLE "quotation" ADD CONSTRAINT "quotation_validity_days_positive"
  CHECK ("validity_days" is null or "validity_days" > 0);
--> statement-breakpoint

-- The other half of the bargain: nothing goes OUT without a number on it.
ALTER TABLE "quotation" ADD CONSTRAINT "quotation_issued_has_number"
  CHECK (
    "issued_at" is null
    or nullif(btrim(coalesce("quote_no", '')), '') is not null
  );
--> statement-breakpoint

COMMENT ON COLUMN "quotation"."quote_no" IS
  'QT-YYYY-NNNN, financial year. NULL while a draft, allocated on issue so a discarded draft leaves no gap in the series.';
--> statement-breakpoint

COMMENT ON COLUMN "quotation"."issued_at" IS
  'When this went to the customer. NULL = still a draft, and the printed sheet says so in a band.';
--> statement-breakpoint
COMMENT ON COLUMN "quotation"."client_name" IS
  'A typed name, for a customer with no client record yet. The costing sheet pattern.';
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The items, and the quantities each one is quoted at
-- ---------------------------------------------------------------------------

CREATE TABLE "quotation_item" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamp with time zone,

  "quotation_id" uuid NOT NULL REFERENCES "quotation"("id"),

  -- The order the lines print in. Typed by the person, not the insert order,
  -- so a line can be moved without rewriting the others.
  "line_no" integer NOT NULL,

  "item_name" text NOT NULL,

  -- EVERY SPECIFICATION, TYPED. "all types manually" — one free-text block per
  -- item rather than thirty columns, because a quotation's specification is
  -- whatever the job needs said about it: board and GSM for a carton, size and
  -- pages and binding for a book, and neither list is the other's. The costing
  -- sheet has the structured version for the jobs it covers; this document is
  -- deliberately not limited to those.
  "specifications" text,

  "remarks" text,

  CONSTRAINT "quotation_item_line_no_positive" CHECK ("line_no" > 0),
  CONSTRAINT "quotation_item_name_not_blank"
    CHECK (nullif(btrim("item_name"), '') is not null)
);
--> statement-breakpoint

CREATE UNIQUE INDEX "quotation_item_line_key"
  ON "quotation_item" ("quotation_id", "line_no") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "quotation_item_quotation_idx" ON "quotation_item" ("quotation_id");
--> statement-breakpoint

CREATE TABLE "quotation_item_qty" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamp with time zone,

  "quotation_item_id" uuid NOT NULL REFERENCES "quotation_item"("id"),

  "qty" integer NOT NULL,

  -- FOUR DECIMALS. A carton rate is ₹2.5673 and rounding it to the paisa moves
  -- the total by rupees over fifteen thousand pieces.
  "rate_per_unit" numeric(14, 4),

  CONSTRAINT "quotation_item_qty_positive" CHECK ("qty" > 0),
  CONSTRAINT "quotation_item_qty_rate_not_negative"
    CHECK ("rate_per_unit" is null or "rate_per_unit" >= 0)
);
--> statement-breakpoint

-- The same quantity twice on one item is a typo, not two offers.
CREATE UNIQUE INDEX "quotation_item_qty_key"
  ON "quotation_item_qty" ("quotation_item_id", "qty") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "quotation_item_qty_item_idx" ON "quotation_item_qty" ("quotation_item_id");
--> statement-breakpoint

COMMENT ON TABLE "quotation_item_qty" IS
  'Several rows for one item are ALTERNATIVE quantities the customer picks between, not lines that add up. The printed sheet refuses to total a quotation that has any.';
--> statement-breakpoint
COMMENT ON COLUMN "quotation_item"."specifications" IS
  'Free text, typed. One block per item, because a carton and a book do not share a specification shape.';
