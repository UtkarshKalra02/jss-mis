import { formatDate } from "@/lib/format";

import type { ToolingRow } from "./queries";

/**
 * What to show where a tool's whereabouts used to go.
 *
 * THIS FILE WAS `location.ts` AND ANSWERED A DIFFERENT QUESTION. Until 0058 the
 * register's job was "where is the die", and this module turned a null
 * location into a sentence rather than a blank cell. Utkarsh replaced that
 * purpose with "did the die we ordered turn up, and when" (P15), so the one
 * function every screen shares now describes arrival instead.
 *
 * The reasoning that justified the old module is the reason this one exists in
 * the same shape: a tool with no received date is NOT missing data, it is a
 * tool that has not come, and rendering it as an empty cell reads as "somebody
 * forgot to type this" — F8's failure in a different costume. So it says so,
 * and says the useful part with it: who it is on order from, and how long it
 * has been.
 *
 * ONE FUNCTION FOR EVERY PLACE IT IS DISPLAYED — the register table and its
 * phone card, the tool's own screen, the design panel, the job card screen and
 * the PRINTED job card. Copies of this decision are chances for one of them to
 * render a blank.
 */
export function arrivalLabel(
  tool: Pick<ToolingRow, "status" | "orderedDate" | "receivedDate"> & {
    vendor?: string | null;
  },
): string {
  if (tool.receivedDate) return `Received ${formatDate(tool.receivedDate)}`;

  if (tool.orderedDate) {
    const from = tool.vendor ? ` from ${tool.vendor}` : "";
    return `Ordered ${formatDate(tool.orderedDate)}${from} — not received`;
  }

  /*
   * Neither date. Two quite different cases, and the status is what tells
   * them apart: a tool marked Ordered that nobody dated, versus the old dies
   * already in the racks when the register was built, which were never
   * ordered through anything and never will have a date.
   */
  if (tool.status === "Ordered") {
    return tool.vendor ? `On order from ${tool.vendor}` : "On order";
  }

  return "No order recorded";
}

/** True when the tool was ordered and has not arrived — for styling it absent. */
export function isAwaited(
  tool: Pick<ToolingRow, "status" | "orderedDate" | "receivedDate">,
): boolean {
  if (tool.receivedDate) return false;
  return tool.status === "Ordered" || tool.orderedDate !== null;
}

/**
 * How long a tool has been on order, in days. Null unless it is still out.
 *
 * Measured against the caller's today rather than the database's, because this
 * is a display figure on a page the database has already answered — not a
 * window that decides whether something counts, which is the case C10's
 * `today_ist()` rule exists for.
 */
export function daysOnOrder(
  tool: Pick<ToolingRow, "status" | "orderedDate" | "receivedDate">,
  today: Date = new Date(),
): number | null {
  if (!tool.orderedDate || tool.receivedDate) return null;
  const ordered = new Date(`${tool.orderedDate}T00:00:00`);
  const days = Math.floor((today.getTime() - ordered.getTime()) / 86_400_000);
  return days < 0 ? 0 : days;
}
