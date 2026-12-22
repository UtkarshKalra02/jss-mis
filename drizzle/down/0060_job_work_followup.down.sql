-- ===========================================================================
-- DOWN — 0060 chasing work that is out (P18)
--
-- Reversible in structure. 0060 only ADDS: one table, one setting row, and a
-- replacement for v_job_work_outstanding. Running this puts the view back
-- exactly as 0059 wrote it and leaves every consignment, receipt and vendor
-- untouched.
--
-- WHAT IS LOST is the chase history itself — every record of who was rung,
-- when, and what they said. That is real data and no down migration can bring
-- it back. Export it first if anything has been typed in:
--
--   \copy (select f.*, o.challan_no, v.name as vendor
--            from job_work_followup f
--            join job_work_out o on o.id = f.job_work_out_id
--            join vendor v on v.id = o.vendor_id
--            order by f.chased_at)
--     to 'job-work-followups.csv' csv header
--
-- The setting row is removed too, so a re-run of 0060 reinstates the default
-- rather than silently keeping a figure whose feature is gone. If ADMIN has
-- tuned it, note the value before running this — it is not recoverable either.
--
-- Order matters: the view reads the table, so the view goes first.
-- ===========================================================================

DROP VIEW IF EXISTS v_job_work_outstanding;

DROP TRIGGER IF EXISTS job_work_followup_after_sent_trg ON job_work_followup;
DROP TRIGGER IF EXISTS job_work_followup_append_only_trg ON job_work_followup;
DROP FUNCTION IF EXISTS job_work_followup_after_sent();

DROP TABLE IF EXISTS job_work_followup;

DELETE FROM app_setting WHERE key = 'job_work_chase_after_days';

-- ---------------------------------------------------------------------------
-- v_job_work_outstanding, restored verbatim as migration 0059 wrote it.
-- Copied rather than paraphrased: a down file that rebuilds a view from memory
-- is how two databases end up disagreeing about the same column.
-- ---------------------------------------------------------------------------
CREATE VIEW v_job_work_outstanding AS
WITH received AS (
  SELECT r.job_work_out_id,
         SUM(r.received_qty)::integer AS received_qty,
         MAX(r.received_at)           AS last_received_at,
         COUNT(*)::integer            AS receipts
  FROM job_work_receipt r
  WHERE r.deleted_at IS NULL
  GROUP BY r.job_work_out_id
)
SELECT
  o.id,
  o.challan_no,
  o.po_item_id,
  i.item_code,
  i.item_name,
  o.job_card_id,
  o.stage_code,
  s.name                                   AS stage_name,
  o.vendor_id,
  v.name                                   AS vendor_name,
  v.phone                                  AS vendor_phone,
  o.sent_at,
  o.sent_qty,
  o.unit,
  o.expected_back,
  o.vendor_challan_no,
  COALESCE(rc.received_qty, 0)             AS received_qty,
  COALESCE(rc.receipts, 0)                 AS receipts,
  rc.last_received_at,
  (o.sent_qty - COALESCE(rc.received_qty, 0)) AS balance_qty,

  -- Closed means nothing is still owed, not that the quantity matched. A
  -- consignment short by 200 sheets is closed only when somebody says so by
  -- receiving the rest or writing the shortfall off; until then it stays here.
  (COALESCE(rc.received_qty, 0) >= o.sent_qty) AS is_closed,

  -- Whole days since it left, in IST. NULL once closed, because "it was out
  -- for 9 days" and "it has been out 9 days" are different claims and only the
  -- second one needs chasing.
  CASE
    WHEN COALESCE(rc.received_qty, 0) >= o.sent_qty THEN NULL
    ELSE (today_ist() - (o.sent_at AT TIME ZONE 'Asia/Kolkata')::date)
  END                                      AS days_out,

  -- Late against the promise, which only exists when a promise was made.
  (o.expected_back IS NOT NULL
     AND COALESCE(rc.received_qty, 0) < o.sent_qty
     AND o.expected_back < today_ist())     AS is_overdue

FROM job_work_out o
JOIN po_item i ON i.id = o.po_item_id
JOIN vendor  v ON v.id = o.vendor_id
JOIN stage   s ON s.code = o.stage_code
LEFT JOIN received rc ON rc.job_work_out_id = o.id
WHERE o.deleted_at IS NULL;
