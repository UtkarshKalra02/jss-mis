-- ===========================================================================
-- 0057 — ARTWORK APPROVAL BECOMES A HISTORY, NOT A FIELD (P14)
--
-- Utkarsh, 8 Dec 2026: "for Artwork Approval it should automatically calculate
-- the time from when sent to approved, it should have option of hold, reject
-- as well."
--
-- Two things were missing and only one of them is obvious.
--
-- THE OBVIOUS ONE: nothing recorded when artwork was SENT. `design` carried
-- approved_at and approved_by, so the system knew when a decision landed and
-- had no idea what it was measured from. There was no clock to read.
--
-- THE ONE THAT DECIDES THE SHAPE: at a printer, approval is rarely one round.
-- Artwork goes out, the client wants the batch code moved, it goes out again,
-- then it is approved. A sent_at column would be overwritten on every re-send,
-- so the only turnaround anybody could ever see is the last round's — and the
-- design that took three weeks across four rounds would report two days.
--
-- Asked which he wanted, Utkarsh chose the log. So every send and every
-- decision is a row, and the turnaround is read from the rows rather than
-- stored. "How long did DSN-00042 take" and "how long does Fresh Pack usually
-- take to approve" become the same question asked twice.
--
-- APPEND-ONLY, like stage_event and audit_log (0001). An approval history that
-- can be edited is not a history. A mistake is corrected by appending the
-- correcting event, which is what the floor already does for stages.
--
-- design.approval_status STAYS, and stays the current state. It is read by the
-- grid, by the kitting check, and by the 0016-era CHECK that an approval
-- carries a name and a time. The table is the history; the column is the
-- answer to "where is it now", written in the same transaction as the event.
-- ===========================================================================

-- 'On Hold' sits between Pending and Approved in the lifecycle but AFTER
-- 'Rejected' in the enum, because enum order is physical and reordering means
-- rewriting the type. Nothing orders by this column.
ALTER TYPE "public"."approval_status" ADD VALUE IF NOT EXISTS 'On Hold';
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- design_approval_event
--
-- One row per thing that happened to the artwork.
--
-- `kind` is TEXT WITH A CHECK rather than an enum, deliberately. The four
-- values here are the vocabulary of one screen, not a domain type shared
-- across the schema, and a CHECK can be changed in one statement where an
-- enum cannot. 0022 is the cautionary tale: adding one value to tool_status
-- made every later migration that mentioned it a two-transaction problem.
-- ---------------------------------------------------------------------------
CREATE TABLE "design_approval_event" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,

  "design_id"  uuid NOT NULL REFERENCES "design"("id"),

  "kind"       text NOT NULL,

  -- When it actually happened, which is not always when it was typed — the
  -- same distinction stage_event draws, and for the same reason: artwork is
  -- emailed on Friday and recorded on Monday, and a turnaround measured from
  -- Monday is wrong by the weekend.
  "event_at"   timestamp with time zone NOT NULL,

  -- NAMED `entered_by`, not `actor_id`, because that is the column
  -- `auditedAppend()` writes and the contract every append-only table in this
  -- schema already follows (stage_event). A different name here would mean a
  -- hand-rolled insert and a hand-rolled audit_log row beside it — two copies
  -- of a path that exists once.
  "entered_by" uuid REFERENCES "app_user"("id"),

  -- Why it was held or rejected. The whole value of 'On Hold' over 'Pending'
  -- is that somebody said what it is waiting for.
  "note"       text,

  "created_at" timestamp with time zone DEFAULT now() NOT NULL,

  CONSTRAINT "design_approval_event_kind_known"
    CHECK ("kind" IN ('Sent', 'Approved', 'Rejected', 'On Hold', 'Reopened')),

  -- A hold or a rejection with no reason is the thing this table exists to
  -- stop being lost. Approve and Send need no note.
  CONSTRAINT "design_approval_event_reason_present"
    CHECK ("kind" NOT IN ('Rejected', 'On Hold')
           OR ("note" IS NOT NULL AND length(trim("note")) > 0))
);
--> statement-breakpoint

-- "The history of this design, newest first" is the only read, and it is the
-- read behind every turnaround figure.
CREATE INDEX "design_approval_event_design_at_idx"
  ON "design_approval_event" ("design_id", "event_at" DESC);
--> statement-breakpoint

CREATE TRIGGER design_approval_event_append_only_trg
  BEFORE UPDATE OR DELETE ON "design_approval_event"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Backfill: the approvals already recorded become their own history.
--
-- NOT INVENTED. Only designs that carry an approved_at get a row, and the row
-- says exactly what the column said — approved, then, by them. No 'Sent' event
-- is fabricated to pair with it, because nobody recorded one and a guessed
-- send date would produce a turnaround figure that looks measured.
--
-- The consequence is deliberate and visible on screen: designs approved before
-- today show "approved on …" and no turnaround, which is the truth.
-- ---------------------------------------------------------------------------
INSERT INTO "design_approval_event" ("design_id", "kind", "event_at", "entered_by", "note")
SELECT "id", 'Approved', "approved_at", "approved_by",
       'Backfilled from the approval recorded on the design. No send date was kept, so this round has no turnaround.'
FROM "design"
WHERE "approved_at" IS NOT NULL AND "deleted_at" IS NULL;
