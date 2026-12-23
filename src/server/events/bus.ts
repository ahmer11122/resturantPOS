import type { KdsStation } from "@/lib/permissions";

export type PosEventType =
  | "kitchen.ticket.created"
  | "kitchen.ticket.updated"
  | "order.created"
  | "order.updated"
  | "order.paid"
  | "order.cancelled"
  | "table.updated"
  | "printer.updated"
  | "settings.updated"
  | "menu.updated"
  | "stock.updated"
  | "shift.updated"
  | "expense.updated"
  | "reservation.updated"
  | "customer.updated"
  | "delivery.updated"
  | "notification.created"
  | "notification.updated"
  | "system.restored"
  | "qr.order.created"
  | "qr.order.updated"
  | "qr.request.created"
  | "qr.request.updated"
  | "qr.token.rotated"
  | "staff.updated";

export interface PosEvent<T extends Record<string, unknown> = Record<string, unknown>> {
  id: number;
  type: PosEventType;
  branchId: string;
  station: KdsStation | null;
  at: number;
  payload: T;
}

type Listener = (event: PosEvent) => void;

export class PosEventBus {
  private readonly listeners = new Map<string, Set<Listener>>();
  private seq = 0;

  subscribe(branchId: string, listener: Listener): () => void {
    let bucket = this.listeners.get(branchId);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(branchId, bucket);
    }
    bucket.add(listener);

    return () => {
      const current = this.listeners.get(branchId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(branchId);
      }
    };
  }

  publish<T extends Record<string, unknown>>(
    branchId: string,
    type: PosEventType,
    payload: T,
    opts?: { station?: KdsStation | null },
  ): PosEvent<T> {
    const event: PosEvent<T> = {
      id: ++this.seq,
      type,
      branchId,
      station: opts?.station ?? null,
      at: Date.now(),
      payload,
    };

    const bucket = this.listeners.get(branchId);
    if (bucket && bucket.size > 0) {
      for (const listener of [...bucket]) {
        try {
          listener(event);
        } catch {
          // Isolate broken/closed streams so other LAN terminals keep receiving events
        }
      }
    }

    return event;
  }

  listenerCount(branchId?: string): number {
    if (branchId) return this.listeners.get(branchId)?.size ?? 0;
    let total = 0;
    for (const bucket of this.listeners.values()) total += bucket.size;
    return total;
  }
}

declare global {
  var __posEventBus: PosEventBus | undefined;
}

export function getPosEventBus(): PosEventBus {
  if (!globalThis.__posEventBus) {
    globalThis.__posEventBus = new PosEventBus();
  }
  return globalThis.__posEventBus;
}

export function publishPosEvent<T extends Record<string, unknown>>(
  branchId: string,
  type: PosEventType,
  payload: T,
  opts?: { station?: KdsStation | null },
): PosEvent<T> {
  return getPosEventBus().publish(branchId, type, payload, opts);
}
