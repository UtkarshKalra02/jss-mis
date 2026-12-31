import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";

import { env } from "@/lib/env";

import * as schema from "./schema";

/**
 * Database connection.
 *
 * Driver choice is load-bearing, so it is worth understanding before changing it.
 *
 * Neon offers two Drizzle adapters:
 *   - `neon-http`  — one HTTP request per query. Lowest latency for single
 *                    queries, but it CANNOT do interactive transactions.
 *   - `neon-serverless` — a WebSocket-backed Pool that behaves like real
 *                    node-postgres, and CAN do transactions.
 *
 * We need `neon-serverless`. The audit wrapper (src/db/audit.ts) writes the
 * mutation and its audit_log row inside one transaction, so a write can never
 * land without its audit trail. Non-negotiable 3 is only actually enforceable
 * with real transactions. Switching to neon-http would silently break it.
 *
 * `casing: "snake_case"` lets the TypeScript schema use camelCase identifiers
 * while Postgres gets the snake_case column names the spec asks for. This must
 * stay in sync with the same setting in drizzle.config.ts.
 */
/*
 * Node 22 and later ship a global WebSocket, so the `ws` package is only a
 * fallback for older runtimes. Preferring the built-in is not a micro
 * optimisation — it works around a real failure in production builds:
 *
 * `ws` has an OPTIONAL native dependency, `bufferutil`, which is not installed
 * here. At runtime in plain Node its `require('bufferutil')` throws, `ws`
 * catches it and uses its pure-JS masking. But a BUNDLER resolves that require
 * to an empty stub rather than letting it throw, so the try block succeeds and
 * `ws` installs a mask function that calls `bufferUtil.mask(...)` — which is
 * undefined.
 *
 * The result is `TypeError: b.mask is not a function`, and only for WebSocket
 * frames of 48 bytes or more, since `ws` uses its own implementation below that
 * threshold. Small queries succeed and larger ones fail, which makes it look
 * like a database problem rather than a bundling one.
 *
 * `serverExternalPackages: ["ws"]` in next.config.ts keeps `ws` out of the
 * bundle so the fallback path is safe too, on the older runtimes that need it.
 */
neonConfig.webSocketConstructor = globalThis.WebSocket ?? ws;

const pool = new Pool({ connectionString: env.DATABASE_URL });

export const db = drizzle(pool, { schema, casing: "snake_case" });

export type Db = typeof db;

/**
 * Hands this module's pool back so a caller can close it.
 *
 * FOR THE TEST RUN, not for the app — Next keeps one pool for the life of the
 * server process and closing it would be wrong there.
 *
 * Vitest gives each test FILE its own module graph, so each file constructs its
 * own Pool here. Nothing closed them, so a full run left one pool per file open
 * against Neon with its WebSockets still held. At 76 files the run was green; at
 * 81 it exhausted the connection limit and 184 queries came back "Received
 * network error or non-101 status code" — a failed WebSocket upgrade, which
 * reads like a network fault rather than the resource leak it is. The files that
 * ran after the limit was hit failed in 35ms, instantly, having passed in
 * isolation moments before.
 *
 * `tests/setup.ts` closes it after each file. Exported rather than closed here
 * because this module must not know it is under test.
 */
export function dbPool() {
  return pool;
}
