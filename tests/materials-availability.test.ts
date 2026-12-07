import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Tx } from "@/db/audit";
import { isPaperish } from "@/modules/materials/paper";

import { inRollback, uniq } from "./helpers";

/**
 * In stock, out of stock, and what the picker opens on — section P9.
 *
 * Three different kinds of test, because the three claims are reachable in
 * three different ways. The database one is the important one: every screen
 * decision here rests on a paper at zero being PRESENT with a zero, not
 * missing from the view, and that is a property of the view's joins rather
 * than of any code in this repo.
 */

function source(...parts: string[]): string {
  return readFileSync(join(process.cwd(), ...parts), "utf8");
}

/* -------------------------------------------------------------------------- */
/* What counts as paper                                                        */
/* -------------------------------------------------------------------------- */

describe("isPaperish", () => {
  const row = (categoryName: string | null, unit: string) => ({ categoryName, unit });

  it("takes the category named Paper", () => {
    expect(isPaperish(row("Paper", "Sheet"))).toBe(true);
    expect(isPaperish(row("Paper", "Kg"))).toBe(true);
  });

  it("also takes anything measured in sheets, whatever it is filed under", () => {
    // A board bought and issued by the sheet is paper to everyone who handles
    // it, and `listPaperOptions` says the same thing in SQL. If this stops
    // being true, that query has to change in the same commit.
    expect(isPaperish(row("Miscellaneous", "Sheet"))).toBe(true);
    expect(isPaperish(row(null, "Sheet"))).toBe(true);
  });

  it("leaves ink, chemical and the rest of the store out", () => {
    expect(isPaperish(row("Ink", "Kg"))).toBe(false);
    expect(isPaperish(row("Chemical", "Ltr"))).toBe(false);
    expect(isPaperish(row("Lamination", "Roll"))).toBe(false);
    expect(isPaperish(row(null, "Nos"))).toBe(false);
  });

  it("is not fooled by a category that merely contains the word", () => {
    // The rule is equality, not a substring. "Paper Cone" is not paper.
    expect(isPaperish(row("Paper Cone", "Nos"))).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Zero is a number, not an absence                                            */
/* -------------------------------------------------------------------------- */

async function paperFixture(tx: Tx) {
  const [cat] = (
    await tx.execute(
      sql`insert into material_category (code, name) values (${uniq("C")}, 'Paper') returning id`,
    )
  ).rows as { id: string }[];
  const [typ] = (
    await tx.execute(
      sql`insert into material_type (code, name) values (${uniq("T")}, 'Sbs Paper') returning id`,
    )
  ).rows as { id: string }[];

  const add = async (name: string) => {
    const [m] = (
      await tx.execute(
        sql`insert into material (sku, name, category_id, type_id, unit, gsm, size)
            values (${uniq("P-T-")}, ${name}, ${cat!.id}, ${typ!.id}, 'Sheet', 300, '23X36')
            returning id`,
      )
    ).rows as { id: string }[];
    return m!.id;
  };

  return { categoryId: cat!.id, add };
}

async function closingStock(tx: Tx, materialId: string): Promise<string | undefined> {
  const rows = (
    await tx.execute(
      sql`select closing_stock from v_material_stock where material_id = ${materialId}`,
    )
  ).rows as { closing_stock: string }[];
  return rows[0]?.closing_stock;
}

describe("a paper nobody has ever received", () => {
  it("is in the stock view with a zero, not missing from it", async () => {
    await inRollback(async (tx) => {
      const { add } = await paperFixture(tx);
      const neverReceived = await add("Sbs 23x36 300 never received");

      // THE CLAIM THE WHOLE SCREEN RESTS ON. v_material_stock LEFT JOINs the
      // batch figures and COALESCEs them to 0, so a material with no batch at
      // all is a row saying zero. If it ever became an inner join, every
      // never-received paper would vanish from the receive picker — which is
      // the one screen where you need it, because receiving is how it stops
      // being zero.
      expect(await closingStock(tx, neverReceived)).toBe("0");
    });
  });

  it("is counted as out, and a received one as available", async () => {
    await inRollback(async (tx) => {
      const { categoryId, add } = await paperFixture(tx);
      const empty = await add("Sbs empty rack");
      const held = await add("Sbs with sheets");

      await tx.execute(
        sql`insert into material_batch (batch_no, material_id, received_date, qty_received)
            values (${uniq("B-")}, ${held}, '2026-09-01', 1200)`,
      );

      // The same two filters countAvailability uses, against a category that
      // holds exactly one of each.
      const [row] = (
        await tx.execute(
          sql`select count(*) filter (where closing_stock > 0)::int  as available,
                     count(*) filter (where closing_stock <= 0)::int as out
                from v_material_stock
               where category_id = ${categoryId}`,
        )
      ).rows as { available: number; out: number }[];

      expect(row).toEqual({ available: 1, out: 1 });
      expect(await closingStock(tx, empty)).toBe("0");
      expect(Number(await closingStock(tx, held))).toBe(1200);
    });
  });

  it("goes back to out when everything received is issued away", async () => {
    await inRollback(async (tx) => {
      const { add } = await paperFixture(tx);
      const m = await add("Sbs issued flat");

      const [b] = (
        await tx.execute(
          sql`insert into material_batch (batch_no, material_id, received_date, qty_received)
              values (${uniq("B-")}, ${m}, '2026-09-01', 500) returning id`,
        )
      ).rows as { id: string }[];
      await tx.execute(
        sql`insert into material_issue (issue_no, batch_id, issued_on, qty, department)
            values (${uniq("MI-")}, ${b!.id}, '2026-09-02', 500, 'Press')`,
      );

      // Zero by subtraction rather than by never having arrived — the screen
      // must not treat the two differently, because the store does not.
      expect(Number(await closingStock(tx, m))).toBe(0);
    });
  });
});

/* -------------------------------------------------------------------------- */
/* The wiring, which no render test can reach                                  */
/* -------------------------------------------------------------------------- */

describe("the paper screen opens on what the store has", () => {
  const page = source("src", "app", "(app)", "paper", "page.tsx");

  it("defaults to available and only switches on ?stock=out", () => {
    expect(page).toContain('stock === "out" ? "out" : "available"');
  });

  it("counts reorder across both halves, not just the visible one", () => {
    /*
     * `split` comes from countAvailability, which has no availability filter;
     * `rows` is the filtered half. Counting reorder off `rows` would print
     * "4 below reorder level" over a screen hiding the other eleven — and the
     * ones hidden are the likeliest to be below their level, since they are
     * the ones at zero.
     */
    expect(page).toContain("split.reorder");
    expect(page).not.toContain("byType.filter((r) => r.needsReorder)");
  });
});

describe("the receive picker narrows what is listed, never what is reachable", () => {
  const picker = source("src", "components", "materials", "material-picker.tsx");
  const form = source("src", "components", "materials", "grn-form.tsx");

  it("searches every material and separates the ones outside the scope", () => {
    // `matches` is computed over all rows; the scope only splits them after.
    // If this ever filtered BEFORE matching, ink would become unreceivable —
    // and ink, chemical, adhesive and lamination are more than half of every
    // receipt on record.
    expect(picker).toContain("matches.filter((r) => !r.inScope)");
    expect(picker).toContain("const inside = scoping ? matches.filter((r) => r.inScope) : matches");
  });

  it("only offers outside matches once something is typed", () => {
    // With an empty box these would be the rest of the store appended to the
    // list, which is the clutter the scope exists to remove.
    expect(picker).toContain('scoping && query.trim() !== ""');
  });

  it("gives the GRN form a scope object that does not change identity", () => {
    // The row list is memoised against it; built inline it would be a new
    // object every render and the memo would never hold.
    expect(form).toContain("const PAPER_SCOPE = { label: \"Paper\", match: isPaperish }");
    expect(form).toContain("scope={PAPER_SCOPE}");
  });
});
