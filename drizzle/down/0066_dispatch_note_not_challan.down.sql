-- ===========================================================================
-- DOWN for 0066 — the dispatch note goes back to being a challan.
--
-- Restores the column name, the index name, the CH- prefix on this system's
-- own numbers, and the CH series. Drops busy_challan_no.
--
-- BEFORE RUNNING, if anything has been typed into busy_challan_no since 0066,
-- it is about to be destroyed. Keep it:
--   \copy (select id, dispatch_no, busy_challan_no from dispatch
--          where busy_challan_no is not null)
--          to 'busy_challan_before_down_0066.csv' csv header
--
-- ONE THING THIS DOWN DOES THAT IS WORTH KNOWING: it rewrites DN- back to
-- CH- on every row, including dispatch notes allocated AFTER 0066 that never
-- had a CH number of their own. That is deliberate — the point of the down is
-- that the database reads exactly as it did before — and it cannot collide,
-- because the series is one continuous sequence either way.
-- ===========================================================================

ALTER TABLE "dispatch" DROP COLUMN IF EXISTS "busy_challan_no";
--> statement-breakpoint

UPDATE "number_series" SET "prefix" = 'CH' WHERE "prefix" = 'DN';
--> statement-breakpoint

UPDATE "dispatch"
   SET "dispatch_no" = 'CH-' || substring("dispatch_no" from 4)
 WHERE "dispatch_no" ~ '^DN-[0-9]{4}-[0-9]+$';
--> statement-breakpoint

ALTER INDEX "dispatch_dispatch_no_key" RENAME TO "dispatch_challan_no_key";
--> statement-breakpoint

ALTER TABLE "dispatch" RENAME COLUMN "dispatch_no" TO "challan_no";
--> statement-breakpoint

COMMENT ON COLUMN "dispatch"."challan_no" IS NULL;
