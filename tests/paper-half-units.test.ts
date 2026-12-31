import { describe, expect, it } from "vitest";

import type { Tx } from "@/db/audit";
import { auditedInsert, SYSTEM_ACTOR } from "@/db/audit";
import { jobCard, pressRun } from "@/db/schema";
import { paperQtyOut } from "@/modules/job-cards/paper";
import { getPressRun } from "@/modules/press-runs/queries";
import { allocateNumber } from "@/lib/numbering";

import { expectFailure, inRollback } from "./helpers";

/**
 * 0068 — half a ream is a real quantity.
 *
 * Utkarsh, 31 Dec 2026: "Add something like we can use .5 paper units as well
 * in the job card."
 *
 * The arithmetic is covered by paper-count.test.ts with no database. THIS file
 * is about the database and the boundary: that a fraction survives being
 * written and read back, that the CHECK refuses what the validator refuses,
 * and that press_run agrees with job_card — the thing the request did not ask
 * for and which would otherwise have a card reading 2.5 reams and the run
 * sheet printed off it reading 3.
 */

async function card(tx: Tx, paperQty: string | null, extra: Record<string, unknown> = {}) {
  return auditedInsert(
    SYSTEM_ACTOR,
    jobCard,
    {
      jcNo: await allocateNumber(tx, "JC", "2026-12-31"),
      paperQty,
      paperBundle: paperQty === null ? null : "Ream",
      ...extra,
    } as never,
    tx,
  );
}

async function run(tx: Tx, paperQty: string | null) {
  return auditedInsert(
    SYSTEM_ACTOR,
    pressRun,
    {
      runNo: await allocateNumber(tx, "PR", "2026-12-31"),
      runDate: "2026-12-31",
      paperQty,
      paperBundle: paperQty === null ? null : "Ream",
    } as never,
    tx,
  );
}

describe("the database takes a half", () => {
  it("stores and returns a half, a quarter and three quarters", async () => {
    await inRollback(async (tx) => {
      for (const q of ["0.25", "0.50", "0.75", "2.50", "17.25"]) {
        const c = await card(tx, q);
        expect(c.paperQty, q).toBe(q);
      }
    });
  });

  it("refuses anything that is not a multiple of a quarter", async () => {
    await inRollback(async (tx) => {
      /*
       * numeric(12,2) ALONE would have admitted all of these. 2.37 reams is
       * not something anybody hands over, and it would print 1,185 sheets off
       * a typo. The CHECK is asserted BY NAME so that loosening it later is a
       * decision somebody makes rather than a side effect.
       */
      for (const bad of ["2.37", "0.10", "1.01", "2.33"]) {
        const refused = await expectFailure(tx, (sp) => card(sp, bad));
        expect(refused.threw, bad).toBe(true);
        expect(refused.message, bad).toContain("job_card_paper_qty_quarter");
      }
    });
  });

  it("still refuses zero and a negative, which 0068 did not change", async () => {
    await inRollback(async (tx) => {
      // The pre-existing > 0 CHECK had to survive the type change. Postgres
      // rewrote it against numeric; this proves it is still a rule.
      for (const bad of ["0.00", "-0.25"]) {
        const refused = await expectFailure(tx, (sp) => card(sp, bad));
        expect(refused.threw, bad).toBe(true);
        expect(refused.message, bad).toContain("job_card_paper_qty_positive");
      }
    });
  });

  it("holds press_run to exactly the same rule as job_card", async () => {
    await inRollback(async (tx) => {
      const ok = await run(tx, "2.50");
      expect(ok.paperQty).toBe("2.50");

      const refused = await expectFailure(tx, (sp) => run(sp, "2.37"));
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("press_run_paper_qty_quarter");
    });
  });
});

describe("a half reaches the screen as a number", () => {
  it("comes back from getPressRun as 2.5, not as \"2.50\"", async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, "2.50");
      const read = await getPressRun(r.id, tx);

      /*
       * THE WHOLE POINT OF THE BOUNDARY. The driver hands a numeric back as a
       * string; every reader downstream — paperCount, the printed card —
       * multiplies it. "2.50" * 500 happens to work in JavaScript, but
       * "2.50" + 1 is "2.501", and a string flowing where a number is expected
       * is the kind of thing that is right until somebody adds instead of
       * multiplying.
       */
      expect(read!.paperQty).toBe(2.5);
      expect(typeof read!.paperQty).toBe("number");
    });
  });

  it("round-trips through the two conversion functions unchanged", async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, paperQtyOut(2.5));
      const read = await getPressRun(r.id, tx);
      expect(read!.paperQty).toBe(2.5);
      expect(paperQtyOut(read!.paperQty)).toBe("2.50");
    });
  });
});
