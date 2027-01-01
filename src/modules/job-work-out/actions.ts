"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import { auditedInsert, auditedSoftDelete, auditedUpdate, type Actor } from "@/db/audit";
import {
  appSetting,
  challan,
  challanItem,
  jobWorkFollowup,
  jobWorkOut,
  jobWorkReceipt,
  vendor,
} from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { allocateNumber } from "@/lib/numbering";

import {
  CHASE_AFTER_SETTING_KEY,
  getChaseAfterDays,
  getJobWork,
  whySendOutCannotBeRemoved,
} from "./queries";
import {
  chaseWindowSchema,
  parseFollowUp,
  parseId,
  parseReceive,
  parseSendOut,
  parseVendor,
} from "./validation";

/**
 * Writes for the register of work sent outside (section P17).
 *
 * SIX ACTIONS: send out, record a return, void a return, REMOVE A SEND-OUT
 * RECORDED BY MISTAKE (1 Jan 2027), record a chase (P18), add a vendor. There
 * is deliberately no "edit consignment" and no "mark as closed".
 *
 *   No edit, because a challan has left the building. The quantity on it is
 *   what the vendor received, and editing it afterwards would make the register
 *   disagree with the piece of paper in the vendor's hand — which is the one
 *   copy neither of us controls.
 *
 *   REMOVING IS NOT EDITING. Utkarsh, 1 Jan 2027: *"There should be an option
 *   to remove job work if added by mistake as well."* A typed-in consignment
 *   that never happened is not a challan in a vendor's hand — it is a row that
 *   says goods left when they did not, and leaving it there makes the register
 *   wrong in the direction that matters, since it would chase a vendor for
 *   material nobody sent. So the row can be struck through, with its challan,
 *   but its quantity still cannot be changed.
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
  /**
   * The id of a row this action just created, so a quick-add panel can select
   * it in the field the clerk was already standing in.
   */
  createdId?: string;
};

const ok = (message?: string, createdId?: string): FormState => ({
  ok: true,
  error: null,
  message,
  createdId,
});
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
/*
 * unstable_rethrow IN EVERY CATCH (23 Dec 2026).
 *
 * requireAccess() signs an expired or unauthorised session out by calling
 * redirect(), and redirect() works by THROWING. A catch that swallows it turns
 * "your session ended, log in again" into a flat "could not do that" on the
 * screen the person is already stuck on, with no way to tell the two apart.
 * Found while chasing the Job Work In server error; these four modules had not
 * one rethrow between them.
 */
export async function sendOutAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseSendOut(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const challanNo = await db.transaction(async (tx) => {
      /*
       * RECORDING MATERIAL GOING OUT *IS* WRITING A CHALLAN.
       *
       * Utkarsh, 31 Dec 2026: *"I need all challans which are made to be made
       * here as well... So no challan is lost."* Making the clerk record the
       * movement and then separately write its challan is how one of the two
       * fails to happen. Both are written here, in one transaction, so a
       * consignment cannot exist without the paper that went with it.
       *
       * The number is CHL now, not JW: one register, one gapless sequence, so
       * a missing challan is visible as a missing number. See 0071.
       */
      const no = await allocateNumber(tx, "CHL", v.sentAt.slice(0, 10));

      const [theVendor] = await tx
        .select({ name: vendor.name })
        .from(vendor)
        .where(and(eq(vendor.id, v.vendorId), isNull(vendor.deletedAt)))
        .limit(1);
      if (!theVendor) throw new Error("That vendor is not on the list any more.");

      const movement = await auditedInsert(
        actor,
        jobWorkOut,
        {
          /* The same number the challan below gets, written once, here. */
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

      const doc = await auditedInsert(
        actor,
        challan,
        {
          challanNo: no,
          /* The date the goods left, not the day somebody typed it. */
          challanDate: v.sentAt.slice(0, 10),
          kind: "Material out for a process" as const,
          origin: "Issued here" as const,
          /*
           * The NAME, copied, not a reference to the vendor row. The sheet a
           * vendor is holding must not change under them if somebody renames
           * the vendor next month.
           */
          partyName: theVendor.name,
          jobWorkOutId: movement.id,
          remarks: v.remarks,
        },
        tx,
      );

      await auditedInsert(
        actor,
        challanItem,
        {
          challanId: doc.id,
          lineNo: 1,
          /*
           * What is actually moving. The stage is the reason it is moving, and
           * on the vendor's copy that reason is the instruction — "for
           * lamination" is the whole point of the consignment.
           */
          description: `For ${v.stageCode}`,
          qty: String(Number(v.sentQty).toFixed(2)),
          unit: v.unit,
        },
        tx,
      );

      return no;
    });

    revalidate();
    revalidatePath("/challans");
    return ok(`${challanNo} — ${Number(v.sentQty).toLocaleString("en-IN")} ${v.unit} sent out, challan written.`);
  } catch (error) {
    unstable_rethrow(error);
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
    unstable_rethrow(error);
    return fail(actionError(error, "Could not record that return."));
  }
}

/**
 * Records one chase (section P18).
 *
 * NO EDIT AND NO VOID, because the table is append-only. A follow-up typed
 * wrong is corrected the way a wrong stage event is: by recording what really
 * happened next. There is no quantity here to get wrong by a factor of ten,
 * which is the reason job_work_receipt is soft-deletable and this is not.
 *
 * The reply names the consequence rather than confirming the click: a promise
 * moves the date lateness is measured against, and the person should be told
 * which date that now is — otherwise the consignment silently leaves the chase
 * list and looks like it was forgotten.
 */
export async function followUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseFollowUp(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const consignment = await getJobWork(v.jobWorkOutId);
    if (!consignment) return fail("That consignment is no longer in the register.");
    if (consignment.isClosed) {
      return fail("That consignment is already back in full — there is nothing to chase.");
    }

    await auditedInsert(actor, jobWorkFollowup, {
      jobWorkOutId: v.jobWorkOutId,
      // IST, like sentAt and receivedAt: Vercel runs in UTC and would otherwise
      // record every call five and a half hours early.
      chasedAt: new Date(`${v.chasedAt}+05:30`),
      note: v.note,
      promisedBack: v.promisedBack,
    });

    revalidate();

    return ok(
      v.promisedBack
        ? `Follow-up recorded. ${consignment.vendorName} now promises it back by ${v.promisedBack} — it will drop off the chase list until that day passes.`
        : `Follow-up recorded against ${consignment.challanNo}. No date promised, so it stays on the chase list.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not record that follow-up."));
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
    unstable_rethrow(error);
    return fail(actionError(error, "Could not void that return."));
  }
}

/**
 * Removes a send-out that was recorded by mistake, and the challan with it.
 *
 * IT REFUSES WHEN MATERIAL HAS COME BACK. A consignment with receipts against
 * it is not a typo: somebody counted sheets at the gate and wrote down what
 * arrived. Dragging that into the bin on one click would destroy a real
 * measurement, so it says which receipts to void first and leaves the decision
 * with the person holding the register.
 *
 * THE CHALLAN GOES WITH IT, because send-out writes the movement and its
 * challan in one transaction (0071). Leaving the challan would put a document
 * in the register for goods that never moved, and the register's only job is
 * to be the list of what left. The NUMBER stays spent — the row is struck
 * through, not deleted — so the gap check does not report it missing.
 */
export async function voidSendOutAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That consignment could not be identified.");
    const id = parsed.data.id;

    let withChallan: string | null = null;

    await db.transaction(async (tx) => {
      const why = await whySendOutCannotBeRemoved(id, tx);
      if (why) throw new Error(why);

      /* Chases are about this consignment and nothing else. */
      const chases = await tx
        .select({ id: jobWorkFollowup.id })
        .from(jobWorkFollowup)
        .where(and(eq(jobWorkFollowup.jobWorkOutId, id), isNull(jobWorkFollowup.deletedAt)));
      for (const c of chases) {
        await auditedSoftDelete(actor, jobWorkFollowup, c.id, tx);
      }

      const [doc] = await tx
        .select({ id: challan.id, challanNo: challan.challanNo })
        .from(challan)
        .where(and(eq(challan.jobWorkOutId, id), isNull(challan.deletedAt)))
        .limit(1);
      if (doc) {
        await auditedSoftDelete(actor, challan, doc.id, tx);
        withChallan = doc.challanNo;
      }

      await auditedSoftDelete(actor, jobWorkOut, id, tx);
    });

    revalidate();
    revalidatePath("/challans");
    return ok(
      withChallan
        ? `Send-out removed, and challan ${withChallan} with it. Both stay on the record, struck through.`
        : "Send-out removed. It stays on the record, struck through.",
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not remove that send-out."));
  }
}

/* -------------------------------------------------------------------------- */
/* The vendor master                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Changes how long silence is allowed to run before a chase is due (P18).
 *
 * ADMIN ONLY, and it exists because the figure is MINE AND UNVERIFIED. Seven
 * days was an estimate; the last two thresholds invented in this system — the
 * petty cash cap and its confirm level — were both wrong, and both were only
 * corrected because somebody who knows the factory gave a real number. This
 * puts that correction ten seconds away instead of one deploy away.
 *
 * The view reads it through app_setting_int(), so the register, the chase list
 * and the dashboard tile all change together. There is no second copy.
 */
export async function saveChaseWindowAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("admin", "write");

    const parsed = chaseWindowSchema.safeParse(formData.get("chaseAfterDays"));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);

    const next = parsed.data;
    if (next === (await getChaseAfterDays())) return ok("No change.");

    const [row] = await db
      .select({ id: appSetting.id })
      .from(appSetting)
      .where(eq(appSetting.key, CHASE_AFTER_SETTING_KEY))
      .limit(1);

    if (!row) return fail("The chase-window setting row is missing. Re-run the migrations.");

    await auditedUpdate({ id: actor.id, role: actor.role }, appSetting, row.id, {
      value: String(next),
    });

    revalidatePath("/admin/settings");
    revalidatePath("/job-work-out");
    revalidatePath("/dashboard");
    return ok(
      next === 0
        ? "Anything still out with no promised date will now be chased from the day it leaves."
        : `Chase window set to ${next} ${next === 1 ? "day" : "days"}.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save the setting."));
  }
}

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

    const created = await auditedInsert(actor, vendor, {
      name: v.name,
      phone: v.phone,
      contact: v.contact,
      remarks: v.remarks,
    });

    revalidate();
    /*
     * The id travels back so a quick-add panel beside the "Where it went" box
     * can select the vendor it just made (23 Dec 2026). The vendor master
     * screen ignores it, which costs nothing.
     */
    return ok(`${v.name} added.`, created.id);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not add that vendor."));
  }
}
