import { asc, eq, isNull } from "drizzle-orm";

import { db } from "@/db";
import { appSetting, stage } from "@/db/schema";

export type StageRow = {
  id: string;
  code: string;
  name: string;
  /** Devanagari, for the floor plan's Hindi toggle. Null until somebody types it (L3). */
  nameHi: string | null;
  sequence: number;
  isOptional: boolean;
  isProcess: boolean;
  appliesTo: "All" | "New" | "Repeat";
  targetHours: string | null;
  targetHoursVerified: boolean;
  colour: string;
  isActive: boolean;
};

export async function listStages(): Promise<StageRow[]> {
  return db
    .select({
      id: stage.id,
      code: stage.code,
      name: stage.name,
      nameHi: stage.nameHi,
      sequence: stage.sequence,
      isOptional: stage.isOptional,
      isProcess: stage.isProcess,
      appliesTo: stage.appliesTo,
      targetHours: stage.targetHours,
      targetHoursVerified: stage.targetHoursVerified,
      colour: stage.colour,
      isActive: stage.isActive,
    })
    .from(stage)
    .where(isNull(stage.deletedAt))
    .orderBy(asc(stage.sequence));
}

/** How many stages still carry an unmeasured placeholder target (A2). */
export async function unverifiedStageCount(): Promise<number> {
  const rows = await listStages();
  return rows.filter((s) => !s.targetHoursVerified).length;
}

export const AT_RISK_SETTING_KEY = "at_risk_window_days";
export const AUTO_CLOSE_SETTING_KEY = "auto_close_pending_below";
export const AUTO_CLOSE_PCT_SETTING_KEY = "auto_close_pending_below_pct";

export async function getAtRiskWindowDays(): Promise<number> {
  const [row] = await db
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, AT_RISK_SETTING_KEY))
    .limit(1);

  const parsed = Number(row?.value);
  // Matches the fallback baked into app_setting_int() in the views migration,
  // so a missing row degrades the same way in SQL and in TypeScript.
  return Number.isFinite(parsed) ? parsed : 3;
}
/**
 * The residual below which a part-delivered item closes itself (T1).
 *
 * Fallback matches the default baked into app_setting_int() in migration 0043,
 * so a missing row degrades identically in SQL and in TypeScript — the same
 * arrangement as the at-risk window above.
 */
export async function getAutoCloseBelow(): Promise<number> {
  const [row] = await db
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, AUTO_CLOSE_SETTING_KEY))
    .limit(1);

  const parsed = Number(row?.value);
  return Number.isFinite(parsed) ? parsed : 1500;
}

/**
 * The share of the order below which a residual closes itself (0065).
 *
 * BOTH tests must pass, so this and getAutoCloseBelow are a pair rather than
 * alternatives. Fallback matches app_setting_int('auto_close_pending_below_pct',
 * 10) in 0065, so a missing row degrades identically in SQL and TypeScript.
 */
export async function getAutoClosePct(): Promise<number> {
  const [row] = await db
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, AUTO_CLOSE_PCT_SETTING_KEY))
    .limit(1);

  const parsed = Number(row?.value);
  return Number.isFinite(parsed) ? parsed : 10;
}

