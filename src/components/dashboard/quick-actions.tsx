import { FilePlus2, PackageMinus, Printer, Truck, Workflow, Wallet } from "lucide-react";
import Link from "next/link";

import type { Resource } from "@/auth/roles";

/**
 * The four or five things people come here to start.
 *
 * EVERY TILE IS PERMISSION-CHECKED against the same role matrix the sidebar
 * reads, so this cannot become a second place that offers somebody a screen
 * they are not allowed to open. A tile nobody may use is not dimmed — it is
 * absent; this is a shortcut strip, and a shortcut to a 403 is not one.
 *
 * They are all deep links to forms that already exist. Nothing here is new
 * behaviour, which is the only reason a panel of big buttons is worth its
 * space: it saves three clicks on the things done twenty times a day.
 */

const ACTIONS: { resource: Resource; label: string; href: string; icon: typeof Printer }[] = [
  { resource: "purchase_order", label: "New order", href: "/purchase-orders/new", icon: FilePlus2 },
  { resource: "job_card", label: "Job card", href: "/job-cards", icon: Printer },
  { resource: "material", label: "Issue material", href: "/materials/issue", icon: PackageMinus },
  { resource: "stage_update", label: "Stage update", href: "/stage-update", icon: Workflow },
  { resource: "dispatch", label: "Dispatch", href: "/dispatch/new", icon: Truck },
  { resource: "petty_cash", label: "Petty cash", href: "/petty-cash", icon: Wallet },
];

export function QuickActions({ allowed }: { allowed: ReadonlySet<Resource> }) {
  const mine = ACTIONS.filter((a) => allowed.has(a.resource));
  if (mine.length === 0) return null;

  return (
    <div className="rounded-lg border px-4 py-3.5">
      <p className="text-muted-foreground text-[12px] font-medium">Quick actions</p>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {mine.map((a) => (
          <Link
            key={a.href}
            href={a.href}
            className="hover:border-primary/40 hover:bg-primary/[0.04] flex flex-col items-center gap-2 rounded-lg border px-2 py-3.5 text-center transition-colors"
          >
            <span className="bg-primary/10 text-primary grid size-9 place-items-center rounded-lg">
              <a.icon className="size-[18px]" strokeWidth={2} />
            </span>
            <span className="text-[12px] leading-tight font-medium">{a.label}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
