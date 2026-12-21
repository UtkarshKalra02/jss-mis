"use server";

import { revalidatePath } from "next/cache";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import { auditedInsert, auditedSoftDelete, type Actor } from "@/db/audit";
import { jobWorkOut, jobWorkReceipt, vendor } from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { allocateNumber } from "@/lib/numbering";

import { getJobWork } from "./queries";
import { parseId, parseReceive, parseSendOut, parseVendor } from "./validation";

/**
 * Writes for the register of work sent outside (section P17).
 *
 * FOUR ACTIONS: send out, record a return, void a return, add a vendor. There
 * is deliberately no "edit consignment" and no "mark as closed".
 *
 *   No edit, because a challan has left the building. The quantity on it is
 *   what the vendor received, and editing it afterwards would make the register
 *   disagree with the piece of paper in the vendor's hand — which is the one
 *   copy neither of us controls.
 *
 *   No close button, because closed is COMPUTED. A consignment is closed when
 *   the receipts add up, and a button saying otherwise would let somebody close
 *   a consignment that is 200 sheets short and lose exactly the fact this
 *   register was built to surface.
 *
 * WHO. `job_work` mirrors `stage_update`, because a consignment sent out IS a
 * stage happening somewhere else: PLANNER, FLOOR, ACCOUNTS, ADMIN and
 * DATA_ENTRY_FULL write, OWNER and ORDER_DESK read. ORDER_DESK is the one I am
 * least sure of — Punit owns the tooling register and its vendors, so he may
 * well want to send a consignment too. One line in roles.ts if so.
 */

export type FormState = {
  ok: boolean;
  error: string | null;
  message?: string;
};

const ok = (message?: string): FormState => ({ ok: true, error: null, message });
const fail = (error: string): FormState => ({ ok: false, error });

function revalidate() {
  revalidatePath("/job-work-out");
}

async function requireJobWorkWriter(): Promise<Actor> {
  const user = await requireAccess("job_work_out", "write");
  return { id: user.id, role: user.role };
}

/* -------------------------------------------------------------------------- */
/* Sending material out                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Records one consignment leaving the building.
 *
 * THE NUMBER AND THE ROW ARE ALLOCATED IN ONE TRANSACTION, the same way a
 * costing number is. A failed insert must not burn a challan number: a gap in
 * JW-2026-#### is a document somebody will go looking for, and it would never
 * be found because it never existed.
 */
export async function sendOutAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseSendOut(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const challanNo = await db.transaction(async (tx) => {
      const no = await allocateNumber(tx, "JW", v.sentAt.slice(0, 10));
      await auditedInsert(
        actor,
        jobWorkOut,
        {
          challanNo: no,
          poItemId: v.poItemId,
          jobCardId: v.jobCardId,
          stageCode: v.stageCode,
          vendorId: v.vendorId,
          // The browser hands over a local wall-clock time with no zone. The
          // factory is in Delhi and so is every person typing into this, so it
          // is read as IST rather than as the server's zone — which on Vercel
          // is UTC, and would silently record every consignment five and a half
          // hours early.
          sentAt: new Date(`${v.sentAt}+05:30`),
          sentQty: Number(v.sentQty),
          unit: v.unit,
          expectedBack: v.expectedBack,
          vendorChallanNo: v.vendorChallanNo,
          remarks: v.remarks,
        },
        tx,
      );
      return no;
    });

    revalidate();
    return ok(`${challanNo} — ${Number(v.sentQty).toLocaleString("en-IN")} ${v.unit} sent out.`);
  } catch (error) {
    return fail(actionError(error, "Could not record that consignment."));
  }
}

/* -------------------------------------------------------------------------- */
/* Receiving it back                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Records one return against a consignment.
 *
 * A RETURN IS NEVER REFUSED FOR BEING MORE THAN IS OWED, and that is a
 * deliberate decision rather than an omission. If 10,000 sheets went out and
 * 10,400 come back, something is wrong — two consignments returned against one
 * challan, or a quantity mistyped on the way out — and a refusal would hide it
 * behind an error message nobody records. The row goes in, the balance goes
 * negative, and the screen shows a negative balance in red. Visible beats tidy,
 * which is the same reasoning the view uses for not clamping with GREATEST.
 */
export async function receiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseReceive(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const consignment = await getJobWork(v.jobWorkOutId);
    if (!consignment) return fail("That consignment is no longer in the register.");

    await auditedInsert(actor, jobWorkReceipt, {
      jobWorkOutId: v.jobWorkOutId,
      receivedAt: new Date(`${v.receivedAt}+05:30`),
      receivedQty: Number(v.receivedQty),
      remarks: v.remarks,
    });

    revalidate();

    const back = Number(v.receivedQty);
    const balance = consignment.balanceQty - back;
    return ok(
      balance > 0
        ? `${back.toLocaleString("en-IN")} ${consignment.unit} received. ${balance.toLocaleString("en-IN")} still out.`
        : balance === 0
          ? `${back.toLocaleString("en-IN")} ${consignment.unit} received — the consignment is complete.`
          : `${back.toLocaleString("en-IN")} ${consignment.unit} received, which is ${Math.abs(balance).toLocaleString("en-IN")} MORE than went out. Check the figures.`,
    );
  } catch (error) {
    return fail(actionError(error, "Could not record that return."));
  }
}

/**
 * Voids a return.
 *
 * Non-negotiable 7: the row stays, struck through, with who voided it and when.
 * A receipt carries a quantity, and there is no "enter the opposite" for 400
 * sheets that were really 4,000 — so voiding and re-entering is the only honest
 * correction, and the wrong figure staying visible is part of the record of how
 * the right one came to be there.
 */
export async function voidReceiptAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That return could not be identified.");

    await auditedSoftDelete(actor, jobWorkReceipt, parsed.data.id);

    revalidate();
    return ok("Return voided. It stays on the record, struck through.");
  } catch (error) {
    return fail(actionError(error, "Could not void that return."));
  }
}

/* -------------------------------------------------------------------------- */
/* The vendor master                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Adds a vendor.
 *
 * It lives on this screen rather than in Admin because the moment somebody
 * needs a vendor is the moment they are recording a consignment to one, and
 * sending them to another screen to create it is how a register ends up with
 * "Misc" in it.
 */
export async function addVendorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseVendor(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    await auditedInsert(actor, vendor, {
      name: v.name,
      phone: v.phone,
      contact: v.contact,
      remarks: v.remarks,
    });

    revalidate();
    return ok(`${v.name} added.`);
  } catch (error) {
    return fail(actionError(error, "Could not add that vendor."));
  }
}
