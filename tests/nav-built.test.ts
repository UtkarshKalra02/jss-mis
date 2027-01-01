import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AWAITING_MIGRATION, BUILT, NAV } from "@/components/shell/nav";
import { parseShutGroups } from "@/components/shell/sidebar-cookie";

/**
 * The sidebar dims any entry not in BUILT. That set is maintained by hand,
 * and the store shipped with its route live and its link dead (section O
 * follow-up). This pins BUILT to the filesystem: an entry is built exactly
 * when its page exists — minus the ones held back by AWAITING_MIGRATION,
 * whose page exists but whose migration is not on production yet.
 */
describe("sidebar entries agree with the routes on disk", () => {
  const appDir = join(process.cwd(), "src", "app", "(app)");
  const pageOf = (href: string) =>
    join(appDir, href.replace(/^\//, ""), "page.tsx");

  for (const group of NAV) {
    for (const item of group.items) {
      const exists = existsSync(pageOf(item.href));
      const held = AWAITING_MIGRATION.has(item.resource);
      const built = exists && !held;

      it(`${item.label} (${item.href}) is ${built ? "built" : held ? "held back" : "not built"}`, () => {
        expect(BUILT.has(item.resource)).toBe(built);
      });
    }
  }

  /*
   * The exception list has to stay expensive to forget. A resource held back
   * after its migration is promoted is a screen nobody can reach from the
   * sidebar, and nothing else in the suite would say so.
   */
  describe("what is held back", () => {
    it("is never also in BUILT — the two sets are the same decision", () => {
      for (const r of AWAITING_MIGRATION) {
        expect(BUILT.has(r), r).toBe(false);
      }
    });

    it("has a page on disk, or it is simply not built and belongs in neither", () => {
      for (const r of AWAITING_MIGRATION) {
        const entry = NAV.flatMap((g) => g.items).find((i) => i.resource === r);
        expect(entry, `${r} is held back but has no nav entry`).toBeDefined();
        expect(existsSync(pageOf(entry!.href)), r).toBe(true);
      }
    });
  });
});

/*
 * THE SIDEBAR SHOWS ONLY SCREENS THAT EXIST (29 Dec 2026).
 *
 * NAV used to carry five dimmed, inert entries for screens nobody had built —
 * Quotations, Invoices, Receipts, AR Ledger, Reports — so a sixth of the
 * column did nothing, and three of them are never getting built because Busy
 * is the book of record for money. Utkarsh asked for the sidebar to read like
 * a proper ERP and chose to hide them.
 *
 * That decision has to be expensive to undo by accident, because the easy
 * thing when adding a screen is to put its nav entry in first and the page in
 * later — which is exactly how the five accumulated. This test is what makes
 * doing that fail loudly instead of quietly dimming a row.
 */
describe("the sidebar holds no screens that do not exist", () => {
  it("every entry is either built or explicitly held back", () => {
    const strays = NAV.flatMap((g) => g.items)
      .filter((i) => !BUILT.has(i.resource) && !AWAITING_MIGRATION.has(i.resource))
      .map((i) => `${i.label} (${i.href})`);

    expect(
      strays,
      "put the screen in BUILT once its page exists, or in AWAITING_MIGRATION " +
        "until its migration is on production — do not leave it dimmed in the nav",
    ).toEqual([]);
  });

  /*
   * Four of the five that CC15 removed, named so that re-adding one is a
   * decision somebody takes against a written record rather than a thing that
   * happens.
   *
   * /quotations IS BACK, and on purpose — Utkarsh asked for the document on
   * 31 Dec 2026 and section EE built it. It left this list by being BUILT, not
   * by the assertion being loosened: the four below still have no screen, and
   * three of them (invoices, receipts, AR) may never get one, because Busy is
   * the book of record for money.
   */
  it("the four remaining placeholders have not come back", () => {
    const hrefs = new Set(NAV.flatMap((g) => g.items).map((i) => i.href));
    for (const gone of ["/invoices", "/receipts", "/ar", "/reports"]) {
      expect(hrefs.has(gone), gone).toBe(false);
    }
  });

  it("/quotations is in the nav because its screen exists", () => {
    /*
     * The rule the list above protects, applied the other way round: an entry
     * earns its place by having a page, and this one checks the page is really
     * there rather than taking the nav's word for it.
     */
    const entry = NAV.flatMap((g) => g.items).find((i) => i.href === "/quotations");
    expect(entry?.resource).toBe("quotation");
    expect(existsSync("src/app/(app)/quotations/page.tsx")).toBe(true);
  });
});

/*
 * THE GROUPING, pinned where it carries a decision rather than a preference.
 *
 * Not every heading — renaming "Insight" to "Reports" should not fail a test.
 * These three are the ones that were wrong for a reason and would go wrong
 * again the same way.
 */
describe("the grouping keeps the decisions that produced it", () => {
  const groupOf = (href: string) =>
    NAV.find((g) => g.items.some((i) => i.href === href))?.key;

  it("all four job-work screens are in one group", () => {
    const keys = new Set(
      ["/job-work-out", "/job-work-in", "/job-work-parties", "/dues"].map(groupOf),
    );
    // They were split across Production and Accounts until 29 Dec 2026, so
    // finding one half meant knowing which half you wanted first.
    expect(keys.size, `job work is spread across ${[...keys].join(", ")}`).toBe(1);
  });

  it("clients sit with sales, not with configuration", () => {
    // A client master is what the order desk opens twenty times a day. Filing
    // it beside Admin put the most-used master in the least-visited group.
    expect(groupOf("/clients")).toBe("sales");
    expect(groupOf("/admin")).toBe("setup");
  });

  it("no group is big enough to need scanning", () => {
    // Orders had grown to eight entries covering two different jobs. Six is
    // the point at which a group stops being readable at a glance; if a new
    // screen pushes one past it, that group wants splitting, not appending.
    for (const g of NAV) {
      expect(g.items.length, `${g.heading ?? g.key} has ${g.items.length} entries`).toBeLessThanOrEqual(6);
    }
  });
});

/*
 * The fold cookie. Worth testing because it is read on the SERVER, where a
 * throw would take the whole shell down rather than render a wrong sidebar —
 * and its input is a string a browser hands back, which nothing validates.
 */
describe("the nav fold cookie survives whatever comes back", () => {
  it("reads a list of keys", () => {
    expect([...parseShutGroups("store,accounts,tasks")].sort()).toEqual([
      "accounts",
      "store",
      "tasks",
    ]);
  });

  it("treats no cookie as nothing folded", () => {
    // The default for a new person, and the reason the cookie stores what is
    // SHUT: a group added next year is in nobody's cookie, so it arrives open.
    expect(parseShutGroups(undefined).size).toBe(0);
    expect(parseShutGroups("").size).toBe(0);
  });

  it("ignores junk rather than throwing", () => {
    // Trailing commas and stray spaces are what a hand-edited cookie looks
    // like; an unknown key is what last year's cookie looks like after a
    // group is renamed. None of it may break the shell.
    expect([...parseShutGroups(" store , , accounts,")].sort()).toEqual(["accounts", "store"]);
    expect(parseShutGroups("a_group_that_no_longer_exists").size).toBe(1);
  });

  it("every group key is a real key, so a cookie can address it", () => {
    for (const g of NAV) {
      expect(g.key, "group keys are the stable handle the cookie stores").toMatch(/^[a-z_]+$/);
    }
    const keys = NAV.map((g) => g.key);
    expect(new Set(keys).size, "two groups sharing a key would fold together").toBe(keys.length);
  });
});
