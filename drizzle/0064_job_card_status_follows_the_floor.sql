-- ---------------------------------------------------------------------------
-- 0064 — a job card's status follows the floor
--
-- Utkarsh, 31 Dec 2026, on the QR landing page: the scanned page should show
-- the card itself, and "recording a stage advances the card".
--
-- WHY THIS IS NEEDED AT ALL. Read off production on 31 Dec: all 115 live job
-- cards say 'Planned'. Every one. The column has been able to hold five values
-- since the schema was written; J12 built a control that sets them by hand, and
-- nobody has ever used it. So a card being printed on a press and a card raised
-- an hour ago are indistinguishable, and the scanned page would have printed the
-- word "Planned" over a job the operator can see running.
--
-- DERIVED, NOT SET. po_item.status has been derived since 0006 —
-- recompute_po_item_status() plus AFTER triggers, so it cannot drift whichever
-- path writes. Card status follows the same shape rather than being poked from
-- the stage-update action: there are four ways work reaches a card (a stage
-- event, a dispatch, a manual close, a line attached or detached) and an
-- application-side nudge would have to be remembered at all four.
--
-- WHAT "IN PROCESS" MEANS, AND THE TRAP IN IT. The obvious rule — "any stage
-- event" — is wrong, and badly so. ENQUIRY, COSTING, PO_RECEIVED, APPROVED,
-- READY and DISPATCHED all carry is_process = false; PO_RECEIVED is written
-- automatically at order entry, 436 of them against 396 items. Counting any
-- event would have moved every card in the factory to 'In Process' the moment
-- this ran, which is a confident lie rather than a missing feature. The
-- eleven real shop-floor stages carry is_process = true, so that column is the
-- test — a flag the system already maintains, not a code list typed in here.
-- (0062's header records what a hand-typed status list cost last time.)
--
-- THE TWO HUMAN STATES ARE NEVER DERIVED OVER. 'On Hold' and 'Cancelled' are
-- decisions somebody took and recorded a reason for; nothing here moves a card
-- out of either. Among the other three the derivation is free in both
-- directions, so a reopened job pulls its card back out of 'Completed' rather
-- than leaving it claiming work that has resumed is finished.
--
-- A CARD WITH NO ORDER LINE IS LEFT ALONE. A job-work card (0062) covers a
-- party's own material and has no po_item behind it. "Every line is finished"
-- over zero lines is vacuously true, so without this guard every JWC card
-- would be stamped 'Completed' at birth. They are tracked by what has come
-- back, on Job Work In, not by where they are.
--
-- ALL CANCELLED IS NOT COMPLETED either. A card whose only lines were
-- cancelled has not finished anything; it is left as it stands for a person to
-- cancel or keep.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION recompute_job_card_status(p_job_card_id uuid) RETURNS void AS $$
DECLARE
  v_current   job_card_status;
  v_po_lines  int;
  v_open      int;
  v_closed    int;
  v_process   int;
  v_next      job_card_status;
BEGIN
  SELECT status INTO v_current
    FROM job_card
   WHERE id = p_job_card_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Somebody's decision, with a reason behind it. Not ours to overwrite.
  IF v_current IN ('On Hold', 'Cancelled') THEN
    RETURN;
  END IF;

  SELECT count(*) FILTER (WHERE jci.po_item_id IS NOT NULL),
         count(*) FILTER (WHERE pi.status = 'Open'),
         count(*) FILTER (WHERE pi.status = 'Closed')
    INTO v_po_lines, v_open, v_closed
    FROM job_card_item jci
    LEFT JOIN po_item pi ON pi.id = jci.po_item_id
   WHERE jci.job_card_id = p_job_card_id
     AND jci.deleted_at IS NULL;

  -- A job-work card has nothing to derive from.
  IF v_po_lines = 0 THEN
    RETURN;
  END IF;

  SELECT count(*)
    INTO v_process
    FROM stage_event se
    JOIN stage s ON s.code = se.stage_code
    JOIN job_card_item jci ON jci.po_item_id = se.po_item_id
   WHERE jci.job_card_id = p_job_card_id
     AND jci.deleted_at IS NULL
     AND s.is_process;

  IF v_open > 0 THEN
    v_next := CASE WHEN v_process > 0 THEN 'In Process' ELSE 'Planned' END;
  ELSIF v_closed > 0 THEN
    v_next := 'Completed';
  ELSE
    -- Every line cancelled. Nothing was completed; leave it to a person.
    RETURN;
  END IF;

  IF v_next IS DISTINCT FROM v_current THEN
    UPDATE job_card SET status = v_next WHERE id = p_job_card_id;
  END IF;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- Every card that covers one po_item, in one call.
CREATE OR REPLACE FUNCTION recompute_job_cards_for_po_item(p_po_item_id uuid) RETURNS void AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT jci.job_card_id
      FROM job_card_item jci
     WHERE jci.po_item_id = p_po_item_id
       AND jci.deleted_at IS NULL
  LOOP
    PERFORM recompute_job_card_status(r.job_card_id);
  END LOOP;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- 1. Work recorded on the floor.
CREATE OR REPLACE FUNCTION job_card_status_on_stage_event() RETURNS trigger AS $$
BEGIN
  PERFORM recompute_job_cards_for_po_item(NEW.po_item_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DROP TRIGGER IF EXISTS stage_event_job_card_status_trg ON stage_event;
--> statement-breakpoint

CREATE TRIGGER stage_event_job_card_status_trg
  AFTER INSERT ON stage_event
  FOR EACH ROW EXECUTE FUNCTION job_card_status_on_stage_event();
--> statement-breakpoint

-- 2. The item finishing, or being reopened. Covers dispatch (0006's
--    dispatch_line trigger recomputes the item, which fires this) and a manual
--    close or reopen (0048's recompute, now unfenced by 0063).
CREATE OR REPLACE FUNCTION job_card_status_on_po_item() RETURNS trigger AS $$
BEGIN
  PERFORM recompute_job_cards_for_po_item(NEW.id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DROP TRIGGER IF EXISTS po_item_job_card_status_trg ON po_item;
--> statement-breakpoint

CREATE TRIGGER po_item_job_card_status_trg
  AFTER UPDATE OF status ON po_item
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION job_card_status_on_po_item();
--> statement-breakpoint

-- 3. A line attached to, or taken off, a card. Soft delete is an UPDATE, so
--    both paths come through here.
CREATE OR REPLACE FUNCTION job_card_status_on_line() RETURNS trigger AS $$
BEGIN
  PERFORM recompute_job_card_status(NEW.job_card_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DROP TRIGGER IF EXISTS job_card_item_status_trg ON job_card_item;
--> statement-breakpoint

CREATE TRIGGER job_card_item_status_trg
  AFTER INSERT OR UPDATE ON job_card_item
  FOR EACH ROW EXECUTE FUNCTION job_card_status_on_line();
--> statement-breakpoint

-- Backfill. Every live card, so the column tells the truth from the first
-- scan rather than from the next stage event. This CHANGES DATA: on
-- production it is expected to move cards off 'Planned' for the first time in
-- the system's life.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM job_card WHERE deleted_at IS NULL LOOP
    PERFORM recompute_job_card_status(r.id);
  END LOOP;
END;
$$;
