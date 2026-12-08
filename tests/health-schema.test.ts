import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Tx } from "@/db/audit";
import { SCHEMA_EXPECTATIONS, checkSchema } from "@/db/schema-expectations";

import { inRollback } from "./helpers";

/**
 * `/api/health`'s schema check — the list that answers "did the migration
 * land?".
 *
 * Tested because this list has now been wrong twice in two opposite ways: it
 * stopped at 0009 while twelve migrations shipped and reported a database five
 * behind as up to date, and the three costing probes read an empty table as a
 * missing column and reported a fully migrated database as behind. The second
 * is what these tests are about. The first no test can catch — only the habit
 * of adding to the list — but the first test below at least proves every entry
 * in it is satisfiable by a database that IS migrated.
 */

/**
 * One query per savepoint, so a probe that throws does not poison the rest.
 *
 * In production each probe runs on its own pooled connection, so a failure is
 * local to that probe. Inside one transaction it is not: the first error
 * aborts the whole transaction and every later statement fails with "current
 * transaction is aborted", which would make one missing column look like
 * thirty-six. The savepoint restores production's behaviour.
 */
function perSavepoint(tx: Tx) {
  return (query: ReturnType<typeof sql>) => tx.transaction(async (sp) => sp.execute(query));
}

/*
 * The two scratch-schema tests below run all 36 probes, each in its own
 * savepoint, so each one costs three round trips: about 13 seconds against the
 * dev branch on a quiet connection. The generous timeout is for a busy one —
 * the whole suite shares this database, and a run where it was nine times
 * slower than usual timed both of these out at 60 seconds while every
 * assertion in them was still correct.
 */
const SCRATCH_TIMEOUT = 240_000;

/** An empty `costing_sheet`, shadowing the real one for the rest of the transaction. */
async function withEmptyCostingSheet(tx: Tx, columns: string) {
  await tx.execute(sql.raw(`create schema scratch_health`));
  await tx.execute(sql.raw(`create table scratch_health.costing_sheet (${columns})`));
  await tx.execute(sql.raw(`set local search_path to scratch_health, public`));
}

/** Every column the three costing probes name. */
const COSTING_PROBE_COLUMNS =
  'id uuid, "job_length_in" numeric, "colours_metallic_uv" integer, ' +
  '"part_length_in" numeric, "parts_per_sheet" integer, "quoted_qty" integer';

describe("the schema expectations", () => {
  it("are all met by the dev database, which is fully migrated", async () => {
    // The plain regression test. Before the fix this returned the three
    // costing entries, because the dev branch has no costing rows — the exact
    // false alarm, on the exact database anybody setting up a fresh one sees.
    expect(await checkSchema()).toEqual([]);
  }, 60_000);

  it("read an empty table as present, not missing", async () => {
    await inRollback(async (tx) => {
      await withEmptyCostingSheet(tx, COSTING_PROBE_COLUMNS);

      // Zero rows, every column there. Nothing may be reported.
      const missing = await checkSchema(perSavepoint(tx));
      expect(missing).toEqual([]);
    });
  }, SCRATCH_TIMEOUT);

  it("still catch the column that is actually absent", async () => {
    await inRollback(async (tx) => {
      // Everything except quoted_qty — a database that has not run 0056, which
      // is the whole reason that probe exists. Making the data-independent
      // version of the check must not have cost us the check itself.
      await withEmptyCostingSheet(
        tx,
        'id uuid, "job_length_in" numeric, "colours_metallic_uv" integer, ' +
          '"part_length_in" numeric, "parts_per_sheet" integer',
      );

      const missing = await checkSchema(perSavepoint(tx));
      expect(missing.map((m) => m.since)).toEqual(["0056_costing_quoted_qty"]);
      expect(missing[0].what).toContain("quoted quantity");
    });
  }, SCRATCH_TIMEOUT);

  it("never probe the schema with `limit 1`", () => {
    /*
     * The shape that caused this: `select "col" from tbl limit 1` succeeds with
     * zero rows on a present column, so reading it as "at least one row came
     * back" asks about the data and reports on the schema. A probe that has to
     * touch a table belongs to `expect: "selectable"` with `where false`.
     *
     * Source text rather than the SQL objects, because rendering a drizzle
     * `sql` back to a string needs the dialect and this reads the thing a
     * person would have written.
     */
    const lines = readFileSync(join(process.cwd(), "src/db/schema-expectations.ts"), "utf8")
      .split("\n")
      .filter((line) => !/^\s*\*/.test(line)) // prose, including the paragraph explaining this
      .filter((line) => /limit\s+1/i.test(line));

    expect(lines).toEqual([]);
  });

  it("say which migration introduced every one of them", () => {
    // The hint is only actionable because of `since`. An entry without one
    // tells whoever is reading the JSON that something is missing and nothing
    // about what to run.
    const nameless = SCHEMA_EXPECTATIONS.filter((e) => !/^\d{4}_/.test(e.since));
    expect(nameless).toEqual([]);
  });
});
