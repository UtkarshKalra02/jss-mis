-- ===========================================================================
-- DOWN — 0061 job work coming in (P19)
--
-- Reversible in structure. 0061 only ADDS: one column on client, three tables,
-- two views, one setting row. It rewrites no existing row, so running this
-- returns every client, order and consignment to exactly where it was.
--
-- WHAT IS LOST is real data and no down migration can bring it back:
--
--   * every job-work-in consignment and the record of what went back,
--   * every payment follow-up — who was rung about money and what they said,
--   * which parties were flagged as doing job work.
--
-- Export all three before running this if anything has been typed in:
--
--   \copy (select * from v_job_work_in_status order by received_at)
--     to 'job-work-in.csv' csv header
--   \copy (select f.*, c.code, c.name from client_payment_followup f
--            join client c on c.id = f.client_id order by f.chased_at)
--     to 'payment-followups.csv' csv header
--   \copy (select code, name from client
--           where does_job_work and deleted_at is null order by code)
--     to 'job-work-parties.csv' csv header
--
-- The third matters more than it looks: the flag is a judgement somebody made
-- about each party one at a time, and rebuilding it means asking them again.
--
-- Order matters: the party view reads the status view, both read the tables,
-- and the column cannot be dropped while a view still selects it.
-- ===========================================================================

DROP VIEW IF EXISTS v_job_work_party_dues;
DROP VIEW IF EXISTS v_job_work_in_status;

DROP TRIGGER IF EXISTS client_payment_followup_append_only_trg ON client_payment_followup;
DROP TABLE IF EXISTS client_payment_followup;

DROP TRIGGER IF EXISTS job_work_in_return_after_received_trg ON job_work_in_return;
DROP FUNCTION IF EXISTS job_work_in_return_after_received();

DROP TABLE IF EXISTS job_work_in_return;
DROP TABLE IF EXISTS job_work_in;

DROP INDEX IF EXISTS client_does_job_work_idx;
ALTER TABLE client DROP COLUMN IF EXISTS does_job_work;

-- The JWI series row, so a re-run starts at JWI-2026-0001 rather than
-- continuing from numbers whose documents no longer exist.
DELETE FROM number_series WHERE prefix = 'JWI';

DELETE FROM app_setting WHERE key = 'payment_chase_after_days';
