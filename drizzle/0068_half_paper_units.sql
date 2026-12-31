-- ---------------------------------------------------------------------------
-- 0068 — half a ream is a real quantity.
--
-- Utkarsh, 31 Dec 2026: "Add something like we can use .5 paper units as well
-- in the job card."
--
-- WHY THE COLUMN TYPE, AND NOT JUST THE VALIDATOR
--
-- The zod schema refuses a fraction today with a clear sentence ("Quantity
-- must be a whole number of bundles"), so nothing is broken right now. But the
-- column underneath is `integer`, and POSTGRES ROUNDS ON ASSIGNMENT rather
-- than refusing: measured on the dev branch,
--
--     2.5::integer = 3      1.5::integer = 2      0.5::integer = 1
--
-- so half a ream entered by any path that does not go through zod — a seed
-- script, an import, a psql session, a future action somebody writes — becomes
-- a WHOLE ream. That is 500 sheets appearing out of nothing, in the figure the
-- godown issues against and the press plans from, with nothing anywhere saying
-- it happened. Relaxing the validator alone would have created exactly that.
--
-- WHY press_run TOO, WHEN THE REQUEST SAID "JOB CARD"
--
-- A press run's paper quantity falls back to its card's (press-runs/sheet.ts).
-- Leaving press_run.paper_qty an integer would mean a card reading 2.5 reams
-- and the run sheet printed off it reading 3 — the two figures disagreeing on
-- the same paper, on two sheets of paper in the same hand.
--
-- QUARTERS, NOT ARBITRARY DECIMALS
--
-- numeric(12,2) alone would admit 2.37 reams, which is not a thing a godown
-- hands over and which would print 1,185 sheets off a typo. The CHECK admits
-- multiples of a quarter: halves (what was asked for) and quarters (which the
-- trade also deals in), nothing else. IT IS ONE LINE TO LOOSEN if eighths or
-- thirds turn out to be real.
--
-- parts and sheets_per_bundle STAY INTEGER on purpose. A sheet is not cut into
-- two and a half pieces, and a bundle does not hold 500.5 sheets.
--
-- WIDENING ONLY. Every existing integer becomes the same number with .00 after
-- it; nothing is rewritten, nothing is dropped, no value changes. Safe to run
-- before the deploy.
-- ---------------------------------------------------------------------------

ALTER TABLE "job_card"
  ALTER COLUMN "paper_qty" TYPE numeric(12, 2) USING "paper_qty"::numeric(12, 2);
--> statement-breakpoint

ALTER TABLE "press_run"
  ALTER COLUMN "paper_qty" TYPE numeric(12, 2) USING "paper_qty"::numeric(12, 2);
--> statement-breakpoint

-- mod() on numeric is exact — no float rounding to work around.
ALTER TABLE "job_card" ADD CONSTRAINT "job_card_paper_qty_quarter" CHECK (
  "job_card"."paper_qty" is null or mod("job_card"."paper_qty", 0.25) = 0
);
--> statement-breakpoint

ALTER TABLE "press_run" ADD CONSTRAINT "press_run_paper_qty_quarter" CHECK (
  "press_run"."paper_qty" is null or mod("press_run"."paper_qty", 0.25) = 0
);
--> statement-breakpoint

COMMENT ON COLUMN "job_card"."paper_qty" IS
  'How many BUNDLES, of the kind paper_bundle names. Quarters allowed: half a ream is a real quantity (31 Dec 2026). Sheets are derived by paperCount(), never stored.';
--> statement-breakpoint

COMMENT ON COLUMN "press_run"."paper_qty" IS
  'How many BUNDLES. Quarters allowed, matching job_card — a run sheet and its card must not disagree about the same paper.';
