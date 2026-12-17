import { sql } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { sequences } from "./schema";
import type * as schema from "./schema";

type SchemaDb = BetterSQLite3Database<typeof schema>;
type DbOrTx = SchemaDb | Parameters<Parameters<SchemaDb["transaction"]>[0]>[0];

/**
 * Atomically allocates and returns the next integer for a named sequence key.
 * Must run synchronously inside better-sqlite3 / Drizzle `.transaction((tx) => ...)`.
 */
export function nextSequence(tx: DbOrTx, key: string, startAt = 1): number {
  const [row] = tx
    .insert(sequences)
    .values({ key, value: startAt })
    .onConflictDoUpdate({
      target: sequences.key,
      set: { value: sql`${sequences.value} + 1` },
    })
    .returning({ value: sequences.value })
    .all();

  if (!row) {
    throw new Error(`Failed to allocate sequence "${key}"`);
  }
  return row.value;
}
