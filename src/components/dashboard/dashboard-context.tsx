"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useOverviewReport } from "@/hooks/use-reports-query";
import type { Bill, Branch, BranchId, DayPoint } from "@/lib/pos-data";
import { useServerSettings } from "@/lib/use-settings";

interface DashboardPaymentEntry {
  method: string;
  value: number;
  color: string;
}

interface DashboardState {
  branch: Branch;
  setBranchId: (id: BranchId) => void;
  /** single-branch topology keeps scale factor at 1 */
  money: (n: number) => number;
  count: (n: number) => number;
  sales: number;
  bills: number;
  hourly: number[];
  payments: DashboardPaymentEntry[];
  history: DayPoint[];
  feed: Bill[];
  lastBillAt: number;
  now: Date | null;
  recordSale: (bill: Omit<Bill, "no" | "time">) => void;
}

const Ctx = createContext<DashboardState | null>(null);
const EMPTY_PAYMENTS: DashboardPaymentEntry[] = [];
const EMPTY_FEED: Bill[] = [];
const EMPTY_HOURLY: number[] = [];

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
  return useSyncExternalStore(
    subscribeClock,
    () => clockNow,
    () => null,
  );
}

/**
 * Slimmed `<DashboardProvider>`:
 * Zero fake 25-second `incomingBills` timer and zero simulated `buildHistory`/`baseToday` math.
 * Reads live single-branch metadata from `/api/settings` and live totals/history from `/api/reports/overview`.
 */
export function DashboardProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const serverSettings = useServerSettings();
  const overview = useOverviewReport();
  const now = useClock();
  const [branchId, setBranchId] = useState<BranchId>("all");
  const [lastBillAt, setLastBillAt] = useState(0);

  const serverBranch = serverSettings.data?.branch;
  const branch = useMemo<Branch>(() => {
    const id = (serverBranch?.id ?? (branchId === "all" ? "gulberg" : branchId)) as BranchId;
    return {
      id,
      name: serverBranch?.name ?? "Main branch",
      meta: "Main branch",
      share: 1,
      avgMod: 1,
    };
  }, [serverBranch, branchId]);

  const money = useCallback((n: number) => n, []);
  const count = useCallback((n: number) => Math.max(0, Math.round(n)), []);

  const recordSale = useCallback(() => {
    setLastBillAt(Date.now());
    void queryClient.invalidateQueries({ queryKey: ["reports"] });
  }, [queryClient]);

  const overviewData = overview.data;
  const sales = overviewData?.today.netSales ?? 0;
  const bills = overviewData?.today.orderCount ?? 0;

  const hourly = useMemo<number[]>(() => {
    if (!overviewData) return EMPTY_HOURLY;
    return overviewData.series.day.points.map((p) => p.now ?? 0);
  }, [overviewData]);

  const history = useMemo<DayPoint[]>(() => {
    if (!overviewData?.history30d?.length) return [];
    return overviewData.history30d.map((h) => {
      const [y, m, d] = h.date.split("-").map(Number);
      return {
        date: new Date(y, m - 1, d),
        sales: h.sales,
        bills: h.bills,
      };
    });
  }, [overviewData]);

  const value = useMemo<DashboardState>(
    () => ({
      branch,
      setBranchId,
      money,
      count,
      sales,
      bills,
      hourly,
      payments: EMPTY_PAYMENTS,
      history,
      feed: EMPTY_FEED,
      lastBillAt,
      now,
      recordSale,
    }),
    [branch, money, count, sales, bills, hourly, history, lastBillAt, now, recordSale],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDashboard() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useDashboard must be used inside <DashboardProvider>");
  return ctx;
}
