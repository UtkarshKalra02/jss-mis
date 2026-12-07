/**
 * What counts as PAPER for a list already in the browser.
 *
 * THE RULE IS `listPaperOptions`', written a second time. That query asks the
 * database for the category named Paper OR anything measured in sheets; this
 * asks the same question of rows that have already been fetched, for a picker
 * that opens on paper and keeps the rest of the store one tap away (P6, P9).
 *
 * Two halves rather than one because the category alone is not the whole
 * answer: a board filed under another category but bought and issued by the
 * sheet is paper to everyone who handles it. If either half changes, both
 * places change — that is why each names the other.
 */
export type Paperish = {
  categoryName: string | null;
  unit: string;
};

export function isPaperish(m: Paperish): boolean {
  return m.categoryName === "Paper" || m.unit === "Sheet";
}
