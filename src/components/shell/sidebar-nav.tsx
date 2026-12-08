"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { Resource } from "@/auth/roles";
import { cn } from "@/lib/utils";

import { AWAITING_MIGRATION, BUILT, visibleGroups } from "./nav";

/**
 * The nav itself — used both by the desktop sidebar and by the mobile drawer.
 *
 * `collapsed` is the desktop sidebar narrowed to icons. The drawer never
 * passes it: a drawer is already a deliberate act, and an icons-only drawer
 * would be a puzzle on the one screen with the least context.
 *
 * COLLAPSED STILL SHOWS GROUPS. The headings become their group's icon with a
 * rule beside it, rather than vanishing — twenty icons in one undivided column
 * is a list nobody can scan, and the groups are the only thing that makes the
 * column readable at a glance.
 *
 * Client component only because the active link needs the current pathname.
 * Which items exist at all is decided on the server and passed in, so the
 * browser is never given a list of routes the user cannot reach.
 */
export function SidebarNav({
  allowed,
  collapsed = false,
  onNavigate,
}: {
  allowed: Resource[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const groups = visibleGroups(allowed);

  return (
    <nav className={cn("flex flex-col py-4", collapsed ? "gap-3" : "gap-5")}>
      {groups.map((group) => {
        const GroupIcon = group.icon;

        return (
          <div key={group.key}>
            {group.heading === null ? null : collapsed ? (
              <div
                className="flex items-center gap-1.5 px-1.5 pb-1.5"
                title={group.heading}
                aria-label={group.heading}
              >
                <GroupIcon className="text-muted-foreground/50 size-3.5" strokeWidth={2} />
                <span className="bg-border h-px flex-1" />
              </div>
            ) : (
              <p className="text-muted-foreground/70 flex items-center gap-1.5 px-3 pb-1.5 text-[11px] font-medium tracking-wide uppercase">
                <GroupIcon className="size-3.5 shrink-0" strokeWidth={2} />
                {group.heading}
              </p>
            )}

            {/*
              KEYED BY href, NOT BY resource. Two entries have shared
              `resource: "material"` since P9 split paper onto its own screen —
              Paper and Materials — and React was warning about duplicate keys
              on every page load, with omitted or duplicated children as the
              documented consequence. The href is what is actually unique about
              a nav entry; the resource is a permission, and nothing says two
              screens cannot sit behind one.
            */}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const built = BUILT.has(item.resource);
                const held = AWAITING_MIGRATION.has(item.resource);
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);

                const shape = cn(
                  "flex h-8 items-center rounded-md text-[13px] transition-all",
                  collapsed ? "justify-center px-0" : "gap-2.5 px-3",
                );

                // Not yet built: shown, but inert. Communicates the shape of
                // the finished system without offering a link that 404s.
                //
                // A HELD-BACK entry is inert for a different reason and says
                // so: the screen exists, its migration is not on this database
                // yet, and "Built in Phase 7" would be a lie to the one person
                // who hovers it wondering where Costing went.
                if (!built) {
                  return (
                    <li key={item.href}>
                      <span
                        aria-disabled="true"
                        title={
                          held
                            ? `${item.label} — ready, waiting to be released on this database`
                            : `${item.label} — built in Phase ${item.phase}`
                        }
                        className={cn(shape, "text-muted-foreground/45 cursor-default")}
                      >
                        <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                        {collapsed ? null : (
                          <>
                            <span className="truncate">{item.label}</span>
                            <span className="ml-auto text-[10px] tabular-nums">P{item.phase}</span>
                          </>
                        )}
                      </span>
                    </li>
                  );
                }

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        shape,
                        /*
                          THE SELECTED ROW IS LIFTED, not just tinted. It sits
                          on the page's own background with a shadow and a
                          hairline ring, so it reads as a card standing above a
                          recessed column rather than as one row painted a
                          different colour — which is what Utkarsh asked for,
                          and also the one state on this screen that has to be
                          findable without reading anything.
                        */
                        active
                          ? "bg-background text-primary ring-border shadow-sm ring-1 font-medium"
                          : "text-foreground/75 hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4 shrink-0" strokeWidth={active ? 2 : 1.75} />
                      {collapsed ? null : <span className="truncate">{item.label}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
