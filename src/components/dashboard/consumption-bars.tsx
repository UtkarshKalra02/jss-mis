import { formatQty } from "@/lib/format";
import { CONSUMPTION_DAYS, type ConsumptionLine } from "@/modules/dashboard/queries";

/**
 * What the store issued, by category.
 *
 * THE BARS ARE SCALED AGAINST THE BIGGEST ROW, NOT AGAINST A TOTAL, and there
 * is no percentage anywhere on this panel. Paper is counted in sheets, ink in
 * kilos, chemicals in litres: adding them produces a number that is 99.6%
 * paper and means nothing. Each row therefore carries its own unit, and the
 * bar says "this one is bigger than that one" and no more.
 */
export function ConsumptionBars({ lines }: { lines: ConsumptionLine[] }) {
  const peak = Math.max(...lines.map((l) => l.qty), 1);

  return (
    <div className="rounded-lg border px-4 py-3.5">
      <p className="text-muted-foreground text-[12px] font-medium">
        Issued from store ({CONSUMPTION_DAYS} days)
      </p>

      {lines.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-[13px]">
          Nothing has been issued in the last {CONSUMPTION_DAYS} days.
        </p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {lines.slice(0, 6).map((l) => (
            <li key={l.category}>
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate">{l.category}</span>
                <span className="text-muted-foreground shrink-0 tabular-nums">
                  {formatQty(l.qty)} <span className="text-[11px]">{l.units}</span>
                </span>
              </div>
              <div className="bg-muted mt-1 h-2 overflow-hidden rounded-full">
                <div
                  className="bg-primary h-full rounded-full"
                  style={{ width: `${Math.max(2, (l.qty / peak) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="text-muted-foreground/70 mt-3 border-t pt-2.5 text-[11px]">
        Issues only — a stock correction is not consumption. Each row is in its own unit, so the
        bars compare sizes, not shares of one total.
      </p>
    </div>
  );
}
