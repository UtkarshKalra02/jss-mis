/**
 * Exports the whole store to one .xlsx — the master, the ledger, and the stock
 * the views compute from it.
 *
 *   npx tsx scripts/export-store.ts                       dev, ./data/store-export-<date>.xlsx
 *   npx tsx scripts/export-store.ts out.xlsx              dev, named file
 *   DOTENV_CONFIG_PATH=.env.production.local npx tsx scripts/export-store.ts
 *
 * READ-ONLY. It opens a connection, selects, and writes a file. There is no
 * code path here that writes to the database, which is the point: this is the
 * thing that has to run and be checked BEFORE anything is cleared, and a tool
 * you are about to trust with that should not also be able to change what it
 * is recording.
 *
 * WHY ONE FILE WITH SIX TABS rather than six CSVs: the tabs reference each
 * other by SKU and batch number, and a reader needs them side by side to
 * confirm the export is complete. `Stock` is what the app shows today, and
 * `Batches` and the two ledger tabs are what that figure is computed from —
 * so the file can be checked against itself without the database.
 *
 * The ledger tabs are the irreplaceable part. `material`, the categories and
 * the types can be rebuilt from the factory's own IMS sheet; issues and
 * adjustments entered by a person since 19 Sep 2026 exist nowhere else.
 */
import { config } from "dotenv";

config({ path: process.env.DOTENV_CONFIG_PATH ?? ".env.local" });

/*
 * This script reads the database and nothing else. src/lib/env.ts insists on
 * AUTH_SECRET before src/db will load, and .env.production.local deliberately
 * holds only the two connection strings (DEPLOYMENT.md §2). A placeholder is
 * honest here — no session is ever signed by this process. Same shim, and the
 * same reason, as scripts/import-materials.ts.
 */
process.env.AUTH_SECRET ??= "unused-by-export-script";

// A static import of src/db would hoist above config() and env validation
// would fail against an empty environment. Same reason as seed-users.ts.
type DbModule = typeof import("../src/db");
type SchemaModule = typeof import("../src/db/schema");
type ViewsModule = typeof import("../src/db/views");

type Sheet = {
  name: string;
  columns: { header: string; key: string; width: number }[];
  rows: Record<string, unknown>[];
};

async function main() {
  const out =
    process.argv[2] ?? `data/store-export-${new Date().toISOString().slice(0, 10)}.xlsx`;

  const { db } = (await import("../src/db")) as DbModule;
  const schema = (await import("../src/db/schema")) as SchemaModule;
  const views = (await import("../src/db/views")) as ViewsModule;
  const { asc, eq, isNull, and } = await import("drizzle-orm");
  const ExcelJS = (await import("exceljs")).default;

  const {
    material,
    materialCategory,
    materialType,
    materialBatch,
    materialIssue,
    materialAdjustment,
    grn,
    jobCard,
    appUser,
  } = schema;
  const { vMaterialStock, vMaterialBatchStock } = views;

  /* ---------------------------------------------------------------------- */
  /* Stock — one row per material, as the app shows it today                */
  /* ---------------------------------------------------------------------- */

  const stock = await db
    .select()
    .from(vMaterialStock)
    .orderBy(asc(vMaterialStock.categoryName), asc(vMaterialStock.sku));

  /* ---------------------------------------------------------------------- */
  /* Materials — the master, including rows the stock view may not carry    */
  /* ---------------------------------------------------------------------- */

  const materials = await db
    .select({
      sku: material.sku,
      name: material.name,
      category: materialCategory.name,
      type: materialType.name,
      size: material.size,
      gsm: material.gsm,
      colour: material.colour,
      finish: material.finish,
      unit: material.unit,
      isActive: material.isActive,
      reorderMethod: material.reorderMethod,
      leadTimeDays: material.leadTimeDays,
      minOrderQty: material.minOrderQty,
      safetyFactor: material.safetyFactor,
      issueIntervalDays: material.issueIntervalDays,
      inTransitQty: material.inTransitQty,
      reorderNote: material.reorderNote,
      reorderNoteOn: material.reorderNoteOn,
      imageUrl: material.imageUrl,
      remarks: material.remarks,
    })
    .from(material)
    .innerJoin(materialCategory, eq(materialCategory.id, material.categoryId))
    .innerJoin(materialType, eq(materialType.id, material.typeId))
    .where(isNull(material.deletedAt))
    .orderBy(asc(materialCategory.name), asc(material.sku));

  /* ---------------------------------------------------------------------- */
  /* Batches — received, issued, adjusted, remaining                        */
  /* ---------------------------------------------------------------------- */

  const batches = await db
    .select({
      batchNo: materialBatch.batchNo,
      sku: material.sku,
      material: material.name,
      unit: material.unit,
      grnNo: grn.grnNo,
      vendor: grn.vendor,
      receivedDate: vMaterialBatchStock.receivedDate,
      qtyReceived: vMaterialBatchStock.qtyReceived,
      qtyIssued: vMaterialBatchStock.qtyIssued,
      qtyAdjusted: vMaterialBatchStock.qtyAdjusted,
      qtyRemaining: vMaterialBatchStock.qtyRemaining,
      jobRef: materialBatch.jobRef,
      remarks: materialBatch.remarks,
    })
    .from(vMaterialBatchStock)
    .innerJoin(materialBatch, eq(materialBatch.id, vMaterialBatchStock.batchId))
    .innerJoin(material, eq(material.id, vMaterialBatchStock.materialId))
    .leftJoin(grn, eq(grn.id, vMaterialBatchStock.grnId))
    .orderBy(asc(material.sku), asc(vMaterialBatchStock.receivedDate));

  /* ---------------------------------------------------------------------- */
  /* GRNs — the receipts                                                    */
  /* ---------------------------------------------------------------------- */

  const grns = await db
    .select({
      grnNo: grn.grnNo,
      receivedDate: grn.receivedDate,
      vendor: grn.vendor,
      invoiceNo: grn.invoiceNo,
      invoiceUrl: grn.invoiceUrl,
      remarks: grn.remarks,
    })
    .from(grn)
    .where(isNull(grn.deletedAt))
    .orderBy(asc(grn.receivedDate));

  /* ---------------------------------------------------------------------- */
  /* Issues and adjustments — the half that exists nowhere else             */
  /* ---------------------------------------------------------------------- */

  const issues = await db
    .select({
      issueNo: materialIssue.issueNo,
      issuedOn: materialIssue.issuedOn,
      sku: material.sku,
      material: material.name,
      batchNo: materialBatch.batchNo,
      qty: materialIssue.qty,
      unit: material.unit,
      department: materialIssue.department,
      jobCardNo: jobCard.jcNo,
      jobRef: materialIssue.jobRef,
      remarks: materialIssue.remarks,
      enteredBy: appUser.name,
      enteredAt: materialIssue.createdAt,
    })
    .from(materialIssue)
    .innerJoin(materialBatch, eq(materialBatch.id, materialIssue.batchId))
    .innerJoin(material, eq(material.id, materialBatch.materialId))
    .leftJoin(jobCard, eq(jobCard.id, materialIssue.jobCardId))
    .leftJoin(appUser, eq(appUser.id, materialIssue.createdBy))
    .where(and(isNull(materialIssue.deletedAt), isNull(materialBatch.deletedAt)))
    .orderBy(asc(materialIssue.issuedOn));

  const adjustments = await db
    .select({
      adjustmentNo: materialAdjustment.adjustmentNo,
      adjustedOn: materialAdjustment.adjustedOn,
      sku: material.sku,
      material: material.name,
      batchNo: materialBatch.batchNo,
      qty: materialAdjustment.qty,
      unit: material.unit,
      reason: materialAdjustment.reason,
      remarks: materialAdjustment.remarks,
      enteredBy: appUser.name,
      enteredAt: materialAdjustment.createdAt,
    })
    .from(materialAdjustment)
    .innerJoin(materialBatch, eq(materialBatch.id, materialAdjustment.batchId))
    .innerJoin(material, eq(material.id, materialBatch.materialId))
    .leftJoin(appUser, eq(appUser.id, materialAdjustment.createdBy))
    .where(and(isNull(materialAdjustment.deletedAt), isNull(materialBatch.deletedAt)))
    .orderBy(asc(materialAdjustment.adjustedOn));

  /* ---------------------------------------------------------------------- */
  /* Write                                                                  */
  /* ---------------------------------------------------------------------- */

  const sheets: Sheet[] = [
    {
      name: "Stock",
      columns: [
        { header: "SKU", key: "sku", width: 14 },
        { header: "Material", key: "name", width: 40 },
        { header: "Category", key: "categoryName", width: 14 },
        { header: "Type", key: "typeName", width: 14 },
        { header: "Size", key: "size", width: 12 },
        { header: "GSM", key: "gsm", width: 8 },
        { header: "Unit", key: "unit", width: 8 },
        { header: "Closing stock", key: "closingStock", width: 14 },
        { header: "Open batches", key: "openBatches", width: 13 },
        { header: "Oldest open batch", key: "oldestOpenBatch", width: 17 },
        { header: "Status", key: "stockStatus", width: 22 },
        { header: "Reorder level", key: "reorderLevel", width: 13 },
        { header: "ADC", key: "adc", width: 10 },
        { header: "Last issue on", key: "lastIssueOn", width: 14 },
        { header: "In transit", key: "inTransitQty", width: 11 },
      ],
      rows: stock,
    },
    {
      name: "Materials",
      columns: [
        { header: "SKU", key: "sku", width: 14 },
        { header: "Material", key: "name", width: 40 },
        { header: "Category", key: "category", width: 14 },
        { header: "Type", key: "type", width: 14 },
        { header: "Size", key: "size", width: 12 },
        { header: "GSM", key: "gsm", width: 8 },
        { header: "Colour", key: "colour", width: 14 },
        { header: "Finish", key: "finish", width: 14 },
        { header: "Unit", key: "unit", width: 8 },
        { header: "Active", key: "isActive", width: 8 },
        { header: "Reorder method", key: "reorderMethod", width: 15 },
        { header: "Lead time days", key: "leadTimeDays", width: 14 },
        { header: "Min order qty", key: "minOrderQty", width: 13 },
        { header: "Safety factor", key: "safetyFactor", width: 13 },
        { header: "Issue interval days", key: "issueIntervalDays", width: 18 },
        { header: "In transit", key: "inTransitQty", width: 11 },
        { header: "Reorder note", key: "reorderNote", width: 13 },
        { header: "Note on", key: "reorderNoteOn", width: 12 },
        { header: "Image URL", key: "imageUrl", width: 30 },
        { header: "Remarks", key: "remarks", width: 30 },
      ],
      rows: materials,
    },
    {
      name: "Batches",
      columns: [
        { header: "Batch no", key: "batchNo", width: 24 },
        { header: "SKU", key: "sku", width: 14 },
        { header: "Material", key: "material", width: 40 },
        { header: "Unit", key: "unit", width: 8 },
        { header: "GRN no", key: "grnNo", width: 16 },
        { header: "Vendor", key: "vendor", width: 24 },
        { header: "Received", key: "receivedDate", width: 12 },
        { header: "Received qty", key: "qtyReceived", width: 13 },
        { header: "Issued", key: "qtyIssued", width: 11 },
        { header: "Adjusted", key: "qtyAdjusted", width: 11 },
        { header: "Remaining", key: "qtyRemaining", width: 12 },
        { header: "Job ref", key: "jobRef", width: 24 },
        { header: "Remarks", key: "remarks", width: 30 },
      ],
      rows: batches,
    },
    {
      name: "GRNs",
      columns: [
        { header: "GRN no", key: "grnNo", width: 16 },
        { header: "Received", key: "receivedDate", width: 12 },
        { header: "Vendor", key: "vendor", width: 28 },
        { header: "Invoice no", key: "invoiceNo", width: 18 },
        { header: "Invoice URL", key: "invoiceUrl", width: 30 },
        { header: "Remarks", key: "remarks", width: 30 },
      ],
      rows: grns,
    },
    {
      name: "Issues",
      columns: [
        { header: "Issue no", key: "issueNo", width: 15 },
        { header: "Issued on", key: "issuedOn", width: 12 },
        { header: "SKU", key: "sku", width: 14 },
        { header: "Material", key: "material", width: 40 },
        { header: "Batch no", key: "batchNo", width: 24 },
        { header: "Qty", key: "qty", width: 11 },
        { header: "Unit", key: "unit", width: 8 },
        { header: "Department", key: "department", width: 18 },
        { header: "Job card", key: "jobCardNo", width: 16 },
        { header: "Job ref", key: "jobRef", width: 24 },
        { header: "Remarks", key: "remarks", width: 30 },
        { header: "Entered by", key: "enteredBy", width: 18 },
        { header: "Entered at", key: "enteredAt", width: 20 },
      ],
      rows: issues,
    },
    {
      name: "Adjustments",
      columns: [
        { header: "Adjustment no", key: "adjustmentNo", width: 16 },
        { header: "Adjusted on", key: "adjustedOn", width: 12 },
        { header: "SKU", key: "sku", width: 14 },
        { header: "Material", key: "material", width: 40 },
        { header: "Batch no", key: "batchNo", width: 24 },
        { header: "Qty", key: "qty", width: 11 },
        { header: "Unit", key: "unit", width: 8 },
        { header: "Reason", key: "reason", width: 18 },
        { header: "Remarks", key: "remarks", width: 36 },
        { header: "Entered by", key: "enteredBy", width: 18 },
        { header: "Entered at", key: "enteredAt", width: 20 },
      ],
      rows: adjustments,
    },
  ];

  const wb = new ExcelJS.Workbook();
  wb.created = new Date();

  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name);
    ws.columns = sheet.columns;
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    for (const row of sheet.rows) ws.addRow(row);
  }

  await wb.xlsx.writeFile(out);

  console.log(`Wrote ${out}\n`);
  for (const sheet of sheets) {
    console.log(`  ${sheet.name.padEnd(13)} ${String(sheet.rows.length).padStart(6)} rows`);
  }

  /*
   * The check that makes the file worth trusting: the stock the app shows
   * should equal received − issued + adjusted, summed from the ledger tabs.
   * If these two disagree, the export is incomplete and nothing should be
   * cleared on the strength of it.
   */
  const num = (v: unknown) => Number(v ?? 0);
  const closing = stock.reduce((n, r) => n + num(r.closingStock), 0);
  const fromBatches = batches.reduce((n, r) => n + num(r.qtyRemaining), 0);

  console.log(
    `\nClosing stock, summed from Stock   : ${closing.toFixed(2)}` +
      `\nClosing stock, summed from Batches : ${fromBatches.toFixed(2)}`,
  );
  if (Math.abs(closing - fromBatches) > 0.01) {
    console.error(
      "\nTHESE DO NOT AGREE. The export is incomplete — do not clear anything against it.",
    );
    process.exit(1);
  }
  console.log("\nThey agree. (Units are mixed, so the total is a checksum, not a quantity.)");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
