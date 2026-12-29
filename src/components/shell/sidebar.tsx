"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";

import type { Resource } from "@/auth/roles";
import { Wordmark } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

import { SIDEBAR_COOKIE, SIDEBAR_COOKIE_MAX_AGE } from "./sidebar-cookie";
import { SidebarNav } from "./sidebar-nav";

/**
 * The desktop sidebar, and the one thing it does beyond holding the nav:
 * it collapses.
 *
 * THE CHOICE IS REMEMBERED IN A COOKIE, NOT IN localStorage, and that is the
 * whole reason this component is shaped the way it is. The server layout
 * reads the cookie and renders the sidebar already narrow, so a person who
 * collapsed it yesterday does not watch it snap shut after the page paints.
 * localStorage cannot be read on the server, so it can only ever fix the
 * width after the fact — which is the flicker this avoids.
 *
 * `SameSite=Lax` and a year: it is a layout preference, it travels with
 * ordinary navigation, and nothing about it is sensitive. The name lives in
 * sidebar-cookie.ts so the server layout can import it — see the note there.
 */
export function Sidebar({
  allowed,
  defaultCollapsed,
  shutGroups,
}: {
  allowed: Resource[];
  defaultCollapsed: boolean;
  /**
   * Nav groups folded shut, read from the cookie by the layout for the same
   * no-flicker reason this component reads its own — see the note above. A
   * Set, not an array, because the renderer only ever asks `has`.
   */
  shutGroups: Set<string>;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "open"}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}; samesite=lax`;
  }

  return (
    <aside
      data-collapsed={collapsed || undefined}
      className={cn(
        /*
          STICKY AND FULL HEIGHT. It used to scroll away with the page, so on
          the dashboard — the longest screen in the system — you had to scroll
          back to the top to go anywhere. The nav column itself scrolls
          independently when a role has more entries than fit.
        */
        "bg-muted/25 sticky top-0 hidden h-dvh shrink-0 flex-col border-r transition-[width] duration-200 md:flex",
        collapsed ? "w-[60px]" : "w-56",
      )}
    >
      {/*
        The toggle lives in the HEADER, beside the wordmark. It spent an hour
        at the bottom of the column, which reads well and sits exactly where
        Next's dev indicator floats — unclickable on every developer's screen
        and fine on everybody else's, which is the worst way for a control to
        be broken.

        Collapsed, the header is the button alone: the 22px mark adds nothing
        at that width, and the brand is on the top bar and the sign-in page.
      */}
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b",
          collapsed ? "justify-center px-0" : "justify-between px-4",
        )}
      >
        {collapsed ? null : <Wordmark size={22} />}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="text-muted-foreground hover:bg-muted hover:text-foreground grid size-7 place-items-center rounded-md transition-colors"
        >
          {collapsed ? (
            <PanelLeftOpen className="size-[17px]" strokeWidth={1.75} />
          ) : (
            <PanelLeftClose className="size-[17px]" strokeWidth={1.75} />
          )}
        </button>
      </div>

      <div className={cn("flex-1 overflow-x-hidden overflow-y-auto", collapsed ? "px-1.5" : "px-2")}>
        <SidebarNav allowed={allowed} collapsed={collapsed} shutGroups={shutGroups} />
      </div>

      {collapsed ? null : (
        <div className="text-muted-foreground/60 border-t px-4 py-2.5 text-[11px]">
          The Print Zone
        </div>
      )}
    </aside>
  );
}
