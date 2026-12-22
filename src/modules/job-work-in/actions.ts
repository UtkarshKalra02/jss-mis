"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import {
  auditedInsert,
  auditedSoftDelete,
  auditedUpdate,
  type Actor,
} from "@/db/audit";
import {
  appSetting,
  client,
  clientPaymentFollowup,
  jobWorkIn,
  jobWorkInReturn,
} from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { allocateNumber } from "@/lib/numbering";

import {
  PAYMENT_CHASE_SETTING_KEY,
  getJobWorkIn,
  getPaymentChaseAfterDays,
} from "./queries";
import {
  parseBilling,
  parseId,
  parsePartyFlag,
  parsePaymentFollowUp,
  parseReceiveIn,
  parseReturnOut,
  paymentChaseWindowSchema,
} from "./validation";

/**
 * Writes for job work coming in (section P19).
 *
 * NO EDIT OF A RECEIVED CONSIGNMENT, for the reason the outward register gives:
 * their challan is a piece of paper in somebody else's hand and editing our copy
 * would make the two disagree. A wrong quantity is corrected by voiding the
 * return that was typed against it, not by rewriting what arrived.
 *
 * BILLING IS AN UPDATE, NOT AN INSERT, and it is the one place this module
 * mutates a row. A bill date and number are facts about the consignment that
 * become known later, like a tool arriving in P15 — not events with a history.
 * The audit wrapper records who set them and when, which is the history that
 * matters.
 *
 * NO AMOUNT IS ACCEPTED ANYWHERE IN THIS FILE. Nothing here takes a rupee
 * figure, because none is stored (22 Dec 2026, and brief rule 5).
 */

export type FormState = {
  ok: boolean;
  error: string | null;
  message?: string;
};

const ok = (message?: string): FormState => ({ ok: true, error: null, message });
const fail = (error: string): FormState => ({ ok: false, error });

function revalidate() {
  revalidatePath("/job-work-in");
  revalidatePath("/dues");
  revalidatePath("/dashboard");
}

async function requireJobWorkInWriter(): Promise<Actor> {
  const user = await requireAccess("job_work_in", "write");
  return { id: user.id, role: user.role };
}

/** Records their material arriving. */
export async function receiveInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseReceiveIn(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const created = await db.transaction(async (tx) => {
      const challanNo = await allocateNumber(tx, "JWI", v.receivedAt.slice(0, 10));
      return auditedInsert(
        actor,
        jobWorkIn,
        {
          challanNo,
          clientId: v.clientId,
          description: v.description,
          stageCode: v.stageCode,
          // IST, like every other timestamp this system records by hand: Vercel
          // runs in UTC and would otherwise log the lorry arriving five and a
          // half hours early.
          receivedAt: new Date(`${v.receivedAt}+05:30`),
          receivedQty: Number(v.receivedQty),
          unit: v.unit,
          promisedBack: v.promisedBack,
          theirChallanNo: v.theirChallanNo,
          remarks: v.remarks,
        },
        tx,
      );
    });

    revalidate();
    return ok(
      `${created.challanNo} recorded: ${Number(v.receivedQty).toLocaleString("en-IN")} ${v.unit} in for ${v.stageCode.toLowerCase()}.`,
    );
  } catch (error) {
    return fail(actionError(error, "Could not record that arrival."));
  }
}

/** Records material going back to the party. */
export async function returnOutAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseReturnOut(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const job = await getJobWorkIn(v.jobWorkInId);
    if (!job) return fail("That consignment is no longer in the register.");

    await auditedInsert(
      actor,
      jobWorkInReturn,
      {
        jobWorkInId: v.jobWorkInId,
        returnedAt: new Date(`${v.returnedAt}+05:30`),
        returnedQty: Number(v.returnedQty),
        ourChallanNo: v.ourChallanNo,
        remarks: v.remarks,
      },
    );

    revalidate();

    const back = Number(v.returnedQty);
    const balance = job.balanceQty - back;
    return ok(
      balance > 0
        ? `${back.toLocaleString("en-IN")} ${job.unit} back to ${job.clientName}. ${balance.toLocaleString("en-IN")} still here.`
        : balance === 0
          ? `${back.toLocaleString("en-IN")} ${job.unit} back — all of ${job.clientName}'s material has gone. It now needs billing.`
          : `${back.toLocaleString("en-IN")} ${job.unit} back, which is ${Math.abs(balance).toLocaleString("en-IN")} MORE than arrived. Check the figures.`,
    );
  } catch (error) {
    return fail(actionError(error, "Could not record that return."));
  }
}

/** Voids a return. The row stays, struck through — non-negotiable 7. */
export async function voidReturnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That return could not be identified.");

    await auditedSoftDelete(actor, jobWorkInReturn, parsed.data.id);

    revalidate();
    return ok("Return voided. It stays on the record, struck through.");
  } catch (error) {
    return fail(actionError(error, "Could not void that return."));
  }
}

/**
 * Records that a bill was raised in Busy, or that it was settled.
 *
 * REFERENCES, NOT AMOUNTS. `billRef` is the number Busy gave the invoice; this
 * register holds a pointer to that document and never a copy of its figures.
 */
export async function billingAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_billing", "write");

    const parsed = parseBilling(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const job = await getJobWorkIn(v.jobWorkInId);
    if (!job) return fail("That consignment is no longer in the register.");

    await auditedUpdate({ id: actor.id, role: actor.role }, jobWorkIn, v.jobWorkInId, {
      billedOn: v.billedOn,
      billRef: v.billRef,
      paidOn: v.paidOn,
      paymentRef: v.paymentRef,
    });

    revalidate();

    if (v.paidOn) {
      return ok(`Settled. ${job.clientName} drops off the payment follow-up list.`);
    }
    if (v.billedOn) {
      const due = new Date(`${v.billedOn}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + job.paymentTermsDays);
      return ok(
        `Bill ${v.billRef} recorded. Due ${due.toISOString().slice(0, 10)} on ${job.paymentTermsDays}-day terms.`,
      );
    }
    return ok("Billing cleared on this consignment.");
  } catch (error) {
    return fail(actionError(error, "Could not save the billing details."));
  }
}

/**
 * Records one payment chase against a PARTY.
 *
 * Against the party and not the bill, by decision: one phone call covers
 * everything they owe. Append-only, so there is no edit and no void — the
 * correction for a wrong note is the next note.
 */
export async function paymentFollowUpAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_billing", "write");

    const parsed = parsePaymentFollowUp(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const [party] = await db
      .select({ id: client.id, name: client.name })
      .from(client)
      .where(eq(client.id, v.clientId))
      .limit(1);
    if (!party) return fail("That party is no longer on the list.");

    await auditedInsert(
      { id: actor.id, role: actor.role },
      clientPaymentFollowup,
      {
        clientId: v.clientId,
        chasedAt: new Date(`${v.chasedAt}+05:30`),
        note: v.note,
        promisedPayBy: v.promisedPayBy,
      },
    );

    revalidate();

    return ok(
      v.promisedPayBy
        ? `Follow-up recorded. ${party.name} says they will pay by ${v.promisedPayBy} — they drop off the list until that day passes.`
        : `Follow-up recorded against ${party.name}. No date given, so they stay on the list.`,
    );
  } catch (error) {
    return fail(actionError(error, "Could not record that follow-up."));
  }
}

/**
 * Ticks or unticks a party as one that sends material for job work.
 *
 * PRADEEP MAY DO THIS HIMSELF, by decision (22 Dec 2026). He had `client:
 * "read"` and could not have flagged a party he was about to bill. Rather than
 * widen `client` to write — which would also let him rename a client and change
 * their payment terms, neither of which was asked for — this is its own
 * resource covering this one column.
 */
export async function partyFlagAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_party", "write");

    const parsed = parsePartyFlag(formData);
    if (!parsed.success) return fail("That party could not be identified.");
    const v = parsed.data;

    const [party] = await db
      .select({ id: client.id, name: client.name, doesJobWork: client.doesJobWork })
      .from(client)
      .where(eq(client.id, v.clientId))
      .limit(1);
    if (!party) return fail("That party is no longer on the list.");
    if (party.doesJobWork === v.doesJobWork) return ok("No change.");

    await auditedUpdate({ id: actor.id, role: actor.role }, client, v.clientId, {
      doesJobWork: v.doesJobWork,
    });

    revalidatePath("/clients");
    revalidatePath(`/clients/${v.clientId}`);
    revalidate();

    return ok(
      v.doesJobWork
        ? `${party.name} is now marked as a job-work party.`
        : `${party.name} is no longer marked as a job-work party. Their existing consignments and bills are untouched.`,
    );
  } catch (error) {
    return fail(actionError(error, "Could not save that."));
  }
}

/** Changes how long between payment chase calls. ADMIN only. */
export async function savePaymentChaseWindowAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("admin", "write");

    const parsed = paymentChaseWindowSchema.safeParse(formData.get("paymentChaseAfterDays"));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);

    const next = parsed.data;
    if (next === (await getPaymentChaseAfterDays())) return ok("No change.");

    const [row] = await db
      .select({ id: appSetting.id })
      .from(appSetting)
      .where(eq(appSetting.key, PAYMENT_CHASE_SETTING_KEY))
      .limit(1);
    if (!row) return fail("The payment-chase setting row is missing. Re-run the migrations.");

    await auditedUpdate({ id: actor.id, role: actor.role }, appSetting, row.id, {
      value: String(next),
    });

    revalidatePath("/admin/settings");
    revalidate();
    return ok(
      next === 0
        ? "Every party with a bill past terms will now show as needing a call every day."
        : `Payment follow-up interval set to ${next} ${next === 1 ? "day" : "days"}.`,
    );
  } catch (error) {
    return fail(actionError(error, "Could not save the setting."));
  }
}
