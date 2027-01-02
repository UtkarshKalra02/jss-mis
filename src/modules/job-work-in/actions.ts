"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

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
  challan,
  challanItem,
  jobCard,
  jobCardItem,
  jobWorkIn,
  fabricationOption,
  fabricationOptionValue,
  jobWorkInProcess,
  jobWorkInReturn,
  jobWorkParty,
  jobWorkPartyFollowup,
} from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { todayIST } from "@/lib/dates";
import { allocateNumber } from "@/lib/numbering";
import { paperQtyOut } from "@/modules/job-cards/paper";
import { parseRaiseJobWorkCardForm } from "@/modules/job-cards/validation";

import {
  PAYMENT_CHASE_SETTING_KEY,
  getJobWorkIn,
  getParty,
  getPaymentChaseAfterDays,
  partyCodeTaken,
  whyConsignmentCannotBeRemoved,
} from "./queries";
import {
  parseBilling,
  parseCardLink,
  parseId,
  parseParty,
  parsePaymentFollowUp,
  parseProcess,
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
  /**
   * The id of a record this action just created.
   *
   * Added 23 Dec 2026 so a master can be made FROM THE FIELD THAT NEEDS IT and
   * then selected, the way Busy and Tally let you create a master inside a
   * voucher. Without it the form could create a party and then not know which
   * one it had made, so somebody would still have to find it in the dropdown.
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
  revalidatePath("/job-work-in");
  revalidatePath("/dues");
  revalidatePath("/dashboard");
}

async function requireJobWorkInWriter(): Promise<Actor> {
  const user = await requireAccess("job_work_in", "write");
  return { id: user.id, role: user.role };
}

/**
 * BOTH resources, for anything that brings a job card into being.
 *
 * FLOOR may write job_work_in but only READ job_card. Gating a card-creating
 * action on job_work_in alone would hand FLOOR the power to create job cards,
 * which they have nowhere else in the system — a permission widened by accident
 * rather than by decision. requireAccess redirects to /forbidden on the first
 * one that fails, so the person is told rather than silently refused.
 */
async function requireJobWorkCardWriter(): Promise<Actor> {
  await requireAccess("job_work_in", "write");
  const user = await requireAccess("job_card", "write");
  return { id: user.id, role: user.role };
}

/** Records their material arriving. */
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
export async function receiveInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseReceiveIn(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const created = await db.transaction(async (tx) => {
      const challanNo = await allocateNumber(tx, "JWI", v.receivedAt.slice(0, 10));
      const row = await auditedInsert(
        actor,
        jobWorkIn,
        {
          challanNo,
          partyId: v.partyId,
          description: v.description,
          // IST, like every other timestamp this system records by hand: Vercel
          // runs in UTC and would otherwise log the lorry arriving five and a
          // half hours early.
          receivedAt: new Date(`${v.receivedAt}+05:30`),
          receivedQty: Number(v.receivedQty),
          unit: v.unit,
          promisedBack: v.promisedBack,
          theirChallanNo: v.theirChallanNo,
        },
        tx,
      );

      /*
       * THE PROCESSES GO IN THE SAME TRANSACTION, deliberately.
       *
       * A consignment with no process does not say what we are meant to do with
       * their material, and the schema requires at least one. Inserting the
       * consignment first and the processes afterwards would leave a window —
       * and on a failure, a permanent row — in exactly that state.
       *
       * `seq` is the order they were picked in, which is the order the floor
       * will read them. Not a guess: a multi-select preserves the order the
       * person chose, and if they picked laminate-then-paste that is what they
       * meant.
       */
      /*
       * THE STAGE COMES FROM THE CHOSEN SERVICE, read here rather than taken
       * from the form (0073/0074). A form that posts both invites a mismatch —
       * "stage LAMINATION, kind Binding" — that no amount of client code
       * prevents once somebody posts to the action directly.
       *
       * And the kind is REQUIRED where the option has values, checked against
       * the database because only the database knows which options have them.
       * Recording "Lamination" when the vocabulary can say "Matt" is the exact
       * gap this work was asked to close.
       */
      for (const [i, pick] of v.processes.entries()) {
        const [option] = await tx
          .select({
            id: fabricationOption.id,
            label: fabricationOption.label,
            stageCode: fabricationOption.stageCode,
          })
          .from(fabricationOption)
          .where(and(eq(fabricationOption.id, pick.optionId), isNull(fabricationOption.deletedAt)))
          .limit(1);
        if (!option) throw new Error("That process is not on the list any more.");
        if (!option.stageCode) {
          throw new Error(`${option.label} has no stage on the floor yet, so it cannot be recorded here.`);
        }

        const choices = await tx
          .select({ id: fabricationOptionValue.id })
          .from(fabricationOptionValue)
          .where(
            and(
              eq(fabricationOptionValue.optionId, option.id),
              isNull(fabricationOptionValue.deletedAt),
            ),
          );
        if (choices.length > 0 && !pick.valueId) {
          throw new Error(`Say which ${option.label}.`);
        }

        await auditedInsert(
          actor,
          jobWorkInProcess,
          {
            jobWorkInId: row.id,
            stageCode: option.stageCode,
            fabricationOptionId: option.id,
            fabricationValueId: pick.valueId || null,
            seq: i + 1,
          },
          tx,
        );
      }

      return row;
    });

    revalidate();
    const n = v.processes.length;
    return ok(
      `${created.challanNo} recorded: ${Number(v.receivedQty).toLocaleString("en-IN")} ${v.unit} in for ${n === 1 ? "one process" : `${n} processes`}.`,
    );
  } catch (error) {
    unstable_rethrow(error);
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

    /*
     * SENDING A PARTY'S GOODS HOME IS WRITING THE ONE CHALLAN THEY RECEIVE.
     *
     * It used to be a free-typed box on this form — the only outgoing document
     * in the whole system with no series behind it. 0071 numbers it from the
     * challan register, written in the same transaction as the movement, so a
     * return cannot exist without its paper.
     */
    const challanNo = await db.transaction(async (tx) => {
      const no = await allocateNumber(tx, "CHL", v.returnedAt.slice(0, 10));

      const movement = await auditedInsert(
        actor,
        jobWorkInReturn,
        {
          jobWorkInId: v.jobWorkInId,
          returnedAt: new Date(`${v.returnedAt}+05:30`),
          returnedQty: Number(v.returnedQty),
          /* The same number the challan below gets, written once, here. */
          ourChallanNo: no,
          remarks: v.remarks,
        },
        tx,
      );

      const doc = await auditedInsert(
        actor,
        challan,
        {
          challanNo: no,
          challanDate: v.returnedAt.slice(0, 10),
          kind: "Party's material returned" as const,
          origin: "Issued here" as const,
          /* Copied, so the sheet cannot change under a party who is renamed. */
          partyName: `${job.partyCode} — ${job.partyName}`,
          jobWorkInReturnId: movement.id,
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
           * THEIR OWN DESCRIPTION OF THEIR OWN GOODS, as typed when it
           * arrived. A party reading the challan for material coming back
           * should see the words they sent it in under, not ours.
           */
          description: job.description,
          qty: String(Number(v.returnedQty).toFixed(2)),
          unit: job.unit,
        },
        tx,
      );

      return no;
    });

    revalidate();
    revalidatePath("/challans");

    const back = Number(v.returnedQty);
    const balance = job.balanceQty - back;
    /*
     * THE CHALLAN NUMBER IS SAID OUT LOUD, because the goods are about to leave
     * with it. A clerk who has just recorded a return needs to write that
     * number on the gate pass or quote it to the driver, and sending them to
     * another screen to find it is how it gets written down wrong.
     */
    const wrote = `Challan ${challanNo} written — three copies.`;
    return ok(
      balance > 0
        ? `${back.toLocaleString("en-IN")} ${job.unit} back to ${job.partyName}. ${balance.toLocaleString("en-IN")} still here. ${wrote}`
        : balance === 0
          ? `${back.toLocaleString("en-IN")} ${job.unit} back — all of ${job.partyName}'s material has gone. It now needs billing. ${wrote}`
          : `${back.toLocaleString("en-IN")} ${job.unit} back, which is ${Math.abs(balance).toLocaleString("en-IN")} MORE than arrived. Check the figures. ${wrote}`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not record that return."));
  }
}

/** Voids a return. The row stays, struck through — non-negotiable 7. */
export async function voidReturnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That return could not be identified.");

    let withChallan: string | null = null;

    await db.transaction(async (tx) => {
      await auditedSoftDelete(actor, jobWorkInReturn, parsed.data.id, tx);

      /*
       * AND THE CHALLAN THAT WENT WITH IT. A return writes its challan in the
       * same transaction, so leaving it behind would put a challan in the
       * register for goods that never moved — and the register's whole job is
       * to be the list of what left. Its NUMBER stays spent: the row is struck
       * through, not deleted, so the gap check does not cry wolf.
       */
      const [doc] = await tx
        .select({ id: challan.id, challanNo: challan.challanNo })
        .from(challan)
        .where(and(eq(challan.jobWorkInReturnId, parsed.data.id), isNull(challan.deletedAt)))
        .limit(1);

      if (doc) {
        await auditedSoftDelete(actor, challan, doc.id, tx);
        withChallan = doc.challanNo;
      }
    });

    revalidate();
    revalidatePath("/challans");
    return ok(
      withChallan
        ? `Return voided, and challan ${withChallan} with it. Both stay on the record, struck through.`
        : "Return voided. It stays on the record, struck through.",
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not void that return."));
  }
}

/**
 * Removes a consignment that was recorded by mistake.
 *
 * Utkarsh, 1 Jan 2027: *"There should be an option to remove job work if added
 * by mistake as well."* Until now an arrival could be recorded and never
 * unrecorded: the only way back was a developer with database credentials.
 *
 * IT REFUSES RATHER THAN CASCADES. A consignment with returns against it, or
 * on a job card, or already billed, is not a typo — it is a thing the factory
 * has acted on. Quietly dragging that history into the bin would destroy work
 * somebody did, so each case says what to undo first and leaves the person in
 * control. The one exception is the challan written when the goods went back,
 * and only because the two were written together in one transaction.
 */
export async function voidConsignmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That consignment could not be identified.");
    const id = parsed.data.id;

    await db.transaction(async (tx) => {
      /* One copy of each rule, in the query, so a test can reach it. */
      const why = await whyConsignmentCannotBeRemoved(id, tx);
      if (why) throw new Error(why);

      /* Its processes go with it: they describe this consignment and nothing
         else, and leaving them would orphan rows nothing can reach. */
      const processes = await tx
        .select({ id: jobWorkInProcess.id })
        .from(jobWorkInProcess)
        .where(and(eq(jobWorkInProcess.jobWorkInId, id), isNull(jobWorkInProcess.deletedAt)));
      for (const pr of processes) {
        await auditedSoftDelete(actor, jobWorkInProcess, pr.id, tx);
      }

      await auditedSoftDelete(actor, jobWorkIn, id, tx);
    });

    revalidate();
    return ok("Consignment removed. It stays on the record, struck through.");
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not remove that consignment."));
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
      return ok(`Settled. ${job.partyName} drops off the payment follow-up list.`);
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
    unstable_rethrow(error);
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

    const party = await getParty(v.partyId);
    if (!party) return fail("That party is no longer on the list.");

    await auditedInsert(
      { id: actor.id, role: actor.role },
      jobWorkPartyFollowup,
      {
        partyId: v.partyId,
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
    unstable_rethrow(error);
    return fail(actionError(error, "Could not record that follow-up."));
  }
}

/* -------------------------------------------------------------------------- */
/* The party master                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Adds a job-work party (0062).
 *
 * `job_work_party` USED TO BE A FLAG on the client record and is now a master
 * of its own, because Utkarsh chose a separate list on 22 Dec 2026. The
 * resource name is unchanged, which keeps Pradeep's grant working: he may add
 * and flag a party himself, by decision, and that is still true of adding one
 * outright.
 *
 * The code is checked here before the partial unique index has to refuse it, so
 * a duplicate reads as a sentence rather than a constraint name.
 */
export async function createPartyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_party", "write");

    const parsed = parseParty(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    if (await partyCodeTaken(v.code)) return fail(`Code ${v.code} is already in use.`);

    const created = await auditedInsert({ id: actor.id, role: actor.role }, jobWorkParty, v);

    revalidate();
    return ok(`${created.name} added, paying in ${created.paymentTermsDays} days.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not add that party."));
  }
}

/**
 * Adds a party from the arrival form, with only a name (23 Dec 2026).
 *
 * Utkarsh: "How do you even add the party in this?" — and the answer was that
 * you abandoned what you were typing, went to another screen, scrolled to the
 * bottom, filled in eleven fields, and came back to start again. A lorry does
 * not wait for that.
 *
 * THE CODE IS ALLOCATED, NOT TYPED. The full form still takes a code somebody
 * chose, because a code staff recognise is worth having; but requiring one at
 * the gate makes a person invent a naming scheme while a driver stands there.
 * JWP0001 is a real code they can change later from the party's own screen.
 *
 * Everything else — GSTIN, address, contact, notes — is left for later. This
 * exists so the consignment can be recorded now, which is the only thing that
 * cannot wait.
 */
export async function quickAddPartyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_party", "write");

    const name = String(formData.get("name") ?? "").trim();
    if (name.length === 0) return fail("Give the party a name.");
    if (name.length > 200) return fail("That name is too long.");

    const phone = String(formData.get("contactPhone") ?? "").trim();
    const termsRaw = String(formData.get("paymentTermsDays") ?? "").trim();
    const terms = termsRaw === "" ? 30 : Number(termsRaw.replace(/,/g, ""));
    if (!Number.isInteger(terms) || terms < 0 || terms > 365) {
      return fail("Payment terms must be a whole number of days, up to 365.");
    }

    const created = await db.transaction(async (tx) => {
      const code = await allocateNumber(tx, "JWP");
      return auditedInsert(
        { id: actor.id, role: actor.role },
        jobWorkParty,
        {
          code,
          name,
          contactPhone: phone === "" ? null : phone,
          paymentTermsDays: terms,
        },
        tx,
      );
    });

    revalidate();
    return ok(`${created.name} added as ${created.code}.`, created.id);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not add that party."));
  }
}

/** Edits a job-work party. */
export async function updatePartyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_party", "write");

    const id = String(formData.get("id") ?? "");
    const parsed = parseParty(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    if (await partyCodeTaken(v.code, id)) return fail(`Code ${v.code} is already in use.`);

    await auditedUpdate({ id: actor.id, role: actor.role }, jobWorkParty, id, v);

    revalidate();
    return ok(`${v.name} saved.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save that party."));
  }
}

/**
 * Takes a party out of use.
 *
 * NOT A DELETE. Material can come back from a party long after they stopped
 * sending new work, and their bills can go unpaid longer still, so the row
 * stays and the picker keeps listing them below the active ones.
 */
export async function setPartyActiveAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAccess("job_work_party", "write");

    const id = String(formData.get("id") ?? "");
    const isActive = String(formData.get("isActive") ?? "") === "true";
    if (!id) return fail("That party could not be identified.");

    const party = await getParty(id);
    if (!party) return fail("That party is no longer on the list.");
    if (party.isActive === isActive) return ok("No change.");

    await auditedUpdate({ id: actor.id, role: actor.role }, jobWorkParty, id, { isActive });

    revalidate();
    return ok(
      isActive
        ? `${party.name} is active again.`
        : `${party.name} is no longer active. Their consignments and bills are untouched.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save that."));
  }
}

/* -------------------------------------------------------------------------- */
/* Processes on a consignment                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Adds a process to a consignment that is already here (0062).
 *
 * The floor discovers a fourth process halfway through — "they also want it
 * pasted" — and re-entering the whole consignment to record that would be
 * absurd. `seq` is optional, because a process added late often has no agreed
 * position in the sequence.
 */
export async function addProcessAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseProcess(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    /* Same two rules as recording an arrival, and for the same reason: the
       stage is read from the chosen service rather than trusted from the form,
       and a kind is required wherever the vocabulary has one. */
    const added = await db.transaction(async (tx) => {
      const [option] = await tx
        .select({
          id: fabricationOption.id,
          label: fabricationOption.label,
          stageCode: fabricationOption.stageCode,
        })
        .from(fabricationOption)
        .where(and(eq(fabricationOption.id, v.fabricationOptionId), isNull(fabricationOption.deletedAt)))
        .limit(1);
      if (!option) throw new Error("That process is not on the list any more.");
      if (!option.stageCode) {
        throw new Error(`${option.label} has no stage on the floor yet, so it cannot be recorded here.`);
      }

      const choices = await tx
        .select({ id: fabricationOptionValue.id, value: fabricationOptionValue.value })
        .from(fabricationOptionValue)
        .where(
          and(
            eq(fabricationOptionValue.optionId, option.id),
            isNull(fabricationOptionValue.deletedAt),
          ),
        );
      if (choices.length > 0 && !v.fabricationValueId) {
        throw new Error(`Say which ${option.label}.`);
      }

      await auditedInsert(
        actor,
        jobWorkInProcess,
        {
          jobWorkInId: v.jobWorkInId,
          stageCode: option.stageCode,
          fabricationOptionId: option.id,
          fabricationValueId: v.fabricationValueId || null,
          seq: v.seq ?? null,
        },
        tx,
      );

      const chosen = choices.find((c) => c.id === v.fabricationValueId);
      return chosen ? `${option.label} — ${chosen.value}` : option.label;
    });

    revalidate();
    return ok(`${added} added.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not add that process."));
  }
}

/**
 * Removes a process from a consignment.
 *
 * Soft, like every removal here. A process added in error is a wrong statement
 * about what we are doing, not a record of something that happened — so it is
 * removable, and the removal stays visible.
 */
export async function removeProcessAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkInWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That process could not be identified.");

    await auditedSoftDelete(actor, jobWorkInProcess, parsed.data.id);

    revalidate();
    return ok("Process removed.");
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not remove that process."));
  }
}

/* -------------------------------------------------------------------------- */
/* Job cards                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Puts a consignment onto a job card (0062).
 *
 * Utkarsh, 22 Dec 2026: "The job work should be able to have a job card as
 * well." 0061 kept a party's material out of job cards on the grounds that a
 * card for goods nobody ordered would mean inventing a po_item. That was right
 * about the method and wrong about the conclusion — the floor still needs a
 * sheet of paper telling it what to do with a party's board — so job_card_item
 * gained a second anchor and a CHECK requiring exactly one of the two.
 *
 * CARD ONLY, NO STAGE TRACKING, by his choice. The card exists and prints;
 * progress stays on this register's arrived and returned dates, and one of
 * these cards cannot be moved through Stage Update. That is a real limit and is
 * said out loud on the screen rather than discovered by a press operator.
 */
export async function attachToCardAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkCardWriter();

    const parsed = parseCardLink(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    await auditedInsert(actor, jobCardItem, {
      jobCardId: v.jobCardId,
      jobWorkInId: v.jobWorkInId,
      // po_item_id stays null: the CHECK requires exactly one anchor, and this
      // line's anchor is the consignment.
    });

    revalidate();
    revalidatePath(`/job-cards/${v.jobCardId}`);
    return ok("Added to the job card.");
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not add it to that card."));
  }
}

/**
 * RAISES A JOB CARD FOR A CONSIGNMENT — its own card, not somebody else's.
 *
 * Utkarsh, 24 Dec 2026: "Can the job work has a different job card?" It could
 * not. 0062 made job_card_item able to point at a consignment instead of a PO
 * item, and the printed sheet has had its own band since 22 Dec, but every path
 * that CREATED a card started from a PO item — so a party's material could only
 * ever ride on a card raised for somebody's order.
 *
 * NO MIGRATION. job_card requires nothing but jc_no, and job_card_item nothing
 * but a card and exactly one anchor; planned_date, machine_id and planned_qty
 * are all nullable already. The table has been able to hold one of these cards
 * since 0062 — nothing ever made one.
 *
 * ITS OWN SERIES, JWC, by his choice. Both series land in job_card.jc_no, which
 * is unique text and parses nothing, so they cannot collide.
 *
 * "JUST FOR RECORD AND FOR THE FLOOR", so: no machine, no paper spec, no plate,
 * no press run. A planned date only, and optional at that.
 *
 * CARD ONLY, NO STAGES, confirmed again. stage_event.po_item_id is still NOT
 * NULL, so one of these cards cannot be moved through Stage Update and will not
 * appear on the planning board. The screen says so before the card is raised.
 *
 * `planned_qty` is set to WHAT ARRIVED, because that is what the floor is being
 * asked to process; the printed band reads it as "To run".
 */
export async function raiseCardForConsignmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkCardWriter();

    const parsed = parseRaiseJobWorkCardForm(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const consignment = await getJobWorkIn(v.jobWorkInId);
    if (!consignment) return fail("That consignment is no longer in the system.");

    /*
     * Refused once everything has gone back. A card is an instruction to do
     * something to material that is in the building; raising one for material
     * already returned describes work nobody can do.
     */
    if (consignment.isComplete) {
      return fail(
        `${consignment.challanNo} has all gone back to ${consignment.partyName}. There is nothing here to raise a card for.`,
      );
    }

    const plannedDate = v.plannedDate === "" ? null : v.plannedDate;

    const card = await db.transaction(async (tx) => {
      // The series year comes from the CARD's own date, as JC's does (F10), so
      // a card planned for 29 March belongs to that year's run whether it was
      // raised that week or back-entered in May.
      const jcNo = await allocateNumber(tx, "JWC", plannedDate ?? todayIST());

      /*
       * THE WHOLE SPEC, TYPED IN (1 Jan 2027).
       *
       * Utkarsh: *"when you make the job work job card, it should give options
       * to add all things manually."* This used to write three columns and
       * leave twenty-five NULL, so the card was born empty and its printed
       * sheet came out as ruled lines for somebody to fill in by hand. Nothing
       * can be inherited — a consignment has no design behind it — and for job
       * work JSS sometimes buys the paper or makes the plate itself, which is
       * exactly why those bands were kept on the sheet rather than hidden.
       *
       * The field list is releaseSchema's own, so this card holds what a
       * production card holds and the edit form on the card page goes on
       * working unchanged.
       */
      const created = await auditedInsert(
        actor,
        jobCard,
        {
          jcNo,
          plannedDate,
          status: "Planned",

          paperSize: v.paperSize ?? null,
          paperGsm: v.paperGsm ?? null,
          paperFinish: v.paperFinish ?? null,
          materialId: v.materialId ?? null,
          paperQty: paperQtyOut(v.paperQty),
          paperBundle: v.paperBundle ?? null,
          paperSheetsPerBundle: v.paperSheetsPerBundle ?? null,
          paperParts: v.paperParts ?? null,
          ups: v.ups ?? null,
          paperRemarks: v.paperRemarks ?? null,
          paperSupplyBy: v.paperSupplyBy ?? null,
          plateSupplyBy: v.plateSupplyBy ?? null,
          plateJobId: v.plateJobId ?? null,
          machineId: v.machineId ?? null,

          /* A tick posts "on"; an unticked box posts nothing at all, so absent
             means false rather than unanswered (J11). */
          checklistPaper: v.checklistPaper === "on",
          checklistPlates: v.checklistPlates === "on",
          checklistColour: v.checklistColour === "on",

          execNoOfColours: v.execNoOfColours ?? null,
          execPantone: v.execPantone ?? null,
          fabricationRemarks: v.fabricationRemarks ?? null,
          notes: v.notes ?? null,
        },
        tx,
      );

      await auditedInsert(
        actor,
        jobCardItem,
        {
          jobCardId: created.id,
          jobWorkInId: v.jobWorkInId,
          plannedQty: consignment.receivedQty,
        },
        tx,
      );

      return created;
    });

    revalidate();
    revalidatePath(`/job-cards/${card.id}`);
    revalidatePath("/job-cards");
    return ok(`${card.jcNo} raised for ${consignment.challanNo}.`, card.id);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not raise a card for that consignment."));
  }
}

/** Takes a consignment off a job card. Soft, and visible. */
export async function detachFromCardAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireJobWorkCardWriter();

    const parsed = parseId(formData);
    if (!parsed.success) return fail("That card line could not be identified.");

    await auditedSoftDelete(actor, jobCardItem, parsed.data.id);

    revalidate();
    return ok("Taken off the job card.");
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not take it off that card."));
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
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save the setting."));
  }
}
