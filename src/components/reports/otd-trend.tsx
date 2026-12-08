import Link from "next/link";

import { formatDate, formatPercent } from "@/lib/format";
import type { OtdWeek } from "@/modules/reports/queries";

/**
 * On-time delivery, week by week.
 *
 * THE BAR IS THE PERCENTAGE, on a fixed 0–100 scale rather than one scaled to
 * the best week. A relative scale would redraw 61% as a full-height bar in a
 * bad quarter and make a flat run of poor weeks look like success.
 *
 * NO COLOUR THRESHOLD. Painting a bar green above some line means choosing the
 * line, and nobody at JSS has set one — the same reason the output chart has
 * no target. Every finished bar is one colour; the running week is lighter.
 *
 * A WEEK WITH NO DELIVERIES IS NOT A ZERO. It gets an empty slot and a dash,
 * because 0% says the factory delivered late and the truth is it delivered
 * nothing.
 */
export function OtdTrend({ weeks, focused }: { weeks: OtdWeek[]; focused: string }) {
  const scored = weeks.filter((w) => w.percent !== null);
  const delivered = weeks.reduce((n, w) => n + w.total, 0);

  return (
    <div className="rounded-lg border px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-muted-foreground text-[12px] font-medium">
          On-time delivery ({weeks.length} weeks)
        </p>
        <p className="text-muted-foreground text-[12px] tabular-nums">
          {delivered} delivered
        </p>
      </div>

      {scored.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-[13px]">
          Nothing has been delivered in the last {weeks.length} weeks, so there is no
          percentage to show.
        </p>
      ) : (
        <div className="mt-4 flex h-[150px] items-stretch gap-1.5">
          {weeks.map((w) => {
            const height = w.percent === null ? 0 : Math.max(2, Math.round(w.percent));
            const isFocused = w.weekStart === focused;

            return (
              <Link
                key={w.weekStart}
                href={`/reports/weekly?week=${w.weekStart}`}
                aria-current={isFocused ? "true" : undefined}
                title={
                  w.percent === null
                    ? `Week of ${w.weekStart} — nothing delivered`
                    : `Week of ${w.weekStart} — ${w.onTime} on time of ${w.total}${
                        w.isPartial ? ", week still running" : ""
                      }`
                }
                className={[
                  "flex h-full min-w-0 flex-1 flex-col items-center gap-1.5 rounded-sm px-0.5 py-1 transition-colors",
                  isFocused ? "bg-muted" : "hover:bg-muted/50",
                ].join(" ")}
              >
                <span className="text-muted-foreground text-[10px] tabular-nums">
                  {w.percent === null ? "—" : Math.round(w.percent)}
                </span>

                <div className="flex w-full flex-1 items-end">
                  {w.percent === null ? (
                    <div className="bg-muted h-full w-full rounded-sm" />
                  ) : (
                    <div
                      className={[
                        "w-full rounded-t-sm",
                        w.isPartial ? "bg-primary/45" : "bg-primary",
                        isFocused ? "ring-primary/40 ring-1" : "",
                      ].join(" ")}
                      style={{ height: `${height}%` }}
                    />
                  )}
                </div>

                <span className="text-muted-foreground text-[10px] tabular-nums">
                  {w.weekStart.slice(8)}/{w.weekStart.slice(5, 7)}
                </span>
              </Link>
            );
          })}
        </div>
      )}

      <p className="text-muted-foreground/70 mt-3 border-t pt-2.5 text-[11px]">
        Each bar is the share of that week&rsquo;s deliveries that met their committed date,
        on a 0&ndash;100 scale. Labelled by the Monday. The lighter bar is the week still
        running; a dash is a week with no deliveries at all, which is not the same as 0%.
      </p>
    </div>
  );
}

/** The headline for the week in focus. */
export function WeekHeadline({ week }: { week: OtdWeek }) {
  return (
    <div className="rounded-lg border px-4 py-3.5">
      <p className="text-muted-foreground text-[12px] font-medium">
        Week of {formatDate(week.weekStart)} to {formatDate(week.weekEnd)}
        {week.isPartial ? " — still running" : ""}
      </p>

      <p className="mt-2 text-3xl font-semibold tabular-nums">
        {week.percent === null ? "—" : formatPercent(week.percent, 1)}
      </p>

      <p className="text-muted-foreground mt-1 text-[12px]">
        {week.total === 0
          ? "Nothing was delivered in this week."
          : `${week.onTime} of ${week.total} delivered on time · ${week.late} missed`}
      </p>
    </div>
  );
}
