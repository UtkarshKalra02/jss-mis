-- ===========================================================================
-- 0053 — COSTING (section DD)
--
-- Asked for by Utkarsh on 5 Dec 2026, by pasting the factory's own costing
-- rulebook: paper, printing, plates, lamination, varnish, the three UVs,
-- foiling, die and die cutting, embossing, folding and pasting, labour,
-- freight and PVC — then a margin and a quotation on the JSS letterhead.
--
-- WHAT THIS MIGRATION HOLDS, AND WHAT IT REFUSES TO HOLD.
--
-- It holds the INPUTS of a costing and the RATES THAT COSTING USED. It holds
-- no computed amount at all: not a line, not a subtotal, not the total, not
-- the selling price. Those are derived by src/modules/costing/engine.ts from
-- the two things stored here. That is non-negotiable 2 applied to money — the
-- same argument that keeps pending_qty off po_item. A stored total is a second
-- definition of the arithmetic, and the first time it disagrees with the
-- engine nobody can say which one is the costing.
--
-- WHY THE RATES ARE STORED ANYWAY, which looks like the opposite rule. A rate
-- is not derived from anything; it is a fact about what was agreed on the day,
-- like confirmed_at or a petty cash amount. Freezing it onto the sheet is what
-- makes the sheet re-derivable forever: change the paper rate tomorrow and
-- every costing already taken still computes exactly the figure the customer
-- was quoted. Without the snapshot a quotation would silently re-price itself,
-- which is worse than having no quotation.
--
-- THE THIRD STATUS IS DERIVED, NOT STORED. The rulebook has three — DRAFT,
-- NOT FINAL (INPUTS REQUIRED), and APPROVED. Only the first and the last are
-- decisions a person takes; "not final" is the engine observing that a rate or
-- a dimension is still missing, so storing it would let a row claim to be
-- complete while the engine says it is not. costing_status therefore has two
-- values and the screen shows the third from what the engine reports.
--
-- NO PRICE IN THIS FILE IS APPLIED TO A COSTING. Read that before the INSERT
-- at the bottom, which looks exactly like a rate master and is only half one.
--
-- Utkarsh first on paper — "Paper rates are custom (Should be put in everytime
-- while taking out costing)" — and then on the rest: "for final calculation
-- rates should be entered manually for now, we can change it afterwards." Then
-- immediately after: "No, the fixed divisors should be pre entered unless
-- changed." Which splits the twenty-one rows seeded below in two:
--
--   * the 7 DIVISORS (matte, gloss, silver and thermal lamination, hybrid UV,
--     varnish, full UV) are how a process turns a sheet's AREA into money —
--     25" x 36" / 175. That comes from the machine and the material, so the
--     form PREFILLS the box from the row below and lets it be typed over.
--   * the 14 PRICES (printing, plates, die cutting, spot UV, foiling,
--     embossing, pasting) are what the factory charges or pays this month.
--     They drift, and none has been checked against a bill, so the form leaves
--     the box EMPTY and prints the row's figure under it as a hint.
--
-- Either way the figure a costing USES is the one in its own `rates` snapshot,
-- never the row below read at display time. See DECISIONS.md DD10.
--
-- Paper has no row at all, so there is not even a figure to suggest — correct,
-- because paper moves weekly. The ₹85 SBS figure in the rulebook is recorded in
-- DECISIONS.md as what the rulebook said, never as a rate this system applies.
--
-- NO GST, NO INVOICE, NO LEDGER. R1 stands: Busy is the book of record for
-- money. This is a pre-order estimate and a quotation, and Utkarsh on the
-- document: "no GST right now it willl go in the bill."
-- ===========================================================================

CREATE TYPE "public"."costing_status" AS ENUM('Draft', 'Approved');--> statement-breakpoint
CREATE TYPE "public"."costing_printing_type" AS ENUM('Normal', 'LED/UV');--> statement-breakpoint

-- 'None' is a VALUE rather than a null, so that "no lamination on this job" is
-- a recorded answer and not an unanswered question. The engine draws that
-- distinction everywhere — a job with no labour and a job whose labour nobody
-- has asked about must not cost the same — and the enum has to be able to say
-- which one this is.
CREATE TYPE "public"."costing_surface" AS ENUM('None', 'Matte', 'Gloss', 'Silver', 'Thermal Matte', 'Thermal Gloss');--> statement-breakpoint
CREATE TYPE "public"."costing_pasting" AS ENUM('None', 'Side', 'Lock', 'Manual');--> statement-breakpoint

-- The two margin formulas the rulebook is right to separate. On a ₹100 cost at
-- 20%, markup gives ₹120 and gross margin gives ₹125. Which was meant is a
-- fact about the quotation and is stored with it.
CREATE TYPE "public"."costing_margin_mode" AS ENUM('markup', 'gross_margin');--> statement-breakpoint

CREATE TABLE "costing_sheet" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid,
  "updated_by" uuid,
  "deleted_at" timestamp with time zone,

  "costing_no" text NOT NULL,

  "client_id" uuid,
  "client_name" text,
  "job_name" text NOT NULL,
  "product" text,

  "sheet_length_in" numeric(8, 2) NOT NULL,
  "sheet_width_in" numeric(8, 2) NOT NULL,
  "gsm" integer NOT NULL,
  "paper_type" text,
  "paper_rate" numeric(14, 2),

  "actual_sheets" integer NOT NULL,
  "ups" integer,
  "good_finished_qty" integer,

  "printing_type" "public"."costing_printing_type",
  "colours_normal" integer DEFAULT 0 NOT NULL,
  "colours_metallic" integer DEFAULT 0 NOT NULL,
  "colours_uv" integer DEFAULT 0 NOT NULL,

  "lamination" "public"."costing_surface" DEFAULT 'None' NOT NULL,
  "varnish" boolean DEFAULT false NOT NULL,
  "hybrid_uv" boolean DEFAULT false NOT NULL,
  "full_uv" boolean DEFAULT false NOT NULL,
  "spot_uv" boolean DEFAULT false NOT NULL,
  "spot_uv_frame" boolean,

  "foiling" boolean DEFAULT false NOT NULL,
  "foil_area_length_in" numeric(8, 2),
  "foil_area_width_in" numeric(8, 2),
  "foiled_sheets" integer,
  "foil_block_charge" numeric(14, 2),

  "die_charge" numeric(14, 2),
  "die_cutting" boolean DEFAULT false NOT NULL,
  "embossing" boolean DEFAULT false NOT NULL,
  "embossing_polymers" integer DEFAULT 0 NOT NULL,

  "pasting" "public"."costing_pasting" DEFAULT 'None' NOT NULL,
  "manual_pasting_charge" numeric(14, 2),

  "labour" numeric(14, 2),
  "freight" numeric(14, 2),
  "pvc" numeric(14, 2),

  -- The snapshot, and the ONLY place a rate this costing used can be read
  -- from. PARTIAL: it holds the rates somebody typed and no others, so '{}' is
  -- a legitimate value — a costing saved before any rate was entered. NOT NULL
  -- so that no sheet exists with no record at all of what it was costed on,
  -- which is not the same as requiring that record to be complete; the engine
  -- asks about whatever is absent.
  --
  -- jsonb rather than twenty-one columns because it is read and written whole,
  -- by one function, and never queried field by field — and because a rulebook
  -- that grows a twenty-second rate should not need a migration before a job
  -- can be costed with it.
  "rates" jsonb NOT NULL,

  "margin_pct" numeric(6, 2),
  "margin_mode" "public"."costing_margin_mode" DEFAULT 'gross_margin' NOT NULL,

  "status" "public"."costing_status" DEFAULT 'Draft' NOT NULL,
  "approved_at" timestamp with time zone,
  "approved_by" uuid,
  "quotation_no" text,
  "quoted_at" timestamp with time zone,

  "notes" text
);
--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_approved_by_app_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_client_id_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- What the database will not accept
--
-- EVERY TERM IS EXPLICITLY NULL-CHECKED. A CHECK constraint PASSES when its
-- expression evaluates to NULL — the 0045/0046 lesson — so `col > 0` on a
-- nullable column admits nulls silently and is not a rule. Where null is
-- legitimate it is spelled out as `IS NULL OR`.
-- ---------------------------------------------------------------------------

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_job_name_not_blank" CHECK (length(btrim("costing_sheet"."job_name")) > 0);--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_sheet_positive" CHECK (
  "costing_sheet"."sheet_length_in" is not null and "costing_sheet"."sheet_length_in" > 0
  and "costing_sheet"."sheet_width_in" is not null and "costing_sheet"."sheet_width_in" > 0
  and "costing_sheet"."gsm" is not null and "costing_sheet"."gsm" > 0
  and "costing_sheet"."actual_sheets" is not null and "costing_sheet"."actual_sheets" > 0
);--> statement-breakpoint

-- NULLABLE ON PURPOSE, which cuts against Utkarsh's "put it in every time".
-- It is entered every time a costing is TAKEN; a draft saved while somebody
-- rings the supplier has no rate yet, and that is exactly the NOT FINAL state
-- the rulebook describes. The rule bites at approval instead, below.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_paper_rate_positive" CHECK ("costing_sheet"."paper_rate" is null or "costing_sheet"."paper_rate" > 0);--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_counts_positive" CHECK (
  ("costing_sheet"."ups" is null or "costing_sheet"."ups" > 0)
  and ("costing_sheet"."good_finished_qty" is null or "costing_sheet"."good_finished_qty" > 0)
  and ("costing_sheet"."foiled_sheets" is null or "costing_sheet"."foiled_sheets" > 0)
);--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_colours_not_negative" CHECK (
  "costing_sheet"."colours_normal" is not null and "costing_sheet"."colours_normal" >= 0
  and "costing_sheet"."colours_metallic" is not null and "costing_sheet"."colours_metallic" >= 0
  and "costing_sheet"."colours_uv" is not null and "costing_sheet"."colours_uv" >= 0
  and "costing_sheet"."embossing_polymers" is not null and "costing_sheet"."embossing_polymers" >= 0
);--> statement-breakpoint

-- Zero is legitimate on every one of these — an existing die costs nothing, a
-- job with no freight is a real job — so the bound is on the sign, not on
-- presence. Presence is the engine's business, which asks for each one.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_charges_not_negative" CHECK (
  ("costing_sheet"."die_charge" is null or "costing_sheet"."die_charge" >= 0)
  and ("costing_sheet"."foil_block_charge" is null or "costing_sheet"."foil_block_charge" >= 0)
  and ("costing_sheet"."manual_pasting_charge" is null or "costing_sheet"."manual_pasting_charge" >= 0)
  and ("costing_sheet"."labour" is null or "costing_sheet"."labour" >= 0)
  and ("costing_sheet"."freight" is null or "costing_sheet"."freight" >= 0)
  and ("costing_sheet"."pvc" is null or "costing_sheet"."pvc" >= 0)
);--> statement-breakpoint

ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_foil_area_positive" CHECK (
  ("costing_sheet"."foil_area_length_in" is null or "costing_sheet"."foil_area_length_in" > 0)
  and ("costing_sheet"."foil_area_width_in" is null or "costing_sheet"."foil_area_width_in" > 0)
);--> statement-breakpoint

-- VARNISH AND LAMINATION ARE MUTUALLY EXCLUSIVE, at the database and not only
-- in the engine. The rulebook names charging both as the mistake to prevent,
-- and a rule that lives in one language is a rule a script walks around.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_varnish_xor_lamination" CHECK (
  "costing_sheet"."varnish" is not null and "costing_sheet"."lamination" is not null
  and not ("costing_sheet"."varnish" = true and "costing_sheet"."lamination" <> 'None')
);--> statement-breakpoint

-- A gross margin of 100% has no selling price and above it the price is
-- negative. Markup has no such ceiling, so the bound is on the mode.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_margin_sane" CHECK (
  "costing_sheet"."margin_pct" is null
  or (
    "costing_sheet"."margin_pct" >= 0
    and ("costing_sheet"."margin_mode" = 'markup' or "costing_sheet"."margin_pct" < 100)
  )
);--> statement-breakpoint

-- Approval is all of its facts or none of them. A sheet that is Approved with
-- nobody's name on it is the thing an approval exists to prevent. A margin and
-- a paper rate are required with it: a quotation is a price, and a price with
-- no margin or no paper cost is not one.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_approval_complete" CHECK (
  ("costing_sheet"."status" = 'Draft'
     and "costing_sheet"."approved_at" is null
     and "costing_sheet"."approved_by" is null)
  or ("costing_sheet"."status" = 'Approved'
     and "costing_sheet"."approved_at" is not null
     and "costing_sheet"."approved_by" is not null
     and "costing_sheet"."paper_rate" is not null
     and "costing_sheet"."margin_pct" is not null)
);--> statement-breakpoint

-- A quotation number without a date, or a date without a number, means one of
-- the two writes was lost. A quotation off an unapproved costing is a price
-- nobody signed off.
ALTER TABLE "costing_sheet" ADD CONSTRAINT "costing_sheet_quotation_paired" CHECK (
  ("costing_sheet"."quotation_no" is null and "costing_sheet"."quoted_at" is null)
  or ("costing_sheet"."quotation_no" is not null
      and "costing_sheet"."quoted_at" is not null
      and "costing_sheet"."status" = 'Approved')
);--> statement-breakpoint

-- Partial, as everywhere else: a voided sheet must not hold its number
-- hostage, and two live sheets must never share one.
CREATE UNIQUE INDEX "costing_sheet_no_key" ON "costing_sheet" USING btree ("costing_no") WHERE "costing_sheet"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "costing_sheet_quotation_no_key" ON "costing_sheet" USING btree ("quotation_no") WHERE "costing_sheet"."deleted_at" is null and "costing_sheet"."quotation_no" is not null;--> statement-breakpoint
CREATE INDEX "costing_sheet_client_idx" ON "costing_sheet" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "costing_sheet_status_idx" ON "costing_sheet" USING btree ("status");--> statement-breakpoint

-- ===========================================================================
-- HAND-WRITTEN FROM HERE. Do not regenerate over it.
-- ===========================================================================

-- The audit wrapper does not set updated_at; this trigger does. 0001 attached
-- it to the tables that existed then, by name, so every table added since has
-- to attach its own.
CREATE TRIGGER costing_sheet_touch_updated_at_trg
  BEFORE UPDATE ON costing_sheet
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The suggested rates (pattern B3, driving the form rather than the engine)
--
-- One row per rate. `loadSuggestedRates()` reads them over RULEBOOK_RATES in
-- src/modules/costing/rates.ts, and what the form does with the result depends
-- on which of the two kinds it is — see the header. For one of the 7 divisors
-- (PREFILLED_RATES in rates.ts) the figure goes INTO the box; for the other 14
-- it is printed UNDER the box — "the rulebook says 250 — unverified" — and the
-- box starts empty, because a hint has to be read and typed while a prefilled
-- price gets accepted without being looked at.
--
-- THEY ARE SEEDED, AND KEPT, for three reasons. They are the recorded value of
-- what the rulebook said on 5 Dec 2026; they are correctable without a deploy
-- as figures get confirmed against real jobs, which is now true of the
-- divisors a form actually fills in from them; and they are what "we can
-- change it afterwards" switches the prices back to — one change in
-- createCostingAction, with nothing already quoted moving, because every sheet
-- carries its own snapshot.
--
-- Values are text in app_setting, which is what lets 1.25, 1.5 and 2.5 live
-- here at all — app_setting_int could not carry them, so the costing module
-- parses these in TypeScript rather than in SQL.
--
-- UNVERIFIED, every one. None has been checked against a supplier bill or a
-- finished job, and the rulebook itself says to confirm a rate against the job
-- in front of you. That is precisely why no PRICE here is applied. A prefilled
-- divisor is still unverified; what makes it safe to prefill is that it is a
-- property of the process rather than a figure that moves, so retyping 175 on
-- every costing would only invite a typo in a number nobody was thinking
-- about.
--
-- PAPER IS ABSENT ON PURPOSE. See the header.
-- ---------------------------------------------------------------------------

INSERT INTO app_setting (key, value, description)
VALUES
  ('costing_printing_normal_per_1000', '1000', 'UNVERIFIED (rulebook, 5 Dec 2026). Normal printing, rupees per 1,000 sheets of the costing quantity.'),
  ('costing_printing_led_uv_per_1000', '3000', 'UNVERIFIED. LED/UV printing, rupees per 1,000 sheets.'),
  ('costing_plating_normal', '250', 'UNVERIFIED. Normal plate, rupees each. One plate per colour.'),
  ('costing_plating_metallic', '350', 'UNVERIFIED. Metallic plate, rupees each. REPLACES the normal rate for that colour, never added to it.'),
  ('costing_plating_uv', '350', 'UNVERIFIED. UV plate, rupees each. Replaces the normal rate for that colour.'),
  ('costing_lamination_matte_divisor', '300', 'UNVERIFIED. Matte lamination: sheet length x width / this = rupees per sheet.'),
  ('costing_lamination_gloss_divisor', '300', 'UNVERIFIED. Gloss lamination divisor.'),
  ('costing_lamination_silver_divisor', '175', 'UNVERIFIED. Silver lamination divisor.'),
  ('costing_lamination_thermal_divisor', '150', 'UNVERIFIED. Thermal matte and thermal gloss divisor.'),
  ('costing_hybrid_uv_divisor', '175', 'UNVERIFIED. Hybrid UV divisor — the SILVER figure, not Full UV''s 400. The rulebook calls this out because the two differ by more than double.'),
  ('costing_varnish_divisor', '1000', 'UNVERIFIED. Varnish divisor. Mutually exclusive with lamination.'),
  ('costing_full_uv_divisor', '400', 'UNVERIFIED. Full UV divisor — not Hybrid UV''s 175.'),
  ('costing_die_cutting_per_1000', '300', 'UNVERIFIED. Die cutting, rupees per 1,000 sheets. The die itself is a separate confirmed charge.'),
  ('costing_spot_uv_per_sheet', '1.25', 'UNVERIFIED. Spot UV running charge, rupees per sheet.'),
  ('costing_spot_uv_frame', '1000', 'UNVERIFIED. Spot UV frame, rupees once, when it applies.'),
  ('costing_foiling_area_factor', '2.5', 'UNVERIFIED. Foiling area charge: foiled length x width x this. The basis is confirmed per job.'),
  ('costing_foiling_running_per_sheet', '1.5', 'UNVERIFIED. Foiling running charge, rupees per foiled sheet.'),
  ('costing_embossing_per_1000', '300', 'UNVERIFIED. Embossing, rupees per 1,000 sheets.'),
  ('costing_embossing_polymer', '1500', 'UNVERIFIED. Embossing polymer, rupees each, when one is made.'),
  ('costing_side_pasting_per_1000_sheets', '100', 'UNVERIFIED. Side pasting, rupees per 1,000 SHEETS.'),
  ('costing_lock_pasting_per_1000_pieces', '250', 'UNVERIFIED. Lock pasting, rupees per 1,000 FINISHED PIECES — sheets x ups, never sheets. Getting this the wrong way round is wrong by a factor of ups.')
ON CONFLICT (key) DO NOTHING;
