-- ===========================================================================
-- 0059 — WORK SENT OUTSIDE, AND WHETHER IT CAME BACK (P17)
--
-- Utkarsh, 21 Dec 2026: "Please add sent outside for work time/date/qty/where,
-- and received when, that too. What else can be added."
--
-- WHAT WAS MISSING. `grn` records goods arriving from a vendor. Nothing
-- recorded goods LEAVING. Sheets go out for lamination, UV, foiling and
-- pasting on a paper challan, come back days later, and between those two
-- moments the system had nothing at all to say — not where they were, not how
-- many went, not whether the same number returned.
--
-- SCOPE: JOB MATERIAL ONLY. Put to Utkarsh whether dies should ride on this
-- register too, since `tool_status` already carries 'With Vendor' as a status
-- with no history behind it. He chose job material only for now, so the die
-- case stays as it is and is recorded in BACKLOG rather than half-built here.
--
-- NO MONEY, BY DECISION. Rule 5 of the brief makes Busy the book of record for
-- accounts. Asked whether a rate or the vendor's bill amount belonged here,
-- Utkarsh chose neither. This register holds the vendor's challan NUMBER so a
-- clerk can find the paperwork, and not one figure of money. What outside work
-- costs is Busy's answer, and there is deliberately no second copy of it.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- vendor — the master this system has never had
--
-- `grn.vendor` is free text and has been since the store was built. That was
-- defensible there (a text column honest about being a note beats a foreign key
-- to a table that does not exist) but it cannot answer a question, and outside
-- job work is all questions: who is slowest, what is out with Shree right now,
-- which laminator loses the most sheets. Free text makes "Shree Lamination",
-- "Shri Laminations" and "shree lam" three vendors forever.
--
-- So the master arrives here, used by job work only. `grn.vendor` is NOT
-- migrated onto it in this migration — that is a separate job on a table with
-- real rows in it, and bundling a backfill into a feature migration is how a
-- destructive mistake gets made quietly. BACKLOG records it.
-- ---------------------------------------------------------------------------
CREATE TABLE vendor (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES app_user(id),
  updated_by  uuid REFERENCES app_user(id),
  deleted_at  timestamptz,

  name        text NOT NULL,

  -- For chasing. A vendor you cannot telephone is a vendor you cannot follow
  -- up, and following up is the whole purpose of the register below.
  phone       text,
  contact     text,

  remarks     text,
  is_active   boolean NOT NULL DEFAULT true,

  CONSTRAINT vendor_name_not_blank CHECK (btrim(name) <> '')
);

-- Partial, like every other soft-deleted unique in this schema: a voided
-- vendor must not block the name being used again.
CREATE UNIQUE INDEX vendor_name_key ON vendor (lower(btrim(name)))
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- job_work_out — one consignment leaving the building
--
-- HANGS OFF po_item, NOT job_card, and this is the load-bearing choice.
-- `stage_event` hangs off the item, and `job_card_item` says why in as many
-- words: the items on one card "diverge the moment they come off the press,
-- one to lamination and another straight to die-cut". A consignment sent for
-- lamination is one of those divergences. Hanging it off the card would force
-- two items that went to different vendors on different days to share a row.
--
-- stage_code ANSWERS "WHAT IS BEING DONE", and is not a second vocabulary.
-- LAMINATION, UV, HYBRID_UV, FOILING, EMBOSSING and PASTING are already stages
-- a job passes through; a consignment out for lamination is that stage
-- happening somewhere else. fabrication_option's own comment warns at length
-- against duplicating a process list, so this duplicates nothing.
--
-- sent_at IS A TIMESTAMP, NOT A DATE, as asked. It follows stage_event.event_at
-- exactly: "when it ACTUALLY happened on the floor, not when someone got round
-- to typing it". A tempo sheet leaves at a time of day, and the gap between
-- leaving and being typed is sometimes the evidence.
-- ---------------------------------------------------------------------------
CREATE TABLE job_work_out (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES app_user(id),
  updated_by      uuid REFERENCES app_user(id),
  deleted_at      timestamptz,

  -- JW-YYYY-NNNN from the shared allocator. A JOB WORK CHALLAN IS NOT A SALES
  -- CHALLAN: `CH` numbers dispatches to a customer, these number goods going
  -- out for a process and coming back. Sharing one series would interleave two
  -- different documents and make both gappy.
  challan_no      text NOT NULL,

  po_item_id      uuid NOT NULL REFERENCES po_item(id),
  job_card_id     uuid REFERENCES job_card(id),

  stage_code      text NOT NULL REFERENCES stage(code),
  vendor_id       uuid NOT NULL REFERENCES vendor(id),

  sent_at         timestamptz NOT NULL,
  sent_qty        integer NOT NULL,
  unit            material_unit NOT NULL,

  -- The promise. Nullable because sometimes there isn't one, and an invented
  -- date would turn "we never agreed" into "they are late" (A2).
  expected_back   date,

  -- THEIR paperwork, so a clerk holding a vendor challan can find this row.
  -- A reference, not an amount — see the header.
  vendor_challan_no text,

  remarks         text,

  CONSTRAINT job_work_out_qty_positive CHECK (sent_qty > 0),
  CONSTRAINT job_work_out_expected_after_sent
    CHECK (expected_back IS NULL OR expected_back >= (sent_at AT TIME ZONE 'Asia/Kolkata')::date)
);

CREATE UNIQUE INDEX job_work_out_challan_key ON job_work_out (challan_no)
  WHERE deleted_at IS NULL;
CREATE INDEX job_work_out_po_item_idx ON job_work_out (po_item_id);
CREATE INDEX job_work_out_vendor_idx  ON job_work_out (vendor_id);
CREATE INDEX job_work_out_sent_at_idx ON job_work_out (sent_at DESC);

-- ---------------------------------------------------------------------------
-- job_work_receipt — the returns, as a HISTORY
--
-- NOT A received_date COLUMN ON THE ROW ABOVE, and that is the second
-- load-bearing choice. Ten thousand sheets go for lamination; six thousand come
-- back on Tuesday, three thousand nine hundred on Thursday, and a hundred never
-- come back at all. One date column cannot hold that: the Tuesday delivery
-- would either overwrite the Thursday one or block it, and the hundred missing
-- sheets would be invisible either way.
--
-- This is the same lesson 0057 learned about artwork approval, which was a
-- status until it needed to be a history. Partial returns are not an edge case
-- in outside job work — they are the normal shape of it.
--
-- SOFT-DELETABLE, NOT APPEND-ONLY, unlike stage_event and
-- design_approval_event. Those record that something happened, and the remedy
-- for a wrong one is to record what really happened next. A receipt carries a
-- QUANTITY, and there is no "enter the opposite" for 400 sheets that were
-- really 4,000 — so a void that leaves the wrong row visible and struck
-- through is the honest correction, exactly as petty_cash does it.
-- ---------------------------------------------------------------------------
CREATE TABLE job_work_receipt (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES app_user(id),
  updated_by       uuid REFERENCES app_user(id),
  deleted_at       timestamptz,

  job_work_out_id  uuid NOT NULL REFERENCES job_work_out(id),

  received_at      timestamptz NOT NULL,
  received_qty     integer NOT NULL,

  remarks          text,

  CONSTRAINT job_work_receipt_qty_positive CHECK (received_qty > 0)
);

CREATE INDEX job_work_receipt_out_idx ON job_work_receipt (job_work_out_id);
CREATE INDEX job_work_receipt_at_idx  ON job_work_receipt (received_at DESC);

-- A receipt cannot predate the sending. This is a TRIGGER rather than a CHECK
-- because the two timestamps live in different tables and Postgres will not
-- let a CHECK reach across a foreign key.
CREATE OR REPLACE FUNCTION job_work_receipt_after_sent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  sent timestamptz;
BEGIN
  SELECT o.sent_at INTO sent FROM job_work_out o WHERE o.id = NEW.job_work_out_id;

  IF sent IS NOT NULL AND NEW.received_at < sent THEN
    RAISE EXCEPTION
      'Received % is before the material was sent on %.',
      NEW.received_at, sent
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER job_work_receipt_after_sent_trg
  BEFORE INSERT OR UPDATE ON job_work_receipt
  FOR EACH ROW EXECUTE FUNCTION job_work_receipt_after_sent();

-- ---------------------------------------------------------------------------
-- v_job_work_outstanding — what is out, and what never came back
--
-- THE SHORTFALL IS COMPUTED, NEVER TYPED. sent_qty minus what the receipts add
-- up to. This is the figure the paper challans could never produce: nobody
-- totals a stack of them, so 200 sheets lost at a laminator every month is a
-- cost the factory pays and never sees. A typed "wastage" column would be a
-- second opinion about a number the rows already know.
--
-- balance_qty GOES NEGATIVE IF MORE COMES BACK THAN WENT, and that is left
-- visible on purpose. It means somebody mistyped, or two consignments were
-- returned against one challan, and hiding it behind a GREATEST(...,0) would
-- bury the evidence of the very mistake worth finding.
-- ---------------------------------------------------------------------------
CREATE VIEW v_job_work_outstanding AS
WITH received AS (
  SELECT r.job_work_out_id,
         SUM(r.received_qty)::integer AS received_qty,
         MAX(r.received_at)           AS last_received_at,
         COUNT(*)::integer            AS receipts
  FROM job_work_receipt r
  WHERE r.deleted_at IS NULL
  GROUP BY r.job_work_out_id
)
SELECT
  o.id,
  o.challan_no,
  o.po_item_id,
  i.item_code,
  i.item_name,
  o.job_card_id,
  o.stage_code,
  s.name                                   AS stage_name,
  o.vendor_id,
  v.name                                   AS vendor_name,
  v.phone                                  AS vendor_phone,
  o.sent_at,
  o.sent_qty,
  o.unit,
  o.expected_back,
  o.vendor_challan_no,
  COALESCE(rc.received_qty, 0)             AS received_qty,
  COALESCE(rc.receipts, 0)                 AS receipts,
  rc.last_received_at,
  (o.sent_qty - COALESCE(rc.received_qty, 0)) AS balance_qty,

  -- Closed means nothing is still owed, not that the quantity matched. A
  -- consignment short by 200 sheets is closed only when somebody says so by
  -- receiving the rest or writing the shortfall off; until then it stays here.
  (COALESCE(rc.received_qty, 0) >= o.sent_qty) AS is_closed,

  -- Whole days since it left, in IST. NULL once closed, because "it was out
  -- for 9 days" and "it has been out 9 days" are different claims and only the
  -- second one needs chasing.
  CASE
    WHEN COALESCE(rc.received_qty, 0) >= o.sent_qty THEN NULL
    ELSE (today_ist() - (o.sent_at AT TIME ZONE 'Asia/Kolkata')::date)
  END                                      AS days_out,

  -- Late against the promise, which only exists when a promise was made.
  (o.expected_back IS NOT NULL
     AND COALESCE(rc.received_qty, 0) < o.sent_qty
     AND o.expected_back < today_ist())     AS is_overdue

FROM job_work_out o
JOIN po_item i ON i.id = o.po_item_id
JOIN vendor  v ON v.id = o.vendor_id
JOIN stage   s ON s.code = o.stage_code
LEFT JOIN received rc ON rc.job_work_out_id = o.id
WHERE o.deleted_at IS NULL;
