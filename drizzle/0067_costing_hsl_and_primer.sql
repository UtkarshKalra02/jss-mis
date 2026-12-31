-- ---------------------------------------------------------------------------
-- 0067 — HSL coating and primer, typed by hand.
--
-- Utkarsh, 31 Dec 2026: "Add HSL Coating and Primer cost as well (optional)
-- in costing which will be added manually."
--
-- BOTH ARE AMOUNTS, NOT RATES. The rulebook carries no rate for either, so
-- there is nothing to multiply by an area or a sheet count — the person
-- costing the job types what it costs. They follow PVC, the costing sheet's
-- existing hand-typed charge: absent means there is none, and the engine does
-- not ask for them on every costing, because a coating that applies to a
-- minority of jobs would otherwise add two questions to every sheet that has
-- nothing to do with it.
--
-- WHY THE CHECK IS DROPPED AND REBUILT RATHER THAN ADDED TO
--
-- Postgres has no "add a term to an existing CHECK". costing_sheet_charges_
-- not_negative was written in 0053 and names each charge explicitly — the
-- 0045/0046 lesson, that `col >= 0` on a nullable column PASSES when the
-- value is NULL and so is not a rule at all. The two new columns have to be
-- named the same way or they are unbounded, and a separate constraint would
-- leave two places to read before anybody could say what the rule is.
--
-- Dropping and re-adding is safe here: the new constraint is strictly the old
-- one plus two terms, and the two columns it names were created NULL on every
-- existing row a statement earlier, so there is nothing that could fail
-- validation. Postgres checks the whole table when the constraint is added,
-- which is the proof rather than my say-so.
--
-- ADDITIVE. Nothing is renamed, nothing is dropped, no value is rewritten.
-- Existing costing sheets come out of this exactly as they went in, with two
-- empty columns they can ignore. Safe to run before the deploy.
-- ---------------------------------------------------------------------------

ALTER TABLE "costing_sheet" ADD COLUMN "hsl_coating" numeric(14, 2);
--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD COLUMN "primer" numeric(14, 2);
--> statement-breakpoint

ALTER TABLE "costing_sheet" DROP CONSTRAINT "costing_sheet_charges_not_negative";
--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_charges_not_negative" CHECK (
  ("costing_sheet"."die_charge" is null or "costing_sheet"."die_charge" >= 0)
  and ("costing_sheet"."foil_block_charge" is null or "costing_sheet"."foil_block_charge" >= 0)
  and ("costing_sheet"."manual_pasting_charge" is null or "costing_sheet"."manual_pasting_charge" >= 0)
  and ("costing_sheet"."labour" is null or "costing_sheet"."labour" >= 0)
  and ("costing_sheet"."freight" is null or "costing_sheet"."freight" >= 0)
  and ("costing_sheet"."pvc" is null or "costing_sheet"."pvc" >= 0)
  and ("costing_sheet"."hsl_coating" is null or "costing_sheet"."hsl_coating" >= 0)
  and ("costing_sheet"."primer" is null or "costing_sheet"."primer" >= 0)
);
--> statement-breakpoint

COMMENT ON COLUMN "costing_sheet"."hsl_coating" IS
  'HSL coating, as an amount somebody typed. No rate exists for it; NULL means the job has none.';
--> statement-breakpoint

COMMENT ON COLUMN "costing_sheet"."primer" IS
  'Primer, as an amount somebody typed. No rate exists for it; NULL means the job has none.';
