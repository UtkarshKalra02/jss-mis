-- ===========================================================================
-- DOWN 0074 — the stage mapping
--
-- Dropping this column does not lose a recorded fact: every job_work_in_process
-- row stores its own stage_code and its own option, so what was recorded stays
-- recorded. What is lost is the ability to OFFER the right kinds for a stage,
-- so the picker built on it will have nothing to narrow by.
-- ===========================================================================

DROP INDEX IF EXISTS "fabrication_option_stage_idx";
--> statement-breakpoint

ALTER TABLE "fabrication_option" DROP COLUMN IF EXISTS "stage_code";
