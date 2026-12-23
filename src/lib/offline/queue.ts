import { ApiClientError } from "@/lib/api-client";
import { newId } from "@/lib/id";
import { getOfflineDb, type OutboxItem, type OutboxKind, type PosOfflineDb } from "./db";

const CREATE_ORDER_PATH = "/api/orders";
const SEND_ROUND_RE = /^\/api\/orders\/[^/?#]+\/send-round$/;
const MAX_BACKOFF_MS = 60_000;
const BASE_BACKOFF_MS = 1_500;

export class OfflineQueueForbiddenError extends Error {
  readonly code = "OFFLINE_MUTATION_FORBIDDEN";

  constructor(endpoint: string) {
    super(
      `Endpoint "${endpoint}" cannot be queued offline. Only order creation and kitchen send-round may queue locally; payments, refunds, voids, and shifts require a live server.`,
    );
    this.name = "OfflineQueueForbiddenError";
  }
}

/**
 * Narrow offline allowlist (Contract #8): ONLY `POST /api/orders` and
 * `POST /api/orders/[id]/send-round` are permitted in the Dexie outbox.
 */
export function isAllowedOfflineMutation(method: string, endpoint: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const clean = endpoint.split("?")[0] ?? "";
  return clean === CREATE_ORDER_PATH || SEND_ROUND_RE.test(clean);
}

export function assertQueueableMutation(method: string, endpoint: string): void {
  if (!isAllowedOfflineMutation(method, endpoint)) {
    throw new OfflineQueueForbiddenError(endpoint);
  }
}

/** Distinguishes connectivity/5xx failures (safe to queue) from 4xx business rejections (never queue). */
export function isLikelyNetworkError(err: unknown): boolean {
  if (err instanceof ApiClientError) {
    return err.status >= 500 || err.status === 0;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return true;
  }
  return err instanceof TypeError || (err instanceof Error && /network|fetch|offline|abort/i.test(err.message));
}

/* ------------------------------------------------------------ Reactive listeners */

const outboxListeners = new Set<() => void>();
const discardListeners = new Set<(orderId: string) => void>();

export function subscribeOutbox(listener: () => void): () => void {
  outboxListeners.add(listener);
  return () => {
    outboxListeners.delete(listener);
  };
}

export function subscribeOutboxDiscard(listener: (orderId: string) => void): () => void {
  discardListeners.add(listener);
  return () => {
    discardListeners.delete(listener);
  };
}

function notifyOutbox(): void {
  for (const listener of outboxListeners) {
    try {
      listener();
    } catch {
      // Isolate listener errors
    }
  }
}

function notifyOutboxDiscard(orderId: string): void {
  for (const listener of discardListeners) {
    try {
      listener(orderId);
    } catch {
      // Isolate listener errors
    }
  }
}

let lastSeq = 0;
function nextSeq(nowMs: number): number {
  const candidate = nowMs * 1000;
  lastSeq = candidate > lastSeq ? candidate : lastSeq + 1;
  return lastSeq;
}

/* ------------------------------------------------------------ Enqueue */

export interface EnqueueMutationInput {
  kind: OutboxKind;
  orderId: string;
  endpoint: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  label?: string;
}

export async function enqueueOrderMutation(
  input: EnqueueMutationInput,
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<OutboxItem> {
  assertQueueableMutation("POST", input.endpoint);

  if (!db) {
    throw new Error("Offline storage (IndexedDB) is not available in this environment");
  }

  const now = Date.now();
  const existingForOrder = await db.outbox.where("orderId").equals(input.orderId).toArray();
  const hasFailedParent = existingForOrder.some((item) => item.status === "failed");

  const item: OutboxItem = {
    id: newId(),
    seq: nextSeq(now),
    kind: input.kind,
    orderId: input.orderId,
    endpoint: input.endpoint,
    method: "POST",
    idempotencyKey: input.idempotencyKey?.trim() || newId(),
    payload: input.payload,
    label: input.label ?? (input.kind === "create_order" ? "Queued order" : "Queued kitchen round"),
    status: hasFailedParent ? "paused" : "pending",
    attempts: 0,
    lastError: hasFailedParent ? "Paused: earlier action for this order failed" : null,
    lastStatusCode: null,
    nextRetryAt: 0,
    createdAt: now,
    updatedAt: now,
  };

  await db.outbox.put(item);
  notifyOutbox();
  return item;
}

export async function enqueueOrderCreate(
  opts: {
    orderId?: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    label?: string;
  },
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<OutboxItem> {
  const orderId = opts.orderId?.trim() || newId();
  return enqueueOrderMutation(
    {
      kind: "create_order",
      orderId,
      endpoint: CREATE_ORDER_PATH,
      payload: { ...opts.payload, id: orderId },
      idempotencyKey: opts.idempotencyKey,
      label: opts.label ?? "New offline order",
    },
    db,
  );
}

export async function enqueueOrderSendRound(
  opts: {
    orderId: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    label?: string;
  },
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<OutboxItem> {
  const orderId = opts.orderId.trim();
  return enqueueOrderMutation(
    {
      kind: "send_round",
      orderId,
      endpoint: `/api/orders/${encodeURIComponent(orderId)}/send-round`,
      payload: opts.payload,
      idempotencyKey: opts.idempotencyKey,
      label: opts.label ?? "Additional kitchen round",
    },
    db,
  );
}

export async function listOutboxItems(
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<OutboxItem[]> {
  if (!db) return [];
  try {
    return await db.outbox.orderBy("seq").toArray();
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------ FIFO Replay */

export type OutboxFetcher = (
  input: string,
  init: {
    method: "POST";
    credentials: "same-origin";
    cache: "no-store";
    headers: Record<string, string>;
    body: string;
  },
) => Promise<Response>;

export interface SyncedOutboxEvent {
  id: string;
  orderId: string;
  kind: OutboxKind;
  status: number;
  deduped: boolean;
  data: unknown;
}

export interface FlushOutboxOptions {
  db?: PosOfflineDb | null;
  fetcher?: OutboxFetcher;
  now?: () => number;
  force?: boolean;
  onSynced?: (event: SyncedOutboxEvent) => void;
}

export interface FlushOutboxResult {
  synced: SyncedOutboxEvent[];
  failedCount: number;
  pausedCount: number;
  retriedCount: number;
  remainingCount: number;
}

const activeFlushes = new WeakMap<PosOfflineDb, Promise<FlushOutboxResult>>();

async function extractErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.clone().json()) as {
      error?: { message?: string; code?: string };
      message?: string;
    };
    return body?.error?.message ?? body?.message ?? `Server returned HTTP ${res.status}`;
  } catch {
    return `Server returned HTTP ${res.status}`;
  }
}

async function runFlush(db: PosOfflineDb, opts: FlushOutboxOptions): Promise<FlushOutboxResult> {
  const fetcher: OutboxFetcher = opts.fetcher ?? ((url, init) => fetch(url, init));
  const nowFn = opts.now ?? Date.now;
  const rows = await db.outbox.orderBy("seq").toArray();

  const synced: SyncedOutboxEvent[] = [];
  let failedCount = 0;
  let pausedCount = 0;
  let retriedCount = 0;

  const failedOrderIds = new Set<string>(
    rows.filter((r) => r.status === "failed").map((r) => r.orderId),
  );
  const deferredOrderIds = new Set<string>();

  for (const row of rows) {
    if (row.status === "failed") {
      failedOrderIds.add(row.orderId);
      failedCount++;
      continue;
    }

    // Contract #8: pause dependent child mutations when an earlier mutation for the same orderId failed
    if (failedOrderIds.has(row.orderId)) {
      if (row.status !== "paused") {
        await db.outbox.update(row.id, {
          status: "paused",
          lastError: "Paused: earlier action for this order failed",
          updatedAt: nowFn(),
        });
      }
      pausedCount++;
      continue;
    }

    if (deferredOrderIds.has(row.orderId)) {
      continue;
    }

    if (!opts.force && row.nextRetryAt > nowFn()) {
      deferredOrderIds.add(row.orderId);
      continue;
    }

    // Double-check allowlist defensively before transmitting
    if (!isAllowedOfflineMutation(row.method, row.endpoint)) {
      await db.outbox.update(row.id, {
        status: "failed",
        lastError: "Blocked: endpoint is not permitted in offline outbox",
        updatedAt: nowFn(),
      });
      failedOrderIds.add(row.orderId);
      failedCount++;
      continue;
    }

    await db.outbox.update(row.id, { status: "syncing", updatedAt: nowFn() });
    notifyOutbox();

    let res: Response | null = null;
    try {
      res = await fetcher(row.endpoint, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": row.idempotencyKey,
        },
        body: JSON.stringify(row.payload),
      });
    } catch (err) {
      const ts = nowFn();
      const backoff = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** row.attempts);
      await db.outbox.update(row.id, {
        status: "pending",
        attempts: row.attempts + 1,
        lastStatusCode: null,
        lastError: err instanceof Error ? err.message : "Network error while syncing",
        nextRetryAt: ts + backoff,
        updatedAt: ts,
      });
      deferredOrderIds.add(row.orderId);
      retriedCount++;
      // Server unreachable: pause remaining flushes until next online / retry tick
      break;
    }

    if (res.status === 200 || res.status === 201) {
      let data: unknown = null;
      try {
        const envelope = (await res.json()) as { data?: unknown };
        data = envelope?.data ?? envelope;
      } catch {
        data = null;
      }

      await db.outbox.delete(row.id);
      const event: SyncedOutboxEvent = {
        id: row.id,
        orderId: row.orderId,
        kind: row.kind,
        status: res.status,
        deduped: res.status === 200 || res.headers.get("x-idempotent-replay") === "true",
        data,
      };
      synced.push(event);
      opts.onSynced?.(event);
      continue;
    }

    if (res.status >= 400 && res.status < 500) {
      const ts = nowFn();
      const message = await extractErrorMessage(res);
      await db.outbox.update(row.id, {
        status: "failed",
        attempts: row.attempts + 1,
        lastStatusCode: res.status,
        lastError: message,
        updatedAt: ts,
      });
      failedOrderIds.add(row.orderId);
      failedCount++;

      // Immediately pause all subsequent mutations for this same orderId
      const siblings = await db.outbox.where("orderId").equals(row.orderId).toArray();
      for (const sib of siblings) {
        if (sib.id !== row.id && sib.seq > row.seq && sib.status !== "failed") {
          await db.outbox.update(sib.id, {
            status: "paused",
            lastError: "Paused: earlier action for this order failed",
            updatedAt: ts,
          });
        }
      }
      continue;
    }

    // 5xx: retry with exponential backoff and defer subsequent child mutations for this order
    const ts = nowFn();
    const message = await extractErrorMessage(res);
    const backoff = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** row.attempts);
    await db.outbox.update(row.id, {
      status: "pending",
      attempts: row.attempts + 1,
      lastStatusCode: res.status,
      lastError: message,
      nextRetryAt: ts + backoff,
      updatedAt: ts,
    });
    deferredOrderIds.add(row.orderId);
    retriedCount++;
  }

  const remaining = await db.outbox.count();
  notifyOutbox();

  return {
    synced,
    failedCount,
    pausedCount,
    retriedCount,
    remainingCount: remaining,
  };
}

export async function flushOutbox(opts: FlushOutboxOptions = {}): Promise<FlushOutboxResult> {
  const db = opts.db === undefined ? getOfflineDb() : opts.db;
  if (!db) {
    return { synced: [], failedCount: 0, pausedCount: 0, retriedCount: 0, remainingCount: 0 };
  }

  const inflight = activeFlushes.get(db);
  if (inflight) return inflight;

  const promise = runFlush(db, opts).finally(() => {
    activeFlushes.delete(db);
  });
  activeFlushes.set(db, promise);
  return promise;
}

/* ------------------------------------------------------------ Retry / Discard */

export async function retryOutboxItem(
  id: string,
  opts: FlushOutboxOptions = {},
): Promise<FlushOutboxResult> {
  const db = opts.db === undefined ? getOfflineDb() : opts.db;
  if (!db) {
    return { synced: [], failedCount: 0, pausedCount: 0, retriedCount: 0, remainingCount: 0 };
  }

  const target = await db.outbox.get(id);
  if (target) {
    const ts = (opts.now ?? Date.now)();
    const siblings = await db.outbox.where("orderId").equals(target.orderId).toArray();
    for (const row of siblings) {
      if (row.id === id || (row.seq > target.seq && row.status === "paused")) {
        await db.outbox.update(row.id, {
          status: "pending",
          lastError: null,
          nextRetryAt: 0,
          updatedAt: ts,
        });
      }
    }
    notifyOutbox();
  }

  return flushOutbox({ ...opts, db, force: true });
}

export async function discardOutboxItem(
  id: string,
  db: PosOfflineDb | null = getOfflineDb(),
): Promise<void> {
  if (!db) return;
  const target = await db.outbox.get(id);
  if (!target) return;

  let shouldNotifyDiscard = false;
  if (target.kind === "create_order") {
    // Discarding a failed parent order creation also discards its orphaned child send-round items
    const siblings = await db.outbox.where("orderId").equals(target.orderId).toArray();
    await db.outbox.bulkDelete(siblings.map((s) => s.id));
    shouldNotifyDiscard = true;
  } else {
    await db.outbox.delete(id);
    const remaining = await db.outbox.where("orderId").equals(target.orderId).toArray();
    const stillHasFailed = remaining.some((r) => r.status === "failed");
    if (!stillHasFailed) {
      const ts = Date.now();
      for (const r of remaining) {
        if (r.status === "paused") {
          await db.outbox.update(r.id, {
            status: "pending",
            lastError: null,
            nextRetryAt: 0,
            updatedAt: ts,
          });
        }
      }
    }
    if (remaining.length === 0) {
      shouldNotifyDiscard = true;
    }
  }

  notifyOutbox();
  if (shouldNotifyDiscard) {
    notifyOutboxDiscard(target.orderId);
  }
}
