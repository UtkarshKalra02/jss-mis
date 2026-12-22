-- ---------------------------------------------------------------------------
-- 0060 — chasing work that is out (section P18)
--
-- P17 built the register: what went out, what came back, what is still owed.
-- It answers "is anything late" and stops there. Utkarsh asked for follow-up
-- updates, timely — which is the next question and a different one: HAS ANYONE
-- RUNG THEM, WHAT DID THEY SAY, AND IS IT TIME TO RING AGAIN.
--
-- Without that, a consignment nobody has touched in three weeks looks exactly
-- like one chased this morning. Both are "overdue"; only one is neglected.
--
-- ADDITIVE ONLY. One new table, one replaced view, one new setting row.
-- Nothing is dropped and no existing column changes, so the down file restores
-- structure without losing data — the chase history itself is the exception,
-- and the header of the down file says so and exports it first.
-- ---------------------------------------------------------------------------

CREATE TABLE "job_work_followup" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at"    timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at"    timestamp with time zone,
  "created_by"    uuid REFERENCES "app_user"("id"),
  "updated_by"    uuid REFERENCES "app_user"("id"),

  "job_work_out_id" uuid NOT NULL REFERENCES "job_work_out"("id"),

  -- WHEN THE CHASE HAPPENED, not when it was typed in. Same reasoning as
  -- job_work_out.sent_at: somebody rings at 11am and records it at 6pm, and
  -- "last chased" is a claim about the call, not about the data entry.
  "chased_at"     timestamp with time zone NOT NULL,

  -- WHAT THEY SAID. Required, because a follow-up with no content is
  -- indistinguishable from not having rung at all, and the whole point of this
  -- table is to tell those two apart.
  "note"          text NOT NULL,

  -- THE NEW PROMISE, if they gave one. Nullable because the commonest outcome
  -- of a chase is no answer, and recording a date nobody gave would turn
  -- "they did not pick up" into "they promised Tuesday" (A2).
  "promised_back" date,

  CONSTRAINT "job_work_followup_note_not_blank" CHECK (btrim("note") <> ''),
  CONSTRAINT "job_work_followup_promise_not_past"
    CHECK ("promised_back" IS NULL
           OR "promised_back" >= ("chased_at" AT TIME ZONE 'Asia/Kolkata')::date)
);
--> statement-breakpoint

CREATE INDEX "job_work_followup_out_idx" ON "job_work_followup" ("job_work_out_id");
--> statement-breakpoint
CREATE INDEX "job_work_followup_chased_at_idx" ON "job_work_followup" ("chased_at" DESC);
--> statement-breakpoint

-- APPEND-ONLY, unlike job_work_receipt.
--
-- The receipt table is soft-deletable because it carries a QUANTITY, and there
-- is no "record the opposite" for 400 sheets that were really 4,000. A chase
-- carries no quantity — it records that a conversation happened. The remedy
-- for a wrong one is the same as for a wrong stage event or a wrong approval:
-- record what really happened next. So this follows stage_event and
-- design_approval_event, not job_work_receipt.
CREATE TRIGGER job_work_followup_append_only_trg
  BEFORE UPDATE OR DELETE ON "job_work_followup"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- A chase cannot predate the sending. A trigger rather than a CHECK because
-- the two timestamps live in different tables, exactly as
-- job_work_receipt_after_sent explains.
CREATE OR REPLACE FUNCTION job_work_followup_after_sent() RETURNS trigger AS $$
DECLARE
  v_sent_at timestamptz;
BEGIN
  SELECT sent_at INTO v_sent_at
  FROM job_work_out
  WHERE id = NEW.job_work_out_id;

  IF v_sent_at IS NOT NULL AND NEW.chased_at < v_sent_at THEN
    RAISE EXCEPTION 'A follow-up cannot be dated before the material was sent (sent %)', v_sent_at
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER job_work_followup_after_sent_trg
  BEFORE INSERT ON "job_work_followup"
  FOR EACH ROW EXECUTE FUNCTION job_work_followup_after_sent();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The chase interval, as a SETTING rather than a constant
--
-- UNVERIFIED: 7 days is an estimate, not a measurement. Nobody has told me how
-- long a laminator may sit on a consignment before somebody should ring, and
-- the last two numbers I invented in this system (the petty cash cap at a lakh,
-- the confirm threshold at 25,000) were both wrong because I guessed instead of
-- asking. So this one is tunable from Admin → Settings: ADMIN can correct it in
-- ten seconds without a deploy, and the figure stops being mine.
--
-- It does two jobs, which are the same job: how long silence is allowed to run
-- before a chase is due, whether that silence follows the sending (no promise
-- was ever made) or follows the last unanswered call.
-- ---------------------------------------------------------------------------
INSERT INTO "app_setting" ("key", "value", "description")
VALUES (
  'job_work_chase_after_days',
  '7',
  'Days of silence before work sent outside is due a chase, when no return date was promised. UNVERIFIED — an estimate, not measured.'
)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- v_job_work_outstanding — now also: has anyone rung, and is it time again
--
-- REPLACED, NOT SUPERSEDED BY A SECOND VIEW. Every column 0059 exposed is
-- still here with the same meaning, because a list and a detail page reporting
-- different balances for one consignment is the failure this view exists to
-- prevent, and a parallel view is how that creeps back in.
--
-- effective_due is THE PROMISE AS IT STANDS NOW, which is not what
-- expected_back says once somebody has rung. A vendor who promised Tuesday,
-- was rung on Wednesday and then promised Friday is due on Friday. The
-- original date is kept, so the slippage stays readable, but it stops being
-- the thing we measure lateness against.
--
-- needs_chase is deliberately NOT "is_overdue and nobody rang". It goes quiet
-- when a chase produces a fresh date and speaks up again the moment that date
-- passes, so a vendor who keeps promising keeps appearing. An unanswered call
-- buys only the setting's worth of silence, then the consignment comes back.
-- ---------------------------------------------------------------------------
DROP VIEW v_job_work_outstanding;
--> statement-breakpoint

CREATE VIEW v_job_work_outstanding AS
WITH received AS (
  SELECT r.job_work_out_id,
         SUM(r.received_qty)::integer AS received_qty,
         MAX(r.received_at)           AS last_received_at,
         COUNT(*)::integer            AS receipts
  FROM job_work_receipt r
  WHERE r.deleted_at IS NULL
  GROUP BY r.job_work_out_id
),
chased AS (
  SELECT f.job_work_out_id,
         COUNT(*)::integer                                        AS chases,
         COUNT(*) FILTER (WHERE f.promised_back IS NOT NULL)::integer AS promises,
         MAX(f.chased_at)                                         AS last_chased_at,
         -- The promise as it stands: from the most recent chase that made one.
         (ARRAY_AGG(f.promised_back ORDER BY f.chased_at DESC)
            FILTER (WHERE f.promised_back IS NOT NULL))[1]        AS last_promised_back,
         -- When that promise was made. Equal to last_chased_at exactly when the
         -- newest chase is the one that produced the standing date — which is
         -- how needs_chase tells "they promised and the day came" apart from
         -- "they have not answered since".
         MAX(f.chased_at) FILTER (WHERE f.promised_back IS NOT NULL) AS last_promise_at
  FROM job_work_followup f
  GROUP BY f.job_work_out_id
),
base AS (
  SELECT
    o.*,
    COALESCE(rc.received_qty, 0) AS r_qty,
    rc.last_received_at,
    COALESCE(rc.receipts, 0)     AS r_count,
    COALESCE(ch.chases, 0)       AS chases,
    COALESCE(ch.promises, 0)     AS promises,
    ch.last_chased_at,
    ch.last_promised_back,
    ch.last_promise_at,
    COALESCE(
      ch.last_promised_back,
      o.expected_back,
      (o.sent_at AT TIME ZONE 'Asia/Kolkata')::date
        + app_setting_int('job_work_chase_after_days', 7)
    ) AS effective_due
  FROM job_work_out o
  LEFT JOIN received rc ON rc.job_work_out_id = o.id
  LEFT JOIN chased   ch ON ch.job_work_out_id = o.id
  WHERE o.deleted_at IS NULL
)
SELECT
  b.id,
  b.challan_no,
  b.po_item_id,
  i.item_code,
  i.item_name,
  b.job_card_id,
  b.stage_code,
  s.name                                   AS stage_name,
  b.vendor_id,
  v.name                                   AS vendor_name,
  v.phone                                  AS vendor_phone,
  b.sent_at,
  b.sent_qty,
  b.unit,
  b.expected_back,
  b.vendor_challan_no,
  b.r_qty                                  AS received_qty,
  b.r_count                                AS receipts,
  b.last_received_at,
  (b.sent_qty - b.r_qty)                   AS balance_qty,

  (b.r_qty >= b.sent_qty)                  AS is_closed,

  CASE
    WHEN b.r_qty >= b.sent_qty THEN NULL
    ELSE (today_ist() - (b.sent_at AT TIME ZONE 'Asia/Kolkata')::date)
  END                                      AS days_out,

  -- Unchanged from 0059: late against the ORIGINAL promise, which only exists
  -- when a promise was made. Kept as it was so nothing reading it shifts
  -- meaning underneath; effective_due and needs_chase are the new answers.
  (b.expected_back IS NOT NULL
     AND b.r_qty < b.sent_qty
     AND b.expected_back < today_ist())    AS is_overdue,

  b.chases,
  b.promises,
  b.last_chased_at,
  b.last_promised_back,

  -- NULL once closed, like days_out: a settled consignment has no due date
  -- worth showing, and leaving one there invites a screen to call it late.
  CASE WHEN b.r_qty >= b.sent_qty THEN NULL ELSE b.effective_due END AS effective_due,

  CASE
    WHEN b.r_qty >= b.sent_qty THEN NULL
    ELSE GREATEST(today_ist() - b.effective_due, 0)
  END                                      AS days_late,

  (
    b.r_qty < b.sent_qty
    AND b.effective_due < today_ist()
    AND (
      b.last_chased_at IS NULL
      -- IS NOT DISTINCT FROM, not =. last_promise_at is NULL on a
      -- consignment that has been rung but never given a date, and
      -- `NULL = timestamp` is NULL, which made the whole OR chain NULL and
      -- needs_chase neither true nor false. A probe against the real
      -- database caught it; a boolean column that can be NULL is a screen
      -- that silently shows nothing.
      OR b.last_promise_at IS NOT DISTINCT FROM b.last_chased_at
      OR (b.last_chased_at AT TIME ZONE 'Asia/Kolkata')::date
           <= today_ist() - app_setting_int('job_work_chase_after_days', 7)
    )
  )                                        AS needs_chase

FROM base b
JOIN po_item i ON i.id = b.po_item_id
JOIN vendor  v ON v.id = b.vendor_id
JOIN stage   s ON s.code = b.stage_code;
