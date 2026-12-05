-- ===========================================================================
-- DOWN for 0053_costing (section DD).
--
-- Drops the table with its trigger, the five enums, and the twenty-one rate
-- rows this migration seeded into app_setting. Nothing existing is restored
-- because nothing existing was changed: 0053 is purely additive, so going down
-- leaves the rest of the schema exactly as it was.
--
-- THIS DESTROYS EVERY COSTING AND EVERY QUOTATION NUMBER ISSUED. There is no
-- second copy: a costing is not in Busy — Busy gets the bill, which is after
-- this. Keep the book first:
--
--   SELECT cs.costing_no, cs.quotation_no, cs.status, cs.created_at,
--          coalesce(c.name, cs.client_name) AS client, cs.job_name, cs.product,
--          cs.sheet_length_in, cs.sheet_width_in, cs.gsm, cs.paper_rate,
--          cs.actual_sheets, cs.ups, cs.good_finished_qty,
--          cs.margin_pct, cs.margin_mode, cs.rates,
--          u.name AS raised_by, a.name AS approved_by
--     FROM costing_sheet cs
--     LEFT JOIN client   c ON c.id = cs.client_id
--     LEFT JOIN app_user u ON u.id = cs.created_by
--     LEFT JOIN app_user a ON a.id = cs.approved_by
--    ORDER BY cs.created_at;
--
-- `rates` is in that list on purpose. Without the snapshot an exported costing
-- cannot be re-derived, because the rates it used are the rows this file is
-- about to delete.
--
-- THE QT COUNTER IS LEFT ALONE. number_series keeps its QT row and its last
-- number, so quotation numbers already issued are never re-issued if costing
-- comes back. Resetting the counter would be the one genuinely dangerous thing
-- this file could do: two different quotations printed as QT-2026-0004.
--
-- CASCADE is not used anywhere here. If something outside this migration has
-- come to depend on one of these objects, the drop should fail loudly rather
-- than take that dependency with it.
-- ===========================================================================

DO $$
DECLARE v_sheets integer; v_quotes integer;
BEGIN
  SELECT count(*), count(quotation_no)
    INTO v_sheets, v_quotes
    FROM costing_sheet WHERE deleted_at IS NULL;
  RAISE NOTICE
    'down 0053: % live costing sheet(s) are being destroyed, % of them quoted',
    v_sheets, v_quotes;
END $$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS costing_sheet_touch_updated_at_trg ON costing_sheet;
--> statement-breakpoint

DROP TABLE IF EXISTS costing_sheet;
--> statement-breakpoint

DROP TYPE IF EXISTS "public"."costing_margin_mode";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."costing_pasting";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."costing_surface";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."costing_printing_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."costing_status";
--> statement-breakpoint

-- The seeded rate master. Matched on the prefix rather than listed key by key
-- so that a rate added to the module after this file was written still goes;
-- `costing_` is this module's namespace and no other setting uses it.
DELETE FROM app_setting WHERE key LIKE 'costing\_%';
