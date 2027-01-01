-- ===========================================================================
-- DOWN for 0069 — the quotation document
--
-- DESTRUCTIVE. It drops two tables. Any quotation line and any quoted quantity
-- is GONE, and there is nowhere else in the system that holds them: a printed
-- sheet in somebody's file is the only other copy.
--
-- BACK THEM UP FIRST, and check they are empty before you believe the backup:
--   \copy (select * from quotation_item) to 'quotation-item.csv' csv header
--   \copy (select * from quotation_item_qty) to 'quotation-item-qty.csv' csv header
--   \copy (select * from quotation) to 'quotation.csv' csv header
--
-- WHAT THIS CANNOT PUT BACK
--
--   1. 'Draft' STAYS IN THE ENUM. Postgres cannot remove a value from an enum
--      type; the only way is to rebuild the type and rewrite every column that
--      uses it. Leaving the label is harmless — nothing refuses an enum value
--      it never sees — and far safer than a type swap under live data. The
--      DEFAULT goes back to 'Sent' below, so new rows behave as they did.
--
--   2. ANY QUOTATION STILL SET TO 'Draft' would violate nothing, but it would
--      sit in a status the old code does not expect. The statement below moves
--      them to 'Sent' first, which is what the old schema would have made them.
--
--   3. enquiry_id GOES BACK TO NOT NULL. A quotation written without an
--      enquiry — which is the whole point of 0069 — has nothing to put there.
--      The guard below REFUSES to re-apply the constraint while any such row
--      exists, rather than inventing an enquiry or deleting the quotation.
--      Somebody has to decide what those documents are.
--
--   4. rate_per_unit and total_value come back EMPTY. They were dropped with
--      zero rows in both databases, so there is nothing to restore into them;
--      if this runs after quotations exist, their money lives in the line items
--      that the first statement destroys. Take the backups.
-- ===========================================================================

DROP TABLE IF EXISTS "quotation_item_qty";
--> statement-breakpoint
DROP TABLE IF EXISTS "quotation_item";
--> statement-breakpoint

ALTER TABLE "quotation" DROP CONSTRAINT IF EXISTS "quotation_issued_has_number";
--> statement-breakpoint
ALTER TABLE "quotation" DROP CONSTRAINT IF EXISTS "quotation_validity_days_positive";
--> statement-breakpoint
ALTER TABLE "quotation" DROP CONSTRAINT IF EXISTS "quotation_issued_needs_client";
--> statement-breakpoint

ALTER TABLE "quotation" DROP COLUMN IF EXISTS "extra_terms";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "freight_terms";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "delivery_terms";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "payment_terms";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "validity_days";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "issued_at";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "subject";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "client_ref";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "client_name";
--> statement-breakpoint
ALTER TABLE "quotation" DROP COLUMN IF EXISTS "client_id";
--> statement-breakpoint

ALTER TABLE "quotation" ADD COLUMN "rate_per_unit" numeric(14, 2);
--> statement-breakpoint
ALTER TABLE "quotation" ADD COLUMN "total_value" numeric(14, 2);
--> statement-breakpoint

-- Nothing in the old code understands 'Draft'.
UPDATE "quotation" SET "status" = 'Sent' WHERE "status" = 'Draft';
--> statement-breakpoint

ALTER TABLE "quotation" ALTER COLUMN "status" SET DEFAULT 'Sent';
--> statement-breakpoint

-- REFUSE rather than guess. A quotation with no enquiry cannot be given one.
DO $$
DECLARE orphans integer;
BEGIN
  SELECT count(*) INTO orphans FROM "quotation" WHERE "enquiry_id" IS NULL;
  IF orphans > 0 THEN
    RAISE EXCEPTION
      'Refusing to restore NOT NULL on quotation.enquiry_id: % quotation(s) have no enquiry. Decide what those documents are first — this file will not invent an enquiry or delete them.', orphans;
  END IF;
END $$;
--> statement-breakpoint

-- REFUSE rather than invent a number. An unissued draft has none by design.
DO $$
DECLARE unnumbered integer;
BEGIN
  SELECT count(*) INTO unnumbered FROM "quotation" WHERE "quote_no" IS NULL;
  IF unnumbered > 0 THEN
    RAISE EXCEPTION
      'Refusing to restore NOT NULL on quotation.quote_no: % draft quotation(s) have no number. Issue them or delete them first — this file will not invent a number from the QT series.', unnumbered;
  END IF;
END $$;
--> statement-breakpoint

ALTER TABLE "quotation" ALTER COLUMN "quote_no" SET NOT NULL;
--> statement-breakpoint

ALTER TABLE "quotation" ALTER COLUMN "enquiry_id" SET NOT NULL;
