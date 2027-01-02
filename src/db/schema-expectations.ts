import { sql } from "drizzle-orm";

import { db } from "@/db";

/**
 * What the CODE currently expects the schema to contain.
 *
 * A deploy that ships ahead of its migrations is the single most confusing
 * failure this app has: the build is green, the tests pass, most screens work,
 * and one screen 500s because it selects a column that is not there yet. From
 * the outside it reads as "add design is broken" rather than as "production is
 * two migrations behind", and there is nothing on any screen to tell them
 * apart.
 *
 * Each entry names the migration that introduced it, so the answer to a failure
 * is the command to fix it rather than a puzzle.
 *
 * It lives here rather than in the route because a list this long is only
 * trustworthy if it is tested, and a Next.js route file cannot export anything
 * a test can reach.
 *
 * THIS LIST HAS TO BE EXTENDED WITH EVERY MIGRATION, and forgetting is worse
 * than never having had it. It stopped at 0009 while twelve more shipped, so
 * `schema.upToDate` reported TRUE against a production database missing five
 * of them — a confident all-clear on the one question somebody staring at
 * "Application error: a server-side exception has occurred" is trying to
 * answer. A check that is silently out of date is worse than no check.
 */
export const SCHEMA_EXPECTATIONS: {
  what: string;
  sql: ReturnType<typeof sql>;
  since: string;
  /**
   * What counts as the expectation being met.
   *
   * 'present' (the default) — the query returned at least one row. Right for
   * the catalogue queries most of this list is written as, and for the two
   * seed-data rows at the end.
   *
   * 'absent' inverts it, for a migration that DROPS something. Without it a
   * drop is invisible here: the query returns nothing whether the migration ran
   * or the table never existed, and the endpoint reports healthy while the
   * deployed code is selecting a column that is still there — or worse, while a
   * column the code no longer knows about is still being read by something
   * else.
   *
   * 'selectable' asks only that the query RAN, for the probes written as
   * `select "col" from tbl where false`. Postgres resolves column names before
   * it executes anything, so a missing column still throws while a present one
   * comes back with zero rows and no opinion about the data.
   *
   * That third value exists because the three costing probes below were
   * written as `select "col" from tbl limit 1` and read as 'present', which
   * conflates two different answers: the column is not there (throws, the case
   * this list exists to catch) and the table has no rows yet (succeeds,
   * returning nothing, and says nothing at all about the schema). On a
   * database with no costings — a fresh one, or the day somebody clears test
   * data — all three reported `upToDate: false` with a hint to run the
   * migrations against a database that was already fully migrated. Same class
   * of fault as the stale list above, inverted: a confident alarm on a
   * database that is fine.
   */
  expect?: "present" | "absent" | "selectable";
}[] = [
  {
    what: "po_item.committed_date is nullable",
    since: "0005_committed_date_nullable",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'po_item' and column_name = 'committed_date'
               and is_nullable = 'YES'`,
  },
  {
    what: "recompute_for_po_item()",
    since: "0006_po_status_recompute",
    sql: sql`select 1 from pg_proc where proname = 'recompute_for_po_item'`,
  },
  {
    what: "stage.is_process",
    since: "0007_stage_is_process",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'stage' and column_name = 'is_process'`,
  },
  {
    // 0008 added this; 0035 dropped it again (K12). Checking for its absence
    // is what proves 0035 ran — checking for its presence, which this did
    // until 15 Sep 2026, reported a correct database as behind, and said
    // nothing about the two migrations that actually were missing.
    what: "dispatch_consumption_guard() gone",
    since: "0035_over_delivery_allowed",
    expect: "absent",
    sql: sql`select 1 from pg_proc where proname = 'dispatch_consumption_guard'`,
  },
  {
    what: "import_batch",
    since: "0009_import_batch",
    sql: sql`select 1 from information_schema.tables where table_name = 'import_batch'`,
  },
  {
    what: "client.import_batch_id",
    since: "0010_client_created_by_import",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'client' and column_name = 'import_batch_id'`,
  },
  {
    what: "delegation_task",
    since: "0011_delegation_task",
    sql: sql`select 1 from information_schema.tables where table_name = 'delegation_task'`,
  },
  {
    what: "v_delegation_scorecard",
    since: "0012_delegation_views",
    sql: sql`select 1 from information_schema.views where table_name = 'v_delegation_scorecard'`,
  },
  {
    what: "press_run",
    since: "0013_press_run",
    sql: sql`select 1 from information_schema.tables where table_name = 'press_run'`,
  },
  {
    what: "tooling",
    since: "0014_tooling",
    sql: sql`select 1 from information_schema.tables where table_name = 'tooling'`,
  },
  {
    what: "tooling_derive_client()",
    since: "0015_tooling_client_trigger",
    sql: sql`select 1 from pg_proc where proname = 'tooling_derive_client'`,
  },
  {
    what: "design.die_id is gone",
    since: "0016_drop_design_die_plate",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'design' and column_name = 'die_id'`,
  },
  {
    what: "job_card.paper_supply_by",
    since: "0017_job_card_execution",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name = 'paper_supply_by'`,
  },
  {
    // 0018 ADDED THIS COLUMN AND 0058 DROPPED IT (P15), so the expectation is
    // inverted rather than deleted. Deleting it would leave a database that
    // never ran 0058 reporting healthy while the code selects columns that no
    // longer exist in the schema it was written against.
    what: "tooling.pantone_no is gone",
    since: "0058_job_kitting_ordered_received",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'tooling' and column_name = 'pantone_no'`,
  },
  {
    what: "fabrication_option",
    since: "0019_fabrication_vocabulary",
    sql: sql`select 1 from information_schema.tables where table_name = 'fabrication_option'`,
  },
  {
    what: "job_card.paper_size and the machine list",
    since: "0020_job_card_manual_fields",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name = 'paper_size'`,
  },
  {
    what: "job_card.machine_detail is gone",
    since: "0021_drop_job_card_machine_detail",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name = 'machine_detail'`,
  },
  {
    what: "tool_status includes 'Ordered'",
    since: "0022_tool_status_ordered",
    sql: sql`select 1 from pg_enum e
             join pg_type t on t.oid = e.enumtypid
             where t.typname = 'tool_status' and e.enumlabel = 'Ordered'`,
  },
  {
    what: "press_run carries the shared sheet",
    since: "0024_press_run_shared_sheet",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'press_run' and column_name = 'paper_size'`,
  },
  {
    what: "job_card.sheets_per_ream and exec_size are gone",
    since: "0026_drop_sheets_per_ream_and_exec_size",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name in ('sheets_per_ream', 'exec_size')`,
  },
  {
    what: "job_card.paper_bundle and exec_pantone",
    since: "0027_paper_bundle_and_pantone",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name = 'paper_bundle'`,
  },
  {
    what: "press_run.paper_bundle",
    since: "0027_paper_bundle_and_pantone",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'press_run' and column_name = 'paper_bundle'`,
  },
  {
    what: "design_process is gone",
    since: "0028_drop_design_process",
    expect: "absent",
    sql: sql`select 1 from information_schema.tables where table_name = 'design_process'`,
  },
  {
    what: "material reorder columns (v_material_stock.stock_status)",
    since: "0040_material_reorder_from_ledger",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'v_material_stock' and column_name = 'stock_status'`,
  },
  {
    what: "material stock: tables, views, issue guard, DATA_ENTRY",
    since: "0039_material_stock",
    sql: sql`select 1 from pg_trigger where tgname = 'material_issue_guard_trg'`,
  },
  {
    what: "v_po_item_status.po_awaited, and the item-move guard",
    since: "0038_po_item_moves_between_orders",
    sql: sql`select 1 from pg_trigger where tgname = 'po_item_move_guard_trg'`,
  },
  {
    what: "plan_entry",
    since: "0037_plan_entry",
    sql: sql`select 1 from information_schema.tables where table_name = 'plan_entry'`,
  },
  {
    what: "stage.name_hi",
    since: "0036_stage_hindi_name",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'stage' and column_name = 'name_hi'`,
  },
  {
    what: "delegation refuses an owner assignee",
    since: "0032_no_delegation_to_owner",
    sql: sql`select 1 from pg_trigger
             where tgname = 'delegation_task_no_owner_assignee_trg'`,
  },
  {
    what: "job_card_item, and job_card.po_item_id gone",
    since: "0031_job_card_covers_many_items",
    sql: sql`select 1 from information_schema.tables where table_name = 'job_card_item'`,
  },
  {
    what: "job_card_fabrication.applies",
    since: "0030_job_card_fabrication_applies",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card_fabrication' and column_name = 'applies'`,
  },
  {
    // Seed data rather than schema, and worth checking for the same reason:
    // a database missing it renders a job card that quietly omits a line the
    // paper one has.
    what: "the BINDING fabrication option",
    since: "0029_binding_vocabulary",
    sql: sql`select 1 from fabrication_option
             where code = 'BINDING' and deleted_at is null`,
  },

  // ---------------------------------------------------------------------
  // 0041 onwards. The list stopped at 0040 while eleven migrations shipped —
  // the exact failure the header above warns about, for the second time.
  // Newest first from here down.
  // ---------------------------------------------------------------------
  {
    /*
     * THE RATE ROWS RATHER THAN THE TABLE, and since DD10 the failure they
     * catch is milder than it was but still worth catching. The rates are
     * typed on each costing, so a database with no `costing_*` settings still
     * costs correctly — what it loses is the "the rulebook says 250" hint
     * under every rate box, which is the only thing stopping somebody going to
     * find the sheet of paper. Silent degradation, not a broken screen, which
     * is exactly the kind this list exists for.
     *
     * The table itself would fail loudly on the first page load; it needs no
     * check here.
     */
    what: "the costing rate hints (21 costing_* settings)",
    since: "0053_costing",
    sql: sql`select 1 from app_setting
             where key = 'costing_lock_pasting_per_1000_pieces'`,
  },
  {
    /*
     * THE JOB SIZE COLUMN, and unlike the row above this one is NOT a silent
     * degradation — it is the broken screen. 0054 both adds the columns the
     * costing pages select and merges two colour columns into one, so a deploy
     * that lands ahead of it 500s on every costing page in both directions:
     * the new code selects colours_metallic_uv, which does not exist yet.
     *
     * Checked because this exact gap, one migration earlier, is what put a
     * live Costing link in front of three people with no costing_sheet behind
     * it (DD11). The health route is where that becomes one line of JSON
     * instead of a digest in a Vercel log.
     */
    what: "the job size and the merged metallic/UV colour count",
    since: "0054_costing_job_size",
    expect: "selectable",
    sql: sql`select "job_length_in", "colours_metallic_uv"
               from costing_sheet where false`,
  },
  {
    // The part, which every per-1,000 rate and all four coatings now depend
    // on. Same loud failure as 0054: the costing pages select these columns.
    what: "the part size and parts per sheet",
    since: "0055_costing_parts",
    expect: "selectable",
    sql: sql`select "part_length_in", "parts_per_sheet"
               from costing_sheet where false`,
  },
  {
    /*
     * A RENAME, which is the one shape of migration that breaks in both
     * directions: new code selecting "quoted_qty" against an un-migrated
     * database, and old code selecting "good_finished_qty" against a migrated
     * one. Either way every costing screen 500s, so this says which side the
     * database is on in one line of JSON.
     */
    what: "the quoted quantity, renamed from good_finished_qty",
    since: "0056_costing_quoted_qty",
    expect: "selectable",
    sql: sql`select "quoted_qty" from costing_sheet where false`,
  },
  {
    // The FUNCTION rather than the tables: petty_cash without
    // petty_cash_balance_on() is the dangerous half-state, because every
    // balance on the screen reads it and the tables alone would render a sheet
    // with no arithmetic.
    what: "petty_cash_balance_on(), the tin's one definition of a balance",
    since: "0052_petty_cash",
    sql: sql`select 1 from pg_proc where proname = 'petty_cash_balance_on'`,
  },
  {
    what: "v_po_item_status.closed_manually_at (OTD can see a manual close)",
    since: "0051_otd_sees_manual_close",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'v_po_item_status'
               and column_name = 'closed_manually_at'`,
  },
  {
    what: "purchase_order.is_job_work",
    since: "0050_job_work",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'purchase_order' and column_name = 'is_job_work'`,
  },
  {
    what: "job_card.ups",
    since: "0049_job_card_ups",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name = 'ups'`,
  },
  {
    // The trigger rather than the column: the columns without the trigger is
    // the dangerous half-state, because the close would be writable with no
    // fence on how old the PO has to be.
    what: "manual job close, fence and recompute",
    since: "0048_manual_job_close",
    sql: sql`select 1 from pg_trigger
             where tgname = 'po_item_manual_close_recompute_trg'`,
  },
  {
    what: "v_job_opening and working_minutes_between()",
    since: "0047_job_opening_discipline",
    sql: sql`select 1 from pg_proc where proname = 'working_minutes_between'`,
  },
  {
    // 0045 added this check; 0046 rewrote it to be null-safe. Checking that
    // the constraint EXISTS cannot tell the two apart, and the difference is
    // the whole of 0046 — so the check reads the constraint's own text.
    what: "material_batch_bundles_agree is null-safe",
    since: "0046_bundles_pair_null_safe",
    sql: sql`select 1 from pg_constraint
             where conname = 'material_batch_bundles_agree'
               and pg_get_constraintdef(oid) like '%IS NULL%'`,
  },
  {
    what: "job_card.paper_sheets_per_bundle",
    since: "0045_bundle_size_columns",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card'
               and column_name = 'paper_sheets_per_bundle'`,
  },
  {
    what: "the 'Bundle' paper_bundle option",
    since: "0044_manual_bundle_size",
    sql: sql`select 1 from pg_enum e
             join pg_type t on t.oid = e.enumtypid
             where t.typname = 'paper_bundle' and e.enumlabel = 'Bundle'`,
  },
  {
    what: "auto_close_pending_below",
    since: "0043_auto_close_small_residuals",
    sql: sql`select 1 from app_setting where key = 'auto_close_pending_below'`,
  },
  {
    what: "auto_close_pending_below_pct",
    since: "0065_auto_close_below_a_share",
    sql: sql`select 1 from app_setting where key = 'auto_close_pending_below_pct'`,
  },
  {
    what: "dispatch.dispatch_no",
    since: "0066_dispatch_note_not_challan",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'dispatch' and column_name = 'dispatch_no'`,
  },
  {
    // The point of 0066 is that the old name is gone, not merely that the new
    // one exists. A database carrying both would mean the rename half ran.
    what: "dispatch.challan_no gone",
    since: "0066_dispatch_note_not_challan",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'dispatch' and column_name = 'challan_no'`,
  },
  {
    what: "dispatch.busy_challan_no",
    since: "0066_dispatch_note_not_challan",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'dispatch' and column_name = 'busy_challan_no'`,
  },
  {
    what: "costing_sheet.hsl_coating",
    since: "0067_costing_hsl_and_primer",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'costing_sheet' and column_name = 'hsl_coating'`,
  },
  {
    what: "costing_sheet.primer",
    since: "0067_costing_hsl_and_primer",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'costing_sheet' and column_name = 'primer'`,
  },
  {
    // The TYPE is the point, not the column — paper_qty existed before 0068 as
    // an integer, and an integer column rounds a fraction rather than refusing
    // it. A database still on integer would silently turn 2.5 reams into 3.
    what: "job_card.paper_qty takes a fraction",
    since: "0068_half_paper_units",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card' and column_name = 'paper_qty'
               and data_type = 'numeric'`,
  },
  {
    what: "press_run.paper_qty takes a fraction",
    since: "0068_half_paper_units",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'press_run' and column_name = 'paper_qty'
               and data_type = 'numeric'`,
  },

  /* ------------------------------------------------------------------ */
  /* EE — the quotation document, 0069 and 0070.                          */
  /* ------------------------------------------------------------------ */
  {
    what: "quotation_status has a Draft",
    since: "0069_quotation_status_draft",
    sql: sql`select 1 from pg_enum e
             join pg_type t on t.oid = e.enumtypid
             where t.typname = 'quotation_status' and e.enumlabel = 'Draft'`,
  },
  {
    /*
     * The one that matters most on this table. A draft must be able to sit
     * with no number, or starting one burns a QT number and abandoning it
     * leaves a gap in an outgoing document series.
     */
    what: "quotation.quote_no may be empty on a draft",
    since: "0070_the_quotation_document",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'quotation' and column_name = 'quote_no'
               and is_nullable = 'YES'`,
  },
  {
    what: "quotation.enquiry_id is optional",
    since: "0070_the_quotation_document",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'quotation' and column_name = 'enquiry_id'
               and is_nullable = 'YES'`,
  },
  {
    what: "quotation.issued_at",
    since: "0070_the_quotation_document",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'quotation' and column_name = 'issued_at'`,
  },
  {
    what: "quotation.client_id",
    since: "0070_the_quotation_document",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'quotation' and column_name = 'client_id'`,
  },
  {
    what: "quotation.rate_per_unit gone",
    since: "0070_the_quotation_document",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'quotation' and column_name = 'rate_per_unit'`,
  },
  {
    what: "quotation_item",
    since: "0070_the_quotation_document",
    expect: "selectable",
    sql: sql`select id, quotation_id, line_no, item_name, specifications
             from quotation_item limit 0`,
  },
  {
    what: "quotation_item_qty",
    since: "0070_the_quotation_document",
    expect: "selectable",
    sql: sql`select id, quotation_item_id, qty, rate_per_unit
             from quotation_item_qty limit 0`,
  },
  {
    what: "an issued quotation must name a client",
    since: "0070_the_quotation_document",
    sql: sql`select 1 from pg_constraint
             where conname = 'quotation_issued_needs_client'`,
  },

  /* ------------------------------------------------------------------ */
  /* The challan register, 0071.                                          */
  /* ------------------------------------------------------------------ */
  {
    what: "challan",
    since: "0071_the_challan_register",
    expect: "selectable",
    sql: sql`select id, challan_no, challan_date, kind, origin, party_name,
                    vehicle_no, eway_bill_no, job_work_out_id, job_work_in_return_id
             from challan limit 0`,
  },
  {
    what: "challan_item",
    since: "0071_the_challan_register",
    expect: "selectable",
    sql: sql`select id, challan_id, line_no, description, qty, unit
             from challan_item limit 0`,
  },
  {
    what: "a challan belongs to at most one movement",
    since: "0071_the_challan_register",
    sql: sql`select 1 from pg_constraint
             where conname = 'challan_one_movement_at_most'`,
  },
  {
    /*
     * The columns 0071 deliberately did NOT drop. The first draft removed
     * job_work_out.challan_no and failed: v_job_work_outstanding reads it. If
     * somebody later drops it without rebuilding that view, this says so before
     * the Sent Outside register breaks in front of anybody.
     */
    what: "job_work_out.challan_no (v_job_work_outstanding reads it)",
    since: "0071_the_challan_register",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_work_out' and column_name = 'challan_no'`,
  },
  {
    what: "the DATA_ENTRY_FULL role",
    since: "0042_data_entry_full_role",
    sql: sql`select 1 from pg_enum e
             join pg_type t on t.oid = e.enumtypid
             where t.typname = 'user_role' and e.enumlabel = 'DATA_ENTRY_FULL'`,
  },
  {
    what: "design_approval_event",
    since: "0057_artwork_approval_events",
    sql: sql`select 1 from information_schema.tables
             where table_name = 'design_approval_event'`,
  },
  {
    // The enum value, not the table. A design can be held only if Postgres
    // knows the word, and ALTER TYPE is the half of 0057 that a partly applied
    // migration is most likely to have skipped.
    what: "approval_status includes 'On Hold'",
    since: "0057_artwork_approval_events",
    sql: sql`select 1 from pg_type t
             join pg_enum e on e.enumtypid = t.oid
             where t.typname = 'approval_status' and e.enumlabel = 'On Hold'`,
  },
  {
    what: "tooling.ordered_date and received_date",
    since: "0058_job_kitting_ordered_received",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'tooling' and column_name = 'received_date'`,
  },
  {
    // The column the whole register used to be built around. Checked
    // separately from pantone_no because this is the one every screen, the
    // job card and the printed sheet used to read.
    //
    // This REPLACES the 0023 entry that asked whether `location` was nullable.
    // Two entries about one column, one wanting it present and one wanting it
    // gone, is a list that cannot be satisfied; 0023 made it optional and 0058
    // took it away, so the later fact is the only one a database can meet.
    what: "tooling.location is gone",
    since: "0058_job_kitting_ordered_received",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'tooling' and column_name = 'location'`,
  },
  /* ------------------------------------------------------------------------ */
  /* 0059 — work sent outside (P17). ADDS ONLY, so every entry here is          */
  /* 'present'. Four of them, because the feature is useless with any one       */
  /* missing and the endpoint should say which.                                 */
  /* ------------------------------------------------------------------------ */
  {
    what: "the vendor master",
    since: "0059_job_work_out",
    sql: sql`select 1 from information_schema.tables where table_name = 'vendor'`,
  },
  {
    what: "job_work_out and job_work_receipt",
    since: "0059_job_work_out",
    sql: sql`select 1 from information_schema.tables
             where table_name in ('job_work_out', 'job_work_receipt')
             group by 1 = 1 having count(*) = 2`,
  },
  {
    // The register's whole arithmetic lives in this view — received, balance,
    // days out, overdue. Checked as 'selectable' rather than 'present' because
    // an empty register is the normal state of a new installation, and a row
    // count would report a healthy database as broken on its first day.
    //
    // `where false` rather than a row limit, which the suite enforces (and
    // enforces by reading THIS FILE as text, so naming the banned shape in a
    // `//` comment trips it — only `*` prose lines are exempt). The point is to
    // ask Postgres whether it can RESOLVE these columns; a probe that returns
    // rows is asking about the data instead.
    what: "v_job_work_outstanding",
    since: "0059_job_work_out",
    expect: "selectable",
    sql: sql`select id, balance_qty, days_out, is_overdue, is_closed
             from v_job_work_outstanding where false`,
  },
  {
    // The trigger is the only thing stopping a return dated before the sending,
    // because the two timestamps live in different tables and a CHECK cannot
    // reach across a foreign key. Without it the register would accept material
    // coming back before it left, which is the one impossibility it must refuse.
    what: "the job_work_receipt_after_sent trigger",
    since: "0059_job_work_out",
    sql: sql`select 1 from pg_trigger
             where tgname = 'job_work_receipt_after_sent_trg'
               and not tgisinternal`,
  },
  {
    // P18. The chase history. Without it the register renders, because every
    // chase column in the view comes through a LEFT JOIN and degrades to zero —
    // which is the worst failure available: a screen that says "never chased"
    // about everything and looks like it is working.
    what: "job_work_followup",
    since: "0060_job_work_followup",
    sql: sql`select 1 from information_schema.tables
             where table_name = 'job_work_followup'`,
  },
  {
    // The columns the chase list and the dashboard tile read. Named one by one
    // for the reason the 0059 entry above gives: this asks Postgres whether it
    // can RESOLVE them, so a view rebuilt from an older definition is caught.
    what: "the chase columns on v_job_work_outstanding",
    since: "0060_job_work_followup",
    expect: "selectable",
    sql: sql`select needs_chase, effective_due, days_late, chases, promises,
                    last_chased_at, last_promised_back
             from v_job_work_outstanding where false`,
  },
  {
    // Append-only. A follow-up records that a conversation happened and there
    // is no quantity in it to mistype, so unlike a receipt it is never voided —
    // the trigger is what makes that true rather than merely intended.
    what: "the job_work_followup append-only trigger",
    since: "0060_job_work_followup",
    sql: sql`select 1 from pg_trigger
             where tgname = 'job_work_followup_append_only_trg'
               and not tgisinternal`,
  },
  {
    // Same reasoning as job_work_receipt_after_sent: a cross-table rule a CHECK
    // cannot express. Without it the register would accept a phone call made
    // before the material left the building.
    what: "the job_work_followup_after_sent trigger",
    since: "0060_job_work_followup",
    sql: sql`select 1 from pg_trigger
             where tgname = 'job_work_followup_after_sent_trg'
               and not tgisinternal`,
  },
  {
    // The chase window. Its absence is not fatal — app_setting_int() falls back
    // to the same 7 the TypeScript accessor does — but it would silently remove
    // ADMIN's ability to change the figure, which is the whole reason it is a
    // setting and not a constant.
    what: "the job_work_chase_after_days setting",
    since: "0060_job_work_followup",
    sql: sql`select 1 from app_setting
             where key = 'job_work_chase_after_days' and deleted_at is null`,
  },
  {
    // 0062. The flag this replaced was checked here until Utkarsh chose a
    // separate master over a tick on the client record. Inverted rather than
    // deleted, for the reason the Pantone entry was: a database that still has
    // the column is a database 0062 did not finish, and the party screen would
    // be reading a table that does not exist.
    what: "client.does_job_work is gone",
    since: "0062_job_work_party_and_processes",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'client' and column_name = 'does_job_work'`,
  },
  {
    what: "job_work_party",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from information_schema.tables
             where table_name = 'job_work_party'`,
  },
  {
    // Many processes per consignment, which replaced job_work_in.stage_code.
    what: "job_work_in_process",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from information_schema.tables
             where table_name = 'job_work_in_process'`,
  },
  {
    what: "job_work_in.party_id",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_work_in' and column_name = 'party_id'`,
  },
  {
    // The single process column. Its presence beside the process table would be
    // two answers to one question.
    what: "job_work_in.stage_code is gone",
    since: "0062_job_work_party_and_processes",
    expect: "absent",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_work_in' and column_name = 'stage_code'`,
  },
  {
    // A job card may cover a consignment (0062). Without this column the
    // register's card count is always zero and nothing says why.
    what: "job_card_item.job_work_in_id",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_card_item' and column_name = 'job_work_in_id'`,
  },
  {
    // The CHECK that keeps the two anchors mutually exclusive. Without it a
    // card line can point at nothing, which prints as a blank row on the sheet
    // the floor works from.
    what: "the job_card_item one-anchor rule",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from pg_constraint where conname = 'job_card_item_one_anchor'`,
  },
  {
    // CARD ONLY, NO STAGES — Utkarsh's choice. Checked as a POSITIVE
    // expectation, not left implicit: if somebody later makes this nullable to
    // put consignments on the stage board, the probe says so, because
    // v_po_item_status and the four views behind it assume every stage event
    // has a PO item.
    what: "stage_event.po_item_id is still NOT NULL",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'stage_event' and column_name = 'po_item_id'
               and is_nullable = 'NO'`,
  },
  {
    what: "job_work_in and its returns",
    since: "0061_job_work_in",
    sql: sql`select 1 from information_schema.tables
             where table_name in ('job_work_in', 'job_work_in_return')
             group by 1 = 1 having count(*) = 2`,
  },
  {
    what: "job_work_party_followup",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from information_schema.tables
             where table_name = 'job_work_party_followup'`,
  },
  {
    // Named one by one so a view rebuilt from an older definition is caught.
    // `where false` rather than a row limit, which this file's own test bans.
    what: "v_job_work_in_status",
    since: "0061_job_work_in",
    expect: "selectable",
    sql: sql`select id, balance_qty, is_complete, days_in, is_late_back,
                    needs_billing, payment_due_on, days_past_terms, payment_overdue,
                    party_id, party_name, processes, process_count, job_cards
             from v_job_work_in_status where false`,
  },
  {
    // The accountant's screen is this view. Without it that page is the only
    // one in the system with nothing to fall back on.
    what: "v_job_work_party_dues",
    since: "0061_job_work_in",
    expect: "selectable",
    sql: sql`select party_id, party_name, is_active, unbilled_jobs, unpaid_bills,
                    overdue_bills, worst_days_past_terms, needs_payment_chase,
                    last_chased_at
             from v_job_work_party_dues where false`,
  },
  {
    // Append-only. A payment chase records that a conversation happened and
    // carries no quantity, so unlike a return it is never voided.
    what: "the job_work_party_followup append-only trigger",
    since: "0062_job_work_party_and_processes",
    sql: sql`select 1 from pg_trigger
             where tgname = 'job_work_party_followup_append_only_trg'
               and not tgisinternal`,
  },
  {
    // Cross-table rule a CHECK cannot express: material cannot go back before
    // it arrived.
    what: "the job_work_in_return_after_received trigger",
    since: "0061_job_work_in",
    sql: sql`select 1 from pg_trigger
             where tgname = 'job_work_in_return_after_received_trg'
               and not tgisinternal`,
  },
  {
    what: "the payment_chase_after_days setting",
    since: "0061_job_work_in",
    sql: sql`select 1 from app_setting
             where key = 'payment_chase_after_days' and deleted_at is null`,
  },
  {
    // Seed data, checked for the same reason as BINDING above: a database
    // missing these renders a stage list that is quietly three short.
    what: "the three finishing stages",
    since: "0041_three_finishing_stages",
    sql: sql`select 1 from stage
             where code in ('HYBRID_UV', 'EMBOSSING', 'EMBOSS_DIE_CUT')
             group by 1 = 1 having count(*) = 3`,
  },
  /* ------------------------------------------------------------------ */
  /* Permissions an administrator can change, 0072.                       */
  /* ------------------------------------------------------------------ */
  {
    what: "role_permission",
    since: "0072_permissions_you_can_edit",
    expect: "selectable",
    sql: sql`select id, role, resource, access from role_permission limit 0`,
  },
  {
    what: "ADMIN cannot lose the admin screen",
    since: "0072_permissions_you_can_edit",
    sql: sql`select 1 from pg_constraint
             where conname = 'role_permission_admin_keeps_admin'`,
  },
  {
    what: "one live permission per role and resource",
    since: "0072_permissions_you_can_edit",
    sql: sql`select 1 from pg_indexes
             where indexname = 'role_permission_role_resource_key'`,
  },


  /* ----------------------------------------------------------------------- */
  /* 0073-0075 — a job-work process says WHICH kind                           */
  /* ----------------------------------------------------------------------- */
  {
    what: "stage PAPER_CUTTING",
    since: "0073_paper_cutting_and_process_kinds",
    sql: sql`select 1 from stage where code = 'PAPER_CUTTING'`,
  },
  {
    what: "fabrication option PAPER_CUTTING",
    since: "0073_paper_cutting_and_process_kinds",
    sql: sql`select 1 from fabrication_option where code = 'PAPER_CUTTING'`,
  },
  {
    // Silver lamination offered only Wet and Thermal until 1 Jan 2027.
    what: "silver lamination has a Normal",
    since: "0073_paper_cutting_and_process_kinds",
    sql: sql`select 1 from fabrication_option_value v
              join fabrication_option o on o.id = v.option_id
             where o.code = 'SILVER_LAMINATION' and v.value = 'Normal'`,
  },
  {
    what: "job_work_in_process.fabrication_option_id",
    since: "0073_paper_cutting_and_process_kinds",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_work_in_process'
               and column_name = 'fabrication_option_id'`,
  },
  {
    what: "job_work_in_process.fabrication_value_id",
    since: "0073_paper_cutting_and_process_kinds",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'job_work_in_process'
               and column_name = 'fabrication_value_id'`,
  },
  {
    // NULLS NOT DISTINCT, so two kindless rows at one stage still collide while
    // matt and gloss coexist. Without it the nullable column is a duplicate gap.
    what: "job_work_in_process_key treats nulls as equal",
    since: "0073_paper_cutting_and_process_kinds",
    sql: sql`select 1 from pg_index i
              join pg_class c on c.oid = i.indexrelid
             where c.relname = 'job_work_in_process_key'
               and i.indnullsnotdistinct`,
  },
  {
    what: "fabrication_option.stage_code",
    since: "0074_fabrication_knows_its_stage",
    sql: sql`select 1 from information_schema.columns
             where table_name = 'fabrication_option' and column_name = 'stage_code'`,
  },
  {
    // The mapping itself: without it the picker offers nothing at all, since it
    // only offers options whose work the floor has a stage for.
    what: "the vocabulary is mapped to floor stages",
    since: "0074_fabrication_knows_its_stage",
    sql: sql`select 1 from fabrication_option
             where stage_code is not null
             having count(*) >= 12`,
  },
  {
    // 0075. The register aggregated the stage name, so a consignment for matt
    // lamination printed a bare "Lamination" on the sheet the floor works from.
    what: "v_job_work_in_status reads the vocabulary",
    since: "0075_the_register_says_which_process",
    sql: sql`select 1 where pg_get_viewdef('v_job_work_in_status'::regclass, true)
                            like '%fabrication_option%'`,
  },

];

/**
 * Runs every expectation and returns the ones the database does not meet.
 *
 * `run` is a seam for the tests: pass a transaction's `execute` and the whole
 * list can be run against a scratch schema. Production calls it with no
 * argument and gets the real connection.
 */
export async function checkSchema(
  run: (query: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> = (query) =>
    db.execute(query),
) {
  const missing: { what: string; since: string }[] = [];

  for (const check of SCHEMA_EXPECTATIONS) {
    const expected = check.expect ?? "present";
    try {
      const result = await run(check.sql);
      // 'selectable' is already answered by having got this far: the query
      // named its columns and Postgres resolved them. Row count is not part of
      // the claim, so it is deliberately not looked at.
      if (expected === "selectable") continue;
      const found = result.rows.length > 0;
      if (found !== (expected === "present")) {
        missing.push({ what: check.what, since: check.since });
      }
    } catch {
      missing.push({ what: check.what, since: check.since });
    }
  }

  return missing;
}
