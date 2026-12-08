-- Down for 0058 — the register's columns come back empty.
--
-- STRUCTURE ONLY. This restores six columns, two indexes and two constraints.
-- It CANNOT restore a single value: 0058 dropped the data and Postgres kept no
-- copy. Every location, size, colour, ink, Pantone and replacement link is
-- gone unless somebody took the CSV the up file asks for.
--
-- That matters for one of the two constraints. `tooling_location_present_
-- unless_ordered` required a location on every tool not on order, and after
-- this file every location is NULL — so re-adding it as a live constraint
-- would fail on the first row, and re-adding it NOT VALID would leave a
-- constraint that lies about the rows underneath it.
--
-- It is therefore re-added NOT VALID and left that way, with this note as the
-- record of why. Restoring the data is a separate job: load the CSV, then
--
--   ALTER TABLE tooling VALIDATE CONSTRAINT tooling_location_present_unless_ordered;
--
-- which is the point at which the constraint starts meaning something again.

ALTER TABLE "tooling" ADD COLUMN "location" text;
--> statement-breakpoint
ALTER TABLE "tooling" ADD COLUMN "size" text;
--> statement-breakpoint
ALTER TABLE "tooling" ADD COLUMN "colour" text;
--> statement-breakpoint
ALTER TABLE "tooling" ADD COLUMN "ink" text;
--> statement-breakpoint
ALTER TABLE "tooling" ADD COLUMN "pantone_no" text;
--> statement-breakpoint
ALTER TABLE "tooling" ADD COLUMN "replaces_tool_id" uuid REFERENCES "tooling"("id");
--> statement-breakpoint

CREATE INDEX "tooling_location_idx" ON "tooling" ("location");
--> statement-breakpoint
CREATE INDEX "tooling_replaces_idx" ON "tooling" ("replaces_tool_id");
--> statement-breakpoint

ALTER TABLE "tooling" ADD CONSTRAINT "tooling_not_self_replacing"
  CHECK ("replaces_tool_id" IS NULL OR "replaces_tool_id" <> "id");
--> statement-breakpoint

ALTER TABLE "tooling" ADD CONSTRAINT "tooling_location_present_unless_ordered"
  CHECK (("status"::text = 'Ordered' AND ("location" IS NULL OR length(trim("location")) > 0))
         OR ("location" IS NOT NULL AND length(trim("location")) > 0))
  NOT VALID;
--> statement-breakpoint

DROP INDEX IF EXISTS "tooling_awaiting_idx";
--> statement-breakpoint
ALTER TABLE "tooling" DROP CONSTRAINT IF EXISTS "tooling_received_after_ordered";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "ordered_date";
--> statement-breakpoint
ALTER TABLE "tooling" DROP COLUMN IF EXISTS "received_date";
