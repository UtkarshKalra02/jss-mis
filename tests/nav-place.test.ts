import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { NAV, navPlace } from "@/components/shell/nav";

/**
 * navPlace resolves a URL to its sidebar group and entry, and the page header
 * builds every breadcrumb in the system out of the answer. If it resolves the
 * wrong entry the crumbs point somewhere real and wrong, which is worse than
 * no crumbs at all — so the nested routes are tested by name rather than
 * assumed to fall out of the prefix match.
 */
describe("navPlace puts a route in the sidebar", () => {
  it("finds a list screen", () => {
    const p = navPlace("/materials");
    expect(p?.group.key).toBe("store");
    expect(p?.item.label).toBe("Materials");
  });

  it("finds the group of a detail screen under it", () => {
    const p = navPlace("/materials/9f3c1a7e-0000-4000-8000-000000000000");
    expect(p?.group.key).toBe("store");
    expect(p?.item.href).toBe("/materials");
  });

  /*
   * THE LONGEST-PREFIX RULE, which is the whole reason this is not a one-line
   * `find`. Two pairs of entries nest inside each other, and a plain first-match
   * would put both children under their parent — so "Import from Excel" would
   * breadcrumb as Purchase Orders and the Scorecard as My Tasks.
   */
  it("prefers the nested entry over its parent", () => {
    expect(navPlace("/purchase-orders/import")?.item.label).toBe("Import from Excel");
    expect(navPlace("/purchase-orders")?.item.label).toBe("Purchase Orders");
    expect(navPlace("/delegation/scorecard")?.item.label).toBe("Scorecard");
    expect(navPlace("/delegation")?.item.label).toBe("My Tasks");
  });

  it("does not match a sibling that merely shares a prefix string", () => {
    // /paper must not resolve via a startsWith on some other entry, and a made
    // -up route under a real one still belongs to that one.
    expect(navPlace("/paper")?.item.label).toBe("Paper");
    expect(navPlace("/purchase-orders-archive")).toBeNull();
  });

  it("returns null for a page outside the nav", () => {
    // /change-password lives outside the shell on purpose, and the header is
    // expected to render with no crumbs rather than throw.
    expect(navPlace("/change-password")).toBeNull();
    expect(navPlace("/")).toBeNull();
  });

  it("resolves every nav entry to itself", () => {
    // The cheap sweep: if an entry cannot find its own href, no page under it
    // will get crumbs either.
    for (const group of NAV) {
      for (const item of group.items) {
        const p = navPlace(item.href);
        expect(p?.item.href, item.href).toBe(item.href);
        expect(p?.group.key, item.href).toBe(group.key);
      }
    }
  });

  /*
   * The four job-work screens are the reason the grouping changed, and the
   * crumbs are where a person actually sees that they belong together.
   */
  it("gives the job-work screens one trail", () => {
    for (const href of ["/job-work-out", "/job-work-in", "/job-work-parties", "/dues"]) {
      expect(navPlace(href)?.group.heading, href).toBe("Job work");
    }
  });
});

/*
 * EVERY SCREEN MUST BE NAVIGABLE AWAY FROM, and this is the test that caught
 * the one that was not.
 *
 * Removing thirty-two hand-written back links on 29 Dec 2026 was safe only
 * because the layout now renders a trail on every page. /press-runs/[id] was
 * the exception: no sidebar entry, no entry prefixing it, so the trail
 * rendered nothing and the screen lost its only way out. A sweep of all
 * sixty-two routes found it in a second; reading the diff would not have, and
 * nobody has signed in to the deployed app to notice.
 *
 * The sweep stays, because the next screen reached only by a link has the same
 * hole and nothing else in the suite would say so.
 */
describe("no screen is a dead end", () => {
  const APP = join(process.cwd(), "src", "app", "(app)");

  /** Every route with a page, with [id] segments flattened to a stand-in. */
  function routes(dir: string, prefix = ""): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      // Route groups and private folders add no URL segment.
      if (e.name.startsWith("(") || e.name.startsWith("_")) {
        out.push(...routes(join(dir, e.name), prefix));
        continue;
      }
      const here = `${prefix}/${e.name.startsWith("[") ? "x" : e.name}`;
      if (existsSync(join(dir, e.name, "page.tsx"))) out.push(here);
      out.push(...routes(join(dir, e.name), here));
    }
    return out;
  }

  /*
   * /forbidden is the one allowed exception and it is correct: an error page
   * has no place in the hierarchy, so the crumbs render nothing rather than
   * invent a parent. Anything else appearing here is a screen somebody can
   * reach and cannot leave.
   */
  const ALLOWED_WITHOUT_A_TRAIL = new Set(["/forbidden"]);

  it("every route resolves to a sidebar trail", () => {
    const all = routes(APP);
    expect(all.length, "the route sweep found nothing — the walk is broken").toBeGreaterThan(40);

    const orphans = all.filter(
      (r) => navPlace(r) === null && !ALLOWED_WITHOUT_A_TRAIL.has(r),
    );
    expect(
      orphans.sort(),
      "these screens render no breadcrumb and have no back link — add the route " +
        "to LINKED_ONLY in nav.ts, pointing at the entry it belongs under",
    ).toEqual([]);
  });

  it("a press run belongs under the item tracker", () => {
    // Reached only by a link from the tracker, and deliberately given no
    // sidebar row of its own: it is one print run covering several jobs, a
    // thing you open rather than a register you browse.
    const p = navPlace("/press-runs/8c21a0de-0000-4000-8000-000000000000");
    expect(p?.item.href).toBe("/items");
    expect(p?.group.heading).toBe("Pre-press");
  });
});
