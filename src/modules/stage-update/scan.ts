import type { ScannedCard } from "./queries";

/**
 * What scanning the QR on a job card resolved to (CC16).
 *
 * Pure, and separate from the query, because the interesting part is not
 * fetching the card — it is that FOUR DIFFERENT ANSWERS look identical if you
 * let them collapse into "no rows on screen":
 *
 *   not-found  the number is not a card, or its card was withdrawn
 *   no-stages  a card over a party's consignment, which by decision (29 Dec)
 *              is tracked by what comes back, not by stages
 *   done       a real card whose lines are all delivered
 *   ok         a real card with work still owed
 *
 * Telling an operator with a finished card that it "cannot be updated", or
 * showing an empty grid to one holding a card that was never on this screen,
 * both end the same way: he stops believing the square and goes back to paper.
 */
export type ScanResult =
  | { kind: "none" }
  | { kind: "not-found"; typed: string }
  | { kind: "no-stages"; jcNo: string }
  | { kind: "done"; jcNo: string }
  | { kind: "ok"; jcNo: string };

export function classifyScan(
  typed: string | undefined,
  card: ScannedCard | null,
  openOnCard: number,
): ScanResult {
  if (typed === undefined || typed.trim() === "") return { kind: "none" };
  if (!card) return { kind: "not-found", typed };
  if (card.isJobWorkOnly) return { kind: "no-stages", jcNo: card.jcNo };
  if (openOnCard === 0) return { kind: "done", jcNo: card.jcNo };
  return { kind: "ok", jcNo: card.jcNo };
}

/**
 * Whether the grid itself should be drawn.
 *
 * Hidden for the two answers where it would be empty and the message above it
 * has already said why. Kept for `not-found`, on purpose: somebody holding a
 * card this system does not know still has a job to update, and the full list
 * is a better answer than a dead end.
 */
export function showsGrid(scan: ScanResult): boolean {
  return scan.kind !== "no-stages" && scan.kind !== "done";
}
