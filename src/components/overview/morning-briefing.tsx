"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  PackageOpen,
  ShieldAlert,
  Sparkles,
  Sun,
  TrendingDown,
  TrendingUp,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useDashboardInsights, type MorningBriefingDto } from "@/hooks/use-insights";
import { useHasPerm, useSession } from "@/lib/session";
import { fmt, rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PANEL } from "./order-pipeline";

const COLLAPSE_KEY = "pos:briefing-collapsed";

function dismissedKey(branchId: string, memberId: string, todayDate: string) {
  return `pos:briefing-dismissed:${branchId}:${memberId}:${todayDate}`;
}

function BriefingMetricsGrid({ b, compact = false }: { b: MorningBriefingDto; compact?: boolean }) {
  const deltaUp = b.salesDeltaPct !== null && b.salesDeltaPct >= 0;
  const varianceShort = b.cashVariance < 0;
  const varianceOver = b.cashVariance > 0;

  return (
    <div className={cn("grid grid-cols-1 gap-2.5 sm:grid-cols-2", compact ? "lg:grid-cols-3" : "lg:grid-cols-3 xl:grid-cols-5")}>
      {/* Yesterday sales */}
      <div className="min-w-0 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-[#78716c] dark:text-white/55">Yesterday&apos;s sales</span>
          <Wallet className="size-3.5 shrink-0 text-[#a8a29e]" />
        </div>
        <p className="mt-1.5 truncate text-[19px] font-semibold tracking-[-0.02em] tabular-nums">
          {b.hasData ? rs(b.yesterdaySales) : "—"}
        </p>
        <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[#78716c] dark:text-white/55">
          {b.salesDeltaPct !== null ? (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-semibold tabular-nums",
                deltaUp ? "text-[#15803d] dark:text-[#4ade80]" : "text-[#b42318] dark:text-[#f87171]",
              )}
            >
              {deltaUp ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
              {deltaUp ? "+" : ""}
              {b.salesDeltaPct}%
            </span>
          ) : (
            <span className="tabular-nums">{b.yesterdayOrderCount} order{b.yesterdayOrderCount === 1 ? "" : "s"}</span>
          )}
          {b.salesDeltaPct !== null && <span className="truncate">vs last week</span>}
        </div>
      </div>

      {/* Top dish */}
      <div className="min-w-0 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-[#78716c] dark:text-white/55">Top dish</span>
          <UtensilsCrossed className="size-3.5 shrink-0 text-[#a8a29e]" />
        </div>
        <p
          className="mt-1.5 truncate text-[16px] leading-snug font-semibold tracking-[-0.015em]"
          title={b.topDish?.name ?? undefined}
        >
          {b.topDish ? b.topDish.name : "—"}
        </p>
        <p className="mt-1 truncate text-[11.5px] text-[#78716c] tabular-nums dark:text-white/55">
          {b.topDish ? `${fmt(b.topDish.qty)} sold · ${rs(b.topDish.revenue)}` : "No dish sales yesterday"}
        </p>
      </div>

      {/* Cash variance */}
      <div className="min-w-0 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-[#78716c] dark:text-white/55">Cash difference</span>
          <AlertTriangle
            className={cn(
              "size-3.5 shrink-0",
              varianceShort ? "text-[#b42318] dark:text-[#f87171]" : varianceOver ? "text-[#b45309] dark:text-[#fbbf24]" : "text-[#a8a29e]",
            )}
          />
        </div>
        <p
          className={cn(
            "mt-1.5 truncate text-[19px] font-semibold tracking-[-0.02em] tabular-nums",
            varianceShort && "text-[#b42318] dark:text-[#f87171]",
            varianceOver && "text-[#b45309] dark:text-[#fbbf24]",
          )}
        >
          {b.closedShiftCount === 0 ? "—" : b.cashVariance === 0 ? "Balanced" : `${b.cashVariance > 0 ? "+" : "−"}${rs(Math.abs(b.cashVariance))}`}
        </p>
        <p className="mt-1 truncate text-[11.5px] text-[#78716c] tabular-nums dark:text-white/55">
          {b.closedShiftCount === 0
            ? "No closed shifts yesterday"
            : `${b.closedShiftCount} shift${b.closedShiftCount === 1 ? "" : "s"} closed`}
        </p>
      </div>

      {/* Low stock */}
      <Link
        href="/stock"
        className="group min-w-0 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f3efeb] active:scale-[0.985] dark:bg-white/[0.03] dark:ring-white/[0.06] dark:hover:bg-white/[0.06]"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-[#78716c] dark:text-white/55">Stock watch</span>
          <PackageOpen
            className={cn(
              "size-3.5 shrink-0",
              b.lowStock.totalUrgent > 0 ? "text-[#c2410c] dark:text-[#fdba74]" : "text-[#15803d] dark:text-[#4ade80]",
            )}
          />
        </div>
        <p className="mt-1.5 truncate text-[19px] font-semibold tracking-[-0.02em] tabular-nums">
          {b.lowStock.totalUrgent === 0 ? "All good" : `${b.lowStock.totalUrgent} urgent`}
        </p>
        <p className="mt-1 flex items-center gap-1 truncate text-[11.5px] text-[#78716c] dark:text-white/55">
          <span className="truncate">
            {b.lowStock.items[0] ? `${b.lowStock.items[0].name}${b.lowStock.totalUrgent > 1 ? ` +${b.lowStock.totalUrgent - 1}` : ""}` : "Above minimum levels"}
          </span>
          <ArrowRight className="size-3 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </p>
      </Link>

      {/* Void watch */}
      <div className="min-w-0 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-[#78716c] dark:text-white/55">Void watch</span>
          <ShieldAlert
            className={cn(
              "size-3.5 shrink-0",
              b.unusualVoids.isUnusual ? "text-[#b42318] dark:text-[#f87171]" : "text-[#a8a29e]",
            )}
          />
        </div>
        <p
          className={cn(
            "mt-1.5 truncate text-[19px] font-semibold tracking-[-0.02em] tabular-nums",
            b.unusualVoids.isUnusual && "text-[#b42318] dark:text-[#f87171]",
          )}
        >
          {b.unusualVoids.count === 0 ? "0 voids" : `${b.unusualVoids.count} void${b.unusualVoids.count === 1 ? "" : "s"}`}
        </p>
        <p className="mt-1 truncate text-[11.5px] text-[#78716c] tabular-nums dark:text-white/55">
          {b.unusualVoids.isUnusual
            ? `Unusual (avg ${b.unusualVoids.dailyAvgCount}/day)`
            : b.unusualVoids.count > 0
              ? `${rs(b.unusualVoids.amount)} · normal range`
              : "Quiet day"}
        </p>
      </div>
    </div>
  );
}

/**
 * Pinned collapsible Morning Briefing card at the top of the Dashboard + once-per-day auto-popup
 * for managers/owners with `reports` permission.
 */
export function MorningBriefing() {
  const { branch } = useDashboard();
  const session = useSession();
  const canReports = useHasPerm("reports");
  const canDayClose = useHasPerm("dayClose");
  const allowed = Boolean(session && !session.locked && (canReports || canDayClose));

  const query = useDashboardInsights();
  const briefing = query.data?.briefing;

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  });
  const [modalOpen, setModalOpen] = useState(false);

  // Auto-open once per day for owners/managers with reports permission (never nag again once dismissed).
  useEffect(() => {
    if (!canReports || !briefing || !session?.member?.id) return;
    const key = dismissedKey(branch.id, session.member.id, briefing.todayDate);
    if (typeof window === "undefined") return;
    if (localStorage.getItem(key) === "1") return;
    if (!briefing.hasData && briefing.lowStock.totalUrgent === 0) return;
    const timer = window.setTimeout(() => setModalOpen(true), 240);
    return () => window.clearTimeout(timer);
  }, [canReports, briefing, branch.id, session?.member?.id]);

  if (!allowed) return null;

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const dismissToday = () => {
    if (briefing && session?.member?.id) {
      try {
        localStorage.setItem(dismissedKey(branch.id, session.member.id, briefing.todayDate), "1");
      } catch {
        // Ignore storage quota errors
      }
    }
    setModalOpen(false);
  };

  if (query.isLoading) {
    return (
      <section aria-busy="true" aria-label="Loading morning briefing" className={cn(PANEL, "p-5")}>
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-44 rounded-full" />
            <Skeleton className="h-5 w-72 max-w-[70vw] rounded-full" />
          </div>
          <Skeleton className="h-9 w-28 rounded-full" />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[88px] rounded-2xl" />
          ))}
        </div>
      </section>
    );
  }

  if (query.isError || !briefing) return null;

  return (
    <>
      <section className={cn(PANEL, "overflow-hidden px-5 py-4")} aria-label="Morning briefing">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
                <Sun className="size-3.5" />
              </span>
              <h2 className="text-[14.5px] font-semibold tracking-[-0.01em]">Morning briefing</h2>
              <span className="text-[12px] text-[#78716c] dark:text-white/55">{briefing.yesterdayLabel}</span>
              {!briefing.hasData && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f5f3f0] px-2.5 py-0.5 text-[11px] font-medium text-[#78716c] dark:bg-white/[0.06] dark:text-white/55">
                  <Sparkles className="size-3" /> Waiting for closed orders
                </span>
              )}
            </div>
            <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-[#57534e] dark:text-white/75">
              {briefing.plainSummary}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e1da] bg-white px-3.5 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
            >
              Open view
            </button>
            <button
              type="button"
              onClick={toggleCollapse}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand morning briefing" : "Collapse morning briefing"}
              className="grid size-9 place-items-center rounded-full border border-[#e7e1da] bg-white text-[#57534e] transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] hover:text-foreground active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/70"
            >
              {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
            </button>
          </div>
        </div>

        {!collapsed && (
          <div className="mt-4">
            <BriefingMetricsGrid b={briefing} />
          </div>
        )}
      </section>

      <Dialog open={modalOpen} onOpenChange={(o) => !o && dismissToday()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain rounded-[26px] sm:max-w-2xl">
          <DialogHeader>
            <div className="flex items-center gap-2 text-[12px] font-semibold tracking-wide text-[#c2410c] uppercase dark:text-[#fdba74]">
              <Sun className="size-4" /> Morning briefing · {briefing.yesterdayLabel}
            </div>
            <DialogTitle className="mt-1 text-[20px] tracking-[-0.02em]">
              {briefing.hasData ? "Yesterday at a glance" : "Ready for today's service"}
            </DialogTitle>
            <DialogDescription className="text-[14px] leading-relaxed">
              {briefing.plainSummary}
            </DialogDescription>
          </DialogHeader>

          <div className="my-2 space-y-4">
            <BriefingMetricsGrid b={briefing} compact />

            {briefing.lowStock.items.length > 0 && (
              <div className="rounded-2xl border border-[#f2c3a5] bg-[#fff8f3] p-3.5 dark:border-[#ea580c]/30 dark:bg-[#ea580c]/10">
                <p className="text-[12.5px] font-semibold text-[#c2410c] dark:text-[#fdba74]">
                  Low or out-of-stock items to restock
                </p>
                <ul className="mt-2 space-y-1.5 text-[13px]">
                  {briefing.lowStock.items.map((it) => (
                    <li key={it.id} className="flex items-center justify-between gap-3">
                      <span className="truncate font-medium text-foreground">{it.name}</span>
                      <span className="shrink-0 text-[12.5px] text-[#78716c] tabular-nums dark:text-white/65">
                        {it.onHand} {it.unit} left · {it.status === "out" ? "Out" : it.status === "expired" ? "Expired" : "Low"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <button
              type="button"
              onClick={dismissToday}
              className="inline-flex h-10 items-center justify-center rounded-full border border-[#e7e1da] px-4 text-[13px] font-medium text-[#57534e] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10 dark:text-white/75"
            >
              Don&apos;t show again today
            </button>
            <div className="flex items-center justify-end gap-2">
              {briefing.lowStock.totalUrgent > 0 && (
                <Link
                  href="/stock"
                  onClick={dismissToday}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[#e7e1da] px-4 text-[13px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10"
                >
                  Open stock
                </Link>
              )}
              <button
                type="button"
                onClick={dismissToday}
                className="inline-flex h-10 items-center justify-center rounded-full bg-[#ea580c] px-5 text-[13px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#dc520b] active:scale-[0.97]"
              >
                Got it
              </button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
