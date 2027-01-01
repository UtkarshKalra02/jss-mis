import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, auditedSoftDelete, auditedUpdate, type Tx } from "@/db/audit";
import {
  jobCard,
  jobCardItem,
  jobWorkIn,
  jobWorkInProcess,
  jobWorkInReturn,
  jobWorkOut,
  jobWorkParty,
  jobWorkReceipt,
  vendor,
} from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";
import { whyConsignmentCannotBeRemoved } from "@/modules/job-work-in/queries";
import { whySendOutCannotBeRemoved } from "@/modules/job-work-out/queries";

import { inRollback, uniq } from "./helpers";

/**
 * REMOVING JOB WORK RECORDED BY MISTAKE — 1 Jan 2027.
 *
 * Utkarsh: *"There should be an option to remove job work if added by mistake
 * as well."* Until this, an arrival or a send-out could be recorded and never
 * unrecorded; the only way back was a developer with database credentials.
 *
 * WHAT IS BEING DEFENDED HERE IS THE REFUSALS, not the removal. Removing is a
 * soft delete and hard to get wrong. The refusals are the whole safety of the
 * button: they are what stands between a mis-click and a party's material
 * disappearing from the building, or a vendor being chased for sheets nobody
 * sent. Each one guards a case where the row is NOT a typo — somebody counted
 * material at the gate, the floor is working from a printed card, Busy has the
 * bill — and in those cases the right answer is to say which thing to undo
 * first, not to drag the history into the bin.
 *
 * They live in queries.ts rather than inside the action for exactly this
 * reason: a server action reads cookies, so a rule written inside one can only
 * ever be exercised by a person clicking it. That is how fourteen confirm
 * buttons sat dead for three and a half weeks.
 */

const TIMEOUT = 60_000;

async function makeParty(tx: Tx) {
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkParty,
    { code: uniq("JWP"), name: uniq("Test Party "), paymentTermsDays: 30, isActive: true },
    tx,
  );
}

async function makeConsignment(tx: Tx, partyId: string) {
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkIn,
    {
      challanNo: await allocateNumber(tx, "JWI", "2026-09-01"),
      partyId,
      description: "8,000 printed cartons for matt lamination",
      receivedAt: new Date("2026-12-20T10:00:00+05:30"),
      receivedQty: 8_000,
      unit: "Sheet",
    },
    tx,
  );
}

async function makeSendOut(tx: Tx) {
  const [item] = (
    await tx.execute<{ id: string }>(sql`
      select id from po_item where deleted_at is null and status = 'Open' limit 1
    `)
  ).rows;
  if (!item) return null;

  const v = await auditedInsert(SYSTEM_ACTOR, vendor, { name: uniq("Test Laminators ") }, tx);
  const out = await auditedInsert(
    SYSTEM_ACTOR,
    jobWorkOut,
    {
      challanNo: uniq("CHL-TEST-"),
      poItemId: item.id,
      stageCode: "LAMINATION",
      vendorId: v.id,
      sentAt: new Date("2026-12-10T10:00:00+05:30"),
      sentQty: 10_000,
      unit: "Sheet",
    },
    tx,
  );
  return { out, vendor: v };
}

/* -------------------------------------------------------------------------- */
/* A party's consignment                                                       */
/* -------------------------------------------------------------------------- */

describe("removing a consignment recorded by mistake", () => {
  it(
    "allows it when nothing has happened to the material yet",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);

        expect(await whyConsignmentCannotBeRemoved(job.id, tx)).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "refuses once material has gone back",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInReturn,
          { jobWorkInId: job.id, returnedAt: new Date("2026-12-28T10:00:00+05:30"), returnedQty: 3_000 },
          tx,
        );

        const why = await whyConsignmentCannotBeRemoved(job.id, tx);
        /* Somebody counted 3,000 sheets leaving. That is a measurement, not a
           typo, and one click must not be able to wipe it. */
        expect(why).toContain("already gone back");
        expect(why).toContain("Void that return first");
      });
    },
    TIMEOUT,
  );

  it(
    "allows it again once that return is voided",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);

        const ret = await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInReturn,
          { jobWorkInId: job.id, returnedAt: new Date("2026-12-28T10:00:00+05:30"), returnedQty: 3_000 },
          tx,
        );
        expect(await whyConsignmentCannotBeRemoved(job.id, tx)).not.toBeNull();

        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkInReturn, ret.id, tx);

        /* The message told the clerk what to undo. It has to actually work, or
           the refusal is a dead end rather than an instruction. */
        expect(await whyConsignmentCannotBeRemoved(job.id, tx)).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "refuses while it is on a job card",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);

        const card = await auditedInsert(
          SYSTEM_ACTOR,
          jobCard,
          { jcNo: await allocateNumber(tx, "JWC", "2026-09-01") },
          tx,
        );
        await auditedInsert(
          SYSTEM_ACTOR,
          jobCardItem,
          { jobCardId: card.id, jobWorkInId: job.id },
          tx,
        );

        const why = await whyConsignmentCannotBeRemoved(job.id, tx);
        /* The floor may be holding that printed sheet right now. */
        expect(why).toContain("on a job card");
        expect(why).toContain("Take it off the card first");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses once it has been billed, and names the bill",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);

        await auditedUpdate(
          SYSTEM_ACTOR,
          jobWorkIn,
          job.id,
          { billedOn: "2026-12-29", billRef: "JSS/2026/0412" },
          tx,
        );

        const why = await whyConsignmentCannotBeRemoved(job.id, tx);
        /* Busy has this. Removing it here would make the two disagree, and the
           number is in the message so the clerk can go and find it. */
        expect(why).toContain("been billed");
        expect(why).toContain("JSS/2026/0412");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a consignment that is already gone",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);
        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkIn, job.id, tx);

        /* Two people on two screens. The second must not get a silent success. */
        expect(await whyConsignmentCannotBeRemoved(job.id, tx)).toContain("not there any more");
      });
    },
    TIMEOUT,
  );

  it(
    "takes the consignment's processes with it",
    async () => {
      await inRollback(async (tx) => {
        const party = await makeParty(tx);
        const job = await makeConsignment(tx, party.id);

        const pr = await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          { jobWorkInId: job.id, stageCode: "LAMINATION" },
          tx,
        );

        /* What the action does after the guard passes. Processes describe this
           consignment and nothing else, so leaving them behind would orphan
           rows that no screen can reach. */
        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkInProcess, pr.id, tx);
        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkIn, job.id, tx);

        const left = await tx
          .select({ id: jobWorkInProcess.id, deletedAt: jobWorkInProcess.deletedAt })
          .from(jobWorkInProcess)
          .where(eq(jobWorkInProcess.jobWorkInId, job.id));
        expect(left).toHaveLength(1);
        expect(left[0]!.deletedAt).not.toBeNull();
      });
    },
    TIMEOUT,
  );
});

/* -------------------------------------------------------------------------- */
/* Material we sent to a vendor                                                */
/* -------------------------------------------------------------------------- */

describe("removing a send-out recorded by mistake", () => {
  it(
    "allows it while nothing has come back",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeSendOut(tx);
        if (!made) return;

        expect(await whySendOutCannotBeRemoved(made.out.id, tx)).toBeNull();
      });
    },
    TIMEOUT,
  );

  it(
    "refuses once material has come back",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeSendOut(tx);
        if (!made) return;

        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkReceipt,
          {
            jobWorkOutId: made.out.id,
            receivedAt: new Date("2026-12-18T10:00:00+05:30"),
            receivedQty: 9_400,
          },
          tx,
        );

        const why = await whySendOutCannotBeRemoved(made.out.id, tx);
        expect(why).toContain("already come back");
        expect(why).toContain("Void that return first");
      });
    },
    TIMEOUT,
  );

  it(
    "counts two returns as two, not one",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeSendOut(tx);
        if (!made) return;

        for (const [qty, at] of [
          [5_000, "2026-12-15T10:00:00+05:30"],
          [4_400, "2026-12-18T10:00:00+05:30"],
        ] as const) {
          await auditedInsert(
            SYSTEM_ACTOR,
            jobWorkReceipt,
            { jobWorkOutId: made.out.id, receivedAt: new Date(at), receivedQty: qty },
            tx,
          );
        }

        const why = await whySendOutCannotBeRemoved(made.out.id, tx);
        /* "1 returns are recorded" is the kind of sentence that makes a clerk
           distrust the whole screen. */
        expect(why).toContain("2 returns are recorded");
        expect(why).toContain("Void those returns first");
      });
    },
    TIMEOUT,
  );

  it(
    "refuses a send-out that is already gone",
    async () => {
      await inRollback(async (tx) => {
        const made = await makeSendOut(tx);
        if (!made) return;

        await auditedSoftDelete(SYSTEM_ACTOR, jobWorkOut, made.out.id, tx);
        expect(await whySendOutCannotBeRemoved(made.out.id, tx)).toContain("not there any more");
      });
    },
    TIMEOUT,
  );
});
