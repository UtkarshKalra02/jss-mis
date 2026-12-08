-- ===========================================================================
-- 0058 — JOB KITTING BECOMES A PROCUREMENT RECORD (P15)
--
-- Utkarsh, 8 Dec 2026: "in job kitting it should have when ordered, when
-- received, rest i think location and all should be removed. Reference from
-- other systems."
--
-- WHAT THIS CHANGES ABOUT THE REGISTER. Until now `tooling` answered "where is
-- the die" — I10 and I11 say so in as many words, and `location` was required
-- by a CHECK on every tool that had arrived. It now answers "did the die we
-- ordered turn up, and when". Those are different registers, and this
-- migration converts one into the other.
--
-- THIS IS A DESTRUCTIVE MIGRATION AND IT WAS CONFIRMED TWICE. I put it to
-- Utkarsh that hiding the fields produces an identical screen while keeping
-- the data, that dropping them contradicts the "nothing is deleted" rule in
-- his own brief, and that I cannot see production to say how much Punit has
-- typed into them. He chose to drop them.
--
--   8 Dec 2026, asked hide-or-drop: "Drop them for real."
--
-- The dev branch has no tooling rows, so nothing is lost here. PRODUCTION IS
-- UNKNOWN — this reaches it only on an explicit promote, and whoever runs that
-- should take a backup of the six columns first:
--
--   \copy (select id, tool_no, location, size, colour, ink, pantone_no,
--                 replaces_tool_id
--          from tooling where deleted_at is null)
--     to 'tooling-dropped-columns.csv' csv header
--
-- The down file restores the STRUCTURE and cannot restore the DATA.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- What the register is for now.
--
-- Both nullable, and for different reasons.
--
-- ordered_date is null for tooling that predates the register or that nobody
-- ordered — the old dies already in the racks were never placed as an order.
--
-- received_date is null while a tool is still on order, which is the whole
-- state this register now exists to make visible. A tool with an ordered date
-- and no received date is the overdue list.
--
-- NO CHECK TYING EITHER TO `status`. The obvious one — "received_date is not
-- null implies status is not Ordered" — is wrong the moment somebody records
-- the arrival before changing the status, which is the normal order of events
-- when both are on one form. A rule that is wrong on the floor gets worked
-- around rather than reported (I6).
-- ---------------------------------------------------------------------------
ALTER TABLE "tooling" ADD COLUMN "ordered_date" date;
--> statement-breakpoint
ALTER TABLE "tooling" ADD COLUMN "received_date" date;
--> statement-breakpoint

-- Received cannot precede ordered. This one IS safe to enforce: it is
-- arithmetic, not workflow, and no sequence of real events produces it.
ALTER TABLE "tooling" ADD CONSTRAINT "tooling_received_after_ordered"
  CHECK ("ordered_date" IS NULL OR "received_date" IS NULL
         OR "received_date" >= "ordered_date");
--> statement-breakpoint

-- "What have we ordered that has not come" — the list the dates exist for.
CREATE INDEX "tooling_awaiting_idx" ON "tooling" ("ordered_date")
  WHERE "received_date" IS NULL AND "deleted_at" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The six fields that go.
--
-- The location CHECK must be dropped BEFORE the column, and the two indexes
-- before their columns, or Postgres refuses.
-- ---------------------------------------------------------------------------
ALTER TABLE "tooling" DROP CONSTRAINT IF EXISTS "tooling_location_present_unless_ordered";
--> statement-breakpoint
ALTER TABLE "tooling" DROP CONSTRAINT IF EXISTS "tooling_not_self_replacing";
--> statement-breakpoint

DROP INDEX IF EXISTS "tooling_location_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "tooling_replaces_idx";
--> statement-breakpoint

ALTER TABLE "tooling" DROP COLUMN IF EXISTS "location";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "size";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "colour";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "ink";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "pantone_no";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "replaces_tool_id";
