"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { db } from "@/db";
import { auditedUpdate, type Actor } from "@/db/audit";
import { appSetting, stage } from "@/db/schema";
import { actionError } from "@/lib/action-error";

import { computeStageChanges } from "./diff";
import {
  AT_RISK_SETTING_KEY,
  AUTO_CLOSE_PCT_SETTING_KEY,
  AUTO_CLOSE_SETTING_KEY,
  getAtRiskWindowDays,
  getAutoCloseBelow,
  getAutoClosePct,
  listStages,
} from "./queries";
import {
  atRiskWindowSchema,
  autoCloseBelowSchema,
  autoClosePctSchema,
  stageRowSchema,
  type StageRowInput,
} from "./validation";

export type FormState = { ok: boolean; error: string | null; message?: string };

const ok = (message?: string): FormState => ({ ok: true, error: null, message });
const fail = (error: string): FormState => ({ ok: false, error });

async function requireAdmin(): Promise<Actor> {
  const user = await requireAccess("admin", "write");
  return { id: user.id, role: user.role };
}

const bool = (formData: FormData, key: string) => formData.get(key) === "on";
const str = (formData: FormData, key: string) => String(formData.get(key) ?? "");

/**
 * Saves the whole stage table in one submission.
 *
 * All fourteen rows post together because the realistic task is "somebody
 * finally timed the floor, here are the numbers" — not editing one stage in
 * isolation. Only rows that actually differ are written, so an accidental save
 * does not stamp fourteen meaningless audit rows.
 *
 * `code` is never read from the form. Stage codes are immutable (C2):
 * stage_event references them by value, so changing one rewrites the history of
 * every item that passed through it.
 */
export async function saveStagesAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAdmin();
    const current = await listStages();

    const submitted = new Map<string, StageRowInput>();

    for (const row of current) {
      const parsed = stageRowSchema.safeParse({
        id: row.id,
        name: str(formData, `name__${row.id}`),
        nameHi: str(formData, `nameHi__${row.id}`),
        sequence: str(formData, `sequence__${row.id}`),
        isOptional: bool(formData, `isOptional__${row.id}`),
        isProcess: bool(formData, `isProcess__${row.id}`),
        appliesTo: str(formData, `appliesTo__${row.id}`),
        targetHours: str(formData, `targetHours__${row.id}`),
        targetHoursVerified: bool(formData, `verified__${row.id}`),
        colour: str(formData, `colour__${row.id}`),
        isActive: bool(formData, `isActive__${row.id}`),
      });

      if (!parsed.success) {
        return fail(`${row.name}: ${parsed.error.issues[0]!.message}`);
      }

      submitted.set(row.id, parsed.data);
    }

    const changes = computeStageChanges(current, submitted);

    if (changes.length === 0) return ok("No changes to save.");

    // One transaction for the whole table: a half-applied stage config is a
    // worse state than none of it applying.
    await db.transaction(async (tx) => {
      for (const change of changes) {
        await auditedUpdate(actor, stage, change.id, change.values, tx);
      }
    });

    revalidatePath("/admin/stages");
    return ok(
      changes.length === 1
        ? `Saved 1 stage (${changes[0]!.name}).`
        : `Saved ${changes.length} stages.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save the stages."));
  }
}

export async function saveAtRiskWindowAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAdmin();

    const parsed = atRiskWindowSchema.safeParse(formData.get("atRiskWindowDays"));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);

    const next = parsed.data;
    if (next === (await getAtRiskWindowDays())) return ok("No change.");

    const [row] = await db
      .select({ id: appSetting.id })
      .from(appSetting)
      .where(eq(appSetting.key, AT_RISK_SETTING_KEY))
      .limit(1);

    if (!row) return fail("The at-risk setting row is missing. Re-run the migrations.");

    await auditedUpdate(actor, appSetting, row.id, { value: String(next) });

    // The views read this through app_setting_int(), so every screen that
    // depends on it changes at once — no deploy, no second copy of the number.
    revalidatePath("/admin/settings");
    revalidatePath("/dashboard");
    return ok(`At-risk window set to ${next} ${next === 1 ? "day" : "days"}.`);
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save the setting."));
  }
}


/**
 * The residual below which a part-delivered item closes itself (T1).
 *
 * Saved here rather than baked into the function because 1500 is a judgement
 * about what is worth re-printing, and that judgement belongs to the person
 * running the factory. The recompute reads it through app_setting_int() on
 * every call, so a change takes effect on the next dispatch or the next
 * nightly run with no deploy.
 *
 * NOTHING IS RECOMPUTED HERE. Raising the threshold does not reach back and
 * close yesterday's residuals on the spot — the nightly recompute does that,
 * within a day. Closing a few hundred items inside a form submission, on a
 * number somebody might be mid-way through typing, is the wrong place for it.
 */
/**
 * The share of the order below which a residual retires itself (0065).
 *
 * Utkarsh, 31 Dec 2026: "If an item is owed below 10% of its original quantity,
 * it should be closed automatically." It sits BESIDE the piece threshold rather
 * than replacing it — both tests must pass — because a flat number alone
 * mis-fires at both ends of an order book running from 700 to 108,000 pieces.
 *
 * WHY THIS FORM EXISTS AT ALL. 0043 justified the piece threshold as a setting
 * on the grounds that "that judgement will change" and Admin can change it
 * without a deploy. That was only half true for the percentage: the row existed
 * and nothing on this screen could edit it. It matters more than usual here —
 * 10% excludes 0043's own founding example, an 1,100 residual on 10,000, by one
 * percentage point.
 *
 * NOTHING IS RECOMPUTED HERE, for the same reason as the piece threshold: the
 * nightly run picks it up within a day, and closing hundreds of items inside a
 * form submission on a half-typed number is the wrong place for it.
 */
export async function saveAutoClosePctAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAdmin();

    const parsed = autoClosePctSchema.safeParse(formData.get("autoClosePct"));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);

    const next = parsed.data;
    if (next === (await getAutoClosePct())) return ok("No change.");

    const [row] = await db
      .select({ id: appSetting.id })
      .from(appSetting)
      .where(eq(appSetting.key, AUTO_CLOSE_PCT_SETTING_KEY))
      .limit(1);

    if (!row) return fail("The auto-close share row is missing. Re-run the migrations.");

    await auditedUpdate(actor, appSetting, row.id, { value: String(next) });

    revalidatePath("/admin/settings");
    revalidatePath("/dashboard");
    return ok(
      next === 0
        ? "Auto-closing switched off. Nothing will close on a residual."
        : next === 100
          ? `The share test is off. Residuals under ${await getAutoCloseBelow()} pieces will close on the piece threshold alone.`
          : `Residuals under ${next}% of the order will close, provided they are also under ${await getAutoCloseBelow()} pieces.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save the setting."));
  }
}

export async function saveAutoCloseBelowAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const actor = await requireAdmin();

    const parsed = autoCloseBelowSchema.safeParse(formData.get("autoCloseBelow"));
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);

    const next = parsed.data;
    if (next === (await getAutoCloseBelow())) return ok("No change.");

    const [row] = await db
      .select({ id: appSetting.id })
      .from(appSetting)
      .where(eq(appSetting.key, AUTO_CLOSE_SETTING_KEY))
      .limit(1);

    if (!row) return fail("The auto-close setting row is missing. Re-run the migrations.");

    await auditedUpdate(actor, appSetting, row.id, { value: String(next) });

    revalidatePath("/admin/settings");
    revalidatePath("/dashboard");
    return ok(
      next === 0
        ? "Auto-closing switched off. Nothing will close on a residual."
        : `Residuals under ${next} pieces will close, provided they are also under ${await getAutoClosePct()}% of the order.`,
    );
  } catch (error) {
    unstable_rethrow(error);
    return fail(actionError(error, "Could not save the setting."));
  }
}
