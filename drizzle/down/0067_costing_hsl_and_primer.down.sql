-- ===========================================================================
-- DOWN for 0067 — HSL coating and primer go away.
--
-- DESTRUCTIVE: any amount typed into either column since 0067 is destroyed.
-- Keep it first:
--   \copy (select id, costing_no, hsl_coating, primer from costing_sheet
--          where hsl_coating is not null or primer is not null)
--          to 'hsl_primer_before_down_0067.csv' csv header
--
-- The CHECK is restored to exactly 0053's six terms, so a database that has
-- been down-migrated reads as though 0067 never ran.
-- ===========================================================================

ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_charges_not_negative";
--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "hsl_coating";
--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "primer";
--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_charges_not_negative" CHECK (
  ("costing_sheet"."die_charge" is null or "costing_sheet"."die_charge" >= 0)
  and ("costing_sheet"."foil_block_charge" is null or "costing_sheet"."foil_block_charge" >= 0)
  and ("costing_sheet"."manual_pasting_charge" is null or "costing_sheet"."manual_pasting_charge" >= 0)
  and ("costing_sheet"."labour" is null or "costing_sheet"."labour" >= 0)
  and ("costing_sheet"."freight" is null or "costing_sheet"."freight" >= 0)
  and ("costing_sheet"."pvc" is null or "costing_sheet"."pvc" >= 0)
);
