-- ---------------------------------------------------------------------------
-- 0066 — the dispatch carries a note number of its own, and Busy's challan
--        number beside it.
--
-- Utkarsh, 31 Dec 2026: "Busy issues the challan, remove it from Dispatch."
-- Then, asked what the dispatch's own number should be called instead:
-- "DN — Dispatch Note", and "Rename all of them in place".
--
-- WHAT CHANGED IN MEANING
--
-- challan_no used to be a document this system ISSUED: CH-2026-0077 was
-- printed on a sheet that travelled with the goods and was signed for at the
-- other end. Busy issues that document, so this system should not. What is
-- left is the MIS's own record that a delivery happened — a dispatch note,
-- DN-2026-0077 — plus somewhere to write down which Busy challan it went out
-- on, so a delivery here can be tied to the paperwork there.
--
-- Rule 5 of the brief is why busy_challan_no is a bare reference and nothing
-- more: Busy stays the book of record for money, and this stores only
-- references and dates.
--
-- WHY THE REWRITE IS GUARDED BY A REGEX
--
-- 125 of production's 126 dispatches are CH-YYYY-NNNN. Exactly one is the
-- bare string "77", typed into an imported spreadsheet on 18 Apr 2026. I do
-- not know whether 77 was Busy's challan, the client's, or the office's own
-- counting, so this migration does not guess: it rewrites only values that
-- are unmistakably this system's own CH numbers and leaves everything else
-- exactly as it stands. Dev's 117 rows are all DEMO/CH/... fixtures and are
-- left alone for the same reason.
--
-- The index is renamed rather than dropped and recreated: a rename is
-- instantaneous and keeps the uniqueness in force throughout, where a drop
-- would open a window in which two dispatches could take the same number.
--
-- NOT DESTRUCTIVE, BUT IT DOES REWRITE LIVE VALUES. Back up first:
--   \copy (select id, challan_no, client_id, dispatch_date, status
--          from dispatch) to 'dispatch_no_before_0066.csv' csv header
--   \copy (select * from number_series where prefix = 'CH')
--          to 'series_ch_before_0066.csv' csv header
-- ---------------------------------------------------------------------------

ALTER TABLE "dispatch" RENAME COLUMN "challan_no" TO "dispatch_no";
--> statement-breakpoint

ALTER INDEX "dispatch_challan_no_key" RENAME TO "dispatch_dispatch_no_key";
--> statement-breakpoint

-- Only this system's own CH numbers. "77" and DEMO/CH/... do not match.
UPDATE "dispatch"
   SET "dispatch_no" = 'DN-' || substring("dispatch_no" from 4)
 WHERE "dispatch_no" ~ '^CH-[0-9]{4}-[0-9]+$';
--> statement-breakpoint

-- The sequence carries on where CH left off, so DN-2026-0127 follows
-- DN-2026-0126 and no number is ever issued twice.
UPDATE "number_series" SET "prefix" = 'DN' WHERE "prefix" = 'CH';
--> statement-breakpoint

-- Nullable on purpose. Goods leave before the paperwork is raised, and a
-- dispatch that cannot be recorded until somebody has Busy's number would
-- push the dispatch date — which is what decides whether a delivery was on
-- time — later than the day the lorry actually left.
ALTER TABLE "dispatch" ADD COLUMN "busy_challan_no" text;
--> statement-breakpoint

COMMENT ON COLUMN "dispatch"."dispatch_no" IS
  'DN-YYYY-NNNN, financial year. This system''s own record of a delivery.';
--> statement-breakpoint

COMMENT ON COLUMN "dispatch"."busy_challan_no" IS
  'The challan number Busy raised for this delivery. A reference, not a document this system issues.';
