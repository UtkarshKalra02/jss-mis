-- ---------------------------------------------------------------------------
-- 0071 — every challan JSS writes, in one place
--
-- Utkarsh, 31 Dec 2026: "Also I need all challans which are made to be made
-- here as well. Or if made on paper type the details in the system. So no
-- challan is lost. And challan should have 3 copies when printed."
--
-- ONE REGISTER AND ONE SERIES, not a print page per module.
--
-- The goal stated is "so no challan is lost". A single gapless sequence is
-- what makes a missing challan VISIBLE — CHL-2026-0041 absent between 0040 and
-- 0042 is a question somebody can ask. Three series, one per kind, cannot be
-- read that way: a gap in any of them looks like a number that was never
-- reached. `kind` says what the challan is for; the number says only that it
-- is the next one.
--
-- WHAT THIS DOES NOT COVER: the client delivery challan. Busy issues that, and
-- 0066 removed ours this morning for exactly that reason. The MIS records
-- Busy's number on the dispatch (`dispatch.busy_challan_no`) so the trail is
-- complete without two systems both issuing paper for the same goods. Asked
-- and answered: "The ones JSS writes by hand."
--
-- Safe on live data: job_work_out holds 0 rows on production and the JW series
-- has never been allocated, so nothing is rewritten and no number is orphaned.
-- ---------------------------------------------------------------------------

-- What the challan is for. Not a free-text purpose: the wording on the printed
-- sheet changes with it, and three spellings of "job work" would print three
-- different documents.
CREATE TYPE "challan_kind" AS ENUM (
  'Material out for a process',
  -- The apostrophe is doubled, not double-quoted: "Party's" in double quotes is
  -- an IDENTIFIER to Postgres, and CREATE TYPE would have failed on it.
  'Party''s material returned',
  'Other'
);

-- Was this issued here, or written on paper and typed in afterwards?
--
-- The difference matters on the PRINTED sheet. A challan that already left on
-- paper must not be handed over a second time, so its print says it is a
-- record of one already issued rather than the document itself. Utkarsh, asked
-- directly: "Yes, mark it as a record."
CREATE TYPE "challan_origin" AS ENUM ('Issued here', 'Written on paper');

CREATE TABLE "challan" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid REFERENCES "app_user"("id"),
  "updated_by"  uuid REFERENCES "app_user"("id"),
  "deleted_at"  timestamptz,

  -- CHL-YYYY-NNNN, financial year scoped like every other outgoing document.
  -- NOT NULL: unlike a quotation, a challan does not exist as a draft — the
  -- goods are leaving, so it is written at that moment and numbered then.
  "challan_no"   text NOT NULL,
  "challan_date" date NOT NULL,

  "kind"   "challan_kind"   NOT NULL,
  "origin" "challan_origin" NOT NULL DEFAULT 'Issued here',

  -- WHO IT IS GOING TO.
  --
  -- Three kinds of counterparty can receive one of these: a job-work vendor, a
  -- job-work party getting their own material back, and anybody else. Rather
  -- than three nullable foreign keys and a rule about which is set, the name is
  -- stored as text and the optional links below say which record it came from
  -- when it came from one. The text is what PRINTS, so the sheet cannot change
  -- under a party who was renamed after the goods left.
  "party_name"    text NOT NULL,
  "party_address" text,
  "party_gstin"   text,

  -- Where the goods are going, when that is not the party's own address.
  "ship_to" text,

  -- For the transporter's copy.
  "vehicle_no"  text,
  "transporter" text,
  "eway_bill_no" text,

  "remarks" text,

  -- OPTIONAL LINKS, so a challan can stand alone.
  --
  -- "a full challan generator for anything that goes out" — most will hang off
  -- a movement, but the register has to take the one-off that fits neither.
  "job_work_out_id"       uuid REFERENCES "job_work_out"("id"),
  "job_work_in_return_id" uuid REFERENCES "job_work_in_return"("id"),

  CONSTRAINT "challan_no_not_blank"
    CHECK (nullif(btrim("challan_no"), '') IS NOT NULL),
  CONSTRAINT "challan_party_not_blank"
    CHECK (nullif(btrim("party_name"), '') IS NOT NULL),
  -- A challan belongs to at most ONE movement. Both set would mean one piece of
  -- paper covering material going to a vendor and a party's goods going home.
  CONSTRAINT "challan_one_movement_at_most"
    CHECK (num_nonnulls("job_work_out_id", "job_work_in_return_id") <= 1)
);

CREATE UNIQUE INDEX "challan_challan_no_key"
  ON "challan" ("challan_no") WHERE "deleted_at" IS NULL;
CREATE INDEX "challan_date_idx" ON "challan" ("challan_date" DESC);
CREATE INDEX "challan_job_work_out_idx" ON "challan" ("job_work_out_id");
CREATE INDEX "challan_job_work_in_return_idx" ON "challan" ("job_work_in_return_id");

-- ---------------------------------------------------------------------------
-- What is in it
-- ---------------------------------------------------------------------------
CREATE TABLE "challan_item" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "app_user"("id"),
  "updated_by" uuid REFERENCES "app_user"("id"),
  "deleted_at" timestamptz,

  "challan_id" uuid NOT NULL REFERENCES "challan"("id") ON DELETE CASCADE,
  "line_no"    integer NOT NULL,

  -- TYPED, like the job-work-in description. What leaves on a challan is often
  -- half-finished goods with no item code: "12,000 printed sheets, 300 gsm, for
  -- lamination" is the honest description and no master holds it.
  "description" text NOT NULL,
  "qty"         numeric(14, 2) NOT NULL,
  "unit"        text NOT NULL,
  "remarks"     text,

  CONSTRAINT "challan_item_line_no_positive" CHECK ("line_no" > 0),
  CONSTRAINT "challan_item_qty_positive"     CHECK ("qty" > 0),
  CONSTRAINT "challan_item_description_not_blank"
    CHECK (nullif(btrim("description"), '') IS NOT NULL),
  CONSTRAINT "challan_item_unit_not_blank"
    CHECK (nullif(btrim("unit"), '') IS NOT NULL)
);

CREATE UNIQUE INDEX "challan_item_line_key"
  ON "challan_item" ("challan_id", "line_no") WHERE "deleted_at" IS NULL;
CREATE INDEX "challan_item_challan_idx" ON "challan_item" ("challan_id");

-- ---------------------------------------------------------------------------
-- The movements KEEP their challan number, and the register writes it
-- ---------------------------------------------------------------------------
--
-- The first draft of this migration DROPPED job_work_out.challan_no and had the
-- movement point at the register instead — one number, properly normalised.
-- Replaying the statements by hand found why that cannot be done cheaply:
--
--     cannot drop column challan_no of table job_work_out
--     because other objects depend on it
--
-- v_job_work_outstanding reads it. Dropping the column means dropping and
-- rebuilding a sixty-line view with a CTE, eight computed columns and three
-- joins — the view the whole Sent Outside register is drawn from. Reproducing
-- it exactly, to normalise a column, is a poor trade against breaking a screen
-- that works.
--
-- SO THE COLUMN STAYS, and it is not a second answer to one question: the
-- number is allocated ONCE, inside the same transaction that writes the
-- challan, and written to both rows there. Nothing updates it afterwards. The
-- register holds the document; the movement carries its number so the view can
-- keep reading it.
--
-- job_work_in_return.our_challan_no stays for the same reason, and stops being
-- free-typed text: the form no longer asks for it, and the action fills it from
-- the register's number. It was the only outgoing document in this system with
-- no series behind it.
--
-- That makes 0071 PURELY ADDITIVE — two types, two tables, nothing dropped and
-- no column rewritten — so it migrates ahead of the deploy with no window in
-- which running code and the schema disagree.
