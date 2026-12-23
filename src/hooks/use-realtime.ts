"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/lib/session";

export type RealtimeStatus = "idle" | "connecting" | "connected" | "reconnecting";

const RECONNECT_QUERY_KEYS = [
  ["kitchen", "tickets"],
  ["orders", "open"],
  ["tables"],
  ["bills"],
  ["printers"],
  ["settings"],
  ["menu"],
  ["stock"],
  ["qr"],
  ["staff"],
  ["reservations"],
  ["customers"],
  ["expenses"],
  ["shift", "current"],
  ["notifications"],
  ["delivery"],
  ["system", "health"],
  ["reports", "overview"],
] as const;

/**
 * Maintains a LAN SSE connection (`GET /api/events`) while authenticated.
 * Invalidates affected TanStack Query keys on live events and performs a full
 * state refetch across active keys whenever the connection drops and reconnects.
 */
export function useRealtime(): { status: RealtimeStatus } {
  const session = useSession();
  const queryClient = useQueryClient();
  const enabled = Boolean(session && !session.locked);
  const [connStatus, setConnStatus] = useState<RealtimeStatus>("connecting");
  const wasDisconnectedRef = useRef(false);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof EventSource === "undefined") {
      wasDisconnectedRef.current = false;
      return;
    }

    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const invalidateAll = () => {
      for (const queryKey of RECONNECT_QUERY_KEYS) {
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
    };

    const invalidate = (...keys: ReadonlyArray<readonly string[]>) => {
      for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
    };

    const connect = () => {
      if (disposed) return;

      const source = new EventSource("/api/events");
      es = source;

      const handleConnected = () => {
        if (disposed) return;
        const needsRefetch = wasDisconnectedRef.current;
        wasDisconnectedRef.current = false;
        setConnStatus("connected");
        if (needsRefetch) {
          invalidateAll();
        }
      };

      source.addEventListener("connected", handleConnected);
      source.onopen = () => {
        if (disposed) return;
        setConnStatus("connected");
      };

      source.addEventListener("kitchen.ticket.created", () => {
        invalidate(["kitchen", "tickets"], ["orders", "open"], ["reports", "overview"]);
      });
      source.addEventListener("kitchen.ticket.updated", () => {
        invalidate(["kitchen", "tickets"], ["reports", "overview"]);
      });
      source.addEventListener("order.created", () => {
        invalidate(["orders", "open"], ["kitchen", "tickets"], ["tables"], ["bills"], ["reports", "overview"]);
      });
      source.addEventListener("order.updated", () => {
        invalidate(["orders", "open"], ["kitchen", "tickets"], ["bills"]);
      });
      source.addEventListener("order.paid", () => {
        invalidate(["orders", "open"], ["bills"], ["tables"], ["shift", "current"], ["customers", "credit"], ["reports", "overview"]);
      });
      source.addEventListener("order.cancelled", () => {
        invalidate(["orders", "open"], ["kitchen", "tickets"], ["bills"], ["tables"], ["reports", "overview"]);
      });
      source.addEventListener("table.updated", () => {
        invalidate(["tables"], ["orders", "open"]);
      });
      source.addEventListener("printer.updated", () => {
        invalidate(["printers"]);
      });
      source.addEventListener("settings.updated", () => {
        invalidate(["settings"], ["staff"]);
      });
      source.addEventListener("staff.updated", () => {
        invalidate(["staff"]);
      });
      source.addEventListener("stock.updated", () => {
        invalidate(["stock"], ["menu"]);
      });
      source.addEventListener("menu.updated", () => {
        invalidate(["menu"], ["qr"]);
      });
      source.addEventListener("shift.updated", () => {
        invalidate(["shift", "current"], ["reports", "overview"]);
      });
      source.addEventListener("expense.updated", () => {
        invalidate(["expenses"], ["reports", "overview"]);
      });
      source.addEventListener("reservation.updated", () => {
        invalidate(["reservations"], ["tables"]);
      });
      source.addEventListener("customer.updated", () => {
        invalidate(["customers"]);
      });
      source.addEventListener("delivery.updated", () => {
        invalidate(["delivery"], ["orders", "open"], ["bills"], ["reports", "overview"]);
      });
      source.addEventListener("notification.created", () => {
        invalidate(["notifications"]);
      });
      source.addEventListener("notification.updated", () => {
        invalidate(["notifications"]);
      });
      source.addEventListener("system.restored", () => {
        invalidateAll();
      });
      source.addEventListener("qr.order.created", () => {
        invalidate(["qr"], ["kitchen", "tickets"], ["orders", "open"], ["tables"]);
      });
      source.addEventListener("qr.order.updated", () => {
        invalidate(["qr"], ["kitchen", "tickets"], ["orders", "open"], ["tables"]);
      });
      source.addEventListener("qr.request.created", () => {
        invalidate(["qr"]);
      });
      source.addEventListener("qr.request.updated", () => {
        invalidate(["qr"]);
      });
      source.addEventListener("qr.token.rotated", () => {
        invalidate(["tables"], ["qr"]);
      });

      source.onerror = () => {
        if (disposed) return;
        wasDisconnectedRef.current = true;
        setConnStatus("reconnecting");
        if (source.readyState === EventSource.CLOSED) {
          source.close();
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(connect, 3_000);
        }
      };
    };

    const handleOnline = () => {
      if (disposed) return;
      wasDisconnectedRef.current = true;
      invalidateAll();
      if (!es || es.readyState === EventSource.CLOSED) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        connect();
      }
    };

    connect();
    window.addEventListener("online", handleOnline);

    return () => {
      disposed = true;
      window.removeEventListener("online", handleOnline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [enabled, session?.branchId, session?.memberId, queryClient]);

  return { status: enabled ? connStatus : "idle" };
}

export function RealtimeBridge() {
  useRealtime();
  return null;
}
