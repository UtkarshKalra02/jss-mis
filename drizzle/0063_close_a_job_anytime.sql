-- ---------------------------------------------------------------------------
-- 0063 — a job can be closed by hand at any time
--
-- Utkarsh, 30 Dec 2026: "to close a job manually, you don't have to wait 30
-- days, Anushka, Pradeep and Admin can close the job manually anytime with
-- proper reasoning."
--
-- THIS REVERSES HIS OWN EARLIER INSTRUCTION, 18 Nov 2026: "only closable after
-- a month of PO Date". Recorded plainly so the next reader does not take 0048's
-- reasoning as still standing — it is not, and the fence it built is removed
-- here rather than left set to zero.
--
-- WHY REMOVED AND NOT SET TO 0. A fence of zero days is a rule that is always
-- satisfied: the setting would stay in Admin implying a waiting period that no
-- longer exists, three screens would go on computing an "earliest closable
-- date" that is always today, and the code would keep explaining a rule nobody
-- is subject to. That is the same dead machinery as a search box disabled for a
-- phase that already shipped. If a waiting period is ever wanted again, the
-- down file restores this one exactly.
--
-- WHAT 0048 WARNED ABOUT, AND WHY IT NO LONGER APPLIES.
--
-- 0048 built the fence because, quoting it: "without one, 'close' is a way to
-- make a job that is going badly stop appearing on the overdue list on the day
-- it starts going badly." That reasoning rested on v_otd as 0002 defined it.
--
-- IT IS STALE, AND I REPEATED IT TO UTKARSH BEFORE CHECKING. 0051
-- (19 Nov 2026, "fix the OTD thing too") already closed that door, and 0051's
-- own header is a correction of the identical mistake made at X7. The live
-- view, read off production on 30 Dec 2026, is:
--
--   WHERE (pending_qty <= 0 OR status = 'Closed')
--     AND (dispatched_qty > 0 OR closed_manually_at IS NOT NULL)
--   ...
--   CASE WHEN short_closed THEN false ELSE settled_on <= committed_date END
--
-- So a job closed carrying a shortfall IS admitted to OTD, whether or not
-- anything was dispatched, and is NEVER scored on time. Its fulfilment date is
-- the day it was closed. Closing a late job does not improve the on-time
-- figure; it books a late delivery.
--
-- THEREFORE REMOVING THE FENCE IS SAFER THAN IT LOOKS. The thing the waiting
-- period was protecting has been protected by the view itself for six weeks.
-- v_otd is deliberately NOT touched here, and needs no change.
--
-- Utkarsh was asked on 30 Dec whether a short-closed job should count as late,
-- on the strength of the stale 0048 comment, and said to leave OTD alone. That
-- is the right outcome for the wrong reason, and the reason is corrected here
-- so the next reader does not inherit it a third time. See DECISIONS X.
--
-- WHAT IS KEPT. po_item_manual_close_insert_guard_trg stays: a job still
-- cannot be BORN closed. That is a different rule from the waiting period —
-- it exists so a close always leaves an audit trail of the act — and it
-- survives the fence it was written alongside. Only its message changes,
-- because it currently quotes a number of days that no longer means anything.
--
-- REVERSIBLE: drizzle/down/0063_close_a_job_anytime.down.sql restores the
-- function, the trigger and the setting row.
-- ---------------------------------------------------------------------------

-- The fence itself. The trigger goes before the function it calls.
DROP TRIGGER IF EXISTS po_item_manual_close_guard_trg ON po_item;
--> statement-breakpoint

DROP FUNCTION IF EXISTS po_item_manual_close_guard();
--> statement-breakpoint

-- The "cannot be born closed" guard stays; only its sentence changes, since it
-- no longer has a waiting period to point at.
CREATE OR REPLACE FUNCTION po_item_manual_close_insert_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'A job cannot be created already closed. Create it, then close it, so the close is recorded as something somebody did.';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- The setting, so Admin stops offering a waiting period that is not enforced.
DELETE FROM app_setting WHERE key = 'manual_close_min_days_after_po';
--> statement-breakpoint
