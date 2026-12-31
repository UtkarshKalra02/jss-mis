import { describe, expect, it } from "vitest";

import { db } from "@/db";
import { qrSvg, scanUrlFor } from "@/lib/qr";
import { scannedCardDetail, type ScannedCardDetail } from "@/modules/stage-update/queries";
import { classifyScan, offersUpdate } from "@/modules/stage-update/scan";

/* -------------------------------------------------------------------------- */
/* The code itself                                                             */
/* -------------------------------------------------------------------------- */

describe("qrSvg", () => {
  it("returns markup that can be inlined, with no XML prolog", () => {
    const svg = qrSvg("https://example.test/stage-update?card=JC-2026-0001", 100);
    // An <?xml?> prolog inside an HTML body is a parse error; React would print it.
    expect(svg.startsWith("<?xml")).toBe(false);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("</svg>");
  });

  it("draws the symbol as one path, not a thousand rects", () => {
    const svg = qrSvg("https://example.test/stage-update?card=JC-2026-0001", 100);
    /*
     * One <rect> is the white background; one <path> carries every module.
     * Without `join` the encoder emits a rect PER MODULE: measured at 548 of
     * them and 87 KB for this URL, against 23 KB joined. Asserting the counts
     * rather than "no rects" is what would actually catch that regression —
     * the background rect is legitimately there either way.
     */
    expect((svg.match(/<rect/g) ?? []).length).toBe(1);
    expect((svg.match(/<path/g) ?? []).length).toBe(1);
  });

  it("honours the size it is asked for, because 15mm does not scan in a press room", () => {
    expect(qrSvg("x", 100)).toContain('width="100"');
    expect(qrSvg("x", 64)).toContain('width="64"');
  });

  it("encodes different cards differently", () => {
    const a = qrSvg("https://example.test/stage-update?card=JC-2026-0001", 100);
    const b = qrSvg("https://example.test/stage-update?card=JC-2026-0002", 100);
    expect(a).not.toBe(b);
  });
});

describe("scanUrlFor", () => {
  /*
   * CHANGED IN CC18. This pointed at /stage-update?card=… until 31 Dec 2026;
   * Utkarsh asked that a scan land on the card itself rather than on the grid
   * narrowed to it. The old URL still resolves — see the redirect test below —
   * because sheets printed under CC16 carry it in ink.
   */
  it("points at the card's own page, carrying the printed card number", () => {
    expect(scanUrlFor("https://jss-mis.vercel.app", "JC-2026-0042")).toBe(
      "https://jss-mis.vercel.app/job-cards/scan/JC-2026-0042",
    );
  });

  it("escapes the number rather than trusting it to be URL-safe", () => {
    expect(scanUrlFor("https://x.test", "JC 2026/0042")).toBe(
      "https://x.test/job-cards/scan/JC%202026%2F0042",
    );
  });

  it("works on localhost, so the sheet is scannable in development too", () => {
    expect(scanUrlFor("http://localhost:3000", "JWC-2026-0001")).toBe(
      "http://localhost:3000/job-cards/scan/JWC-2026-0001",
    );
  });

  /*
   * A QR is read by a camera at an angle, in bad light, off a folded sheet, so
   * changing what it encodes means re-measuring how dense it got. MEASURED, not
   * assumed — and the first guess was wrong in both directions: the path
   * carries no viewBox to read a module count off, and the new URL is SHORTER
   * than the old one, not longer (54 characters against 57, because
   * /job-cards/scan/JC-… beats /stage-update?card=JC-…). Both encode at 33
   * modules, QR version 4, so a scan is no harder than it was yesterday.
   *
   * The module count is derived from the path's own coordinates: the smallest
   * step between them IS one module in the 100px box.
   */
  it("encodes at the same density as the URL it replaced", () => {
    const modules = (svg: string): number => {
      const d = /<path[^>]*\sd="([^"]+)"/.exec(svg)?.[1] ?? "";
      const nums = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
      const uniq = [...new Set(nums.filter((n) => n > 0))].sort((a, b) => a - b);
      let step = uniq[0] ?? Infinity;
      for (let i = 1; i < uniq.length; i++) step = Math.min(step, uniq[i]! - uniq[i - 1]!);
      return Math.round(100 / step);
    };

    const before = modules(qrSvg("https://jss-mis.vercel.app/stage-update?card=JC-2026-0042", 100));
    const after = modules(qrSvg(scanUrlFor("https://jss-mis.vercel.app", "JC-2026-0042"), 100));

    expect(after).toBe(33);
    expect(after).toBeLessThanOrEqual(before);
  });
});

/* -------------------------------------------------------------------------- */
/* What a scan resolves to                                                     */
/* -------------------------------------------------------------------------- */

type Line = ScannedCardDetail["lines"][number];

const line = (itemStatus: string, over: Partial<Line> = {}): Line =>
  ({
    poItemId: "a",
    itemCode: "ITM-1",
    itemName: "Carton",
    clientCode: "C1",
    clientName: "A Client",
    poInternalNo: "PO-1",
    orderedQty: 1000,
    dispatchedQty: 0,
    pendingQty: 1000,
    itemStatus,
    jobType: "New",
    committedDate: null,
    daysToCommitted: null,
    isOverdue: false,
    currentStage: null,
    currentStageName: null,
    currentStageColour: null,
    currentStageSequence: null,
    currentStageSince: null,
    plannedQty: null,
    ...over,
  }) as Line;

const card = (over: Partial<ScannedCardDetail> = {}): ScannedCardDetail =>
  ({
    id: "1",
    jcNo: "JC-2026-0001",
    status: "Planned",
    holdReason: null,
    plannedDate: null,
    machineName: null,
    createdAt: new Date(),
    lines: [line("Open")],
    isJobWorkOnly: false,
    ...over,
  }) as ScannedCardDetail;

describe("classifyScan", () => {
  it("says so when the number is not a card, and names what was read", () => {
    expect(classifyScan("JC-9999-9999", null)).toEqual({
      kind: "not-found",
      typed: "JC-9999-9999",
    });
  });

  it("trims what it reports, so stray space is not shown back as part of the number", () => {
    const scan = classifyScan("  JC-9999-9999  ", null);
    expect(scan.kind === "not-found" && scan.typed).toBe("JC-9999-9999");
  });

  /*
   * THE TWO THAT MUST NOT COLLAPSE. Both offer no picker. One means "this kind
   * of card is never updated here"; the other means "this card is finished".
   * Told the wrong one, an operator either hunts for a screen that does not
   * exist or believes a delivered job is still owed.
   */
  it("distinguishes a job-work card from a finished one", () => {
    expect(classifyScan("JWC-2026-0001", card({ isJobWorkOnly: true, lines: [] })).kind).toBe(
      "no-stages",
    );
    expect(classifyScan("JC-2026-0001", card({ lines: [line("Closed")] })).kind).toBe("done");
  });

  it("is 'ok' when the card has work still owed", () => {
    expect(classifyScan("JC-2026-0001", card())).toEqual({ kind: "ok", jcNo: "JC-2026-0001" });
  });

  it("reports the card's own number, not the string that was scanned", () => {
    // Scanned lower case, or typed by a phone keyboard that capitalised it.
    const scan = classifyScan("jc-2026-0001", card());
    expect(scan.kind === "ok" && scan.jcNo).toBe("JC-2026-0001");
  });

  /*
   * A PART DELIVERY IS NOT DONE, and a short close IS. The tempting test is
   * pending_qty, and it is wrong both ways: a part-delivered job has a balance
   * and work left, while a job closed by hand keeps its shortfall for ever and
   * has none. The item's own status is the only thing that separates them, and
   * 0063 made the second case reachable the day a job is raised.
   */
  it("is still 'ok' for a part delivery, where a balance is genuinely owed", () => {
    const partly = card({ lines: [line("Open", { dispatchedQty: 600, pendingQty: 400 })] });
    expect(classifyScan("JC-2026-0001", partly).kind).toBe("ok");
  });

  it("is 'done' for a job closed by hand, which keeps a shortfall for ever", () => {
    const shortClosed = card({ lines: [line("Closed", { dispatchedQty: 600, pendingQty: 400 })] });
    expect(classifyScan("JC-2026-0001", shortClosed).kind).toBe("done");
  });

  it("is 'ok' while any one line of several is still open", () => {
    const mixed = card({
      lines: [line("Closed", { poItemId: "a" }), line("Open", { poItemId: "b" })],
    });
    expect(classifyScan("JC-2026-0001", mixed).kind).toBe("ok");
  });

  /*
   * A card with NO lines at all is not finished — it is empty. Reading "every
   * line is done" over zero lines is the same vacuous-truth trap that would
   * have stamped every job-work card 'Completed' in 0064.
   */
  it("does not call an empty card finished", () => {
    expect(classifyScan("JC-2026-0001", card({ lines: [] })).kind).toBe("ok");
  });
});

describe("offersUpdate", () => {
  it("offers the picker only where there is something to record", () => {
    expect(offersUpdate({ kind: "ok", jcNo: "JC-2026-0001" })).toBe(true);
    expect(offersUpdate({ kind: "done", jcNo: "JC-2026-0001" })).toBe(false);
    expect(offersUpdate({ kind: "no-stages", jcNo: "JWC-2026-0001" })).toBe(false);
    expect(offersUpdate({ kind: "not-found", typed: "nonsense" })).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* The query, executed for real                                                */
/* -------------------------------------------------------------------------- */

/*
 * Run against the dev branch, not a fixture. cardsForPicker shipped on 22 Dec
 * having never been executed, with an enum value that does not exist, and took
 * Job Work In down for five of eight roles — so a query that only typechecks is
 * a query that has not been tested.
 *
 * The card is looked up rather than hard-coded: pinning JC-2026-0001 would make
 * this fail the day somebody reseeds dev, for a reason that is not a bug.
 */
describe("scannedCardDetail, against the real database", () => {
  it("returns null for a number that is not a card", async () => {
    expect(await scannedCardDetail("JC-9999-9999")).toBeNull();
  });

  it("returns null for blank input without troubling the database", async () => {
    expect(await scannedCardDetail("")).toBeNull();
    expect(await scannedCardDetail("   ")).toBeNull();
  });

  it("finds a real card, whatever case it was read in", async () => {
    const [any] = await db.query.jobCard.findMany({ limit: 1, columns: { jcNo: true } });
    if (!any) return; // No cards on this branch; the paths above still ran.

    const exact = await scannedCardDetail(any.jcNo);
    expect(exact?.jcNo).toBe(any.jcNo);

    const lower = await scannedCardDetail(any.jcNo.toLowerCase());
    expect(lower?.id).toBe(exact?.id);

    const padded = await scannedCardDetail(`  ${any.jcNo}  `);
    expect(padded?.id).toBe(exact?.id);
  });

  /*
   * EVERY COLUMN THE PAGE PRINTS, fetched for real. The page reads fifteen
   * fields off each line; a name that does not exist on v_po_item_status is a
   * runtime error on the one screen the floor actually opens, and tsc cannot
   * see it because the view's types come from the same place as the query.
   */
  it("returns every field the scanned page renders", async () => {
    const [any] = await db.query.jobCard.findMany({ limit: 1, columns: { jcNo: true } });
    if (!any) return;

    const detail = await scannedCardDetail(any.jcNo);
    expect(detail).not.toBeNull();

    for (const key of [
      "id",
      "jcNo",
      "status",
      "holdReason",
      "plannedDate",
      "machineName",
      "createdAt",
      "lines",
      "isJobWorkOnly",
    ] as const) {
      expect(Object.hasOwn(detail!, key)).toBe(true);
    }

    for (const l of detail!.lines) {
      for (const key of [
        "poItemId",
        "itemCode",
        "itemName",
        "clientCode",
        "clientName",
        "poInternalNo",
        "orderedQty",
        "dispatchedQty",
        "pendingQty",
        "itemStatus",
        "jobType",
        "committedDate",
        "isOverdue",
        "currentStage",
        "currentStageName",
        "currentStageColour",
        "currentStageSequence",
        "plannedQty",
      ] as const) {
        expect([key, Object.hasOwn(l, key)]).toEqual([key, true]);
      }
    }
  });

  it("reports a consignment-only card apart from one with order lines", async () => {
    const [any] = await db.query.jobCard.findMany({ limit: 1, columns: { jcNo: true } });
    if (!any) return;

    const detail = await scannedCardDetail(any.jcNo);
    expect(detail).not.toBeNull();
    // Job-work-only is exactly "has lines, and none of them is an order line".
    if (detail!.lines.length > 0) expect(detail!.isJobWorkOnly).toBe(false);
  });
});
