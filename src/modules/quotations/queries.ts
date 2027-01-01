import { and, asc, desc, eq, isNull } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { client, quotation, quotationItem, quotationItemQty } from "@/db/schema";

import { rateIn, type ItemLine } from "./totals";

type Runner = typeof db | Tx;

export type QuotationQtyRow = {
  id: string;
  qty: number;
  /** A NUMBER by the time it leaves here. See `rateIn`. */
  ratePerUnit: number | null;
};

export type QuotationItemRow = {
  id: string;
  lineNo: number;
  itemName: string;
  specifications: string | null;
  remarks: string | null;
  quantities: QuotationQtyRow[];
};

export type QuotationRow = {
  id: string;
  /** NULL while a draft — the number is allocated on issue. */
  quoteNo: string | null;
  quoteDate: string;
  clientId: string | null;
  clientName: string | null;
  /** The client record's name where there is one, else the typed name. */
  clientLabel: string | null;
  clientRef: string | null;
  subject: string | null;
  issuedAt: Date | null;
  status: string;
  validityDays: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  freightTerms: string | null;
  extraTerms: string | null;
  notes: string | null;
  items: QuotationItemRow[];
};

/**
 * One quotation with everything on it.
 *
 * Three queries rather than one join, deliberately: a join across items and
 * their quantities returns the item's specification once per quantity, and
 * stitching that back together in TypeScript is how a five-quantity item ends
 * up printed five times. The document is small — forty items at most — so the
 * round trips cost less than the bug would.
 */
export async function getQuotation(
  id: string,
  runner: Runner = db,
): Promise<QuotationRow | null> {
  const [head] = await runner
    .select({
      id: quotation.id,
      quoteNo: quotation.quoteNo,
      quoteDate: quotation.quoteDate,
      clientId: quotation.clientId,
      clientName: quotation.clientName,
      clientRecordName: client.name,
      clientRef: quotation.clientRef,
      subject: quotation.subject,
      issuedAt: quotation.issuedAt,
      status: quotation.status,
      validityDays: quotation.validityDays,
      paymentTerms: quotation.paymentTerms,
      deliveryTerms: quotation.deliveryTerms,
      freightTerms: quotation.freightTerms,
      extraTerms: quotation.extraTerms,
      notes: quotation.notes,
    })
    .from(quotation)
    /*
     * LEFT, not inner. A quotation may name its customer by a typed name alone
     * — the first document a new customer gets, before anybody has made them a
     * client record. An inner join would hide exactly those.
     */
    .leftJoin(client, eq(client.id, quotation.clientId))
    .where(and(eq(quotation.id, id), isNull(quotation.deletedAt)))
    .limit(1);

  if (!head) return null;

  const items = await runner
    .select({
      id: quotationItem.id,
      lineNo: quotationItem.lineNo,
      itemName: quotationItem.itemName,
      specifications: quotationItem.specifications,
      remarks: quotationItem.remarks,
    })
    .from(quotationItem)
    .where(and(eq(quotationItem.quotationId, id), isNull(quotationItem.deletedAt)))
    .orderBy(asc(quotationItem.lineNo));

  const qtys = items.length
    ? await runner
        .select({
          id: quotationItemQty.id,
          quotationItemId: quotationItemQty.quotationItemId,
          qty: quotationItemQty.qty,
          ratePerUnit: quotationItemQty.ratePerUnit,
        })
        .from(quotationItemQty)
        .innerJoin(quotationItem, eq(quotationItem.id, quotationItemQty.quotationItemId))
        /*
         * BOTH deleted_at columns. Filtering only the quantity's would fetch
         * the quantities of a line that was REMOVED from the quotation. They
         * are invisible today, because the items list they attach to has
         * already dropped that line — but an orphan row that nothing displays
         * is exactly what a later total would pick up and nobody would see.
         */
        .where(
          and(
            eq(quotationItem.quotationId, id),
            isNull(quotationItem.deletedAt),
            isNull(quotationItemQty.deletedAt),
          ),
        )
        /* Ascending, so slab pricing reads smallest-first as the trade writes it. */
        .orderBy(asc(quotationItemQty.qty))
    : [];

  return {
    ...head,
    clientLabel: head.clientRecordName ?? head.clientName ?? null,
    items: items.map((i) => ({
      ...i,
      quantities: qtys
        .filter((q) => q.quotationItemId === i.id)
        .map((q) => ({ id: q.id, qty: q.qty, ratePerUnit: rateIn(q.ratePerUnit) })),
    })),
  };
}

export type QuotationListRow = {
  id: string;
  quoteNo: string | null;
  quoteDate: string;
  clientLabel: string | null;
  subject: string | null;
  status: string;
  issuedAt: Date | null;
};

/** Drafts first — they are the ones somebody still has to finish. */
export async function listQuotations(
  runner: Runner = db,
  limit = 200,
): Promise<QuotationListRow[]> {
  const rows = await runner
    .select({
      id: quotation.id,
      quoteNo: quotation.quoteNo,
      quoteDate: quotation.quoteDate,
      clientName: quotation.clientName,
      clientRecordName: client.name,
      subject: quotation.subject,
      status: quotation.status,
      issuedAt: quotation.issuedAt,
    })
    .from(quotation)
    .leftJoin(client, eq(client.id, quotation.clientId))
    .where(isNull(quotation.deletedAt))
    .orderBy(desc(quotation.quoteDate), desc(quotation.quoteNo))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    quoteNo: r.quoteNo,
    quoteDate: r.quoteDate,
    clientLabel: r.clientRecordName ?? r.clientName ?? null,
    subject: r.subject,
    status: r.status,
    issuedAt: r.issuedAt,
  }));
}

/** The shape the arithmetic wants, from the shape the database gives. */
export function toItemLines(row: QuotationRow): ItemLine[] {
  return row.items.map((i) => ({
    lineNo: i.lineNo,
    itemName: i.itemName,
    quantities: i.quantities.map((q) => ({ qty: q.qty, ratePerUnit: q.ratePerUnit })),
  }));
}

/** Clients to choose from, for the picker. */
export async function clientsForQuotation(runner: Runner = db) {
  return runner
    .select({ id: client.id, code: client.code, name: client.name })
    .from(client)
    .where(isNull(client.deletedAt))
    .orderBy(asc(client.name));
}
