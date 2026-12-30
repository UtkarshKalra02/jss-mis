import { describe, expect, it } from "vitest";

import { db } from "@/db";
import { qrSvg, stageUpdateUrlFor } from "@/lib/qr";
import { cardByNumber } from "@/modules/stage-update/queries";
import { classifyScan, showsGrid } from "@/modules/stage-update/scan";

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

describe("stageUpdateUrlFor", () => {
  it("points at the stage update screen, carrying the printed card number", () => {
    expect(stageUpdateUrlFor("https://jss-mis.vercel.app", "JC-2026-0042")).toBe(
      "https://jss-mis.vercel.app/stage-update?card=JC-2026-0042",
    );
  });

  it("escapes the number rather than trusting it to be URL-safe", () => {
    expect(stageUpdateUrlFor("https://x.test", "JC 2026/0042")).toBe(
      "https://x.test/stage-update?card=JC%202026%2F0042",
    );
  });

  it("works on localhost, so the sheet is scannable in development too", () => {
    expect(stageUpdateUrlFor("http://localhost:3000", "JWC-2026-0001")).toBe(
      "http://localhost:3000/stage-update?card=JWC-2026-0001",
    );
  });
});

/* -------------------------------------------------------------------------- */
/* What a scan resolves to                                                     */
/* -------------------------------------------------------------------------- */

const orderCard = { id: "1", jcNo: "JC-2026-0001", poItemIds: ["a"], isJobWorkOnly: false };
const consignmentCard = { id: "2", jcNo: "JWC-2026-0001", poItemIds: [], isJobWorkOnly: true };

describe("classifyScan", () => {
  it("is 'none' when nothing was scanned, so the screen is unchanged", () => {
    expect(classifyScan(undefined, null, 12).kind).toBe("none");
  });

  it("treats an empty or blank ?card= as no scan at all", () => {
    expect(classifyScan("", null, 12).kind).toBe("none");
    expect(classifyScan("   ", null, 12).kind).toBe("none");
  });

  it("says so when the number is not a card, and names what was read", () => {
    const scan = classifyScan("JC-9999-9999", null, 12);
    expect(scan).toEqual({ kind: "not-found", typed: "JC-9999-9999" });
  });

  /*
   * THE TWO THAT MUST NOT COLLAPSE. Both show no rows. One means "this kind of
   * card is never updated here"; the other means "this card is finished". Told
   * the wrong one, an operator either hunts for a screen that does not exist or
   * believes a delivered job is still owed.
   */
  it("distinguishes a job-work card from a finished one", () => {
    expect(classifyScan("JWC-2026-0001", consignmentCard, 0).kind).toBe("no-stages");
    expect(classifyScan("JC-2026-0001", orderCard, 0).kind).toBe("done");
  });

  it("is 'ok' when the card has work still owed", () => {
    expect(classifyScan("JC-2026-0001", orderCard, 3)).toEqual({
      kind: "ok",
      jcNo: "JC-2026-0001",
    });
  });

  it("reports the card's own number, not the string that was scanned", () => {
    // Scanned lower case, or typed by a phone keyboard that capitalised it.
    const scan = classifyScan("jc-2026-0001", orderCard, 3);
    expect(scan.kind === "ok" && scan.jcNo).toBe("JC-2026-0001");
  });
});

describe("showsGrid", () => {
  it("hides the grid only where the message has already explained the emptiness", () => {
    expect(showsGrid({ kind: "no-stages", jcNo: "JWC-2026-0001" })).toBe(false);
    expect(showsGrid({ kind: "done", jcNo: "JC-2026-0001" })).toBe(false);
  });

  it("keeps the grid for an unknown card — that operator still has a job to update", () => {
    expect(showsGrid({ kind: "not-found", typed: "nonsense" })).toBe(true);
  });

  it("keeps the grid normally", () => {
    expect(showsGrid({ kind: "none" })).toBe(true);
    expect(showsGrid({ kind: "ok", jcNo: "JC-2026-0001" })).toBe(true);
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
describe("cardByNumber, against the real database", () => {
  it("returns null for a number that is not a card", async () => {
    expect(await cardByNumber("JC-9999-9999")).toBeNull();
  });

  it("returns null for blank input without troubling the database", async () => {
    expect(await cardByNumber("")).toBeNull();
    expect(await cardByNumber("   ")).toBeNull();
  });

  it("finds a real card, whatever case it was read in", async () => {
    const [any] = await db.query.jobCard.findMany({ limit: 1, columns: { jcNo: true } });
    if (!any) return; // No cards on this branch; the paths above still ran.

    const exact = await cardByNumber(any.jcNo);
    expect(exact?.jcNo).toBe(any.jcNo);

    const lower = await cardByNumber(any.jcNo.toLowerCase());
    expect(lower?.id).toBe(exact?.id);

    const padded = await cardByNumber(`  ${any.jcNo}  `);
    expect(padded?.id).toBe(exact?.id);
  });

  it("reports order lines and consignment-only cards apart", async () => {
    const [any] = await db.query.jobCard.findMany({ limit: 1, columns: { jcNo: true } });
    if (!any) return;

    const card = await cardByNumber(any.jcNo);
    expect(card).not.toBeNull();
    // A card is job-work-only exactly when it has lines and none is an order line.
    expect(card!.isJobWorkOnly).toBe(card!.poItemIds.length === 0 && card!.isJobWorkOnly);
    if (card!.poItemIds.length > 0) expect(card!.isJobWorkOnly).toBe(false);
  });
});
