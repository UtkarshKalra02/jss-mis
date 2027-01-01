import { describe, expect, it } from "vitest";

import { ACCESS, type Role } from "@/auth/roles";
import { auditedInsert, SYSTEM_ACTOR, type Tx } from "@/db/audit";
import { challan, challanItem } from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";
import { CHALLAN_COPIES } from "@/modules/challans/constants";
import { listChallans, missingNumbers } from "@/modules/challans/queries";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * The challan register — 0071.
 *
 * Utkarsh, 31 Dec 2026: *"I need all challans which are made to be made here as
 * well. Or if made on paper type the details in the system. So no challan is
 * lost. And challan should have 3 copies when printed."*
 */

async function aChallan(tx: Tx, over: Record<string, unknown> = {}) {
  return auditedInsert(
    SYSTEM_ACTOR,
    challan,
    {
      challanNo: uniq("CHL-TEST-"),
      challanDate: "2026-12-31",
      kind: "Other",
      partyName: "Shree Laminators",
      ...over,
    } as never,
    tx,
  );
}

describe("three copies", () => {
  it("prints exactly three, in the order they are handed over", () => {
    /*
     * Utkarsh chose plain words over Original / Duplicate / Triplicate. The
     * ORDER is the order they are handed over: the consignee's copy travels
     * with the goods, the transporter keeps the second, the third stays here.
     */
    expect(CHALLAN_COPIES).toHaveLength(3);
    expect([...CHALLAN_COPIES]).toEqual([
      "Consignee copy",
      "Transporter copy",
      "Our copy",
    ]);
  });
});

describe("who may write a challan", () => {
  it("mirrors who may send goods out, exactly", () => {
    /*
     * The rule in one sentence: whoever may send goods out may write the
     * challan that goes with them. Pinned as an equality rather than a list,
     * so the two cannot drift apart — and they must not, because sendOut and
     * returnOut write a challan in the same transaction as the movement.
     */
    const roles: Role[] = [
      "ADMIN",
      "ORDER_DESK",
      "PLANNER",
      "ACCOUNTS",
      "FLOOR",
      "OWNER",
      "DATA_ENTRY",
      "DATA_ENTRY_FULL",
    ];
    for (const role of roles) {
      expect(ACCESS[role].challan, role).toBe(ACCESS[role].job_work_out);
    }
  });

  it("keeps Amit read-only here, like everywhere but costing and quotations", () => {
    expect(ACCESS.OWNER.challan).toBe("read");
  });
});

describe("what a challan must say", () => {
  it("refuses a blank consignee", async () => {
    await inRollback(async (tx) => {
      for (const bad of ["", "   "]) {
        const refused = await expectFailure(tx, (sp) => aChallan(sp, { partyName: bad }));
        expect(refused.threw, JSON.stringify(bad)).toBe(true);
        expect(refused.message).toContain("challan_party_not_blank");
      }
    });
  });

  it("refuses the same number twice", async () => {
    await inRollback(async (tx) => {
      const no = uniq("CHL-DUP-");
      await aChallan(tx, { challanNo: no });
      const refused = await expectFailure(tx, (sp) => aChallan(sp, { challanNo: no }));
      expect(refused.threw).toBe(true);
      expect(refused.message).toMatch(/challan_challan_no_key|duplicate key/i);
    });
  });

  it("takes a challan that belongs to no movement", async () => {
    await inRollback(async (tx) => {
      /* "a full challan generator for anything that goes out" — the register
         has to hold the one-off that fits neither job-work register. */
      const row = await aChallan(tx);
      expect(row.jobWorkOutId).toBeNull();
      expect(row.jobWorkInReturnId).toBeNull();
    });
  });

  it("defaults to issued here, and records one written on paper", async () => {
    await inRollback(async (tx) => {
      const fresh = await aChallan(tx);
      expect(fresh.origin).toBe("Issued here");

      const onPaper = await aChallan(tx, { origin: "Written on paper" });
      expect(onPaper.origin).toBe("Written on paper");
    });
  });

  it("keeps the apostrophe in the party kind", async () => {
    await inRollback(async (tx) => {
      /*
       * The first draft of 0071 wrote this label in DOUBLE quotes, which
       * Postgres reads as an identifier — CREATE TYPE would have failed on it.
       * Worth a test, because the value is only ever seen on a printed sheet.
       */
      const row = await aChallan(tx, { kind: "Party's material returned" });
      expect(row.kind).toBe("Party's material returned");
    });
  });
});

describe("what is on it", () => {
  it("refuses a blank description and a blank unit", async () => {
    await inRollback(async (tx) => {
      const doc = await aChallan(tx);
      const blankDesc = await expectFailure(tx, (sp) =>
        auditedInsert(
          SYSTEM_ACTOR,
          challanItem,
          { challanId: doc.id, lineNo: 1, description: "  ", qty: "10.00", unit: "Sheet" } as never,
          sp,
        ),
      );
      expect(blankDesc.threw).toBe(true);
      expect(blankDesc.message).toContain("challan_item_description_not_blank");

      const blankUnit = await expectFailure(tx, (sp) =>
        auditedInsert(
          SYSTEM_ACTOR,
          challanItem,
          { challanId: doc.id, lineNo: 1, description: "Sheets", qty: "10.00", unit: " " } as never,
          sp,
        ),
      );
      expect(blankUnit.threw).toBe(true);
      expect(blankUnit.message).toContain("challan_item_unit_not_blank");
    });
  });

  it("refuses zero and a negative quantity", async () => {
    await inRollback(async (tx) => {
      const doc = await aChallan(tx);
      for (const bad of ["0.00", "-5.00"]) {
        const refused = await expectFailure(tx, (sp) =>
          auditedInsert(
            SYSTEM_ACTOR,
            challanItem,
            { challanId: doc.id, lineNo: 1, description: "Sheets", qty: bad, unit: "Sheet" } as never,
            sp,
          ),
        );
        expect(refused.threw, bad).toBe(true);
        expect(refused.message).toContain("challan_item_qty_positive");
      }
    });
  });

  it("takes a half, because half a ream really does go out", async () => {
    await inRollback(async (tx) => {
      const doc = await aChallan(tx);
      const row = await auditedInsert(
        SYSTEM_ACTOR,
        challanItem,
        { challanId: doc.id, lineNo: 1, description: "Art card", qty: "2.50", unit: "Ream" } as never,
        tx,
      );
      /* numeric(14,2), the same decision as 0068 made for paper_qty. */
      expect(row.qty).toBe("2.50");
    });
  });

  it("refuses the same line number twice on one challan", async () => {
    await inRollback(async (tx) => {
      const doc = await aChallan(tx);
      await auditedInsert(
        SYSTEM_ACTOR,
        challanItem,
        { challanId: doc.id, lineNo: 1, description: "Sheets", qty: "10.00", unit: "Sheet" } as never,
        tx,
      );
      const refused = await expectFailure(tx, (sp) =>
        auditedInsert(
          SYSTEM_ACTOR,
          challanItem,
          { challanId: doc.id, lineNo: 1, description: "Boxes", qty: "5.00", unit: "Pc" } as never,
          sp,
        ),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toMatch(/challan_item_line_key|duplicate key/i);
    });
  });
});

describe("the gap check — what the register is for", () => {
  it("reports a number with no challan against it", async () => {
    await inRollback(async (tx) => {
      /*
       * THE WHOLE POINT OF ONE SERIES. Utkarsh's reason was "so no challan is
       * lost", and a sequence only helps if somebody looks — so the register
       * looks, rather than asking anybody to notice a number that is not there.
       */
      const year = 2099; /* its own year, so real data cannot disturb the count */
      for (const n of [1, 2, 4]) {
        await aChallan(tx, { challanNo: `CHL-${year}-${String(n).padStart(4, "0")}` });
      }
      const gaps = await missingNumbers(tx);
      expect(gaps).toContain(`CHL-${year}-0003`);
      expect(gaps).not.toContain(`CHL-${year}-0001`);
      expect(gaps).not.toContain(`CHL-${year}-0002`);
      /* Nothing beyond the highest — 0005 was never reached, not lost. */
      expect(gaps).not.toContain(`CHL-${year}-0005`);
    });
  });

  it("does not invent a gap between two financial years", async () => {
    await inRollback(async (tx) => {
      await aChallan(tx, { challanNo: "CHL-2098-0001" });
      await aChallan(tx, { challanNo: "CHL-2099-0001" });
      const gaps = await missingNumbers(tx);
      /* Counting across both years would report hundreds of phantom gaps. */
      expect(gaps.filter((g) => g.startsWith("CHL-2098-") || g.startsWith("CHL-2099-"))).toEqual([]);
    });
  });

  it("a voided challan leaves no gap, because its number stays spent", async () => {
    await inRollback(async (tx) => {
      const year = 2097;
      const a = await aChallan(tx, { challanNo: `CHL-${year}-0001` });
      await aChallan(tx, { challanNo: `CHL-${year}-0002` });
      const { auditedSoftDelete } = await import("@/db/audit");
      await auditedSoftDelete(SYSTEM_ACTOR, challan, a.id, tx);

      /*
       * A void is a RECORDED answer, not a missing one. If voiding produced a
       * gap, the panel would cry wolf every time somebody corrected a mistake,
       * and a panel people learn to ignore is worse than none.
       */
      const gaps = await missingNumbers(tx);
      expect(gaps).not.toContain(`CHL-${year}-0001`);

      const listed = await listChallans(tx);
      expect(listed.find((r) => r.challanNo === `CHL-${year}-0001`)).toBeUndefined();
    });
  });
});

describe("the number series", () => {
  it("comes from the goods' own financial year, not today", async () => {
    await inRollback(async (tx) => {
      const no = await allocateNumber(tx, "CHL", "2026-03-29");
      expect(no).toMatch(/^CHL-2025-\d{4}$/);
    });
  });
});
