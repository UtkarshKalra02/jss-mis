import { describe, expect, it } from "vitest";

import { ACCESS, type Role } from "@/auth/roles";
import { auditedInsert, SYSTEM_ACTOR, type Tx } from "@/db/audit";
import { quotation, quotationItem, quotationItemQty } from "@/db/schema";
import { allocateNumber, formatNumber } from "@/lib/numbering";

import { expectFailure, inRollback } from "./helpers";

/**
 * The quotation document — section EE, migrations 0069 and 0070.
 *
 * Utkarsh, 31 Dec 2026: *"This should only be accessible to Accounts, Amit Sir
 * and Admin."*
 */

async function draft(tx: Tx, over: Record<string, unknown> = {}) {
  return auditedInsert(
    SYSTEM_ACTOR,
    quotation,
    { quoteDate: "2026-12-31", status: "Draft", ...over } as never,
    tx,
  );
}

async function item(tx: Tx, quotationId: string, over: Record<string, unknown> = {}) {
  return auditedInsert(
    SYSTEM_ACTOR,
    quotationItem,
    { quotationId, lineNo: 1, itemName: "Mono carton", ...over } as never,
    tx,
  );
}

describe("who may see a quotation", () => {
  it("is Accounts, Amit and Admin, and nobody else", () => {
    /*
     * The instruction, as a test. This resource previously gave write to
     * ORDER_DESK and DATA_ENTRY_FULL with ACCOUNTS getting nothing — very
     * nearly the opposite of the three named. Pinned so that widening it later
     * is a decision somebody makes rather than a side effect.
     */
    const allowed: Role[] = ["ADMIN", "ACCOUNTS", "OWNER"];
    for (const role of allowed) {
      expect(ACCESS[role].quotation, role).toBe("write");
    }

    const denied: Role[] = ["ORDER_DESK", "PLANNER", "FLOOR", "DATA_ENTRY", "DATA_ENTRY_FULL"];
    for (const role of denied) {
      expect(ACCESS[role].quotation, role).toBeUndefined();
    }
  });

  it("gives Amit write, which is his second exception", () => {
    // Read-only almost everywhere by design. The reason is the one written
    // against `costing`: this produces a PRICE in front of a customer.
    expect(ACCESS.OWNER.quotation).toBe("write");
    expect(ACCESS.OWNER.costing).toBe("write");
    expect(ACCESS.OWNER.purchase_order).toBe("read");
  });
});

describe("a draft carries no number", () => {
  it("lets several drafts sit with no number at once", async () => {
    await inRollback(async (tx) => {
      /*
       * The reason quote_no is nullable. Taking a QT number the moment somebody
       * starts typing means a discarded draft leaves a hole in the series, and
       * a gap in an outgoing numbered document is the kind of thing an auditor
       * asks about. Postgres does not treat NULLs as equal, so the unique index
       * allows any number of them.
       */
      const a = await draft(tx);
      const b = await draft(tx);
      const c = await draft(tx);
      expect([a.quoteNo, b.quoteNo, c.quoteNo]).toEqual([null, null, null]);
    });
  });

  it("refuses to issue without a number", async () => {
    await inRollback(async (tx) => {
      const refused = await expectFailure(tx, (sp) =>
        draft(sp, { issuedAt: new Date(), clientName: "Someone", quoteNo: null }),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("quotation_issued_has_number");
    });
  });

  it("refuses to issue without saying who it is for", async () => {
    await inRollback(async (tx) => {
      const refused = await expectFailure(tx, (sp) =>
        draft(sp, { issuedAt: new Date(), quoteNo: "QT-2026-9001" }),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("quotation_issued_needs_client");
    });
  });

  it("accepts a typed name as well as a linked client", async () => {
    await inRollback(async (tx) => {
      // The first document a new customer gets, before anybody has made them a
      // client record.
      const row = await draft(tx, {
        issuedAt: new Date(),
        quoteNo: "QT-2026-9002",
        clientName: "A customer who rang up",
      });
      expect(row.clientName).toBe("A customer who rang up");
      expect(row.clientId).toBeNull();
    });
  });

  it("does not count whitespace as a name", async () => {
    await inRollback(async (tx) => {
      const refused = await expectFailure(tx, (sp) =>
        draft(sp, { issuedAt: new Date(), quoteNo: "QT-2026-9003", clientName: "   " }),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("quotation_issued_needs_client");
    });
  });
});

describe("the items and their quantities", () => {
  it("refuses a blank item name", async () => {
    await inRollback(async (tx) => {
      const q = await draft(tx);
      for (const bad of ["", "   "]) {
        const refused = await expectFailure(tx, (sp) => item(sp, q.id, { itemName: bad }));
        expect(refused.threw, JSON.stringify(bad)).toBe(true);
        expect(refused.message).toContain("quotation_item_name_not_blank");
      }
    });
  });

  it("refuses the same quantity twice on one item", async () => {
    await inRollback(async (tx) => {
      const q = await draft(tx);
      const i = await item(tx, q.id);
      await auditedInsert(
        SYSTEM_ACTOR,
        quotationItemQty,
        { quotationItemId: i.id, qty: 5000, ratePerUnit: "13.0000" } as never,
        tx,
      );
      /* Two offers at the same quantity is a typo, not slab pricing. */
      const refused = await expectFailure(tx, (sp) =>
        auditedInsert(
          SYSTEM_ACTOR,
          quotationItemQty,
          { quotationItemId: i.id, qty: 5000, ratePerUnit: "11.5000" } as never,
          sp,
        ),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toMatch(/quotation_item_qty_key|duplicate key/i);
    });
  });

  it("takes several DIFFERENT quantities on one item", async () => {
    await inRollback(async (tx) => {
      const q = await draft(tx);
      const i = await item(tx, q.id);
      for (const [qty, rate] of [[5000, "13.0000"], [10_000, "11.5000"], [20_000, "10.2500"]] as const) {
        const row = await auditedInsert(
          SYSTEM_ACTOR,
          quotationItemQty,
          { quotationItemId: i.id, qty, ratePerUnit: rate } as never,
          tx,
        );
        expect(row.qty).toBe(qty);
      }
    });
  });

  it("keeps four decimals on a rate", async () => {
    await inRollback(async (tx) => {
      const q = await draft(tx);
      const i = await item(tx, q.id);
      const row = await auditedInsert(
        SYSTEM_ACTOR,
        quotationItemQty,
        { quotationItemId: i.id, qty: 15_200, ratePerUnit: "2.5673" } as never,
        tx,
      );
      // numeric(14,4). Two decimals here would move the total by ₹41 on this
      // one line.
      expect(row.ratePerUnit).toBe("2.5673");
    });
  });

  it("refuses zero, a negative quantity and a negative rate", async () => {
    await inRollback(async (tx) => {
      const q = await draft(tx);
      const i = await item(tx, q.id);

      for (const bad of [0, -5000]) {
        const refused = await expectFailure(tx, (sp) =>
          auditedInsert(SYSTEM_ACTOR, quotationItemQty, { quotationItemId: i.id, qty: bad } as never, sp),
        );
        expect(refused.threw, String(bad)).toBe(true);
        expect(refused.message).toContain("quotation_item_qty_positive");
      }

      const negRate = await expectFailure(tx, (sp) =>
        auditedInsert(
          SYSTEM_ACTOR,
          quotationItemQty,
          { quotationItemId: i.id, qty: 1000, ratePerUnit: "-0.0001" } as never,
          sp,
        ),
      );
      expect(negRate.threw).toBe(true);
      expect(negRate.message).toContain("quotation_item_qty_rate_not_negative");
    });
  });

  it("refuses a line number of zero", async () => {
    await inRollback(async (tx) => {
      const q = await draft(tx);
      const refused = await expectFailure(tx, (sp) => item(sp, q.id, { lineNo: 0 }));
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("quotation_item_line_no_positive");
    });
  });
});

describe("the terms only JSS knows", () => {
  it("takes them, and takes their absence", async () => {
    await inRollback(async (tx) => {
      const bare = await draft(tx);
      /* All four NULL is the normal state of a fresh draft — the sheet prints
         a ruled line rather than inventing a term. */
      expect([
        bare.validityDays,
        bare.paymentTerms,
        bare.deliveryTerms,
        bare.freightTerms,
      ]).toEqual([null, null, null, null]);

      const stated = await draft(tx, {
        validityDays: 15,
        paymentTerms: "50% advance, balance against delivery",
        deliveryTerms: "12–14 working days from proof approval",
        freightTerms: "Ex-works Okhla",
      });
      expect(stated.validityDays).toBe(15);
    });
  });

  it("refuses a validity of zero or less", async () => {
    await inRollback(async (tx) => {
      for (const bad of [0, -30]) {
        const refused = await expectFailure(tx, (sp) => draft(sp, { validityDays: bad }));
        expect(refused.threw, String(bad)).toBe(true);
        expect(refused.message).toContain("quotation_validity_days_positive");
      }
    });
  });
});

describe("the QT number", () => {
  it("comes from the quote date's financial year, not from today", async () => {
    await inRollback(async (tx) => {
      /*
       * The rule every series here follows. A quotation dated 29 March must not
       * land in the next year's book because somebody issued it on 2 April.
       */
      const no = await allocateNumber(tx, "QT", "2026-03-29");
      expect(no).toMatch(/^QT-2025-\d{4}$/);
      expect(formatNumber("QT", 2025, 7)).toBe("QT-2025-0007");
    });
  });

  it("is unique once allocated", async () => {
    await inRollback(async (tx) => {
      const no = await allocateNumber(tx, "QT", "2026-12-31");
      await draft(tx, { quoteNo: no, issuedAt: new Date(), clientName: "X" });
      const refused = await expectFailure(tx, (sp) =>
        draft(sp, { quoteNo: no, issuedAt: new Date(), clientName: "Y" }),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toMatch(/quotation_no_key|duplicate key/i);
    });
  });
});

describe("a quotation without an enquiry", () => {
  it("is allowed, which is the whole point of 0070", async () => {
    await inRollback(async (tx) => {
      // enquiry_id was NOT NULL until 0070. The office types a quotation for a
      // customer who rang up; there is no enquiry to point at.
      const row = await draft(tx);
      expect(row.enquiryId).toBeNull();
    });
  });
});
