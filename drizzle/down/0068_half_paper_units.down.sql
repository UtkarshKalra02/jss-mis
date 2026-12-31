-- ===========================================================================
-- DOWN for 0068 — paper quantities go back to whole bundles.
--
-- DESTRUCTIVE IN A WAY THAT HIDES ITSELF. Going back to `integer` does not
-- refuse the fractions written since 0068 — Postgres ROUNDS them, so 2.5 reams
-- silently becomes 3 and 0.5 becomes 1. Find them first and decide what each
-- one should be, rather than letting the cast decide:
--
--   \copy (select id, jc_no, paper_qty, paper_bundle from job_card
--          where paper_qty is not null and mod(paper_qty, 1) <> 0)
--          to 'half_units_job_card.csv' csv header
--   \copy (select id, run_no, paper_qty, paper_bundle from press_run
--          where paper_qty is not null and mod(paper_qty, 1) <> 0)
--          to 'half_units_press_run.csv' csv header
--
-- If either file has rows in it, DO NOT run the rest of this file until
-- somebody has said what those quantities should become.
-- ===========================================================================

ALTER TABLE "job_card" DROP CONSTRAINT IF EXISTS "job_card_paper_qty_quarter";
--> statement-breakpoint

ALTER TABLE "press_run" DROP CONSTRAINT IF EXISTS "press_run_paper_qty_quarter";
--> statement-breakpoint

ALTER TABLE "job_card"
  ALTER COLUMN "paper_qty" TYPE integer USING "paper_qty"::integer;
--> statement-breakpoint

ALTER TABLE "press_run"
  ALTER COLUMN "paper_qty" TYPE integer USING "paper_qty"::integer;
--> statement-breakpoint

COMMENT ON COLUMN "job_card"."paper_qty" IS NULL;
--> statement-breakpoint

COMMENT ON COLUMN "press_run"."paper_qty" IS NULL;
