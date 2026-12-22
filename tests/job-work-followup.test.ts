import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, type Tx } from "@/db/audit";
import { jobWorkFollowup, jobWorkOut, jobWorkReceipt, vendor } from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";
import {
  chaseCount,
  chaseList,
  followUpsFor,
  getChaseAfterDays,
  getJobWork,
  jobWorkRegister,
} from "@/modules/job-work-out/queries";
import { followUpSchema, parseFollowUp } from "@/modules/job-work-out/validation";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * Chasing work that is out — section P18.
 *
 * SAME WARNING AS tests/job-work-out.test.ts: "job work" means two opposite
 * movements in this factory. This file and that one are about material WE send
 * OUT to a vendor. tests/job-work.test.ts is section Z, where the CLIENT sends
 * material IN and no PO is coming. The names collide; nothing else does.
 *
 * What these tests actually defend is one boolean — needs_chase — and the
 * reason it takes thirty of them is that the boolean has to be right in four
 * states that look alike from outside: never rung, rung with no answer, rung
 * and promised a date still in the future, rung and promised a date that has
 * since come and gone. The first version got the second state wrong and
 * returned NULL, which a screen renders as nothing at all.
 *
 * EVERY DATE HERE IS RELATIVE TO TODAY. An earlier test in this project pinned
 * a hardcoded date, passed for three months and then failed on a Tuesday when
 * the data aged out of a rolling window. Nothing in this file may rot that way.
 */

const TIMEOUT = 60_000;

/** Today in IST, from the database rather than from the test runner's clock. */
async function todayIst(tx: Tx): Promise<string> {
  const rows = await tx.execute<{ d: string }>(sql`select today_ist()::text as d`);
  return String(rows.rows[0]!.d);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A consignment sent `sentDaysAgo` days back, optionally with a promised date. */
async function makeConsignment(
  tx: Tx,
  opts: { sentDaysAgo?: number; sentQty?: number; expectedBack?: string | null } = {},
) {
  const [item] = (
    await tx.execute<{ id: string }>(sql`
      select id from po_item where deleted_at is null and status = 'Open' limit 1
    `)
  ).rows;
  if (!item) return null;

  const today = await todayIst(tx);
  const sentOn = addDays(today, -(opts.sentDaysAgo ?? 20));

  const v = await auditedInsert(SYSTEM_ACTOR, vendor, { name: uniq("Chase Laminators ") }, tx);

  const out = await auditedInsert(
    SYSTEM_ACTOR,
    jobWorkOut,
    {
      challanNo: await allocateNumber(tx, "JW", "2026-09-01"),
      poItemId: item.id,
      stageCode: "LAMINATION",
      vendorId: v.id,
      sentAt: new Date(`${sentOn}T10:00:00+05:30`),
      sentQty: opts.sentQty ?? 10_000,
      unit: "Sheet",
      expectedBack: opts.expectedBack ?? null,
    },
    tx,
  );

  return { item, vendor: v, out, today, sentOn };
}

/** One chase, dated `daysAgo` days back, optionally promising `promisedBack`. */
async function chase(
  tx: Tx,
  outId: string,
  opts: { daysAgo?: number; note?: string; promisedBack?: string | null } = {},
) {
  const today = await todayIst(tx);
  const on = addDays(today, -(opts.daysAgo ?? 0));
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkFollowup,
    {
      jobWorkOutId: outId,
      chasedAt: new Date(`${on}T11:00:00+05:30`),
      note: opts.note ?? "Rang them",
      promisedBack: opts.promisedBack ?? null,
    },
    tx,
  );
}

/* -------------------------------------------------------------------------- */
/* The four states that look alike                                             */
/* -------------------------------------------------------------------------- */

describe("when a chase is due", () => {
  it(
    "wants a chase on a consignment out past the window that nobody has rung",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 20 });
        if (!made) return;

        const window = await getChaseAfterDays(tx);
        const row = (await getJobWork(made.out.id, tx))!;

        expect(row.chases).toBe(0);
        expect(row.lastChasedAt).toBeNull();
        expect(row.needsChase).toBe(true);
        // Due on sent + the window; late by everything after that.
        expect(row.effectiveDue).not.toBeNull();
        expect(row.daysLate).toBe(20 - window);
      });
    },
    TIMEOUT,
  );

  it(
    "leaves a young consignment alone, even with no promised date",
    async () => {
      await inRollback(async (tx) => {
        const window = await getChaseAfterDays(tx);
        const made = await makeConsignment(tx, { sentDaysAgo: Math.max(window - 2, 0) });
        if (!made) return;

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.needsChase).toBe(false);
        expect(row.daysLate).toBe(0);
      });
    },
    TIMEOUT,
  );

  it(
    "goes quiet for the window after a call that got no answer",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 20 });
        if (!made) return;

        await chase(tx, made.out.id, { daysAgo: 0, note: "No answer" });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.chases).toBe(1);
        expect(row.promises).toBe(0);
        expect(row.lastPromisedBack).toBeNull();
        expect(row.needsChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "is NEVER null — a chased consignment with no promise returns false, not nothing",
    async () => {
      /*
       * THE REGRESSION. The first version of the view compared
       * last_promise_at = last_chased_at with a plain `=`. On a consignment that
       * had been rung but never given a date, last_promise_at is NULL, and
       * `NULL = timestamp` is NULL, so the whole OR chain evaluated to NULL and
       * needs_chase came back neither true nor false. A probe against the real
       * database caught it; nothing in TypeScript would have.
       */
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 20 });
        if (!made) return;

        await chase(tx, made.out.id, { daysAgo: 0, note: "No answer" });

        const raw = await tx.execute<{ needs_chase: boolean | null }>(sql`
          select needs_chase from v_job_work_outstanding where id = ${made.out.id}
        `);
        expect(raw.rows[0]!.needs_chase).not.toBeNull();
        expect(raw.rows[0]!.needs_chase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "asks again once an unanswered call is itself older than the window",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 40 });
        if (!made) return;

        const window = await getChaseAfterDays(tx);
        await chase(tx, made.out.id, { daysAgo: window + 1, note: "No answer" });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.chases).toBe(1);
        expect(row.needsChase).toBe(true);
      });
    },
    TIMEOUT,
  );

  it(
    "goes quiet when they promise a date still to come",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 20 });
        if (!made) return;

        const promised = addDays(made.today, 3);
        await chase(tx, made.out.id, { daysAgo: 0, promisedBack: promised });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.promises).toBe(1);
        expect(row.lastPromisedBack?.slice(0, 10)).toBe(promised);
        expect(row.effectiveDue?.slice(0, 10)).toBe(promised);
        expect(row.daysLate).toBe(0);
        expect(row.needsChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "speaks up the moment a promised date passes",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 30 });
        if (!made) return;

        // Rung ten days ago; they promised it back four days ago. That day came
        // and went. This is the state the whole feature exists for: a vendor who
        // answers the phone, gives a date, and misses it.
        await chase(tx, made.out.id, {
          daysAgo: 10,
          promisedBack: addDays(made.today, -4),
          note: "Promised end of last week",
        });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.effectiveDue?.slice(0, 10)).toBe(addDays(made.today, -4));
        expect(row.daysLate).toBe(4);
        expect(row.needsChase).toBe(true);
      });
    },
    TIMEOUT,
  );

  it(
    "after a missed promise, a fresh unanswered call buys the window again",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 30 });
        if (!made) return;

        await chase(tx, made.out.id, { daysAgo: 10, promisedBack: addDays(made.today, -4) });
        await chase(tx, made.out.id, { daysAgo: 0, note: "Rang again, nobody picked up" });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.chases).toBe(2);
        expect(row.promises).toBe(1);
        // The standing promise is still the missed one, so it is still late...
        expect(row.effectiveDue?.slice(0, 10)).toBe(addDays(made.today, -4));
        expect(row.daysLate).toBe(4);
        // ...but somebody has just rung, so it is not waiting on a call.
        expect(row.needsChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "takes the newest promise, not the first one",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 30 });
        if (!made) return;

        await chase(tx, made.out.id, { daysAgo: 12, promisedBack: addDays(made.today, -6) });
        const latest = addDays(made.today, 2);
        await chase(tx, made.out.id, { daysAgo: 0, promisedBack: latest });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.promises).toBe(2);
        expect(row.lastPromisedBack?.slice(0, 10)).toBe(latest);
        expect(row.needsChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "lets a promise override the date written on the challan",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, {
          sentDaysAgo: 20,
          expectedBack: addDays(await todayIst(tx), -10),
        });
        if (!made) return;

        // Late against the original promise, and that stays true and visible.
        let row = (await getJobWork(made.out.id, tx))!;
        expect(row.isOverdue).toBe(true);
        expect(row.needsChase).toBe(true);

        const promised = addDays(made.today, 4);
        await chase(tx, made.out.id, { daysAgo: 0, promisedBack: promised });

        row = (await getJobWork(made.out.id, tx))!;
        // is_overdue is untouched — the challan's date really did pass.
        expect(row.isOverdue).toBe(true);
        expect(row.expectedBack?.slice(0, 10)).toBe(addDays(made.today, -10));
        // But what we now measure against, and chase on, has moved.
        expect(row.effectiveDue?.slice(0, 10)).toBe(promised);
        expect(row.needsChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "stops chasing a consignment that has come back in full",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 20, sentQty: 500 });
        if (!made) return;

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkReceipt,
          { jobWorkOutId: made.out.id, receivedAt: new Date(), receivedQty: 500 },
          tx,
        );

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.isClosed).toBe(true);
        expect(row.needsChase).toBe(false);
        expect(row.effectiveDue).toBeNull();
        expect(row.daysLate).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "keeps chasing a consignment that came back short",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 20, sentQty: 500 });
        if (!made) return;

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkReceipt,
          { jobWorkOutId: made.out.id, receivedAt: new Date(), receivedQty: 400 },
          tx,
        );

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.isClosed).toBe(false);
        expect(row.balanceQty).toBe(100);
        expect(row.needsChase).toBe(true);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* The history                                                                 */
/* -------------------------------------------------------------------------- */

describe("the chase history", () => {
  it(
    "reads back newest first, with what was said",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 30 });
        if (!made) return;

        await chase(tx, made.out.id, { daysAgo: 9, note: "First call, no answer" });
        await chase(tx, made.out.id, { daysAgo: 2, note: "Ramesh says Friday", promisedBack: addDays(made.today, 3) });

        const history = await followUpsFor(made.out.id, tx);
        expect(history).toHaveLength(2);
        expect(history[0]!.note).toBe("Ramesh says Friday");
        expect(history[0]!.promisedBack).toBe(addDays(made.today, 3));
        expect(history[1]!.note).toBe("First call, no answer");
        expect(history[1]!.promisedBack).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "counts how many times they have promised, which is the slippage",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 40 });
        if (!made) return;

        await chase(tx, made.out.id, { daysAgo: 20, promisedBack: addDays(made.today, -14) });
        await chase(tx, made.out.id, { daysAgo: 13, promisedBack: addDays(made.today, -7) });
        await chase(tx, made.out.id, { daysAgo: 6, promisedBack: addDays(made.today, -1) });

        const row = (await getJobWork(made.out.id, tx))!;
        expect(row.chases).toBe(3);
        expect(row.promises).toBe(3);
        // Three promises, three misses, and still out.
        expect(row.needsChase).toBe(true);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* The lists                                                                   */
/* -------------------------------------------------------------------------- */

describe("the chase list", () => {
  it(
    "puts the worst-overdue consignment first, and counts the same rows",
    async () => {
      await inRollback(async (tx) => {
        const bad = await makeConsignment(tx, { sentDaysAgo: 60 });
        if (!bad) return;
        const mild = await makeConsignment(tx, { sentDaysAgo: 20 });
        if (!mild) return;

        const list = await chaseList(tx);
        const ids = list.map((r) => r.id);
        expect(ids).toContain(bad.out.id);
        expect(ids).toContain(mild.out.id);
        expect(ids.indexOf(bad.out.id)).toBeLessThan(ids.indexOf(mild.out.id));
        expect(list.every((r) => r.needsChase)).toBe(true);

        const counted = await chaseCount(tx);
        expect(counted.needsChase).toBeGreaterThanOrEqual(2);
        expect(counted.oldestDaysLate).toBe(list[0]!.daysLate);
      });
    },
    TIMEOUT,
  );

  it(
    "floats what needs chasing to the top of the register",
    async () => {
      await inRollback(async (tx) => {
        // Sent longer ago, but a promise still to come, so it is NOT waiting on
        // a call. Under the old sort it would have led the register anyway.
        const quiet = await makeConsignment(tx, { sentDaysAgo: 50 });
        if (!quiet) return;
        await chase(tx, quiet.out.id, { daysAgo: 0, promisedBack: addDays(quiet.today, 5) });

        const loud = await makeConsignment(tx, { sentDaysAgo: 20 });
        if (!loud) return;

        const register = await jobWorkRegister(tx);
        const ids = register.map((r) => r.id);
        expect(ids.indexOf(loud.out.id)).toBeLessThan(ids.indexOf(quiet.out.id));
      });
    },
    TIMEOUT,
  );

  it(
    "keeps the register's own promise: nothing closed appears above anything open",
    async () => {
      await inRollback(async (tx) => {
        const register = await jobWorkRegister(tx);
        const firstClosed = register.findIndex((r) => r.isClosed);
        if (firstClosed === -1) return;
        expect(register.slice(firstClosed).every((r) => r.isClosed)).toBe(true);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* What the database refuses                                                   */
/* -------------------------------------------------------------------------- */

/*
 * Each of these asserts on the MESSAGE as well as the failure, because "it
 * threw" is satisfied by a typo in the test's own SQL. Naming the constraint is
 * what proves the rule under test is the rule that fired.
 */
describe("what the database will not accept", () => {
  it(
    "refuses a follow-up with nothing in it",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx);
        if (!made) return;

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_followup (job_work_out_id, chased_at, note)
            values (${made.out.id}, now(), '   ')
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_followup_note_not_blank");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a promise dated before the call that produced it",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx);
        if (!made) return;

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_followup (job_work_out_id, chased_at, note, promised_back)
            values (${made.out.id}, now(), 'said yesterday',
                    (now() at time zone 'Asia/Kolkata')::date - 1)
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_followup_promise_not_past");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a follow-up dated before the material left",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx, { sentDaysAgo: 5 });
        if (!made) return;

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_followup (job_work_out_id, chased_at, note)
            values (${made.out.id}, now() - interval '30 days', 'before it even went')
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("cannot be dated before the material was sent");
      });
    },
    TIMEOUT,
  );

  it(
    "will not let a recorded follow-up be edited",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx);
        if (!made) return;
        await chase(tx, made.out.id, { note: "what was actually said" });

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            update job_work_followup set note = 'something else'
            where job_work_out_id = ${made.out.id}
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("append-only");
      });
    },
    TIMEOUT,
  );

  it(
    "will not let a recorded follow-up be deleted",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeConsignment(tx);
        if (!made) return;
        await chase(tx, made.out.id);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            delete from job_work_followup where job_work_out_id = ${made.out.id}
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("append-only");
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* The setting                                                                 */
/* -------------------------------------------------------------------------- */

describe("the chase window", () => {
  it(
    "is a whole number of days, and SQL and TypeScript agree on it",
    async () => {
      await inRollback(async (tx) => {
        const fromTs = await getChaseAfterDays(tx);
        expect(Number.isInteger(fromTs)).toBe(true);
        expect(fromTs).toBeGreaterThan(0);

        const fromSql = await tx.execute<{ d: number }>(sql`
          select app_setting_int('job_work_chase_after_days', 7) as d
        `);
        expect(Number(fromSql.rows[0]!.d)).toBe(fromTs);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* The form                                                                    */
/* -------------------------------------------------------------------------- */

describe("the follow-up form", () => {
  const base = {
    jobWorkOutId: "11111111-1111-4111-8111-111111111111",
    chasedAt: "2026-12-20T11:00",
    note: "Rang Shree, says Tuesday",
    promisedBack: "2026-12-23",
  };

  it("takes a complete follow-up", () => {
    expect(followUpSchema.safeParse(base).success).toBe(true);
  });

  it("takes one with no promised date, which is the commonest kind", () => {
    const r = followUpSchema.safeParse({ ...base, promisedBack: "" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.promisedBack).toBeNull();
  });

  it("refuses a blank note", () => {
    const r = followUpSchema.safeParse({ ...base, note: "   " });
    expect(r.success).toBe(false);
  });

  it("refuses a promise dated before the call", () => {
    const r = followUpSchema.safeParse({ ...base, promisedBack: "2026-12-19" });
    expect(r.success).toBe(false);
  });

  it("allows a promise dated the same day as the call", () => {
    expect(followUpSchema.safeParse({ ...base, promisedBack: "2026-12-20" }).success).toBe(true);
  });

  it("reads a form the way the page submits it", () => {
    const fd = new FormData();
    fd.set("jobWorkOutId", base.jobWorkOutId);
    fd.set("chasedAt", base.chasedAt);
    fd.set("note", base.note);
    fd.set("promisedBack", "");

    const r = parseFollowUp(fd);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.note).toBe(base.note);
      expect(r.data.promisedBack).toBeNull();
    }
  });
});
