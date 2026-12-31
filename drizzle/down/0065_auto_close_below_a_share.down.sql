-- ===========================================================================
-- DOWN — 0065 auto-close below a share
--
-- Restores 0048's function exactly: the flat piece threshold, the committed
-- month wait, and no percentage test. Removes the percentage setting and puts
-- the flat setting's description back to the wording that mentions the month.
--
-- WHAT IS NOT RESTORED: the statuses. Items this rule closed stay Closed, and
-- re-opening them on the way out would be a sweeping data change made during a
-- rollback — the one moment nobody is watching. They are short closes with an
-- audit row each saying so, and a person can reopen any of them.
--
-- NOTE THAT GOING DOWN IS NOT NEUTRAL: with the month wait back, items whose
-- committed month has not passed stop auto-closing, and the three items the
-- percentage test was protecting (1,000/290, 3,000/1,000 and 5,000/1,105 as at
-- 31 Dec 2026) become closable by the flat rule again.
-- ===========================================================================

DELETE FROM app_setting WHERE key = 'auto_close_pending_below_pct';
--> statement-breakpoint

UPDATE app_setting
   SET description = 'A part-delivered item with less than this many pieces still pending closes itself once its committed date falls in an earlier month. Never applies to an item with no dispatches. Set high to retire more, set to 0 to switch the rule off entirely.'
 WHERE key = 'auto_close_pending_below';
--> statement-breakpoint

CREATE OR REPLACE FUNCTION recompute_po_item_status(p_po_item_id uuid) RETURNS void AS $$
DECLARE
  v_prev       text;
  v_ordered    integer;
  v_dispatched integer;
  v_pending    integer;
  v_committed  date;
  v_status     po_item_status;
  v_new        po_item_status;
  v_short      boolean := false;
  v_manual     boolean := false;
BEGIN
  SELECT ordered_qty, dispatched_qty, pending_qty, committed_date, status
    INTO v_ordered, v_dispatched, v_pending, v_committed, v_status
  FROM v_po_item_status
  WHERE po_item_id = p_po_item_id;

  IF NOT FOUND THEN RETURN; END IF;
  IF v_status = 'Cancelled' THEN RETURN; END IF;

  SELECT closed_manually_at IS NOT NULL
    INTO v_manual
  FROM po_item
  WHERE id = p_po_item_id;

  IF v_manual THEN
    v_new := 'Closed';
  ELSIF v_dispatched >= v_ordered THEN
    v_new := 'Closed';
  ELSIF v_dispatched > 0
    AND v_pending > 0
    AND v_pending < app_setting_int('auto_close_pending_below', 1500)
    AND v_committed IS NOT NULL
    AND date_trunc('month', v_committed) < date_trunc('month', today_ist())
  THEN
    v_new   := 'Closed';
    v_short := true;
  ELSE
    v_new := 'Open';
  END IF;

  IF v_new IS DISTINCT FROM v_status THEN
    v_prev := COALESCE(current_setting('jss.allow_status_write', true), 'off');
    PERFORM set_config('jss.allow_status_write', 'on', true);
    UPDATE po_item SET status = v_new WHERE id = p_po_item_id;
    PERFORM set_config('jss.allow_status_write', v_prev, true);

    INSERT INTO audit_log (table_name, record_id, action, changed_by, before, after)
    VALUES (
      'po_item', p_po_item_id, 'UPDATE',
      '00000000-0000-0000-0000-000000000000',
      jsonb_build_object('status', v_status),
      CASE
        WHEN v_short THEN jsonb_build_object(
          'status', v_new,
          'reason', 'short_closed',
          'pendingWrittenOff', v_pending
        )
        WHEN v_manual THEN jsonb_build_object(
          'status', v_new,
          'reason', 'manually_closed'
        )
        ELSE jsonb_build_object('status', v_new)
      END
    );
  END IF;
END;
$$ LANGUAGE plpgsql;
