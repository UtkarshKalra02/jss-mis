import { describe, expect, it } from "vitest";

import { ACCESS, RESOURCES, allowedResources, can, type Resource, type Role } from "@/auth/roles";

/**
 * DATA_ENTRY_FULL — "admin but not admin" (S4).
 *
 * The role is DEFINED BY WHAT IT WITHHOLDS, so that is what is asserted. A
 * test that only listed what it can reach would still pass on the day somebody
 * adds `admin` to it, which is the single change that would make the role
 * pointless.
 */
describe("DATA_ENTRY_FULL", () => {
  /** Everything ADMIN reaches, which is every resource there is. */
  const everything = RESOURCES;

  it("cannot administer: no users, no stage config, no app settings", () => {
    expect(can("DATA_ENTRY_FULL", "admin")).toBe(false);
    // Not even read. There is no read-only Admin screen to grant.
    expect(ACCESS.DATA_ENTRY_FULL.admin).toBeUndefined();
  });

  it("withholds exactly the resources S4 names, and no others", () => {
    const withheld = everything.filter((r) => !can("DATA_ENTRY_FULL", r));
    expect([...withheld].sort()).toEqual(
      [
        "admin",
        "ar_ledger",
        "delegation_scorecard",
        "invoice",
        "receipt",
        /**
         * The office tin (CC3). This one is NOT S4's reasoning — S4 withholds
         * configuration from a role that enters everything the factory does,
         * and petty cash is neither. It is withheld because Utkarsh named the
         * three roles that may see it and this is not one of them, which makes
         * it the first resource this role cannot reach for a reason that has
         * nothing to do with being "admin but not admin".
         *
         * Worth keeping in this list rather than excluding it from the sweep:
         * the test's value is that the withheld set is EXACT, and an exception
         * carved out of the sweep is how a set stops being exact.
         */
        "petty_cash",
        /**
         * Costing (DD). The second resource withheld for a reason unrelated to
         * S4, and the same reason as petty cash directly above: Utkarsh named
         * the three roles that may have it — owner, accounts, admin — and a
         * typist who enters everything the factory does is not one of them.
         *
         * The distinction is worth saying out loud, because this role CAN
         * enter orders, items, job cards and dispatches. What it cannot do is
         * put a price in front of a customer.
         */
        "costing",
        /**
         * Billing and chasing a job-work party for payment (P19). The third
         * resource withheld for a reason unrelated to S4, and the same reason
         * as the two above: this role enters what the factory DOES and does
         * not touch money. It is already withheld invoice, receipt, ar_ledger
         * and petty_cash on exactly that line, and a bill raised in Busy
         * against a party is money.
         *
         * Note what is NOT withheld alongside it. `job_work_in` is write,
         * because recording a party's material arriving and going back is
         * entering what the factory does. And `job_work_party` is write,
         * because that resource is one boolean ON the client record and this
         * role already has client: "write" — barring it from a single column
         * of a record it may otherwise rewrite would be incoherent. Both were
         * briefly wrong in the first draft of P19, and this test is what said
         * so.
         */
        "job_work_billing",
        /**
         * The quotation DOCUMENT (EE). The fourth resource withheld for a
         * reason unrelated to S4, and the same reason as costing two entries
         * above: Utkarsh, 31 Dec 2026, named the three roles that may have it
         * — *"This should only be accessible to Accounts, Amit Sir and
         * Admin."*
         *
         * THIS ROLE HAD IT, AND LOST IT. Anushka could write quotations before
         * EE; after it she cannot. That is a real reduction, taken because the
         * instruction named three roles and this is not one of them — the same
         * line already drawn through costing, which is the other screen that
         * puts a price in front of a customer.
         *
         * What she keeps is everything the factory DOES: orders, items, job
         * cards, dispatches, job work in. The boundary this role has always
         * had is money and prices, and a quotation is a price.
         */
        "quotation",
      ].sort(),
    );
  });

  it("writes everything the factory enters", () => {
    const writes: Resource[] = [
      "enquiry",
      /* "quotation" was here until EE. See the withheld list above. */
      "purchase_order",
      "design",
      "client",
      "tooling",
      "job_planning",
      "job_card",
      "press_run",
      "stage_update",
      "dispatch",
      "import",
      "material",
      "delegation",
    ];
    for (const r of writes) expect(can("DATA_ENTRY_FULL", r, "write")).toBe(true);
  });

  it("reads, but does not write, the tracker and the reports", () => {
    for (const r of ["item_tracker", "reports", "dashboard"] as Resource[]) {
      expect(can("DATA_ENTRY_FULL", r)).toBe(true);
      expect(can("DATA_ENTRY_FULL", r, "write")).toBe(false);
    }
  });

  it("is not the store's DATA_ENTRY, which stays narrow (O5)", () => {
    expect(allowedResources("DATA_ENTRY").sort()).toEqual(["dashboard", "material"]);
    expect(allowedResources("DATA_ENTRY_FULL").length).toBeGreaterThan(10);
  });
});


/**
 * Who may raise a card for work whose PO has not arrived (U1).
 *
 * The bug this guards against was not a missing grant but a MISMATCH: the
 * /items/new page demanded "write" while the action behind it, and its own
 * sibling that captures a full PO, needed only "create". The people who raise
 * job cards could not reach it, so a manual card took two people. Asserted as
 * a pair — card AND item — because either alone was already true and neither
 * alone was the problem.
 */
describe("raising a job card before the PO arrives", () => {
  const bothEnds: Role[] = ["ADMIN", "PLANNER", "ACCOUNTS", "DATA_ENTRY_FULL"];

  it.each(bothEnds)("%s can both add the item and raise the card", (role) => {
    expect(can(role, "purchase_order", "create")).toBe(true);
    expect(can(role, "job_card", "write")).toBe(true);
  });

  it("still does not let them rewrite an order that exists", () => {
    // "create" is the P5 level: record one, never edit, cancel or remove one.
    for (const role of ["PLANNER", "ACCOUNTS"] as Role[]) {
      expect(can(role, "purchase_order", "write")).toBe(false);
    }
  });

  it("does not hand the order desk a job card to go with it", () => {
    // Punit captures orders and reads the cards raised against his designs
    // (J14). Widening the other side was never part of this.
    expect(can("ORDER_DESK", "job_card", "write")).toBe(false);
  });
});
