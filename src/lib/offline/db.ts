import Dexie, { type EntityTable } from "dexie";

export type OutboxKind = "create_order" | "send_round";
export type OutboxStatus = "pending" | "syncing" | "failed" | "paused";

export interface OutboxItem {
  id: string;
  /** Strictly increasing sequence number for deterministic FIFO replay. */
  seq: number;
  kind: OutboxKind;
  /** Stable client-generated UUIDv4 order ID linking parent create & child send-round mutations. */
  orderId: string;
  endpoint: string;
  method: "POST";
  /** Stable UUIDv4 sent as `Idempotency-Key` across retries so replay dedupes cleanly on 200. */
  idempotencyKey: string;
  payload: Record<string, unknown>;
  label: string;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
  lastStatusCode: number | null;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface CachedSnapshotRow {
  key: "menu" | "tables";
  data: unknown;
  updatedAt: number;
}

export class PosOfflineDb extends Dexie {
  cachedSnapshots!: EntityTable<CachedSnapshotRow, "key">;
  outbox!: EntityTable<OutboxItem, "id">;

  constructor(name = "spice-route-pos-offline") {
    super(name);
    this.version(1).stores({
      cachedSnapshots: "key",
      outbox: "id, seq, orderId, status, createdAt, [orderId+seq]",
    });
  }
}

let singletonDb: PosOfflineDb | null = null;

/** Returns the browser IndexedDB-backed Dexie singleton, or `null` during SSR. */
export function getOfflineDb(): PosOfflineDb | null {
  if (typeof indexedDB === "undefined") return null;
  if (!singletonDb) {
    singletonDb = new PosOfflineDb();
  }
  return singletonDb;
}

export async function saveCachedMenuSnapshot<T>(
  data: T,
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<void> {
  if (!db) return;
  try {
    await db.cachedSnapshots.put({ key: "menu", data, updatedAt: Date.now() });
  } catch {
    // Ignore quota or private-mode IndexedDB errors
  }
}

export async function loadCachedMenuSnapshot<T>(
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<T | null> {
  if (!db) return null;
  try {
    const row = await db.cachedSnapshots.get("menu");
    return row ? (row.data as T) : null;
  } catch {
    return null;
  }
}

export async function saveCachedTablesSnapshot<T>(
  data: T,
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<void> {
  if (!db) return;
  try {
    await db.cachedSnapshots.put({ key: "tables", data, updatedAt: Date.now() });
  } catch {
    // Ignore quota or private-mode IndexedDB errors
  }
}

export async function loadCachedTablesSnapshot<T>(
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<T | null> {
  if (!db) return null;
  try {
    const row = await db.cachedSnapshots.get("tables");
    return row ? (row.data as T) : null;
  } catch {
    return null;
  }
}
