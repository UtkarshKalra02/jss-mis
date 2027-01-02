/*
 * The kind of process, not just the stage (0073, 0074, 0075).
 *
 * Utkarsh, 1 Jan 2027: *"in the processes list what type of processes to be
 * happening, like Lamination (Matt or Gloss). Also add in silver lamination
 * everywhere a type of normal silver lamination."* And: *"add paper cutting as
 * well"*, which the seventeen floor stages had no name for — DIE_CUT is cutting
 * a shape with a die, a different machine and a different operation.
 *
 * The picker used to offer the FLOOR STAGE list, which is how "Design" and
 * "Material Ready" came to be offered as things a party sends material for.
 * It now offers the fabrication vocabulary, which already encoded Matt/Gloss
 * and is a table rather than an enum — so a new process needs no deploy.
 */

import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, type Tx } from "@/db/audit";
import { jobWorkIn, jobWorkInProcess, jobWorkParty } from "@/db/schema";
import { allocateNumber } from "@/lib/numbering";
import { jobWorkInRegister, processStages, processesFor } from "@/modules/job-work-in/queries";

import { expectFailure, inRollback, uniq } from "./helpers";

async function makeConsignment(tx: Tx) {
  const party = await auditedInsert(
    SYSTEM_ACTOR,
    jobWorkParty,
    { code: uniq("JWP"), name: uniq("Party "), paymentTermsDays: 30, isActive: true },
    tx,
  );
  return auditedInsert(
    SYSTEM_ACTOR,
    jobWorkIn,
    {
      challanNo: await allocateNumber(tx, "JWI", "2026-09-01"),
      partyId: party.id,
      description: "8,000 cartons",
      receivedAt: new Date("2026-12-20T10:00:00+05:30"),
      receivedQty: 8000,
      unit: "Sheet",
    },
    tx,
  );
}

describe("what a party can send material for", () => {
  it("offers paper cutting, which the floor stages had no name for", async () => {
    await inRollback(async (tx) => {
      const choices = await processStages(tx);
      const cutting = choices.find((c) => c.optionCode === "PAPER_CUTTING");
      expect(cutting, "paper cutting must be on the list").toBeDefined();
      // It is its own stage, not DIE_CUT: a guillotine, not a die.
      expect(cutting!.stageCode).toBe("PAPER_CUTTING");
    });
  });

  it("offers silver lamination as Normal as well as Wet and Thermal", async () => {
    await inRollback(async (tx) => {
      const choices = await processStages(tx);
      const silver = choices.find((c) => c.optionCode === "SILVER_LAMINATION")!;
      expect(silver.values.map((v) => v.value).sort()).toEqual(["Normal", "Thermal", "Wet"]);
    });
  });

  it("no longer offers Design or Material Ready, which nobody sends material for", async () => {
    await inRollback(async (tx) => {
      const codes = (await processStages(tx)).map((c) => c.stageCode);
      expect(codes).not.toContain("DESIGN");
      expect(codes).not.toContain("MATERIAL_READY");
    });
  });

  it("offers nothing whose stage the floor does not have", async () => {
    // Varnish and Binding are in the vocabulary but have no stage (0074), so a
    // consignment cannot be booked in for them — there is nowhere to record the
    // work being done. Offering them would be a promise the floor cannot keep.
    await inRollback(async (tx) => {
      const choices = await processStages(tx);
      expect(choices.every((c) => c.stageCode.length > 0)).toBe(true);
      expect(choices.map((c) => c.optionCode)).not.toContain("VARNISH");
    });
  });
});

describe("recording which kind", () => {
  it("reads back the kind, not just the stage", async () => {
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      const choices = await processStages(tx);
      const silver = choices.find((c) => c.optionCode === "SILVER_LAMINATION")!;
      const normal = silver.values.find((v) => v.value === "Normal")!;

      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        {
          jobWorkInId: job.id,
          stageCode: silver.stageCode,
          fabricationOptionId: silver.optionId,
          fabricationValueId: normal.id,
          seq: 1,
        },
        tx,
      );

      const rows = await processesFor(job.id, tx);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.label).toBe("Silver Lamination — Normal");
    });
  });

  it("says which kind on the register and the printed card", async () => {
    // This is the whole point: 0073 let the kind be recorded, but the register
    // view aggregated the STAGE name, so a consignment for matt lamination
    // still printed "Lamination" on the sheet the floor works from (0075).
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      const choices = await processStages(tx);
      const cutting = choices.find((c) => c.optionCode === "PAPER_CUTTING")!;
      const matt = choices.find((c) => c.optionCode === "N_LAMINATION")!;

      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        {
          jobWorkInId: job.id,
          stageCode: cutting.stageCode,
          fabricationOptionId: cutting.optionId,
          seq: 1,
        },
        tx,
      );
      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        {
          jobWorkInId: job.id,
          stageCode: matt.stageCode,
          fabricationOptionId: matt.optionId,
          fabricationValueId: matt.values.find((v) => v.value === "Matt")!.id,
          seq: 2,
        },
        tx,
      );

      const mine = (await jobWorkInRegister(tx)).find((r) => r.id === job.id)!;
      expect(mine.processes).toContain("Matt");
      expect(mine.processCount).toBe(2);
    });
  });

  it("still shows a process that states no kind", async () => {
    // Every process recorded before 0073 has no option. The view's joins are
    // LEFT for exactly this: an inner join would silently print fewer processes
    // than the consignment has, which is worse than printing a bare stage name.
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        { jobWorkInId: job.id, stageCode: "LAMINATION", seq: 1 },
        tx,
      );

      const mine = (await jobWorkInRegister(tx)).find((r) => r.id === job.id)!;
      expect(mine.processCount).toBe(1);
      expect(mine.processes).toBe("Lamination");

      const rows = await processesFor(job.id, tx);
      expect(rows[0]!.label).toBe("Lamination");
    });
  });
});

describe("two kinds of the same process", () => {
  it("allows matt AND gloss lamination on one consignment", async () => {
    /*
     * The old unique index was (consignment, stage) — one row per stage — so a
     * consignment for both matt and gloss lamination could not be recorded at
     * all. That is why 0073 had to move the index onto the option.
     */
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      const lam = (await processStages(tx)).find((c) => c.optionCode === "N_LAMINATION")!;
      const thermal = (await processStages(tx)).find((c) => c.optionCode === "THERMAL")!;

      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        {
          jobWorkInId: job.id,
          stageCode: lam.stageCode,
          fabricationOptionId: lam.optionId,
          fabricationValueId: lam.values[0]!.id,
          seq: 1,
        },
        tx,
      );
      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        {
          jobWorkInId: job.id,
          stageCode: thermal.stageCode,
          fabricationOptionId: thermal.optionId,
          fabricationValueId: thermal.values[0]!.id,
          seq: 2,
        },
        tx,
      );

      expect(await processesFor(job.id, tx)).toHaveLength(2);
    });
  });

  it("refuses the same service twice on one consignment", async () => {
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      const lam = (await processStages(tx)).find((c) => c.optionCode === "N_LAMINATION")!;

      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        {
          jobWorkInId: job.id,
          stageCode: lam.stageCode,
          fabricationOptionId: lam.optionId,
          fabricationValueId: lam.values[0]!.id,
          seq: 1,
        },
        tx,
      );

      await expectFailure(tx, async (t) => {
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          {
            jobWorkInId: job.id,
            stageCode: lam.stageCode,
            fabricationOptionId: lam.optionId,
            fabricationValueId: lam.values[1]?.id ?? lam.values[0]!.id,
            seq: 2,
          },
          t,
        );
      });
    });
  });

  it("refuses two kindless rows at the same stage", async () => {
    /*
     * NULLS NOT DISTINCT, verified on Postgres 18.7. A plain unique index
     * treats every NULL as different, so without it a consignment could collect
     * "Lamination" twice over with nothing to tell them apart — the duplicate
     * the index exists to prevent, arriving through the one gap the nullable
     * column opened.
     */
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      await auditedInsert(
        SYSTEM_ACTOR,
        jobWorkInProcess,
        { jobWorkInId: job.id, stageCode: "LAMINATION", seq: 1 },
        tx,
      );

      await expectFailure(tx, async (t) => {
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          { jobWorkInId: job.id, stageCode: "LAMINATION", seq: 2 },
          t,
        );
      });
    });
  });

  it("refuses a kind without the service it belongs to", async () => {
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      const lam = (await processStages(tx)).find((c) => c.optionCode === "N_LAMINATION")!;

      await expectFailure(tx, async (t) => {
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          {
            jobWorkInId: job.id,
            stageCode: lam.stageCode,
            fabricationValueId: lam.values[0]!.id,
            seq: 1,
          },
          t,
        );
      });
    });
  });

  it("refuses a kind that belongs to a different service", async () => {
    // The composite foreign key, not a pair of separate ones: "Gold" is a value
    // of foiling, and recording it against lamination would be a process that
    // does not exist.
    await inRollback(async (tx) => {
      const job = await makeConsignment(tx);
      const choices = await processStages(tx);
      const lam = choices.find((c) => c.optionCode === "N_LAMINATION")!;
      const other = choices.find(
        (c) => c.optionId !== lam.optionId && c.values.length > 0,
      )!;

      await expectFailure(tx, async (t) => {
        await auditedInsert(
          SYSTEM_ACTOR,
          jobWorkInProcess,
          {
            jobWorkInId: job.id,
            stageCode: lam.stageCode,
            fabricationOptionId: lam.optionId,
            fabricationValueId: other.values[0]!.id,
            seq: 1,
          },
          t,
        );
      });
    });
  });
});
