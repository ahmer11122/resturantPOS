"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  branches,
  buildHistory,
  incomingBills,
  latestBills,
  payments as basePayments,
  today as baseToday,
  type Bill,
  type Branch,
  type BranchId,
  type DayPoint,
} from "@/lib/pos-data";

interface DashboardState {
  branch: Branch;
  setBranchId: (id: BranchId) => void;
  /** scale a group-level money figure to the selected branch */
  money: (n: number) => number;
  /** scale a group-level count to the selected branch */
  count: (n: number) => number;
  sales: number;
  bills: number;
  hourly: number[];
  payments: typeof basePayments;
  history: DayPoint[];
  feed: Bill[];
  lastBillAt: number;
  now: Date | null;
  recordSale: (bill: Omit<Bill, "no" | "time">) => void;
}

const Ctx = createContext<DashboardState | null>(null);

const LIVE_BILL_EVERY_MS = 25_000;

/* A shared 30-second clock. The server snapshot is null, so dates only render on the client
   and never cause a hydration mismatch. */
let clockNow: Date | null = typeof window === "undefined" ? null : new Date();
function subscribeClock(onChange: () => void) {
  const id = setInterval(() => {
    clockNow = new Date();
    onChange();
  }, 30_000);
  return () => clearInterval(id);
}
function useClock() {
  return useSyncExternalStore(subscribeClock, () => clockNow, () => null);
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [branchId, setBranchId] = useState<BranchId>("all");
  const now = useClock();
  const [sales, setSales] = useState(baseToday.sales);
  const [bills, setBills] = useState(baseToday.bills);
  const [hourly, setHourly] = useState(baseToday.hourly);
  const [payments, setPayments] = useState(basePayments);
  const [feed, setFeed] = useState<Bill[]>(latestBills);
  const [lastBillAt, setLastBillAt] = useState(0);

  /** Adds a paid bill to today's figures — used by the POS terminal and the demo feed. */
  const recordSale = useCallback((src: Omit<Bill, "no" | "time">) => {
    const time = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    setFeed((f) => [{ ...src, no: f[0].no + 1, time }, ...f].slice(0, 8));
    setSales((s) => s + src.amount);
    setBills((b) => b + 1);
    setHourly((h) => h.map((v, idx) => (idx === h.length - 1 ? v + src.amount : v)));
    const method = src.pay === "Cash" ? "Cash" : src.pay === "Card" ? "Card" : src.pay === "Online" ? "Foodpanda" : "Wallet";
    setPayments((p) => p.map((x) => (x.method === method ? { ...x, value: x.value + src.amount } : x)));
    setLastBillAt(Date.now());
  }, []);

  // simulated live bills from other terminals so the dashboard visibly updates
  useEffect(() => {
    let i = 0;
    const id = setInterval(() => recordSale(incomingBills[i++ % incomingBills.length]), LIVE_BILL_EVERY_MS);
    return () => clearInterval(id);
  }, [recordSale]);

  const branch = branches.find((b) => b.id === branchId) ?? branches[0];
  const money = useCallback((n: number) => n * branch.share, [branch]);
  const count = useCallback((n: number) => Math.max(0, Math.round((n * branch.share) / branch.avgMod)), [branch]);

  // rebuilt once per calendar day (and when a live bill lands), not on every clock tick
  const dayKey = now?.toDateString() ?? null;
  const history = useMemo(() => {
    if (!dayKey) return [];
    const h = buildHistory(new Date(dayKey));
    h[h.length - 1] = { ...h[h.length - 1], sales, bills };
    return h;
  }, [dayKey, sales, bills]);

  const value: DashboardState = {
    branch,
    setBranchId,
    money,
    count,
    sales,
    bills,
    hourly,
    payments,
    history,
    feed,
    lastBillAt,
    now,
    recordSale,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDashboard() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useDashboard must be used inside <DashboardProvider>");
  return ctx;
}
