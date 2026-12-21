-- ===========================================================================
-- DOWN — 0059 job work out (P17)
--
-- Fully reversible, and uniquely so among the recent migrations: 0059 only
-- ADDS. It drops no column and rewrites no existing row, so running this
-- returns the database to exactly where it was.
--
-- WHAT IS LOST is every job-work consignment and receipt recorded while it was
-- up, plus the vendor master. That is real data, not structure, and no down
-- migration can bring it back. If anything has been typed in, export it first:
--
--   \copy (select * from v_job_work_outstanding) to 'job-work-out.csv' csv header
--   \copy (select * from job_work_receipt where deleted_at is null)
--     to 'job-work-receipts.csv' csv header
--
-- Order matters: the view reads the tables, the receipt references the
-- consignment, and the consignment references the vendor.
-- ===========================================================================

DROP VIEW IF EXISTS v_job_work_outstanding;

DROP TRIGGER IF EXISTS job_work_receipt_after_sent_trg ON job_work_receipt;
DROP FUNCTION IF EXISTS job_work_receipt_after_sent();

DROP TABLE IF EXISTS job_work_receipt;
DROP TABLE IF EXISTS job_work_out;
DROP TABLE IF EXISTS vendor;

-- The JW series row, so a re-run of 0059 starts at JW-2026-0001 rather than
-- continuing from numbers whose documents no longer exist.
DELETE FROM number_series WHERE prefix = 'JW';
