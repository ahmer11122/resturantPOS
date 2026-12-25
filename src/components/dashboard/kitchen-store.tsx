"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import type { KitchenItem, ServiceType, Station, TicketStatus } from "@/lib/pos-data";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/use-settings";
import { toast } from "@/lib/toast";

const SERVED_HISTORY = 12;
const UNDO_WINDOW_MS = 30_000;

export interface AllDayCount {
  name: string;
  station: Station;
  qty: number;
}

interface ServerTicketDto {
  id: string;
  branchId: string;
  orderId: string;
  ticketNo: string;
  kind: "kot" | "void_kot";
  station: Station;
  sourceLabel: string;
  serviceType: "dine-in" | "takeaway" | "delivery" | "foodpanda";
  roundNo: number;
  status: "new" | "preparing" | "ready" | "handed" | "served";
  items: Array<{
    qty: number;
    name: string;
    station: Station;
    detail?: string;
    note?: string;
    done?: boolean;
  }>;
  startedAt: number;
  preparingAt?: number | null;
  readyAt: number | null;
  handedAt?: number | null;
  servedAt: number | null;
  claimedById?: string | null;
  claimedByName?: string | null;
  claimedAt?: number | null;
  orderTotal?: number;
}

interface ServerKitchenBoardDto {
  tickets: ServerTicketDto[];
  served: ServerTicketDto[];
  allDayCounts: AllDayCount[];
  avgPrepSec?: number | null;
  completedPrepCount?: number;
  lockedStation: Station | null;
  role: string;
  serverNow: number;
}

interface StoredTicket {
  id: string;
  localKey?: string;
  serverId?: string;
  ticketNo?: string;
  kind?: "kot" | "void_kot";
  station?: Station;
  orderId?: string;
  source: string;
  type: ServiceType;
  items: KitchenItem[];
  status: TicketStatus;
  /** tick (seconds relative to mount) when the ticket arrived; negative for older tickets */
  startedAt: number;
  /** tick when the cook pressed Start cooking; unset while the ticket is new */
  cookStartedAt?: number;
  readyAt?: number;
  /** dine-in only: false while the kitchen still holds a cooked ticket, true once it has been sent to the waiter */
  handed?: boolean;
  /** server-persisted waiter pickup claim */
  claimedById?: string | null;
  claimedByName?: string | null;
  claimedAt?: number | null;
  /** authoritative server order total (PKR integer) */
  orderTotal?: number;
}

export interface LiveTicket extends StoredTicket {
  /** seconds since the ticket arrived (frozen once it is ready) */
  elapsed: number;
  /** seconds since Start cooking (0 until then, frozen once ready) */
  cookSec: number;
  /** the ticket's clock as Settings › Kitchen starts it: from Start cooking, or from when it arrived */
  timerSec: number;
  /** seconds it has been waiting at the pass, for ready tickets */
  waitingSec: number;
  late: boolean;
}

export interface ServedTicket extends StoredTicket {
  prepSec: number;
  servedAt: number;
  servedAtMs?: number;
}

export interface NewTicket {
  /** a ticket joining mid-way, e.g. one the waiter accepted on another screen that is already cooking */
  status?: TicketStatus;
  handed?: boolean;
  id: string;
  localKey?: string;
  orderId?: string;
  source: string;
  type: ServiceType;
  items: KitchenItem[];
  kind?: "kot" | "void_kot";
  station?: Station;
}

export interface LastBumpedTicket {
  id: string;
  serverId?: string;
  ticketNo: string;
  bumpedAtMs: number;
}

interface KitchenState {
  tickets: LiveTicket[];
  lateTickets: LiveTicket[];
  served: ServedTicket[];
  allDayCounts: AllDayCount[];
  lockedStation: Station | null;
  lastBumped: LastBumpedTicket | null;
  /** Numeric fallback (0 when fewer than 3 completed kot tickets) kept for legacy overview consumers */
  avgPrepSec: number;
  /** Real avg prep time in seconds from completed kot tickets (excluding void_kot), or null when < 3 samples */
  realAvgPrepSec: number | null;
  completedPrepCount: number;
  /** id + tick of the most recent arrival, for chimes and highlights */
  lastArrival: { id: string; at: number } | null;
  now: number;
  /** Settings › Kitchen: a ticket is late after this many seconds, and turns amber after warnSec */
  lateSec: number;
  warnSec: number;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  advance: (id: string) => void;
  toggleItem: (id: string, itemIndex: number) => void;
  recall: (id: string) => void;
  undoBump: (id?: string) => Promise<boolean>;
  claimTicket: (id: string, release?: boolean) => Promise<boolean>;
  reprintTicket: (id: string) => Promise<void>;
  addTicket: (t: NewTicket) => void;
  removeLocalTicket: (localKey: string) => void;
  /** move a ticket to a later stage because another screen did (never backwards) */
  syncStatus: (id: string, status: TicketStatus | "handed" | "served") => void;
  /** the kitchen's "Serve": a cooked dine-in ticket leaves the kitchen board and goes to the waiter; other tickets are served and cleared */
  handOver: (id: string) => void;
  /** the whole order was cancelled: every ticket of it (#1054, #1054-2, #1054-x1) leaves the screen */
  cancelOrder: (orderId: string) => void;
}

/** "#1054-2" → "#1054": the order a kitchen ticket belongs to. */
export const orderIdOf = (ticketId: string) => ticketId.split("-")[0];

const Ctx = createContext<KitchenState | null>(null);

function mapServiceType(t: ServerTicketDto["serviceType"]): ServiceType {
  return t === "foodpanda" ? "delivery" : t;
}

function buildDisplayId(ticket: ServerTicketDto, countsByNo: Map<string, number>): string {
  const duplicates = (countsByNo.get(ticket.ticketNo) ?? 0) > 1;
  if (!duplicates) return ticket.ticketNo;

  const suffix = ticket.station.slice(0, 3).toLowerCase();
  if (ticket.kind === "void_kot" && /-x\d+$/.test(ticket.ticketNo)) {
    return ticket.ticketNo.replace(/(-x\d+)$/, `-${suffix}$1`);
  }
  return `${ticket.ticketNo}-${ticket.station}`;
}

export function KitchenProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const settings = useSettings();
  const lateSec = settings.kdsTarget * 60;
  const warnSec = Math.min(settings.kdsWarn, settings.kdsTarget) * 60;
  const fromArrival = settings.timerStartsOn === "arrive";

  const canReadKitchen = Boolean(
    session && !session.locked && session.member?.role !== "rider",
  );

  // Local fallback/optimistic queue for offline or unauthenticated states
  const [localList, setLocalList] = useState<StoredTicket[]>([]);
  const [localServed, setLocalServed] = useState<ServedTicket[]>([]);
  const [lastArrival, setLastArrival] = useState<KitchenState["lastArrival"]>(null);
  const [lastBumped, setLastBumped] = useState<LastBumpedTicket | null>(null);

  // Relative tick counter (keeps SSR and client initial render deterministic)
  const [clockState, setClockState] = useState<{ mountMs: number; secs: number }>({ mountMs: 0, secs: 0 });
  const secs = clockState.secs;
  const secsRef = useRef(0);
  const [cookStartByServerId, setCookStartByServerId] = useState<Record<string, number>>({});
  const seenServerIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      const nextSecs = Math.floor((Date.now() - start) / 1000);
      secsRef.current = nextSecs;
      setClockState({ mountMs: start, secs: nextSecs });
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Auto-clear the 30-second Undo Bump banner once expired
  useEffect(() => {
    if (!lastBumped) return;
    const remaining = Math.max(0, UNDO_WINDOW_MS - (Date.now() - lastBumped.bumpedAtMs));
    const timer = setTimeout(() => setLastBumped(null), remaining);
    return () => clearTimeout(timer);
  }, [lastBumped]);

  const boardQuery = useQuery({
    queryKey: ["kitchen", "tickets", session?.branchId ?? "default"],
    queryFn: () => apiGet<ServerKitchenBoardDto>("/api/kitchen/tickets"),
    enabled: canReadKitchen,
    staleTime: 5_000,
    refetchInterval: 30_000,
  });

  const serverMapped = useMemo(() => {
    const data = boardQuery.data;
    if (!data) return null;

    const baseMs = clockState.mountMs || data.serverNow;
    const toTick = (epochMs: number) => Math.round((epochMs - baseMs) / 1000);

    const activeNoCounts = new Map<string, number>();
    for (const t of data.tickets) {
      activeNoCounts.set(t.ticketNo, (activeNoCounts.get(t.ticketNo) ?? 0) + 1);
    }

    const active: StoredTicket[] = data.tickets.map((row) => {
      const displayId = buildDisplayId(row, activeNoCounts);
      const isHanded = row.status === "handed";
      const uiStatus: TicketStatus =
        row.status === "handed" || row.status === "ready"
          ? "ready"
          : row.status === "preparing"
            ? "preparing"
            : "new";

      const startedTick = toTick(row.startedAt);
      const serverCookTick = row.preparingAt != null ? toTick(row.preparingAt) : undefined;
      let cookTick = serverCookTick ?? cookStartByServerId[row.id];
      if (uiStatus !== "new" && cookTick === undefined) {
        cookTick = startedTick;
      }
      const readyTick = row.readyAt != null ? toTick(row.readyAt) : undefined;

      return {
        id: displayId,
        serverId: row.id,
        ticketNo: row.ticketNo,
        kind: row.kind,
        station: row.station,
        orderId: row.orderId,
        source: row.sourceLabel,
        type: mapServiceType(row.serviceType),
        items: row.items.map((i) => ({
          qty: i.qty,
          name: i.name,
          station: i.station,
          detail: i.detail,
          note: i.note,
          done: Boolean(i.done),
        })),
        status: uiStatus,
        handed: row.serviceType === "dine-in" ? isHanded : undefined,
        startedAt: startedTick,
        cookStartedAt: uiStatus === "new" ? undefined : cookTick,
        readyAt: readyTick,
        claimedById: row.claimedById ?? null,
        claimedByName: row.claimedByName ?? null,
        claimedAt: row.claimedAt ?? null,
        orderTotal: row.orderTotal,
      };
    });

    const servedNoCounts = new Map<string, number>();
    for (const t of data.served) {
      servedNoCounts.set(t.ticketNo, (servedNoCounts.get(t.ticketNo) ?? 0) + 1);
    }

    const servedItems: ServedTicket[] = data.served.slice(0, SERVED_HISTORY).map((row) => {
      const startedTick = toTick(row.startedAt);
      const readyTick = row.readyAt != null ? toTick(row.readyAt) : toTick(row.servedAt ?? row.startedAt);
      const servedTick = toTick(row.servedAt ?? row.readyAt ?? row.startedAt);
      return {
        id: buildDisplayId(row, servedNoCounts),
        serverId: row.id,
        ticketNo: row.ticketNo,
        kind: row.kind,
        station: row.station,
        orderId: row.orderId,
        source: row.sourceLabel,
        type: mapServiceType(row.serviceType),
        items: row.items.map((i) => ({ ...i, done: true })),
        status: "ready",
        startedAt: startedTick,
        cookStartedAt: startedTick,
        readyAt: readyTick,
        prepSec: Math.max(0, readyTick - startedTick),
        servedAt: servedTick,
        servedAtMs: row.servedAt ?? undefined,
        claimedById: row.claimedById ?? null,
        claimedByName: row.claimedByName ?? null,
        claimedAt: row.claimedAt ?? null,
        orderTotal: row.orderTotal,
      };
    });

    return {
      active,
      served: servedItems,
      allDayCounts: data.allDayCounts,
      avgPrepSec: data.avgPrepSec ?? null,
      completedPrepCount: data.completedPrepCount ?? 0,
      lockedStation: data.lockedStation,
    };
  }, [boardQuery.data, clockState.mountMs, cookStartByServerId]);

  // Detect genuinely newly arrived server tickets so KDS chime & toast fire live on SSE
  useEffect(() => {
    if (!serverMapped) return;
    const active = serverMapped.active;
    if (seenServerIdsRef.current === null) {
      seenServerIdsRef.current = new Set(active.map((t) => t.serverId ?? t.id));
      return;
    }
    const newlyArrived = active.filter((t) => !seenServerIdsRef.current!.has(t.serverId ?? t.id));
    for (const t of active) {
      seenServerIdsRef.current.add(t.serverId ?? t.id);
    }
    if (newlyArrived.length > 0) {
      const latest = newlyArrived[newlyArrived.length - 1]!;
      setLastArrival({ id: latest.id, at: secsRef.current });
    }
  }, [serverMapped]);

  const activeList = useMemo(() => {
    if (!serverMapped) return localList;
    const serverNos = new Set(serverMapped.active.map((t) => t.ticketNo ?? t.id));
    const serverOrderIds = new Set(
      serverMapped.active.map((t) => t.orderId).filter((x): x is string => Boolean(x)),
    );
    // Drop optimistic local entries once the server board reflects the same ticket number or orderId
    const pendingLocal = localList.filter(
      (t) =>
        !serverNos.has(t.ticketNo ?? t.id) &&
        !(t.orderId && serverOrderIds.has(t.orderId)),
    );
    return [...serverMapped.active, ...pendingLocal];
  }, [serverMapped, localList]);

  const served = serverMapped ? serverMapped.served : localServed;

  const invalidateKitchen = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
  }, [queryClient]);

  const addTicket = useCallback((t: NewTicket) => {
    const at = secsRef.current;
    const status = t.status ?? "new";
    setLocalList((l) =>
      l.some((x) => (t.localKey && x.localKey === t.localKey) || x.id === t.id)
        ? l
        : [
            ...l,
            {
              ...t,
              localKey: t.localKey,
              orderId: t.orderId,
              ticketNo: t.id,
              kind: t.kind ?? (/-x\d+$/.test(t.id) ? "void_kot" : "kot"),
              items: t.items.map((i) => ({ ...i, done: status === "ready" })),
              status,
              handed: t.type === "dine-in" ? (t.handed ?? false) : undefined,
              startedAt: at,
              cookStartedAt: status === "new" ? undefined : at,
              readyAt: status === "ready" ? at : undefined,
            },
          ],
    );
    setLastArrival({ id: t.id, at });
  }, []);

  const removeLocalTicket = useCallback((localKey: string) => {
    setLocalList((l) => l.filter((x) => x.localKey !== localKey));
  }, []);

  const syncStatus = useCallback(
    (id: string, status: TicketStatus | "handed" | "served") => {
      const target = activeList.find((x) => x.id === id || x.serverId === id);
      if (target?.serverId) {
        void apiPatch(`/api/kitchen/tickets/${encodeURIComponent(target.serverId)}`, { status })
          .then(() => invalidateKitchen())
          .catch((err) => {
            toast.error(
              err instanceof ApiClientError ? err.message : "Could not update ticket status",
            );
            invalidateKitchen();
          });
        return;
      }

      const now = secsRef.current;
      const rank = { new: 0, preparing: 1, ready: 2, handed: 3, served: 4 } as const;
      setLocalList((l) => {
        const t = l.find((x) => x.id === id);
        if (!t || rank[status] <= rank[t.status === "ready" && t.handed === true ? "handed" : t.status]) return l;
        if (status === "served") {
          setLocalServed((s) =>
            s.some((x) => x.id === id)
              ? s
              : [{ ...t, prepSec: (t.readyAt ?? now) - (t.cookStartedAt ?? t.startedAt), servedAt: now }, ...s].slice(
                  0,
                  SERVED_HISTORY,
                ),
          );
          return l.filter((x) => x.id !== id);
        }
        const cooked = status === "ready" || status === "handed";
        return l.map((x) =>
          x.id === id
            ? {
                ...x,
                status: cooked ? "ready" : status,
                handed: status === "handed" ? true : x.handed,
                cookStartedAt: x.cookStartedAt ?? now,
                readyAt: cooked ? (x.readyAt ?? now) : x.readyAt,
                items: cooked ? x.items.map((i) => ({ ...i, done: true })) : x.items,
              }
            : x,
        );
      });
    },
    [activeList, invalidateKitchen],
  );

  const cancelOrder = useCallback(
    (orderId: string) => {
      setLocalList((l) => l.filter((x) => orderIdOf(x.id) !== orderId));
      invalidateKitchen();
    },
    [invalidateKitchen],
  );

  const undoBump = useCallback(
    async (id?: string): Promise<boolean> => {
      const targetId = id ?? lastBumped?.serverId ?? lastBumped?.id;
      if (!targetId) return false;

      const match =
        activeList.find((x) => x.id === targetId || x.serverId === targetId) ??
        served.find((x) => x.id === targetId || x.serverId === targetId);
      const serverId = match?.serverId ?? (lastBumped && (lastBumped.id === targetId || lastBumped.serverId === targetId) ? lastBumped.serverId : undefined);

      if (!serverId) {
        setLastBumped(null);
        return false;
      }

      try {
        const res = await apiPatch<{ ticket: ServerTicketDto }>(
          `/api/kitchen/tickets/${encodeURIComponent(serverId)}`,
          { undo: true },
        );
        setLastBumped(null);
        invalidateKitchen();
        toast.success(`Undid bump on ${res.ticket.ticketNo}`, {
          description: `Returned to ${res.ticket.status}.`,
        });
        return true;
      } catch (err) {
        const msg = err instanceof ApiClientError ? err.message : "Could not undo ticket bump";
        toast.error(msg);
        if (err instanceof ApiClientError && err.code === "UNDO_WINDOW_EXPIRED") {
          setLastBumped(null);
        }
        return false;
      }
    },
    [activeList, served, lastBumped, invalidateKitchen],
  );

  const claimTicket = useCallback(
    async (id: string, release = false): Promise<boolean> => {
      const match = activeList.find((x) => x.id === id || x.serverId === id);
      const serverId = match?.serverId ?? id;
      if (!serverId) {
        toast.error("Ticket is not saved on the server yet");
        return false;
      }
      try {
        await apiPost<{ ticket: ServerTicketDto }>(
          `/api/kitchen/tickets/${encodeURIComponent(serverId)}/claim`,
          release ? { release: true } : {},
        );
        invalidateKitchen();
        return true;
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.message
            : release
              ? "Could not release ticket"
              : "Could not claim ticket";
        toast.error(msg);
        invalidateKitchen();
        return false;
      }
    },
    [activeList, invalidateKitchen],
  );

  const reprintTicket = useCallback(
    async (id: string): Promise<void> => {
      const t =
        activeList.find((x) => x.id === id || x.serverId === id) ??
        served.find((x) => x.id === id || x.serverId === id);
      if (!t?.serverId) {
        toast.error("Ticket is not saved on the server yet");
        return;
      }

      const sendReprint = async (serverId: string, label: string): Promise<void> => {
        try {
          const res = await apiPost<{ ok: boolean; error?: string; warnings?: string[] }>(
            `/api/kitchen/tickets/${encodeURIComponent(serverId)}/print`,
            {},
          );
          if (!res.ok) {
            toast.error(`KOT ${label} print failed`, {
              description: res.error ?? res.warnings?.[0] ?? "Check the station printer.",
              action: {
                label: "Retry",
                onClick: () => {
                  void sendReprint(serverId, label);
                },
              },
            });
            return;
          }
          toast.success(`Reprinted KOT ${label}`);
        } catch (err) {
          const msg = err instanceof ApiClientError ? err.message : "Could not print kitchen ticket";
          toast.error(`KOT ${label} print failed`, {
            description: msg,
            action: {
              label: "Retry",
              onClick: () => {
                void sendReprint(serverId, label);
              },
            },
          });
        }
      };

      await sendReprint(t.serverId, t.ticketNo ?? t.id);
    },
    [activeList, served],
  );

  const mutateServerStatus = useCallback(
    (t: StoredTicket, nextStatus: "preparing" | "ready" | "handed" | "served", toastMsg?: { title: string; description: string }) => {
      if (!t.serverId) return;
      if (nextStatus === "preparing") {
        const sid = t.serverId;
        const tick = secsRef.current;
        setCookStartByServerId((prev) => ({ ...prev, [sid]: tick }));
      }
      const label = t.ticketNo ?? t.id;
      void apiPatch<{ ticket: ServerTicketDto }>(
        `/api/kitchen/tickets/${encodeURIComponent(t.serverId)}`,
        { status: nextStatus },
      )
        .then(() => {
          setLastBumped({
            id: t.id,
            serverId: t.serverId,
            ticketNo: label,
            bumpedAtMs: Date.now(),
          });
          invalidateKitchen();
          if (toastMsg) {
            toast.success(toastMsg.title, {
              description: toastMsg.description,
              action: {
                label: "Undo",
                onClick: () => {
                  void undoBump(t.serverId);
                },
              },
            });
          }
        })
        .catch((err) => {
          const msg = err instanceof ApiClientError ? err.message : "Could not update ticket status";
          toast.error(msg);
        });
    },
    [invalidateKitchen, undoBump],
  );

  const advance = useCallback(
    (id: string) => {
      const now = secsRef.current;
      const t = activeList.find((x) => x.id === id || x.serverId === id);
      if (!t) return;

      if (t.serverId) {
        if (t.kind === "void_kot") {
          mutateServerStatus(t, "served", {
            title: `Void KOT ${t.ticketNo ?? t.id} acknowledged`,
            description: `${t.source} cleared from the rail.`,
          });
          return;
        }
        if (t.status === "new") {
          mutateServerStatus(t, "preparing");
        } else if (t.status === "preparing") {
          const label = t.ticketNo ?? t.id;
          mutateServerStatus(
            t,
            "ready",
            settings.bumpTellsWaiter
              ? {
                  title: `${label} is ready`,
                  description: `${t.type === "dine-in" ? "Waiter told to pick up for" : "Counter told:"} ${t.source}`,
                }
              : undefined,
          );
        } else {
          mutateServerStatus(t, "served");
        }
        return;
      }

      if (t.status === "new") {
        setLocalList((l) => l.map((x) => (x.id === t.id ? { ...x, status: "preparing", cookStartedAt: now } : x)));
      } else if (t.status === "preparing") {
        setLocalList((l) =>
          l.map((x) =>
            x.id === t.id
              ? { ...x, status: "ready", readyAt: now, items: x.items.map((i) => ({ ...i, done: true })) }
              : x,
          ),
        );
        if (settings.bumpTellsWaiter) {
          toast.success(`${t.id} is ready`, {
            description: `${t.type === "dine-in" ? "Waiter told to pick up for" : "Counter told:"} ${t.source}`,
          });
        }
      } else {
        setLocalList((l) => l.filter((x) => x.id !== t.id));
        setLocalServed((s) =>
          [{ ...t, prepSec: (t.readyAt ?? now) - (t.cookStartedAt ?? t.startedAt), servedAt: now }, ...s].slice(
            0,
            SERVED_HISTORY,
          ),
        );
      }
    },
    [activeList, mutateServerStatus, settings.bumpTellsWaiter],
  );

  const handOver = useCallback(
    (id: string) => {
      const t = activeList.find((x) => x.id === id || x.serverId === id);
      if (!t) return;
      if (t.kind === "void_kot" || t.type !== "dine-in" || t.status !== "ready") {
        advance(id);
        return;
      }
      if (t.serverId) {
        const label = t.ticketNo ?? t.id;
        mutateServerStatus(t, "handed", {
          title: `${label} sent to the waiter`,
          description: `${t.source} is waiting at the pass.`,
        });
        return;
      }
      setLocalList((l) => l.map((x) => (x.id === t.id ? { ...x, handed: true } : x)));
      toast.success(`${t.id} sent to the waiter`, { description: `${t.source} is waiting at the pass.` });
    },
    [activeList, advance, mutateServerStatus],
  );

  const toggleItem = useCallback(
    (id: string, itemIndex: number) => {
      const t = activeList.find((x) => x.id === id || x.serverId === id);
      if (!t || t.kind === "void_kot" || itemIndex < 0 || itemIndex >= t.items.length) return;

      if (t.serverId) {
        const sid = t.serverId;
        const queryKey = ["kitchen", "tickets", session?.branchId ?? "default"] as const;
        const previous = queryClient.getQueryData<ServerKitchenBoardDto>(queryKey);
        if (previous) {
          queryClient.setQueryData<ServerKitchenBoardDto>(queryKey, {
            ...previous,
            tickets: previous.tickets.map((row) => {
              if (row.id !== sid) return row;
              const nextItems = row.items.map((item, idx) =>
                idx === itemIndex ? { ...item, done: !item.done } : item,
              );
              const allDone = nextItems.length > 0 && nextItems.every((item) => item.done === true);
              const autoReady = allDone && (row.status === "new" || row.status === "preparing");
              return {
                ...row,
                items: nextItems,
                status: autoReady ? "ready" : row.status,
                readyAt: autoReady ? (row.readyAt ?? Date.now()) : row.readyAt,
              };
            }),
          });
        }

        const wasReady = t.status === "ready";
        void apiPatch<{ ticket: ServerTicketDto }>(
          `/api/kitchen/tickets/${encodeURIComponent(sid)}`,
          { toggleItemIndex: itemIndex },
        )
          .then((res) => {
            invalidateKitchen();
            if (!wasReady && res.ticket.status === "ready") {
              const label = res.ticket.ticketNo;
              setLastBumped({
                id: t.id,
                serverId: sid,
                ticketNo: label,
                bumpedAtMs: Date.now(),
              });
              if (settings.bumpTellsWaiter) {
                toast.success(`${label} is ready`, {
                  description: `${t.type === "dine-in" ? "Waiter told to pick up for" : "Counter told:"} ${t.source}`,
                  action: {
                    label: "Undo",
                    onClick: () => {
                      void undoBump(sid);
                    },
                  },
                });
              }
            }
          })
          .catch((err) => {
            if (previous) {
              queryClient.setQueryData(queryKey, previous);
            }
            toast.error(
              err instanceof ApiClientError ? err.message : "Could not update item status",
            );
            invalidateKitchen();
          });
        return;
      }

      const now = secsRef.current;
      let autoReadied = false;
      setLocalList((l) =>
        l.map((x) => {
          if (x.id !== t.id) return x;
          const nextItems = x.items.map((item, idx) =>
            idx === itemIndex ? { ...item, done: !item.done } : item,
          );
          const allDone = nextItems.length > 0 && nextItems.every((item) => item.done === true);
          const autoReady = allDone && x.status !== "ready";
          if (autoReady) autoReadied = true;
          return {
            ...x,
            items: nextItems,
            status: autoReady ? "ready" : x.status,
            cookStartedAt: autoReady ? (x.cookStartedAt ?? now) : x.cookStartedAt,
            readyAt: autoReady ? (x.readyAt ?? now) : x.readyAt,
          };
        }),
      );
      if (autoReadied && settings.bumpTellsWaiter) {
        toast.success(`${t.id} is ready`, {
          description: `${t.type === "dine-in" ? "Waiter told to pick up for" : "Counter told:"} ${t.source}`,
        });
      }
    },
    [activeList, invalidateKitchen, queryClient, session?.branchId, settings.bumpTellsWaiter, undoBump],
  );

  const recall = useCallback(
    (id: string) => {
      const t =
        served.find((x) => x.id === id || x.serverId === id) ??
        activeList.find((x) => x.handed === true && (x.id === id || x.serverId === id));
      if (!t) return;
      if (t.serverId) {
        void apiPatch(`/api/kitchen/tickets/${encodeURIComponent(t.serverId)}`, {
          status: "ready",
          recall: true,
        })
          .then(() => {
            invalidateKitchen();
            toast.success(`Recalled ${t.ticketNo ?? t.id} to the rail`);
          })
          .catch((err) => {
            toast.error(err instanceof ApiClientError ? err.message : "Could not recall ticket");
          });
        return;
      }
      if ("servedAt" in t) {
        const ticket: StoredTicket = {
          id: t.id,
          source: t.source,
          type: t.type,
          items: t.items,
          status: "ready",
          startedAt: t.startedAt,
          cookStartedAt: t.cookStartedAt,
          readyAt: t.readyAt,
        };
        setLocalServed((s) => s.filter((x) => x.id !== t.id));
        setLocalList((l) => (l.some((x) => x.id === t.id) ? l : [...l, ticket]));
      } else {
        setLocalList((l) => l.map((x) => (x.id === t.id ? { ...x, handed: false, status: "ready" } : x)));
      }
    },
    [served, activeList, invalidateKitchen],
  );

  const tickets = useMemo(() => {
    return activeList
      .map((t, index) => {
        const end = t.status === "ready" && t.readyAt !== undefined ? t.readyAt : secs;
        const elapsed = Math.max(0, end - t.startedAt);
        const cookSec = t.cookStartedAt === undefined ? 0 : Math.max(0, end - t.cookStartedAt);
        const timerSec = fromArrival ? elapsed : cookSec;
        return {
          ...t,
          elapsed,
          cookSec,
          timerSec,
          waitingSec: t.status === "ready" && t.readyAt !== undefined ? Math.max(0, secs - t.readyAt) : 0,
          late: t.kind !== "void_kot" && t.status !== "ready" && timerSec > lateSec,
          index,
        };
      })
      .sort((a, b) => a.startedAt - b.startedAt || a.index - b.index);
  }, [activeList, secs, fromArrival, lateSec]);

  const allDayCounts = useMemo<AllDayCount[]>(() => {
    if (serverMapped) return serverMapped.allDayCounts;
    const totals = new Map<string, AllDayCount>();
    for (const t of activeList) {
      if (t.kind === "void_kot" || t.status === "ready") continue;
      for (const item of t.items) {
        const key = `${item.station}::${item.name.toLowerCase()}`;
        const prev = totals.get(key);
        if (prev) prev.qty += item.qty;
        else totals.set(key, { name: item.name, station: item.station, qty: item.qty });
      }
    }
    return [...totals.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
  }, [serverMapped, activeList]);

  const localPrepTimes = served
    .filter((s) => s.kind !== "void_kot")
    .map((s) => s.prepSec)
    .filter((s) => s > 0);
  const completedPrepCount = serverMapped ? serverMapped.completedPrepCount : localPrepTimes.length;
  const realAvgPrepSec = serverMapped
    ? serverMapped.avgPrepSec
    : localPrepTimes.length >= 3
      ? Math.round(localPrepTimes.reduce((a, b) => a + b, 0) / localPrepTimes.length)
      : null;
  const avgPrepSec = realAvgPrepSec ?? 0;

  const value: KitchenState = {
    tickets,
    lateTickets: tickets.filter((t) => t.late),
    served,
    allDayCounts,
    lockedStation: serverMapped?.lockedStation ?? null,
    lastBumped,
    avgPrepSec,
    realAvgPrepSec,
    completedPrepCount,
    lastArrival,
    now: secs,
    lateSec,
    warnSec,
    isLoading: canReadKitchen && boardQuery.isLoading,
    isError: canReadKitchen && boardQuery.isError,
    refetch: () => {
      void boardQuery.refetch();
    },
    advance,
    toggleItem,
    recall,
    undoBump,
    claimTicket,
    reprintTicket,
    addTicket,
    removeLocalTicket,
    syncStatus,
    handOver,
    cancelOrder,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useKitchen() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useKitchen must be used inside <KitchenProvider>");
  return ctx;
}
