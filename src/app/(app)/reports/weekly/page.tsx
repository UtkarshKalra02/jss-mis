import type { Metadata } from "next";

import { requireAccess } from "@/auth/guard";
import { OtdMisses } from "@/components/reports/otd-misses";
import { OtdTrend, WeekHeadline } from "@/components/reports/otd-trend";
import {
  lastCompleteWeek,
  otdMisses,
  otdWeekly,
  REPORT_WEEKS,
} from "@/modules/reports/queries";

export const metadata: Metadata = { title: "Weekly OTD · JSS MIS" };

/** YYYY-MM-DD and nothing else — the value goes into SQL as a date. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * On-time delivery, tracked weekly.
 *
 * ONE SOURCE. Every figure here comes from `v_otd`, the same view behind the
 * 30-day tile on the dashboard, so the weekly numbers reconcile with the
 * headline instead of quietly disagreeing with it. Nothing on this page
 * computes lateness; the view decides, once, under the IST rule.
 *
 * OPENS ON THE LAST COMPLETE WEEK, not the running one. A report titled "this
 * week" on a Tuesday is two days of data presented with the authority of
 * seven, and it is the first number anybody would read.
 *
 * The page is read-only and adds no table, no column and no migration. It also
 * does not email anybody: there is no mail provider in this project, and
 * wiring one needs an account and a key that are not mine to create.
 */
export default async function WeeklyOtdPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  await requireAccess("reports_otd");

  const weeks = await otdWeekly(REPORT_WEEKS);

  /*
   * A week from the query string is only honoured if it is one of the weeks
   * this report actually drew. That keeps an arbitrary string out of the date
   * cast, and keeps the URL from addressing a week with no bar to click.
   */
  const requested = (await searchParams).week;
  const valid =
    requested && ISO_DATE.test(requested)
      ? (weeks.find((w) => w.weekStart === requested) ?? null)
      : null;

  const focused = valid ?? lastCompleteWeek(weeks) ?? weeks.at(-1) ?? null;
  const misses = focused ? await otdMisses(focused.weekStart) : [];

  return (
    <div className="space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold">Weekly on-time delivery</h1>
        <p className="text-muted-foreground mt-1 text-[13px]">
          Monday to Sunday, IST. Click a bar to read that week. Opens on the last
          complete week.
        </p>
      </header>

      {focused === null ? (
        <p className="text-muted-foreground rounded-lg border px-4 py-6 text-[13px]">
          No deliveries have been recorded yet, so there is nothing to report on.
        </p>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
            <WeekHeadline week={focused} />
            <OtdTrend weeks={weeks} focused={focused.weekStart} />
          </div>

          <OtdMisses misses={misses} weekStart={focused.weekStart} />
        </>
      )}
    </div>
  );
}
