-- ---------------------------------------------------------------------------
-- 0065 — a residual closes when it is a small SHARE, not just a small number
--
-- Utkarsh, 31 Dec 2026: "If an item is owed below 10% of its original quantity,
-- it should be closed automatically."
--
-- THERE WAS ALREADY A RULE, and this does not replace it. 0043 (14 Oct 2026)
-- closes a part-delivered item whose balance is under auto_close_pending_below
-- — a FLAT 1,500 pieces — once its committed month has passed. It has fired 12
-- times. Asked whether 10% should replace it, stand beside it, or both hold,
-- Utkarsh chose BOTH, and said manual closing stays as it is.
--
-- WHY A FLAT NUMBER ALONE IS MIS-CALIBRATED, measured on production on 31 Dec:
-- for 84 of 96 open items, 10% is stricter than 1,500; for 11 it is more
-- generous. Order sizes run from 700 to 108,000 pieces against a median of
-- 5,000, so one threshold cannot fit both ends. Three real items were about to
-- be written off by the flat rule alone:
--
--   ITM-2026-00373   1,000 ordered,   290 owed — 29% of the order
--   ITM-2026-00355   3,000 ordered, 1,000 owed — 33% of the order
--   ITM-2026-00379   5,000 ordered, 1,105 owed — 22% of the order
--
-- Abandoning a third of an order because the balance happens to be under 1,500
-- pieces is not what 0043 was for. Requiring BOTH tests protects all three.
--
-- AND WHY A PERCENTAGE ALONE WOULD BE WORSE AT THE OTHER END: 10% of the two
-- 108,000-piece orders is 10,800 pieces each. Writing that off with nobody
-- deciding is a great deal of product. The flat cap stays as the ceiling.
--
-- THE MONTH WAIT IS GONE, Utkarsh's call: "close on quantity alone". 0043 held
-- a balance open until its committed month had passed, so a promise still in
-- date was never written off early. Dropping it means the rule fires on the
-- dispatch that takes the balance under the line, which is the moment the
-- answer becomes knowable — and it no longer depends on a committed date being
-- present at all.
--
-- WHAT THIS CLOSES ON PRODUCTION THE MOMENT IT RUNS: four items, 2,565 pieces
-- in total — 120 of 4,500 twice (3%), 970 of 10,000 (10%) and 1,355 of 20,000
-- (7%). Every one a sliver nobody was going to re-print. Three of the four
-- score ON TIME in v_otd (they were delivered before their committed date and
-- only the tail was never run), so the headline moves from 73/216 to 76/220.
--
-- A HAZARD THIS CREATES, recorded rather than fixed. Auto-close leaves
-- closed_manually_at NULL, so it is not "manual" — which means an item a person
-- REOPENS can be auto-closed again at once if its balance is under both
-- thresholds. With the month wait gone there is no longer a delay to save it.
-- Nobody has ever reopened a manually closed job (0 in the audit log), so no
-- suppression column is invented here for a case that has not happened; but
-- CC17 has just given Pradeep the power to close and removed the thirty-day
-- fence, so this is likely to become reachable. See BACKLOG.
-- ---------------------------------------------------------------------------

INSERT INTO app_setting (key, value, description)
VALUES (
  'auto_close_pending_below_pct',
  '10',
  'A part-delivered item closes itself when the balance still owed is under this percentage of the quantity ordered AND under auto_close_pending_below pieces. Both tests must pass. Set to 100 to let the piece threshold decide alone, or 0 to switch auto-closing off entirely.'
)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint

-- The flat setting's description still described the month rule this removes.
UPDATE app_setting
   SET description = 'A part-delivered item with less than this many pieces still pending closes itself, provided the balance is also under auto_close_pending_below_pct per cent of the order. Never applies to an item with no dispatches. Set high to let the percentage decide alone, set to 0 to switch the rule off entirely.'
 WHERE key = 'auto_close_pending_below';
--> statement-breakpoint

CREATE OR REPLACE FUNCTION recompute_po_item_status(p_po_item_id uuid) RETURNS void AS $$
DECLARE
  v_prev       text;
  v_ordered    integer;
  v_dispatched integer;
  v_pending    integer;
  v_status     po_item_status;
  v_new        po_item_status;
  v_short      boolean := false;
  v_manual     boolean := false;
BEGIN
  SELECT ordered_qty, dispatched_qty, pending_qty, status
    INTO v_ordered, v_dispatched, v_pending, v_status
  FROM v_po_item_status
  WHERE po_item_id = p_po_item_id;

  -- No row means deleted, or its PO is. Nothing to recompute.
  IF NOT FOUND THEN RETURN; END IF;
  IF v_status = 'Cancelled' THEN RETURN; END IF;

  SELECT closed_manually_at IS NOT NULL
    INTO v_manual
  FROM po_item
  WHERE id = p_po_item_id;

  IF v_manual THEN
    -- A person decided this job is over. Arithmetic does not overturn it.
    v_new := 'Closed';
  ELSIF v_dispatched >= v_ordered THEN
    v_new := 'Closed';
  ELSIF v_dispatched > 0
    AND v_pending > 0
    -- A small SHARE of the order...
    AND v_pending < app_setting_int('auto_close_pending_below_pct', 10) * v_ordered / 100.0
    -- ...AND a small NUMBER of pieces. Both, so neither end mis-fires.
    AND v_pending < app_setting_int('auto_close_pending_below', 1500)
  THEN
    -- A residual too small to re-print, in both senses.
    --
    -- ordered_qty > 0 is not tested because it cannot be false here: pending
    -- and dispatched are both positive and ordered is their sum, so dividing
    -- by it is safe. The 100.0 is deliberate — integer division would truncate
    -- the threshold downwards and quietly make the rule stricter than the
    -- number in the setting.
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
          'pendingWrittenOff', v_pending,
          -- The share, so the audit row says WHICH test let it through.
          'pendingPctOfOrdered', round(100.0 * v_pending / NULLIF(v_ordered, 0), 1)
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
