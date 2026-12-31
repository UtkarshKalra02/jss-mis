import type { ScannedCardDetail } from "./queries";

/**
 * What scanning the QR on a job card resolved to.
 *
 * Pure, and separate from the query, because the interesting part is not
 * fetching the card — it is that FOUR DIFFERENT ANSWERS look identical if you
 * let them collapse into "nothing to show":
 *
 *   not-found  the number is not a card, or its card was withdrawn
 *   no-stages  a card over a party's consignment, which by decision (29 Dec)
 *              is tracked by what comes back, not by stages
 *   done       a real card whose lines are all finished
 *   ok         a real card with work still owed
 *
 * Telling an operator with a finished card that it "cannot be updated", or
 * showing nothing to one holding a card this system never knew, both end the
 * same way: he stops believing the square and goes back to paper.
 *
 * REWRITTEN FOR CC18. It classified the old landing — the open-items grid
 * narrowed by ?card= — and took a row count from that screen. The scan now
 * lands on the card's own page, so it reads the card itself and the `none`
 * case is gone: a page reached by /job-cards/scan/<number> always has a number.
 */
export type ScanResult =
  | { kind: "not-found"; typed: string }
  | { kind: "no-stages"; jcNo: string }
  | { kind: "done"; jcNo: string }
  | { kind: "ok"; jcNo: string };

export function classifyScan(typed: string, card: ScannedCardDetail | null): ScanResult {
  if (!card) return { kind: "not-found", typed: typed.trim() };
  if (card.isJobWorkOnly) return { kind: "no-stages", jcNo: card.jcNo };

  /*
   * "Finished" is the ITEM's status, not the stage it last reached. An item
   * can sit at Dispatched with a balance still owed — a part delivery — and
   * that card has work left on it. pending_qty is not the test either: a job
   * closed by hand carries a shortfall for ever and is still finished (0063
   * made that reachable the day a job is raised).
   */
  const open = card.lines.filter((l) => l.itemStatus === "Open");
  if (card.lines.length > 0 && open.length === 0) return { kind: "done", jcNo: card.jcNo };

  return { kind: "ok", jcNo: card.jcNo };
}

/** Whether the stage picker should be offered at all. */
export function offersUpdate(scan: ScanResult): boolean {
  return scan.kind === "ok";
}
