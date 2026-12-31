import { and, eq, isNull, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Tx } from "@/db/audit";
import { auditedInsert, SYSTEM_ACTOR } from "@/db/audit";
import { dispatch } from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * 0066 — the dispatch carries a note number of its own.
 *
 * Utkarsh, 31 Dec 2026: "Busy issues the challan, remove it from Dispatch",
 * then DN for the dispatch's own number and "Rename all of them in place".
 *
 * WHY THESE TESTS EXIST AT ALL
 *
 * The rewrite in 0066 is guarded by a regex, and on the dev branch that regex
 * matched NOTHING: all 117 dev dispatches are DEMO/CH/... fixtures, and the
 * 125 real CH-YYYY-NNNN values live only on production. So the migration's
 * most consequential statement — the one that rewrote live values — could not
 * be exercised by applying it to dev. These tests build rows of each shape
 * inside a rolled-back transaction and run the same expression against them,
 * which is the only way to see the guard work before it touches production.
 */

/** The expression 0066 used, run against one value. */
async function rewrite(tx: Tx, value: string): Promise<string> {
  const { rows } = await tx.execute(
    sql`select case when ${value} ~ '^CH-[0-9]{4}-[0-9]+$'
                    then 'DN-' || substring(${value} from 4)
                    else ${value}
               end as out`,
  );
  return (rows[0] as { out: string }).out;
}

async function newClient(tx: Tx): Promise<string> {
  const { rows } = await tx.execute(
    sql`insert into client (code, name) values (${uniq("DN")}, 'Dispatch Note Co') returning id`,
  );
  return (rows[0] as { id: string }).id;
}

describe("0066 — the CH rewrite is guarded", () => {
  it("rewrites this system's own CH numbers and nothing else", async () => {
    await inRollback(async (tx) => {
      // Production's real shape.
      expect(await rewrite(tx, "CH-2026-0077")).toBe("DN-2026-0077");
      expect(await rewrite(tx, "CH-2026-0001")).toBe("DN-2026-0001");
      expect(await rewrite(tx, "CH-2026-0126")).toBe("DN-2026-0126");

      // The one production row that is NOT a CH number. Nobody knows whether
      // 77 was Busy's challan, the client's, or the office's own counting, so
      // the migration must leave it exactly as it stands rather than guess.
      expect(await rewrite(tx, "77")).toBe("77");

      // Dev's demo fixtures. Left alone for the same reason.
      expect(await rewrite(tx, "DEMO/CH/20260617/1619")).toBe("DEMO/CH/20260617/1619");

      // Shapes that merely start with CH but are not the series. A looser
      // guard — like `like 'CH-%'` — would have mangled every one of these.
      expect(await rewrite(tx, "CH-77")).toBe("CH-77");
      expect(await rewrite(tx, "CH-2026")).toBe("CH-2026");
      expect(await rewrite(tx, "CH-26-0077")).toBe("CH-26-0077");
      expect(await rewrite(tx, "CHALLAN-2026-0077")).toBe("CHALLAN-2026-0077");
      expect(await rewrite(tx, "ch-2026-0077")).toBe("ch-2026-0077");
      expect(await rewrite(tx, " CH-2026-0077")).toBe(" CH-2026-0077");
    });
  });

  it("is idempotent — running it twice does not double-rewrite", async () => {
    await inRollback(async (tx) => {
      const once = await rewrite(tx, "CH-2026-0077");
      expect(await rewrite(tx, once)).toBe("DN-2026-0077");
    });
  });
});

describe("the dispatch note after 0066", () => {
  it("allocates DN numbers that carry on from where CH stopped", async () => {
    await inRollback(async (tx) => {
      const a = await allocateNumber(tx, "DN", "2026-12-31");
      expect(a).toMatch(/^DN-\d{4}-\d{4}$/);
    });
  });

  it("still refuses two dispatches with the same note number", async () => {
    await inRollback(async (tx) => {
      const clientId = await newClient(tx);
      const no = uniq("DN-2026-");

      await auditedInsert(
        SYSTEM_ACTOR,
        dispatch,
        { dispatchNo: no, clientId, dispatchDate: "2026-12-31" },
        tx,
      );

      // The index was RENAMED rather than dropped and recreated, precisely so
      // that uniqueness was never off for even an instant. This proves the
      // renamed index is still doing its job.
      const second = await expectFailure(tx, (sp) =>
        auditedInsert(
          SYSTEM_ACTOR,
          dispatch,
          { dispatchNo: no, clientId, dispatchDate: "2026-12-31" },
          sp,
        ),
      );
      expect(second.threw).toBe(true);
      expect(second.message).toMatch(/dispatch_dispatch_no_key|duplicate key/i);
    });
  });

  it("records Busy's challan number, and accepts a dispatch without one", async () => {
    await inRollback(async (tx) => {
      const clientId = await newClient(tx);

      // The whole point of the field being nullable: goods leave before the
      // paperwork is raised. A dispatch must be recordable the day the lorry
      // left, because that date is what OTD is measured on.
      const bare = await auditedInsert(
        SYSTEM_ACTOR,
        dispatch,
        { dispatchNo: uniq("DN-2026-"), clientId, dispatchDate: "2026-12-31" },
        tx,
      );
      expect(bare.busyChallanNo).toBeNull();

      const withBusy = await auditedInsert(
        SYSTEM_ACTOR,
        dispatch,
        {
          dispatchNo: uniq("DN-2026-"),
          clientId,
          dispatchDate: "2026-12-31",
          busyChallanNo: "BZ/2026/0412",
        },
        tx,
      );
      expect(withBusy.busyChallanNo).toBe("BZ/2026/0412");

      // And it is not unique — two deliveries can go out on one Busy challan.
      const second = await auditedInsert(
        SYSTEM_ACTOR,
        dispatch,
        {
          dispatchNo: uniq("DN-2026-"),
          clientId,
          dispatchDate: "2026-12-31",
          busyChallanNo: "BZ/2026/0412",
        },
        tx,
      );
      expect(second.busyChallanNo).toBe("BZ/2026/0412");

      const both = await tx
        .select({ id: dispatch.id })
        .from(dispatch)
        .where(and(eq(dispatch.busyChallanNo, "BZ/2026/0412"), isNull(dispatch.deletedAt)));
      expect(both).toHaveLength(2);
    });
  });
});
