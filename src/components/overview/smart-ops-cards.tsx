"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChefHat,
  Clock,
  ShieldCheck,
  ShieldAlert,
  TrendingUp,
  Users,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useDashboardInsights,
  useMarkRadarReviewed,
  type RadarFlaggedStaffDto,
} from "@/hooks/use-insights";
import { ApiClientError } from "@/lib/api-client";
import { useHasPerm, useSession } from "@/lib/session";
import { rs } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { PANEL } from "./order-pipeline";

const EVENT_LABEL = {
  void: "Void",
  discount: "Discount",
  refund: "Refund",
  drawer: "Drawer open",
} as const;

const EVENT_TONE = {
  void: "bg-[#fef2f2] text-[#b42318] dark:bg-red-500/15 dark:text-[#fca5a5]",
  discount: "bg-[#fffbeb] text-[#b45309] dark:bg-amber-500/15 dark:text-[#fcd34d]",
  refund: "bg-[#eef2ff] text-[#4338ca] dark:bg-indigo-500/15 dark:text-[#a5b4fc]",
  drawer: "bg-[#f5f3f0] text-[#57534e] dark:bg-white/10 dark:text-white/75",
} as const;

function fmtWhen(ms: number) {
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/* ------------------------------------------------------------ Theft / Mistake Radar */

export function TheftRadarCard() {
  const session = useSession();
  const canReports = useHasPerm("reports");
  const query = useDashboardInsights();
  const reviewMutation = useMarkRadarReviewed();

  const [selected, setSelected] = useState<RadarFlaggedStaffDto | null>(null);
  const [note, setNote] = useState("");
  const [showReviewed, setShowReviewed] = useState(false);

  if (!session || session.locked || !canReports) return null;

  if (query.isLoading) {
    return (
      <section aria-busy="true" aria-label="Loading radar" className={cn(PANEL, "p-5")}>
        <div className="space-y-2">
          <Skeleton className="h-4 w-44 rounded-full" />
          <Skeleton className="h-3.5 w-64 rounded-full" />
        </div>
        <div className="mt-4 space-y-2.5">
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
        </div>
      </section>
    );
  }

  const radar = query.data?.radar;
  if (!radar) return null;

  const pending = radar.flagged.filter((f) => !f.reviewed);
  const reviewed = radar.flagged.filter((f) => f.reviewed);
  const shown = showReviewed ? radar.flagged : pending;

  const handleMarkReviewed = async () => {
    if (!selected || reviewMutation.isPending) return;
    try {
      await reviewMutation.mutateAsync({ staffId: selected.staffId, note });
      toast.success(`Marked ${selected.name} as reviewed`);
      setNote("");
      setSelected(null);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not save review");
    }
  };

  return (
    <>
      <section className={cn(PANEL, "flex min-w-0 flex-col p-5")} aria-label="Exception radar">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full",
                  pending.length > 0
                    ? "bg-[#fef2f2] text-[#b42318] dark:bg-red-500/15 dark:text-[#fca5a5]"
                    : "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]",
                )}
              >
                {pending.length > 0 ? <ShieldAlert className="size-4" /> : <ShieldCheck className="size-4" />}
              </span>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Review radar</h2>
              {pending.length > 0 && (
                <span className="rounded-full bg-[#b42318] px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                  {pending.length}
                </span>
              )}
            </div>
            <p className="mt-1 text-[12.5px] text-[#78716c] dark:text-white/55">
              Staff voids, discounts, refunds, and no-sale drawer opens above normal (last {radar.windowDays} days).
            </p>
          </div>
          {reviewed.length > 0 && (
            <button
              type="button"
              onClick={() => setShowReviewed((v) => !v)}
              className="inline-flex h-8 shrink-0 items-center rounded-full border border-[#e7e1da] px-3 text-[12px] font-medium text-[#57534e] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10 dark:text-white/75"
            >
              {showReviewed ? "Hide reviewed" : `Show reviewed (${reviewed.length})`}
            </button>
          )}
        </div>

        <div className="mt-4 flex-1">
          {shown.length === 0 ? (
            <div className="grid place-items-center gap-2 rounded-2xl bg-[#faf8f6] px-5 py-9 text-center ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
              <span className="grid size-11 place-items-center rounded-2xl bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]">
                <CheckCircle2 className="size-5" />
              </span>
              <p className="text-[14px] font-semibold text-foreground">
                {radar.totalEventsTracked === 0 ? "Monitoring automatically" : "All clear — nothing unusual"}
              </p>
              <p className="max-w-xs text-[12.5px] text-[#78716c] dark:text-white/55">
                {radar.totalEventsTracked === 0
                  ? "Any unusual voids, discounts, refunds, or drawer opens will appear here for review."
                  : `Checked ${radar.totalEventsTracked} event${radar.totalEventsTracked === 1 ? "" : "s"} across the last ${radar.windowDays} days.`}
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {shown.map((staff) => (
                <li key={staff.staffId}>
                  <button
                    type="button"
                    onClick={() => {
                      setNote("");
                      setSelected(staff);
                    }}
                    className={cn(
                      "group flex w-full items-center gap-3 rounded-2xl p-3.5 text-left ring-1 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99]",
                      staff.reviewed
                        ? "bg-[#faf8f6]/70 ring-[#ece7e1] hover:bg-[#f5f2ee] dark:bg-white/[0.02] dark:ring-white/[0.06]"
                        : "bg-[#fff8f6] ring-[#f7d4ce] hover:bg-[#fef2f0] dark:bg-red-500/[0.08] dark:ring-red-500/25 dark:hover:bg-red-500/[0.12]",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[14px] font-semibold text-foreground">{staff.name}</span>
                        <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium capitalize text-[#78716c] ring-1 ring-black/[0.05] dark:bg-white/10 dark:text-white/65">
                          {staff.role}
                        </span>
                        {staff.reviewed && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfdf3] px-2 py-0.5 text-[11px] font-medium text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]">
                            <CheckCircle2 className="size-3" /> Reviewed
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {staff.reasons.map((r) => (
                          <span
                            key={r}
                            className="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 text-[11.5px] font-medium text-[#b42318] ring-1 ring-[#f2c4bd] dark:bg-red-950/50 dark:text-[#fca5a5] dark:ring-red-500/30"
                          >
                            {r}
                          </span>
                        ))}
                      </div>
                    </div>
                    <ArrowRight className="size-4 shrink-0 text-[#a8a29e] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-md">
          {selected && (
            <>
              <SheetHeader className="border-b border-[#ece7e1] px-5 py-4 dark:border-white/[0.08]">
                <SheetTitle className="text-[18px]">{selected.name}</SheetTitle>
                <SheetDescription className="capitalize">
                  {selected.role} · {selected.reasons.join(" · ")}
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-[#faf8f6] p-3 dark:bg-white/[0.04]">
                    <p className="text-[11.5px] text-[#78716c] dark:text-white/55">Voids</p>
                    <p className="mt-0.5 text-[15px] font-semibold tabular-nums">
                      {selected.metrics.voidCount} <span className="text-[12px] font-normal text-[#78716c]">({rs(selected.metrics.voidAmount)})</span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#faf8f6] p-3 dark:bg-white/[0.04]">
                    <p className="text-[11.5px] text-[#78716c] dark:text-white/55">Discounts</p>
                    <p className="mt-0.5 text-[15px] font-semibold tabular-nums">
                      {selected.metrics.discountCount} <span className="text-[12px] font-normal text-[#78716c]">({rs(selected.metrics.discountAmount)})</span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#faf8f6] p-3 dark:bg-white/[0.04]">
                    <p className="text-[11.5px] text-[#78716c] dark:text-white/55">Refunds</p>
                    <p className="mt-0.5 text-[15px] font-semibold tabular-nums">
                      {selected.metrics.refundCount} <span className="text-[12px] font-normal text-[#78716c]">({rs(selected.metrics.refundAmount)})</span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#faf8f6] p-3 dark:bg-white/[0.04]">
                    <p className="text-[11.5px] text-[#78716c] dark:text-white/55">No-sale drawer opens</p>
                    <p className="mt-0.5 text-[15px] font-semibold tabular-nums">{selected.metrics.drawerOpens}</p>
                  </div>
                </div>

                <div>
                  <h3 className="text-[12.5px] font-semibold text-[#57534e] dark:text-white/70">Recent activity</h3>
                  <ul className="mt-2 space-y-2">
                    {selected.events.map((ev) => (
                      <li
                        key={ev.id}
                        className="rounded-xl border border-[#ece7e1] bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.02]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold", EVENT_TONE[ev.kind])}>
                            {EVENT_LABEL[ev.kind]}
                          </span>
                          <span className="shrink-0 text-[11.5px] text-[#78716c] tabular-nums dark:text-white/55">
                            {fmtWhen(ev.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1.5 text-[13px] font-medium text-foreground">{ev.summary}</p>
                        {(ev.reason || ev.amount > 0) && (
                          <p className="mt-0.5 text-[12px] text-[#78716c] tabular-nums dark:text-white/60">
                            {ev.amount > 0 ? rs(ev.amount) : ""}
                            {ev.amount > 0 && ev.reason ? " · " : ""}
                            {ev.reason ?? ""}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="space-y-3 border-t border-[#ece7e1] bg-[#faf8f6] px-5 py-4 dark:border-white/[0.08] dark:bg-white/[0.02]">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[#57534e] dark:text-white/70">Review note (optional)</span>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. Checked CCTV, confirmed honest mistake"
                    className="h-10 w-full rounded-xl border border-[#e7e1da] bg-white px-3 text-[13px] outline-none transition-colors focus:border-[#ea580c]/60 dark:border-white/10 dark:bg-background"
                  />
                </label>
                <button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={() => void handleMarkReviewed()}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#231d19] px-5 text-[13.5px] font-semibold text-white transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.98] disabled:opacity-50 dark:bg-white dark:text-[#1c1917]"
                >
                  <CheckCircle2 className="size-4" />
                  {reviewMutation.isPending ? "Saving…" : "Mark reviewed"}
                </button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

/* ------------------------------------------------------------ Tomorrow's Demand Forecast */

export function TomorrowForecastCard() {
  const session = useSession();
  const canReports = useHasPerm("reports");
  const canDayClose = useHasPerm("dayClose");
  const query = useDashboardInsights();

  if (!session || session.locked || (!canReports && !canDayClose)) return null;

  if (query.isLoading) {
    return (
      <section aria-busy="true" aria-label="Loading demand forecast" className={cn(PANEL, "p-5")}>
        <div className="space-y-2">
          <Skeleton className="h-4 w-48 rounded-full" />
          <Skeleton className="h-3.5 w-60 rounded-full" />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
        </div>
      </section>
    );
  }

  const f = query.data?.forecast;
  if (!f) return null;

  const shortWaiters = f.hasData && f.scheduledWaiters < f.recommendedWaiters;

  return (
    <section className={cn(PANEL, "flex min-w-0 flex-col p-5")} aria-label="Tomorrow's demand forecast">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
              <CalendarClock className="size-4" />
            </span>
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Tomorrow&apos;s forecast</h2>
            <span className="text-[12px] text-[#78716c] dark:text-white/55">{f.tomorrowLabel}</span>
          </div>
          <p className="mt-1 text-[12.5px] text-[#78716c] dark:text-white/55">{f.basisLabel}</p>
        </div>
        {f.hasData && (
          <span
            className={cn(
              "inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize",
              f.confidence === "high"
                ? "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]"
                : f.confidence === "medium"
                  ? "bg-[#fffbeb] text-[#b45309] dark:bg-amber-500/15 dark:text-[#fcd34d]"
                  : "bg-[#f5f3f0] text-[#57534e] dark:bg-white/10 dark:text-white/70",
            )}
          >
            {f.confidence} confidence
          </span>
        )}
      </div>

      {!f.hasData ? (
        <div className="mt-4 grid flex-1 place-items-center gap-2 rounded-2xl bg-[#faf8f6] px-5 py-9 text-center ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
            <TrendingUp className="size-5" />
          </span>
          <p className="text-[14px] font-semibold text-foreground">Not enough history to forecast yet</p>
          <p className="max-w-xs text-[12.5px] text-[#78716c] dark:text-white/55">
            Once orders start closing, we&apos;ll estimate tomorrow&apos;s rush hour, waiter count, and prep list here.
          </p>
          <Link
            href="/pos"
            className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e1da] bg-white px-4 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f5f2ee] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.05]"
          >
            Open POS <ArrowRight className="size-3.5" />
          </Link>
        </div>
      ) : (
        <div className="mt-4 flex flex-1 flex-col gap-3.5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="min-w-0 rounded-2xl bg-[#faf8f6] p-3 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#78716c] dark:text-white/55">
                <span>Expected orders</span>
                <TrendingUp className="size-3.5 shrink-0 text-[#a8a29e]" />
              </div>
              <p className="mt-1 text-[20px] font-semibold tracking-[-0.02em] tabular-nums">{f.expectedOrders}</p>
            </div>
            <div className="min-w-0 rounded-2xl bg-[#faf8f6] p-3 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#78716c] dark:text-white/55">
                <span>Peak rush</span>
                <Clock className="size-3.5 shrink-0 text-[#a8a29e]" />
              </div>
              <p className="mt-1 truncate text-[14px] leading-snug font-semibold tabular-nums" title={f.peakWindowLabel}>
                {f.peakWindowLabel}
              </p>
              <p className="text-[11.5px] text-[#78716c] tabular-nums dark:text-white/55">
                ~{f.peakHourOrders}/hr peak
              </p>
            </div>
            <div
              className={cn(
                "min-w-0 rounded-2xl p-3 ring-1",
                shortWaiters
                  ? "bg-[#fff8f3] ring-[#f2c3a5] dark:bg-[#ea580c]/10 dark:ring-[#ea580c]/30"
                  : "bg-[#faf8f6] ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]",
              )}
            >
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#78716c] dark:text-white/55">
                <span>Waiters</span>
                <Users className={cn("size-3.5 shrink-0", shortWaiters ? "text-[#c2410c]" : "text-[#a8a29e]")} />
              </div>
              <p className="mt-1 text-[20px] font-semibold tracking-[-0.02em] tabular-nums">{f.recommendedWaiters} needed</p>
              <p className={cn("text-[11.5px] tabular-nums", shortWaiters ? "font-medium text-[#c2410c] dark:text-[#fdba74]" : "text-[#78716c] dark:text-white/55")}>
                {f.scheduledWaiters} on roster
              </p>
            </div>
          </div>

          {f.prepItems.length > 0 && (
            <div className="rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#57534e] dark:text-white/75">
                <ChefHat className="size-3.5" /> Top prep ingredients
              </div>
              <ul className="mt-2 divide-y divide-[#ece7e1] text-[13px] dark:divide-white/[0.06]">
                {f.prepItems.map((p) => (
                  <li key={p.stockItemId} className="flex items-center justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                    <span className="truncate font-medium text-foreground">{p.name}</span>
                    <span className="flex shrink-0 items-center gap-2 text-[12px] tabular-nums">
                      <span className="text-[#78716c] dark:text-white/60">
                        Need {p.neededQty} {p.unit}
                      </span>
                      {p.shortfallQty > 0 ? (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#fef2f2] px-2 py-0.5 font-semibold text-[#b42318] dark:bg-red-500/15 dark:text-[#fca5a5]">
                          <AlertTriangle className="size-3" /> Short {p.shortfallQty}
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#ecfdf3] px-2 py-0.5 font-medium text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]">
                          Have {p.onHand}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
            <Link
              href="/staff"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e1da] bg-white px-3.5 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04]"
            >
              Open roster <ArrowRight className="size-3.5" />
            </Link>
            <Link
              href="/stock"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e1da] bg-white px-3.5 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04]"
            >
              Check stock <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
