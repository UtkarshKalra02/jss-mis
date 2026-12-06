import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Two costing guards that nothing else in this suite can reach — section DD.
 *
 * THESE ARE TESTS OF THE SOURCE TEXT, and that is a weaker thing than a test of
 * behaviour. They are here because the behaviour is genuinely out of reach:
 *
 *   One is a RACE between two database transactions. Every other test in this
 *   suite runs inside a single transaction that is always rolled back, which is
 *   what makes them safe to run against the real dev branch — and a row lock
 *   taken by one transaction cannot be observed from inside that same one. A
 *   real test would need two connections and a deliberate interleaving.
 *
 *   The other is a REACT RENDER. The form's prefill rule lives in a client
 *   component and this project has no renderer wired up; the validation tests
 *   next door cover what the form POSTS, which is a different question from
 *   what it SHOWS.
 *
 * Both bugs were ordering or conditional mistakes with no type error and no
 * failing test, and both cost real money, so a brittle guard that fails loudly
 * when somebody edits the line back is worth more than nothing. A test that
 * breaks on a harmless reformat is the price; when one does, read what it is
 * pinning before changing the string it looks for.
 */

function source(...parts: string[]): string {
  return readFileSync(join(process.cwd(), ...parts), "utf8");
}

describe("approving allocates a quotation number at most once", () => {
  const actions = source("src", "modules", "costing", "actions.ts");
  const approve = actions.slice(actions.indexOf("export async function approveCostingAction"));

  it("locks the costing row before it spends a number", () => {
    const lock = approve.indexOf('.for("update")');
    const allocate = approve.indexOf('allocateNumber(tx, "QT")');

    expect(lock).toBeGreaterThan(-1);
    expect(allocate).toBeGreaterThan(-1);
    /*
     * THE ORDER IS THE WHOLE BUG. Allocating first and checking after leaves
     * the counter moved on the path that decides not to approve, and a QT
     * number that belongs to no costing is a permanent hole in the series.
     */
    expect(lock).toBeLessThan(allocate);
  });

  it("re-reads the status under that lock, not only before the transaction", () => {
    const tx = approve.slice(approve.indexOf("db.transaction"));
    expect(tx).toContain('.for("update")');
    expect(tx).toContain('locked.status === "Approved"');
  });
});

describe("reopening a costing shows what it holds, not the standard", () => {
  const form = source("src", "components", "costing", "costing-form.tsx");

  it("prefills a divisor on a new costing and never on a saved one", () => {
    /*
     * A blank box posts nothing, so "never typed" and "deliberately cleared"
     * arrive identically. Clearing a divisor is the only way to say "nobody has
     * priced this yet" and make the engine ask for it; without `!editing` the
     * standard figure comes back on reopen and the next save writes it in, so a
     * costing deliberately left not-final reads as final at an unverified rate.
     */
    expect(form).toContain("prefill && !editing");
    expect(form).not.toContain("entered ?? (prefill ? suggestion : undefined)");
  });

  it("passes the editing flag down to every rate box", () => {
    expect(form).toMatch(/<Rate\b[\s\S]{0,200}editing=\{editing\}/);
  });
});
