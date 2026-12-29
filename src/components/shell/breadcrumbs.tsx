"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { navPlace } from "./nav";

/**
 * Where you are, on every screen, in the same place and the same words.
 *
 * RENDERED ONCE IN THE LAYOUT, not per page. That is the whole point. Before
 * 29 Dec 2026 this job was done by about thirty hand-written back links —
 * "← Item tracker", "← Job Kitting", "← Purchase orders", each a separate
 * decision somebody made late at night, in three different capitalisations.
 * Putting the trail in the layout means a screen nobody thought about still
 * gets it, and a screen added next year gets it without anybody remembering.
 *
 * THE TRAIL COMES FROM THE SIDEBAR via `navPlace`, so a screen renamed or
 * moved between groups takes its crumbs with it. Two headings were renamed and
 * four screens moved group in the same commit that added this; a page naming
 * its own trail would have been wrong by the end of the afternoon.
 *
 * The leaf is NOT shown. On /materials/abc the trail reads Store → Materials,
 * with Materials a link back to the list — the record's own name is already
 * the <h1> an inch below, and the layout cannot know it anyway. That is
 * exactly the information the back link carried, minus the guesswork about
 * what to call it.
 */
export function Breadcrumbs() {
  const pathname = usePathname();
  const place = navPlace(pathname);

  // No nav entry: /change-password, /forbidden, anything reached only by a
  // link. Rendering nothing is right — a trail to a page that is not in the
  // sidebar would have to invent where it belongs.
  if (place === null) return null;

  const { group, item } = place;
  const onEntryItself = pathname === item.href;

  // Dashboard is the one entry with no group heading, and a lone crumb saying
  // "Dashboard" above an <h1> saying "Dashboard" is noise.
  if (group.heading === null && onEntryItself) return null;

  return (
    <nav aria-label="Breadcrumb" className="text-muted-foreground/80 mb-3 text-[12px]">
      <ol className="flex flex-wrap items-center gap-1">
        {group.heading === null ? null : (
          <>
            {/*
              The group is not a link, and there is nothing to link it to: a
              sidebar group is a heading, not a page. It is here because
              "Materials" means something different under Store than it would
              under Sales, and because the trail should match the shape of the
              nav the person is looking at while they read it.
            */}
            <li>{group.heading}</li>
            <li aria-hidden="true" className="flex items-center">
              <ChevronRight className="size-3" strokeWidth={2} />
            </li>
          </>
        )}

        <li>
          {onEntryItself ? (
            /* A crumb linking to the page you are already on is a dead
               control, so the current screen is plain text. */
            <span className="text-foreground/70">{item.label}</span>
          ) : (
            <Link href={item.href} className="hover:text-foreground hover:underline">
              {item.label}
            </Link>
          )}
        </li>
      </ol>
    </nav>
  );
}
