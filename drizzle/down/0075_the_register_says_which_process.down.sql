-- ===========================================================================
-- DOWN 0075 — back to aggregating the stage name
--
-- Loses no data: the kinds stay in job_work_in_process. What goes back is the
-- register and the printed card saying "Lamination" where the consignment says
-- "Silver Lamination — Normal".
-- ===========================================================================

CREATE OR REPLACE VIEW v_job_work_in_status AS
WITH back AS (
  SELECT r."job_work_in_id",
         COALESCE(SUM(r."returned_qty"), 0)::int AS returned_qty,
         COUNT(*)::int                           AS returns,
         MAX(r."returned_at")                    AS last_returned_at
    FROM "job_work_in_return" r
   WHERE r."deleted_at" IS NULL
   GROUP BY r."job_work_in_id"
),
proc AS (
  -- Ordered by seq where one was stated, then by name, so the list reads the
  -- way the floor works rather than the way rows happened to be inserted.
  SELECT p."job_work_in_id",
         COUNT(*)::int AS process_count,
         string_agg(s."name", ' → ' ORDER BY p."seq" NULLS LAST, s."name") AS processes
    FROM "job_work_in_process" p
    JOIN "stage" s ON s."code" = p."stage_code"
   WHERE p."deleted_at" IS NULL
   GROUP BY p."job_work_in_id"
),
cards AS (
  SELECT jci."job_work_in_id", COUNT(DISTINCT jci."job_card_id")::int AS job_cards
    FROM "job_card_item" jci
   WHERE jci."deleted_at" IS NULL AND jci."job_work_in_id" IS NOT NULL
   GROUP BY jci."job_work_in_id"
),
base AS (
  SELECT j."id",
         j."challan_no",
         j."party_id",
         p."code"               AS party_code,
         p."name"               AS party_name,
         p."contact_name",
         p."contact_phone",
         p."payment_terms_days",
         j."their_challan_no",
         j."description",
         j."received_at",
         j."received_qty",
         j."unit",
         j."promised_back",
         j."billed_on",
         j."bill_ref",
         j."paid_on",
         j."payment_ref",
         j."remarks",
         COALESCE(pr."process_count", 0) AS process_count,
         pr."processes",
         COALESCE(c."job_cards", 0)      AS job_cards,
         COALESCE(b."returned_qty", 0)   AS returned_qty,
         COALESCE(b."returns", 0)        AS returns,
         b."last_returned_at",
         j."received_qty" - COALESCE(b."returned_qty", 0) AS balance_qty
    FROM "job_work_in" j
    JOIN "job_work_party" p ON p."id" = j."party_id"
    LEFT JOIN back b ON b."job_work_in_id" = j."id"
    LEFT JOIN proc pr ON pr."job_work_in_id" = j."id"
    LEFT JOIN cards c ON c."job_work_in_id" = j."id"
   WHERE j."deleted_at" IS NULL
)
SELECT b.*,
       -- Complete means nothing of theirs is left here. A SHORTFALL IS NOT
       -- COMPLETE: 100 sheets unaccounted for is their loss and our problem,
       -- and rounding it to finished is how it stops being asked about.
       (b.balance_qty <= 0) AS is_complete,
       CASE WHEN b.balance_qty > 0
            THEN (today_ist() - (b."received_at" AT TIME ZONE 'Asia/Kolkata')::date)
       END AS days_in,
       -- Late back to THEM. Our failure, named as such on the screen.
       (b.balance_qty > 0
        AND b."promised_back" IS NOT NULL
        AND b."promised_back" < today_ist()) AS is_late_back,
       -- Finished and nobody raised the bill. The quiet leak.
       (b.balance_qty <= 0 AND b."billed_on" IS NULL) AS needs_billing,
       CASE WHEN b."billed_on" IS NOT NULL
            THEN b."billed_on" + b."payment_terms_days"
       END AS payment_due_on,
       CASE WHEN b."billed_on" IS NOT NULL AND b."paid_on" IS NULL
            THEN GREATEST(today_ist() - (b."billed_on" + b."payment_terms_days"), 0)
       END AS days_past_terms,
       (b."billed_on" IS NOT NULL
        AND b."paid_on" IS NULL
        AND (b."billed_on" + b."payment_terms_days") < today_ist()) AS payment_overdue
  FROM base b;
