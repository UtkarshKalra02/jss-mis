-- ---------------------------------------------------------------------------
-- 0061 — job work coming IN, and chasing the party for payment (section P19)
--
-- Utkarsh, 22 Dec 2026: "make another full section for job work that comes in,
-- what process, what party, another database for the job work party. The
-- payment follow ups for that and all."
--
-- THE THIRD THING CALLED JOB WORK. Read this before adding a fourth:
--
--   purchase_order.is_job_work (0050, section Z)
--       an ORDER with no PO coming. A flag about paperwork.
--   job_work_out (0059, P17)
--       WE send material to a vendor for a process and want it back.
--   job_work_in (this file, P19)
--       a PARTY sends US material for a process and wants it back.
--
-- The flag and this table overlap and are deliberately NOT merged. is_job_work
-- says "no PO is coming for this order"; this says "their goods are physically
-- in the building". One is about a document, the other about material on a
-- rack. Merging them is the two-things-one-name trap that nearly cost a test
-- file in P17.
--
-- NO MONEY IN THIS FILE. Utkarsh chose dates and references only, so billing is
-- a date and a bill number and nothing else — rule 5 keeps Busy the book of
-- record. The system can say a bill is twenty-four days past terms and can
-- never say what it is worth, which is exactly the intended trade.
--
-- ADDITIVE ONLY: one new column on client, three new tables, two new views, one
-- setting. Nothing is dropped and no existing row is rewritten.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- The party list, which is the client list
--
-- ONE LIST WITH A FLAG, by decision (22 Dec 2026), not a second party table. A
-- company that does regular printing AND sends material for job work stays one
-- row, so their history totals. A separate table would have made them two rows
-- that nothing can add up — the identical failure the vendor master was added
-- to fix, except self-inflicted.
--
-- NOT NULL DEFAULT false is a FACT, not an invention: no client has ever been
-- marked as doing job work because until now nobody could say so. Same
-- reasoning the is_job_work default was given in 0050.
-- ---------------------------------------------------------------------------
ALTER TABLE "client" ADD COLUMN "does_job_work" boolean DEFAULT false NOT NULL;
--> statement-breakpoint

CREATE INDEX "client_does_job_work_idx" ON "client" ("does_job_work")
  WHERE "does_job_work" = true;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- job_work_in — their material, our process
-- ---------------------------------------------------------------------------
CREATE TABLE "job_work_in" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at"    timestamp with time zone,
  "created_by"    uuid REFERENCES "app_user"("id"),
  "updated_by"    uuid REFERENCES "app_user"("id"),

  -- JWI-YYYY-NNNN. A FOURTH SERIES, not CH, JW or GRN. CH numbers our
  -- dispatches, JW numbers goods we send out, GRN numbers material we bought.
  -- This numbers goods somebody else owns that are sitting on our floor, which
  -- is none of those things.
  "challan_no"    text NOT NULL,

  "client_id"     uuid NOT NULL REFERENCES "client"("id"),

  -- THEIR paperwork reference, so a clerk can match our record to the docket
  -- that came with the lorry.
  "their_challan_no" text,

  -- DESCRIBED, NOT PICKED FROM A CATALOGUE. Their material is not one of our
  -- po_items — we never ordered it and it has no item code here. A foreign key
  -- to po_item would have forced somebody to invent an order for goods that
  -- were never bought.
  "description"   text NOT NULL,

  "stage_code"    text NOT NULL REFERENCES "stage"("code"),

  "received_at"   timestamp with time zone NOT NULL,
  "received_qty"  integer NOT NULL,
  "unit"          material_unit NOT NULL,

  -- What we promised THEM. The mirror of job_work_out.expected_back, and
  -- nullable for the same reason: sometimes no day was agreed, and inventing
  -- one would turn "we never said" into "we are late".
  "promised_back" date,

  -- ------------------------------------------------------------------
  -- Billing and payment: DATES AND REFERENCES ONLY
  --
  -- There is no amount column here and that is the whole design. The due date
  -- is billed_on + client.payment_terms_days, which the views compute, so
  -- "past terms" is answerable without the system holding a rupee figure that
  -- could disagree with Busy.
  -- ------------------------------------------------------------------
  "billed_on"     date,
  "bill_ref"      text,
  "paid_on"       date,
  "payment_ref"   text,

  "remarks"       text,

  CONSTRAINT "job_work_in_qty_positive" CHECK ("received_qty" > 0),
  CONSTRAINT "job_work_in_description_not_blank" CHECK (btrim("description") <> ''),
  CONSTRAINT "job_work_in_promised_after_received"
    CHECK ("promised_back" IS NULL
           OR "promised_back" >= ("received_at" AT TIME ZONE 'Asia/Kolkata')::date),

  -- A bill reference without a date, or a date without a reference, is half a
  -- record that no screen can report on honestly.
  CONSTRAINT "job_work_in_bill_both_or_neither"
    CHECK (("billed_on" IS NULL) = ("bill_ref" IS NULL OR btrim("bill_ref") = '')),

  -- Paid cannot precede billed, and cannot exist without a bill at all: money
  -- against no invoice is Busy's business, not this register's.
  CONSTRAINT "job_work_in_paid_needs_bill"
    CHECK ("paid_on" IS NULL OR ("billed_on" IS NOT NULL AND "paid_on" >= "billed_on")),
  CONSTRAINT "job_work_in_payment_both_or_neither"
    CHECK (("paid_on" IS NULL) = ("payment_ref" IS NULL OR btrim("payment_ref") = ''))
);
--> statement-breakpoint

CREATE UNIQUE INDEX "job_work_in_challan_key" ON "job_work_in" ("challan_no")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "job_work_in_client_idx" ON "job_work_in" ("client_id");
--> statement-breakpoint
CREATE INDEX "job_work_in_received_at_idx" ON "job_work_in" ("received_at" DESC);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- job_work_in_return — what went back to them
--
-- A HISTORY, for the reason job_work_receipt spells out at length: their eight
-- thousand sheets go back in three lots over a fortnight and one date column
-- cannot hold that. SOFT-DELETABLE, not append-only, also for that table's
-- reason — it carries a QUANTITY, and there is no "record the opposite" for 400
-- sheets that were really 4,000.
-- ---------------------------------------------------------------------------
CREATE TABLE "job_work_in_return" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at"    timestamp with time zone,
  "created_by"    uuid REFERENCES "app_user"("id"),
  "updated_by"    uuid REFERENCES "app_user"("id"),

  "job_work_in_id" uuid NOT NULL REFERENCES "job_work_in"("id"),
  "returned_at"    timestamp with time zone NOT NULL,
  "returned_qty"   integer NOT NULL,
  "our_challan_no" text,
  "remarks"        text,

  CONSTRAINT "job_work_in_return_qty_positive" CHECK ("returned_qty" > 0)
);
--> statement-breakpoint

CREATE INDEX "job_work_in_return_in_idx" ON "job_work_in_return" ("job_work_in_id");
--> statement-breakpoint
CREATE INDEX "job_work_in_return_at_idx" ON "job_work_in_return" ("returned_at" DESC);
--> statement-breakpoint

CREATE OR REPLACE FUNCTION job_work_in_return_after_received() RETURNS trigger AS $$
DECLARE
  v_received_at timestamptz;
BEGIN
  SELECT received_at INTO v_received_at FROM job_work_in WHERE id = NEW.job_work_in_id;

  IF v_received_at IS NOT NULL AND NEW.returned_at < v_received_at THEN
    RAISE EXCEPTION 'Material cannot go back before it arrived (arrived %)', v_received_at
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER job_work_in_return_after_received_trg
  BEFORE INSERT OR UPDATE ON "job_work_in_return"
  FOR EACH ROW EXECUTE FUNCTION job_work_in_return_after_received();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- client_payment_followup — chasing a party for money
--
-- KEYED TO THE PARTY, NOT THE BILL, by decision (22 Dec 2026). One phone call
-- covers everything they owe, and a log that made somebody record the same call
-- against three bills is a log that stops being kept. The accountant screen is
-- a list of parties for the same reason.
--
-- APPEND-ONLY, like job_work_followup and for the same reason: it records that
-- a conversation happened and carries no quantity to mistype. The correction
-- for a wrong one is the next one.
--
-- NOT SCOPED TO JOB WORK, though job work is why it exists. A payment chase is
-- a payment chase; if regular invoices ever land in this system the table is
-- already the right shape. What it will NOT hold is an amount.
-- ---------------------------------------------------------------------------
CREATE TABLE "client_payment_followup" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at"    timestamp with time zone,
  "created_by"    uuid REFERENCES "app_user"("id"),
  "updated_by"    uuid REFERENCES "app_user"("id"),

  "client_id"     uuid NOT NULL REFERENCES "client"("id"),
  "chased_at"     timestamp with time zone NOT NULL,
  "note"          text NOT NULL,

  -- When THEY said they would pay. Nullable: the commonest outcome of ringing
  -- an accounts department is no commitment at all.
  "promised_pay_by" date,

  CONSTRAINT "client_payment_followup_note_not_blank" CHECK (btrim("note") <> ''),
  CONSTRAINT "client_payment_followup_promise_not_past"
    CHECK ("promised_pay_by" IS NULL
           OR "promised_pay_by" >= ("chased_at" AT TIME ZONE 'Asia/Kolkata')::date)
);
--> statement-breakpoint

CREATE INDEX "client_payment_followup_client_idx" ON "client_payment_followup" ("client_id");
--> statement-breakpoint
CREATE INDEX "client_payment_followup_chased_at_idx"
  ON "client_payment_followup" ("chased_at" DESC);
--> statement-breakpoint

CREATE TRIGGER client_payment_followup_append_only_trg
  BEFORE UPDATE OR DELETE ON "client_payment_followup"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The payment chase interval
--
-- UNVERIFIED: 7 days, an estimate. SEPARATE from job_work_chase_after_days on
-- purpose — how long you leave a laminator alone and how long you leave an
-- accounts department alone are different judgements, and one setting serving
-- both would mean neither could be tuned. Both are tunable in Admin → Settings.
-- ---------------------------------------------------------------------------
INSERT INTO "app_setting" ("key", "value", "description")
VALUES (
  'payment_chase_after_days',
  '7',
  'Days between payment follow-up calls to a party whose bill is past terms. UNVERIFIED — an estimate, not measured.'
)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- v_job_work_in_status — one row per consignment received
--
-- Same arrangement as v_job_work_outstanding: the arithmetic lives here so a
-- list and a detail page cannot report different balances for one consignment.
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

-- ---------------------------------------------------------------------------
-- v_job_work_party_dues — THE ACCOUNTANT'S SCREEN, one row per party
--
-- "it should show on accountant screen which party to follow up for payments."
-- This is that question answered in SQL rather than assembled by a page, so the
-- figure on the dashboard and the figure on the screen cannot drift.
--
-- needs_payment_chase follows the same four-state logic P18 established for
-- vendors, because chasing is chasing: a party with a bill past terms is due a
-- call when nobody has rung since it went past, a promise to pay buys silence
-- until the promised day arrives, and an unanswered call buys the setting's
-- worth of silence and no more.
--
-- EVERY PARTY WITH SOMETHING OUTSTANDING APPEARS, billed or not. A party whose
-- work is finished and unbilled is not yet late — nothing is owed until a bill
-- exists — but it is the state most likely to be forgotten, so it is counted
-- separately rather than hidden.
-- ---------------------------------------------------------------------------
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
