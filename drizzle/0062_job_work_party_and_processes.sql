-- ---------------------------------------------------------------------------
-- 0062 — job work coming in: its own party master, many processes, and a card
--
-- Utkarsh, 22 Dec 2026, three asks in one breath:
--   "The job work should be able to have a job card as well"
--   "the party shouldn't be existing clients please, make a separate for the
--    inwards job work"
--   "multiple processes can also be done for job work"
--
-- THIS REVERSES A DECISION MADE THREE HOURS EARLIER, deliberately and by the
-- person who made it. 0061 put job-work parties on `client` behind a
-- `does_job_work` flag, because a company doing both regular printing and job
-- work would otherwise become two rows that nothing can total. That trade-off
-- was put to him and he chose one list; he has now chosen the other way. The
-- cost is unchanged and is recorded in DECISIONS so it is a decision and not
-- drift: a party who is also a client is two records, and no screen can add
-- their printing and their job work together.
--
-- NOTHING IS AT RISK. Checked read-only on BOTH databases before writing a
-- line of this: job_work_in 0 rows, job_work_in_return 0, client_payment_
-- followup 0, clients flagged 0, no JWI series row. The register shipped three
-- hours ago and nobody has used it, so this is a clean reshaping rather than a
-- data migration. That is the ONLY reason the tables below are dropped and
-- rebuilt instead of being altered around their contents.
--
-- WHAT CHANGES
--   1. job_work_party          new master, replacing client.does_job_work
--   2. job_work_in.party_id    replaces client_id
--   3. job_work_in_process     replaces job_work_in.stage_code (many, not one)
--   4. job_work_party_followup replaces client_payment_followup
--   5. client.does_job_work    dropped
--   6. job_card_item           may now point at a consignment instead of a PO item
--   7. both views rebuilt
-- ---------------------------------------------------------------------------

-- The views come down first: they read every column being reshaped below.
DROP VIEW IF EXISTS v_job_work_party_dues;
--> statement-breakpoint
DROP VIEW IF EXISTS v_job_work_in_status;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 1. The party master
--
-- LEANER THAN `client` ON PURPOSE. A job-work party sends material and gets
-- billed; it has no credit limit, no client_type, no enquiry history and no
-- importer provenance, so those columns are absent rather than present and
-- always null. What it keeps is the half that answers a question somebody asks:
-- how to reach them, where to send the bill, and how long they get to pay.
--
-- `code` is TYPED, not generated, exactly like client.code — uniqueness is
-- checked in the action and enforced by the partial unique index below. The
-- office already names parties the way it names clients and a generated code
-- would be a second scheme nobody asked for.
-- ---------------------------------------------------------------------------
CREATE TABLE "job_work_party" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid REFERENCES "app_user"("id"),

  "code" text NOT NULL,
  "name" text NOT NULL,
  "gstin" text,
  "address_line1" text,
  "address_line2" text,
  "city" text,
  "state" text,
  "pincode" text,
  "contact_name" text,
  "contact_phone" text,
  "contact_email" text,

  -- Their own terms, no longer borrowed from a client row. Same default as
  -- client.payment_terms_days so the due-date maths reads identically.
  "payment_terms_days" integer DEFAULT 30 NOT NULL,

  "is_active" boolean DEFAULT true NOT NULL,
  "notes" text,

  CONSTRAINT "job_work_party_name_not_blank"
    CHECK (length(trim("name")) > 0),
  CONSTRAINT "job_work_party_code_not_blank"
    CHECK (length(trim("code")) > 0),
  -- Nobody gets to pay in negative days, and a 0-day party pays on billing,
  -- which is a real arrangement.
  CONSTRAINT "job_work_party_terms_non_negative"
    CHECK ("payment_terms_days" >= 0)
);
--> statement-breakpoint

-- PARTIAL, like every unique index in this schema (C5): a removed party's code
-- can be used again, and that is a genuine insert rather than a resurrection.
CREATE UNIQUE INDEX "job_work_party_code_key"
  ON "job_work_party" ("code") WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- Case-insensitive, like the vendor master (P17): "Shree Laminators" and
-- "SHREE LAMINATORS" are one party, and finding that out after six months of
-- challans is how a master stops being a master.
CREATE UNIQUE INDEX "job_work_party_name_key"
  ON "job_work_party" (lower(trim("name"))) WHERE "deleted_at" IS NULL;
--> statement-breakpoint

CREATE INDEX "job_work_party_active_idx"
  ON "job_work_party" ("is_active") WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. The chase log, re-keyed to the party
--
-- Dropped and rebuilt rather than altered: it is append-only, so an ALTER would
-- have to stand the trigger down, and it holds nothing. Still keyed to the
-- PARTY and not the bill, for the reason 0061 gives — one phone call settles
-- everything they owe.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS "client_payment_followup";
--> statement-breakpoint

CREATE TABLE "job_work_party_followup" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid REFERENCES "app_user"("id"),

  "party_id" uuid NOT NULL REFERENCES "job_work_party"("id"),
  "chased_at" timestamp with time zone NOT NULL,
  "note" text NOT NULL,
  "promised_pay_by" date,

  CONSTRAINT "job_work_party_followup_note_not_blank"
    CHECK (length(trim("note")) > 0),
  -- A promise to pay on a day that has already gone is a typo, not a promise.
  CONSTRAINT "job_work_party_followup_promise_not_past"
    CHECK ("promised_pay_by" IS NULL
           OR "promised_pay_by" >= (("chased_at" AT TIME ZONE 'Asia/Kolkata')::date))
);
--> statement-breakpoint

CREATE INDEX "job_work_party_followup_party_idx"
  ON "job_work_party_followup" ("party_id", "chased_at" DESC);
--> statement-breakpoint

-- Append-only: what somebody said on the phone is not editable afterwards. The
-- correction for a wrong note is the next note.
CREATE TRIGGER "job_work_party_followup_append_only_trg"
  BEFORE UPDATE OR DELETE ON "job_work_party_followup"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. The consignment points at a party, and no longer at one process
-- ---------------------------------------------------------------------------
ALTER TABLE "job_work_in" DROP CONSTRAINT IF EXISTS "job_work_in_client_id_client_id_fk";
--> statement-breakpoint
ALTER TABLE "job_work_in" DROP COLUMN "client_id";
--> statement-breakpoint
ALTER TABLE "job_work_in"
  ADD COLUMN "party_id" uuid NOT NULL REFERENCES "job_work_party"("id");
--> statement-breakpoint
CREATE INDEX "job_work_in_party_idx" ON "job_work_in" ("party_id");
--> statement-breakpoint

-- The single process becomes many. Dropped rather than kept-and-ignored: a
-- stage_code column beside a process table is two answers to one question, and
-- the screens would have to choose which to believe.
ALTER TABLE "job_work_in" DROP CONSTRAINT IF EXISTS "job_work_in_stage_code_stage_code_fk";
--> statement-breakpoint
ALTER TABLE "job_work_in" DROP COLUMN "stage_code";
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. What is being done to their material — one row per process
--
-- SOFT-DELETABLE, unlike the chase log. A process added in error is a wrong
-- statement about what we are doing, not a record of something that happened,
-- so it is removable — and the removal is visible, like every other soft delete
-- in this schema.
--
-- `seq` is the order the floor does them in: laminate, then die-cut, then
-- paste. Nullable, because a party who sends sheets for lamination alone has
-- no order to state, and a 1 would assert a sequence nobody decided.
-- ---------------------------------------------------------------------------
CREATE TABLE "job_work_in_process" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid REFERENCES "app_user"("id"),

  "job_work_in_id" uuid NOT NULL
    REFERENCES "job_work_in"("id") ON DELETE CASCADE,
  "stage_code" text NOT NULL REFERENCES "stage"("code"),
  "seq" integer,
  "notes" text,

  CONSTRAINT "job_work_in_process_seq_positive"
    CHECK ("seq" IS NULL OR "seq" > 0)
);
--> statement-breakpoint

-- One consignment cannot have the same process twice. Partial, so a removed
-- process can be added back.
CREATE UNIQUE INDEX "job_work_in_process_key"
  ON "job_work_in_process" ("job_work_in_id", "stage_code")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

CREATE INDEX "job_work_in_process_stage_idx"
  ON "job_work_in_process" ("stage_code");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. The flag on `client` goes
--
-- It meant "this client also sends material for job work". With a party master
-- it means nothing, and a boolean that means nothing is read by somebody
-- eventually. The index goes with the column.
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS "client_does_job_work_idx";
--> statement-breakpoint
ALTER TABLE "client" DROP COLUMN IF EXISTS "does_job_work";
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. A job card may now cover a consignment instead of a PO item
--
-- THE SPINE RULE BENDS HERE, AND ONLY HERE. Spec section 3 anchors everything
-- the floor does to a PO item, and 0061 kept a party's material out of job
-- cards for exactly that reason — a card for goods nobody ordered would have
-- meant inventing a po_item, which pollutes every order report, the on-time
-- measure and the client summary. That reasoning was right about the METHOD
-- and wrong about the CONCLUSION: the floor still needs a sheet of paper
-- telling it what to do with a party's board.
--
-- So `po_item_id` becomes nullable and a second anchor is added beside it, with
-- a CHECK that EXACTLY ONE is set. A card item is either a line of an order or
-- a consignment from a party, never both and never neither.
--
-- WHY THIS IS SAFE FOR EVERY EXISTING REPORT: v_po_item_status and the four
-- views behind it reach job_card_item and stage_event through po_item_id. A
-- row whose po_item_id is NULL does not match those joins, so it is invisible
-- to on-time delivery, the client summary and job opening BY CONSTRUCTION —
-- not because each query was carefully updated. Nothing downstream needed to
-- change and nothing downstream did.
--
-- STAGE EVENTS ARE DELIBERATELY NOT TOUCHED. Asked how far a consignment should
-- go into the spine, Utkarsh chose "card only, no stages": the card exists and
-- prints, and progress stays on the register's arrived and returned dates.
-- stage_event.po_item_id therefore stays NOT NULL. Said plainly because it is a
-- real limit and not an oversight — the floor cannot move one of these cards
-- through Stage Update, and will see it on the card list rather than the board.
-- ---------------------------------------------------------------------------
ALTER TABLE "job_card_item" ALTER COLUMN "po_item_id" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "job_card_item"
  ADD COLUMN "job_work_in_id" uuid REFERENCES "job_work_in"("id");
--> statement-breakpoint

ALTER TABLE "job_card_item" ADD CONSTRAINT "job_card_item_one_anchor"
  CHECK (num_nonnulls("po_item_id", "job_work_in_id") = 1);
--> statement-breakpoint

-- The same uniqueness the PO side has: a card cannot cover one consignment
-- twice. Partial, matching job_card_item_key.
CREATE UNIQUE INDEX "job_card_item_job_work_in_key"
  ON "job_card_item" ("job_card_id", "job_work_in_id")
  WHERE "deleted_at" IS NULL AND "job_work_in_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX "job_card_item_job_work_in_idx"
  ON "job_card_item" ("job_work_in_id");
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- 7. The views, rebuilt
--
-- Same two questions as 0061 — what is still here, and who to ring about money
-- — asked of the new shape. Three changes beyond the renames:
--
--   * `processes` is a text list, not a single stage name. A consignment now
--     has many, and the register prints them in the order the floor does them.
--   * `job_cards` counts the cards covering it, so the register can say that a
--     consignment has work instructions out on the floor.
--   * every `client` reference becomes `job_work_party`.
-- ---------------------------------------------------------------------------
CREATE VIEW v_job_work_in_status AS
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
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Who to ring about money — one row per PARTY
--
-- `needs_payment_chase` keeps P18's four-state logic and keeps the fix that
-- came out of it: IS NOT DISTINCT FROM, never `=`. Comparing two timestamps
-- with `=` where one is NULL makes the whole OR chain NULL, so the column
-- returns neither true nor false, a NULL reaches TypeScript as falsy, and the
-- screen renders nothing for exactly the state the feature exists to surface.
-- A test asserts on the raw column because every toBe(false) would pass.
-- ---------------------------------------------------------------------------
CREATE VIEW v_job_work_party_dues AS
WITH chase AS (
  SELECT f."party_id",
         COUNT(*)::int        AS chases,
         MAX(f."chased_at")   AS last_chased_at,
         -- The most recent promise EVER MADE, not the promise attached to the
         -- most recent call. 0061's semantics, kept verbatim because a test
         -- pins them: a party who promised Friday and was rung again on
         -- Wednesday with no new date has still promised Friday.
         (ARRAY_AGG(f."promised_pay_by" ORDER BY f."chased_at" DESC)
            FILTER (WHERE f."promised_pay_by" IS NOT NULL))[1]
           AS last_promised_pay_by,
         MAX(f."chased_at") FILTER (WHERE f."promised_pay_by" IS NOT NULL)
           AS last_promise_at
    FROM "job_work_party_followup" f
   WHERE f."deleted_at" IS NULL
   GROUP BY f."party_id"
),
work AS (
  SELECT v."party_id",
         COUNT(*) FILTER (WHERE NOT v."is_complete")::int AS jobs_in_hand,
         COUNT(*) FILTER (WHERE v."needs_billing")::int   AS unbilled_jobs,
         COUNT(*) FILTER (WHERE v."billed_on" IS NOT NULL
                            AND v."paid_on" IS NULL)::int AS unpaid_bills,
         COUNT(*) FILTER (WHERE v."payment_overdue")::int AS overdue_bills,
         MAX(v."days_past_terms") FILTER (WHERE v."payment_overdue") AS worst_days_past_terms,
         MIN(v."payment_due_on") FILTER (WHERE v."paid_on" IS NULL)  AS earliest_due_on
    FROM v_job_work_in_status v
   GROUP BY v."party_id"
)
SELECT p."id" AS party_id,
       p."code"   AS party_code,
       p."name"   AS party_name,
       p."contact_name",
       p."contact_phone",
       p."is_active",
       p."payment_terms_days",
       COALESCE(w."jobs_in_hand", 0)   AS jobs_in_hand,
       COALESCE(w."unbilled_jobs", 0)  AS unbilled_jobs,
       COALESCE(w."unpaid_bills", 0)   AS unpaid_bills,
       COALESCE(w."overdue_bills", 0)  AS overdue_bills,
       w."worst_days_past_terms",
       w."earliest_due_on",
       COALESCE(ch."chases", 0)        AS chases,
       ch."last_chased_at",
       ch."last_promised_pay_by",
       (
         COALESCE(w."overdue_bills", 0) > 0
         AND (
           -- Never rung.
           ch."last_chased_at" IS NULL
           -- Rung, a date was given, and that day has gone. The IS NOT
           -- DISTINCT FROM is load-bearing and the AND inside this branch is
           -- too: hoisting the date check into its own OR branch, which the
           -- first draft of this view did, breaks it twice over. A party who
           -- promised a FUTURE date would read as needing a chase, and a party
           -- with no promise at all makes the comparison NULL, which makes the
           -- whole chain NULL — the P18 bug, in the view written to avoid it.
           OR (ch."last_promise_at" IS NOT DISTINCT FROM ch."last_chased_at"
                 AND ch."last_promised_pay_by" < today_ist())
           -- Rung with no date, and the interval has run out.
           OR (ch."last_chased_at" AT TIME ZONE 'Asia/Kolkata')::date
                <= today_ist() - app_setting_int('payment_chase_after_days', 7)
         )
       ) AS needs_payment_chase
  FROM "job_work_party" p
  LEFT JOIN work w  ON w."party_id"  = p."id"
  LEFT JOIN chase ch ON ch."party_id" = p."id"
 WHERE p."deleted_at" IS NULL
   -- A party with nothing outstanding is not on this screen at all.
   AND (COALESCE(w."unpaid_bills", 0) > 0
     OR COALESCE(w."unbilled_jobs", 0) > 0
     OR COALESCE(w."jobs_in_hand", 0) > 0);
