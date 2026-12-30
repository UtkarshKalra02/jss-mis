-- ===========================================================================
-- DOWN — 0063, restoring the 30-day fence on manual job closing.
--
-- Puts back exactly what 0048 built: the guard function, the trigger that
-- fires only on the act of closing, the insert guard's original wording, and
-- the app_setting row that both the trigger and the screens read.
--
-- WHAT IT CANNOT PUT BACK. Any job closed while the fence was gone STAYS
-- CLOSED. This restores the rule, not the past — a job closed on day 3 is not
-- reopened by reinstating a thirty-day wait, and should not be: somebody made
-- that decision and recorded a reason for it. Reopening is a separate act with
-- its own audit row.
--
-- The setting is restored with its original value of 30 even if it had been
-- changed in Admin before 0063 deleted it. That value is not recoverable; 30
-- is 0048's default and Utkarsh's "a month".
-- ===========================================================================

CREATE OR REPLACE FUNCTION po_item_manual_close_guard() RETURNS trigger AS $$
DECLARE
  v_po_date  date;
  v_min_days integer;
  v_earliest date;
BEGIN
  v_min_days := app_setting_int('manual_close_min_days_after_po', 30);

  SELECT po_date INTO v_po_date
  FROM purchase_order
  WHERE id = NEW.purchase_order_id;

  IF v_po_date IS NULL THEN
    RAISE EXCEPTION
      'Cannot close this job by hand: its purchase order has no date to measure the waiting period from.';
  END IF;

  v_earliest := v_po_date + v_min_days;

  IF today_ist() < v_earliest THEN
    RAISE EXCEPTION
      'A job cannot be closed by hand until % days after its PO date. PO date %, so the earliest is %. If the order went away rather than fell short, cancel it instead.',
      v_min_days, v_po_date, v_earliest;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DROP TRIGGER IF EXISTS po_item_manual_close_guard_trg ON po_item;
--> statement-breakpoint

CREATE TRIGGER po_item_manual_close_guard_trg
  BEFORE UPDATE OF closed_manually_at ON po_item
  FOR EACH ROW WHEN (NEW.closed_manually_at IS NOT NULL AND OLD.closed_manually_at IS NULL)
  EXECUTE FUNCTION po_item_manual_close_guard();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION po_item_manual_close_insert_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'A job cannot be created already closed. Create it, then close it once it is at least % days past its PO date.',
    app_setting_int('manual_close_min_days_after_po', 30);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

INSERT INTO "app_setting" ("key", "value", "description") VALUES
  ('manual_close_min_days_after_po', '30',
   'A job cannot be closed by hand until this many days after its PO date. Utkarsh, 18 Nov 2026: "only closable after a month of PO Date". Raise it to make manual closing rarer; it can never be set to zero in effect, because the trigger reads it on every close.')
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
