"use client";

/* The POS end of the QR menu. Backed by SQLite + TanStack Query + LAN SSE (`GET /api/qr/orders`,
   `POST /api/qr/orders/[id]/decide`, `PATCH /api/qr/requests/[id]/done`, `POST /api/tables/[id]/rotate-qr`).
   Preserves the `useQr()` hook interface while eliminating in-memory polling & config pushing. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { playTicketSound } from "@/lib/sound";
import { toast } from "@/lib/toast";
import {
  orderId,
  qrItemCount,
  type QrMode,
  type QrOrder,
  type QrRequest,
} from "@/lib/qr-orders";

export interface QrPrefs {
  open: boolean;
  mode: QrMode;
  /** the restaurant's own web address once the POS is online, e.g. https://order.spiceroute.pk; empty = this computer on the Wi-Fi */
  address: string;
}

export interface RotatedTableToken {
  id: string;
  tableNo: string;
  qrToken: string;
  rotatedAt: number;
}

interface ServerQrSnapshot {
  orders: QrOrder[];
  requests: QrRequest[];
  lan: string | null;
  prefs: QrPrefs;
}

interface DecideQrResponse {
  order: QrOrder;
  already: boolean;
  tickets?: Array<{ id: string; ticketNo: string }>;
  printWarnings?: string[];
}

interface QrState {
  orders: QrOrder[];
  requests: QrRequest[];
  waiting: QrOrder[];
  openRequests: QrRequest[];
  /** the address the code points at */
  link: string;
  /** true while the code points at this computer's Wi-Fi address (phones must be on the same Wi-Fi) */
  onWifi: boolean;
  /** "loading" until the first query answers; "offline" when the order server can't be reached */
  status: "loading" | "online" | "offline";
  prefs: QrPrefs;
  setPrefs: (p: Partial<QrPrefs>) => Promise<boolean>;
  accept: (o: QrOrder) => Promise<void>;
  decline: (o: QrOrder, reason: string) => Promise<void>;
  done: (r: QrRequest) => Promise<void>;
  rotateTableToken: (tableIdOrNo: string) => Promise<RotatedTableToken | null>;
}

const Ctx = createContext<QrState | null>(null);
const DEFAULT_PREFS: QrPrefs = { open: true, mode: "check", address: "" };
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const noSubscribe = () => () => {};

export function QrProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const session = useSession();
  const enabled = Boolean(session && !session.locked);

  const queryKey = useMemo(() => ["qr", session?.branchId ?? "default"] as const, [session?.branchId]);
  const origin = useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");

  const [optimisticPrefs, setOptimisticPrefs] = useState<QrPrefs | null>(null);
  const seenOrders = useRef<Set<string> | null>(null);
  const seenCalls = useRef<Set<string> | null>(null);
  const deciding = useRef(new Set<string>());
  const pathRef = useRef(pathname);

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  const query = useQuery({
    queryKey,
    queryFn: () => apiGet<ServerQrSnapshot>("/api/qr/orders"),
    enabled,
    staleTime: 5_000,
    refetchInterval: 20_000,
  });

  const serverPrefs = query.data?.prefs ?? DEFAULT_PREFS;
  const prefs = optimisticPrefs ?? serverPrefs;
  const prefsRef = useRef(prefs);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  const status: QrState["status"] = !enabled
    ? "loading"
    : query.isError
      ? "offline"
      : query.isSuccess
        ? "online"
        : "loading";

  // Chime & notify staff when genuinely new guest orders or table calls arrive
  useEffect(() => {
    const data = query.data;
    if (!data) return;

    if (seenOrders.current === null || seenCalls.current === null) {
      seenOrders.current = new Set(data.orders.map((o) => o.id));
      seenCalls.current = new Set(data.requests.map((r) => r.id));
      return;
    }

    const freshOrders = data.orders.filter(
      (o) => !seenOrders.current!.has(o.id) && (o.status === "waiting" || o.status === "accepted"),
    );
    const freshCalls = data.requests.filter((r) => !r.done && !seenCalls.current!.has(r.id));

    seenOrders.current = new Set(data.orders.map((o) => o.id));
    seenCalls.current = new Set(data.requests.map((r) => r.id));

    if (freshOrders.length === 0 && freshCalls.length === 0) return;

    const sound = getSettings().ticketSound;
    playTicketSound(sound === "off" ? "chime" : sound);

    const away = pathRef.current !== "/waiter";
    if (!away) return;

    for (const o of freshOrders) {
      const title =
        o.status === "accepted"
          ? `QR order auto-sent from Table ${o.table}`
          : `New order from Table ${o.table}`;
      toast(title, {
        id: `qr-${o.id}`,
        description: `${qrItemCount(o.lines)} items · Rs ${o.total.toLocaleString("en-PK")}${o.waiter ? ` · for ${o.waiter.split(" ")[0]}` : ""}`,
        action: { label: "Open", onClick: () => router.push("/waiter") },
        duration: 12_000,
      });
    }

    for (const r of freshCalls) {
      toast(`Table ${r.table} ${r.kind === "waiter" ? "is calling a waiter" : "wants the bill"}`, {
        id: `qr-${r.id}`,
        description: r.waiter ? `${r.waiter.split(" ")[0]}'s table` : "From the QR menu",
        action: { label: "Open", onClick: () => router.push("/waiter") },
        duration: 12_000,
      });
    }
  }, [query.data, router]);

  const setPrefs = useCallback(
    async (patch: Partial<QrPrefs>): Promise<boolean> => {
      const prev = prefsRef.current;
      const next: QrPrefs = { ...prev, ...patch };
      prefsRef.current = next;
      setOptimisticPrefs(next);

      try {
        await apiPatch("/api/settings", {
          prefs: {
            qrOpen: next.open,
            qrMode: next.mode,
            qrAddress: next.address,
          },
        });
        setOptimisticPrefs(null);
        void queryClient.invalidateQueries({ queryKey: ["qr"] });
        void queryClient.invalidateQueries({ queryKey: ["settings"] });
        return true;
      } catch (err) {
        prefsRef.current = prev;
        setOptimisticPrefs(null);
        const msg =
          err instanceof ApiClientError
            ? err.message
            : "Could not save QR menu settings";
        toast.error("QR settings not saved", { description: msg });
        return false;
      }
    },
    [queryClient],
  );

  const accept = useCallback(
    async (o: QrOrder) => {
      if (deciding.current.has(o.id)) return;
      deciding.current.add(o.id);
      try {
        const res = await apiPost<DecideQrResponse>(
          `/api/qr/orders/${encodeURIComponent(o.id)}/decide`,
          { status: "accepted" },
        );

        void queryClient.invalidateQueries({ queryKey: ["qr"] });
        void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
        void queryClient.invalidateQueries({ queryKey: ["tables"] });

        if (res.already) return;

        const ticketLabel = res.order.ticket ?? res.tickets?.[0]?.ticketNo ?? "";
        toast.success(
          `Order ${orderId(o.no, getSettings().orderPrefix)} sent to the kitchen`,
          {
            description: `Table ${o.table}${ticketLabel ? ` · ticket ${ticketLabel}` : ""} · added to the table's bill`,
          },
        );

        const warnings = res.printWarnings ?? [];
        const createdTickets = res.tickets ?? [];
        if (warnings.length > 0) {
          const retryAll = async () => {
            const fails: string[] = [];
            for (const tk of createdTickets) {
              try {
                const pr = await apiPost<{ ok: boolean; error?: string }>(
                  `/api/kitchen/tickets/${encodeURIComponent(tk.id)}/print`,
                  {},
                );
                if (!pr.ok) fails.push(pr.error ?? `KOT ${tk.ticketNo} failed`);
              } catch {
                fails.push(`KOT ${tk.ticketNo} failed`);
              }
            }
            if (fails.length) {
              toast.error("Kitchen reprint failed", {
                description: fails.join(" · "),
                action: { label: "Retry", onClick: () => void retryAll() },
              });
            } else {
              toast.success("Kitchen tickets reprinted");
            }
          };

          toast.error("Kitchen print failed (order accepted & saved)", {
            description: warnings.join(" · "),
            action: createdTickets.length
              ? { label: "Retry", onClick: () => void retryAll() }
              : undefined,
          });
        }
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.message
            : "Could not reach the menu server. Check the connection and try again.";
        toast.error("Could not accept guest order", { description: msg });
      } finally {
        deciding.current.delete(o.id);
      }
    },
    [queryClient],
  );

  const decline = useCallback(
    async (o: QrOrder, reason: string) => {
      try {
        await apiPost<DecideQrResponse>(
          `/api/qr/orders/${encodeURIComponent(o.id)}/decide`,
          { status: "declined", reason },
        );
        void queryClient.invalidateQueries({ queryKey: ["qr"] });
        toast(`Order ${orderId(o.no, getSettings().orderPrefix)} declined`, {
          description: `Table ${o.table} sees: ${reason}`,
        });
      } catch (err) {
        const msg =
          err instanceof ApiClientError ? err.message : "Could not reach the menu server";
        toast.error("Could not decline order", { description: msg });
      }
    },
    [queryClient],
  );

  const done = useCallback(
    async (r: QrRequest) => {
      queryClient.setQueryData<ServerQrSnapshot>(queryKey, (prev) =>
        prev
          ? {
              ...prev,
              requests: prev.requests.map((x) => (x.id === r.id ? { ...x, done: true } : x)),
            }
          : prev,
      );
      try {
        await apiPatch(`/api/qr/requests/${encodeURIComponent(r.id)}/done`, {});
        void queryClient.invalidateQueries({ queryKey: ["qr"] });
      } catch (err) {
        void queryClient.invalidateQueries({ queryKey: ["qr"] });
        const msg =
          err instanceof ApiClientError ? err.message : "Could not mark table call done";
        toast.error(msg);
      }
    },
    [queryClient, queryKey],
  );

  const rotateTableToken = useCallback(
    async (tableIdOrNo: string): Promise<RotatedTableToken | null> => {
      try {
        const rotated = await apiPost<RotatedTableToken>(
          `/api/tables/${encodeURIComponent(tableIdOrNo)}/rotate-qr`,
          {},
        );
        void queryClient.invalidateQueries({ queryKey: ["tables"] });
        void queryClient.invalidateQueries({ queryKey: ["qr"] });
        return rotated;
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.message
            : "Could not rotate table QR token";
        toast.error("Could not rotate QR token", { description: msg });
        return null;
      }
    },
    [queryClient],
  );

  const host = origin ? new URL(origin).hostname : "";
  const lan = query.data?.lan ?? null;
  const wifi = Boolean(host && LOCAL.test(host) && lan);
  const own = useMemo(() => {
    const raw = prefs.address.trim();
    if (!raw) return "";
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.origin &&
        parsed.origin !== "null"
      ) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed stored address so QR falls back to LAN/origin
    }
    return "";
  }, [prefs.address]);
  const base = own || (wifi ? lan! : origin);
  const link = base ? `${base}/m` : "";
  const onWifi = !own && /^http:\/\/(\d+\.){3}\d+/.test(base);

  const value = useMemo<QrState>(() => {
    const orders = [...(query.data?.orders ?? [])].sort((a, b) => b.createdAt - a.createdAt);
    const requests = [...(query.data?.requests ?? [])].sort((a, b) => a.createdAt - b.createdAt);
    return {
      orders,
      requests,
      waiting: orders.filter((o) => o.status === "waiting").reverse(),
      openRequests: requests.filter((r) => !r.done),
      link,
      onWifi,
      status,
      prefs,
      setPrefs,
      accept,
      decline,
      done,
      rotateTableToken,
    };
  }, [query.data, link, onWifi, status, prefs, setPrefs, accept, decline, done, rotateTableToken]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useQr() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useQr must be used inside <QrProvider>");
  return ctx;
}
