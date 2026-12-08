-- Down for 0057 — the approval history goes away.
--
-- LOSSY, AND THE LOSS IS THE POINT OF THE TABLE. Dropping this destroys every
-- send, hold, rejection and note recorded since 0057 went on. The approvals
-- survive, because design.approval_status and approved_at were written in the
-- same transaction as the Approved events and are not touched here — what is
-- lost is how long each one took and what the client objected to.
--
-- Run this to get an older build running, not to undo a decision about the
-- workflow. If any real history exists, copy the table out first:
--
--   \copy design_approval_event to 'approval-events.csv' csv header
--
-- The trigger goes with the table; forbid_mutation() is shared with
-- stage_event and audit_log and must stay.

DROP TABLE IF EXISTS "design_approval_event";
--> statement-breakpoint

-- 'On Hold' CANNOT BE TAKEN OFF THE ENUM. Postgres has no DROP VALUE, and the
-- only way to remove one is to build a replacement type, repoint every column
-- and drop the old — which would rewrite `design` for nothing.
--
-- So this leaves the value in place and instead moves any design sitting on it
-- back to Pending, which is the state the older build understands. A held
-- design reads as simply not yet approved there, which is true but less than
-- was known.
UPDATE "design" SET "approval_status" = 'Pending'
WHERE "approval_status" = 'On Hold';
