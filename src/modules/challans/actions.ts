"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import { auditedInsert, auditedSoftDelete, auditedUpdate, type Actor } from "@/db/audit";
import { challan, challanItem } from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { allocateNumber } from "@/lib/numbering";

import { challanSchema, readChallanForm } from "./validation";

export type FormState = {
  ok: boolean;
  error: string | null;
  message?: string;
  createdId?: string;
};

const fail = (error: string): FormState => ({ ok: false, error });

function revalidate(id?: string) {
  revalidatePath("/challans");
  if (id) {
    revalidatePath(`/challans/${id}`);
    revalidatePath(`/challans/${id}/edit`);
  }
}

/** Whoever may send goods out may write the challan that goes with them. */
async function requireChallanWriter(): Promise<Actor> {
  const user = await requireAccess("challan", "write");
  return { id: user.id, role: user.role };
}

async function writeLines(
  actor: Actor,
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  challanId: string,
  items: ReturnType<typeof challanSchema.parse>["items"],
) {
  const existing = await tx
    .select({ id: challanItem.id })
    .from(challanItem)
    .where(and(eq(challanItem.challanId, challanId), isNull(challanItem.deletedAt)));
  /* Replace wholesale rather than diff — the partial indexes are `where
     deleted_at is null`, so retired rows stop colliding at once. */
  for (const row of existing) await auditedSoftDelete(actor, challanItem, row.id, tx);

  for (const item of items) {
    await auditedInsert(
      actor,
      challanItem,
      {
        challanId,
        lineNo: item.lineNo,
        description: item.description,
        qty: item.qty.toFixed(2),
        unit: item.unit,
        remarks: item.remarks ?? null,
      },
      tx,
    );
  }
}

/**
 * Writes a challan that belongs to no movement.
 *
 * *"a full challan generator for anything that goes out"* — and the other half
 * of the ask, *"if made on paper type the details in the system"*: a challan
 * already written by hand is recorded here with origin "Written on paper", and
 * its printed sheet says so rather than pretending to be the document.
 */
export async function createChallanAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireChallanWriter();

    const parsed = challanSchema.safeParse(readChallanForm(formData));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const result = await db.transaction(async (tx) => {
      /*
       * NUMBERED AT ONCE, unlike a quotation. The goods are leaving, so the
       * challan exists the moment it is written — there is no draft life in
       * which a number could be wasted.
       *
       * A challan written on paper ALSO takes a number here. That is the point:
       * the register's sequence is what makes a lost challan visible, and one
       * recorded without a number would be a hole in exactly the thing being
       * checked. Its own paper number, if it had one, goes in remarks.
       */
      const no = await allocateNumber(tx, "CHL", v.challanDate);

      const doc = await auditedInsert(
        actor,
        challan,
        {
          challanNo: no,
          challanDate: v.challanDate,
          kind: v.kind,
          origin: v.origin,
          partyName: v.partyName,
          partyAddress: v.partyAddress ?? null,
          partyGstin: v.partyGstin ?? null,
          shipTo: v.shipTo ?? null,
          vehicleNo: v.vehicleNo ?? null,
          transporter: v.transporter ?? null,
          ewayBillNo: v.ewayBillNo ?? null,
          remarks: v.remarks ?? null,
        },
        tx,
      );

      await writeLines(actor, tx, doc.id, v.items);
      return { id: doc.id, no };
    });

    revalidate(result.id);
    return {
      ok: true,
      error: null,
      message: `${result.no} written — three copies.`,
      createdId: result.id,
    };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not write that challan."));
  }
}

/**
 * Corrects a challan.
 *
 * THE NUMBER AND THE DATE CANNOT CHANGE. The number is the register's sequence
 * and the date is when the goods moved; letting either be edited would make the
 * gap check meaningless, which is the one thing this register is for. A challan
 * that was wrong in those is voided and written again.
 */
export async function updateChallanAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireChallanWriter();

    const id = formData.get("id");
    if (typeof id !== "string" || id.length === 0) return fail("Which challan?");

    const parsed = challanSchema.safeParse(readChallanForm(formData));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ id: challan.id, jobWorkOutId: challan.jobWorkOutId })
        .from(challan)
        .where(and(eq(challan.id, id), isNull(challan.deletedAt)))
        .limit(1);
      if (!current) throw new Error("That challan is not there any more.");

      await auditedUpdate(
        actor,
        challan,
        id,
        {
          kind: v.kind,
          origin: v.origin,
          partyName: v.partyName,
          partyAddress: v.partyAddress ?? null,
          partyGstin: v.partyGstin ?? null,
          shipTo: v.shipTo ?? null,
          vehicleNo: v.vehicleNo ?? null,
          transporter: v.transporter ?? null,
          ewayBillNo: v.ewayBillNo ?? null,
          remarks: v.remarks ?? null,
        },
        tx,
      );
      await writeLines(actor, tx, id, v.items);
    });

    revalidate(id);
    return { ok: true, error: null, message: "Challan corrected." };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not correct that challan."));
  }
}

/**
 * Voids a challan. The row stays, struck through — non-negotiable 7.
 *
 * Its NUMBER stays spent, which is deliberate: a voided challan leaves no gap,
 * because the gap check is asking "was a number used and its challan lost",
 * and a void is a recorded answer rather than a missing one.
 */
export async function voidChallanAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireChallanWriter();

    const id = formData.get("id");
    if (typeof id !== "string" || id.length === 0) return fail("Which challan?");

    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: challan.id })
        .from(challan)
        .where(and(eq(challan.id, id), isNull(challan.deletedAt)))
        .limit(1);
      if (!row) throw new Error("That challan is not there any more.");
      /* The head only; its lines stay pointing at a voided document, and every
         read filters on the challan's own deleted_at. */
      await auditedSoftDelete(actor, challan, id, tx);
    });

    revalidate(id);
    return { ok: true, error: null, message: "Challan voided." };
  } catch (e) {
    unstable_rethrow(e);
    return fail(actionError(e, "Could not void that challan."));
  }
}
