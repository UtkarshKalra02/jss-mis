import { pgEnum } from "drizzle-orm/pg-core";

/**
 * Every fixed-value list in the system.
 *
 * These are Postgres enums, so the database rejects an invalid value rather
 * than trusting the application to have checked — and Drizzle derives the
 * TypeScript union from them, satisfying non-negotiable 5 (no enum values
 * hardcoded in components).
 *
 * The deliberate exception is STAGE. Stages are ADMIN-editable configuration
 * and live in the `stage` table, not here. Anything that varies by factory
 * process belongs in data; anything that varies only by code change belongs
 * here.
 *
 * Adding a value later requires a migration (ALTER TYPE ... ADD VALUE). That
 * friction is intentional: these lists are business-stable, and a new order
 * status is a decision, not a typo.
 */

export const userRoleEnum = pgEnum("user_role", [
  "ADMIN",
  "ORDER_DESK",
  "PLANNER",
  "ACCOUNTS",
  "FLOOR",
  "OWNER",
  /** Store entry — GRNs, issues, adjustments — and nothing else (O5). */
  "DATA_ENTRY",
  /**
   * "Admin but not admin" (S4): may enter anything the factory does, may
   * configure nothing about the system. Read beside DATA_ENTRY above — the
   * narrow one is the store's typist, this one is the whole order book.
   */
  "DATA_ENTRY_FULL",
]);

/**
 * Which way the cash moved (section CC).
 *
 * Two values and no third. A correction is not a direction: an entry typed
 * wrong is voided and typed again, because an edited cash entry is a cash book
 * that cannot be audited. There is no update path in the module at all.
 */
export const pettyCashDirectionEnum = pgEnum("petty_cash_direction", ["In", "Out"]);

/** Descriptive only — see jobTypeEnum for what actually drives stage flow. */
export const clientTypeEnum = pgEnum("client_type", ["New", "Repeat"]);

/**
 * Whether a PO item is a new job or a repeat run.
 *
 * This, not the client's type, decides which stages apply. A long-standing
 * repeat client still places genuinely new jobs, and those jobs do need
 * ENQUIRY and COSTING. (Spec section 4.1 was ambiguous here; resolved in
 * docs/DECISIONS.md B4.)
 */
export const jobTypeEnum = pgEnum("job_type", ["New", "Repeat"]);

/** stage.applies_to — describes the JOB, not the client. */
export const stageAppliesToEnum = pgEnum("stage_applies_to", [
  "All",
  "New",
  "Repeat",
]);

/**
 * `Dropped` is not `Lost`.
 *
 * Lost means somebody else got the job, and it carries a required reason
 * because the quote-to-win rate is the number this register exists to produce.
 * Dropped means the enquiry stopped being an enquiry without a competitor
 * winning it — the client shelved the product, or it was never real. Counting
 * those as losses would understate the win rate against work actually
 * competed for.
 */
export const enquiryStatusEnum = pgEnum("enquiry_status", [
  "Open",
  "Quoted",
  "Won",
  "Lost",
  "Dropped",
]);

/**
 * Why an enquiry was lost. Required when status is `Lost`, enforced by the
 * `enquiry_lost_reason_required` check constraint rather than only by the form.
 *
 * A fixed list rather than free text because the whole point is to be able to
 * count them — "we lose on price" is only knowable if PRICE is the same value
 * every time. `Unknown` is deliberately offered: the alternative to an honest
 * unknown is somebody picking a plausible reason to get past the form, which
 * poisons the count it exists to feed.
 */
export const enquiryLostReasonEnum = pgEnum("enquiry_lost_reason", [
  "Price",
  "Lead Time",
  "Capability",
  "No Response",
  "Client Deferred",
  "Lost To Known Competitor",
  "Unknown",
]);

export const quotationStatusEnum = pgEnum("quotation_status", [
  /*
   * 'Draft' was added by 0069, which had to be a migration of its own: Postgres
   * refuses to USE a new value of an EXISTING enum in the transaction that added
   * it, and drizzle-kit applies every pending migration in ONE transaction. So
   * the label and the DEFAULT that references it went out in two separate runs.
   * First in the list because a quotation is a draft before it is anything else.
   */
  "Draft",
  "Sent",
  "Accepted",
  "Rejected",
  "Expired",
]);

export const purchaseOrderStatusEnum = pgEnum("purchase_order_status", [
  "Open",
  "Partially Dispatched",
  "Closed",
  "Cancelled",
]);

export const poItemStatusEnum = pgEnum("po_item_status", [
  "Open",
  "Closed",
  "Cancelled",
]);

export const priorityEnum = pgEnum("priority", ["Normal", "High", "Urgent"]);

/**
 * How an order arrived and was confirmed by the customer — SOP Rule 1.
 *
 * Three values because those are the three ways orders actually reach JSS. A
 * written PO is the clean case; WhatsApp and verbal are the common ones, and
 * the whole point of recording which is that a verbal confirmation with no
 * paper behind it is a different kind of risk from a signed PO.
 *
 * NULL on the column means no confirmation was recorded, not "none of these".
 * Every row that predates W, and every importer row, is null. See
 * po_item.confirmation_source.
 */
export const confirmationSourceEnum = pgEnum("confirmation_source", [
  "PO",
  "WhatsApp",
  "Verbal",
]);

/**
 * How committed_date was arrived at. 'Manual' is the only value used in v1;
 * 'Calculated' is reserved for when scheduling can derive it. Modelled as an
 * enum rather than the spec's free text so the v2 migration is a schema change
 * with a compiler error attached, not a silent string mismatch.
 */
export const committedDateBasisEnum = pgEnum("committed_date_basis", [
  "Manual",
  "Calculated",
]);

/**
 * NO LONGER USED BY ANY COLUMN, and kept on purpose.
 *
 * design.die_status and plate_status were dropped in migration 0016 when the
 * tooling register took over (I7). The Postgres TYPE still exists — dropping a
 * column does not drop the type it used — so this declaration stays to keep
 * drizzle-kit from emitting a DROP TYPE as a side effect of tidying.
 *
 * Removing the type is a separate, deliberate migration if it is ever worth
 * doing. It costs nothing where it is.
 */
export const dieplateStatusEnum = pgEnum("dieplate_status", [
  "Pending",
  "Ordered",
  "Received",
  "Old",
  "NA",
]);

/**
 * Where a design's artwork stands with the client.
 *
 * "On Hold" is NOT a politer "Pending" (P14). Pending means nobody has done
 * anything yet; On Hold means the artwork went out, came back, and is waiting
 * on something somebody named — which is why the event that sets it requires a
 * note and Pending does not.
 *
 * 'On Hold' is last because migration 0057 appended it and enum order is
 * physical. Nothing orders by this column.
 */
export const approvalStatusEnum = pgEnum("approval_status", [
  "Pending",
  "Approved",
  "Rejected",
  "On Hold",
]);

/**
 * What a plan entry schedules (M1). Production is a job at a station on a day;
 * Dispatch is a job going out that day. Two kinds in one table because the
 * day's plan is read and printed as one thing.
 */
export const planKindEnum = pgEnum("plan_kind", ["Production", "Dispatch"]);

export const jobCardStatusEnum = pgEnum("job_card_status", [
  "Planned",
  "In Process",
  "On Hold",
  "Completed",
  "Cancelled",
]);

/**
 * Who provides the paper, and who provides the plate.
 *
 * 'Party' means the client sent it in. The distinction is on the paper job
 * card because it changes what the floor is waiting for: a job whose paper the
 * party is supplying cannot start until it arrives, and nobody on the press
 * can tell that from the item name.
 */
export const supplyByEnum = pgEnum("supply_by", ["Press", "Party"]);

/**
 * Where a fabrication option's VALUE is decided.
 *
 * Not where the option is chosen — that is always the design. This says who
 * answers the question the option asks. Matt-or-gloss belongs to the design and
 * is reused every order; new-die-or-old belongs to the run, because the design
 * does not change between orders and the die stops being new after the first.
 * 'None' is a plain tick with no question attached.
 */
export const fabricationScopeEnum = pgEnum("fabrication_scope", ["Design", "Run", "None"]);

/**
 * How paper is counted when it is bought and issued.
 *
 * The floor does not order 500 sheets, it orders a ream. These are the three
 * bundles the godown actually deals in, and each is a FIXED number of sheets —
 * Packet 100, Ream 500, Gross 144 — which is why this is an enum and not free
 * text with a number beside it.
 *
 * The multipliers live in `src/modules/job-cards/paper.ts`, typed against these
 * values so a fourth bundle cannot be added here without one.
 *
 * This replaced `sheets_per_ream` on both `job_card` and `press_run` (J18).
 * Two fields that each claimed to say how many sheets are in a ream could
 * disagree, and the wrong one would always be whichever nobody updated.
 */
/**
 * How paper is counted in the godown.
 *
 * The first three carry FIXED sheet counts, held beside the enum in
 * `src/modules/job-cards/paper.ts` (J18): Packet 100, Ream 500, Gross 144.
 *
 * `Bundle` is the one whose size is TYPED PER ROW (V1), because mills ship
 * whatever they ship — "5 bundles of 460" is the example that earned it. Its
 * size lives in a column, and a check constraint makes the two models
 * mutually exclusive: a Bundle must carry a size, and the other three must
 * not. There is still exactly one source for the number, which is what J18
 * was protecting.
 */
export const paperBundleEnum = pgEnum("paper_bundle", ["Packet", "Ream", "Gross", "Bundle"]);

export const dispatchStatusEnum = pgEnum("dispatch_status", [
  "Draft",
  "Dispatched",
  "Cancelled",
]);

export const invoiceStatusEnum = pgEnum("invoice_status", [
  "Draft",
  "Raised",
  "Partially Paid",
  "Paid",
  "Cancelled",
]);

export const receiptModeEnum = pgEnum("receipt_mode", [
  "NEFT",
  "RTGS",
  "Cheque",
  "Cash",
  "UPI",
  "Other",
]);

/* -------------------------------------------------------------------------- */
/* Tooling                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The four kinds of physical tooling the factory owns.
 *
 * ONE table with a discriminator rather than four near-identical tables
 * (decision I1): every question anybody actually asks — "where is it", "what
 * condition is it in", "what replaced it" — is the same question for all four,
 * and four tables would mean four screens, four queries and four places to
 * forget a filter.
 */
export const toolTypeEnum = pgEnum("tool_type", [
  "PLATE",
  "FOIL_BLOCK",
  "DIE",
  "EMBOSS_BLOCK",
]);

/** What state the metal is in. Distinct from where it is — see toolStatusEnum. */
export const toolConditionEnum = pgEnum("tool_condition", [
  "Good",
  "Worn",
  "Damaged",
  "Scrapped",
]);

/**
 * Where the tooling is, as a state rather than a location string.
 *
 * Set MANUALLY. There is deliberately no issue/return workflow (I5): a checkout
 * system is a daily-discipline burden nobody has agreed to carry, and one that
 * is half-kept is worse than none because it looks authoritative.
 */
export const toolStatusEnum = pgEnum("tool_status", [
  /**
   * Ordered from a vendor and not yet in the building.
   *
   * RECEIVING A TOOL IS AN EDIT, NOT A NEW RECORD (I11). Punit creates the row
   * when the die is ordered — vendor filled, location genuinely unknown — and
   * edits the SAME row to In House when it arrives. A second record would give
   * one physical die two numbers, and the number is written on the metal.
   *
   * First in the list because it comes first in a tool's life, and enum order
   * is what an ORDER BY status would follow.
   */
  "Ordered",
  "In House",
  "With Vendor",
  "Issued to Floor",
  "Lost",
]);

/**
 * How far a task has been delegated, from the BMP week 12 ladder.
 *
 * L2 "do it and report back", L3 "recommend, then act", L4 "act, report
 * routinely". Recorded on the task rather than on the person, because the same
 * person is delegated to at different levels depending on the work.
 */
export const delegationLevelEnum = pgEnum("delegation_level", ["L2", "L3", "L4"]);

/**
 * A delegated task's state.
 *
 * 'Cancelled' is deliberately NOT reachable by the person the task is assigned
 * to (decision G3). Cancelling is not progress on a task, it is withdrawal of
 * the task — and if the assignee could do it, cancelling the ones they were
 * about to miss would be the easiest way to score 100%.
 */
export const delegationStatusEnum = pgEnum("delegation_status", [
  "Not Started",
  "In Progress",
  "Done",
  "Blocked",
  "Cancelled",
]);

/**
 * Audit actions. There is no HARD_DELETE and there never will be —
 * non-negotiable 7.
 */
export const auditActionEnum = pgEnum("audit_action", [
  "INSERT",
  "UPDATE",
  "SOFT_DELETE",
  "RESTORE",
]);

/* -------------------------------------------------------------------------- */
/* Materials (section O)                                                       */
/* -------------------------------------------------------------------------- */

/** The units the store counts in — the sheet's own list, unchanged. */
export const materialUnitEnum = pgEnum("material_unit", ["Sheet", "Kg", "Ltr", "Pc", "Pkt"]);

/**
 * How an item is reordered — the sheet's "Calc Method" (section P).
 *   On demand:   nothing is computed; somebody orders when it is needed.
 *   Consumption: days remaining from actual issues; max level from ADC.
 *   Interval:    the item is consumed on a cycle; "due for issue" when the
 *                last issue is older than the interval.
 */
export const materialReorderMethodEnum = pgEnum("material_reorder_method", [
  "On demand",
  "Consumption",
  "Interval",
]);

/** The sheet's Manual Status on the reorder list: a person's override. */
export const materialReorderNoteEnum = pgEnum("material_reorder_note", ["Ordered", "Hold", "Ignore"]);

export const materialAdjustmentReasonEnum = pgEnum("material_adjustment_reason", [
  "Count correction",
  "Damage",
  "Return to vendor",
  "Other",
]);

/* -------------------------------------------------------------------------- */
/* Costing (section DD)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * TWO VALUES, not the rulebook's three.
 *
 * The rulebook's statuses are DRAFT, NOT FINAL — INPUTS REQUIRED, and
 * APPROVED. Only the first and the last are decisions a person takes. "Not
 * final" is the ENGINE's observation that a rate or a dimension is still
 * missing, so storing it would let a row claim to be complete while the engine
 * says it is not — a second definition of the same fact. The screen shows the
 * third status from what computeCosting() reports.
 */
export const costingStatusEnum = pgEnum("costing_status", ["Draft", "Approved"]);

export const costingPrintingTypeEnum = pgEnum("costing_printing_type", ["Normal", "LED/UV"]);

/**
 * Lamination, including 'None'.
 *
 * 'None' is a VALUE rather than a null because "no lamination on this job" is a
 * recorded answer and not an unanswered question. That distinction runs through
 * the whole module — a job with no labour charge and a job whose labour nobody
 * has asked about must not cost the same — and the column has to be able to say
 * which of the two this is.
 */
export const costingSurfaceEnum = pgEnum("costing_surface", [
  "None",
  "Matte",
  "Gloss",
  "Silver",
  "Thermal Matte",
  "Thermal Gloss",
]);

export const costingPastingEnum = pgEnum("costing_pasting", ["None", "Side", "Lock", "Manual"]);

/**
 * How the margin is read. On a ₹100 cost at 20%, markup gives ₹120 and gross
 * margin gives ₹125; which was meant is a fact about the quotation, so it is
 * stored with it rather than being a setting somebody can change afterwards.
 */
export const costingMarginModeEnum = pgEnum("costing_margin_mode", ["markup", "gross_margin"]);

/* -------------------------------------------------------------------------- */
/* The challan register (0071)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * What a challan is for.
 *
 * Not free text: the wording on the printed sheet changes with it, and three
 * spellings of "job work" would print three different documents.
 *
 * The client delivery challan is deliberately NOT a kind here. Busy issues
 * that one, and 0066 removed ours on the same day for exactly that reason;
 * `dispatch.busy_challan_no` records its number so the trail stays complete
 * without two systems issuing paper for the same goods.
 */
export const challanKindEnum = pgEnum("challan_kind", [
  "Material out for a process",
  "Party's material returned",
  "Other",
]);

/**
 * Issued here, or written on paper and typed in afterwards.
 *
 * Utkarsh, 31 Dec 2026: *"if made on paper type the details in the system. So
 * no challan is lost."* The difference shows on the PRINTED sheet — a challan
 * that already left on paper must not be handed over a second time, so its
 * print says it is a record of one already issued rather than the document.
 */
export const challanOriginEnum = pgEnum("challan_origin", [
  "Issued here",
  "Written on paper",
]);
