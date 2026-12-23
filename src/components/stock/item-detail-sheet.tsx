"use client";

import { Boxes, MapPin, PackagePlus, Pencil, Scale, Trash2, Truck, X, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { LiveStockItem } from "@/hooks/use-stock-query";
import { rs } from "@/lib/format";
import { STATUS_TONE, daysLabel, fmtQty } from "@/lib/stock-data";
import { cn } from "@/lib/utils";
import { ParBar } from "./stock-bits";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Everything about one stock item in a modal: level, runway, supplier, cost, 7-day use and what to do next. */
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

function Body({ item: s, now, onClose, onReceive, onAdjust, onEdit, onDelete }: { item: LiveStockItem; now: Date | null; onClose: () => void; onReceive: (s: LiveStockItem) => void; onAdjust?: (s: LiveStockItem) => void; onEdit: (s: LiveStockItem) => void; onDelete: (s: LiveStockItem) => void }) {
  const tone = STATUS_TONE[s.status];
  const pct = s.par > 0 ? Math.round((s.on / s.par) * 100) : 0;
  const hasUse = s.daily !== null && s.daily > 0 && s.use7 !== null;
  const use7 = s.use7 ?? [];
  const maxUse = Math.max(...use7, 1);
  const total7 = use7.reduce((a, b) => a + b, 0);
  // last seven days, oldest first, ending today
  const days = use7.map((v, i) => ({ v, label: DAY[new Date((now ?? new Date()).getTime() - (6 - i) * 86_400_000).getDay()] }));

  const facts: { label: string; value: string; sub?: string; tone?: "bad"; icon?: LucideIcon }[] = [
    {
      label: "Lasts",
      value: s.daily !== null && s.daily > 0 && s.days !== null ? daysLabel(s.days) : "No consumption data yet",
      tone: s.short ? "bad" : undefined,
      sub: s.daily !== null && s.daily > 0 ? `at ${fmtQty(s.daily, s.unit)} a day` : undefined,
    },
    { label: "Stock value", value: rs(s.value), sub: `${rs(s.cost)} per ${s.unit}` },
    { label: "Storage area", value: s.loc, icon: MapPin },
    { label: "Last counted", value: s.counted ?? "Not counted yet" },
  ];
  if (s.exp !== undefined) facts.push({ label: "Use-by", value: s.exp <= 0 ? "Expired" : `${s.exp} day${s.exp === 1 ? "" : "s"} left`, tone: s.exp <= 1 ? "bad" : undefined, sub: s.exp <= 0 ? "past its use-by date" : "until it goes off" });

  return (
    <>
      <div className="flex items-start gap-3.5 border-b border-[#efebe6] px-6 pt-6 pb-5 dark:border-white/[0.06]">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
          <Boxes className="size-6" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <DialogTitle className="font-sans text-[20px] leading-6 font-semibold tracking-[-0.02em]">{s.name}</DialogTitle>
          <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
            <span className="font-mono font-semibold text-foreground">{s.sku}</span>
            {s.category && <span>· {s.category}</span>}
          </DialogDescription>
          <span className={cn("mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium", tone.chip)}>
            <span className={cn("size-1.5 rounded-full", tone.dot)} /> {tone.label}
          </span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <X className="size-[18px]" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto [scrollbar-width:none] [overflow-y-auto::-webkit-scrollbar]:hidden px-6 py-6">
        {/* level */}
        <section>
          <p className="text-[12px] font-medium tracking-[0.06em] text-[#8a817a] uppercase">On hand</p>
          <p className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span className="text-[30px] leading-none font-semibold tracking-[-0.02em]">{fmtQty(s.on, s.unit)}</span>
            <span className="text-[15px] text-[#a8a29e]">of {s.par} par</span>
          </p>
          <ParBar on={s.on} par={s.par} status={s.status} className="mt-4" />
          {s.status === "expired" && <p className="mt-3 rounded-xl bg-[#f7ecf1] px-3 py-2 text-[12.5px] font-medium text-[#8a3a5c] dark:bg-[#d946ef]/12 dark:text-[#f0abfc]">This stock is past its use-by date. Take it off the shelf and log it as waste.</p>}
          <p className="mt-3 text-[13px] text-muted-foreground">
            {s.on <= 0 ? "Nothing on the shelf." : `${pct}% of the par level.`} {s.status === "over" ? "More than needed." : s.on < s.par ? `${fmtQty(Math.round((s.par - s.on) * 10) / 10, s.unit)} short of par.` : ""}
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
            <p className="text-[14.5px] font-medium">{s.supplier || "No supplier assigned"}</p>
            {s.deliveryEveryDays !== null && (
              <p className="mt-1 text-[13px] text-muted-foreground">
                Delivery cycle: every {s.deliveryEveryDays} day{s.deliveryEveryDays === 1 ? "" : "s"}
              </p>
            )}
            {s.short && <p className="mt-3 rounded-xl bg-[#fdeeec] px-3 py-2 text-[12.5px] font-medium text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]">Runs out before the next drop.</p>}
          </div>
        </section>

        {/* use */}
        <section>
          <div className="mb-2.5 flex items-baseline justify-between">
            <h3 className="text-[14px] font-semibold">Use, last 7 days</h3>
            {hasUse && <span className="text-[12.5px] text-muted-foreground tabular-nums">{fmtQty(Math.round(total7 * 10) / 10, s.unit)} total</span>}
          </div>
          {hasUse ? (
            <div className="rounded-2xl border border-[#ece7e1] p-4 dark:border-white/[0.07]">
              <div className="flex h-24 items-end gap-2">
                {days.map((d, i) => (
                  <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                    <div className={cn("w-full rounded-md", i === 6 ? "bg-[#ea580c]" : "bg-[#e7e2dc] dark:bg-white/15")} style={{ height: `${Math.max(8, (d.v / maxUse) * 100)}%` }} title={fmtQty(d.v, s.unit)} />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                {days.map((d, i) => (
                  <span key={i} className={cn("flex-1 text-center text-[11.5px]", i === 6 ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {i === 6 ? "Today" : d.label}
                  </span>
                ))}
              </div>
              <p className="mt-3 border-t border-[#f2eee9] pt-3 text-[12.5px] text-muted-foreground dark:border-white/[0.05]">
                Averages <b className="font-semibold text-foreground">{fmtQty(Math.round((total7 / 7) * 10) / 10, s.unit)}</b> a day.
                {s.varPct !== null && (
                  <> Counted use is {s.varPct === 0 ? "in line with" : `${Math.abs(s.varPct).toFixed(1)}% ${s.varPct < 0 ? "above" : "below"}`} what the recipes say.</>
                )}
              </p>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-[#e0d9d1] px-4 py-5 text-center text-[13px] text-muted-foreground dark:border-white/10">No consumption data yet.</p>
          )}
        </section>

        {/* order */}
        <section>
          <h3 className="mb-2.5 text-[14px] font-semibold">Reorder</h3>
          {s.orderQty > 0 ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#f4d3bf] bg-[#fff8f3] p-4 dark:border-[#f26b2a]/25 dark:bg-[#f26b2a]/[0.07]">
              <div>
                <p className="text-[14.5px] font-semibold tabular-nums">Suggested: {fmtQty(s.orderQty, s.unit)}</p>
                <p className="mt-0.5 text-[12.5px] text-muted-foreground tabular-nums">About {rs(s.orderQty * s.cost)} from {s.supplier.split(" ")[0]}</p>
              </div>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-[#e0d9d1] px-4 py-5 text-center text-[13px] text-muted-foreground dark:border-white/10">Nothing to order right now.</p>
          )}
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[#efebe6] px-6 py-4 dark:border-white/[0.06]">
        <button type="button" onClick={() => onReceive(s)} className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-[#ea580c] px-4 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#d84f08]">
          <PackagePlus className="size-4" /> Receive stock
        </button>
        {onAdjust && (
          <button type="button" onClick={() => onAdjust(s)} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#e7e2dc] px-3.5 text-[13.5px] font-semibold transition-colors hover:bg-muted dark:border-white/10">
            <Scale className="size-4" /> Adjust
          </button>
        )}
        <button type="button" onClick={() => onEdit(s)} className="inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dc] px-4 text-[13.5px] font-semibold transition-colors hover:bg-muted dark:border-white/10">
          <Pencil className="size-4" /> Edit
        </button>
        <button type="button" onClick={() => onDelete(s)} aria-label="Delete item" title="Delete item" className="grid size-10 place-items-center rounded-full border border-[#e7e2dc] text-[#b42318] transition-colors hover:bg-[#fdeeec] dark:hover:bg-red-500/10 dark:border-white/10 dark:text-[#fca5a5]">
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
