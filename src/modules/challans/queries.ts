import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { challan, challanItem } from "@/db/schema";

import type { ChallanKind, ChallanOrigin } from "./constants";

type Runner = typeof db | Tx;

export type ChallanItemRow = {
  id: string;
  lineNo: number;
  description: string;
  qty: number;
  unit: string;
  remarks: string | null;
};

export type ChallanRow = {
  id: string;
  challanNo: string;
  challanDate: string;
  kind: ChallanKind;
  origin: ChallanOrigin;
  partyName: string;
  partyAddress: string | null;
  partyGstin: string | null;
  shipTo: string | null;
  vehicleNo: string | null;
  transporter: string | null;
  ewayBillNo: string | null;
  remarks: string | null;
  jobWorkOutId: string | null;
  jobWorkInReturnId: string | null;
  items: ChallanItemRow[];
};

/** numeric(14,2) comes back as a string. One boundary, as everywhere else. */
function qtyIn(stored: string | null): number {
  if (stored === null) return 0;
  const t = stored.trim();
  if (t === "") return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

export async function getChallan(
  id: string,
  runner: Runner = db,
): Promise<ChallanRow | null> {
  const [head] = await runner
    .select()
    .from(challan)
    .where(and(eq(challan.id, id), isNull(challan.deletedAt)))
    .limit(1);
  if (!head) return null;

  const lines = await runner
    .select()
    .from(challanItem)
    .where(and(eq(challanItem.challanId, id), isNull(challanItem.deletedAt)))
    .orderBy(challanItem.lineNo);

  return {
    id: head.id,
    challanNo: head.challanNo,
    challanDate: head.challanDate,
    kind: head.kind as ChallanKind,
    origin: head.origin as ChallanOrigin,
    partyName: head.partyName,
    partyAddress: head.partyAddress,
    partyGstin: head.partyGstin,
    shipTo: head.shipTo,
    vehicleNo: head.vehicleNo,
    transporter: head.transporter,
    ewayBillNo: head.ewayBillNo,
    remarks: head.remarks,
    jobWorkOutId: head.jobWorkOutId,
    jobWorkInReturnId: head.jobWorkInReturnId,
    items: lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      description: l.description,
      qty: qtyIn(l.qty),
      unit: l.unit,
      remarks: l.remarks,
    })),
  };
}

export type ChallanListRow = {
  id: string;
  challanNo: string;
  challanDate: string;
  kind: ChallanKind;
  origin: ChallanOrigin;
  partyName: string;
  lines: number;
};

export async function listChallans(runner: Runner = db): Promise<ChallanListRow[]> {
  const rows = await runner
    .select({
      id: challan.id,
      challanNo: challan.challanNo,
      challanDate: challan.challanDate,
      kind: challan.kind,
      origin: challan.origin,
      partyName: challan.partyName,
      lines: sql<number>`(
        select count(*) from ${challanItem}
         where ${challanItem.challanId} = ${challan.id}
           and ${challanItem.deletedAt} is null
      )`,
    })
    .from(challan)
    .where(isNull(challan.deletedAt))
    .orderBy(desc(challan.challanDate), desc(challan.challanNo));

  return rows.map((r) => ({
    id: r.id,
    challanNo: r.challanNo,
    challanDate: r.challanDate,
    kind: r.kind as ChallanKind,
    origin: r.origin as ChallanOrigin,
    partyName: r.partyName,
    lines: Number(r.lines),
  }));
}

/**
 * THE GAP CHECK — what the whole register exists for.
 *
 * Utkarsh's reason for one gapless series was *"so no challan is lost"*. A
 * single sequence only helps if somebody is actually looking at it, so the
 * register does the looking: it reports every number between the lowest and the
 * highest in a financial year that has no challan against it.
 *
 * THIS IS THE ONE QUERY THAT DELIBERATELY READS VOIDED ROWS. Everywhere else a
 * void means gone; here it means answered. A voided challan's number was still
 * spent — the pad was written on, the mistake was recorded — so counting it as
 * missing would raise an alarm every time somebody corrected themselves, and a
 * panel people learn to click past is worse than no panel at all.
 *
 * A gap that survives that is the question worth asking, and nobody can ask it
 * by scrolling a list.
 */
export async function missingNumbers(runner: Runner = db): Promise<string[]> {
  /* No deletedAt filter, on purpose — see above. */
  const rows = await runner.select({ challanNo: challan.challanNo }).from(challan);

  /* Group by the year inside the number, so two financial years do not
     manufacture a gap of several hundred between them. */
  const byYear = new Map<string, number[]>();
  for (const r of rows) {
    const m = /^CHL-(\d{4})-(\d+)$/.exec(r.challanNo);
    if (!m) continue;
    const list = byYear.get(m[1]!) ?? [];
    list.push(Number(m[2]));
    byYear.set(m[1]!, list);
  }

  const gaps: string[] = [];
  for (const [year, numbers] of byYear) {
    const seen = new Set(numbers);
    const top = Math.max(...numbers);
    for (let n = 1; n <= top; n++) {
      if (!seen.has(n)) gaps.push(`CHL-${year}-${String(n).padStart(4, "0")}`);
    }
  }
  return gaps.sort();
}
