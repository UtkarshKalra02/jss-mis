-- ===========================================================================
-- DOWN — 0064 job card status follows the floor
--
-- Removes the three triggers and the three functions, so card status goes back
-- to being set only by hand through J12's control.
--
-- WHAT IS NOT RESTORED: the statuses themselves. The backfill moved cards off
-- 'Planned' and every stage event since has moved more. Putting them all back
-- to 'Planned' would be a second, equally sweeping data change made on the way
-- out, and it would throw away true information — a card that says
-- 'In Process' says so because a printing event exists. They are left as they
-- stand, and a person can move any of them with the existing control.
-- ===========================================================================

DROP TRIGGER IF EXISTS stage_event_job_card_status_trg ON stage_event;
--> statement-breakpoint

DROP TRIGGER IF EXISTS po_item_job_card_status_trg ON po_item;
--> statement-breakpoint

DROP TRIGGER IF EXISTS job_card_item_status_trg ON job_card_item;
--> statement-breakpoint

DROP FUNCTION IF EXISTS job_card_status_on_stage_event();
--> statement-breakpoint

DROP FUNCTION IF EXISTS job_card_status_on_po_item();
--> statement-breakpoint

DROP FUNCTION IF EXISTS job_card_status_on_line();
--> statement-breakpoint

DROP FUNCTION IF EXISTS recompute_job_cards_for_po_item(uuid);
--> statement-breakpoint

DROP FUNCTION IF EXISTS recompute_job_card_status(uuid);
