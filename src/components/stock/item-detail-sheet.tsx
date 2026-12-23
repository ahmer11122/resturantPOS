"use client";

import {
  AlertCircle,
  Boxes,
  History,
  MapPin,
  PackagePlus,
  Pencil,
  RefreshCw,
  Scale,
  Trash2,
  Truck,
  X,
  type LucideIcon,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useStockItemDetailQuery,
  type LiveStockItem,
  type ServerStockMovementDto,
} from "@/hooks/use-stock-query";
import { rs } from "@/lib/format";
import { STATUS_TONE, daysLabel, fmtQty } from "@/lib/stock-data";
import { cn } from "@/lib/utils";
import { ParBar } from "./stock-bits";

const MOVEMENT_LABEL: Record<ServerStockMovementDto["kind"], { label: string; tone: string }> = {
  purchase: {
    label: "Received",
    tone: "bg-[#ecf6ef] text-[#2f7a4b] dark:bg-[#22c55e]/15 dark:text-[#86efac]",
  },
  sale_deduct: {
    label: "Sale",
    tone: "bg-[#f5f2ee] text-[#57534e] dark:bg-white/10 dark:text-white/75",
  },
  waste: {
    label: "Waste",
    tone: "bg-[#fdeeec] text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]",
  },
  return_to_stock: {
    label: "Return",
    tone: "bg-[#eef2f8] text-[#3f5f8f] dark:bg-[#60a5fa]/15 dark:text-[#93c5fd]",
  },
  count_adjust: {
    label: "Count",
    tone: "bg-[#fdf3e1] text-[#a15c07] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]",
  },
};

function fmtDayLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
  });
}

function fmtMovementTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Everything about one stock item in a modal, backed by live GET /api/stock/[id] analytics and movements. */
export function ItemDetailSheet({
  item,
  now,
  onClose,
  onReceive,
  onAdjust,
  onEdit,
  onDelete,
}: {
  item: LiveStockItem | null;
  now: Date | null;
  onClose: () => void;
  onReceive: (s: LiveStockItem) => void;
  onAdjust?: (s: LiveStockItem) => void;
  onEdit: (s: LiveStockItem) => void;
  onDelete: (s: LiveStockItem) => void;
}) {
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="flex max-h-[min(860px,calc(100dvh-2rem))] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-[26px] p-0 shadow-[0_40px_90px_-30px_rgba(28,25,23,0.45)] ring-0 sm:max-w-[560px]">
        {item && <Body item={item} now={now} onClose={onClose} onReceive={onReceive} onAdjust={onAdjust} onEdit={onEdit} onDelete={onDelete} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({
  item: s,
  onClose,
  onReceive,
  onAdjust,
  onEdit,
  onDelete,
}: {
  item: LiveStockItem;
  now: Date | null;
  onClose: () => void;
  onReceive: (s: LiveStockItem) => void;
  onAdjust?: (s: LiveStockItem) => void;
  onEdit: (s: LiveStockItem) => void;
  onDelete: (s: LiveStockItem) => void;
}) {
  const detail = useStockItemDetailQuery(s.id);
  const liveItem = detail.data?.item;
  const use7 = liveItem?.use7 ?? s.use7;
  const use7Dates = liveItem?.use7Dates ?? s.use7Dates;
  const daily = liveItem ? liveItem.dailyAvg : s.daily;
  const daysLeft = liveItem ? liveItem.daysLeft : s.days;
  const varPct = liveItem ? liveItem.varPct : s.varPct;
  const deliveryEveryDays = liveItem?.deliveryEveryDays ?? s.deliveryEveryDays;
  const short =
    daily !== null &&
    daily > 0 &&
    daysLeft !== null &&
    deliveryEveryDays !== null &&
    daysLeft < deliveryEveryDays;

  const tone = STATUS_TONE[liveItem?.status ?? s.status];
  const onHand = liveItem?.onHand ?? s.on;
  const parLevel = liveItem?.parLevel ?? s.par;
  const minLevel = liveItem?.minLevel ?? s.minLevel;
  const reorderQty = liveItem?.reorderQty ?? s.reorderQty;
  const pct = parLevel > 0 ? Math.round((onHand / parLevel) * 100) : 0;
  const hasUse = daily !== null && daily > 0 && use7.some((v) => v > 0);
  const maxUse = Math.max(...use7, 0.001);
  const total7 = use7.reduce((a, b) => a + b, 0);
  const bars = use7.map((v, i) => ({
    v,
    label: i === use7.length - 1 ? "Today" : use7Dates[i] ? fmtDayLabel(use7Dates[i]) : `D-${6 - i}`,
  }));

  const facts: { label: string; value: string; sub?: string; tone?: "bad"; icon?: LucideIcon }[] = [
    {
      label: "Lasts",
      value: daily !== null && daily > 0 && daysLeft !== null ? daysLabel(daysLeft) : "No consumption yet",
      tone: short ? "bad" : undefined,
      sub: daily !== null && daily > 0 ? `at ${fmtQty(Number(daily.toFixed(2)), s.unit)} a day` : "from sale deductions",
    },
    { label: "Stock value", value: rs(liveItem?.value ?? s.value), sub: `${rs(liveItem?.unitCost ?? s.cost)} per ${s.unit}` },
    { label: "Storage area", value: liveItem?.location ?? s.loc, icon: MapPin },
    {
      label: "Count variance",
      value: varPct !== null ? `${varPct > 0 ? "+" : ""}${varPct.toFixed(1)}%` : "Not counted yet",
      tone: varPct !== null && Math.abs(varPct) >= 5 ? "bad" : undefined,
      sub: s.counted ? `last counted ${s.counted}` : "run a stock count to measure",
    },
    {
      label: "Min / Reorder",
      value: `${fmtQty(minLevel, s.unit)} / ${fmtQty(reorderQty, s.unit)}`,
      sub: `par ${fmtQty(parLevel, s.unit)}`,
    },
  ];
  const exp = liveItem ? (liveItem.expiresInDays ?? undefined) : s.exp;
  if (exp !== undefined) {
    facts.push({
      label: "Use-by",
      value: exp <= 0 ? "Expired" : `${exp} day${exp === 1 ? "" : "s"} left`,
      tone: exp <= 1 ? "bad" : undefined,
      sub: exp <= 0 ? "past its use-by date" : "until it goes off",
    });
  }

  return (
    <>
      <div className="flex items-start gap-3.5 border-b border-[#efebe6] px-6 pt-6 pb-5 dark:border-white/[0.06]">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
          <Boxes className="size-6" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <DialogTitle className="font-sans text-[20px] leading-6 font-semibold tracking-[-0.02em]">{liveItem?.name ?? s.name}</DialogTitle>
          <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
            <span className="font-mono font-semibold text-foreground">{s.sku}</span>
            {(liveItem?.category ?? s.category) && <span>· {liveItem?.category ?? s.category}</span>}
            {(liveItem?.perishable ?? s.perishable) && <span>· Perishable</span>}
          </DialogDescription>
          <span className={cn("mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium", tone.chip)}>
            <span className={cn("size-1.5 rounded-full", tone.dot)} /> {tone.label}
          </span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.97]">
          <X className="size-[18px]" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {/* level */}
        <section>
          <p className="text-[12px] font-medium tracking-[0.06em] text-[#8a817a] uppercase">On hand</p>
          <p className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span className="text-[30px] leading-none font-semibold tracking-[-0.02em]">{fmtQty(onHand, s.unit)}</span>
            <span className="text-[15px] text-[#a8a29e]">of {parLevel} par</span>
          </p>
          <ParBar on={onHand} par={parLevel} status={liveItem?.status ?? s.status} className="mt-4" />
          {(liveItem?.status ?? s.status) === "expired" && (
            <p className="mt-3 rounded-xl bg-[#f7ecf1] px-3 py-2 text-[12.5px] font-medium text-[#8a3a5c] dark:bg-[#d946ef]/12 dark:text-[#f0abfc]">
              This stock is past its use-by date. Take it off the shelf and log it as waste.
            </p>
          )}
          <p className="mt-3 text-[13px] text-muted-foreground tabular-nums">
            {onHand <= 0 ? "Nothing on the shelf." : `${pct}% of the par level.`}{" "}
            {(liveItem?.status ?? s.status) === "over"
              ? "More than needed."
              : onHand < parLevel
                ? `${fmtQty(Math.round((parLevel - onHand) * 100) / 100, s.unit)} short of par.`
                : ""}
          </p>
        </section>

        {/* facts */}
        <section className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-[#ece7e1] ring-1 ring-[#ece7e1] dark:bg-white/[0.07] dark:ring-white/[0.07]">
          {facts.map((f, i) => (
            <Fact key={f.label} {...f} wide={facts.length % 2 === 1 && i === facts.length - 1} />
          ))}
        </section>

        {/* supplier */}
        <section>
          <h3 className="mb-2.5 flex items-center gap-2 text-[14px] font-semibold">
            <Truck className="size-4 text-[#78716c] dark:text-muted-foreground" /> Supplier
          </h3>
          <div className="rounded-2xl border border-[#ece7e1] p-4 dark:border-white/[0.07]">
            <p className="text-[14.5px] font-medium">{liveItem?.supplierName ?? (s.supplier || "No supplier assigned")}</p>
            {deliveryEveryDays !== null && (
              <p className="mt-1 text-[13px] text-muted-foreground tabular-nums">
                Delivery cycle: every {deliveryEveryDays} day{deliveryEveryDays === 1 ? "" : "s"}
              </p>
            )}
            {short && (
              <p className="mt-3 rounded-xl bg-[#fdeeec] px-3 py-2 text-[12.5px] font-medium text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]">
                Runs out before the next scheduled delivery.
              </p>
            )}
          </div>
        </section>

        {/* use */}
        <section>
          <div className="mb-2.5 flex items-baseline justify-between">
            <h3 className="text-[14px] font-semibold">Use, last 7 days</h3>
            {hasUse && <span className="text-[12.5px] text-muted-foreground tabular-nums">{fmtQty(Math.round(total7 * 100) / 100, s.unit)} total</span>}
          </div>
          {detail.isLoading && !liveItem ? (
            <Skeleton className="h-[156px] w-full rounded-2xl" />
          ) : hasUse ? (
            <div className="rounded-2xl border border-[#ece7e1] p-4 dark:border-white/[0.07]">
              <div className="flex h-24 items-end gap-2">
                {bars.map((d, i) => (
                  <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                    <div
                      className={cn("w-full rounded-md", i === bars.length - 1 ? "bg-[#ea580c]" : d.v > 0 ? "bg-[#e7e2dc] dark:bg-white/15" : "bg-[#f5f2ee] dark:bg-white/[0.06]")}
                      style={{ height: d.v > 0 ? `${Math.max(8, (d.v / maxUse) * 100)}%` : "4px" }}
                      title={`${d.label}: ${fmtQty(d.v, s.unit)}`}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                {bars.map((d, i) => (
                  <span key={i} className={cn("flex-1 text-center text-[11.5px]", i === bars.length - 1 ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {d.label}
                  </span>
                ))}
              </div>
              <p className="mt-3 border-t border-[#f2eee9] pt-3 text-[12.5px] text-muted-foreground tabular-nums dark:border-white/[0.05]">
                Averages <b className="font-semibold text-foreground">{fmtQty(Math.round((total7 / 7) * 100) / 100, s.unit)}</b> a day (Asia/Karachi business dates).{" "}
                {varPct !== null ? (
                  <>
                    Latest count variance: <b className="font-semibold text-foreground">{varPct > 0 ? "+" : ""}{varPct.toFixed(1)}%</b> vs ledger.
                  </>
                ) : (
                  <>Not counted yet.</>
                )}
              </p>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-[#e0d9d1] px-4 py-5 text-center text-[13px] text-muted-foreground dark:border-white/10">
              No consumption recorded in last 7 days
            </p>
          )}
        </section>

        {/* order */}
        <section>
          <h3 className="mb-2.5 text-[14px] font-semibold">Reorder</h3>
          {s.orderQty > 0 ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#f4d3bf] bg-[#fff8f3] p-4 dark:border-[#f26b2a]/25 dark:bg-[#f26b2a]/[0.07]">
              <div>
                <p className="text-[14.5px] font-semibold tabular-nums">Suggested: {fmtQty(s.orderQty, s.unit)}</p>
                <p className="mt-0.5 text-[12.5px] text-muted-foreground tabular-nums">About {rs(s.orderQty * (liveItem?.unitCost ?? s.cost))} from {(liveItem?.supplierName ?? s.supplier).split(" ")[0]}</p>
              </div>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-[#e0d9d1] px-4 py-5 text-center text-[13px] text-muted-foreground dark:border-white/10">Nothing to order right now.</p>
          )}
        </section>

        {/* real movement history from GET /api/stock/[id] */}
        <section>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-[14px] font-semibold">
              <History className="size-4 text-[#78716c] dark:text-muted-foreground" /> Movement history
            </h3>
            {detail.data && (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {detail.data.movements.length} recent
              </span>
            )}
          </div>
          {detail.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : detail.isError ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#f0b4ac] bg-[#fdeeec]/60 p-4 text-[13px] dark:border-red-500/30 dark:bg-red-500/10">
              <span className="flex items-center gap-2 text-[#b42318] dark:text-[#fca5a5]">
                <AlertCircle className="size-4 shrink-0" />
                {detail.error?.message || "Could not load movement history."}
              </span>
              <button
                type="button"
                onClick={() => void detail.refetch()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#e7e2dc] bg-white px-3 text-[12px] font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] dark:border-white/15 dark:bg-white/10"
              >
                <RefreshCw className="size-3" /> Retry
              </button>
            </div>
          ) : !detail.data || detail.data.movements.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-[#e0d9d1] px-4 py-5 text-center text-[13px] text-muted-foreground dark:border-white/10">
              No stock movements recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-[#f2eee9] overflow-hidden rounded-2xl border border-[#ece7e1] dark:divide-white/[0.06] dark:border-white/[0.07]">
              {detail.data.movements.slice(0, 20).map((m) => {
                const badge = MOVEMENT_LABEL[m.kind];
                return (
                  <li key={m.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold", badge.tone)}>
                          {badge.label}
                        </span>
                        <span className="truncate text-[13px] font-medium text-foreground">{m.reason}</span>
                      </div>
                      <p className="mt-1 text-[11.5px] text-muted-foreground tabular-nums">
                        {fmtMovementTime(m.createdAt)}
                        {m.actorName ? ` · ${m.actorName}` : ""}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 text-[13.5px] font-semibold tabular-nums",
                        m.qtyDelta > 0 ? "text-[#2f7a4b] dark:text-[#86efac]" : "text-[#b42318] dark:text-[#fca5a5]",
                      )}
                    >
                      {m.qtyDelta > 0 ? "+" : ""}
                      {fmtQty(m.qtyDelta, m.unit)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[#efebe6] px-6 py-4 dark:border-white/[0.06]">
        <button type="button" onClick={() => onReceive(s)} className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-[#ea580c] px-4 text-[13.5px] font-semibold text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#d84f08] active:scale-[0.97]">
          <PackagePlus className="size-4" /> Receive stock
        </button>
        {onAdjust && (
          <button type="button" onClick={() => onAdjust(s)} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#e7e2dc] px-3.5 text-[13.5px] font-semibold transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] dark:border-white/10">
            <Scale className="size-4" /> Adjust
          </button>
        )}
        <button type="button" onClick={() => onEdit(s)} className="inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dc] px-4 text-[13.5px] font-semibold transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] dark:border-white/10">
          <Pencil className="size-4" /> Edit
        </button>
        <button type="button" onClick={() => onDelete(s)} aria-label="Delete item" title="Delete item" className="grid size-10 place-items-center rounded-full border border-[#e7e2dc] text-[#b42318] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#fdeeec] active:scale-[0.97] dark:border-white/10 dark:text-[#fca5a5] dark:hover:bg-red-500/10">
          <Trash2 className="size-4" />
        </button>
      </div>
    </>
  );
}

function Fact({ label, value, sub, tone, icon: Icon, wide }: { label: string; value: string; sub?: string; tone?: "bad"; icon?: LucideIcon; wide?: boolean }) {
  return (
    <div className={cn("bg-white p-4 dark:bg-card", wide && "col-span-2")}>
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className={cn("mt-1 flex items-center gap-1.5 text-[15px] font-semibold tabular-nums", tone === "bad" && "text-[#b42318] dark:text-[#fca5a5]")}>
        {Icon && <Icon className="size-3.5 text-[#a8a29e]" />}
        {value}
      </p>
      {sub && <p className="mt-0.5 text-[12px] text-muted-foreground">{sub}</p>}
    </div>
  );
}
