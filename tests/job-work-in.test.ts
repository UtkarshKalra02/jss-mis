import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { can } from "@/auth/roles";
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
  cardsForPicker,
  getJobWorkIn,
  getPaymentChaseAfterDays,
  jobWorkInRegister,
  partyDues,
  paymentChaseCount,
  paymentFollowUpsFor,
  processesFor,
  returnsFor,
  unbilledJobs,
  consignmentsOnCard,
} from "@/modules/job-work-in/queries";
import { getJobCard, getJobCardRecord, jobCardItems } from "@/modules/job-cards/queries";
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

  /*
   * THE TEST THAT WAS MISSING, AND WHAT IT COST.
   *
   * cardsForPicker shipped on 22 Dec 2026 with no test of any kind. It
   * hand-typed `status in ('Planned', 'Released', 'On Hold')` into a raw sql``
   * template; 'Released' is not a job_card_status, so Postgres rejected the
   * whole statement and the function threw on EVERY call. The Job Work In page
   * calls it for anybody with write access, so that page was a server error for
   * ADMIN, PLANNER, ACCOUNTS, FLOOR and DATA_ENTRY_FULL — while 1,155 tests,
   * typecheck, lint and the production health probe all passed, because a
   * sql`` template is just a string to tsc and nothing executed this one.
   *
   * Utkarsh found it by opening the screen.
   */
  /*
   * A CARD OF ITS OWN, ON ITS OWN SERIES (24 Dec 2026).
   *
   * Utkarsh: "Can the job work has a different job card?" It could not. 0062
   * made job_card_item able to anchor to a consignment, and the printed sheet
   * has had its own band since 22 Dec, but every path that CREATED a card
   * started from a PO item — so a party's material could only ride on a card
   * raised for somebody's order.
   *
   * No migration was needed for any of this: job_card requires nothing but
   * jc_no, job_card_item nothing but a card and one anchor. The table could
   * always hold such a card; nothing ever made one.
   */
  it(
    "raises a card with no PO item behind it, on the JWC series",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["LAMINATION", "PASTING"], {
          qty: 6_000,
        });

        const jcNo = await allocateNumber(tx, "JWC", "2026-12-24");
        const card = await auditedInsert(
          SYSTEM_ACTOR,
          jobCard,
          { jcNo, plannedDate: "2026-12-26", status: "Planned" },
          tx,
        );
        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id, plannedQty: 6_000 },
          tx,
        );

        // Its own series, and a shape that reads as JC's sibling.
        expect(jcNo).toMatch(/^JWC-\d{4}-\d{4}$/);

        // THE THING THAT WAS BROKEN ON 22 DEC: a card with no PO item behind it
        // returned no row at all, so its screen and its printed sheet both 404'd.
        const detail = await getJobCard(card.id, tx);
        expect(detail).not.toBeNull();
        expect(detail!.poItemId).toBeNull();
        expect(detail!.clientName).toBeNull();
        expect(detail!.plannedQty).toBe(6_000);

        // The printed sheet reads the party off here, not off a client.
        const onCard = await consignmentsOnCard(card.id, tx);
        expect(onCard).toHaveLength(1);
        expect(onCard[0]!.partyName).toBe(party.name);
        expect(onCard[0]!.receivedQty).toBe(6_000);
        expect(onCard[0]!.processes).toBe("Lamination → Pasting");

        expect((await getJobWorkIn(job.id, tx))!.jobCards).toBe(1);
      });
    },
    TIMEOUT,
  );

  /*
   * The two series share job_card.jc_no, which is unique text and parses
   * nothing. This pins that they do not collide and that both are year-scoped
   * off the card's own date (F10), because a shared column with two series in
   * it is exactly the sort of thing that looks fine until April.
   */
  it(
    "numbers job-work cards apart from production cards",
    async () => {
      await inRollback(async (tx) => {
        const jwc = await allocateNumber(tx, "JWC", "2026-12-24");
        const jc = await allocateNumber(tx, "JC", "2026-12-24");

        expect(jwc.startsWith("JWC-")).toBe(true);
        expect(jc.startsWith("JC-")).toBe(true);
        expect(jwc).not.toBe(jc);

        // Consecutive within its own series, untouched by the other.
        const second = await allocateNumber(tx, "JWC", "2026-12-24");
        const n = (code: string) => Number(code.split("-").at(-1));
        expect(n(second)).toBe(n(jwc) + 1);

        // A different financial year is a different run. 24 Dec 2026 and
        // 24 Dec 2025 are in different years; the numbers restart.
        const lastYear = await allocateNumber(tx, "JWC", "2025-12-24");
        expect(lastYear).not.toBe(jwc);
        expect(lastYear.split("-")[1]).not.toBe(jwc.split("-")[1]);
      });
    },
    TIMEOUT,
  );

  it(
    "offers the open cards and leaves out the finished ones",
    async () => {
      await inRollback(async (tx) => {
        const planned = await makeCard(tx);
        const inProcess = await auditedInsert(
          SYSTEM_ACTOR,
          jobCard,
          { jcNo: uniq("JC-TEST-"), status: "In Process" },
          tx,
        );
        const held = await auditedInsert(
          SYSTEM_ACTOR,
          jobCard,
          { jcNo: uniq("JC-TEST-"), status: "On Hold", holdReason: "waiting on paper" },
          tx,
        );
        const done = await auditedInsert(
          SYSTEM_ACTOR,
          jobCard,
          { jcNo: uniq("JC-TEST-"), status: "Completed" },
          tx,
        );
        const dead = await auditedInsert(
          SYSTEM_ACTOR,
          jobCard,
          { jcNo: uniq("JC-TEST-"), status: "Cancelled" },
          tx,
        );

        const offered = await cardsForPicker(tx, 500);
        const nos = offered.map((c) => c.jcNo);

        // A card the floor could still work from.
        expect(nos).toContain(planned.jcNo);
        expect(nos).toContain(inProcess.jcNo);
        expect(nos).toContain(held.jcNo);

        // History. Attaching a party's material to it would say nothing true.
        expect(nos).not.toContain(done.jcNo);
        expect(nos).not.toContain(dead.jcNo);
      });
    },
    TIMEOUT,
  );

  it(
    "does not offer a card that was deleted",
    async () => {
      await inRollback(async (tx) => {
        const card = await makeCard(tx);
        expect((await cardsForPicker(tx, 500)).map((c) => c.jcNo)).toContain(card.jcNo);

        await tx.update(jobCard).set({ deletedAt: new Date() }).where(eq(jobCard.id, card.id));

        expect((await cardsForPicker(tx, 500)).map((c) => c.jcNo)).not.toContain(card.jcNo);
      });
    },
    TIMEOUT,
  );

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
    "FETCHES a card whose only line is a consignment — the 404 bug",
    async () => {
      /*
       * THE BUG 0062 SHIPPED WITH, and the reason this test exists at all.
       *
       * getJobCard inner-joined job_card_item -> po_item -> purchase_order ->
       * client. A card anchored only to a consignment has a NULL po_item_id, so
       * that chain matched nothing and the query returned NO ROW: /job-cards/
       * [id] and the printed sheet both 404'd, on exactly the card the feature
       * exists to create.
       *
       * Nothing caught it when 0062 went to production, because nothing could
       * create such a card until there was a button. The rules were right and
       * unreachable.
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

        const fetched = await getJobCard(card.id, tx);
        expect(fetched).not.toBeNull();
        expect(fetched!.jcNo).toBe(card.jcNo);

        // No order behind it — not "unknown", genuinely none.
        expect(fetched!.poItemId).toBeNull();
        expect(fetched!.clientCode).toBeNull();
        expect(fetched!.itemName).toBeNull();
        expect(fetched!.purchaseOrderId).toBeNull();

        // And the screens find the consignment to render in its place.
        const on = await consignmentsOnCard(card.id, tx);
        expect(on).toHaveLength(1);
        expect(on[0]!.partyName).toBe(party.name);
        expect(on[0]!.challanNo).toBe(job.challanNo);
        expect(on[0]!.processes).toBe("Lamination");
      });
    },
    TIMEOUT,
  );

  it(
    "a MIXED card still prints its PO header, whatever order things were added in",
    async () => {
      /*
       * A card covering an ordered job AND a party's board must keep its client
       * band. Without `nulls last` in getJobCard the row chosen is whichever was
       * inserted first, so attaching the consignment BEFORE the PO item would
       * have silently cost the card its client name.
       *
       * The consignment is attached first here on purpose — that is the order
       * that used to break it.
       */
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["PASTING"]);
        const card = await makeCard(tx);

        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id },
          tx,
        );
        const [po] = await tx.execute<{ id: string }>(sql`
          select id from po_item where deleted_at is null limit 1
        `).then((r) => r.rows);
        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, poItemId: po!.id },
          tx,
        );

        const fetched = await getJobCard(card.id, tx);
        expect(fetched!.poItemId).toBe(po!.id);
        expect(fetched!.clientCode).not.toBeNull();

        // Both kinds of line are on the card, each from its own query.
        expect(await jobCardItems(card.id, tx)).toHaveLength(1);
        expect(await consignmentsOnCard(card.id, tx)).toHaveLength(1);
      });
    },
    TIMEOUT,
  );

  it(
    "taking a consignment off a card leaves the card and the consignment alone",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeJobWithProcesses(tx, party.id, ["UV"]);
        const card = await makeCard(tx);
        const line = await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id },
          tx,
        );

        const before = await cardsFor(job.id, tx);
        expect(before[0]!.lineId).toBe(line.id);

        await auditedSoftDelete(SYSTEM_ACTOR, jobCardItem, line.id, tx);

        expect(await cardsFor(job.id, tx)).toHaveLength(0);
        expect(await consignmentsOnCard(card.id, tx)).toHaveLength(0);

        // THE CARD SURVIVES, and so does the consignment — taking work off a
        // card must never destroy either.
        expect(await getJobCardRecord(card.id, tx)).not.toBeNull();
        expect((await getJobWorkIn(job.id, tx))!.jobCards).toBe(0);
        expect((await getJobWorkIn(job.id, tx))!.challanNo).toBe(job.challanNo);

        /*
         * But getJobCard — the detail view — returns null for a card with no
         * live lines at all, so /job-cards/[id] 404s.
         *
         * PRE-EXISTING, AND VERIFIED AS SUCH rather than assumed: the same
         * happens to an ordinary card when its last PO item is removed, because
         * getJobCard inner-joins job_card_item and a card has always been
         * defined by its items. Asserted here so that if somebody changes those
         * semantics, this says which screens start behaving differently.
         */
        expect(await getJobCard(card.id, tx)).toBeNull();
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

describe("raising a card is a job-card write, not just a job-work write", () => {
  /*
   * FLOOR may write job_work_in and only READ job_card. Gating these actions
   * on job_work_in alone — which is what attachToCardAction shipped with on
   * 22 Dec — handed FLOOR the power to create and alter job cards, which they
   * have nowhere else in the system. A permission widened by accident.
   *
   * This pins the shape of the problem, so the day somebody loosens job_card
   * for FLOOR it is a decision rather than a side effect.
   */
  it("FLOOR can record a party's material but cannot touch a job card", () => {
    expect(can("FLOOR", "job_work_in", "write")).toBe(true);
    expect(can("FLOOR", "job_card", "write")).toBe(false);
    expect(can("FLOOR", "job_card", "read")).toBe(true);
  });

  it("the roles that may raise one can do both", () => {
    for (const role of ["ADMIN", "PLANNER", "ACCOUNTS", "DATA_ENTRY_FULL"] as const) {
      expect(can(role, "job_work_in", "write"), `${role} job_work_in`).toBe(true);
      expect(can(role, "job_card", "write"), `${role} job_card`).toBe(true);
    }
  });

  /*
   * THE OFFICE ROLES, NOT LABOUR (24 Dec 2026).
   *
   * Utkarsh, asked whether "all the roles" really meant all of them: "by floor
   * if you mean labour, then no. And all the roles should have read and write
   * access to it." So the office writes job work; the floor records material
   * and nothing more; and job_card stays where it was for both.
   *
   * This test FAILED when the matrix changed, which is what it is for — it
   * asserted ORDER_DESK wrote nothing, and now they write the registers.
   */
  it("the order desk records job work but still does not raise cards", () => {
    expect(can("ORDER_DESK", "job_work_in", "write")).toBe(true);
    expect(can("ORDER_DESK", "job_work_party", "write")).toBe(true);
    expect(can("ORDER_DESK", "job_work_out", "write")).toBe(true);
    // A card is an instruction to the floor; the desk does not issue one.
    expect(can("ORDER_DESK", "job_card", "write")).toBe(false);
    expect(can("ORDER_DESK", "job_card", "read")).toBe(true);
  });

  it("planning can add the party whose material it is recording", () => {
    expect(can("PLANNER", "job_work_in", "write")).toBe(true);
    expect(can("PLANNER", "job_work_party", "write")).toBe(true);
  });

  /*
   * Chasing a party for money stayed with the person who does it, by his
   * choice, even as everything else opened up. ACCOUNTS and ADMIN write it;
   * OWNER reads it; nobody else sees it.
   */
  it("payment follow-ups stayed with accounts", () => {
    for (const role of ["ACCOUNTS", "ADMIN"] as const) {
      expect(can(role, "job_work_billing", "write"), role).toBe(true);
    }
    for (const role of ["ORDER_DESK", "PLANNER", "FLOOR", "DATA_ENTRY_FULL"] as const) {
      expect(can(role, "job_work_billing", "write"), role).toBe(false);
    }
    expect(can("OWNER", "job_work_billing", "read")).toBe(true);
  });

  it("OWNER still reads everything and writes nothing", () => {
    for (const r of ["job_work_in", "job_work_party", "job_work_out", "job_card"] as const) {
      expect(can("OWNER", r, "read"), r).toBe(true);
      expect(can("OWNER", r, "write"), r).toBe(false);
    }
  });

  /*
   * THE SECOND INSTANCE OF THE SAME MISTAKE IN ONE EVENING. Creating a party is
   * job_work_party, not job_work_in — and FLOOR has the second and not the
   * first, so the "+ New" button beside the party box was being offered to
   * somebody quickAddPartyAction then redirected to /forbidden.
   */
  it("FLOOR records a party's material without being able to create a party", () => {
    expect(can("FLOOR", "job_work_in", "write")).toBe(true);
    expect(can("FLOOR", "job_work_party", "write")).toBe(false);
  });
});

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

describe("adding a party at the gate", () => {
  it(
    "allots a party code that is NOT year-scoped",
    async () => {
      /*
       * The quick-add allots JWP0001 rather than making somebody invent a code
       * while a driver waits. Not year-scoped, unlike the JWI document series:
       * a party is a company and outlives a financial year, so JWP0001 must
       * still mean the same company next April.
       */
      await inRollback(async (tx) => {
        const first = await allocateNumber(tx, "JWP", "2026-12-23");
        const second = await allocateNumber(tx, "JWP", "2026-12-23");
        const n = (code: string) => Number(code.split("-").at(-1));

        expect(first).toMatch(/^JWP-\d{4}$/);
        expect(second).not.toBe(first);
        expect(n(second)).toBe(n(first) + 1);

        /*
         * A date in the NEXT financial year must CONTINUE the same series, not
         * restart it, and must carry no year segment. A year-scoped prefix
         * would produce JWP-27-0001 here and start the count again — which is
         * right for JWI, a document, and wrong for a company.
         */
        const across = await allocateNumber(tx, "JWP", "2027-06-01");
        expect(across).toMatch(/^JWP-\d{4}$/);
        expect(n(across)).toBe(n(second) + 1);
      });
    },
    TIMEOUT,
  );

  it(
    "an allotted code satisfies the uniqueness the full form enforces",
    async () => {
      await inRollback(async (tx) => {
        const code = await allocateNumber(tx, "JWP", "2026-12-23");
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkParty,
          { code, name: uniq("Gate Party "), paymentTermsDays: 30 },
          tx,
        );

        const r = await expectFailure(tx, async (sp) => {
          await sp.execute(sql`
            insert into job_work_party (code, name, payment_terms_days)
            values (${code}, ${uniq("Clash ")}, 30)
          `);
        });
        expect(r.threw).toBe(true);
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */

describe("the forms", () => {
  const party = "11111111-1111-4111-8111-111111111111";
  const job = "22222222-2222-4222-8222-222222222222";

  it("takes a complete arrival", () => {
    expect(
      receiveInSchema.safeParse({
        partyId: party,
        description: "8,000 cartons for lamination",
        processes: [{ optionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", valueId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }, { optionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", valueId: "" }],
        receivedAt: "2026-12-22T10:00",
        receivedQty: "8,000",
        unit: "Sheet",
        promisedBack: "2026-12-26",
        theirChallanNo: "SP/412",
      }).success,
    ).toBe(true);
  });

  it("KEEPS THE ORDER the processes were ticked in", () => {
    /*
     * The form's whole reason for tracking a picked ORDER rather than reading
     * checkbox state. Checkboxes submit in DOM order, so without the hidden
     * inputs these two would arrive identical and "laminate then paste" would
     * become whatever order the stage list happens to be in.
     */
    const a = receiveInSchema.safeParse({
      partyId: party,
      description: "board",
      processes: [{ optionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", valueId: "" }, { optionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", valueId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }],
      receivedAt: "2026-12-22T10:00",
      receivedQty: "100",
      unit: "Sheet",
    });
    expect(a.success).toBe(true);
    expect(a.data!.processes.map((p) => p.optionId)).toEqual(["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);

    const b = receiveInSchema.safeParse({
      partyId: party,
      description: "board",
      processes: [{ optionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", valueId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }, { optionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", valueId: "" }],
      receivedAt: "2026-12-22T10:00",
      receivedQty: "100",
      unit: "Sheet",
    });
    expect(b.data!.processes.map((p) => p.optionId)).toEqual(["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
  });

  it("refuses an arrival with no process ticked", () => {
    // The old multi-select carried `required`, which the browser enforced. Tick
    // boxes do not, so the schema is now the only thing standing between an
    // empty tick list and a consignment nobody knows what to do with.
    const r = receiveInSchema.safeParse({
      partyId: party,
      description: "board",
      processes: [],
      receivedAt: "2026-12-22T10:00",
      receivedQty: "100",
      unit: "Sheet",
    });
    expect(r.success).toBe(false);
  });

  it("refuses an arrival with no description", () => {
    const r = receiveInSchema.safeParse({
      partyId: party,
      description: "   ",
      processes: [{ optionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", valueId: "" }],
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
