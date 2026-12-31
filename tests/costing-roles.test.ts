import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { ACCESS, can, ROLES, type Role } from "@/auth/roles";
import { AWAITING_MIGRATION, BUILT, NAV } from "@/components/shell/nav";
import {
  auditedInsert,
  auditedRestore,
  auditedSoftDelete,
  auditedUpdate,
  type Actor,
  type Tx,
} from "@/db/audit";
import { costingSheet, jobCard } from "@/db/schema";
import { derive, ratesOf, toInput } from "@/modules/costing/queries";
import { RULEBOOK_RATES, RATE_SETTING_KEYS } from "@/modules/costing/rates";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * Costing — section DD, migration 0053.
 *
 * THE TESTS THIS FILE EXISTS FOR are the ones that pin decisions rather than
 * code:
 *
 *   1. THE SIXTH EXCEPTION TO B2, and it is the widest one: an OWNER may write
 *      the whole costing_sheet table, UPDATE included. Petty cash was already a
 *      whole table but has no update path at all; this one does. The argument
 *      for it is that a costing is a proposal and not a record — if that ever
 *      stops being true, these tests are what should be read before the
 *      exception is copied anywhere else.
 *
 *   2. THAT FIVE ROLES HAVE NO COSTING AT ALL. Utkarsh asked for "owner,
 *      accounts and admin". A resource that quietly appears for ORDER_DESK is
 *      a price screen in front of a desk that should not be setting prices.
 *
 *   3. THAT THE DATABASE REFUSES THE COMBINATIONS THE RULEBOOK FORBIDS —
 *      varnish with lamination, an approval with nobody's name on it, a
 *      quotation number on an unapproved sheet. Each is also enforced in the
 *      engine or the actions; the point of a CHECK is that a script cannot walk
 *      around it.
 *
 *   4. THAT THE RATE KEYS IN THE MIGRATION AND IN THE CODE ARE THE SAME WORDS.
 *      A typo there does not fail anywhere — the rate silently stops being
 *      overridable and the default is used forever.
 */

const WRITERS: Role[] = ["ADMIN", "ACCOUNTS", "OWNER"];
const OUTSIDERS = ROLES.filter((r) => !WRITERS.includes(r));

async function makeUser(tx: Tx, role: Role): Promise<Actor> {
  const [row] = (
    await tx.execute(
      sql`insert into app_user (username, name, role, is_active)
          values (${uniq("u")}, 'Costing Tester', ${sql.raw(`'${role}'::user_role`)}, true)
          returning id`,
    )
  ).rows as { id: string }[];
  return { id: row!.id, role };
}

/** The minimum a costing_sheet row needs: a job, a sheet, and its rates. */
function draft(overrides: Record<string, unknown> = {}) {
  return {
    costingNo: uniq("CST-TEST-"),
    jobName: "Mono carton",
    sheetLengthIn: "25.00",
    sheetWidthIn: "36.00",
    gsm: 300,
    actualSheets: 5000,
    rates: RULEBOOK_RATES,
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* The matrix                                                                  */
/* -------------------------------------------------------------------------- */

describe("who gets costing", () => {
  it("gives write to exactly ADMIN, ACCOUNTS and OWNER", () => {
    for (const role of WRITERS) {
      expect(can(role, "costing", "write"), role).toBe(true);
    }
  });

  it("gives the other five roles nothing at all — not even read", () => {
    for (const role of OUTSIDERS) {
      expect(ACCESS[role].costing, role).toBeUndefined();
      expect(can(role, "costing", "read"), role).toBe(false);
    }
  });

  /*
   * Built again, and this assertion is the reason the round trip is worth
   * keeping in the history. It was marked built on 5 Dec 2026 with 0053 on dev
   * only, so the link went live against a production database with no
   * costing_sheet; it was held back; 0053 was promoted the same day after the
   * rehearsal passed on production data, so it moved back. Both halves are
   * pinned — in BUILT, and no longer held back — because the failure mode now
   * is the opposite one: a module left in AWAITING_MIGRATION after its
   * migration lands is a finished screen nobody can reach.
   */
  it("is in the nav, marked built, and no longer held back", () => {
    const entry = NAV.flatMap((g) => g.items).find((i) => i.resource === "costing");
    expect(entry?.href).toBe("/costing");
    expect(BUILT.has("costing")).toBe(true);
    expect(AWAITING_MIGRATION.has("costing")).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* The sixth B2 exception                                                      */
/* -------------------------------------------------------------------------- */

describe("the sixth exception to B2 — an OWNER may write a costing", () => {
  it("lets an OWNER take one, edit it, void it and put it back", async () => {
    await inRollback(async (tx) => {
      const owner = await makeUser(tx, "OWNER");

      const row = await auditedInsert(owner, costingSheet, draft(), tx);
      expect(row.status).toBe("Draft");

      // The part that is wider than petty cash: an UPDATE, by an OWNER, on a
      // row that already exists.
      const edited = await auditedUpdate(
        owner,
        costingSheet,
        row.id,
        { marginPct: "20.00", paperRate: "85.00" },
        tx,
      );
      expect(edited.marginPct).toBe("20.00");

      const voided = await auditedSoftDelete(owner, costingSheet, row.id, tx);
      expect(voided.deletedAt).not.toBeNull();

      const back = await auditedRestore(owner, costingSheet, row.id, tx);
      expect(back.deletedAt).toBeNull();
    });
  });

  it("still refuses an OWNER a write on a table the exception does not name", async () => {
    await inRollback(async (tx) => {
      const owner = await makeUser(tx, "OWNER");

      /*
       * The guard against the test above passing for the wrong reason. If
       * isOwnerCosting() were ever written to match any table — or the role
       * check removed — the costing test would still be green and B2 would be
       * gone. A job card is picked because an OWNER has `job_card: "read"` and
       * nothing in the exception list touches it.
       *
       * The payload is deliberately incomplete: the role check throws before
       * any SQL is built, so if this ever fails on a missing column instead of
       * ReadOnlyRoleError, the refusal has moved and that is the news.
       */
      const refused = await expectFailure(tx, (sp) =>
        auditedInsert(owner, jobCard, { jcNo: uniq("JC-TEST-") } as never, sp),
      );
      expect(refused.threw).toBe(true);
      expect(refused.message).toContain("read-only");
    });
  });

  it("writes an audit row for every costing write, as the wrapper does everywhere", async () => {
    await inRollback(async (tx) => {
      const owner = await makeUser(tx, "OWNER");
      const row = await auditedInsert(owner, costingSheet, draft(), tx);
      await auditedUpdate(owner, costingSheet, row.id, { notes: "checked" }, tx);

      const log = (
        await tx.execute(
          sql`select action from audit_log
               where table_name = 'costing_sheet' and record_id = ${row.id}`,
        )
      ).rows as { action: string }[];

      /*
       * SORTED, NOT ORDERED BY changed_at, and the first version of this test
       * was wrong in a way that passed: `audit_log.changed_at` defaults to
       * now(), which in Postgres is the TRANSACTION's timestamp, not the
       * statement's. Both rows are written inside one transaction here, so
       * both carry the same instant and `order by changed_at` returns them in
       * whatever order the plan happens to produce — it came back INSERT,
       * UPDATE once and UPDATE, INSERT the next run.
       *
       * What this test is actually for is that BOTH writes are audited, once
       * each. Their order within a transaction is not a fact the schema can
       * express, so the test must not claim it.
       */
      expect(log.map((r) => r.action).sort()).toEqual(["INSERT", "UPDATE"]);
    });
  });
});

/* -------------------------------------------------------------------------- */
/* What the database refuses                                                   */
/* -------------------------------------------------------------------------- */

describe("costing_sheet constraints", () => {
  it("refuses varnish together with lamination", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");

      const bad = await expectFailure(tx, (sp) =>
        auditedInsert(actor, costingSheet, draft({ varnish: true, lamination: "Matte" }), sp),
      );
      expect(bad.threw).toBe(true);
      expect(bad.message).toContain("costing_sheet_varnish_xor_lamination");

      // Either alone is fine. Both branches, so the constraint is not merely
      // refusing everything.
      await auditedInsert(actor, costingSheet, draft({ varnish: true }), tx);
      await auditedInsert(actor, costingSheet, draft({ lamination: "Matte" }), tx);
    });
  });

  it("refuses a negative HSL coating or primer, and accepts zero", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");

      /*
       * 0067 DROPPED AND REBUILT costing_sheet_charges_not_negative to name
       * these two columns. A rebuilt constraint is the kind of thing that can
       * silently come back missing a term — the columns would then be
       * unbounded and nothing would say so — which is why this asserts on the
       * constraint BY NAME rather than merely that something threw.
       */
      for (const bad of [{ hslCoating: "-1.00" }, { primer: "-0.01" }]) {
        const refused = await expectFailure(tx, (sp) =>
          auditedInsert(actor, costingSheet, draft(bad), sp),
        );
        expect(refused.threw, JSON.stringify(bad)).toBe(true);
        expect(refused.message).toContain("costing_sheet_charges_not_negative");
      }

      // The rebuilt constraint must still pass everything it passed before,
      // so an existing term is checked too — a dropped one would be invisible.
      const oldTerm = await expectFailure(tx, (sp) =>
        auditedInsert(actor, costingSheet, draft({ pvc: "-5.00" }), sp),
      );
      expect(oldTerm.threw).toBe(true);
      expect(oldTerm.message).toContain("costing_sheet_charges_not_negative");

      // Zero is an answer, not a blank: the job was coated at no charge.
      const nil = await auditedInsert(
        actor,
        costingSheet,
        draft({ hslCoating: "0.00", primer: "0.00" }),
        tx,
      );
      expect(nil.hslCoating).toBe("0.00");
      expect(nil.primer).toBe("0.00");

      // And a real amount goes through.
      const real = await auditedInsert(
        actor,
        costingSheet,
        draft({ hslCoating: "1850.00", primer: "640.00" }),
        tx,
      );
      expect(real.hslCoating).toBe("1850.00");
      expect(real.primer).toBe("640.00");
    });
  });

  it("carries a typed HSL coating and primer all the way into the total", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");

      /*
       * THE WIRING, not the arithmetic. Four separate pieces have to agree for
       * a typed amount to reach a quoted price: the column, the query that
       * reads it back, toInput that turns the row into engine input, and the
       * engine line itself. Each is tested on its own elsewhere; each passing
       * alone is exactly the state in which a field saves, reads back, and
       * silently contributes nothing. This is the one test that would fail if
       * any single link were missing.
       */
      const bare = await auditedInsert(actor, costingSheet, draft({ labour: "0.00", freight: "0.00" }), tx);
      const coated = await auditedInsert(
        actor,
        costingSheet,
        draft({ labour: "0.00", freight: "0.00", hslCoating: "1850.00", primer: "640.00" }),
        tx,
      );

      expect(toInput(coated).hslCoating).toBe(1850);
      expect(toInput(coated).primer).toBe(640);
      expect(toInput(bare).hslCoating).toBeUndefined();
      expect(toInput(bare).primer).toBeUndefined();

      const a = derive(bare).result;
      const b = derive(coated).result;

      expect(b.lines.some((l) => l.component === "HSL coating")).toBe(true);
      expect(b.lines.some((l) => l.component === "Primer")).toBe(true);
      expect(a.lines.some((l) => l.component === "HSL coating")).toBe(false);

      // 1,850 + 640. If any link in the chain dropped the value, this is zero.
      expect(b.total - a.total).toBeCloseTo(2490, 2);
    });
  });

  it("refuses an approval with nobody's name, no date, no rate or no margin", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const row = await auditedInsert(actor, costingSheet, draft(), tx);

      const halves = [
        { status: "Approved" as const },
        { status: "Approved" as const, approvedAt: new Date() },
        { status: "Approved" as const, approvedAt: new Date(), approvedBy: actor.id },
        {
          status: "Approved" as const,
          approvedAt: new Date(),
          approvedBy: actor.id,
          paperRate: "85.00",
        },
      ];

      for (const half of halves) {
        const bad = await expectFailure(tx, (sp) =>
          auditedUpdate(actor, costingSheet, row.id, half, sp),
        );
        expect(bad.threw, JSON.stringify(half)).toBe(true);
        expect(bad.message).toContain("costing_sheet_approval_complete");
      }

      // All five facts together go through.
      const approved = await auditedUpdate(
        actor,
        costingSheet,
        row.id,
        {
          status: "Approved",
          approvedAt: new Date(),
          approvedBy: actor.id,
          paperRate: "85.00",
          marginPct: "20.00",
        },
        tx,
      );
      expect(approved.status).toBe("Approved");
    });
  });

  it("refuses a quotation number on a sheet that is not approved", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const row = await auditedInsert(actor, costingSheet, draft(), tx);

      const bad = await expectFailure(tx, (sp) =>
        auditedUpdate(
          actor,
          costingSheet,
          row.id,
          { quotationNo: uniq("QT-TEST-"), quotedAt: new Date() },
          sp,
        ),
      );
      expect(bad.threw).toBe(true);
      expect(bad.message).toContain("costing_sheet_quotation_paired");
    });
  });

  it("refuses a gross margin of 100% but allows a markup of 150%", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");

      const bad = await expectFailure(tx, (sp) =>
        auditedInsert(
          actor,
          costingSheet,
          draft({ marginMode: "gross_margin", marginPct: "100.00" }),
          sp,
        ),
      );
      expect(bad.threw).toBe(true);
      expect(bad.message).toContain("costing_sheet_margin_sane");

      await auditedInsert(
        actor,
        costingSheet,
        draft({ marginMode: "markup", marginPct: "150.00" }),
        tx,
      );
    });
  });

  it("leaves a blank paper rate alone — a draft may not have one yet", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");
      const row = await auditedInsert(actor, costingSheet, draft(), tx);
      expect(row.paperRate).toBeNull();

      // Zero, however, is not a rate.
      const bad = await expectFailure(tx, (sp) =>
        auditedUpdate(actor, costingSheet, row.id, { paperRate: "0.00" }, sp),
      );
      expect(bad.threw).toBe(true);
      expect(bad.message).toContain("costing_sheet_paper_rate_positive");
    });
  });

  it("frees a voided sheet's number but never lets two live sheets share one", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const number = uniq("CST-TEST-");

      const first = await auditedInsert(actor, costingSheet, draft({ costingNo: number }), tx);

      const clash = await expectFailure(tx, (sp) =>
        auditedInsert(actor, costingSheet, draft({ costingNo: number }), sp),
      );
      expect(clash.threw).toBe(true);
      expect(clash.message).toContain("costing_sheet_no_key");

      await auditedSoftDelete(actor, costingSheet, first.id, tx);
      await auditedInsert(actor, costingSheet, draft({ costingNo: number }), tx);
    });
  });
});

/* -------------------------------------------------------------------------- */
/* What the form types actually reaches the row — DD14                         */
/* -------------------------------------------------------------------------- */

/*
 * THE TEST THAT SHOULD HAVE EXISTED ON 5 DEC 2026.
 *
 * 0054 added the job size to the schema, the form and the validator — and the
 * row builder in actions.ts, which lists every column by hand, never got its
 * two lines. So every costing saved a NULL and the box did nothing. It shipped
 * to production that way and nothing caught it: tsc cannot, because an absent
 * column in a Drizzle insert is a legal partial insert rather than a type
 * error, and no test went from a parsed form to a stored row and back.
 *
 * This one does. It is deliberately about the COLUMNS and not about the
 * arithmetic: every measurement the form offers has to survive the round trip,
 * and the list is spelled out so adding a box to the form without wiring it
 * through fails here.
 */
describe("every size the form offers survives the round trip", () => {
  const MEASUREMENTS = {
    sheetLengthIn: "25.00",
    sheetWidthIn: "36.00",
    partLengthIn: "18.00",
    partWidthIn: "12.50",
    jobLengthIn: "10.00",
    jobWidthIn: "8.00",
  } as const;

  it("stores the sheet, the part and the carton — none of them silently null", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const row = await auditedInsert(
        actor,
        costingSheet,
        draft({ ...MEASUREMENTS, partsPerSheet: 4, ups: 2 }),
        tx,
      );

      for (const [column, expected] of Object.entries(MEASUREMENTS)) {
        expect(row[column as keyof typeof row], column).toBe(expected);
      }
      expect(row.partsPerSheet).toBe(4);
      expect(row.ups).toBe(2);
    });
  });

  it("defaults parts per sheet to 1 in the database, not to 0 or null", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const row = await auditedInsert(actor, costingSheet, draft(), tx);
      expect(row.partsPerSheet).toBe(1);
    });
  });

  /*
   * And the engine reads what was stored. `toInput` is the other place a column
   * can go missing — it maps the row by hand too, and a field it forgets is a
   * field the arithmetic silently stops seeing.
   */
  it("hands the part and the parts count to the engine", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const row = await auditedInsert(
        actor,
        costingSheet,
        draft({ ...MEASUREMENTS, partsPerSheet: 4, ups: 2 }),
        tx,
      );
      const input = toInput(row);
      expect(input.partLengthIn).toBe(18);
      expect(input.partWidthIn).toBe(12.5);
      expect(input.partsPerSheet).toBe(4);

      // 5,000 sheets x 4 parts x 2 ups.
      expect(derive(row).result.costingPieces).toBe(40_000);
    });
  });

  it("refuses a part size with one dimension, at the database too", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const bad = await expectFailure(tx, (sp) =>
        auditedInsert(actor, costingSheet, draft({ partLengthIn: "18.00" }), sp),
      );
      expect(bad.threw).toBe(true);
      expect(bad.message).toContain("costing_sheet_job_size_complete");
    });
  });

  it("refuses zero parts to a sheet, at the database too", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");
      const bad = await expectFailure(tx, (sp) =>
        auditedInsert(actor, costingSheet, draft({ partsPerSheet: 0 }), sp),
      );
      expect(bad.threw).toBe(true);
      expect(bad.message).toContain("costing_sheet_parts_per_sheet_positive");
    });
  });
});

/* -------------------------------------------------------------------------- */
/* The rate master                                                             */
/* -------------------------------------------------------------------------- */

describe("the rate settings — which suggest and do not apply (DD10)", () => {
  /*
   * EVERY costing migration, not just the one that created the table.
   *
   * This read 0053 alone and broke the moment 0054 merged the metallic and UV
   * plate rates into a key 0053 has never heard of. Reading the directory means
   * the next rate to move, or be added, needs no change here — and the test
   * still fails if a key exists in the code and in no migration at all, which
   * is the thing it is actually for.
   */
  const migration = readdirSync("drizzle")
    .filter((f) => /^\d{4}.*costing.*\.sql$/.test(f))
    .sort()
    .map((f) => readFileSync(join("drizzle", f), "utf8"))
    .join("\n");

  it("spells every key the same way in the migrations and in the code", () => {
    for (const key of Object.values(RATE_SETTING_KEYS)) {
      expect(migration, key).toContain(`'${key}'`);
    }
  });

  /*
   * The other direction, which the test above cannot see: a key the migrations
   * seed and the code no longer reads. 0054 retired two of those, and a stale
   * row is not harmless — `loadSuggestedRates` would never read it, so the
   * figure would sit in the settings screen looking authoritative and change
   * nothing at all.
   */
  it("has retired the two plate keys 0054 merged, everywhere", () => {
    const retired = ["costing_plating_metallic", "costing_plating_uv"];
    for (const key of retired) {
      expect(Object.values(RATE_SETTING_KEYS), key).not.toContain(key);
    }
    // Named in 0054 only as the DELETE that removes them and in the down file
    // that puts them back — never seeded forward again.
    const up = readFileSync("drizzle/0054_costing_job_size.sql", "utf8");
    expect(up).toContain("DELETE FROM app_setting WHERE key IN (");
    expect(up).toContain("'costing_plating_metallic_uv'");
  });

  it("seeds no paper rate, by Utkarsh's instruction", () => {
    // Paper was the FIRST rate he said must be typed every time; DD10 made it
    // all of them. It still has no setting row at all, so there is not even a
    // figure to suggest — which is correct: paper moves weekly.
    expect(Object.keys(RATE_SETTING_KEYS)).not.toContain("paperRate");
    expect(migration).not.toMatch(/'costing_paper_rate'/);
  });

  it("has a row in the database for every key the code reads", async () => {
    await inRollback(async (tx) => {
      const keys = Object.values(RATE_SETTING_KEYS);
      const rows = (
        await tx.execute(
          sql`select key from app_setting where key = any(${sql.raw(
            `ARRAY[${keys.map((k) => `'${k}'`).join(",")}]`,
          )})`,
        )
      ).rows as { key: string }[];

      expect(rows.map((r) => r.key).sort()).toEqual([...keys].sort());
    });
  });
});

/* -------------------------------------------------------------------------- */
/* The row -> engine conversion, and the frozen snapshot                       */
/* -------------------------------------------------------------------------- */

describe("a stored sheet read back", () => {
  it("brings nulls to the engine as undefined, never as zero", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");
      const row = await auditedInsert(actor, costingSheet, draft(), tx);

      const input = toInput(row);

      /*
       * The single most consequential line in the module. If any of these
       * arrived as 0, the engine would read it as "confirmed, nothing to
       * charge" and price the job without ever saying what it had assumed.
       */
      expect(input.paperRate).toBeUndefined();
      expect(input.dieCharge).toBeUndefined();
      expect(input.labour).toBeUndefined();
      expect(input.freight).toBeUndefined();
      expect(input.pvc).toBeUndefined();
      expect(input.ups).toBeUndefined();
      expect(input.quotedQty).toBeUndefined();
      expect(input.spotUvFrame).toBeUndefined();

      // And the engine says so rather than pricing it anyway.
      const { result, incomplete } = derive(row);
      expect(incomplete).toBe(true);
      expect(result.missing.join(" ")).toMatch(/paper rate/i);
    });
  });

  it("reads numeric columns back as numbers, not as the strings the driver gives", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");
      const row = await auditedInsert(
        actor,
        costingSheet,
        draft({ sheetLengthIn: "22.50", paperRate: "85.00", labour: "0.00" }),
        tx,
      );

      const input = toInput(row);
      expect(input.sheetLengthIn).toBe(22.5);
      expect(input.paperRate).toBe(85);
      // Zero survives as zero. It is an answer.
      expect(input.labour).toBe(0);
    });
  });

  it("keeps the rates it was taken with, whatever the rate master later says", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");

      const row = await auditedInsert(
        actor,
        costingSheet,
        draft({
          paperRate: "85.00",
          printingType: "Normal",
          coloursNormal: 4,
          // Deliberately NOT the default: this is the snapshot the sheet keeps.
          rates: { ...RULEBOOK_RATES, printingNormalPer1000: 2000 },
        }),
        tx,
      );

      // Move the live setting the other way inside this transaction.
      await tx.execute(
        sql`update app_setting set value = '9999'
             where key = ${RATE_SETTING_KEYS.printingNormalPer1000}`,
      );

      const printing = derive(row).result.lines.find((l) => /printing/i.test(l.component));
      expect(printing).toBeDefined();
      // 5,000 sheets at ₹2,000 per 1,000 — the snapshot, not 1,000 and not 9,999.
      expect(printing!.amount).toBe(10_000);
    });
  });

  it("does NOT fill in a rate the sheet never recorded — it asks for it (DD10)", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ADMIN");

      /*
       * THE TEST THAT GUARDS DD10. `ratesOf()` used to spread RULEBOOK_RATES
       * underneath the snapshot so the engine always had a complete set. Put
       * that spread back and this goes red — which matters, because the failure
       * it prevents is silent: every untyped rate would start costing at an
       * unverified rulebook figure and no screen would say so.
       */
      const typedOnly = { printingNormalPer1000: 1000 } as never;
      const row = await auditedInsert(
        actor,
        costingSheet,
        draft({ rates: typedOnly, printingType: "Normal", coloursNormal: 4, pasting: "Side" }),
        tx,
      );

      expect(ratesOf(row).lockPastingPer1000Pieces).toBeUndefined();
      expect(ratesOf(row).platingNormal).toBeUndefined();

      const { result } = derive(row);

      // Printing has a rate, so it is costed. Plates and side pasting do not,
      // so they are named and NOT costed — and nothing is NaN.
      expect(result.lines.map((l) => l.component)).toContain("Printing (Normal)");
      expect(result.lines.map((l) => l.component)).not.toContain("Plates (Normal)");
      expect(result.lines.map((l) => l.component)).not.toContain("Side pasting");
      expect(result.missing.join(" ")).toContain("Plate rate, normal");
      expect(result.missing.join(" ")).toContain("Side pasting rate");
      expect(Number.isNaN(result.total)).toBe(false);
    });
  });

  it("accepts an empty rate snapshot — a costing saved before any rate was typed", async () => {
    await inRollback(async (tx) => {
      const actor = await makeUser(tx, "ACCOUNTS");
      const row = await auditedInsert(actor, costingSheet, draft({ rates: {} }), tx);

      const { result, incomplete } = derive(row);
      expect(incomplete).toBe(true);
      expect(Number.isNaN(result.total)).toBe(false);
      expect(result.total).toBe(0);
    });
  });
});
