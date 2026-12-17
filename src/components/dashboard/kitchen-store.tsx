"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { incomingTickets, tickets as seed, type KitchenItem, type ServiceType, type TicketStatus } from "@/lib/pos-data";
import { useSettings } from "@/lib/use-settings";
import { toast } from "@/lib/toast";

const DEMO_ARRIVAL_EVERY_MS = 70_000;
const SERVED_HISTORY = 8;

interface StoredTicket {
  id: string;
  source: string;
  type: ServiceType;
  items: KitchenItem[];
  status: TicketStatus;
  /** tick (seconds since this provider mounted) when the ticket arrived; negative for older tickets */
  startedAt: number;
  /** tick when the cook pressed Start cooking; unset while the ticket is new */
  cookStartedAt?: number;
  readyAt?: number;
  /** dine-in only: false while the kitchen still holds a cooked ticket, true once it has been sent to the waiter */
  handed?: boolean;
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
}

export interface NewTicket {
  /** a ticket joining mid-way, e.g. one the waiter accepted on another screen that is already cooking */
  status?: TicketStatus;
  handed?: boolean;
  id: string;
  source: string;
  type: ServiceType;
  items: KitchenItem[];
}

interface KitchenState {
  tickets: LiveTicket[];
  lateTickets: LiveTicket[];
  served: ServedTicket[];
  avgPrepSec: number;
  /** id + tick of the most recent arrival, for chimes and highlights */
  lastArrival: { id: string; at: number } | null;
  now: number;
  /** Settings › Kitchen: a ticket is late after this many seconds, and turns amber after warnSec */
  lateSec: number;
  warnSec: number;
  advance: (id: string) => void;
  recall: (id: string) => void;
  addTicket: (t: NewTicket) => void;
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

// typical prep times so the average is meaningful before anything is served in this session
const BASELINE_PREP = [11 * 60, 13 * 60, 9 * 60 + 30, 12 * 60];

export function KitchenProvider({ children }: { children: ReactNode }) {
  const settings = useSettings();
  const lateSec = settings.kdsTarget * 60;
  const warnSec = Math.min(settings.kdsWarn, settings.kdsTarget) * 60;
  const fromArrival = settings.timerStartsOn === "arrive";
  const [list, setList] = useState<StoredTicket[]>(() =>
    seed.map(({ startedSecAgo, ...t }) => ({ ...t, startedAt: -startedSecAgo, cookStartedAt: t.status === "new" ? undefined : -startedSecAgo, readyAt: t.status === "ready" ? -Math.round(startedSecAgo / 8) : undefined })),
  );
  const [served, setServed] = useState<ServedTicket[]>([]);
  const [lastArrival, setLastArrival] = useState<KitchenState["lastArrival"]>(null);
  // a counter (not wall-clock time) so server and client render the same timers
  const [secs, setSecs] = useState(0);
  const secsRef = useRef(0);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      secsRef.current = Math.floor((Date.now() - start) / 1000);
      setSecs(secsRef.current);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const addTicket = useCallback((t: NewTicket) => {
    const at = secsRef.current;
    const status = t.status ?? "new";
    setList((l) =>
      l.some((x) => x.id === t.id)
        ? l
        : [
            ...l,
            {
              ...t,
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

  const syncStatus = useCallback((id: string, status: TicketStatus | "handed" | "served") => {
    const now = secsRef.current;
    const rank = { new: 0, preparing: 1, ready: 2, handed: 3, served: 4 } as const;
    setList((l) => {
      const t = l.find((x) => x.id === id);
      if (!t || rank[status] <= rank[t.status === "ready" && t.handed === true ? "handed" : t.status]) return l;
      if (status === "served") {
        setServed((s) => (s.some((x) => x.id === id) ? s : [{ ...t, prepSec: (t.readyAt ?? now) - (t.cookStartedAt ?? t.startedAt), servedAt: now }, ...s].slice(0, SERVED_HISTORY)));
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
  }, []);

  // orders from other terminals, so the screen stays alive in the demo
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      const src = incomingTickets[n % incomingTickets.length];
      const round = Math.floor(n / incomingTickets.length);
      addTicket({ ...src, id: round ? `${src.id}-${round + 1}` : src.id });
      n++;
    }, DEMO_ARRIVAL_EVERY_MS);
    return () => clearInterval(id);
  }, [addTicket]);

  const cancelOrder = useCallback((orderId: string) => {
    setList((l) => l.filter((x) => orderIdOf(x.id) !== orderId));
  }, []);

  const advance = useCallback(
    (id: string) => {
      const now = secsRef.current;
      const t = list.find((x) => x.id === id);
      if (!t) return;
      if (t.status === "new") {
        setList((l) => l.map((x) => (x.id === id ? { ...x, status: "preparing", cookStartedAt: now } : x)));
      } else if (t.status === "preparing") {
        setList((l) => l.map((x) => (x.id === id ? { ...x, status: "ready", readyAt: now, items: x.items.map((i) => ({ ...i, done: true })) } : x)));
        // Settings › Kitchen: bumping a ticket tells the waiter or the counter it is ready to go
        if (settings.bumpTellsWaiter) toast.success(`${t.id} is ready`, { description: `${t.type === "dine-in" ? "Waiter told to pick up for" : "Counter told:"} ${t.source}` });
      } else {
        // served → leaves the screen but stays recallable
        setList((l) => l.filter((x) => x.id !== id));
        setServed((s) => [{ ...t, prepSec: (t.readyAt ?? now) - (t.cookStartedAt ?? t.startedAt), servedAt: now }, ...s].slice(0, SERVED_HISTORY));
      }
    },
    [list, settings.bumpTellsWaiter],
  );

  const handOver = useCallback(
    (id: string) => {
      const t = list.find((x) => x.id === id);
      if (!t) return;
      if (t.type !== "dine-in" || t.status !== "ready") return advance(id);
      setList((l) => l.map((x) => (x.id === id ? { ...x, handed: true } : x)));
      toast.success(`${t.id} sent to the waiter`, { description: `${t.source} is waiting at the pass.` });
    },
    [list, advance],
  );

  const recall = useCallback(
    (id: string) => {
      const t = served.find((x) => x.id === id);
      if (!t) return;
      const ticket: StoredTicket = { id: t.id, source: t.source, type: t.type, items: t.items, status: "ready", startedAt: t.startedAt, cookStartedAt: t.cookStartedAt, readyAt: t.readyAt };
      setServed((s) => s.filter((x) => x.id !== id));
      setList((l) => (l.some((x) => x.id === id) ? l : [...l, ticket]));
    },
    [served],
  );

  const tickets = useMemo(() => {
    // the newest order comes first, so whatever just arrived is the first ticket the cook sees
    return list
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
          late: t.status !== "ready" && timerSec > lateSec,
          index,
        };
      })
      .sort((a, b) => b.startedAt - a.startedAt || b.index - a.index);
  }, [list, secs, fromArrival, lateSec]);

  const prepTimes = [...served.map((s) => s.prepSec), ...BASELINE_PREP];
  const avgPrepSec = Math.round(prepTimes.reduce((a, b) => a + b, 0) / prepTimes.length);

  const value: KitchenState = {
    tickets,
    lateTickets: tickets.filter((t) => t.late),
    served,
    avgPrepSec,
    lastArrival,
    now: secs,
    lateSec,
    warnSec,
    advance,
    recall,
    addTicket,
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
