"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import {
  auditedInsert,
  auditedRestore,
  auditedSoftDelete,
  auditedUpdate,
  type Actor,
} from "@/db/audit";
import { costingSheet } from "@/db/schema";
import { actionError } from "@/lib/action-error";
import { allocateNumber } from "@/lib/numbering";

import { computeCosting } from "./engine";
import { ratesOf, toInput } from "./queries";
import {
  parseCostingId,
  parseCostingRates,
  parseCostingSheet,
  toRateEntries,
  type CostingSheetInput,
} from "./validation";

/**
 * Costing writes — section DD.
 *
 * FIVE ACTIONS: take a costing, edit a draft, approve it (which is what issues
 * the quotation number), void one, and put a voided one back. There is no
 * un-approve, and that is a decision rather than an omission — see
 * approveCostingAction.
 *
 * WHO. `requireAccess("costing", "write")` admits ADMIN, ACCOUNTS and OWNER and
 * nobody else, which is exactly what Utkarsh asked for on 5 Dec 2026: "only
 * visible to owner, accounts and admin and all can write as well". The OWNER's
 * write is the sixth B2 exception and is enforced again inside the audit
 * wrapper, which is the choke point; this guard is what stops the other five
 * roles before a row is read.
 *
 * NOTHING COMPUTED IS WRITTEN. Not a line, not the total, not the price. What
 * IS written at save time is the rate snapshot, because a rate is a fact about
 * the day and not a derivation — see the schema file for why those two
 * statements are consistent.
 *
 * SINCE DD10 THE SNAPSHOT COMES FROM THE FORM, not from the rate master. The
 * master is only what the form SUGGESTED, and a suggestion that was not typed
 * into the box is not a rate this costing used. Taking it from the master here
 * "because the box was left empty" would re-introduce the unverified figures by
 * the back door, which is the one thing this change is for.
 */

export type FormState = {
  ok: boolean;
  error: string | null;
  message?: string;
};

const ok = (message?: string): FormState => ({ ok: true, error: null, message });
const fail = (error: string): FormState => ({ ok: false, error });

async function requireCostingWriter(): Promise<Actor> {
  const user = await requireAccess("costing", "write");
  return { id: user.id, role: user.role };
}

function revalidate(id?: string) {
  revalidatePath("/costing");
  if (id) revalidatePath(`/costing/${id}`);
}

/**
 * The form's values as the columns want them.
 *
 * numeric() columns take STRINGS in drizzle, and the conversion is deliberately
 * one-directional and explicit: `undefined` stays `null`, so a box nobody filled
 * in stays a question in the database instead of becoming a confirmed zero.
 */
function toColumns(v: CostingSheetInput) {
  const money = (n: number | undefined) => (n === undefined ? null : n.toFixed(2));
  const dim = (n: number | undefined) => (n === undefined ? null : n.toFixed(2));

  return {
    clientId: v.clientId ?? null,
    clientName: v.clientName ?? null,
    jobName: v.jobName,
    product: v.product ?? null,

    sheetLengthIn: v.sheetLengthIn.toFixed(2),
    sheetWidthIn: v.sheetWidthIn.toFixed(2),
    gsm: v.gsm,
    paperType: v.paperType ?? null,
    paperRate: money(v.paperRate),

    actualSheets: v.actualSheets,

    /*
     * THE PART, AND THE CARTON (DD14).
     *
     * These were missing. 0054 added the job size to the schema, the form and
     * the validator, and this builder — which lists every column by hand —
     * never got the two lines, so every costing inserted a NULL and the box did
     * nothing at all. tsc cannot catch it: an absent column in a Drizzle insert
     * is a legal partial insert, not a type error. It is the whole argument for
     * the round-trip test added in costing-roles.test.ts, which types a value
     * into the form, saves it, reads the row back and asserts it survived.
     */
    partLengthIn: dim(v.partLengthIn),
    partWidthIn: dim(v.partWidthIn),
    partsPerSheet: v.partsPerSheet,
    jobLengthIn: dim(v.jobLengthIn),
    jobWidthIn: dim(v.jobWidthIn),

    ups: v.ups ?? null,
    quotedQty: v.quotedQty ?? null,

    printingType: v.printingType ?? null,
    coloursNormal: v.coloursNormal,
    coloursMetallicUv: v.coloursMetallicUv,

    lamination: v.lamination,
    varnish: v.varnish,
    hybridUv: v.hybridUv,
    fullUv: v.fullUv,
    spotUv: v.spotUv,
    spotUvFrame: v.spotUvFrame ?? null,

    foiling: v.foiling,
    foilAreaLengthIn: dim(v.foilAreaLengthIn),
    foilAreaWidthIn: dim(v.foilAreaWidthIn),
    foiledSheets: v.foiledSheets ?? null,
    foilBlockCharge: money(v.foilBlockCharge),

    dieCharge: money(v.dieCharge),
    dieCutting: v.dieCutting,
    embossing: v.embossing,
    embossingPolymers: v.embossingPolymers,

    pasting: v.pasting,
    manualPastingCharge: money(v.manualPastingCharge),

    labour: money(v.labour),
    freight: money(v.freight),
    pvc: money(v.pvc),
    hslCoating: money(v.hslCoating),
    primer: money(v.primer),

    marginPct: v.marginPct === undefined ? null : v.marginPct.toFixed(2),
    marginMode: v.marginMode,

    notes: v.notes ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Take a costing                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Saves a new costing as a DRAFT and goes to its sheet.
 *
 * The draft is saved even when inputs are still missing, which is the whole
 * point of the rulebook's NOT FINAL state: a costing is often half-known while
 * somebody rings the supplier for a paper rate, and refusing the save would
 * mean either losing the work or inventing the rate. The sheet names what is
 * still wanted, and the approval refuses until it is answered.
 *
 * The number and the row are allocated in ONE transaction, so a failed insert
 * does not burn a CST number.
 */
export async function createCostingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let created: { id: string; costingNo: string } | null = null;

  try {
    const actor = await requireCostingWriter();

    const parsed = parseCostingSheet(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const v = parsed.data;

    const parsedRates = parseCostingRates(formData);
    if (!parsedRates.success) return fail(parsedRates.error.issues[0]!.message);
    const rates = toRateEntries(parsedRates.data);

    created = await db.transaction(async (tx) => {
      const costingNo = await allocateNumber(tx, "CST");

      const row = await auditedInsert(
        actor,
        costingSheet,
        { ...toColumns(v), costingNo, rates },
        tx,
      );

      return { id: row.id, costingNo: row.costingNo };
    });

    revalidate(created.id);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save that costing."));
  }

  // Outside the try: redirect() throws, and catching it here would turn a
  // successful save into an error message.
  redirect(`/costing/${created.id}?saved=${encodeURIComponent(`${created.costingNo} saved.`)}`);
}

/* -------------------------------------------------------------------------- */
/* Edit a draft                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Changes a draft. REFUSES AN APPROVED SHEET, for everybody.
 *
 * An approved costing is a price somebody has signed off and, in most cases,
 * sent. Editing it would change what the quotation number refers to without
 * changing the number, which is the one failure mode a numbered document cannot
 * survive. Correcting an approved costing means taking a fresh one — the old
 * sheet stays, with its number, as the record of what was quoted.
 *
 * THE RATES ARE PART OF WHAT IS EDITED (DD10). They are boxes on this form, so
 * a correction to one takes effect on this costing — and on no other, because
 * every sheet carries its own snapshot. Nothing anybody else has quoted moves.
 */
export async function updateCostingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireCostingWriter();

    const id = parseCostingId(formData);
    if (!id.success) return fail("That costing could not be identified.");

    const existing = await db.query.costingSheet.findFirst({
      where: (t, { and, eq, isNull }) => and(eq(t.id, id.data.id), isNull(t.deletedAt)),
    });
    if (!existing) return fail("That costing is no longer there.");
    if (existing.status === "Approved") {
      return fail(
        `${existing.costingNo} is approved and cannot be edited — ${existing.quotationNo ?? "its quotation"} refers to these figures. Take a fresh costing instead.`,
      );
    }

    const parsed = parseCostingSheet(formData);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);

    const parsedRates = parseCostingRates(formData);
    if (!parsedRates.success) return fail(parsedRates.error.issues[0]!.message);

    /*
     * THE RATES ARE SAVED ON EDIT, unlike before DD10 — and the reasoning has
     * flipped with them. When they came from the master, refreshing them on
     * edit would have silently re-priced the job at today's figures, so the
     * snapshot was deliberately left alone. Now they come from boxes the person
     * is looking at: leaving them alone would mean a rate they just corrected
     * had no effect, which is worse.
     */
    await auditedUpdate(actor, costingSheet, id.data.id, {
      ...toColumns(parsed.data),
      rates: toRateEntries(parsedRates.data),
    });

    revalidate(id.data.id);
    return ok(`${existing.costingNo} updated.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not update that costing."));
  }
}

/* -------------------------------------------------------------------------- */
/* Approve, which issues the quotation                                         */
/* -------------------------------------------------------------------------- */

/**
 * Approves a costing and allocates its quotation number.
 *
 * THE GATE IS THE ENGINE, not a checklist in this function. Approval runs
 * computeCosting() over the row and refuses if anything is missing, unresolved
 * or in conflict — the rulebook's own safeguard table, enforced at the one
 * moment it matters. That means the list of required inputs lives in exactly
 * one place and this action cannot fall behind it.
 *
 * A MARGIN IS REQUIRED TOO. A costing with no margin is a cost, and a quotation
 * is a price; the database says the same thing in
 * `costing_sheet_approval_complete` so the rule cannot be reached around.
 *
 * THERE IS NO UN-APPROVE. A quotation number, once allocated, must always refer
 * to the same figures — two quotations printed as QT-2026-0004 with different
 * prices is the kind of mistake that is discovered by a customer. So an
 * approved sheet is immutable: a wrong one is VOIDED (it stays, with its
 * number, visible as voided) and a corrected costing is taken fresh. That is
 * the one place in this system where "a mis-action with no way back" is
 * accepted on purpose, and the way back is a new document rather than an edit.
 */
export async function approveCostingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireCostingWriter();

    const id = parseCostingId(formData);
    if (!id.success) return fail("That costing could not be identified.");

    const existing = await db.query.costingSheet.findFirst({
      where: (t, { and, eq, isNull }) => and(eq(t.id, id.data.id), isNull(t.deletedAt)),
    });
    if (!existing) return fail("That costing is no longer there.");
    if (existing.status === "Approved") {
      return fail(`${existing.costingNo} is already approved as ${existing.quotationNo}.`);
    }

    const result = computeCosting(toInput(existing), ratesOf(existing));

    if (result.conflicts.length > 0) {
      return fail(`Fix this first: ${result.conflicts.join(" ")}`);
    }
    if (result.missing.length > 0 || result.unresolved.length > 0) {
      const wanted = [...result.missing, ...result.unresolved];
      return fail(
        `${existing.costingNo} is not final yet. Still needed: ${wanted.join("; ")}`,
      );
    }
    if (existing.marginPct === null) {
      return fail("Set the margin before approving — a quotation is a price, not a cost.");
    }

    const now = new Date();

    /*
     * THE STATUS IS CHECKED AGAIN IN HERE, UNDER A ROW LOCK, and the check
     * above is only a cheap early exit.
     *
     * Approving is the one action that spends something that cannot be unspent:
     * `allocateNumber` moves the QT counter, and a transaction that allocates
     * and then decides not to use the number still leaves the counter moved.
     * The read above happens outside this transaction, so two approvals of the
     * same costing — a double click, or two people on it at once — both saw
     * "Draft", both allocated, and the second overwrote the first's
     * quotation_no. The first number then belonged to nothing: a permanent gap
     * in the series, and a quotation that may already have been printed.
     *
     * `FOR UPDATE` is what closes it. The second transaction blocks on the row
     * until the first commits, then reads status = 'Approved' and leaves
     * WITHOUT touching the counter. Nothing is written on that path, so the
     * transaction commits empty and the caller gets told which number the
     * costing already carries.
     */
    const outcome = await db.transaction(
      async (tx): Promise<{ already: string | null } | { number: string }> => {
        const [locked] = await tx
          .select({ status: costingSheet.status, quotationNo: costingSheet.quotationNo })
          .from(costingSheet)
          .where(eq(costingSheet.id, id.data.id))
          .for("update");

        if (!locked) return { already: null };
        if (locked.status === "Approved") return { already: locked.quotationNo };

        const number = await allocateNumber(tx, "QT");

        await auditedUpdate(
          actor,
          costingSheet,
          id.data.id,
          {
            status: "Approved",
            approvedAt: now,
            approvedBy: actor.id,
            quotationNo: number,
            quotedAt: now,
          },
          tx,
        );

        return { number };
      },
    );

    if ("already" in outcome) {
      return fail(
        outcome.already === null
          ? `${existing.costingNo} is no longer there.`
          : `${existing.costingNo} is already approved as ${outcome.already}.`,
      );
    }

    revalidate(id.data.id);
    return ok(`Approved. Quotation ${outcome.number} is ready to print.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not approve that costing."));
  }
}

/* -------------------------------------------------------------------------- */
/* Void, and un-void                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Voids a costing. Non-negotiable 7: nothing is deleted.
 *
 * An approved sheet CAN be voided, unlike edited — that is the way back from a
 * wrong approval. The row stays with its costing and quotation numbers, so the
 * numbers are never reissued and anyone holding the printed quotation can still
 * be told what happened to it.
 */
export async function voidCostingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireCostingWriter();

    const id = parseCostingId(formData);
    if (!id.success) return fail("That costing could not be identified.");

    const existing = await db.query.costingSheet.findFirst({
      where: (t, { eq }) => eq(t.id, id.data.id),
    });
    if (!existing) return fail("That costing is no longer there.");
    if (existing.deletedAt) return fail("That costing is already voided.");

    await auditedSoftDelete(actor, costingSheet, id.data.id);

    revalidate(id.data.id);
    return ok(
      existing.quotationNo
        ? `${existing.costingNo} voided. ${existing.quotationNo} keeps its number and will not be reissued.`
        : `${existing.costingNo} voided.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not void that costing."));
  }
}

/** Puts a voided costing back. A mis-void with no way back is a worse trap. */
export async function restoreCostingAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireCostingWriter();

    const id = parseCostingId(formData);
    if (!id.success) return fail("That costing could not be identified.");

    const existing = await db.query.costingSheet.findFirst({
      where: (t, { eq }) => eq(t.id, id.data.id),
    });
    if (!existing) return fail("That costing is no longer there.");
    if (!existing.deletedAt) return fail("That costing is not voided.");

    await auditedRestore(actor, costingSheet, id.data.id);

    revalidate(id.data.id);
    return ok(`${existing.costingNo} put back.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not put that costing back."));
  }
}
