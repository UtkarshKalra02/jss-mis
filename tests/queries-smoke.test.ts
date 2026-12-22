import { describe, expect, it } from "vitest";

import { db } from "@/db";

/**
 * EVERY LIST QUERY IS EXECUTED AT LEAST ONCE.
 *
 * THE BUG THIS EXISTS FOR. cardsForPicker shipped on 22 Dec 2026 having never
 * been run. It hand-typed `status in ('Planned', 'Released', 'On Hold')` into a
 * raw sql`` template, and 'Released' is not a job_card_status — so Postgres
 * rejected the whole statement and the function threw on every call. Because
 * the Job Work In page calls it for anybody with write access, that page was a
 * server error for five of the eight roles.
 *
 * NOTHING CAUGHT IT. 1,155 tests passed, typecheck passed, lint passed, and the
 * production health probe said the schema was up to date — all true, and all
 * blind to it. A sql`` template is a string as far as tsc is concerned, and no
 * test executed this one. Utkarsh found it by opening the screen.
 *
 * So this is deliberately the dumbest possible test: call every query that can
 * be called with no arguments and assert it does not throw. It proves nothing
 * about whether an answer is RIGHT — that is what the real tests are for — but
 * a query that cannot run at all can never again reach production unnoticed.
 *
 * A function needing an id is skipped: what it returns for a row that is not
 * there is a question for a test that knows the domain, not for this one.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const MODULES: Record<string, () => Promise<Record<string, unknown>>> = {
  clients: () => import("@/modules/clients/queries"),
  costing: () => import("@/modules/costing/queries"),
  dashboard: () => import("@/modules/dashboard/queries"),
  delegation: () => import("@/modules/delegation/queries"),
  designs: () => import("@/modules/designs/queries"),
  dispatches: () => import("@/modules/dispatches/queries"),
  enquiries: () => import("@/modules/enquiries/queries"),
  items: () => import("@/modules/items/queries"),
  "job-cards": () => import("@/modules/job-cards/queries"),
  "job-work-in": () => import("@/modules/job-work-in/queries"),
  "job-work-out": () => import("@/modules/job-work-out/queries"),
  materials: () => import("@/modules/materials/queries"),
  "petty-cash": () => import("@/modules/petty-cash/queries"),
  planning: () => import("@/modules/planning/queries"),
  "press-runs": () => import("@/modules/press-runs/queries"),
  "purchase-orders": () => import("@/modules/purchase-orders/queries"),
  reports: () => import("@/modules/reports/queries"),
  stages: () => import("@/modules/stages/queries"),
  tooling: () => import("@/modules/tooling/queries"),
  users: () => import("@/modules/users/queries"),
};

/**
 * Functions whose first parameter is NOT the runner, so calling them bare would
 * pass undefined as an id rather than exercising anything. Listed explicitly so
 * the skip is visible rather than inferred from a silent failure.
 */
const NEEDS_AN_ARGUMENT = (fn: (...a: any[]) => unknown) => fn.length > 0;

/**
 * Modules whose list query takes an argument, called the way the screen calls
 * it. Named explicitly rather than exempting the module: "items has no zero-arg
 * query" would otherwise read as "items is covered", which is the silent pass
 * this test is built to refuse.
 */
const EXTRA: Record<string, Array<[string, (mod: any) => Promise<unknown>]>> = {
  items: [
    // The Item Tracker's own default: no search text, no filters.
    ["searchItems", (m) => m.searchItems("", {})],
    ["searchItems (open only)", (m) => m.searchItems("", { openOnly: true })],
  ],
};

describe("every list query can actually run", () => {
  for (const [name, load] of Object.entries(MODULES)) {
    it(
      `${name}`,
      async () => {
        const mod = await load();

        /*
         * IN PARALLEL, not one after another. The first cut ran each module's
         * queries serially and timed out on `materials` under full suite load:
         * twenty serial round trips to Neon, while seventy-five other test
         * files compete for the same pool, is long enough for the socket to be
         * dropped. One concurrent round is both far faster and a much smaller
         * window for that to happen.
         *
         * allSettled, not all: the point is to report EVERY query that throws,
         * not to stop at the first — one run should name all of them.
         */
        const calls: Array<[string, () => Promise<unknown>]> = [
          ...Object.entries(mod)
            .filter(
              ([, v]) => typeof v === "function" && !NEEDS_AN_ARGUMENT(v as (...a: any[]) => unknown),
            )
            .map(([k, v]) => [k, v as () => Promise<unknown>] as [string, () => Promise<unknown>]),
          ...(EXTRA[name] ?? []).map(
            ([label, call]) => [label, () => call(mod)] as [string, () => Promise<unknown>],
          ),
        ];

        const settled = await Promise.allSettled(calls.map(([, call]) => call()));

        const broken = settled.flatMap((r, i) =>
          r.status === "rejected"
            ? [`${calls[i]![0]}: ${String((r.reason as Error).message).split("\n")[0]}`]
            : [],
        );

        expect(broken, `${name} has queries that throw`).toEqual([]);
        // A module where nothing was exercised is a silent pass, which is the
        // failure mode this test exists to prevent.
        expect(calls.length, `nothing in ${name} was exercised`).toBeGreaterThan(0);
      },
      180_000,
    );
  }
});

describe("the database the tests run against", () => {
  it("is reachable", async () => {
    const r = await db.execute("select 1 as one");
    expect(r.rows.length).toBe(1);
  });
});
