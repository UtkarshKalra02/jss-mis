-- ===========================================================================
-- DOWN — 0062 job work party master, many processes, and job cards
--
-- BEFORE RUNNING THIS ON A DATABASE THAT HAS DATA, export what it destroys.
-- 0062 was applied when every one of these tables was empty on both databases,
-- so on 22 Dec 2026 there was nothing to keep. That stops being true the moment
-- somebody records a party.
--
--   \copy (SELECT * FROM job_work_party) TO 'job_work_party.csv' CSV HEADER
--   \copy (SELECT * FROM job_work_in_process) TO 'jwi_process.csv' CSV HEADER
--   \copy (SELECT * FROM job_work_party_followup) TO 'jwp_followup.csv' CSV HEADER
--   \copy (SELECT jci.*, j.challan_no FROM job_card_item jci
--            JOIN job_work_in j ON j.id = jci.job_work_in_id
--           WHERE jci.job_work_in_id IS NOT NULL) TO 'jc_jwi.csv' CSV HEADER
--   \copy (SELECT id, challan_no, party_id FROM job_work_in) TO 'jwi_party.csv' CSV HEADER
--
-- THIS DOWN CANNOT PUT THE DATA BACK. It restores the STRUCTURE 0061 left
-- behind — client.does_job_work, job_work_in.client_id, job_work_in.stage_code,
-- client_payment_followup — and every party, process and payment chase recorded
-- against the new shape is gone with the tables that held them. A consignment
-- whose party was not also a client cannot be re-pointed at a client at all,
-- because there is nothing to point it at.
--
-- IT ALSO REFUSES TO RUN if any job_card_item still points at a consignment:
-- restoring po_item_id to NOT NULL would otherwise fail halfway through, with
-- the earlier statements already committed. Detach those cards first.
-- ===========================================================================

DROP VIEW IF EXISTS v_job_work_party_dues;
--> statement-breakpoint
DROP VIEW IF EXISTS v_job_work_in_status;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Job cards: refuse rather than fail halfway
-- ---------------------------------------------------------------------------
DO $$
DECLARE n integer;
BEGIN
  SELECT COUNT(*) INTO n FROM "job_card_item"
   WHERE "job_work_in_id" IS NOT NULL AND "deleted_at" IS NULL;
  IF n > 0 THEN
    RAISE EXCEPTION
      'refusing: % job card item(s) still cover a job-work consignment. Remove them from their cards first, then run this again.', n;
  END IF;
END $$;
--> statement-breakpoint

DROP INDEX IF EXISTS "job_card_item_job_work_in_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "job_card_item_job_work_in_key";
--> statement-breakpoint
ALTER TABLE "job_card_item" DROP CONSTRAINT IF EXISTS "job_card_item_one_anchor";
--> statement-breakpoint
ALTER TABLE "job_card_item" DROP COLUMN IF EXISTS "job_work_in_id";
--> statement-breakpoint
-- Safe now: every surviving row has a po_item_id, because the CHECK above
-- required exactly one anchor and the consignment-anchored rows are gone.
ALTER TABLE "job_card_item" ALTER COLUMN "po_item_id" SET NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The flag comes back, defaulting to false. WHICH CLIENTS WERE PARTIES IS LOST
-- — the party master that replaced the flag is dropped below.
-- ---------------------------------------------------------------------------
ALTER TABLE "client" ADD COLUMN IF NOT EXISTS "does_job_work" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_does_job_work_idx"
  ON "client" ("does_job_work") WHERE "does_job_work" AND "deleted_at" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Processes collapse back to one column, which cannot hold them
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS "job_work_in_process";
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The consignment points back at a client
--
-- Both columns are added NULLABLE and then set NOT NULL only if the table is
-- empty. On a database with consignments this leaves them null and the
-- statement after raises, which is the honest outcome: there is no client to
-- point a party's consignment at.
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS "job_work_in_party_idx";
--> statement-breakpoint
ALTER TABLE "job_work_in" DROP COLUMN IF EXISTS "party_id";
--> statement-breakpoint
ALTER TABLE "job_work_in" ADD COLUMN "client_id" uuid REFERENCES "client"("id");
--> statement-breakpoint
ALTER TABLE "job_work_in" ADD COLUMN "stage_code" text REFERENCES "stage"("code");
--> statement-breakpoint

DO $$
DECLARE n integer;
BEGIN
  SELECT COUNT(*) INTO n FROM "job_work_in" WHERE "deleted_at" IS NULL;
  IF n = 0 THEN
    EXECUTE 'ALTER TABLE "job_work_in" ALTER COLUMN "client_id" SET NOT NULL';
    EXECUTE 'ALTER TABLE "job_work_in" ALTER COLUMN "stage_code" SET NOT NULL';
  ELSE
    RAISE EXCEPTION
      'refusing: % consignment(s) exist and their party cannot be turned back into a client. Export them, delete them, then run this again.', n;
  END IF;
END $$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_work_in_client_idx" ON "job_work_in" ("client_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The chase log goes back to being keyed to a client
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS "job_work_party_followup";
--> statement-breakpoint

CREATE TABLE "client_payment_followup" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid REFERENCES "app_user"("id"),
  "client_id" uuid NOT NULL REFERENCES "client"("id"),
  "chased_at" timestamp with time zone NOT NULL,
  "note" text NOT NULL,
  "promised_pay_by" date,
  CONSTRAINT "client_payment_followup_note_not_blank"
    CHECK (length(trim("note")) > 0),
  CONSTRAINT "client_payment_followup_promise_not_past"
    CHECK ("promised_pay_by" IS NULL
           OR "promised_pay_by" >= (("chased_at" AT TIME ZONE 'Asia/Kolkata')::date))
);
--> statement-breakpoint
CREATE INDEX "client_payment_followup_client_idx"
  ON "client_payment_followup" ("client_id", "chased_at" DESC);
--> statement-breakpoint
CREATE TRIGGER "client_payment_followup_append_only_trg"
  BEFORE UPDATE OR DELETE ON "client_payment_followup"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- The party master itself. Last, because everything above referenced it.
DROP TABLE IF EXISTS "job_work_party";
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 0061's two views, restored VERBATIM — extracted from 0061 programmatically
-- rather than retyped, because a paraphrased view is a different view that
-- happens to compile.
-- ---------------------------------------------------------------------------
CREATE VIEW v_job_work_in_status AS
WITH returned AS (
  SELECT r.job_work_in_id,
         SUM(r.returned_qty)::integer AS returned_qty,
         MAX(r.returned_at)           AS last_returned_at,
         COUNT(*)::integer            AS returns
  FROM job_work_in_return r
  WHERE r.deleted_at IS NULL
  GROUP BY r.job_work_in_id
)
SELECT
  j.id,
  j.challan_no,
  j.client_id,
  c.name                                    AS client_name,
  c.contact_phone                           AS client_phone,
  c.payment_terms_days,
  j.their_challan_no,
  j.description,
  j.stage_code,
  s.name                                    AS stage_name,
  j.received_at,
  j.received_qty,
  j.unit,
  j.promised_back,
  COALESCE(rt.returned_qty, 0)              AS returned_qty,
  COALESCE(rt.returns, 0)                   AS returns,
  rt.last_returned_at,
  (j.received_qty - COALESCE(rt.returned_qty, 0)) AS balance_qty,

  -- The work is done when all of their material is back with them. Same
  -- definition as the outward register, and negative balances are left visible
  -- for the same reason: more going back than came in means somebody mistyped.
  (COALESCE(rt.returned_qty, 0) >= j.received_qty) AS is_complete,

  CASE
    WHEN COALESCE(rt.returned_qty, 0) >= j.received_qty THEN NULL
    ELSE (today_ist() - (j.received_at AT TIME ZONE 'Asia/Kolkata')::date)
  END                                       AS days_in,

  -- Late back to THEM. Our failure, not theirs, and worth seeing before they
  -- ring to ask.
  (j.promised_back IS NOT NULL
     AND COALESCE(rt.returned_qty, 0) < j.received_qty
     AND j.promised_back < today_ist())      AS is_late_back,

  j.billed_on,
  j.bill_ref,
  j.paid_on,
  j.payment_ref,

  -- Done and not billed. The quiet leak this register exists to stop: work
  -- goes back, everyone moves on, and nobody raises the bill.
  (COALESCE(rt.returned_qty, 0) >= j.received_qty
     AND j.billed_on IS NULL)                AS needs_billing,

  -- Due date from the party's own terms. No amount is involved.
  CASE
    WHEN j.billed_on IS NULL THEN NULL
    ELSE j.billed_on + c.payment_terms_days
  END                                        AS payment_due_on,

  CASE
    WHEN j.billed_on IS NULL OR j.paid_on IS NOT NULL THEN NULL
    ELSE GREATEST(today_ist() - (j.billed_on + c.payment_terms_days), 0)
  END                                        AS days_past_terms,

  (j.billed_on IS NOT NULL
     AND j.paid_on IS NULL
     AND (j.billed_on + c.payment_terms_days) < today_ist()) AS payment_overdue

FROM job_work_in j
JOIN client c ON c.id = j.client_id
JOIN stage  s ON s.code = j.stage_code
LEFT JOIN returned rt ON rt.job_work_in_id = j.id
WHERE j.deleted_at IS NULL;
--> statement-breakpoint

CREATE VIEW v_job_work_party_dues AS
WITH per_party AS (
  SELECT v.client_id,
         COUNT(*) FILTER (WHERE v.needs_billing)::integer           AS unbilled_jobs,
         COUNT(*) FILTER (WHERE v.billed_on IS NOT NULL
                            AND v.paid_on IS NULL)::integer          AS unpaid_bills,
         COUNT(*) FILTER (WHERE v.payment_overdue)::integer          AS overdue_bills,
         MAX(v.days_past_terms) FILTER (WHERE v.payment_overdue)::integer
                                                                     AS worst_days_past_terms,
         MIN(v.payment_due_on) FILTER (WHERE v.paid_on IS NULL)      AS earliest_due_on,
         COUNT(*) FILTER (WHERE NOT v.is_complete)::integer          AS jobs_in_hand
  FROM v_job_work_in_status v
  GROUP BY v.client_id
),
chased AS (
  SELECT f.client_id,
         COUNT(*)::integer                                           AS chases,
         MAX(f.chased_at)                                            AS last_chased_at,
         (ARRAY_AGG(f.promised_pay_by ORDER BY f.chased_at DESC)
            FILTER (WHERE f.promised_pay_by IS NOT NULL))[1]         AS last_promised_pay_by,
         MAX(f.chased_at) FILTER (WHERE f.promised_pay_by IS NOT NULL) AS last_promise_at
  FROM client_payment_followup f
  GROUP BY f.client_id
)
SELECT
  c.id                                       AS client_id,
  c.code                                     AS client_code,
  c.name                                     AS client_name,
  c.contact_name,
  c.contact_phone,
  c.does_job_work,
  c.payment_terms_days,
  COALESCE(p.jobs_in_hand, 0)                AS jobs_in_hand,
  COALESCE(p.unbilled_jobs, 0)               AS unbilled_jobs,
  COALESCE(p.unpaid_bills, 0)                AS unpaid_bills,
  COALESCE(p.overdue_bills, 0)               AS overdue_bills,
  p.worst_days_past_terms,
  p.earliest_due_on,
  COALESCE(ch.chases, 0)                     AS chases,
  ch.last_chased_at,
  ch.last_promised_pay_by,

  (
    COALESCE(p.overdue_bills, 0) > 0
    AND (
      ch.last_chased_at IS NULL
      -- IS NOT DISTINCT FROM, not =. The P18 bug: with a plain `=` this is NULL
      -- on a party rung but never given a date, and the whole OR chain becomes
      -- NULL, so the boolean is neither true nor false and the screen shows
      -- nothing for the state the feature exists to surface.
      OR (ch.last_promise_at IS NOT DISTINCT FROM ch.last_chased_at
            AND ch.last_promised_pay_by < today_ist())
      OR (ch.last_chased_at AT TIME ZONE 'Asia/Kolkata')::date
           <= today_ist() - app_setting_int('payment_chase_after_days', 7)
    )
  )                                          AS needs_payment_chase

FROM client c
JOIN per_party p ON p.client_id = c.id
LEFT JOIN chased ch ON ch.client_id = c.id
WHERE c.deleted_at IS NULL
  AND (COALESCE(p.unbilled_jobs, 0) > 0
    OR COALESCE(p.unpaid_bills, 0) > 0
    OR COALESCE(p.jobs_in_hand, 0) > 0);
