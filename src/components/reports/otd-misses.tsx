import { formatDate, formatQty } from "@/lib/format";
import type { OtdMiss } from "@/modules/reports/queries";

/**
 * The jobs that missed their committed date in the focused week, worst first.
 *
 * This is the half of the report that can be acted on. "72%" tells a Monday
 * meeting the week was poor; this tells it which six jobs made it poor, whose
 * they were, and by how many days — which is the conversation the number is
 * supposed to start.
 *
 * Days late comes from `v_otd`, not from subtracting dates here. The view
 * already knows the IST rule, and a second subtraction written in a component
 * is how two screens end up one day apart.
 */
export function OtdMisses({ misses, weekStart }: { misses: OtdMiss[]; weekStart: string }) {
  return (
    <div className="rounded-lg border">
      <div className="flex items-baseline justify-between gap-3 px-4 py-3.5">
        <p className="text-muted-foreground text-[12px] font-medium">
          Missed the committed date
        </p>
        <p className="text-muted-foreground text-[12px] tabular-nums">
          {misses.length === 0 ? "none" : `${misses.length} item${misses.length === 1 ? "" : "s"}`}
        </p>
      </div>

      {misses.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-6 text-[13px]">
          Nothing delivered in the week of {formatDate(weekStart)} was late. Either the
          week was clean, or nothing was delivered — the headline above says which.
        </p>
      ) : (
        <div className="overflow-x-auto border-t">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-muted-foreground border-b text-left text-[11px]">
                <th className="px-4 py-2 font-medium">Item</th>
                <th className="px-4 py-2 font-medium">Client</th>
                <th className="px-4 py-2 text-right font-medium">Qty</th>
                <th className="px-4 py-2 font-medium">Committed</th>
                <th className="px-4 py-2 font-medium">Delivered</th>
                <th className="px-4 py-2 text-right font-medium">Days late</th>
              </tr>
            </thead>
            <tbody>
              {misses.map((m) => (
                <tr key={m.poItemId} className="border-b last:border-b-0">
                  <td className="px-4 py-2.5">
                    <span className="block">{m.itemName}</span>
                    <span className="text-muted-foreground text-[11px]">{m.itemCode}</span>
                  </td>
                  <td className="px-4 py-2.5">{m.clientName}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {formatQty(m.orderedQty)}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{formatDate(m.committedDate)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{formatDate(m.fulfilmentDate)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <span className="bg-overdue-bg text-overdue rounded px-1.5 py-0.5 text-[12px] font-medium tabular-nums">
                      {m.daysLate}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-muted-foreground/70 border-t px-4 py-2.5 text-[11px]">
        An item counts in the week its last dispatch completed it. Items nobody gave a
        committed date are not here and are not in the percentage either &mdash; there was
        no promise to miss.
      </p>
    </div>
  );
}
