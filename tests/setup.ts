import { afterAll } from "vitest";
import { config } from "dotenv";

// Runs before any test module is imported, so src/lib/env.ts validates a
// populated environment rather than an empty one.
config({ path: ".env.local" });

/*
 * CLOSE THE POOL WHEN THE FILE IS DONE.
 *
 * Vitest gives each test file its own module graph, so every file builds its own
 * Pool in src/db/index.ts. Left open, a long run accumulates one pool per file —
 * which is invisible until the run crosses Neon's connection limit, and then
 * fails as "Received network error or non-101 status code" on everything after
 * it. That is a failed WebSocket upgrade, and it reads like a network fault
 * rather than a leak, which is how it survived this long.
 *
 * `afterAll` here runs at the end of each file, so the pool a file opened is the
 * pool it closes. Errors are swallowed deliberately: a pool that is already gone
 * must not turn a green file red.
 */
afterAll(async () => {
  try {
    const { dbPool } = await import("@/db");
    await dbPool().end();
  } catch {
    // Already closed, or the file never touched the database.
  }
});
