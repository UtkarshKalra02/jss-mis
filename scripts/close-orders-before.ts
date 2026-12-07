/**
 * Takes pre-cutover PO items out of the live system by cancelling them — and
 * puts them back, when the cutover date turns out to have been wrong.
 *
 *   npx tsx scripts/close-orders-before.ts 2026-09-28                  dry run, dormant only
 *   npx tsx scripts/close-orders-before.ts 2026-09-28 --mode=all       dry run, everything
 *   npx tsx scripts/close-orders-before.ts 2026-09-28 --mode=all --apply
 *   npx tsx scripts/close-orders-before.ts 2026-09-28 --reinstate      dry run, undo
 *   npx tsx scripts/close-orders-before.ts 2026-09-28 --reinstate --apply
 *
 * The cutover date is one argument and it means the same thing in both
 * directions — items BEFORE it are cancellable, items ON OR AFTER it must be
 * live. `--reinstate` reads it the second way and puts back anything cancelled
 * on the wrong side of it, which is what a moved boundary needs. The first run
 * of this script used 29 Sep and so cancelled 40 items dated 28 Sep; the
 * boundary then moved to 28 Sep, and `--reinstate` is how those came back
 * rather than by hand on forty screens.
 *
 *   DOTENV_CONFIG_PATH=.env.production.local npx tsx scripts/close-orders-before.ts 2026-09-29
 *
 * DRY RUN IS THE DEFAULT. `--apply` is the only way past it.
 *
 * WHY THIS CANCELS RATHER THAN CLOSES
 *
 * The instruction was "close all orders before 29 Sept". `po_item.status`
 * cannot be set to Closed, and this is not a limitation to work around — it is
 * decision B5 and migration 0006 working:
 *
 *   v_new := CASE WHEN v_dispatched >= v_ordered THEN 'Closed' ELSE 'Open' END;
 *
 * Status is a pure function of dispatched against ordered. A BEFORE UPDATE
 * trigger refuses any other writer outright, and even with the key held open,
 * the AFTER triggers and the nightly recompute at /api/cron/recompute-po-status
 * would compute every item with pending left back to Open — writing an
 * audit_log row per item as SYSTEM while doing it. A "close" of an item that
 * still owes would be undone by morning and leave a trail of phantom status
 * changes behind it.
 *
 * `Cancelled` is the one status the recompute respects (0006 returns early on
 * it), which makes it the only verb in this system that actually takes a live
 * item out of the picture and keeps it out. Cancelled items are excluded from
 * the reconciliation pass by `listItemsForIndex`, and they carry their status
 * on every screen that shows them, so nothing reads as live when it is not.
 *
 * IT IS REVERSIBLE. Reinstating is `setPoItemCancelledAction` with cancel
 * false: status back to Open, then recomputed so a fully-dispatched item lands
 * at Closed rather than being guessed at. Nothing here is a one-way door.
 *
 * THE TWO MODES
 *
 *   dormant  Items where no work has started — current stage PO_RECEIVED (or
 *            none) and no job card. Paperwork only. This is the default.
 *   all      Every open pre-cutover item, including ones on the presses.
 *
 * `all` is what a strict reading of the instruction asks for. What it costs is
 * that an item physically running disappears from Stage Update, the planning
 * board and Dispatch, so the floor keeps working on a job the system says was
 * cancelled. The report prints that set separately, by stage, before writing
 * anything.
 */
import { config } from "dotenv";

config({ path: process.env.DOTENV_CONFIG_PATH ?? ".env.local" });

/* See scripts/import-materials.ts: .env.production.local holds only the two
 * connection strings (DEPLOYMENT.md §2), and src/lib/env.ts wants
 * AUTH_SECRET before src/db will load. No session is signed by this process. */
process.env.AUTH_SECRET ??= "unused-by-close-script";

type DbModule = typeof import("../src/db");
type SchemaModule = typeof import("../src/db/schema");
type AuditModule = typeof import("../src/db/audit");
type StatusModule = typeof import("../src/db/po-status");

const CUTOVER = process.argv[2];
const APPLY = process.argv.includes("--apply");
const MODE = process.argv.includes("--mode=all") ? "all" : "dormant";
const REINSTATE = process.argv.includes("--reinstate");

if (!CUTOVER || !/^\d{4}-\d{2}-\d{2}$/.test(CUTOVER)) {
  console.error(
    "Pass the cutover date as YYYY-MM-DD. Items on orders dated BEFORE it are cancelled.\n" +
      "  npx tsx scripts/close-orders-before.ts 2026-09-29",
  );
  process.exit(1);
}

type Row = {
  id: string;
  item_code: string;
  item_name: string;
  client: string;
  po_internal_no: string;
  po_date: string;
  committed_date: string | null;
  stage: string | null;
  ordered_qty: number;
  pending_qty: number;
  job_cards: number;
};

async function main() {
  const { db } = (await import("../src/db")) as DbModule;
  const { poItem } = (await import("../src/db/schema")) as SchemaModule;
  const { SYSTEM_ACTOR, auditedUpdate } = (await import("../src/db/audit")) as AuditModule;
  const { withStatusWrite, recomputeForPoItem } = (await import("../src/db/po-status")) as StatusModule;
  const { sql } = await import("drizzle-orm");

  /* ---------------------------------------------------------------------- */
  /* --reinstate: put back what a wrong boundary took out                    */
  /* ---------------------------------------------------------------------- */

  if (REINSTATE) {
    const back = (
      await db.execute(sql`
        select i.po_item_id as id, i.item_code, i.client_name as client,
               i.item_name, po.po_date, i.ordered_qty, i.dispatched_qty
        from v_po_item_status i
        join purchase_order po on po.id = i.purchase_order_id
        where po.po_date >= ${CUTOVER} and i.status = 'Cancelled'
        order by po.po_date, i.item_code`)
    ).rows as (Row & { dispatched_qty: number })[];

    console.log(APPLY ? "APPLYING — this writes.\n" : "DRY RUN — nothing is written.\n");
    console.log(`Cutover   : ${CUTOVER}  (items ON OR AFTER this must be live)`);
    console.log(`Reinstating: ${back.length} cancelled items that sit on or after it\n`);

    for (const r of back.slice(0, 20)) {
      console.log(
        `  ${r.item_code.padEnd(14)} ${r.po_date}  ${r.client.slice(0, 20).padEnd(22)}` +
          `${r.item_name.slice(0, 32).padEnd(34)} ord ${String(r.ordered_qty).padStart(8)}`,
      );
    }
    if (back.length > 20) console.log(`  … and ${back.length - 20} more`);

    if (!APPLY) {
      console.log(`\nNothing was written. Re-run with --apply to reinstate ${back.length} items.`);
      return;
    }

    /* Open first, then recompute — never assume Open is the answer. An item
     * that was fully dispatched before being cancelled belongs at Closed, and
     * guessing would leave it saying Open with nothing left to deliver. Same
     * reasoning as setPoItemCancelledAction. */
    const n = await db.transaction(async (tx) => {
      let written = 0;
      await withStatusWrite(tx, async () => {
        for (const r of back) {
          await auditedUpdate(SYSTEM_ACTOR, poItem, r.id, { status: "Open" }, tx);
          written += 1;
        }
      });
      for (const r of back) await recomputeForPoItem(r.id, tx);
      return written;
    });

    const [left] = (
      await db.execute(sql`
        select count(*)::int as cancelled_left
        from v_po_item_status i
        join purchase_order po on po.id = i.purchase_order_id
        where po.po_date >= ${CUTOVER} and i.status = 'Cancelled'`)
    ).rows as { cancelled_left: number }[];

    console.log(`\nReinstated ${n} items, then recomputed each one's status from its quantities.`);
    console.log(`Cancelled items on or after ${CUTOVER} remaining: ${left?.cancelled_left ?? "?"}`);
    return;
  }

  const result = await db.execute(sql`
    select i.po_item_id        as id,
           i.item_code,
           i.item_name,
           i.client_name       as client,
           i.po_internal_no,
           po.po_date,
           i.committed_date,
           i.current_stage     as stage,
           i.ordered_qty,
           i.pending_qty,
           (select count(*)::int from job_card_item jci
             where jci.po_item_id = i.po_item_id and jci.deleted_at is null) as job_cards
    from v_po_item_status i
    join purchase_order po on po.id = i.purchase_order_id
    where po.po_date < ${CUTOVER}
      and i.status = 'Open'
    order by po.po_date, i.item_code`);

  const rows = ((result as unknown as { rows?: Row[] }).rows ?? []) as Row[];

  const started = rows.filter(
    (r) => r.job_cards > 0 || (r.stage !== null && r.stage !== "PO_RECEIVED"),
  );
  const dormant = rows.filter(
    (r) => r.job_cards === 0 && (r.stage === null || r.stage === "PO_RECEIVED"),
  );

  const target = MODE === "all" ? rows : dormant;
  const sum = (rs: Row[], k: "ordered_qty" | "pending_qty") =>
    rs.reduce((n, r) => n + Number(r[k] ?? 0), 0);

  console.log(APPLY ? "APPLYING — this writes.\n" : "DRY RUN — nothing is written.\n");
  console.log(`Cutover : ${CUTOVER}  (orders dated before this)`);
  console.log(`Mode    : ${MODE}\n`);
  console.log(`Open pre-cutover items     : ${rows.length}  (pending ${sum(rows, "pending_qty")})`);
  console.log(
    `  no work started (dormant): ${dormant.length}  (pending ${sum(dormant, "pending_qty")})`,
  );
  console.log(
    `  work started on the floor: ${started.length}  (pending ${sum(started, "pending_qty")})`,
  );
  console.log(`\nWill cancel : ${target.length} items, ${sum(target, "pending_qty")} pending\n`);

  if (started.length > 0) {
    const byStage = new Map<string, { items: number; pending: number }>();
    for (const r of started) {
      const k = r.stage ?? "(none)";
      const e = byStage.get(k) ?? { items: 0, pending: 0 };
      e.items += 1;
      e.pending += Number(r.pending_qty ?? 0);
      byStage.set(k, e);
    }
    const verb = MODE === "all" ? "WILL BE CANCELLED" : "are left alone";
    console.log(`Items with work started — these ${verb}:`);
    for (const [stage, e] of byStage) {
      console.log(`  ${stage.padEnd(14)} ${String(e.items).padStart(4)} items  ${e.pending} pending`);
    }
    if (MODE === "all") {
      console.log(
        "\n  These disappear from Stage Update, the planning board and Dispatch.\n" +
          "  The floor will be running jobs the system says were cancelled.",
      );
    }
    console.log("");
  }

  console.log("First 20 to be cancelled:");
  for (const r of target.slice(0, 20)) {
    console.log(
      `  ${r.item_code.padEnd(14)} ${r.client.slice(0, 20).padEnd(22)} ` +
        `${r.item_name.slice(0, 32).padEnd(34)} ` +
        `ord ${String(r.ordered_qty).padStart(8)} pend ${String(r.pending_qty).padStart(8)} ` +
        `${r.stage ?? "-"}`,
    );
  }
  if (target.length > 20) console.log(`  … and ${target.length - 20} more`);

  if (!APPLY) {
    console.log(
      `\nNothing was written. Re-run with --apply to cancel ${target.length} items` +
        `${MODE === "dormant" ? " (add --mode=all to include the ones on the floor)" : ""}.`,
    );
    return;
  }

  /* One transaction, through the audit wrapper, with the status lock held —
   * the same path as the Cancel button (F6), so these are logged exactly like
   * a cancellation somebody made on screen. */
  const n = await db.transaction(async (tx) =>
    withStatusWrite(tx, async () => {
      let written = 0;
      for (const r of target) {
        await auditedUpdate(SYSTEM_ACTOR, poItem, r.id, { status: "Cancelled" }, tx);
        written += 1;
      }
      return written;
    }),
  );

  const [left] = (
    await db.execute(sql`
      select count(*)::int as open_left
      from v_po_item_status i
      join purchase_order po on po.id = i.purchase_order_id
      where po.po_date < ${CUTOVER} and i.status = 'Open'`)
  ).rows as { open_left: number }[];

  console.log(`\nCancelled ${n} items.`);
  console.log(`Open pre-cutover items remaining: ${left?.open_left ?? "?"}`);
  console.log(
    "\nReversible: the Cancel control on each item's page reinstates it, which sets" +
      "\nOpen and then recomputes, so a fully-dispatched item lands at Closed.",
  );
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
