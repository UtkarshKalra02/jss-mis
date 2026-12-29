"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import type { Resource } from "@/auth/roles";
import { cn } from "@/lib/utils";

import { AWAITING_MIGRATION, BUILT, visibleGroups } from "./nav";
import { NAV_SHUT_COOKIE, SIDEBAR_COOKIE_MAX_AGE } from "./sidebar-cookie";

/**
 * The nav itself — used both by the desktop sidebar and by the mobile drawer.
 *
 * `collapsed` is the desktop sidebar narrowed to icons. The drawer never
 * passes it: a drawer is already a deliberate act, and an icons-only drawer
 * would be a puzzle on the one screen with the least context.
 *
 * COLLAPSED STILL SHOWS GROUPS. The headings become their group's icon with a
 * rule beside it, rather than vanishing — a column of icons with no divisions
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
  shutGroups,
  onNavigate,
}: {
  allowed: Resource[];
  collapsed?: boolean;
  /**
   * Group keys folded shut, read from the cookie by the server layout so they
   * render already folded. The drawer passes none — see `foldable` below.
   */
  shutGroups?: Set<string>;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const groups = visibleGroups(allowed);
  const [shut, setShut] = useState<Set<string>>(() => new Set(shutGroups ?? []));

  /*
   * FOLDING IS A DESKTOP SIDEBAR THING ONLY.
   *
   * Not in the collapsed rail, where a heading is a 14px icon and there is
   * nothing to click that would not be mistaken for a link. Not in the mobile
   * drawer either: the drawer is already a deliberate act, it closes on every
   * navigation, and a fold a person set on their phone would then be waiting
   * for them on the desktop through the same cookie, which is a surprise
   * nobody asked for. `shutGroups` being undefined is how the drawer says so.
   */
  const foldable = !collapsed && shutGroups !== undefined;

  function toggle(key: string) {
    const next = new Set(shut);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setShut(next);
    document.cookie = `${NAV_SHUT_COOKIE}=${[...next].join(",")}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}; samesite=lax`;
  }

  return (
    <nav className={cn("flex flex-col py-4", collapsed ? "gap-3" : "gap-1.5")}>
      {groups.map((group) => {
        const GroupIcon = group.icon;

        /*
         * THE GROUP YOU ARE STANDING IN IS NEVER FOLDED, whatever the cookie
         * says. Otherwise the one row that tells you where you are is the one
         * row you cannot see — and "Stage Update" is highlighted inside a
         * heading that looks shut, which reads as a bug.
         */
        const holdsActive = group.items.some(
          (i) => pathname === i.href || pathname.startsWith(`${i.href}/`),
        );
        const folded = foldable && shut.has(group.key) && !holdsActive;

        return (
          <div key={group.key}>
            {group.heading === null ? null : collapsed ? (
              <div
                className="flex items-center gap-1.5 px-1.5 pt-1.5 pb-1.5"
                title={group.heading}
                aria-label={group.heading}
              >
                <GroupIcon className="text-muted-foreground/50 size-3.5" strokeWidth={2} />
                <span className="bg-border h-px flex-1" />
              </div>
            ) : foldable ? (
              <button
                type="button"
                onClick={() => toggle(group.key)}
                aria-expanded={!folded}
                title={
                  holdsActive && shut.has(group.key)
                    ? `${group.heading} — held open because you are in it`
                    : folded
                      ? `Show ${group.heading}`
                      : `Hide ${group.heading}`
                }
                className="text-muted-foreground/70 hover:text-foreground hover:bg-muted/60 flex w-full items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium tracking-wide uppercase transition-colors"
              >
                <GroupIcon className="size-3.5 shrink-0" strokeWidth={2} />
                <span className="truncate">{group.heading}</span>
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    "ml-auto size-3.5 shrink-0 transition-transform duration-150",
                    folded ? "" : "rotate-90",
                  )}
                  strokeWidth={2}
                />
              </button>
            ) : (
              <p className="text-muted-foreground/70 flex items-center gap-1.5 px-3 pt-1.5 pb-1.5 text-[11px] font-medium tracking-wide uppercase">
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

              A FOLDED GROUP IS NOT RENDERED AT ALL rather than hidden with
              CSS. Keeping the links in the document put every route a role can
              reach into the tab order behind a shut heading, which is a worse
              keyboard experience than the flat list this replaced.
            */}
            {folded ? null : (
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

                  /*
                   * HELD BACK: the screen exists, its migration is not on this
                   * database yet. Shown but inert, and it says exactly that —
                   * "Built in Phase 7" would be a lie to the one person who
                   * hovers it wondering where a screen went.
                   *
                   * The other inert case — a screen nobody has built — no
                   * longer occurs: NAV holds only BUILT ∪ AWAITING_MIGRATION,
                   * pinned by tests/nav-built.test.ts, since the five dimmed
                   * placeholders were removed on 29 Dec 2026. The branch stays
                   * honest for a resource that slips past the test rather than
                   * rendering a link that 404s.
                   */
                  if (!built) {
                    return (
                      <li key={item.href}>
                        <span
                          aria-disabled="true"
                          title={
                            held
                              ? `${item.label} — ready, waiting to be released on this database`
                              : `${item.label} — not built yet`
                          }
                          className={cn(shape, "text-muted-foreground/45 cursor-default")}
                        >
                          <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                          {collapsed ? null : <span className="truncate">{item.label}</span>}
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
                            hairline ring, so it reads as a card standing above
                            a recessed column rather than as one row painted a
                            different colour — which is what Utkarsh asked for,
                            and also the one state on this screen that has to be
                            findable without reading anything.
                          */
                          active
                            ? "bg-background text-primary ring-border font-medium shadow-sm ring-1"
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
            )}
          </div>
        );
      })}
    </nav>
  );
}
