"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import { auditedInsert, auditedSoftDelete, auditedUpdate, type Actor } from "@/db/audit";
import { quotation, quotationItem, quotationItemQty } from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { allocateNumber } from "@/lib/numbering";

import { rateOut } from "./totals";
import { namesAClient, quotationSchema, readQuotationForm } from "./validation";

export type FormState = {
  ok: boolean;
  error: string | null;
  message?: string;
  createdId?: string;
};

const fail = (error: string): FormState => ({ ok: false, error });

function revalidate(id?: string) {
  revalidatePath("/quotations");
  if (id) {
    revalidatePath(`/quotations/${id}`);
    revalidatePath(`/quotations/${id}/edit`);
  }
}

/**
 * ACCOUNTS, Amit and ADMIN. Utkarsh, 31 Dec 2026: *"This should only be
 * accessible to Accounts, Amit Sir and Admin."*
 *
 * `requireAccess` and the screens' `can()` name THE SAME RESOURCE. They drifted
 * apart twice in one week on the job-work screens — a control shown on one
 * permission while its action checked another, so somebody was offered a button
 * that sent them to /forbidden.
 */
async function requireQuotationWriter(): Promise<Actor> {
  const user = await requireAccess("quotation", "write");
  return { id: user.id, role: user.role };
}

/* -------------------------------------------------------------------------- */

/**
 * Writes the items and their quantities for a quotation, replacing whatever was
 * there.
 *
 * SOFT-DELETE-THEN-INSERT rather than a diff. A quotation's lines are retyped
 * wholesale far more often than they are nudged, and a diff that has to match
 * rows up by line number is where an edit silently lands a specification on the
 * wrong item. The audit trail keeps both versions either way.
 *
 * The unique indexes are partial — `where deleted_at is null` — so the old rows
 * stop colliding the moment they are retired, and a line number or a quantity
 * can be reused in the same transaction.
 */
async function writeLines(
  actor: Actor,
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  quotationId: string,
  items: ReturnType<typeof quotationSchema.parse>["items"],
) {
  const existing = await tx
    .select({ id: quotationItem.id })
    .from(quotationItem)
    .where(and(eq(quotationItem.quotationId, quotationId), isNull(quotationItem.deletedAt)));

  for (const row of existing) {
    const qtys = await tx
      .select({ id: quotationItemQty.id })
      .from(quotationItemQty)
      .where(
        and(
          eq(quotationItemQty.quotationItemId, row.id),
          isNull(quotationItemQty.deletedAt),
        ),
      );
    /* Children first — an item with live quantities hanging off it is not gone. */
    for (const q of qtys) await auditedSoftDelete(actor, quotationItemQty, q.id, tx);
    await auditedSoftDelete(actor, quotationItem, row.id, tx);
  }

  for (const item of items) {
    const created = await auditedInsert(
      actor,
      quotationItem,
      {
        quotationId,
        lineNo: item.lineNo,
        itemName: item.itemName,
        specifications: item.specifications ?? null,
        remarks: item.remarks ?? null,
      },
      tx,
    );

    for (const q of item.quantities) {
      await auditedInsert(
        actor,
        quotationItemQty,
        {
          quotationItemId: created.id,
          qty: q.qty,
          /* numeric(14,4). The amount is never stored — see totals.ts. */
          ratePerUnit: rateOut(q.ratePerUnit ?? null),
        },
        tx,
      );
    }
  }
}

/** Starts a quotation, or saves one that already exists. */
export async function saveQuotationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireQuotationWriter();

    const parsed = quotationSchema.safeParse(readQuotationForm(formData));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const id = formData.get("id");
    const existingId = typeof id === "string" && id.length > 0 ? id : null;

    const head = {
      quoteDate: v.quoteDate,
      clientId: v.clientId ?? null,
      clientName: v.clientName ?? null,
      clientRef: v.clientRef ?? null,
      subject: v.subject ?? null,
      validityDays: v.validityDays ?? null,
      paymentTerms: v.paymentTerms ?? null,
      deliveryTerms: v.deliveryTerms ?? null,
      freightTerms: v.freightTerms ?? null,
      extraTerms: v.extraTerms ?? null,
      notes: v.notes ?? null,
    };

    const savedId = await db.transaction(async (tx) => {
      if (existingId) {
        const [current] = await tx
          .select({ id: quotation.id, issuedAt: quotation.issuedAt })
          .from(quotation)
          .where(and(eq(quotation.id, existingId), isNull(quotation.deletedAt)))
          .limit(1);
        if (!current) throw new Error("That quotation is not there any more.");

        /*
         * AN ISSUED QUOTATION IS NOT EDITED.
         *
         * It is a document a customer is holding. Changing its items or its
         * prices under the same number means two different papers claim to be
         * QT-2026-0004, and the factory cannot say which one it is bound by.
         * Copying it to a new draft is the way to revise a price.
         */
        if (current.issuedAt !== null) {
          throw new Error(
            "This quotation has been issued. Copy it to a new draft rather than changing what the customer is holding.",
          );
        }

        await auditedUpdate(actor, quotation, existingId, head, tx);
        await writeLines(actor, tx, existingId, v.items);
        return existingId;
      }

      const row = await auditedInsert(
        actor,
        quotation,
        {
          /*
           * NO NUMBER YET. quote_no stays NULL until issue, so a draft that
           * gets discarded leaves no gap in the QT series.
           */
          ...head,
          status: "Draft" as const,
        },
        tx,
      );
      await writeLines(actor, tx, row.id, v.items);
      return row.id;
    });

    revalidate(savedId);
    return {
      ok: true,
      error: null,
      message: existingId ? "Quotation saved." : "Draft started.",
      createdId: savedId,
    };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not save the quotation."));
  }
}

/** Issues it: allocates the QT number and stamps the time it went out. */
export async function issueQuotationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireQuotationWriter();

    const id = formData.get("id");
    if (typeof id !== "string" || id.length === 0) return fail("Which quotation?");

    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: quotation.id,
          quoteNo: quotation.quoteNo,
          quoteDate: quotation.quoteDate,
          clientId: quotation.clientId,
          clientName: quotation.clientName,
          issuedAt: quotation.issuedAt,
        })
        .from(quotation)
        .where(and(eq(quotation.id, id), isNull(quotation.deletedAt)))
        .limit(1);

      if (!row) throw new Error("That quotation is not there any more.");
      if (row.issuedAt !== null) throw new Error("This quotation has already been issued.");

      /* Rule 5, where the person can still act on it. The CHECK is the backstop. */
      if (!namesAClient({ clientId: row.clientId ?? undefined, clientName: row.clientName ?? undefined })) {
        throw new Error("Say who this quotation is for before issuing it.");
      }

      const items = await tx
        .select({ id: quotationItem.id })
        .from(quotationItem)
        .where(and(eq(quotationItem.quotationId, id), isNull(quotationItem.deletedAt)));
      if (items.length === 0) {
        throw new Error("There is nothing on this quotation to issue.");
      }

      /*
       * A PRICE AGAINST EVERY QUANTITY, checked here rather than left to the
       * sheet. An issued quotation with a blank rate is a document the customer
       * reads as free, and the "no rate yet" line that looks fine on a screen
       * looks like an offer on paper.
       */
      for (const item of items) {
        const qtys = await tx
          .select({ qty: quotationItemQty.qty, ratePerUnit: quotationItemQty.ratePerUnit })
          .from(quotationItemQty)
          .where(
            and(
              eq(quotationItemQty.quotationItemId, item.id),
              isNull(quotationItemQty.deletedAt),
            ),
          );
        if (qtys.length === 0) throw new Error("Every item needs at least one quantity.");
        if (qtys.some((q) => q.ratePerUnit === null)) {
          throw new Error("Every quantity needs a rate before this can be issued.");
        }
      }

      /*
       * THE NUMBER IS TAKEN HERE, from the quote DATE's financial year rather
       * than today's — the same rule every other series in this system follows,
       * so a quotation dated 29 March does not land in the next year's book
       * because somebody issued it on 2 April.
       */
      const quoteNo = row.quoteNo ?? (await allocateNumber(tx, "QT", row.quoteDate));

      await auditedUpdate(
        actor,
        quotation,
        id,
        { quoteNo, issuedAt: new Date(), status: "Sent" as const },
        tx,
      );
    });

    revalidate(id);
    return { ok: true, error: null, message: "Issued." };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not issue the quotation."));
  }
}

/** Records what the customer said. */
export async function setQuotationStatusAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireQuotationWriter();

    const id = formData.get("id");
    const status = formData.get("status");
    if (typeof id !== "string" || id.length === 0) return fail("Which quotation?");
    if (status !== "Sent" && status !== "Accepted" && status !== "Rejected" && status !== "Expired") {
      return fail("That is not a status a quotation can be in.");
    }

    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ issuedAt: quotation.issuedAt })
        .from(quotation)
        .where(and(eq(quotation.id, id), isNull(quotation.deletedAt)))
        .limit(1);
      if (!row) throw new Error("That quotation is not there any more.");
      /* Nothing can be accepted that was never sent. */
      if (row.issuedAt === null) {
        throw new Error("This quotation has not been issued yet.");
      }
      await auditedUpdate(actor, quotation, id, { status }, tx);
    });

    revalidate(id);
    return { ok: true, error: null, message: "Noted." };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not change the status."));
  }
}

/**
 * Copies a quotation into a fresh draft.
 *
 * The way a price is revised. The issued document keeps its number and its
 * figures, and the new draft gets its own number when it is issued, so there is
 * never more than one paper claiming to be QT-2026-0004.
 */
export async function copyQuotationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireQuotationWriter();

    const id = formData.get("id");
    if (typeof id !== "string" || id.length === 0) return fail("Which quotation?");

    const newId = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(quotation)
        .where(and(eq(quotation.id, id), isNull(quotation.deletedAt)))
        .limit(1);
      if (!row) throw new Error("That quotation is not there any more.");

      const draft = await auditedInsert(
        actor,
        quotation,
        {
          quoteNo: null,
          issuedAt: null,
          status: "Draft" as const,
          /* Today, not the original's date — it is a new offer, not a reprint. */
          quoteDate: new Date().toISOString().slice(0, 10),
          enquiryId: row.enquiryId,
          clientId: row.clientId,
          clientName: row.clientName,
          clientRef: row.clientRef,
          subject: row.subject,
          validityDays: row.validityDays,
          paymentTerms: row.paymentTerms,
          deliveryTerms: row.deliveryTerms,
          freightTerms: row.freightTerms,
          extraTerms: row.extraTerms,
          notes: row.notes,
        },
        tx,
      );

      const items = await tx
        .select()
        .from(quotationItem)
        .where(and(eq(quotationItem.quotationId, id), isNull(quotationItem.deletedAt)));

      for (const item of items) {
        const copy = await auditedInsert(
          actor,
          quotationItem,
          {
            quotationId: draft.id,
            lineNo: item.lineNo,
            itemName: item.itemName,
            specifications: item.specifications,
            remarks: item.remarks,
          },
          tx,
        );
        const qtys = await tx
          .select()
          .from(quotationItemQty)
          .where(
            and(
              eq(quotationItemQty.quotationItemId, item.id),
              isNull(quotationItemQty.deletedAt),
            ),
          );
        for (const q of qtys) {
          await auditedInsert(
            actor,
            quotationItemQty,
            { quotationItemId: copy.id, qty: q.qty, ratePerUnit: q.ratePerUnit },
            tx,
          );
        }
      }

      return draft.id;
    });

    revalidate(newId);
    return { ok: true, error: null, message: "Copied to a new draft.", createdId: newId };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not copy the quotation."));
  }
}

/** Retires a quotation. Soft, like everything else here. */
export async function voidQuotationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireQuotationWriter();

    const id = formData.get("id");
    if (typeof id !== "string" || id.length === 0) return fail("Which quotation?");

    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: quotation.id })
        .from(quotation)
        .where(and(eq(quotation.id, id), isNull(quotation.deletedAt)))
        .limit(1);
      if (!row) throw new Error("That quotation is not there any more.");
      /*
       * The head only. Its items stay as they are, pointing at a retired
       * document — every read filters on the quotation's own deleted_at, and
       * walking the children would make voiding a forty-item quotation eighty
       * writes to no purpose.
       */
      await auditedSoftDelete(actor, quotation, id, tx);
    });

    revalidate(id);
    return { ok: true, error: null, message: "Quotation voided." };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not void the quotation."));
  }
}
