-- ===========================================================================
-- DOWN 0073 — paper cutting, process kinds, normal silver lamination
--
-- DUMP THE PROCESS ROWS FIRST if any exist. Dropping the two columns throws
-- away which lamination a party asked for, and nothing else records it:
--
--   select p.id, p.job_work_in_id, p.stage_code, o.label, v.value
--     from job_work_in_process p
--     left join fabrication_option o on o.id = p.fabrication_option_id
--     left join fabrication_option_value v on v.id = p.fabrication_value_id
--    where p.deleted_at is null and p.fabrication_option_id is not null;
--
-- THE INDEX GOES BACK FIRST AND CAN FAIL, on purpose. If two rows share a
-- consignment and a stage with different kinds — exactly what 0073 was written
-- to allow — the old one-per-stage index cannot be rebuilt, and the failure is
-- the honest answer: somebody must decide which of those processes to keep.
-- Silently dropping one would lose a service a party is being charged for.
--
-- The seeded vocabulary is deleted only where nothing points at it. Paper
-- Cutting is left in place if any process, selection or stage event references
-- it, because removing it would break those rows rather than undo this.
-- ===========================================================================

-- ORDER MATTERS, AND THE FIRST DRAFT HAD IT WRONG.
--
-- It dropped the two columns first and then ran the DELETEs below, whose
-- NOT EXISTS guards read those very columns — so the rollback failed halfway,
-- leaving the columns gone and the seeded rows behind. A down migration that
-- half-applies is worse than one that refuses, because the next attempt starts
-- from a state neither file describes. Found by actually running it, 2 Jan 2027.
--
-- So: the guarded DELETEs run FIRST, while the columns they read still exist;
-- then the constraints and columns go; then the index swaps back last, because
-- that is the one step that can fail by design (see below) and everything else
-- should already be undone when it does.

-- ---------------------------------------------------------------------------
-- 1. The seeded rows, each guarded by whether anything uses it
--
-- A guard that finds a user leaves the row alone rather than cascading. Somebody
-- recorded that process against a real consignment; taking the vocabulary out
-- from under it would leave a row describing work with no name.
-- ---------------------------------------------------------------------------

DELETE FROM fabrication_option_value v
 USING fabrication_option o
 WHERE v.option_id = o.id
   AND o.code = 'SILVER_LAMINATION'
   AND v.value = 'Normal'
   AND NOT EXISTS (
     SELECT 1 FROM job_work_in_process p WHERE p.fabrication_value_id = v.id
   );
--> statement-breakpoint

DELETE FROM fabrication_option o
 WHERE o.code = 'PAPER_CUTTING'
   AND NOT EXISTS (
     SELECT 1 FROM job_work_in_process p WHERE p.fabrication_option_id = o.id
   );
--> statement-breakpoint

DELETE FROM stage s
 WHERE s.code = 'PAPER_CUTTING'
   AND NOT EXISTS (SELECT 1 FROM stage_event e WHERE e.stage_code = s.code)
   AND NOT EXISTS (SELECT 1 FROM job_work_in_process p WHERE p.stage_code = s.code);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. The constraints and the columns
-- ---------------------------------------------------------------------------

ALTER TABLE "job_work_in_process"
  DROP CONSTRAINT IF EXISTS "job_work_in_process_value_needs_option",
  DROP CONSTRAINT IF EXISTS "job_work_in_process_value_belongs_to_option";
--> statement-breakpoint

DROP INDEX IF EXISTS "job_work_in_process_option_idx";
--> statement-breakpoint

ALTER TABLE "job_work_in_process"
  DROP COLUMN IF EXISTS "fabrication_value_id",
  DROP COLUMN IF EXISTS "fabrication_option_id";
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. The old unique index, last
--
-- THIS STEP CAN FAIL BY DESIGN. The old key is (consignment, stage), one row per
-- stage, so a consignment recorded since 0073 with BOTH matt and gloss
-- lamination has two rows at one stage and this index cannot be built over them.
-- That is the rollback telling the truth: those consignments cannot be expressed
-- in the old shape. Decide what happens to them before forcing it.
-- ---------------------------------------------------------------------------

DROP INDEX IF EXISTS "job_work_in_process_key";
--> statement-breakpoint

CREATE UNIQUE INDEX "job_work_in_process_key"
  ON "job_work_in_process" ("job_work_in_id", "stage_code")
  WHERE "deleted_at" IS NULL;
