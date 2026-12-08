import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { SYSTEM_ACTOR, auditedAppend, auditedInsert, type Tx } from "@/db/audit";
import { design, designApprovalEvent } from "@/db/schema";
import {
  approvalHistory,
  foldRounds,
  formatTurnaround,
  type ApprovalEvent,
} from "@/modules/designs/approval";

import { expectFailure, inRollback, uniq } from "./helpers";

/**
 * Artwork approval as a history — P14, migration 0057.
 *
 * The folding is a PURE FUNCTION and most of what matters is tested against
 * it directly, with no database: what counts as a round is the one piece of
 * reasoning anybody will argue about, and it should be arguable without
 * standing up a design first.
 *
 * What genuinely needs Postgres is here too — the append-only trigger and the
 * CHECK that a rejection carries a reason are the rules that hold for a psql
 * session, and neither can be tested anywhere else (F11).
 */

const at = (iso: string) => new Date(iso);

function ev(kind: string, iso: string, note: string | null = null): ApprovalEvent {
  return { id: uniq("ev"), kind, eventAt: at(iso), enteredBy: null, note };
}

/* -------------------------------------------------------------------------- */
/* Folding events into rounds                                                  */
/* -------------------------------------------------------------------------- */

describe("one round", () => {
  it("measures from the send to the decision", () => {
    const h = foldRounds([
      ev("Sent", "2026-05-01T09:00:00Z"),
      ev("Approved", "2026-05-02T09:00:00Z"),
    ]);

    expect(h.rounds).toHaveLength(1);
    expect(h.rounds[0]!.hours).toBe(24);
    expect(h.totalHours).toBe(24);
    expect(h.openHours).toBeNull();
    expect(h.sendCount).toBe(1);
  });

  it("is still open when nothing has answered, and the total ignores it", () => {
    const h = foldRounds([ev("Sent", "2026-05-01T09:00:00Z")], at("2026-05-01T15:00:00Z"));

    expect(h.rounds[0]!.decidedAt).toBeNull();
    expect(h.rounds[0]!.hours).toBeNull();
    // Nothing has closed, so there is no total — not a zero.
    expect(h.totalHours).toBeNull();
    expect(h.openHours).toBe(6);
  });
});

describe("several rounds", () => {
  const history = () =>
    foldRounds([
      ev("Sent", "2026-05-01T09:00:00Z"),
      ev("Rejected", "2026-05-02T09:00:00Z", "Batch code over the fold"),
      ev("Sent", "2026-05-04T09:00:00Z"),
      ev("On Hold", "2026-05-05T09:00:00Z", "Client waiting on their printer"),
      ev("Sent", "2026-05-08T09:00:00Z"),
      ev("Approved", "2026-05-09T09:00:00Z"),
    ]);

  it("counts each send and decision as its own round", () => {
    const h = history();
    expect(h.rounds).toHaveLength(3);
    expect(h.rounds.map((r) => r.outcome)).toEqual(["Rejected", "On Hold", "Approved"]);
    expect(h.sendCount).toBe(3);
  });

  it("totals only the time the client actually had it", () => {
    const h = history();
    // 24 + 24 + 24. The days BETWEEN rounds, when the artwork was back with
    // us being corrected, are deliberately not in the total — that is our
    // time, not theirs, and adding it would make the client look slow.
    expect(h.rounds.map((r) => r.hours)).toEqual([24, 24, 24]);
    expect(h.totalHours).toBe(72);
  });

  it("keeps the reason attached to the round it belongs to", () => {
    const h = history();
    expect(h.rounds[0]!.note).toContain("Batch code");
    expect(h.rounds[1]!.note).toContain("their printer");
    expect(h.rounds[2]!.note).toBeNull();
  });
});

describe("the awkward shapes", () => {
  it("treats two sends with no answer between them as ONE round, timed from the last", () => {
    // The first email bounced and it went again. One round that started twice.
    const h = foldRounds([
      ev("Sent", "2026-05-01T09:00:00Z"),
      ev("Sent", "2026-05-03T09:00:00Z"),
      ev("Approved", "2026-05-04T09:00:00Z"),
    ]);

    expect(h.rounds).toHaveLength(1);
    expect(h.rounds[0]!.hours).toBe(24);
    // Still recorded as two sends, because it went out twice.
    expect(h.sendCount).toBe(2);
  });

  it("records a decision with no send before it, and gives it no duration", () => {
    // What 0057's backfill produces: approvals from before anybody tracked
    // sending. A real decision with no claim to a turnaround.
    const h = foldRounds([ev("Approved", "2026-05-02T09:00:00Z")]);

    expect(h.rounds).toHaveLength(1);
    expect(h.rounds[0]!.outcome).toBe("Approved");
    expect(h.rounds[0]!.hours).toBeNull();
    expect(h.totalHours).toBeNull();
  });

  it("never reports a negative duration if two events share a moment", () => {
    const h = foldRounds([
      ev("Sent", "2026-05-01T09:00:00Z"),
      ev("Approved", "2026-05-01T09:00:00Z"),
    ]);
    expect(h.rounds[0]!.hours).toBe(0);
  });

  it("sorts events that arrive out of order before folding them", () => {
    const h = foldRounds([
      ev("Approved", "2026-05-02T09:00:00Z"),
      ev("Sent", "2026-05-01T09:00:00Z"),
    ]);
    expect(h.rounds).toHaveLength(1);
    expect(h.rounds[0]!.hours).toBe(24);
  });

  it("has nothing to say about a design nobody has touched", () => {
    const h = foldRounds([]);
    expect(h.rounds).toEqual([]);
    expect(h.totalHours).toBeNull();
    expect(h.openHours).toBeNull();
    expect(h.sendCount).toBe(0);
  });
});

describe("turnaround as a sentence", () => {
  it("says hours up to two days and days above", () => {
    expect(formatTurnaround(5)).toBe("5 hours");
    expect(formatTurnaround(1)).toBe("1 hour");
    expect(formatTurnaround(47)).toBe("47 hours");
    expect(formatTurnaround(72)).toBe("3 days");
  });

  it("says nothing rather than zero when there is nothing to report", () => {
    expect(formatTurnaround(null)).toBe("—");
    expect(formatTurnaround(0)).toBe("under an hour");
  });
});

/* -------------------------------------------------------------------------- */
/* What only Postgres can enforce                                              */
/* -------------------------------------------------------------------------- */

async function makeDesign(tx: Tx) {
  const [c] = (
    await tx.execute(
      sql`insert into client (code, name) values (${uniq("AP")}, 'Approval Co') returning id`,
    )
  ).rows as { id: string }[];

  return auditedInsert(
    SYSTEM_ACTOR,
    design,
    { designCode: uniq("DSN"), clientId: c!.id, jobName: "Approval carton" },
    tx,
  );
}

describe("the event table", () => {
  it("refuses a rejection with no reason", async () => {
    await inRollback(async (tx) => {
      const d = await makeDesign(tx);
      const result = await expectFailure(tx, (sp) =>
        auditedAppend(
          SYSTEM_ACTOR,
          designApprovalEvent,
          { designId: d.id, kind: "Rejected", eventAt: new Date(), note: null },
          sp,
        ),
      );
      expect(result.message).toContain("design_approval_event_reason_present");
    });
  }, 60_000);

  it("refuses a hold whose reason is only whitespace", async () => {
    await inRollback(async (tx) => {
      const d = await makeDesign(tx);
      const result = await expectFailure(tx, (sp) =>
        auditedAppend(
          SYSTEM_ACTOR,
          designApprovalEvent,
          { designId: d.id, kind: "On Hold", eventAt: new Date(), note: "   " },
          sp,
        ),
      );
      expect(result.message).toContain("design_approval_event_reason_present");
    });
  }, 60_000);

  it("accepts a send and an approval with no note at all", async () => {
    await inRollback(async (tx) => {
      const d = await makeDesign(tx);
      for (const kind of ["Sent", "Approved"]) {
        const row = await auditedAppend(
          SYSTEM_ACTOR,
          designApprovalEvent,
          { designId: d.id, kind, eventAt: new Date(), note: null },
          tx,
        );
        expect(row.kind).toBe(kind);
      }
    });
  }, 60_000);

  it("refuses a kind nobody defined", async () => {
    await inRollback(async (tx) => {
      const d = await makeDesign(tx);
      const result = await expectFailure(tx, (sp) =>
        auditedAppend(
          SYSTEM_ACTOR,
          designApprovalEvent,
          { designId: d.id, kind: "Maybe", eventAt: new Date(), note: null },
          sp,
        ),
      );
      expect(result.message).toContain("design_approval_event_kind_known");
    });
  }, 60_000);

  it("is append-only — a recorded decision cannot be edited away", async () => {
    await inRollback(async (tx) => {
      const d = await makeDesign(tx);
      const row = await auditedAppend(
        SYSTEM_ACTOR,
        designApprovalEvent,
        { designId: d.id, kind: "Sent", eventAt: new Date(), note: null },
        tx,
      );

      const update = await expectFailure(tx, (sp) =>
        sp.execute(
          sql`update design_approval_event set kind = 'Approved' where id = ${row.id}`,
        ),
      );
      expect(update.message).toContain("append-only");

      const remove = await expectFailure(tx, (sp) =>
        sp.execute(sql`delete from design_approval_event where id = ${row.id}`),
      );
      expect(remove.message).toContain("append-only");
    });
  }, 60_000);

  it("reads a real history back through the query, newest event first", async () => {
    await inRollback(async (tx) => {
      const d = await makeDesign(tx);

      await auditedAppend(
        SYSTEM_ACTOR,
        designApprovalEvent,
        { designId: d.id, kind: "Sent", eventAt: at("2026-05-01T09:00:00Z"), note: null },
        tx,
      );
      await auditedAppend(
        SYSTEM_ACTOR,
        designApprovalEvent,
        {
          designId: d.id,
          kind: "Rejected",
          eventAt: at("2026-05-02T09:00:00Z"),
          note: "Colour is off",
        },
        tx,
      );

      const h = await approvalHistory(d.id, tx);
      expect(h.sendCount).toBe(1);
      expect(h.rounds).toHaveLength(1);
      expect(h.rounds[0]!.hours).toBe(24);
      expect(h.rounds[0]!.note).toBe("Colour is off");
      // Newest first, for a list that reads top-down.
      expect(h.events[0]!.kind).toBe("Rejected");
    });
  }, 60_000);
});
