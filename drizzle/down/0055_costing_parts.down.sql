-- ===========================================================================
-- DOWN 0055 — forget that a sheet is cut into parts
--
-- WHAT IS LOST: every part size and every parts-per-sheet figure. Nothing
-- derived from them was stored — the engine computes every amount on read — so
-- no total changes meaning. What happens instead is that the code reverts to
-- costing the four coatings on the CARTON and every per-1,000 rate on full
-- sheets, which is 0054's arithmetic, and which is wrong for any job whose
-- sheet is cut up.
--
-- So this down file restores a schema, not a correct costing. It exists because
-- a migration without one cannot be rehearsed, and the rehearsal is what
-- qualifies the up half. Running it on real data should be a deliberate choice
-- to go back to a known-wrong model, not a routine rollback.
--
-- The 0054 constraints are put back exactly as 0054 wrote them.
-- ===========================================================================

DO $$
DECLARE
  n_part integer;
  n_cut integer;
BEGIN
  SELECT count(*) INTO n_part FROM costing_sheet
   WHERE deleted_at is null and part_length_in is not null;
  SELECT count(*) INTO n_cut FROM costing_sheet
   WHERE deleted_at is null and parts_per_sheet > 1;

  RAISE NOTICE 'down 0055: % live costing sheet(s) lose their part size', n_part;
  RAISE NOTICE 'down 0055: % live sheet(s) are cut into more than one part; after this they cost as though the job ran on the whole sheet, which understates printing and die cutting', n_cut;
END $$;--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_job_size_complete";--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_size_complete" CHECK (
  ("costing_sheet"."job_length_in" is null) = ("costing_sheet"."job_width_in" is null)
);--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_job_size_positive";--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_size_positive" CHECK (
  ("costing_sheet"."job_length_in" is null or "costing_sheet"."job_length_in" > 0)
  and ("costing_sheet"."job_width_in" is null or "costing_sheet"."job_width_in" > 0)
);--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT IF EXISTS "costing_sheet_parts_per_sheet_positive";--> statement-breakpoint
ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "parts_per_sheet";--> statement-breakpoint
ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "part_width_in";--> statement-breakpoint
ALTER TABLE "costing_sheet" DROP COLUMN IF EXISTS "part_length_in";
