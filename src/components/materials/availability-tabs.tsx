"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { cn } from "@/lib/utils";

/**
 * In stock, or out of it (P9).
 *
 * THE DEFAULT IS WHAT THE GODOWN HAS. Half the paper on file is at zero —
 * 105 of 218 when this was written — and a screen where every other row is an
 * empty rack is a screen nobody reads to the end of. So the grid opens on
 * what is actually there.
 *
 * WHAT IS OUT IS NOT HIDDEN, THOUGH, because this is the only screen in the
 * system that says a paper needs ordering: the grid sorts `needs_reorder`
 * first and the line above it counts them. A paper at zero is precisely the
 * one somebody has to buy, so it stays one tap away with its count showing,
 * rather than disappearing behind a filter nobody knows is on.
 *
 * Reads and writes `?stock=` beside the type tabs' `?type=` and the search
 * box's `?q=`, so the three compose and the back button works.
 */
export function AvailabilityTabs({
  value,
  available,
  out,
}: {
  /** "" or "available" for in stock, "out" for the empty racks. */
  value: string;
  available: number;
  out: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const go = (next: string) => {
    const q = new URLSearchParams(params.toString());
    if (next) q.set("stock", next);
    else q.delete("stock");
    startTransition(() =>
      router.replace(q.size > 0 ? `${pathname}?${q}` : pathname, { scroll: false }),
    );
  };

  const tabs = [
    { key: "", label: "In stock", n: available },
    { key: "out", label: "Out of stock", n: out },
  ];
  const active = value === "out" ? "out" : "";

  return (
    <div
      role="tablist"
      aria-label="Stock on hand"
      className={cn("flex flex-wrap gap-1", isPending && "opacity-70")}
    >
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button
            key={t.key || "in"}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => go(t.key)}
            className={cn(
              "flex shrink-0 items-baseline gap-1.5 rounded-md border px-3 py-1.5 text-[13px] whitespace-nowrap transition-colors",
              "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
              on
                ? "border-primary bg-primary/10 text-primary font-medium"
                : "hover:bg-muted/50 border-transparent",
            )}
          >
            {t.label}
            <span
              className={cn(
                "text-[11px] tabular-nums",
                on ? "text-primary/70" : "text-muted-foreground",
              )}
            >
              {t.n}
            </span>
          </button>
        );
      })}
    </div>
  );
}
