-- ===========================================================================
-- 0054 — COSTING: THE JOB'S SIZE, AND ONE KIND OF SPECIAL PLATE (DD12)
--
-- Utkarsh, 5 Dec 2026, hours after 0053 went live: "Metallic/UV/LED is the
-- same thing. And add an option for job size as well. (Lamination, Hybrid UV,
-- Spot UV will take that size only)."
--
-- WHY THIS IS CHEAP TO DO NOW AND WOULD NOT HAVE BEEN NEXT WEEK. There is one
-- costing sheet in existence, a Draft, with zero in both colour columns, and
-- nothing has ever been Approved — so no quotation number has been issued and
-- no figure a customer has seen depends on either change. Checked before
-- writing this file, on both branches, rather than assumed.
--
-- -------------------------------------------------------------------------
-- 1. TWO SIZES WHERE THERE WAS ONE
--
-- 0053 stored only the PAPER SHEET, and the form said so in as many words:
-- "Sheet size is the PAPER sheet, not the carton." There was no carton size to
-- offer. Now there is, and the two are different facts: paper is bought and
-- printed by the sheet, while a coating is charged on the piece.
--
-- WHICH HEAD USES WHICH, settled by asking rather than by inference:
--
--   paper                            the SHEET   (× gsm ÷ 3100, unchanged)
--   lamination, varnish,
--     hybrid UV, full UV             the JOB     (÷ divisor, × costing sheets)
--   spot UV                          NEITHER     (flat ₹1.25 a sheet)
--   foiling                          its own foiled area, as before
--
-- Utkarsh named lamination, hybrid UV and spot UV. Asked about the two he had
-- not named — varnish and full UV, which are the same kind of coating — he
-- moved them to the job size too. Asked whether spot UV should become an area
-- formula, he kept it flat. Asked whether a coating should multiply by pieces
-- rather than sheets, he said sheets. So a coating line now reads "job 10" ×
-- 8" ÷ 300 = ₹0.27 a sheet × 5,000", which looks dimensionally odd written out
-- and is what the factory charges.
--
-- NULLABLE, and not required by any constraint. A job with no coating never
-- needs a carton size, and a draft saved half-filled must still save. The
-- requirement bites in the engine, which refuses to cost a coating while the
-- size is absent — the same mechanism that refuses to cost paper with no paper
-- rate. What IS constrained: each dimension is positive, and both are given or
-- neither is, because one dimension alone is not a size and would be read as
-- no size at all while the filled-in box made the screen look answered.
--
-- -------------------------------------------------------------------------
-- 2. METALLIC AND UV WERE ALREADY THE SAME RATE
--
-- 0053 carried three plate categories and three rates, and gave metallic and
-- UV ₹350 each. The rulebook had been saying they were one thing without
-- noticing. So colours_metallic and colours_uv become one column, and the two
-- settings become one.
--
-- RENAME then FOLD then DROP, rather than add-copy-drop: the rename carries
-- the data with it and there is no window where two columns disagree.
--
-- WHAT THE DOWN FILE CANNOT DO, said plainly. Splitting a merged count back
-- into metallic and UV is not possible — the information is gone the moment
-- they are added. The down below restores the columns and puts the whole count
-- in metallic, which is exact for every row that exists today (both are zero)
-- and is a GUESS for any row created after this migration. That is the honest
-- limit of reversing a merge, and it is why this is being done while the table
-- holds one draft.
--
-- PRINTING TYPE IS UNTOUCHED. 'Normal' and 'LED/UV' stay two values and the
-- form keeps asking: a job can be LED/UV printed whatever its plates are, and
-- ₹1,000 against ₹3,000 per 1,000 sheets is far too large a gap to infer from
-- a colour count.
-- ===========================================================================

ALTER TABLE "costing_sheet" ADD COLUMN "job_length_in" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "costing_sheet" ADD COLUMN "job_width_in" numeric(8, 2);--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_size_positive" CHECK (
  ("costing_sheet"."job_length_in" is null or "costing_sheet"."job_length_in" > 0)
  and ("costing_sheet"."job_width_in" is null or "costing_sheet"."job_width_in" > 0)
);--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_size_complete" CHECK (
  ("costing_sheet"."job_length_in" is null) = ("costing_sheet"."job_width_in" is null)
);--> statement-breakpoint

-- The merge. The old constraint names both dropped columns, so it goes first.
ALTER TABLE "costing_sheet" DROP CONSTRAINT "costing_sheet_colours_not_negative";--> statement-breakpoint

ALTER TABLE "costing_sheet" RENAME COLUMN "colours_metallic" TO "colours_metallic_uv";--> statement-breakpoint

UPDATE "costing_sheet"
   SET "colours_metallic_uv" = "colours_metallic_uv" + "colours_uv"
 WHERE "colours_uv" > 0;--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP COLUMN "colours_uv";--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_colours_not_negative" CHECK (
  "costing_sheet"."colours_normal" is not null and "costing_sheet"."colours_normal" >= 0
  and "costing_sheet"."colours_metallic_uv" is not null and "costing_sheet"."colours_metallic_uv" >= 0
  and "costing_sheet"."embossing_polymers" is not null and "costing_sheet"."embossing_polymers" >= 0
);--> statement-breakpoint

-- The two ₹350 rows become one. Written as delete-then-insert rather than a
-- rename so the description is rewritten too, and still UNVERIFIED: ₹350 is
-- what the rulebook said on 5 Dec 2026 and has not been checked against a bill.
DELETE FROM app_setting WHERE key IN ('costing_plating_metallic', 'costing_plating_uv');--> statement-breakpoint

INSERT INTO app_setting (key, value, description)
VALUES (
  'costing_plating_metallic_uv',
  '350',
  'UNVERIFIED (rulebook, 5 Dec 2026). One plate rate for metallic, UV and LED — the rulebook listed metallic and UV apart and gave both 350. Rupees per plate.'
)
ON CONFLICT (key) DO NOTHING;
