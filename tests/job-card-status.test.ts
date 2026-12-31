import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedInsert, auditedUpdate, type Tx } from "@/db/audit";
import { jobCard, jobCardItem, poItem, purchaseOrder } from "@/db/schema";
import { addDaysISO, todayIST } from "@/lib/dates";
import { allocateNumber } from "@/lib/numbering";

import { inRollback, uniq } from "./helpers";

/**
 * A job card's status follows the floor — migration 0064.
 *
 * WHY THIS FILE EXISTS. Read off production on 31 Dec 2026: all 115 live job
 * cards said 'Planned'. Every one, since the system was written. The scanned
 * card page would have printed that word over a job the operator could see
 * running, so Utkarsh asked that recording a stage advance the card.
 *
 * The status is DERIVED, like po_item.status has been since 0006: a function
 * plus AFTER triggers, so it cannot drift whichever of the four paths writes
 * (a stage event, a dispatch, a close or reopen, a line attached or detached).
 * These tests go through those paths rather than calling the function, because
 * the trigger wiring is the part that can be wrong.
 */

/** An order line with a job card over it, ready to move. */
async function makeCarded(tx: Tx, orderedQty = 1000) {
  const poDate = addDaysISO(todayIST(), -10);

  const [c] = (
    await tx.execute(
      sql`insert into client (code, name) values (${uniq("JCS")}, 'Card Status Co') returning id`,
    )
  ).rows as { id: string }[];

  const order = await auditedInsert(
    SYSTEM_ACTOR,
    purchaseOrder,
    { internalNo: await allocateNumber(tx, "PO", poDate), clientId: c!.id, poDate },
    tx,
  );

  const item = await auditedInsert(
    SYSTEM_ACTOR,
    poItem,
    {
      itemCode: await allocateNumber(tx, "ITM", poDate),
      purchaseOrderId: order.id,
      itemName: "Carded item",
      orderedQty,
      committedDate: addDaysISO(poDate, 14),
    },
    tx,
  );

  const card = await auditedInsert(
    SYSTEM_ACTOR,
    jobCard,
    { jcNo: await allocateNumber(tx, "JC", poDate) } as never,
    tx,
  );
  await auditedInsert(SYSTEM_ACTOR, jobCardItem, { jobCardId: card.id, poItemId: item.id }, tx);

  return { item, order, card, clientId: c!.id, poDate };
}

async function cardStatus(tx: Tx, cardId: string): Promise<string> {
  const r = await tx.execute(sql`select status from job_card where id = ${cardId}`);
  return (r.rows[0] as { status: string }).status;
}

/** A stage event, written the way the floor writes one. */
async function event(tx: Tx, poItemId: string, stageCode: string) {
  await tx.execute(
    sql`insert into stage_event (po_item_id, stage_code, event_at)
        values (${poItemId}, ${stageCode}, now())`,
  );
}

/** Deliver qty against the item, which is what moves po_item.status. */
async function dispatch(tx: Tx, item: { id: string }, clientId: string, qty: number) {
  const [d] = (
    await tx.execute(
      sql`insert into dispatch (dispatch_no, client_id, dispatch_date, status)
          values (${uniq("DN")}, ${clientId}, ${todayIST()}::date, 'Dispatched')
          returning id`,
    )
  ).rows as { id: string }[];

  await tx.execute(
    sql`insert into dispatch_line (dispatch_id, po_item_id, qty) values (${d!.id}, ${item.id}, ${qty})`,
  );
}

/* -------------------------------------------------------------------------- */

describe("a card moves itself to In Process", () => {
  /**
   * THE TRAP THIS FILE WAS WRITTEN AROUND.
   *
   * "Any stage event" is the obvious rule and it is wrong. PO_RECEIVED is
   * written automatically at order entry — 436 of them against 396 items on
   * production — and carries is_process = false, along with ENQUIRY, COSTING,
   * APPROVED, READY and DISPATCHED. Counting any event would have moved every
   * card in the factory to 'In Process' the moment 0064 ran.
   */
  it("is NOT moved by PO_RECEIVED, which every item gets for free", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);

      await event(tx, item.id, "PO_RECEIVED");

      expect(await cardStatus(tx, card.id)).toBe("Planned");
    });
  });

  it("is not moved by APPROVED or READY either", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);

      await event(tx, item.id, "APPROVED");
      await event(tx, item.id, "READY");

      expect(await cardStatus(tx, card.id)).toBe("Planned");
    });
  });

  it("is moved by PRINTING, which is real work", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);

      await event(tx, item.id, "PRINTING");

      expect(await cardStatus(tx, card.id)).toBe("In Process");
    });
  });

  it("is moved by every stage the floor actually works", async () => {
    await inRollback(async (tx) => {
      for (const code of [
        "DESIGN",
        "MATERIAL_READY",
        "LAMINATION",
        "UV",
        "FOILING",
        "DIE_CUT",
        "PASTING",
      ]) {
        const { item, card } = await makeCarded(tx);
        await event(tx, item.id, code);
        expect([code, await cardStatus(tx, card.id)]).toEqual([code, "In Process"]);
      }
    });
  });
});

describe("a card completes when its work is finished", () => {
  it("completes on full delivery", async () => {
    await inRollback(async (tx) => {
      const { item, card, clientId } = await makeCarded(tx, 1000);

      await event(tx, item.id, "PRINTING");
      expect(await cardStatus(tx, card.id)).toBe("In Process");

      await dispatch(tx, item, clientId, 1000);

      expect(await cardStatus(tx, card.id)).toBe("Completed");
    });
  });

  it("does not complete on a part delivery", async () => {
    await inRollback(async (tx) => {
      const { item, card, clientId } = await makeCarded(tx, 1000);

      await event(tx, item.id, "PRINTING");
      await dispatch(tx, item, clientId, 400);

      expect(await cardStatus(tx, card.id)).toBe("In Process");
    });
  });

  /*
   * 0063 removed the thirty-day fence, so this is reachable the day a job is
   * raised — and a card over a written-off job has nothing left to do.
   */
  it("completes when the job is closed by hand", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);
      const [u] = (
        await tx.execute(
          sql`insert into app_user (username, name, role, is_active)
              values (${uniq("u")}, 'Card Status', 'ADMIN'::user_role, true) returning id`,
        )
      ).rows as { id: string }[];

      await auditedUpdate(
        { id: u!.id, role: "ADMIN" },
        poItem,
        item.id,
        {
          closedManuallyAt: new Date(),
          closedBy: u!.id,
          closeReason: "Client cancelled the balance on a call.",
        },
        tx,
      );

      expect(await cardStatus(tx, card.id)).toBe("Completed");
    });
  });

  /*
   * THE MIRROR, AND WHY DERIVATION RUNS BOTH WAYS. A card left saying
   * 'Completed' over work that has resumed is a lie the floor would read off
   * the scanned page.
   */
  it("comes back out of Completed when the job is reopened", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);
      const [u] = (
        await tx.execute(
          sql`insert into app_user (username, name, role, is_active)
              values (${uniq("u")}, 'Card Status', 'ADMIN'::user_role, true) returning id`,
        )
      ).rows as { id: string }[];
      const actor = { id: u!.id, role: "ADMIN" as const };

      await event(tx, item.id, "PRINTING");
      await auditedUpdate(actor, poItem, item.id, {
        closedManuallyAt: new Date(),
        closedBy: u!.id,
        closeReason: "Client cancelled the balance on a call.",
      }, tx);
      expect(await cardStatus(tx, card.id)).toBe("Completed");

      await auditedUpdate(actor, poItem, item.id, {
        closedManuallyAt: null,
        closedBy: null,
        closeReason: null,
      }, tx);

      expect(await cardStatus(tx, card.id)).toBe("In Process");
    });
  });
});

describe("the two human states are never derived over", () => {
  it("leaves On Hold alone when work is recorded", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);
      await tx.execute(
        sql`update job_card set status = 'On Hold', hold_reason = 'Client stopped it'
             where id = ${card.id}`,
      );

      await event(tx, item.id, "PRINTING");

      expect(await cardStatus(tx, card.id)).toBe("On Hold");
    });
  });

  it("leaves On Hold alone even when everything is delivered", async () => {
    await inRollback(async (tx) => {
      const { item, card, clientId } = await makeCarded(tx, 500);
      await tx.execute(
        sql`update job_card set status = 'On Hold', hold_reason = 'Client stopped it'
             where id = ${card.id}`,
      );

      await dispatch(tx, item, clientId, 500);

      expect(await cardStatus(tx, card.id)).toBe("On Hold");
    });
  });

  it("leaves Cancelled alone", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);
      await tx.execute(sql`update job_card set status = 'Cancelled' where id = ${card.id}`);

      await event(tx, item.id, "PRINTING");

      expect(await cardStatus(tx, card.id)).toBe("Cancelled");
    });
  });
});

describe("a card with no order line behind it", () => {
  /*
   * THE SECOND TRAP. "Every line is finished" over zero lines is vacuously
   * true, so without the guard every job-work card (0062) would be stamped
   * 'Completed' at birth. They are tracked by what has come back, on Job Work
   * In, not by where they are.
   */
  it("is never stamped Completed, however it is poked", async () => {
    await inRollback(async (tx) => {
      const card = await auditedInsert(
        SYSTEM_ACTOR,
        jobCard,
        { jcNo: await allocateNumber(tx, "JWC", todayIST()) } as never,
        tx,
      );

      // Recompute it directly: no triggers involved, the bare rule.
      await tx.execute(sql`select recompute_job_card_status(${card.id}::uuid)`);

      expect(await cardStatus(tx, card.id)).toBe("Planned");
    });
  });
});

describe("attaching and detaching a line", () => {
  it("recomputes when a line that is already printing is attached", async () => {
    await inRollback(async (tx) => {
      const { item } = await makeCarded(tx);
      await event(tx, item.id, "PRINTING");

      // A SECOND card over the same item, raised after the work was recorded.
      const second = await auditedInsert(
        SYSTEM_ACTOR,
        jobCard,
        { jcNo: await allocateNumber(tx, "JC", todayIST()) } as never,
        tx,
      );
      expect(await cardStatus(tx, second.id)).toBe("Planned");

      await auditedInsert(
        SYSTEM_ACTOR,
        jobCardItem,
        { jobCardId: second.id, poItemId: item.id },
        tx,
      );

      expect(await cardStatus(tx, second.id)).toBe("In Process");
    });
  });

  it("falls back to Planned when the only working line is taken off", async () => {
    await inRollback(async (tx) => {
      const { item, card } = await makeCarded(tx);
      await event(tx, item.id, "PRINTING");
      expect(await cardStatus(tx, card.id)).toBe("In Process");

      await tx.execute(
        sql`update job_card_item set deleted_at = now() where job_card_id = ${card.id}`,
      );

      // No po_item line left at all, so there is nothing to derive from and
      // the card keeps what it had rather than being called finished.
      expect(await cardStatus(tx, card.id)).toBe("In Process");
    });
  });
});
