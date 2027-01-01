-- ===========================================================================
-- DOWN for 0071 — the challan register
--
-- 0071 is purely additive: two types and two tables, nothing dropped and no
-- column rewritten. So this simply removes them, and there is no data outside
-- the register to put back.
--
-- WHAT IS LOST: the challans themselves. job_work_out.challan_no and
-- job_work_in_return.our_challan_no keep their numbers, because 0071 never
-- touched those columns — so after a rollback every movement still shows the
-- number of the challan it went out with, and only the document's contents and
-- the standalone challans are gone. Back them up first if any have been
-- written.
-- ===========================================================================

DROP TABLE IF EXISTS "challan_item";
DROP TABLE IF EXISTS "challan";
DROP TYPE IF EXISTS "challan_origin";
DROP TYPE IF EXISTS "challan_kind";
