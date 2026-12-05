-- ===========================================================================
-- 0055 — COSTING: THE SHEET IS CUT INTO PARTS (DD14)
--
-- Utkarsh, 5 Dec 2026, after 0054 was already live: "Whatever it is so, just
-- saying, that the paper size comes big suppose 25x36, it gets divided into
-- parts according to job size. And that part has number of Ups per piece."
--
-- THIS CORRECTS 0054, WHICH WAS WRONG. 0054 added a job size and moved the
-- four coatings onto it, on the understanding that there were two sizes: the
-- paper sheet and the finished carton. There are three, and the middle one is
-- the one that matters to every rate in the module.
--
--   the SHEET    25" x 36", as bought.         Paper, and nothing else.
--   the PART     cut from the sheet for this    Printing, all four coatings,
--                job, say 12.5" x 18". Runs     spot UV, die cutting,
--                on the press.                  embossing, side pasting.
--   the CARTON   10" x 8", what was ordered.    The quotation's specification.
--                                               Costed on by nothing.
--
-- AND THE QUANTITIES CHAIN FROM IT:
--
--   sheets  what paper is bought by, and where the 3,300 rounding slab applies
--   parts   sheets x parts_per_sheet — what the press actually runs
--   pieces  parts x ups — what is delivered
--
-- UPS IS PER PART, which is the half of his sentence that costs money. The old
-- code read ups as pieces per SHEET, so a 25 x 36 cut four ways with 2 ups to
-- a part came out at two cartons a sheet instead of eight.
--
-- WHAT WAS WRONG IN PRODUCTION BETWEEN 0054 AND THIS. Printing, die cutting,
-- embossing and side pasting all multiplied full sheets, so on a job whose
-- sheet is cut four ways they were a QUARTER of the true figure. The coatings
-- divided the carton's area rather than the part's. Nothing had been approved
-- and no quotation number had been issued, so no customer saw any of it —
-- checked, not assumed.
--
-- PARTS_PER_SHEET DEFAULTS TO 1, AND THAT IS WHY THIS MIGRATION IS SAFE. One
-- part to a sheet is the identity: parts = sheets, and every figure in the
-- engine is what it was. So the one draft row that predates this keeps costing
-- exactly as it did, and the rulebook's own worked examples — which assume the
-- job runs on the whole sheet — are still the tests of the arithmetic.
--
-- WHY IT IS TYPED RATHER THAN CALCULATED. floor(25 / 12.5) x floor(36 / 18) is
-- 4 and would be right surprisingly often. It ignores grain direction and
-- gripper margin, so it is confidently wrong on exactly the jobs where the
-- answer is not obvious — and a confidently wrong number is the only kind of
-- costing error that reaches a customer. Utkarsh chose a typed box.
--
-- THE JOB SIZE COLUMNS FROM 0054 ARE KEPT, NOT DROPPED. They now hold what
-- they say — the finished carton — and the quotation prints it as the
-- specification. What changed is that nothing is costed on them.
-- ===========================================================================

ALTER TABLE "costing_sheet" ADD COLUMN "part_length_in" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "costing_sheet" ADD COLUMN "part_width_in" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "costing_sheet" ADD COLUMN "parts_per_sheet" integer DEFAULT 1 NOT NULL;--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_parts_per_sheet_positive" CHECK (
  "costing_sheet"."parts_per_sheet" is not null and "costing_sheet"."parts_per_sheet" >= 1
);--> statement-breakpoint

-- Both constraints are replaced rather than added to: each now covers the part
-- as well as the carton, and a CHECK cannot be extended in place.
ALTER TABLE "costing_sheet" DROP CONSTRAINT "costing_sheet_job_size_positive";--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_size_positive" CHECK (
  ("costing_sheet"."job_length_in" is null or "costing_sheet"."job_length_in" > 0)
  and ("costing_sheet"."job_width_in" is null or "costing_sheet"."job_width_in" > 0)
  and ("costing_sheet"."part_length_in" is null or "costing_sheet"."part_length_in" > 0)
  and ("costing_sheet"."part_width_in" is null or "costing_sheet"."part_width_in" > 0)
);--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT "costing_sheet_job_size_complete";--> statement-breakpoint

-- Both or neither, for each pair independently. The 0045 lesson stands: a
-- CHECK passes when its expression is NULL, so each term is written out.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_size_complete" CHECK (
  ("costing_sheet"."job_length_in" is null) = ("costing_sheet"."job_width_in" is null)
  and ("costing_sheet"."part_length_in" is null) = ("costing_sheet"."part_width_in" is null)
);
