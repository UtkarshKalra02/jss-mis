import { and, asc, eq, isNull, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { client, design, tooling } from "@/db/schema";

/**
 * Reads for the Job Kitting register.
 *
 * The query this file exists for is "where is the die for X". Everything is
 * shaped around answering that from a phone in one search box, so the search
 * spans tool number, name, client, design and LOCATION itself — somebody
 * standing at a rack asks the register what is supposed to be in it.
 */

type Runner = typeof db | Tx;

export type ToolingRow = {
  id: string;
  toolNo: string;
  toolType: string;
  name: string;
  orderedDate: string | null;
  receivedDate: string | null;
  vendor: string | null;
  condition: string;
  status: string;
  clientId: string | null;
  clientCode: string | null;
  clientName: string | null;
  designId: string | null;
  designCode: string | null;
  designJobName: string | null;
};

const LIVE = isNull(tooling.deletedAt);

/** The columns every list view needs, joined to the names people search by. */
function selectRow() {
  return {
    id: tooling.id,
    toolNo: tooling.toolNo,
    toolType: tooling.toolType,
    name: tooling.name,
    orderedDate: tooling.orderedDate,
    receivedDate: tooling.receivedDate,
    vendor: tooling.vendor,
    condition: tooling.condition,
    status: tooling.status,
    clientId: client.id,
    clientCode: client.code,
    clientName: client.name,
    designId: design.id,
    designCode: design.designCode,
    designJobName: design.jobName,
  };
}

export type ToolingFilters = {
  query?: string;
  toolType?: string;
  condition?: string;
  status?: string;
};

/**
 * The register grid.
 *
 * ONE search box across five fields rather than five boxes, on the same
 * reasoning as the Item Tracker (F24): somebody asked "where is the Fertilina
 * die?" has a fragment, not a field name, and frequently does not know whether
 * the number they were given is the tool's or the design's.
 *
 * LOCATION USED TO BE ONE OF THE SEARCHABLE FIELDS and was dropped with the
 * column in 0058 (P15). "What is in almirah 2" is no longer a question this
 * register can answer; "what did we order from Modern Dies that has not come"
 * is, which is why vendor took its place in the box.
 *
 * Filters are separate from the query because they are a different kind of
 * question — "show me everything Damaged" is a browse, not a search, and mixing
 * them into one box would make "Damaged" match a tool whose remarks mention it.
 */
export async function searchTooling(
  filters: ToolingFilters = {},
  runner: Runner = db,
): Promise<ToolingRow[]> {
  const conditions: SQL[] = [LIVE];

  const q = filters.query?.trim();
  if (q) {
    const like = `%${q}%`;
    const match = or(
      sql`${tooling.toolNo} ilike ${like}`,
      sql`${tooling.name} ilike ${like}`,
      sql`${tooling.vendor} ilike ${like}`,
      sql`${client.name} ilike ${like}`,
      sql`${client.code} ilike ${like}`,
      sql`${design.designCode} ilike ${like}`,
      sql`${design.jobName} ilike ${like}`,
    );
    if (match) conditions.push(match);
  }

  // Compared as text so an unknown value from the URL simply matches nothing,
  // rather than throwing an enum cast error on a hand-edited query string.
  if (filters.toolType) conditions.push(sql`${tooling.toolType}::text = ${filters.toolType}`);
  if (filters.condition) conditions.push(sql`${tooling.condition}::text = ${filters.condition}`);
  if (filters.status) conditions.push(sql`${tooling.status}::text = ${filters.status}`);

  return runner
    .select(selectRow())
    .from(tooling)
    .leftJoin(design, eq(design.id, tooling.designId))
    .leftJoin(client, eq(client.id, tooling.clientId))
    .where(and(...conditions))
    /*
     * STILL ON ORDER FIRST, oldest order at the top, then everything received.
     *
     * The register's reason to exist is now the chase list, and the thing
     * being chased belongs where somebody opening the page will see it. The
     * sort reads as one expression because `received_date is not null` is
     * false for exactly the rows that are outstanding, and false sorts first.
     */
    .orderBy(
      /*
       * GENUINELY OUTSTANDING FIRST — ordered and not received. Not merely
       * "not received": a die that has sat in the rack since before the
       * register existed has neither date, and putting it at the top of a
       * chase list would bury the two tools somebody actually has to ring a
       * vendor about.
       */
      sql`(${tooling.orderedDate} is not null and ${tooling.receivedDate} is null) desc`,
      sql`${tooling.orderedDate} asc nulls last`,
      asc(tooling.name),
    );
}

export async function getTooling(id: string, runner: Runner = db): Promise<ToolingRow | null> {
  const [row] = await runner
    .select(selectRow())
    .from(tooling)
    .leftJoin(design, eq(design.id, tooling.designId))
    .leftJoin(client, eq(client.id, tooling.clientId))
    .where(and(eq(tooling.id, id), LIVE))
    .limit(1);

  return row ?? null;
}

/** The full row, for actions that check before writing. */
export async function getToolingRecord(id: string, runner: Runner = db) {
  const [row] = await runner
    .select()
    .from(tooling)
    .where(and(eq(tooling.id, id), LIVE))
    .limit(1);

  return row ?? null;
}

/**
 * Tooling attached to one design, with the two fields Punit reads (I8).
 *
 * This is the screen he will actually live on, so the arrival dates and the
 * condition come back with the row rather than needing the register to be
 * opened. Until 0058 the two fields were location and condition (I8); the
 * question the panel answers changed with the register's purpose (P15).
 */
export async function toolingForDesign(
  designId: string,
  runner: Runner = db,
): Promise<ToolingRow[]> {
  return runner
    .select(selectRow())
    .from(tooling)
    .leftJoin(design, eq(design.id, tooling.designId))
    .leftJoin(client, eq(client.id, tooling.clientId))
    .where(and(eq(tooling.designId, designId), LIVE))
    .orderBy(asc(tooling.toolType), asc(tooling.name));
}

/*
 * `ChainLink`, `replacementChain()` and `replaceableTools()` USED TO LIVE HERE
 * and went with `replaces_tool_id` in 0058 (P15).
 *
 * The chain was walked in TypeScript with a visited set rather than as a
 * recursive CTE, and the reasoning is worth keeping even though the code is
 * gone: a cycle cannot loop a visited set, where a recursive query needs its
 * own guard, and the chains were two or three links long so the extra round
 * trips cost nothing. If a replacement link comes back, that is the shape to
 * come back to — the down file for 0058 restores the column.
 */

/** Designs to attach tooling to. */
export async function designOptions(runner: Runner = db) {
  return runner
    .select({
      id: design.id,
      designCode: design.designCode,
      jobName: design.jobName,
      clientName: client.name,
    })
    .from(design)
    .innerJoin(client, eq(client.id, design.clientId))
    .where(isNull(design.deletedAt))
    .orderBy(asc(design.designCode));
}

/** Clients, for tooling with no design against it. */
export async function clientOptions(runner: Runner = db) {
  return runner
    .select({ id: client.id, code: client.code, name: client.name })
    .from(client)
    .where(isNull(client.deletedAt))
    .orderBy(asc(client.name));
}
