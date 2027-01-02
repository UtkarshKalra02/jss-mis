-- ---------------------------------------------------------------------------
-- 0075 — the register and the printed card say WHICH process
--
-- 0073 let a job-work process record its kind. This is what makes that visible:
-- v_job_work_in_status aggregated the STAGE name, so a consignment sent in for
-- matt lamination printed "Lamination" on the sheet the floor works from, and
-- the whole point of recording the kind was lost one join later.
--
-- OR REPLACE, not DROP and recreate: the column list and types are unchanged,
-- only the expression behind `processes`. Dropping it would take
-- v_job_work_party_dues with it, which reads from this one.
--
-- The joins to the vocabulary are LEFT, deliberately. A process that states no
-- kind — recorded before 0073, or whose option was since retired — must still
-- appear, falling back to its stage name. An inner join would silently print
-- fewer processes than the consignment has, which is the failure this view
-- exists to prevent.
--
-- SAFE IN EITHER ORDER. The running code selects `processes` by name and gets
-- a string either way; the only difference is whether that string says "Matt".
-- ---------------------------------------------------------------------------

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
  --
  -- SAYS WHICH KIND (0073). This used to aggregate the STAGE name, so a
  -- consignment for matt lamination printed "Lamination" on the card the floor
  -- works from — which is the gap Utkarsh asked to close on 1 Jan 2027. It now
  -- prefers the service and its value, falling back to the stage name for a
  -- row that states no kind.
  --
  -- The fallback is why these are LEFT joins: a process recorded before 0073,
  -- or one whose option was since retired, must still appear. An inner join
  -- would silently drop it, and a consignment would print fewer processes than
  -- it has.
  SELECT p."job_work_in_id",
         COUNT(*)::int AS process_count,
         string_agg(
           CASE
             WHEN o."label" IS NOT NULL AND v."value" IS NOT NULL
               THEN o."label" || ' — ' || v."value"
             WHEN o."label" IS NOT NULL THEN o."label"
             ELSE s."name"
           END,
           ' → ' ORDER BY p."seq" NULLS LAST, s."name", o."label"
         ) AS processes
    FROM "job_work_in_process" p
    JOIN "stage" s ON s."code" = p."stage_code"
    LEFT JOIN "fabrication_option" o ON o."id" = p."fabrication_option_id"
    LEFT JOIN "fabrication_option_value" v ON v."id" = p."fabrication_value_id"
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
