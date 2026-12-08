import Link from "next/link";

import { formatQty } from "@/lib/format";
import type { OrderSplit } from "@/modules/dashboard/queries";

/**
 * The order book as a ring — four slices, drawn in SVG.
 *
 * NO CHART LIBRARY. This is four arcs and a number; recharts would add about
 * 90 kB to the first screen everybody opens, and would have to be a client
 * component, for something `stroke-dasharray` already does. The same reasoning
 * holds for the bars beside it.
 *
 * A SLICE WITH NO ROWS IS NOT DRAWN AND NOT LISTED. Rendering "Cancelled 0%"
 * invites the reader to wonder what they are missing; a factory with nothing
 * cancelled should see a legend of three.
 */

const R = 54;
const CIRC = 2 * Math.PI * R;

type Slice = { key: string; label: string; n: number; colour: string; href?: string };

export function OrderDonut({ split, canSeeItems }: { split: OrderSplit; canSeeItems: boolean }) {
  const slices: Slice[] = [
    {
      key: "delivered",
      label: "Delivered",
      n: split.delivered,
      colour: "var(--on-time)",
      href: "/items?status=Closed",
    },
    {
      key: "production",
      label: "In production",
      n: split.inProduction,
      colour: "var(--primary)",
      href: "/items",
    },
    {
      key: "not-started",
      label: "Not started",
      n: split.notStarted,
      colour: "var(--at-risk)",
      href: "/items",
    },
    {
      key: "cancelled",
      label: "Cancelled",
      n: split.cancelled,
      colour: "var(--muted-foreground)",
      href: "/items?status=Cancelled",
    },
  ].filter((s) => s.n > 0);

  const total = split.total;

  // Where each arc starts, as a running total. Drawn from twelve o'clock.
  let offset = 0;
  const arcs = slices.map((s) => {
    const share = total === 0 ? 0 : s.n / total;
    const arc = { ...s, share, dash: share * CIRC, offset };
    offset += share * CIRC;
    return arc;
  });

  return (
    <div className="rounded-lg border px-4 py-3.5">
      <p className="text-muted-foreground text-[12px] font-medium">Order book</p>

      {total === 0 ? (
        <p className="text-muted-foreground mt-3 text-[13px]">
          No purchase-order items yet. Every slice of this appears as orders are captured.
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-4">
          <div className="relative shrink-0">
            <svg viewBox="0 0 128 128" className="size-[132px] -rotate-90">
              {/* The track, so a nearly-empty ring still reads as a ring. */}
              <circle
                cx="64"
                cy="64"
                r={R}
                fill="none"
                stroke="var(--muted)"
                strokeWidth="16"
                opacity={0.6}
              />
              {arcs.map((a) => (
                <circle
                  key={a.key}
                  cx="64"
                  cy="64"
                  r={R}
                  fill="none"
                  stroke={a.colour}
                  strokeWidth="16"
                  strokeDasharray={`${a.dash} ${CIRC - a.dash}`}
                  strokeDashoffset={-a.offset}
                />
              ))}
            </svg>

            <div className="absolute inset-0 grid place-items-center">
              <div className="text-center">
                <p className="text-[22px] leading-none font-semibold tracking-tight tabular-nums">
                  {formatQty(total)}
                </p>
                <p className="text-muted-foreground text-[11px]">items</p>
              </div>
            </div>
          </div>

          <ul className="min-w-[9rem] flex-1 space-y-1.5">
            {arcs.map((a) => {
              const row = (
                <>
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: a.colour }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">{a.label}</span>
                  <span className="tabular-nums">{formatQty(a.n)}</span>
                  <span className="text-muted-foreground w-11 text-right tabular-nums">
                    {(a.share * 100).toFixed(1)}%
                  </span>
                </>
              );

              return (
                <li key={a.key} className="text-[13px]">
                  {canSeeItems && a.href ? (
                    <Link href={a.href} className="flex items-center gap-2 hover:underline">
                      {row}
                    </Link>
                  ) : (
                    <span className="flex items-center gap-2">{row}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="text-muted-foreground/70 mt-3 border-t pt-2.5 text-[11px]">
        Every item ever captured. &ldquo;In production&rdquo; is standing at a stage that is floor
        work; &ldquo;not started&rdquo; is open but not yet on it.
      </p>
    </div>
  );
}
