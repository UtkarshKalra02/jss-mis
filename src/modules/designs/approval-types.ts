/**
 * Artwork approval, the half that runs in the browser — P14.
 *
 * SPLIT OUT OF `approval.ts` FOR ONE REASON, and it is not tidiness. The
 * approval panel is a client component; `approval.ts` imports `@/db`; so
 * importing the fold function from there dragged the database client and its
 * env parsing into the browser bundle and the design screen died on
 * "Invalid environment. DATABASE_URL: expected string, received undefined".
 *
 * Nothing in this file may import anything that reaches `@/db`. The query
 * functions live next door and re-export what is here, so callers that run on
 * the server still have one import to reach for.
 *
 * The same shape as `sidebar-cookie.ts`, and for the same underlying reason:
 * what a module imports is part of its contract, not an implementation detail.
 */

export type ApprovalEvent = {
  id: string;
  kind: string;
  eventAt: Date;
  enteredBy: string | null;
  note: string | null;
};

export type ApprovalRound = {
  /** 1-based, in the order they happened. */
  number: number;
  sentAt: Date;
  /** Null while the round is still open — sent and not yet answered. */
  decidedAt: Date | null;
  /** Approved | Rejected | On Hold, or null while open. */
  outcome: string | null;
  note: string | null;
  /** Whole hours from send to decision. Null while the round is open. */
  hours: number | null;
};

export type ApprovalHistory = {
  events: ApprovalEvent[];
  rounds: ApprovalRound[];
  /** Hours across every CLOSED round. Null when none has closed. */
  totalHours: number | null;
  /** Hours the open round has been running, if one is. */
  openHours: number | null;
  /** How many times the artwork has gone out. */
  sendCount: number;
};

const DECISIONS = new Set(["Approved", "Rejected", "On Hold"]);

const hoursBetween = (from: Date, to: Date) =>
  Math.max(0, Math.round((to.getTime() - from.getTime()) / 3_600_000));

/**
 * Folds the event list into rounds.
 *
 * Exported and pure so it can be tested without a database, and so the one
 * piece of reasoning anybody will argue about — what counts as a round — lives
 * in a function rather than being spread through a component.
 *
 * TWO SENDS WITH NO DECISION BETWEEN THEM is not an error and does not open
 * two rounds. Artwork re-sent because the first email bounced is one round
 * that started twice; the LAST send before the decision is the one the clock
 * runs from, because that is the copy the client actually answered.
 */
export function foldRounds(events: ApprovalEvent[], now: Date = new Date()): ApprovalHistory {
  const ordered = [...events].sort((a, b) => a.eventAt.getTime() - b.eventAt.getTime());

  const rounds: ApprovalRound[] = [];
  let sentAt: Date | null = null;
  let sendCount = 0;

  for (const e of ordered) {
    if (e.kind === "Sent") {
      sendCount += 1;
      sentAt = e.eventAt;
      continue;
    }

    if (!DECISIONS.has(e.kind)) continue;

    /*
     * A decision with no send before it. The backfill from 0057 produces
     * exactly this — approvals recorded before anybody tracked sending — and
     * so does an approval somebody records without having used the Send
     * button. It is a real decision and belongs in the list; what it has no
     * claim to is a duration.
     */
    if (sentAt === null) {
      rounds.push({
        number: rounds.length + 1,
        sentAt: e.eventAt,
        decidedAt: e.eventAt,
        outcome: e.kind,
        note: e.note,
        hours: null,
      });
      continue;
    }

    rounds.push({
      number: rounds.length + 1,
      sentAt,
      decidedAt: e.eventAt,
      outcome: e.kind,
      note: e.note,
      hours: hoursBetween(sentAt, e.eventAt),
    });
    sentAt = null;
  }

  // A send with nothing after it: the round still running.
  if (sentAt !== null) {
    rounds.push({
      number: rounds.length + 1,
      sentAt,
      decidedAt: null,
      outcome: null,
      note: null,
      hours: null,
    });
  }

  const closed = rounds.filter((r) => r.hours !== null);
  const open = rounds.find((r) => r.decidedAt === null) ?? null;

  return {
    events: [...ordered].reverse(),
    rounds,
    totalHours: closed.length === 0 ? null : closed.reduce((n, r) => n + (r.hours ?? 0), 0),
    openHours: open ? hoursBetween(open.sentAt, now) : null,
    sendCount,
  };
}

/**
 * Turnaround as a sentence.
 *
 * Hours under two days, days above — "67 hours" is a number somebody has to
 * divide, and nobody at a Monday meeting wants to.
 */
export function formatTurnaround(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return "under an hour";
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}
