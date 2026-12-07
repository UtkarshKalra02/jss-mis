/**
 * Brings every batch in the store to zero, so the shelf can be counted and
 * re-entered as a real opening balance.
 *
 *   npx tsx scripts/reset-store-stock.ts                 dry run — reports, writes NOTHING
 *   npx tsx scripts/reset-store-stock.ts --apply         writes, in one transaction
 *
 *   DOTENV_CONFIG_PATH=.env.production.local npx tsx scripts/reset-store-stock.ts
 *
 * DRY RUN IS THE DEFAULT and `--apply` is the only way past it, for the same
 * reason as migrate-tooling.ts: this runs once against live data.
 *
 * WHY THIS AND NOT A DELETE
 *
 * The store's design is that nothing stores a stock figure — `remaining` per
 * batch and `closing_stock` per material are computed by replaying the ledger
 * (P1, non-negotiable 2). So the honest way to zero the store is to write the
 * ledger rows that zero it: ONE adjustment per batch that still holds stock,
 * of minus whatever it holds, reason "Count correction".
 *
 * Nothing is deleted. The material master, the categories and types, the 57
 * GRNs, the batches, and every issue and adjustment ever recorded all stay
 * exactly where they are, and so do `design.material_id` and
 * `job_card.material_id`. What changes is one number per batch, and it changes
 * the way every other correction in this system changes a number — by adding
 * a row with a reason and a name on it, never by editing a count.
 *
 * Deleting the materials was the instruction this replaces. It would have
 * thrown away the one part of the store that is correct — the 426 SKUs and the
 * factory's own SKU scheme — in order to fix the part that is wrong, which is
 * the quantities. The database would also have refused it: `design` and
 * `job_card` both reference `material.id` and foreign keys are enforced
 * (non-negotiable 4), and non-negotiable 7 is soft delete only.
 *
 * WHAT MAKES THIS SAFE TO RUN
 *
 * The export. `scripts/export-store.ts` writes the master, the batches, the
 * GRNs and both ledger tabs to one .xlsx and refuses to finish if the stock it
 * exports disagrees with the ledger it exports. Run that first, open the file,
 * and keep it. This script names it in every remark it writes, so a row's own
 * remark says where its pre-reset figure can be read.
 *
 * AFTER THIS RUNS the store reads zero everywhere, every material reports
 * "Order now", and the job card's paper picker has nothing to offer — which is
 * correct, because at that moment the system genuinely does not know what is
 * on the shelf. It stays that way until the counted stock is received.
 */
import { config } from "dotenv";

config({ path: process.env.DOTENV_CONFIG_PATH ?? ".env.local" });

/*
 * src/lib/env.ts insists on AUTH_SECRET before src/db will load, and
 * .env.production.local deliberately holds only the two connection strings
 * (DEPLOYMENT.md §2). No session is ever signed by this process.
 */
process.env.AUTH_SECRET ??= "unused-by-reset-script";

type DbModule = typeof import("../src/db");
type SchemaModule = typeof import("../src/db/schema");
type ViewsModule = typeof import("../src/db/views");
type AuditModule = typeof import("../src/db/audit");
type NumberingModule = typeof import("../src/lib/numbering");

const APPLY = process.argv.includes("--apply");

/** Named in every remark, so a row says where its own history can be read. */
const EXPORT_REF = process.env.STORE_EXPORT ?? "data/store-export-2026-10-05.xlsx";

async function main() {
  const { db } = (await import("../src/db")) as DbModule;
  const schema = (await import("../src/db/schema")) as SchemaModule;
  const views = (await import("../src/db/views")) as ViewsModule;
  const { SYSTEM_ACTOR, auditedInsert } = (await import("../src/db/audit")) as AuditModule;
  const { allocateNumber, todayIST } = (await import("../src/lib/numbering")) as NumberingModule;
  const { asc, eq, ne, sql } = await import("drizzle-orm");

  const { material, materialAdjustment, materialCategory } = schema;
  const { vMaterialBatchStock, vMaterialStock } = views;

  const today = todayIST();

  /* ---------------------------------------------------------------------- */
  /* What holds stock right now                                            */
  /* ---------------------------------------------------------------------- */

  const open = await db
    .select({
      batchId: vMaterialBatchStock.batchId,
      batchNo: vMaterialBatchStock.batchNo,
      remaining: vMaterialBatchStock.qtyRemaining,
      sku: material.sku,
      name: material.name,
      unit: material.unit,
      category: materialCategory.name,
    })
    .from(vMaterialBatchStock)
    .innerJoin(material, eq(material.id, vMaterialBatchStock.materialId))
    .innerJoin(materialCategory, eq(materialCategory.id, material.categoryId))
    .where(ne(vMaterialBatchStock.qtyRemaining, "0"))
    .orderBy(asc(materialCategory.name), asc(material.sku));

  /* Paper is called out separately only because it is half the store and the
   * instruction named it; it is reset by exactly the same rule. */
  const paper = open.filter((b) => b.category.toLowerCase().includes("paper"));
  const other = open.filter((b) => !b.category.toLowerCase().includes("paper"));
  const num = (v: unknown) => Number(v ?? 0);

  const materialsAffected = new Set(open.map((b) => b.sku)).size;

  console.log(APPLY ? "APPLYING — this writes.\n" : "DRY RUN — nothing is written.\n");
  console.log(`Export of record : ${EXPORT_REF}`);
  console.log(`Adjustment date  : ${today} (IST)\n`);
  console.log(`Batches holding stock : ${open.length}`);
  console.log(`  of which Paper      : ${paper.length}`);
  console.log(`  everything else     : ${other.length}`);
  console.log(`Materials affected    : ${materialsAffected}`);
  console.log(
    `Adjustment rows to write : ${open.length}` +
      ` (one per batch, of minus its remaining)\n`,
  );

  const byCategory = new Map<string, { batches: number; qty: number }>();
  for (const b of open) {
    const e = byCategory.get(b.category) ?? { batches: 0, qty: 0 };
    e.batches += 1;
    e.qty += num(b.remaining);
    byCategory.set(b.category, e);
  }
  console.log("By category (quantities are in mixed units — a checksum, not a total):");
  for (const [cat, e] of [...byCategory.entries()].sort((a, b) => b[1].qty - a[1].qty)) {
    console.log(`  ${cat.padEnd(14)} ${String(e.batches).padStart(5)} batches  ${e.qty.toFixed(2)}`);
  }

  console.log("\nLargest 15 batches to be zeroed:");
  for (const b of [...open].sort((a, b) => num(b.remaining) - num(a.remaining)).slice(0, 15)) {
    console.log(
      `  ${b.sku.padEnd(13)} ${b.name.slice(0, 42).padEnd(44)} ` +
        `${num(b.remaining).toFixed(2).padStart(11)} ${b.unit}  ${b.batchNo}`,
    );
  }

  if (!APPLY) {
    console.log(
      `\nNothing was written. Re-run with --apply to write ${open.length} adjustment rows.`,
    );
    console.log("Before you do: run scripts/export-store.ts and open the file.");
    return;
  }

  /* ---------------------------------------------------------------------- */
  /* Apply — one transaction, through the audit wrapper (non-negotiable 3)  */
  /* ---------------------------------------------------------------------- */

  const written = await db.transaction(async (tx) => {
    let n = 0;
    for (const b of open) {
      const qty = -num(b.remaining);
      const adjustmentNo = await allocateNumber(tx, "MA", today);

      await auditedInsert(
        SYSTEM_ACTOR,
        materialAdjustment,
        {
          adjustmentNo,
          batchId: b.batchId,
          adjustedOn: today,
          qty: qty.toFixed(2),
          reason: "Count correction" as const,
          remarks:
            `Opening-balance reset before physical count. ` +
            `Pre-reset remaining ${num(b.remaining).toFixed(2)} ${b.unit}. ` +
            `Full pre-reset store exported to ${EXPORT_REF}.`,
        },
        tx,
      );
      n += 1;
    }

    /* The check, inside the transaction, so a reset that did not reset rolls
     * back rather than being reported as done. */
    const [left] = (
      await tx.execute(
        sql`select coalesce(sum(qty_remaining), 0)::numeric as remaining
            from v_material_batch_stock where qty_remaining <> 0`,
      )
    ).rows as { remaining: string }[];

    if (!left || Math.abs(Number(left.remaining)) > 0.001) {
      throw new Error(
        `After writing ${n} adjustments the store still holds ${left?.remaining ?? "?"}. ` +
          `Rolling back — nothing has changed.`,
      );
    }

    return n;
  });

  const [check] = (
    await db
      .select({ closing: sql<string>`coalesce(sum(${vMaterialStock.closingStock}), 0)::numeric` })
      .from(vMaterialStock)
  );

  console.log(`\nWrote ${written} adjustment rows.`);
  console.log(`Closing stock across the whole store is now: ${check?.closing ?? "?"}`);
  console.log(
    `\nThe master is untouched — ${materialsAffected} materials still exist, with their` +
      ` SKUs, categories, types, and their links from designs and job cards.`,
  );
  console.log("Next: count the shelf, then receive the counted stock as new batches.");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
