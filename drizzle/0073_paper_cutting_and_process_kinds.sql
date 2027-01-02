-- ---------------------------------------------------------------------------
-- 0073 — paper cutting, what KIND of process, and normal silver lamination
--
-- Utkarsh, 1 Jan 2027: *"I think Job Work in is a bit weird, add paper cutting
-- as well. And in the processes list what type of processes to be happening,
-- like Lamination (Matt or Gloss). Also add in silver lamination everywhere a
-- type of normal silver lamination."*
--
-- THE WEIRDNESS HAD ONE CAUSE. job_work_in_process borrowed the STAGE list,
-- which answers "where is this job on the floor" — so the picker offered
-- Design and Material Ready, neither of which anybody sends material for, and
-- it could say LAMINATION but never WHICH lamination. The vocabulary for what
-- is done to paper already exists in this system: fabrication_option, seeded
-- verbatim from the paper job card in 0019, where N. Lamination and Thermal
-- each carry Matt/Gloss. The process list simply never used it.
--
-- So a process row keeps its stage — the view aggregates through it and the
-- floor still needs a position — and GAINS the kind, pointing at that same
-- vocabulary rather than a second one invented here.
--
-- THREE LAMINATION OPTIONS MAP TO ONE LAMINATION STAGE, which the old unique
-- index made impossible: one row per (consignment, stage). A party sending
-- sheets for matt lamination AND silver lamination needs two rows on the same
-- stage. Fixed with NULLS NOT DISTINCT (Postgres 15+, verified on 18.7 before
-- writing this), which keeps BOTH properties:
--
--   (consignment, LAMINATION, null)      twice  -> still refused
--   (consignment, LAMINATION, two kinds)        -> now allowed
--
-- A plain unique index would have lost the first: NULLs do not conflict by
-- default, so "lamination, kind unstated" could have been recorded twice.
--
-- SAFE BEFORE THE DEPLOY. Every column added is nullable and every row added
-- is new vocabulary; the running code selects columns by name and never
-- SELECT *, so it cannot see any of it. The index swap is the one ordering
-- risk and it only ever widens what is allowed.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Paper cutting, as a floor stage
--
-- There was no way to record it anywhere. DIE_CUT and EMBOSS_DIE_CUT are
-- cutting SHAPES with a die — a different machine and a different operation
-- from a guillotine cutting sheets to size.
--
-- sequence 65 puts it between Material Ready and Printing, which is where it
-- sits for most work: paper arrives, is cut to press size, then printed.
-- Trimming after printing is the same machine at a different moment; Stage
-- Update offers every stage regardless of sequence (F18), so recording it
-- later is not blocked by the number.
--
-- OPTIONAL, not required, for two reasons. Some material arrives already cut,
-- and a required stage would retroactively make all 134 existing cards look
-- as though they had skipped something they never had the chance to record.
--
-- target_hours IS NULL and target_hours_verified STAYS FALSE. The seeded
-- targets elsewhere are placeholders from an example workbook and feed a risk
-- calculation (A2); inventing one for a machine nobody has timed would be a
-- guess presenting as a measurement. name_hi is blank for the same reason —
-- nobody here can vouch for the floor's own word for it.
-- ---------------------------------------------------------------------------

INSERT INTO stage (code, name, name_hi, sequence, is_optional, is_process, applies_to, colour, target_hours, target_hours_verified, is_active)
VALUES ('PAPER_CUTTING', 'Paper Cutting', NULL, 65, true, true, 'All', '#7c3aed', NULL, false, true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. Paper cutting, as something done to the paper
--
-- A PLAIN TICK, with no values. The size it is cut to is already recorded —
-- on the job card as paper_size, and on a consignment in its description. A
-- second place to write a size is a second place for it to disagree.
--
-- SEQUENCE 150, APPENDED, not 5. The first draft put it first, reasoning that
-- paper is cut before anything else happens to it. That was wrong about what
-- this list is: the vocabulary IS the job card's printed fabrication checklist,
-- and its order follows the paper card top to bottom. Inserting at the front
-- REORDERED that checklist on every production card — a printed form people
-- read in a fixed order, changed for a reason that has nothing to do with them.
-- The suite caught it: three tests assert the list verbatim, which is exactly
-- what they are for.
--
-- Appending adds a line at the bottom and moves nothing. Every production job
-- card does now print one more checklist line, which is a real consequence of
-- paper cutting existing at all; one line in this file takes it back out.
-- ---------------------------------------------------------------------------

INSERT INTO fabrication_option (code, label, value_scope, allows_free_text, sequence, is_active)
VALUES ('PAPER_CUTTING', 'Paper Cutting', 'None', false, 150, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. Normal silver lamination
--
-- Silver offered Wet and Thermal only. 0019's own comment calls those the
-- APPLICATION METHOD, so Normal belongs beside them as a third method rather
-- than as a new option.
--
-- SEQUENCE 30, APPENDED. The first draft used 5 so it would read Normal / Wet
-- / Thermal, arguing that the ordinary one should come first. Same mistake as
-- the option above, one level down: these values print on the job card, and Wet
-- and Thermal have been in that order since 0019. Putting Normal in front
-- reorders a printed list to make a point about defaults. Appended instead, so
-- nothing already on the card moves.
-- ---------------------------------------------------------------------------

INSERT INTO fabrication_option_value (option_id, value, sequence)
SELECT o.id, 'Normal', 30
  FROM fabrication_option o
 WHERE o.code = 'SILVER_LAMINATION' AND o.deleted_at IS NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. A process can now say which kind
--
-- Both columns nullable: a consignment for plain printing has a stage and no
-- kind to state, and the old rows (there are none, but the rule is the rule)
-- stay valid.
--
-- THE VALUE CARRIES A COMPOSITE FOREIGN KEY, to (id, option_id) rather than to
-- (id) alone. That is the point of 0019 having made the values a child table
-- instead of a text[]: the database itself refuses a process claiming "Gold"
-- lamination. Pointing at the id alone would have left that to the
-- application to remember.
-- ---------------------------------------------------------------------------

ALTER TABLE "job_work_in_process"
  ADD COLUMN IF NOT EXISTS "fabrication_option_id" uuid
    REFERENCES "fabrication_option"("id"),
  ADD COLUMN IF NOT EXISTS "fabrication_value_id" uuid;
--> statement-breakpoint

ALTER TABLE "job_work_in_process"
  DROP CONSTRAINT IF EXISTS "job_work_in_process_value_belongs_to_option";
--> statement-breakpoint

ALTER TABLE "job_work_in_process"
  ADD CONSTRAINT "job_work_in_process_value_belongs_to_option"
  FOREIGN KEY ("fabrication_value_id", "fabrication_option_id")
  REFERENCES "fabrication_option_value"("id", "option_id");
--> statement-breakpoint

-- A kind's value without its option is not a half-answer, it is an unreadable
-- row: nothing could say what the value is a value OF.
ALTER TABLE "job_work_in_process"
  DROP CONSTRAINT IF EXISTS "job_work_in_process_value_needs_option";
--> statement-breakpoint

ALTER TABLE "job_work_in_process"
  ADD CONSTRAINT "job_work_in_process_value_needs_option"
  CHECK ("fabrication_value_id" IS NULL OR "fabrication_option_id" IS NOT NULL);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_work_in_process_option_idx"
  ON "job_work_in_process" ("fabrication_option_id")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- The index swap. Dropped first, because the new one is a superset of what the
-- old one allowed and leaving both would refuse the very rows this migration
-- exists to permit.
DROP INDEX IF EXISTS "job_work_in_process_key";
--> statement-breakpoint

CREATE UNIQUE INDEX "job_work_in_process_key"
  ON "job_work_in_process" ("job_work_in_id", "stage_code", "fabrication_option_id")
  NULLS NOT DISTINCT
  WHERE "deleted_at" IS NULL;
