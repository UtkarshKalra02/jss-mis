import { formatQty } from "@/lib/format";
import { OUTPUT_MONTHS, type OutputMonth } from "@/modules/dashboard/queries";

/**
 * What left the building, month by month.
 *
 * THERE IS NO TARGET LINE, and its absence is the point. The screen this was
 * modelled on draws one above the bars; nothing in this system records a
 * target, so that line could only be drawn from a number somebody invented.
 * When targets are typed in, this is where the line goes.
 *
 * The current month is marked as part-counted rather than left to look like a
 * collapse in output — on the 8th it is eight days against thirty.
 */
export function OutputBars({ months }: { months: OutputMonth[] }) {
  const peak = Math.max(...months.map((m) => m.qty), 1);
  const total = months.reduce((n, m) => n + m.qty, 0);
  const last = months.at(-1);

  return (
    <div className="rounded-lg border px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-muted-foreground text-[12px] font-medium">
          Dispatched ({OUTPUT_MONTHS} months)
        </p>
        <p className="text-muted-foreground text-[12px] tabular-nums">
          {formatQty(total)} pcs
        </p>
      </div>

      {total === 0 ? (
        <p className="text-muted-foreground mt-3 text-[13px]">
          Nothing has been dispatched in the last {OUTPUT_MONTHS} months.
        </p>
      ) : (
        <div className="mt-4 flex h-[132px] items-stretch gap-2">
          {months.map((m) => {
            const height = Math.max(2, Math.round((m.qty / peak) * 100));
            const current = m.month === last?.month;

            return (
              <div key={m.month} className="flex h-full min-w-0 flex-1 flex-col items-center gap-1.5">
                <span className="text-muted-foreground text-[10px] tabular-nums">
                  {m.qty === 0 ? "—" : formatQty(Math.round(m.qty / 1000)) + "k"}
                </span>

                <div className="flex w-full flex-1 items-end">
                  <div
                    className={
                      current
                        ? "bg-primary/45 w-full rounded-t-sm"
                        : "bg-primary w-full rounded-t-sm"
                    }
                    style={{ height: `${height}%` }}
                    title={`${formatQty(m.qty)} pcs on ${formatQty(m.challans)} challans`}
                  />
                </div>

                <span className="text-muted-foreground text-[11px]">{m.label}</span>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-muted-foreground/70 mt-3 border-t pt-2.5 text-[11px]">
        Pieces on issued challans. The lighter bar is this month, still being counted.
      </p>
    </div>
  );
}
