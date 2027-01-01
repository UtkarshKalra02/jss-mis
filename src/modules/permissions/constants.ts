import type { Access, Resource, Role } from "@/auth/roles";

/** What an administrator can set a cell to. "none" is how a grant is taken away. */
export const LEVELS = ["none", "read", "create", "write"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<Level, string> = {
  none: "No access",
  read: "Can see",
  create: "Can see and add",
  write: "Full",
};

export const LEVEL_HELP: Record<Level, string> = {
  none: "The screen is hidden and the address is refused.",
  read: "Can open the screen and read it. Nothing can be changed.",
  create: "Can add new records but not edit or retire existing ones.",
  write: "Can add, change and retire.",
};

export function isLevel(v: unknown): v is Level {
  return typeof v === "string" && (LEVELS as readonly string[]).includes(v);
}

export function levelOf(granted: Access | "none" | undefined): Level {
  return granted ?? "none";
}

/**
 * Resources that only make sense together, and the reason why.
 *
 * NOT A RULE — A WARNING. Every pair here was a real bug I shipped, each one
 * found by Utkarsh rather than by a test: a button rendered on one permission
 * while the action behind it checked another, so the screen offered something
 * and the server refused it. That failure is invisible to whoever sets the
 * permissions, and it looks like the system is broken rather than like an
 * access decision.
 *
 * It stays a warning rather than an enforced rule because there are honest
 * reasons to want the left one without the right one — a role that records
 * arrivals against parties somebody else sets up is a reasonable thing to
 * want. The screen says what will happen; it does not overrule.
 */
export const PAIRS: ReadonlyArray<{
  needs: Resource;
  alsoNeeds: Resource;
  why: string;
}> = [
  {
    needs: "job_work_in",
    alsoNeeds: "job_work_party",
    why: 'The "+ New" party box on the arrival form is offered on job work in, but adding the party is refused without job work party. Shipped broken on 30 Dec; the floor saw a button that sent them to a refusal page.',
  },
  {
    needs: "job_work_in",
    alsoNeeds: "job_card",
    why: "Attaching a consignment to a job card, and raising its own card, both change what a job card prints — so both need job card as well. Gated on the wrong resource for two days in December.",
  },
  {
    needs: "job_work_out",
    alsoNeeds: "challan",
    why: "Sending material out writes its challan in the same transaction. The send still succeeds without challan access, but the person who wrote it cannot then open, correct or void it.",
  },
  {
    needs: "purchase_order",
    alsoNeeds: "client",
    why: "The order form offers a new client inline. Without client, that box refuses.",
  },
];

/**
 * Resources that exist in the matrix and that NOTHING enforces — no page
 * guard, no action guard, no screen to open.
 *
 * Found by auditing every guard in src/ against the resource list on 1 Jan
 * 2027. All four are phase-5 placeholders for work Busy does: invoices,
 * receipts and the receivables ledger are money, which rule 5 keeps out of
 * this system, and the reports screen was never built. Their sidebar entries
 * were hidden on 31 Dec; the grants stayed behind.
 *
 * They are listed in the panel rather than hidden, because hiding a row that
 * the matrix still contains is how somebody later concludes the panel lies.
 * They are labelled instead, so nobody spends a minute granting access to a
 * screen that does not exist.
 */
export const NOT_BUILT: readonly Resource[] = [
  "invoice",
  "receipt",
  "ar_ledger",
  "reports",
];

/** Roles in the order the panel lists them: the busiest desks first. */
export const ROLE_ORDER: readonly Role[] = [
  "ADMIN",
  "ORDER_DESK",
  "PLANNER",
  "ACCOUNTS",
  "FLOOR",
  "DATA_ENTRY_FULL",
  "DATA_ENTRY",
  "OWNER",
];
