import { inArray } from "drizzle-orm";

import type { Tx } from "@/db/audit";
import { db } from "@/db";
import { appSetting } from "@/db/schema";

import {
  applyRateOverrides,
  RULEBOOK_RATES,
  RATE_SETTING_KEYS,
  type CostingRates,
} from "./rates";

/**
 * Reads the rate master — which, since DD10, SUGGESTS and does not apply.
 *
 * What comes back is shown beside each rate box on the form as "the rulebook
 * said ₹250", and is deliberately NOT put into the box. The figure the costing
 * uses is the one somebody types. Keeping the master alive anyway is what makes
 * "we can change it afterwards" a small change rather than a rebuild: the day
 * these rates are confirmed against real jobs, `createCostingAction` can take
 * them from here instead, and nothing already quoted moves because every sheet
 * carries its own snapshot.
 *
 * WHY NOT app_setting_int(). Because three of these rates are not integers:
 * spot UV is ₹1.25 a sheet, the foiling running charge is ₹1.50, the foiling
 * area factor is 2.5. app_setting stores text, so the values survive; it is the
 * SQL helper that cannot carry them. Parsing here instead costs one query per
 * costing form and keeps the figures exact.
 *
 * A MISSING ROW IS NORMAL, not an error — RULEBOOK_RATES is what sits behind
 * these. A row that does not PARSE is not normal, and comes back in `rejected`
 * so the form can say which setting to go and fix instead of suggesting NaN.
 */
export async function loadSuggestedRates(runner: typeof db | Tx = db): Promise<{
  rates: CostingRates;
  overridden: string[];
  rejected: string[];
}> {
  const keys = Object.values(RATE_SETTING_KEYS);

  const rows = await runner
    .select({ key: appSetting.key, value: appSetting.value })
    .from(appSetting)
    .where(inArray(appSetting.key, keys));

  const stored: Record<string, string> = {};
  for (const row of rows) stored[row.key] = row.value;

  return applyRateOverrides(stored, RULEBOOK_RATES);
}
