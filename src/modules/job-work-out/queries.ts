import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { jobWorkReceipt, vendor } from "@/db/schema";

/**
 * Reads for the register of work sent outside (section P17).
 *
 * The question this file exists to answer is "what is still out, and with
 * whom". Everything is shaped around that: the list leads with consignments
 * that have not come back, oldest first, so the top of the screen is the chase
 * list rather than a reverse-chronological feed of things already settled.
 *
 * THE ARITHMETIC IS NOT HERE. `v_job_work_outstanding` computes received,
 * balance, days out and overdue, and this module reads them. That is the same
 * arrangement petty cash uses with petty_cash_balance_on: one definition in the
 * database, so a list and a detail page cannot report different balances for
 * the same consignment.
 */

type Runner = typeof db | Tx;

export type JobWorkRow = {
  id: string;
  challanNo: string;
  poItemId: string;
  itemCode: string;
  itemName: string;
  stageCode: string;
  stageName: string;
  vendorId: string;
  vendorName: string;
  vendorPhone: string | null;
  sentAt: string;
  sentQty: number;
  unit: string;
  expectedBack: string | null;
  vendorChallanNo: string | null;
  receivedQty: number;
  receipts: number;
  lastReceivedAt: string | null;
  balanceQty: number;
  isClosed: boolean;
  daysOut: number | null;
  isOverdue: boolean;
};

/**
 * The register, chase-list first.
 *
 * THE SORT IS THE FEATURE, and it is the same shape the job kitting list
 * settled on in P15: what is still outstanding comes first, oldest out at the
 * top, and everything already back drops below. A register sorted purely by
 * date puts yesterday's settled consignment above material that has been at a
 * laminator for three weeks, which is precisely the wrong way round for the
 * one question the screen is open to answer.
 */
export async function jobWorkRegister(runner: Runner = db, limit = 200): Promise<JobWorkRow[]> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select *
    from v_job_work_outstanding
    order by is_closed asc,
             sent_at asc,
             challan_no asc
    limit ${limit}
  `);

  return rows.rows.map(toRow);
}

/** One consignment, or null. */
export async function getJobWork(id: string, runner: Runner = db): Promise<JobWorkRow | null> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select * from v_job_work_outstanding where id = ${id}
  `);
  const first = rows.rows[0];
  return first ? toRow(first) : null;
}

export type ReceiptRow = {
  id: string;
  receivedAt: string;
  receivedQty: number;
  remarks: string | null;
  voided: boolean;
};

/**
 * The return history for one consignment, newest first.
 *
 * VOIDED ROWS ARE INCLUDED, struck through by the screen rather than hidden.
 * A receipt is voided because somebody typed a quantity wrong, and the wrong
 * figure is part of how the right one came to be recorded — the same reasoning
 * the petty cash sheet uses for a voided entry.
 */
export async function receiptsFor(jobWorkOutId: string, runner: Runner = db): Promise<ReceiptRow[]> {
  const rows = await runner
    .select({
      id: jobWorkReceipt.id,
      receivedAt: jobWorkReceipt.receivedAt,
      receivedQty: jobWorkReceipt.receivedQty,
      remarks: jobWorkReceipt.remarks,
      deletedAt: jobWorkReceipt.deletedAt,
    })
    .from(jobWorkReceipt)
    .where(eq(jobWorkReceipt.jobWorkOutId, jobWorkOutId))
    .orderBy(desc(jobWorkReceipt.receivedAt));

  return rows.map((r) => ({
    id: r.id,
    receivedAt: r.receivedAt instanceof Date ? r.receivedAt.toISOString() : String(r.receivedAt),
    receivedQty: r.receivedQty,
    remarks: r.remarks,
    voided: r.deletedAt !== null,
  }));
}

/** Active vendors, for the picker. */
export async function activeVendors(runner: Runner = db) {
  return runner
    .select({
      id: vendor.id,
      name: vendor.name,
      phone: vendor.phone,
    })
    .from(vendor)
    .where(and(isNull(vendor.deletedAt), eq(vendor.isActive, true)))
    .orderBy(asc(vendor.name));
}

/**
 * What is out with each vendor right now.
 *
 * The question a vendor master was added to make answerable at all — in free
 * text, "Shree Lamination" and "Shri Laminations" are two rows and this total
 * is wrong in a way nobody can see.
 */
export type VendorLoad = {
  vendorId: string;
  vendorName: string;
  openConsignments: number;
  oldestDaysOut: number | null;
  overdue: number;
};

export async function vendorLoad(runner: Runner = db): Promise<VendorLoad[]> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select vendor_id,
           vendor_name,
           count(*)::int                                  as open_consignments,
           max(days_out)::int                             as oldest_days_out,
           count(*) filter (where is_overdue)::int         as overdue
    from v_job_work_outstanding
    where is_closed = false
    group by vendor_id, vendor_name
    order by max(days_out) desc nulls last, vendor_name asc
  `);

  return rows.rows.map((r) => ({
    vendorId: String(r.vendor_id),
    vendorName: String(r.vendor_name),
    openConsignments: Number(r.open_consignments),
    oldestDaysOut: r.oldest_days_out === null ? null : Number(r.oldest_days_out),
    overdue: Number(r.overdue),
  }));
}

function toRow(r: Record<string, unknown>): JobWorkRow {
  const iso = (v: unknown) =>
    v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);

  return {
    id: String(r.id),
    challanNo: String(r.challan_no),
    poItemId: String(r.po_item_id),
    itemCode: String(r.item_code),
    itemName: String(r.item_name),
    stageCode: String(r.stage_code),
    stageName: String(r.stage_name),
    vendorId: String(r.vendor_id),
    vendorName: String(r.vendor_name),
    vendorPhone: r.vendor_phone === null ? null : String(r.vendor_phone),
    sentAt: iso(r.sent_at)!,
    sentQty: Number(r.sent_qty),
    unit: String(r.unit),
    expectedBack: iso(r.expected_back),
    vendorChallanNo: r.vendor_challan_no === null ? null : String(r.vendor_challan_no),
    receivedQty: Number(r.received_qty),
    receipts: Number(r.receipts),
    lastReceivedAt: iso(r.last_received_at),
    balanceQty: Number(r.balance_qty),
    isClosed: r.is_closed === true,
    daysOut: r.days_out === null ? null : Number(r.days_out),
    isOverdue: r.is_overdue === true,
  };
}

/* -------------------------------------------------------------------------- */
/* Pickers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The items material can be sent out for.
 *
 * OPEN ITEMS ONLY. A closed or cancelled item has nothing left to laminate, and
 * offering every item ever ordered would make the picker unusable within a year
 * — this factory's order book is the long kind.
 */
export async function openItemsForSending(runner: Runner = db, limit = 500) {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select i.id,
           i.item_code,
           i.item_name,
           c.name as client_name
    from po_item i
    join purchase_order po on po.id = i.purchase_order_id and po.deleted_at is null
    left join client c on c.id = po.client_id
    where i.deleted_at is null
      and i.status = 'Open'
    order by i.item_code desc
    limit ${limit}
  `);

  return rows.rows.map((r) => ({
    id: String(r.id),
    itemCode: String(r.item_code),
    itemName: String(r.item_name),
    clientName: r.client_name === null ? null : String(r.client_name),
  }));
}

/**
 * The processes a consignment can go out for.
 *
 * `is_process` is the filter, and it is the same one the design route editor
 * uses: PRINTING and LAMINATION are things that happen to paper, PO_RECEIVED
 * and READY are things that happen to an order. Nobody sends sheets out to be
 * PO_RECEIVED.
 */
export async function processStages(runner: Runner = db) {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select code, name
    from stage
    where is_active = true
      and is_process = true
    order by sequence asc
  `);

  return rows.rows.map((r) => ({ code: String(r.code), name: String(r.name) }));
}
