import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AWAITING_MIGRATION, BUILT, NAV } from "@/components/shell/nav";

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
