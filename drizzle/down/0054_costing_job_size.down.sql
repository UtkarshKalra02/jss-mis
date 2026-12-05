-- ===========================================================================
-- DOWN 0054 — remove the job size, split the plate categories back
--
-- READ THIS BEFORE RUNNING IT. One half of this file is exact and the other
-- half is a guess, and the notice below says which rows are affected.
--
-- EXACT: dropping job_length_in and job_width_in. Any carton size typed since
-- 0054 is DESTROYED, but nothing derived from it was ever stored — every
-- coating amount is computed on read — so no total changes meaning. A costing
-- that had a size will simply stop costing its coatings and report the size as
-- missing, which is the correct state for a sheet that no longer holds one.
--
-- A GUESS: splitting colours_metallic_uv. The up folded two counts into one
-- and the split is not recoverable. This puts the WHOLE count into
-- colours_metallic and zero into colours_uv. For every row that existed when
-- 0054 ran that is exact, because both were zero. For anything typed since it
-- is wrong whenever the job had UV colours — and plate cost does not change,
-- because 0053 priced metallic and UV identically at ₹350. So the figure
-- survives the round trip even where the category does not.
--
-- The plate RATE is restored as two rows at 350 each, which is what 0053
-- seeded.
-- ===========================================================================

DO $$
DECLARE
  n_size integer;
  n_uv integer;
BEGIN
  SELECT count(*) INTO n_size FROM costing_sheet
   WHERE deleted_at is null and job_length_in is not null;
  SELECT count(*) INTO n_uv FROM costing_sheet
   WHERE deleted_at is null and colours_metallic_uv > 0;

  RAISE NOTICE 'down 0054: % live costing sheet(s) lose their job size', n_size;
  RAISE NOTICE 'down 0054: % live sheet(s) have metallic/UV colours; ALL of them will read as metallic, which is a guess', n_uv;
END $$;--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_job_size_complete";--> statement-breakpoint
ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_job_size_positive";--> statement-breakpoint
ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "job_width_in";--> statement-breakpoint
ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "job_length_in";--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_colours_not_negative";--> statement-breakpoint

ALTER TABLE "costing_sheet" RENAME COLUMN "colours_metallic_uv" TO "colours_metallic";--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD COLUMN "colours_uv" integer DEFAULT 0 NOT NULL;--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_colours_not_negative" CHECK (
  "costing_sheet"."colours_normal" is not null and "costing_sheet"."colours_normal" >= 0
  and "costing_sheet"."colours_metallic" is not null and "costing_sheet"."colours_metallic" >= 0
  and "costing_sheet"."colours_uv" is not null and "costing_sheet"."colours_uv" >= 0
  and "costing_sheet"."embossing_polymers" is not null and "costing_sheet"."embossing_polymers" >= 0
);--> statement-breakpoint

DELETE FROM app_setting WHERE key = 'costing_plating_metallic_uv';--> statement-breakpoint

INSERT INTO app_setting (key, value, description)
VALUES
  ('costing_plating_metallic', '350', 'UNVERIFIED (rulebook, 5 Dec 2026). Metallic plate, rupees per plate.'),
  ('costing_plating_uv', '350', 'UNVERIFIED. UV plate, rupees per plate.')
ON CONFLICT (key) DO NOTHING;
