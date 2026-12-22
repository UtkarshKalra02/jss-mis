import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, auditedSoftDelete, type Tx } from "@/db/audit";
import {
  jobCard,
  jobCardItem,
  jobWorkIn,
  jobWorkInProcess,
  jobWorkInReturn,
  jobWorkParty,
  jobWorkPartyFollowup,
} from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";
import {
  cardsFor,
  getJobWorkIn,
  getPaymentChaseAfterDays,
  jobWorkInRegister,
  partyDues,
  paymentChaseCount,
  paymentFollowUpsFor,
  processesFor,
  returnsFor,
  unbilledJobs,
} from "@/modules/job-work-in/queries";
import {
  billingSchema,
  paymentFollowUpSchema,
  receiveInSchema,
  returnOutSchema,
} from "@/modules/job-work-in/validation";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * Job work coming IN — section P19.
 *
 * THE THIRD FILE IN THIS PROJECT ABOUT SOMETHING CALLED JOB WORK. Before
 * changing anything here, check which one you are in:
 *
 *   tests/job-work.test.ts            section Z — the client sends their own
 *                                     material and NO PO is coming. A flag on
 *                                     purchase_order.
 *   tests/job-work-out.test.ts        P17 — WE send material to a vendor.
 *   tests/job-work-followup.test.ts   P18 — chasing that vendor.
 *   tests/job-work-in.test.ts         P19 — a PARTY sends material to US (here).
 *
 * The names collide and nothing else does. P17's file was very nearly written
 * over the top of section Z's.
 *
 * WHAT THESE TESTS DEFEND is two computed booleans — needs_billing and
 * needs_payment_chase — and one computed date, payment_due_on, which exists so
 * that "past terms" is answerable WITHOUT this system storing an amount. If a
 * rupee figure ever appears in job_work_in, these tests are the record of why
 * it should not.
 *
 * EVERY DATE IS RELATIVE TO TODAY, read from the database. A test in this
 * project once pinned a hard date, passed for three months and failed on a
 * Tuesday when its data aged out of a rolling window.
 */

const TIMEOUT = 60_000;

async function todayIst(tx: Tx): Promise<string> {
  const rows = await tx.execute<{ d: string }>(sql`select today_ist()::text as d`);
  return String(rows.rows[0]!.d);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function makeParty(tx: Tx, opts: { terms?: number; active?: boolean } = {}) {
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkParty,
    {
      code: uniq("JWP"),
      name: uniq("Test Party "),
      paymentTermsDays: opts.terms ?? 30,
      isActive: opts.active ?? true,
    },
    tx,
  );
}

async function makeJob(
  tx: Tx,
  partyId: string,
  opts: { daysAgo?: number; qty?: number; promisedBack?: string | null } = {},
) {
  const today = await todayIst(tx);
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkIn,
    {
      challanNo: await allocateNumber(tx, "JWI", "2026-09-01"),
      partyId: partyId,
      description: "8,000 printed cartons for matt lamination",
      receivedAt: new Date(`${addDays(today, -(opts.daysAgo ?? 20))}T10:00:00+05:30`),
      receivedQty: opts.qty ?? 8_000,
      unit: "Sheet",
      promisedBack: opts.promisedBack ?? null,
    },
    tx,
  );
}

/**
 * A consignment WITH its processes, which is the only shape the system can
 * actually produce — the schema wants at least one and the action writes them
 * in the same transaction as the consignment itself.
 *
 * `makeJob` above deliberately makes one WITHOUT any, because several tests
 * here are about quantities and dates and do not care what is being done to the
 * material. Nothing asserts on a process-less consignment as though it were
 * normal.
 */
async function makeJobWithProcesses(
  tx: Tx,
  partyId: string,
  stageCodes: string[],
  opts: { daysAgo?: number; qty?: number; promisedBack?: string | null } = {},
) {
  const job = await makeJob(tx, partyId, opts);
  for (const [i, stageCode] of stageCodes.entries()) {
    await auditedInsert(
      SYSTEM_ACTOR,
      jobWorkInProcess,
      { jobWorkInId: job.id, stageCode, seq: i + 1 },
      tx,
    );
  }
  return job;
}

async function sendBack(tx: Tx, jobId: string, qty: number, daysAgo = 0) {
  const today = await todayIst(tx);
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkInReturn,
    {
      jobWorkInId: jobId,
      returnedAt: new Date(`${addDays(today, -daysAgo)}T15:00:00+05:30`),
      returnedQty: qty,
    },
    tx,
  );
}

/** Billing is an update, not an insert — the one place this module mutates. */
async function bill(tx: Tx, jobId: string, on: string, ref = "BUSY/JW/001") {
  await tx.execute(sql`
    update job_work_in set billed_on = ${on}, bill_ref = ${ref} where id = ${jobId}
  `);
}

async function pay(tx: Tx, jobId: string, on: string, ref = "NEFT/0001") {
  await tx.execute(sql`
    update job_work_in set paid_on = ${on}, payment_ref = ${ref} where id = ${jobId}
  `);
}

/* -------------------------------------------------------------------------- */
/* Their material                                                              */
/* -------------------------------------------------------------------------- */

describe("whose material is here", () => {
  it(
    "counts a fresh arrival as entirely still here",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 5, qty: 8_000 });

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.receivedQty).toBe(8_000);
        expect(r.returnedQty).toBe(0);
        expect(r.balanceQty).toBe(8_000);
        expect(r.isComplete).toBe(false);
        expect(r.daysIn).toBe(5);
        expect(r.needsBilling).toBe(false);
        expect(r.paymentDueOn).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "takes their material back in lots",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 20, qty: 8_000 });

        await sendBack(tx, job.id, 5_000, 10);
        let r = (await getJobWorkIn(job.id, tx))!;
        expect(r.balanceQty).toBe(3_000);
        expect(r.returns).toBe(1);
        expect(r.isComplete).toBe(false);
        expect(r.needsBilling).toBe(false);

        await sendBack(tx, job.id, 3_000, 2);
        r = (await getJobWorkIn(job.id, tx))!;
        expect(r.balanceQty).toBe(0);
        expect(r.returns).toBe(2);
        expect(r.isComplete).toBe(true);
        expect(r.daysIn).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "leaves a shortfall visible rather than calling the job finished",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { qty: 8_000 });
        await sendBack(tx, job.id, 7_900);

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.balanceQty).toBe(100);
        expect(r.isComplete).toBe(false);
        // 100 of their sheets are unaccounted for. That is their loss and our
        // problem, and it is the figure paper challans never total.
        expect(r.needsBilling).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "shows a negative balance rather than hiding it",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { qty: 500 });
        await sendBack(tx, job.id, 600);

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.balanceQty).toBe(-100);
        expect(r.isComplete).toBe(true);
      });
    },
    TIMEOUT,
  );

  it(
    "puts their material back on the balance when a return is voided",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { qty: 8_000 });
        const ret = await sendBack(tx, job.id, 8_000);

        expect((await getJobWorkIn(job.id, tx))!.isComplete).toBe(true);

        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkInReturn, ret.id, tx);

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.balanceQty).toBe(8_000);
        expect(r.isComplete).toBe(false);

        // The voided row stays on the record, struck through by the screen.
        const history = await returnsFor(job.id, tx);
        expect(history).toHaveLength(1);
        expect(history[0]!.voided).toBe(true);
      });
    },
    TIMEOUT,
  );

  it(
    "flags material we promised back and have not returned — our failure, not theirs",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, {
          daysAgo: 20,
          promisedBack: addDays(today, -4),
        });

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.isLateBack).toBe(true);
      });
    },
    TIMEOUT,
  );

  it(
    "stops calling it late once their material has gone back",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, {
          daysAgo: 20,
          qty: 500,
          promisedBack: addDays(today, -4),
        });
        await sendBack(tx, job.id, 500);

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.isLateBack).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "leads the register with material still here",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const done = await makeJob(tx, party.id, { daysAgo: 50, qty: 100 });
        await sendBack(tx, done.id, 100);
        const here = await makeJob(tx, party.id, { daysAgo: 3 });

        const register = await jobWorkInRegister(tx);
        const ids = register.map((r) => r.id);
        expect(ids.indexOf(here.id)).toBeLessThan(ids.indexOf(done.id));
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* Billing — the quiet leak                                                    */
/* -------------------------------------------------------------------------- */

describe("work that finished and was never billed", () => {
  it(
    "asks for a bill only once all of their material has gone back",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { qty: 8_000 });

        expect((await getJobWorkIn(job.id, tx))!.needsBilling).toBe(false);

        await sendBack(tx, job.id, 8_000);
        expect((await getJobWorkIn(job.id, tx))!.needsBilling).toBe(true);

        const waiting = await unbilledJobs(tx);
        expect(waiting.map((w) => w.id)).toContain(job.id);
      });
    },
    TIMEOUT,
  );

  it(
    "stops asking once a bill is recorded",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { qty: 500 });
        await sendBack(tx, job.id, 500);

        await bill(tx, job.id, today, "BUSY/JW/118");

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.needsBilling).toBe(false);
        expect(r.billRef).toBe("BUSY/JW/118");
        expect((await unbilledJobs(tx)).map((w) => w.id)).not.toContain(job.id);
      });
    },
    TIMEOUT,
  );

  it(
    "works the due date out from the party's own terms, with no amount stored",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx, { terms: 45 });
        const job = await makeJob(tx, party.id, { qty: 500 });
        await sendBack(tx, job.id, 500);
        await bill(tx, job.id, addDays(today, -10));

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.paymentTermsDays).toBe(45);
        expect(r.paymentDueOn?.slice(0, 10)).toBe(addDays(today, 35));
        expect(r.paymentOverdue).toBe(false);
        expect(r.daysPastTerms).toBe(0);

        // THE POINT OF THE WHOLE DESIGN: no column here holds a figure.
        const cols = await tx.execute<{ column_name: string }>(sql`
          select column_name from information_schema.columns
          where table_name = 'job_work_in'
        `);
        const names = cols.rows.map((c) => String(c.column_name));
        for (const banned of ["amount", "rate", "value", "total", "taxable", "gst"]) {
          expect(names.some((n) => n.includes(banned))).toBe(false);
        }
      });
    },
    TIMEOUT,
  );

  it(
    "counts the days past terms once the due date has gone",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx, { terms: 30 });
        const job = await makeJob(tx, party.id, { daysAgo: 50, qty: 500 });
        await sendBack(tx, job.id, 500, 40);
        await bill(tx, job.id, addDays(today, -33));

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.paymentOverdue).toBe(true);
        expect(r.daysPastTerms).toBe(3);
      });
    },
    TIMEOUT,
  );

  it(
    "goes quiet the moment a payment is recorded",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 50, qty: 500 });
        await sendBack(tx, job.id, 500, 40);
        await bill(tx, job.id, addDays(today, -40));
        await pay(tx, job.id, today);

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.paymentOverdue).toBe(false);
        expect(r.daysPastTerms).toBeNull();
        expect(r.paidOn?.slice(0, 10)).toBe(today);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* The accountant's screen                                                     */
/* -------------------------------------------------------------------------- */

describe("which party to ring about money", () => {
  it(
    "lists a party whose work is finished and unbilled, but does not call it a debt",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { qty: 500 });
        await sendBack(tx, job.id, 500);

        const row = (await partyDues(tx)).find((p) => p.partyId === party.id)!;
        expect(row.unbilledJobs).toBe(1);
        expect(row.unpaidBills).toBe(0);
        expect(row.overdueBills).toBe(0);
        // Nothing is owed until a bill exists, so no call is due.
        expect(row.needsPaymentChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "asks for a call once a bill is past the party's terms",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx, { terms: 30 });
        const job = await makeJob(tx, party.id, { daysAgo: 50, qty: 500 });
        await sendBack(tx, job.id, 500, 40);
        await bill(tx, job.id, addDays(today, -35));

        const row = (await partyDues(tx)).find((p) => p.partyId === party.id)!;
        expect(row.overdueBills).toBe(1);
        expect(row.worstDaysPastTerms).toBe(5);
        expect(row.needsPaymentChase).toBe(true);
        expect(row.chases).toBe(0);
      });
    },
    TIMEOUT,
  );

  it(
    "is NEVER null — the P18 bug, re-checked in this view",
    async () => {
      /*
       * The same shape of mistake that made needs_chase neither true nor false
       * in P18: comparing two timestamps with `=` where one is NULL. Here it is
       * written with IS NOT DISTINCT FROM. This asserts on the RAW column
       * because a NULL arrives in TypeScript as a falsy value and every
       * `toBe(false)` above would pass while the screen showed nothing.
       */
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 50, qty: 500 });
        await sendBack(tx, job.id, 500, 40);
        await bill(tx, job.id, addDays(today, -40));

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          { partyId: party.id, chasedAt: new Date(), note: "Nobody picked up" },
          tx,
        );

        const raw = await tx.execute<{ needs_payment_chase: boolean | null }>(sql`
          select needs_payment_chase from v_job_work_party_dues where party_id = ${party.id}
        `);
        expect(raw.rows[0]!.needs_payment_chase).not.toBeNull();
        expect(raw.rows[0]!.needs_payment_chase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "goes quiet when they promise a date, and speaks up when it passes",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 60, qty: 500 });
        await sendBack(tx, job.id, 500, 50);
        await bill(tx, job.id, addDays(today, -45));

        // They promise next week.
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          {
            partyId: party.id,
            chasedAt: new Date(),
            note: "Cheque on Friday",
            promisedPayBy: addDays(today, 5),
          },
          tx,
        );
        let row = (await partyDues(tx)).find((p) => p.partyId === party.id)!;
        expect(row.needsPaymentChase).toBe(false);
        expect(row.lastPromisedPayBy?.slice(0, 10)).toBe(addDays(today, 5));

        // A promise made a fortnight ago for a day that has since passed.
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          {
            partyId: party.id,
            chasedAt: new Date(`${addDays(today, -14)}T11:00:00+05:30`),
            note: "Said last week",
            promisedPayBy: addDays(today, -7),
          },
          tx,
        );
        row = (await partyDues(tx)).find((p) => p.partyId === party.id)!;
        // The NEWEST promise still governs, so still quiet.
        expect(row.chases).toBe(2);
        expect(row.lastPromisedPayBy?.slice(0, 10)).toBe(addDays(today, 5));
        expect(row.needsPaymentChase).toBe(false);
      });
    },
    TIMEOUT,
  );

  it(
    "speaks up again once an unanswered call is older than the interval",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const window = await getPaymentChaseAfterDays(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 90, qty: 500 });
        await sendBack(tx, job.id, 500, 80);
        await bill(tx, job.id, addDays(today, -70));

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          {
            partyId: party.id,
            chasedAt: new Date(`${addDays(today, -(window + 1))}T11:00:00+05:30`),
            note: "No answer",
          },
          tx,
        );

        const row = (await partyDues(tx)).find((p) => p.partyId === party.id)!;
        expect(row.chases).toBe(1);
        expect(row.needsPaymentChase).toBe(true);
      });
    },
    TIMEOUT,
  );

  it(
    "drops the party off the screen entirely once everything is settled",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 50, qty: 500 });
        await sendBack(tx, job.id, 500, 40);
        await bill(tx, job.id, addDays(today, -40));
        await pay(tx, job.id, today);

        const row = (await partyDues(tx)).find((p) => p.partyId === party.id);
        expect(row).toBeUndefined();
      });
    },
    TIMEOUT,
  );

  it(
    "counts the same parties the list shows",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 60, qty: 500 });
        await sendBack(tx, job.id, 500, 50);
        await bill(tx, job.id, addDays(today, -45));

        const listed = (await partyDues(tx)).filter((p) => p.needsPaymentChase);
        const counted = await paymentChaseCount(tx);
        expect(counted.parties).toBe(listed.length);
        expect(counted.parties).toBeGreaterThanOrEqual(1);
      });
    },
    TIMEOUT,
  );

  it(
    "keeps the chase history against the party, newest first",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          {
            partyId: party.id,
            chasedAt: new Date(`${addDays(today, -9)}T11:00:00+05:30`),
            note: "First call, no answer",
          },
          tx,
        );
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          {
            partyId: party.id,
            chasedAt: new Date(`${addDays(today, -2)}T11:00:00+05:30`),
            note: "Accounts says Friday",
            promisedPayBy: addDays(today, 3),
          },
          tx,
        );

        const history = await paymentFollowUpsFor(party.id, tx);
        expect(history).toHaveLength(2);
        expect(history[0]!.note).toBe("Accounts says Friday");
        expect(history[0]!.promisedPayBy).toBe(addDays(today, 3));
        expect(history[1]!.promisedPayBy).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "lists an inactive party who still owes us for finished work",
    async () => {
      /*
       * THE FLAG TEST THAT STOOD HERE IS GONE WITH THE FLAG (0062). Its
       * successor asks the equivalent question of a master: a party who has
       * stopped sending new work can still owe for the last lot, and dropping
       * them off the accountant's screen because they are marked inactive would
       * hide a real debt behind a tidy list.
       */
      await inRollback(async (tx) => {
        const party = await makeParty(tx, { active: false });
        const job = await makeJob(tx, party.id, { qty: 500 });
        await sendBack(tx, job.id, 500);

        const row = (await partyDues(tx)).find((p) => p.partyId === party.id)!;
        expect(row).toBeDefined();
        expect(row.isActive).toBe(false);
        expect(row.unbilledJobs).toBe(1);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* Many processes (0062)                                                        */
/* -------------------------------------------------------------------------- */

describe("what is being done to their material", () => {
  it(
    "takes several processes on one consignment, in the order they were picked",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, [
          "LAMINATION",
          "DIE_CUT",
          "PASTING",
        ]);

        const procs = await processesFor(job.id, tx);
        expect(procs.map((p) => p.stageCode)).toEqual(["LAMINATION", "DIE_CUT", "PASTING"]);
        expect(procs.map((p) => p.seq)).toEqual([1, 2, 3]);

        const r = (await getJobWorkIn(job.id, tx))!;
        expect(r.processCount).toBe(3);
        // The register prints them as one line in working order.
        expect(r.processes).toContain("→");
      });
    },
    TIMEOUT,
  );

  it(
    "sorts a process with no stated position AFTER the ones that have one",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["LAMINATION"]);

        // The floor discovers a second process halfway through and nobody has
        // decided where it sits. NULL must not jump to the front.
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          { jobWorkInId: job.id, stageCode: "FOILING", seq: null },
          tx,
        );

        const procs = await processesFor(job.id, tx);
        expect(procs.map((p) => p.stageCode)).toEqual(["LAMINATION", "FOILING"]);
        expect(procs[1]!.seq).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "refuses the same process twice on one consignment",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["LAMINATION"]);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_in_process (job_work_in_id, stage_code)
            values (${job.id}, 'LAMINATION')
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_in_process_key");
      });
    },
    TIMEOUT,
  );

  it(
    "lets a removed process be added back, because the index is partial",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["LAMINATION", "PASTING"]);

        const procs = await processesFor(job.id, tx);
        const pasting = procs.find((p) => p.stageCode === "PASTING")!;
        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkInProcess, pasting.id, tx);

        expect((await processesFor(job.id, tx)).map((p) => p.stageCode)).toEqual(["LAMINATION"]);

        // A genuine insert, not a resurrection (C5).
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          { jobWorkInId: job.id, stageCode: "PASTING", seq: 2 },
          tx,
        );
        expect((await processesFor(job.id, tx)).map((p) => p.stageCode)).toEqual([
          "LAMINATION",
          "PASTING",
        ]);
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a process that is not a stage this factory has",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_in_process (job_work_in_id, stage_code)
            values (${job.id}, 'SANDBLASTING')
          `);
        });
        expect(r.threw).toBe(true);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* Job cards for a party's material (0062)                                      */
/* -------------------------------------------------------------------------- */

describe("a job card for their material", () => {
  async function makeCard(tx: Tx) {
    return auditedInsert(
      SYSTEM_ACTOR,
      jobCard,
      { jcNo: uniq("JC-TEST-"), status: "Planned" },
      tx,
    );
  }

  it(
    "puts a consignment on a job card with no PO item behind it",
    async () => {
      /*
       * THE POINT OF 0062. Spec section 3 anchored everything the floor does to
       * a PO item, and 0061 kept a party's material out of job cards for that
       * reason. The floor still needs a sheet of paper telling it what to do
       * with a party's board, so job_card_item gained a second anchor.
       */
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["LAMINATION"]);
        const card = await makeCard(tx);

        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id, plannedQty: 8_000 },
          tx,
        );

        const cards = await cardsFor(job.id, tx);
        expect(cards).toHaveLength(1);
        expect(cards[0]!.jcNo).toBe(card.jcNo);
        expect(cards[0]!.plannedQty).toBe(8_000);

        expect((await getJobWorkIn(job.id, tx))!.jobCards).toBe(1);
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a card line with no anchor at all",
    async () => {
      await inRollback(async (tx) => {
        const card = await makeCard(tx);
        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_card_item (job_card_id) values (${card.id})
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_card_item_one_anchor");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a card line anchored to BOTH a PO item and a consignment",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);
        const card = await makeCard(tx);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_card_item (job_card_id, po_item_id, job_work_in_id)
            select ${card.id}, (select id from po_item where deleted_at is null limit 1), ${job.id}
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_card_item_one_anchor");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses the same consignment twice on one card",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);
        const card = await makeCard(tx);

        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id },
          tx,
        );

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_card_item (job_card_id, job_work_in_id)
            values (${card.id}, ${job.id})
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_card_item_job_work_in_key");
      });
    },
    TIMEOUT,
  );

  it(
    "takes a consignment off a card without touching the card",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);
        const card = await makeCard(tx);

        const line = await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id },
          tx,
        );
        expect(await cardsFor(job.id, tx)).toHaveLength(1);

        await auditedSoftDelete(SYSTEM_ACTOR, jobCardItem, line.id, tx);
        expect(await cardsFor(job.id, tx)).toHaveLength(0);
        expect((await getJobWorkIn(job.id, tx))!.jobCards).toBe(0);
      });
    },
    TIMEOUT,
  );

  it(
    "keeps a consignment-anchored card line out of every PO-item report",
    async () => {
      /*
       * THE SAFETY PROPERTY THE WHOLE CHANGE RESTS ON, asserted rather than
       * assumed. v_po_item_status and the four views behind it reach
       * job_card_item through po_item_id. A row whose po_item_id is NULL does
       * not match those joins, so it is invisible to on-time delivery, the
       * client summary and job opening BY CONSTRUCTION — not because each
       * query was carefully updated.
       *
       * If somebody later makes those joins outer, this test fails and tells
       * them what they have let into the OTD numbers.
       */
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);
        const card = await makeCard(tx);
        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id },
          tx,
        );

        const leaked = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n
            from v_po_item_status v
            join job_card_item jci on jci.po_item_id = v.po_item_id
           where jci.job_work_in_id is not null
        `);
        expect(leaked.rows[0]!.n).toBe(0);
      });
    },
    TIMEOUT,
  );

  it(
    "still refuses a stage event with no PO item — card only, no stages",
    async () => {
      /*
       * Asked how far a consignment should go into the production spine,
       * Utkarsh chose "card only, no stages". So stage_event.po_item_id stays
       * NOT NULL, and this asserts the limit rather than leaving it to be
       * discovered by a press operator who cannot update one of these cards.
       */
      await inRollback(async (tx) => {
        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into stage_event (po_item_id, stage_code, event_at)
            values (null, 'LAMINATION', now())
          `);
        });
        expect(r.threw).toBe(true);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* What the database refuses                                                   */
/* -------------------------------------------------------------------------- */

describe("what the database will not accept", () => {
  it(
    "refuses material going back before it arrived",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id, { daysAgo: 2 });

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_in_return (job_work_in_id, returned_at, returned_qty)
            values (${job.id}, now() - interval '30 days', 100)
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("cannot go back before it arrived");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a bill number with no date",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            update job_work_in set bill_ref = 'BUSY/JW/9' where id = ${job.id}
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_in_bill_both_or_neither");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a payment against a job that was never billed",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            update job_work_in set paid_on = ${today}, payment_ref = 'NEFT/1'
            where id = ${job.id}
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_in_paid_needs_bill");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a payment dated before the bill",
    async () => {
      await inRollback(async (tx) => {
        const today = await todayIst(tx);
        const party = await makeParty(tx);
        const job = await makeJob(tx, party.id);
        await bill(tx, job.id, today);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            update job_work_in set paid_on = ${addDays(today, -1)}, payment_ref = 'NEFT/1'
            where id = ${job.id}
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_in_paid_needs_bill");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a blank description — their material has no item code to fall back on",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_in
              (challan_no, party_id, description, received_at, received_qty, unit)
            values ('JWI-TEST-0001', ${party.id}, '   ', now(), 100, 'Sheet')
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_in_description_not_blank");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a promise to return material before it arrived",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_in
              (challan_no, party_id, description, received_at, received_qty,
               unit, promised_back)
            values ('JWI-TEST-0002', ${party.id}, 'cartons', now(), 100, 'Sheet',
                    (now() at time zone 'Asia/Kolkata')::date - 1)
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_in_promised_after_received");
      });
    },
    TIMEOUT,
  );

  it(
    "will not let a payment follow-up be edited or deleted",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkPartyFollowup,
          { partyId: party.id, chasedAt: new Date(), note: "what was said" },
          tx,
        );

        const edited = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            update job_work_party_followup set note = 'something else'
            where party_id = ${party.id}
          `);
        });
        expect(edited.threw).toBe(true);
        expect(edited.message).toContain("append-only");

        const deleted = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            delete from job_work_party_followup where party_id = ${party.id}
          `);
        });
        expect(deleted.threw).toBe(true);
        expect(deleted.message).toContain("append-only");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a promise to pay on a day that had already gone",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_party_followup (party_id, chased_at, note, promised_pay_by)
            values (${party.id}, now(), 'said yesterday',
                    (now() at time zone 'Asia/Kolkata')::date - 1)
          `);
        });
        expect(r.threw).toBe(true);
        expect(r.message).toContain("job_work_party_followup_promise_not_past");
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* The forms                                                                   */
/* -------------------------------------------------------------------------- */

describe("the forms", () => {
  const party = "11111111-1111-4111-8111-111111111111";
  const job = "22222222-2222-4222-8222-222222222222";

  it("takes a complete arrival", () => {
    expect(
      receiveInSchema.safeParse({
        partyId: party,
        description: "8,000 cartons for lamination",
        stageCodes: ["LAMINATION", "PASTING"],
        receivedAt: "2026-12-22T10:00",
        receivedQty: "8,000",
        unit: "Sheet",
        promisedBack: "2026-12-26",
        theirChallanNo: "SP/412",
      }).success,
    ).toBe(true);
  });

  it("refuses an arrival with no description", () => {
    const r = receiveInSchema.safeParse({
      partyId: party,
      description: "   ",
      stageCodes: ["LAMINATION"],
      receivedAt: "2026-12-22T10:00",
      receivedQty: "100",
      unit: "Sheet",
    });
    expect(r.success).toBe(false);
  });

  it("refuses a return of nothing", () => {
    expect(
      returnOutSchema.safeParse({
        jobWorkInId: job,
        returnedAt: "2026-12-22T10:00",
        returnedQty: "0",
      }).success,
    ).toBe(false);
  });

  it("refuses half a bill", () => {
    expect(billingSchema.safeParse({ jobWorkInId: job, billedOn: "2026-12-22" }).success).toBe(
      false,
    );
    expect(billingSchema.safeParse({ jobWorkInId: job, billRef: "BUSY/1" }).success).toBe(false);
  });

  it("takes a bill with both halves", () => {
    expect(
      billingSchema.safeParse({ jobWorkInId: job, billedOn: "2026-12-22", billRef: "BUSY/1" })
        .success,
    ).toBe(true);
  });

  it("refuses a payment with no bill behind it", () => {
    const r = billingSchema.safeParse({
      jobWorkInId: job,
      paidOn: "2026-12-22",
      paymentRef: "NEFT/1",
    });
    expect(r.success).toBe(false);
  });

  it("refuses a payment dated before its bill", () => {
    const r = billingSchema.safeParse({
      jobWorkInId: job,
      billedOn: "2026-12-22",
      billRef: "BUSY/1",
      paidOn: "2026-12-21",
      paymentRef: "NEFT/1",
    });
    expect(r.success).toBe(false);
  });

  it("takes a payment chase with no promised date, which is the commonest kind", () => {
    const r = paymentFollowUpSchema.safeParse({
      partyId: party,
      chasedAt: "2026-12-22T11:00",
      note: "No answer",
      promisedPayBy: "",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.promisedPayBy).toBeNull();
  });

  it("refuses a payment chase with an empty note", () => {
    expect(
      paymentFollowUpSchema.safeParse({
        partyId: party,
        chasedAt: "2026-12-22T11:00",
        note: "  ",
      }).success,
    ).toBe(false);
  });
});
