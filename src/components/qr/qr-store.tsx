"use client";

/* The POS end of the QR menu. Keeps the guests' menu in step with this till (dishes, prices, sold-out, tables,
   waiters on shift), polls for guest orders and calls, and turns an accepted order into a kitchen ticket on the
   table's open bill, exactly as if the waiter had rung it up. */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePos, type CartLine } from "@/components/pos/pos-store";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { useTables } from "@/components/tables/tables-store";
import { useMenu } from "@/components/menu/menu-store";
import { useStaff } from "@/components/staff/staff-store";
import { useSections } from "@/lib/menu-sections";
import { useSession } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { useSettings } from "@/lib/use-settings";
import { readJson, writeJson } from "@/lib/persist";
import { playTicketSound } from "@/lib/sound";
import { resolveParts } from "@/lib/deals";
import { toast } from "@/lib/toast";
import type { KitchenItem, Station } from "@/lib/pos-data";
import { clockOf, orderId, qrItemCount, type QrConfig, type QrMode, type QrOrder, type QrRequest, type QrSnapshot } from "@/lib/qr-orders";

const KEY = "pos-qr";
const POLL_MS = 3000;

export interface QrPrefs {
  open: boolean;
  mode: QrMode;
  /** the restaurant's own web address once the POS is online, e.g. https://order.spiceroute.pk; empty = this computer on the Wi-Fi */
  address: string;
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
  /** false until the first poll answers; "offline" when the order server can't be reached */
  status: "loading" | "online" | "offline";
  prefs: QrPrefs;
  setPrefs: (p: Partial<QrPrefs>) => void;
  accept: (o: QrOrder) => Promise<void>;
  decline: (o: QrOrder, reason: string) => Promise<void>;
  done: (r: QrRequest) => Promise<void>;
}

const Ctx = createContext<QrState | null>(null);

const post = (body: unknown) => fetch("/api/qr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

/* this till's QR settings, kept in localStorage */
const DEFAULT_PREFS: QrPrefs = { open: true, mode: "check", address: "" };
const prefsListeners = new Set<() => void>();
let prefsCache: QrPrefs | null = null;
const readPrefs = () => (prefsCache ??= { ...DEFAULT_PREFS, ...(readJson<QrPrefs>(KEY) ?? {}) });
const subscribePrefs = (l: () => void) => {
  prefsListeners.add(l);
  return () => void prefsListeners.delete(l);
};
const noSubscribe = () => () => {};

/** what the kitchen cooks for a guest's order: deals split into their dishes, the guest's note on the first line */
function kitchenItemsOf(o: QrOrder, menu: ReturnType<typeof useMenu>["items"]): KitchenItem[] {
  const items = o.lines.flatMap((l): KitchenItem[] => {
    const deal = menu.find((m) => m.id === l.itemId)?.deal;
    if (deal?.length) {
      return resolveParts(deal, menu).map((r) => ({ qty: l.qty * r.part.qty, name: r.item.name, station: r.item.station, detail: [r.size, l.name].filter(Boolean).join(" · "), note: l.note }));
    }
    return [{ qty: l.qty, name: l.name, station: l.station as Station, detail: [l.variant, ...l.modifiers].filter(Boolean).join(" · ") || undefined, note: l.note }];
  });
  if (o.note && items.length) items[0] = { ...items[0], note: [items[0].note, `Guest: ${o.note}`].filter(Boolean).join(" · ") };
  return items;
}

const RANK = { new: 0, preparing: 1, ready: 2, handed: 3, served: 4 } as const;

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

export function QrProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { state, dispatch } = usePos();
  const { addTicket, syncStatus, tickets: kitchenTickets, served: kitchenServed } = useKitchen();
  const { tables, areas, occupyFromOrder } = useTables();
  const { items: menu } = useMenu();
  const { members } = useStaff();
  const sections = useSections();
  const settings = useSettings();
  const session = useSession();

  const nextBillNo = state.nextNumber;
  const [snap, setSnap] = useState<QrSnapshot | null>(null);
  const [status, setStatus] = useState<QrState["status"]>("loading");
  const prefs = useSyncExternalStore(subscribePrefs, readPrefs, () => DEFAULT_PREFS);
  const origin = useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");
  const seen = useRef<Set<string> | null>(null);
  const seenCalls = useRef<Set<string> | null>(null);
  const deciding = useRef(new Set<string>());
  /** accepted orders this screen already has on its kitchen board (or deliberately skipped) */
  const ingested = useRef(new Set<string>());

  const setPrefs = useCallback((p: Partial<QrPrefs>) => {
    prefsCache = { ...readPrefs(), ...p };
    writeJson(KEY, prefsCache);
    prefsListeners.forEach((l) => l());
  }, []);

  const me = members.find((m) => m.id === session?.memberId)?.name ?? "Staff";
  const waiters = useMemo(() => members.filter((m) => m.active && m.role === "waiter").map((m) => m.name), [members]);

  /* ---- publish the guests' menu whenever anything on it changes ---- */
  useEffect(() => {
    const config: QrConfig = {
      name: settings.name || "Spice Route",
      branch: "Gulberg",
      open: prefs.open,
      mode: prefs.mode,
      sections: sections.map((s) => ({ id: String(s.id), label: s.label })),
      // costs stay on the till
      menu: menu.map((m) => ({ ...m, cost: undefined })),
      tables: tables.map((t) => ({ no: t.no, area: areas.find((a) => a.id === t.area)?.name ?? "", seats: t.seats })),
      waiters,
      prefix: settings.orderPrefix,
      nextOrderNo: Math.max(nextBillNo, settings.nextOrderNo),
      updatedAt: Date.now(),
    };
    const id = setTimeout(() => void post({ action: "config", config }).catch(() => {}), 400);
    return () => clearTimeout(id);
  }, [menu, sections, tables, areas, waiters, prefs.open, prefs.mode, settings.name, settings.orderPrefix, settings.nextOrderNo, nextBillNo]);

  /* ---- accept: kitchen ticket + the table's open bill + the table seated with the guest's waiter ---- */
  const stateRef = useRef(state);

  const accept = useCallback(
    async (o: QrOrder) => {
      if (deciding.current.has(o.id)) return;
      deciding.current.add(o.id);
      try {
        const s = stateRef.current;
        const isTable = (x: typeof s.order) => x.type === "dine-in" && x.table === o.table && x.lines.length > 0;
        const open = isTable(s.order) ? s.order : s.held.find(isTable);
        // a new bill takes the order ID the guest already holds, unless another bill has that number
        const taken = [s.order, ...s.held].some((x) => x.number === o.no && x.lines.length > 0);
        const number = open?.number ?? (taken ? Math.max(s.nextNumber, getSettings().nextOrderNo) : o.no);
        const kots = open?.kots ?? 0;
        const ticket = `#${number}${kots ? `-${kots + 1}` : ""}`;

        const items = kitchenItemsOf(o, menu);

        const res = await post({ action: "decide", id: o.id, status: "accepted", ticket, by: me });
        if (res.already) return; // another till got there first
        const finalTicket: string = res.order?.ticket ?? ticket;

        const lines: Omit<CartLine, "sentQty">[] = o.lines.map((l) => {
          const mods = [...l.modifiers, "QR menu"];
          return {
            key: [l.itemId, l.variant ?? "", mods.join("+"), l.note ? `note:${l.note}` : ""].join("|"),
            itemId: l.itemId,
            name: l.name,
            emoji: l.emoji,
            station: l.station,
            variant: l.variant,
            modifiers: mods,
            unitPrice: l.unitPrice,
            qty: l.qty,
            note: l.note,
          };
        });
        ingested.current.add(o.id);
        addTicket({ id: finalTicket, source: `Dine-in · ${o.table}`, type: "dine-in", items });
        dispatch({ type: "qrOrder", table: o.table, guests: o.guests, lines, at: clockOf(Date.now()), number: open ? undefined : number });
        occupyFromOrder(o.table, o.guests, o.waiter?.split(" ")[0]);
        setSnap((sn) => (sn ? { ...sn, orders: sn.orders.map((x) => (x.id === o.id ? res.order : x)) } : sn));
        toast.success(`Order ${orderId(o.no, settings.orderPrefix)} sent to the kitchen`, { description: `Table ${o.table} · ticket ${finalTicket} · added to the table's bill` });
      } catch {
        toast.error("Could not reach the menu server", { description: "Check the connection and try again." });
      } finally {
        deciding.current.delete(o.id);
      }
    },
    [menu, me, addTicket, dispatch, occupyFromOrder, settings.orderPrefix],
  );

  const decline = useCallback(
    async (o: QrOrder, reason: string) => {
      try {
        const res = await post({ action: "decide", id: o.id, status: "declined", reason, by: me });
        setSnap((sn) => (sn ? { ...sn, orders: sn.orders.map((x) => (x.id === o.id ? res.order : x)) } : sn));
        toast(`Order ${orderId(o.no, getSettings().orderPrefix)} declined`, { description: `Table ${o.table} sees: ${reason}` });
      } catch {
        toast.error("Could not reach the menu server");
      }
    },
    [me],
  );

  const done = useCallback(async (r: QrRequest) => {
    setSnap((sn) => (sn ? { ...sn, requests: sn.requests.map((x) => (x.id === r.id ? { ...x, done: true } : x)) } : sn));
    await post({ action: "done", id: r.id }).catch(() => {});
  }, []);

  /* ---- poll; chime and tell whoever is on the till when something new comes in ---- */
  const acceptRef = useRef(accept);
  const modeRef = useRef(prefs.mode);
  const pathRef = useRef(pathname);
  // the poll below reads the latest of these without restarting
  useEffect(() => {
    stateRef.current = state;
    acceptRef.current = accept;
    modeRef.current = prefs.mode;
    pathRef.current = pathname;
  });

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/qr?view=pos", { cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as QrSnapshot;
        if (stop) return;
        setSnap(data);
        setStatus("online");

        const fresh = data.orders.filter((o) => o.status === "waiting" && seen.current && !seen.current.has(o.id));
        const calls = data.requests.filter((r) => !r.done && seenCalls.current && !seenCalls.current.has(r.id));
        seen.current = new Set(data.orders.map((o) => o.id));
        seenCalls.current = new Set(data.requests.map((r) => r.id));

        if (fresh.length || calls.length) playTicketSound(getSettings().ticketSound === "off" ? "chime" : getSettings().ticketSound);
        const away = pathRef.current !== "/waiter";
        for (const o of fresh) {
          if (modeRef.current === "auto") {
            void acceptRef.current(o);
            continue;
          }
          if (away)
            toast(`New order from table ${o.table}`, {
              id: `qr-${o.id}`,
              description: `${qrItemCount(o.lines)} items · Rs ${o.total.toLocaleString("en-PK")}${o.waiter ? ` · for ${o.waiter.split(" ")[0]}` : ""}`,
              action: { label: "Open", onClick: () => router.push("/waiter") },
              duration: 12_000,
            });
        }
        if (away)
          for (const r of calls)
            toast(`Table ${r.table} ${r.kind === "waiter" ? "is calling a waiter" : "wants the bill"}`, {
              id: `qr-${r.id}`,
              description: r.waiter ? `${r.waiter.split(" ")[0]}'s table` : "From the QR menu",
              action: { label: "Open", onClick: () => router.push("/waiter") },
              duration: 12_000,
            });
      } catch {
        if (!stop) setStatus("offline");
      }
    };
    void tick();
    const id = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [router]);

  /* ---- keep the kitchen board in step with the accepted orders, on whichever screen it is open ----
     A ticket the waiter sends appears on every kitchen screen within a few seconds, and when the kitchen starts,
     finishes or the waiter serves it, every other screen follows. The order server holds the shared stage. */
  const reported = useRef(new Map<string, string>());
  useEffect(() => {
    if (!snap) return;
    const report = (o: QrOrder, kitchen: string) => {
      if (reported.current.get(o.id) === kitchen) return;
      reported.current.set(o.id, kitchen);
      void post({ action: "kitchen", id: o.id, kitchen }).catch(() => reported.current.delete(o.id));
    };
    for (const o of snap.orders) {
      if (o.status !== "accepted" || !o.ticket) continue;
      const theirs = o.kitchen ?? "new";
      const local = kitchenTickets.find((k) => k.id === o.ticket);
      if (!local) {
        if (ingested.current.has(o.id)) {
          if (theirs !== "served" && kitchenServed.some((s) => s.id === o.ticket)) report(o, "served");
          continue;
        }
        ingested.current.add(o.id);
        if (theirs === "served") continue;
        addTicket({ id: o.ticket, source: `Dine-in · ${o.table}`, type: "dine-in", items: kitchenItemsOf(o, menu), status: theirs === "handed" ? "ready" : theirs, handed: theirs === "handed" });
        continue;
      }
      ingested.current.add(o.id);
      const mine = local.status === "ready" && local.handed === true ? "handed" : local.status;
      if (RANK[mine] > RANK[theirs]) report(o, mine);
      else if (RANK[theirs] > RANK[mine]) syncStatus(o.ticket, theirs);
    }
  }, [snap, kitchenTickets, kitchenServed, menu, addTicket, syncStatus]);

  const host = origin ? new URL(origin).hostname : "";
  const wifi = !!(host && LOCAL.test(host) && snap?.lan);
  const own = prefs.address.trim().replace(/\/+$/, "");
  const base = own || (wifi ? snap!.lan! : origin);
  const link = base ? `${base}/m` : "";
  const onWifi = !own && /^http:\/\/(\d+\.){3}\d+/.test(base);

  const value = useMemo<QrState>(() => {
    const orders = [...(snap?.orders ?? [])].sort((a, b) => b.createdAt - a.createdAt);
    const requests = [...(snap?.requests ?? [])].sort((a, b) => a.createdAt - b.createdAt);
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
    };
  }, [snap, link, onWifi, status, prefs, setPrefs, accept, decline, done]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useQr() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useQr must be used inside <QrProvider>");
  return ctx;
}
