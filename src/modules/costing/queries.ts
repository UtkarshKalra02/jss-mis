import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { appUser, client, costingSheet } from "@/db/schema";

import { computeCosting, sellingPrice, type CostingInput, type CostingResult } from "./engine";
import type { CostingRateEntries } from "./rates";

/**
 * Costing reads — section DD.
 *
 * THE ONE THING WORTH UNDERSTANDING HERE is the conversion in `toInput()`:
 * null in the database means NOBODY HAS SAID, and it must arrive at the engine
 * as `undefined`, not as 0. Every optional number goes through `num()`, which
 * maps null to undefined and a numeric string to a number. A `?? 0` anywhere in
 * this file would turn every unasked question into a confirmed zero and quietly
 * produce a cheaper, wrong quotation.
 *
 * NOTHING COMPUTED IS SELECTED, because nothing computed is stored. The sheet's
 * lines, total and price come from the engine over the row's own inputs and the
 * row's own rate snapshot, every time it is read. That is what makes a costing
 * taken in April still re-derive in December to the figure the customer was
 * quoted.
 */

export type CostingListRow = {
  id: string;
  costingNo: string;
  jobName: string;
  product: string | null;
  clientLabel: string | null;
  status: "Draft" | "Approved";
  quotationNo: string | null;
  createdAt: Date;
  raisedBy: string | null;
  /** Derived on read, like everything else. */
  total: number;
  price: number | null;
  marginPct: number | null;
  /** True when the engine still wants an input — the rulebook's NOT FINAL. */
  incomplete: boolean;
};

export type CostingSheetRow = typeof costingSheet.$inferSelect;

/** null -> undefined, numeric string -> number. Never null -> 0. */
function num(v: string | number | null): number | undefined {
  if (v === null) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** The same, for a column that is NOT NULL. */
function req(v: string | number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * A stored row as the engine's input.
 *
 * `colours` is assembled from the two counts and the zero entries are kept
 * rather than stripped: the engine reads a 0 as "no metallic/UV colours on
 * this job", which is what the form said, and a missing key would mean the
 * same thing here only by luck.
 *
 * The job size uses `num()`, so a null column arrives as `undefined` and never
 * as 0. A carton of 0″ would be costed; an unanswered one is asked for.
 */
export function toInput(row: CostingSheetRow): CostingInput {
  return {
    sheetLengthIn: req(row.sheetLengthIn),
    sheetWidthIn: req(row.sheetWidthIn),
    gsm: row.gsm,
    paperRate: num(row.paperRate),

    /*
     * The PART and how many come off a sheet (DD14). The carton's own size is
     * NOT passed to the engine — nothing is costed on it, and handing the
     * engine a field it must not use is how it gets used.
     */
    partLengthIn: num(row.partLengthIn),
    partWidthIn: num(row.partWidthIn),
    partsPerSheet: row.partsPerSheet,

    actualSheets: row.actualSheets,
    ups: row.ups ?? undefined,
    quotedQty: row.quotedQty ?? undefined,

    printingType: row.printingType ?? undefined,
    colours: {
      Normal: row.coloursNormal,
      "Metallic/UV": row.coloursMetallicUv,
    },

    lamination: row.lamination,
    varnish: row.varnish,
    hybridUv: row.hybridUv,
    fullUv: row.fullUv,
    spotUv: row.spotUv,
    spotUvFrame: row.spotUvFrame ?? undefined,

    foiling: row.foiling,
    foilAreaLengthIn: num(row.foilAreaLengthIn),
    foilAreaWidthIn: num(row.foilAreaWidthIn),
    foiledSheets: row.foiledSheets ?? undefined,
    foilBlockCharge: num(row.foilBlockCharge),

    dieCutting: row.dieCutting,
    dieCharge: num(row.dieCharge),
    embossing: row.embossing,
    embossingPolymers: row.embossingPolymers,

    pasting: row.pasting,
    manualPastingCharge: num(row.manualPastingCharge),

    labour: num(row.labour),
    freight: num(row.freight),
    pvc: num(row.pvc),
    hslCoating: num(row.hslCoating),
    primer: num(row.primer),
  };
}

/**
 * The rates this sheet was taken with, exactly as they were typed.
 *
 * NOTHING IS FILLED IN UNDERNEATH, and that is the point of DD10. This function
 * used to spread RULEBOOK_RATES below the snapshot so the engine always had a
 * complete set; now a rate nobody typed stays absent and the engine asks for
 * it. Putting the spread back would undo the whole change silently — every
 * untyped rate would start costing at an unverified rulebook figure, and no
 * screen would say so.
 */
export function ratesOf(row: CostingSheetRow): CostingRateEntries {
  return row.rates ?? {};
}

/** Everything derived from one row: the breakdown and, if priced, the price. */
export type CostingPrice = {
  sellingPrice: number;
  profit: number;
  basis: string;
};

export function derive(row: CostingSheetRow): {
  result: CostingResult;
  price: CostingPrice | null;
  incomplete: boolean;
} {
  const result = computeCosting(toInput(row), ratesOf(row));
  const marginPct = num(row.marginPct);
  const incomplete =
    result.missing.length > 0 || result.unresolved.length > 0 || result.conflicts.length > 0;

  let price: CostingPrice | null = null;
  if (marginPct !== undefined) {
    try {
      price = sellingPrice(result.total, marginPct, row.marginMode);
    } catch {
      // A margin the database let through but the formula cannot price — only
      // reachable if the CHECK is ever loosened. A null price reads as "not
      // priced yet", which is true, instead of taking the page down.
      price = null;
    }
  }

  return { result, price, incomplete };
}

export async function listCostings(runner: typeof db | Tx = db): Promise<CostingListRow[]> {
  const rows = await runner
    .select({
      sheet: costingSheet,
      clientName: client.name,
      raisedBy: appUser.name,
    })
    .from(costingSheet)
    .leftJoin(client, eq(client.id, costingSheet.clientId))
    .leftJoin(appUser, eq(appUser.id, costingSheet.createdBy))
    .where(isNull(costingSheet.deletedAt))
    .orderBy(desc(costingSheet.createdAt));

  return rows.map(({ sheet, clientName, raisedBy }) => {
    const { result, price, incomplete } = derive(sheet);
    return {
      id: sheet.id,
      costingNo: sheet.costingNo,
      jobName: sheet.jobName,
      product: sheet.product,
      clientLabel: clientName ?? sheet.clientName,
      status: sheet.status,
      quotationNo: sheet.quotationNo,
      createdAt: sheet.createdAt,
      raisedBy,
      total: result.total,
      price: price?.sellingPrice ?? null,
      marginPct: num(sheet.marginPct) ?? null,
      incomplete,
    };
  });
}

/**
 * One sheet.
 *
 * `includeVoided` exists because the sheet's own page has to be able to show a
 * voided costing — it is where the "put it back" button lives, and a voided
 * quotation number is something people come looking for precisely because the
 * document was printed and sent. Every other read filters voided rows out.
 */
export async function getCosting(
  id: string,
  opts: { includeVoided?: boolean } = {},
  runner: typeof db | Tx = db,
): Promise<{
  sheet: CostingSheetRow;
  clientLabel: string | null;
  raisedBy: string | null;
  approvedByName: string | null;
} | null> {
  const approver = sql<string | null>`(
    SELECT u.name FROM app_user u WHERE u.id = ${costingSheet.approvedBy}
  )`;

  const [row] = await runner
    .select({
      sheet: costingSheet,
      clientName: client.name,
      raisedBy: appUser.name,
      approvedByName: approver,
    })
    .from(costingSheet)
    .leftJoin(client, eq(client.id, costingSheet.clientId))
    .leftJoin(appUser, eq(appUser.id, costingSheet.createdBy))
    .where(
      opts.includeVoided
        ? eq(costingSheet.id, id)
        : and(eq(costingSheet.id, id), isNull(costingSheet.deletedAt)),
    )
    .limit(1);

  if (!row) return null;

  return {
    sheet: row.sheet,
    clientLabel: row.clientName ?? row.sheet.clientName,
    raisedBy: row.raisedBy,
    approvedByName: row.approvedByName,
  };
}

/** Clients for the picker, by name. The costing may name none of them. */
export async function listClientsForCosting(runner: typeof db | Tx = db) {
  return runner
    .select({ id: client.id, name: client.name })
    .from(client)
    .where(isNull(client.deletedAt))
    .orderBy(client.name);
}
