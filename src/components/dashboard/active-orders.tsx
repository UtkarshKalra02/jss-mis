import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { StagePill } from "@/components/stages/stage-pill";
import { formatDate, formatQty } from "@/lib/format";
import type { ActiveOrder } from "@/modules/dashboard/queries";

/**
 * The six open items worth looking at first.
 *
 * SORTED BY URGENCY, matching the Item Tracker — see `activeOrders`. A panel
 * that picked its own six would send people to the wrong ones.
 *
 * The quantity shown is what is STILL OWED, not what was ordered: an item
 * 90% delivered is nearly finished, and showing its full order quantity here
 * would make it look like the biggest job on the floor.
 *
 * A row with no committed date is a historical (F8). It says so and is never
 * called late.
 */
export function ActiveOrders({ rows, canSeeItems }: { rows: ActiveOrder[]; canSeeItems: boolean }) {
  return (
    <div className="rounded-lg border px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-muted-foreground text-[12px] font-medium">Needs attention</p>
        {canSeeItems ? (
          <Link
            href="/items"
            className="text-primary flex items-center gap-1 text-[12px] hover:underline"
          >
            All items <ArrowRight className="size-3.5" />
          </Link>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-[13px]">
          Nothing open. Every captured item has been delivered or cancelled.
        </p>
      ) : (
        <ul className="mt-2 divide-y">
          {rows.map((r) => {
            const line = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{r.itemName}</span>
                  <span className="text-muted-foreground block truncate text-[11px]">
                    {r.clientName} · {r.itemCode}
                  </span>
                </span>

                <span className="shrink-0 text-right">
                  <span className="block tabular-nums">{formatQty(r.pendingQty)}</span>
                  <span className="text-muted-foreground block text-[11px]">
                    of {formatQty(r.orderedQty)}
                  </span>
                </span>

                <span className="hidden w-[108px] shrink-0 sm:block">
                  {r.stageName ? (
                    <StagePill name={r.stageName} colour={r.stageColour} />
                  ) : (
                    <span className="text-muted-foreground text-[11px]">no stage yet</span>
                  )}
                </span>

                <span className="w-[86px] shrink-0 text-right text-[11px] tabular-nums">
                  {r.committedDate === null ? (
                    <span className="text-muted-foreground">historical</span>
                  ) : r.isOverdue ? (
                    <span className="text-overdue font-medium">{formatDate(r.committedDate)}</span>
                  ) : r.isAtRisk ? (
                    <span className="text-at-risk font-medium">{formatDate(r.committedDate)}</span>
                  ) : (
                    <span className="text-muted-foreground">{formatDate(r.committedDate)}</span>
                  )}
                </span>
              </>
            );

            return (
              <li key={r.poItemId} className="text-[13px]">
                {canSeeItems ? (
                  <Link
                    href={`/items/${r.poItemId}`}
                    className="flex items-center gap-3 py-2 hover:underline"
                  >
                    {line}
                  </Link>
                ) : (
                  <span className="flex items-center gap-3 py-2">{line}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
