"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Sparkles,
  Star,
  TrendingUp,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useMenu } from "./menu-store";
import { useMenuSuggestions } from "@/hooks/use-insights";
import { fmt, rs } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

type Tab = "all" | "reprice" | "dead" | "stars";

/**
 * Plain-English menu advice panel shared by both /menu (Menu pricing) and /items (Menu cards).
 * Gives 1-click actions: Adjust price (pre-filled dialog), Mark sold out (with Undo), Pin popular.
 */
export function MenuSuggestionsPanel({ compact = false, className }: { compact?: boolean; className?: string }) {
  const qc = useQueryClient();
  const { items, save, toggleSoldOut, togglePopular } = useMenu();
  const query = useMenuSuggestions();

  const [tab, setTab] = useState<Tab>("all");
  const [expanded, setExpanded] = useState(!compact);
  const [repriceTarget, setRepriceTarget] = useState<{
    id: string;
    name: string;
    currentPrice: number;
    suggestedPrice: number;
    unitCost: number;
    currentMarginPct: number;
  } | null>(null);
  const [newPrice, setNewPrice] = useState("");
  const [saving, setSaving] = useState(false);

  if (query.isLoading) {
    return (
      <div className={cn("rounded-[22px] bg-white p-4 ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]", className)} aria-busy="true">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-48 rounded-full" />
          <Skeleton className="h-8 w-24 rounded-full" />
        </div>
      </div>
    );
  }

  const data = query.data;
  if (!data) return null;

  const totalCount = data.stars.length + data.reprice.length + data.deadWeight.length;

  const openReprice = (r: { id: string; name: string; currentPrice: number; suggestedPrice: number; unitCost: number; currentMarginPct: number }) => {
    setRepriceTarget(r);
    setNewPrice(String(r.suggestedPrice));
  };

  const confirmReprice = async () => {
    if (!repriceTarget || saving) return;
    const parsed = Math.round(Number(newPrice));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error("Enter a valid price greater than 0");
      return;
    }
    const existing = items.find((i) => i.id === repriceTarget.id);
    if (!existing) {
      toast.error("Dish not found on menu");
      return;
    }

    setSaving(true);
    try {
      const ratio = repriceTarget.currentPrice > 0 ? parsed / repriceTarget.currentPrice : 1;
      const updatedVariants = existing.variants?.map((v) => {
        const next = Math.round((v.price * ratio) / (v.price < 100 ? 5 : 10)) * (v.price < 100 ? 5 : 10);
        return { ...v, price: Math.max(10, next) };
      });
      await save({
        ...existing,
        price: parsed,
        variants: updatedVariants,
      });
      await qc.invalidateQueries({ queryKey: ["insights", "menu-suggestions"] });
      toast.success(`${existing.name} updated to ${rs(parsed)}`, {
        description: "New orders use this price right away.",
      });
      setRepriceTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update price");
    } finally {
      setSaving(false);
    }
  };

  const handlePauseDish = async (id: string, name: string) => {
    const ok = await toggleSoldOut(id);
    if (ok) {
      void qc.invalidateQueries({ queryKey: ["insights", "menu-suggestions"] });
      toast.success(`${name} marked sold out`, {
        description: "Hidden from active ordering until switched back on.",
        action: {
          label: "Undo",
          onClick: () => {
            void toggleSoldOut(id).then(() => {
              void qc.invalidateQueries({ queryKey: ["insights", "menu-suggestions"] });
            });
          },
        },
      });
    }
  };

  const handlePinPopular = async (id: string, name: string, isPopular: boolean) => {
    const ok = await togglePopular(id);
    if (ok) {
      void qc.invalidateQueries({ queryKey: ["insights", "menu-suggestions"] });
      toast.success(isPopular ? `Unpinned ${name} from popular` : `Pinned ${name} as popular`);
    }
  };

  const showEmpty = !data.hasSalesHistory || totalCount === 0;

  return (
    <>
      <section
        aria-label="Menu advice"
        className={cn("overflow-hidden rounded-[22px] bg-white ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]", className)}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
              <Sparkles className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14.5px] font-semibold tracking-[-0.01em]">Menu advice</h2>
                {totalCount > 0 && (
                  <span className="rounded-full bg-[#fff3eb] px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
                    {totalCount} tip{totalCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              <p className="text-[12px] text-muted-foreground">
                {showEmpty
                  ? "Stars, slow dishes, and price tips appear once orders close."
                  : `Last ${data.windowDays} days · ${data.stars.length} star${data.stars.length === 1 ? "" : "s"}, ${data.reprice.length} price tip${data.reprice.length === 1 ? "" : "s"}, ${data.deadWeight.length} slow dish${data.deadWeight.length === 1 ? "" : "es"}.`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {compact && (
              <Link
                href="/menu"
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[#e7e1da] px-3 text-[12px] font-medium text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] active:scale-[0.97] dark:border-white/10"
              >
                Pricing <ArrowRight className="size-3" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-label={expanded ? "Collapse menu advice" : "Expand menu advice"}
              className="grid size-8 place-items-center rounded-full border border-[#e7e1da] text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] hover:text-foreground active:scale-[0.97] dark:border-white/10"
            >
              {expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="space-y-3 border-t border-[#efebe6] px-4 py-4 sm:px-5 dark:border-white/[0.06]">
            {showEmpty ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#faf8f6] px-4 py-4 dark:bg-white/[0.03]">
                <div className="space-y-0.5">
                  <p className="text-[13.5px] font-semibold text-foreground">
                    {!data.hasSalesHistory ? "Waiting for sales data" : "Your menu looks well balanced"}
                  </p>
                  <p className="text-[12.5px] text-muted-foreground">
                    {!data.hasSalesHistory
                      ? "Close orders on POS to spot your star dishes, 30-day non-sellers, and margin upgrades."
                      : `No underpriced sellers or 30-day dead dishes found across the last ${data.windowDays} days.`}
                  </p>
                </div>
                {!data.hasSalesHistory && (
                  <Link
                    href="/pos"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#e7e1da] bg-white px-4 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f3efeb] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.06]"
                  >
                    Open POS <ArrowRight className="size-3.5" />
                  </Link>
                )}
              </div>
            ) : (
              <>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                  {(
                    [
                      ["all", "All", totalCount],
                      ["reprice", "Raise price", data.reprice.length],
                      ["dead", "Slow 30d", data.deadWeight.length],
                      ["stars", "Stars", data.stars.length],
                    ] as [Tab, string, number][]
                  ).map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTab(id)}
                      className={cn(
                        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                        tab === id
                          ? "bg-foreground text-background"
                          : "bg-[#f5f3f0] text-[#57534e] hover:bg-[#ece7e1] dark:bg-white/[0.06] dark:text-white/75",
                      )}
                    >
                      <span>{label}</span>
                      <span className="opacity-70 tabular-nums">{count}</span>
                    </button>
                  ))}
                </div>

                <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                  {(tab === "all" || tab === "reprice") &&
                    data.reprice.map((r) => (
                      <div
                        key={`rep-${r.id}`}
                        className="flex flex-col justify-between gap-3 rounded-2xl bg-[#fff8f3] p-3.5 ring-1 ring-[#f2c3a5] dark:bg-[#ea580c]/[0.07] dark:ring-[#ea580c]/30"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#c2410c] dark:text-[#fdba74]">
                              <TrendingUp className="size-3.5" /> Raise price
                            </span>
                            <span className="text-[11.5px] text-muted-foreground tabular-nums">
                              {r.currentMarginPct}% → ~{r.projectedMarginPct}%
                            </span>
                          </div>
                          <p className="truncate text-[14px] font-semibold text-foreground">{r.name}</p>
                          <p className="text-[12.5px] leading-snug text-[#57534e] dark:text-white/70">{r.reason}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openReprice(r)}
                          className="inline-flex h-8 w-fit items-center gap-1.5 rounded-full bg-[#ea580c] px-3.5 text-[12px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#dc520b] active:scale-[0.97]"
                        >
                          Adjust to Rs {fmt(r.suggestedPrice)}
                        </button>
                      </div>
                    ))}

                  {(tab === "all" || tab === "dead") &&
                    data.deadWeight.map((d) => (
                      <div
                        key={`dead-${d.id}`}
                        className="flex flex-col justify-between gap-3 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.07]"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#57534e] dark:text-white/70">
                              <EyeOff className="size-3.5" /> No sales ({data.windowDays}d)
                            </span>
                            <span className="text-[11.5px] text-muted-foreground tabular-nums">{rs(d.price)}</span>
                          </div>
                          <p className="truncate text-[14px] font-semibold text-foreground">{d.name}</p>
                          <p className="text-[12.5px] leading-snug text-[#57534e] dark:text-white/70">{d.reason}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handlePauseDish(d.id, d.name)}
                          className="inline-flex h-8 w-fit items-center gap-1.5 rounded-full border border-[#e7e1da] bg-white px-3.5 text-[12px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f3efeb] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.06]"
                        >
                          Mark sold out
                        </button>
                      </div>
                    ))}

                  {(tab === "all" || tab === "stars") &&
                    data.stars.map((st) => (
                      <div
                        key={`star-${st.id}`}
                        className="flex flex-col justify-between gap-3 rounded-2xl bg-[#f4fbf6] p-3.5 ring-1 ring-[#ccebd5] dark:bg-green-500/[0.06] dark:ring-green-500/25"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#15803d] dark:text-[#4ade80]">
                              <Star className="size-3.5 fill-current" /> Star dish
                            </span>
                            <span className="text-[11.5px] text-muted-foreground tabular-nums">
                              {st.marginPct}% margin
                            </span>
                          </div>
                          <p className="truncate text-[14px] font-semibold text-foreground">{st.name}</p>
                          <p className="text-[12.5px] leading-snug text-[#57534e] dark:text-white/70">{st.reason}</p>
                        </div>
                        {!st.popular && (
                          <button
                            type="button"
                            onClick={() => void handlePinPopular(st.id, st.name, st.popular)}
                            className="inline-flex h-8 w-fit items-center gap-1.5 rounded-full border border-[#bde2c8] bg-white px-3.5 text-[12px] font-semibold text-[#15803d] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#ecfdf3] active:scale-[0.97] dark:border-green-500/30 dark:bg-white/[0.05] dark:text-[#4ade80]"
                          >
                            <Star className="size-3.5" /> Pin to popular
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </>
            )}
          </div>
        )}
      </section>

      <Dialog open={Boolean(repriceTarget)} onOpenChange={(o) => !o && setRepriceTarget(null)}>
        <DialogContent className="rounded-[24px] sm:max-w-sm">
          {repriceTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Update price · {repriceTarget.name}</DialogTitle>
                <DialogDescription>
                  Currently {rs(repriceTarget.currentPrice)} ({repriceTarget.currentMarginPct}% margin, cost ~{rs(repriceTarget.unitCost)}).
                </DialogDescription>
              </DialogHeader>
              <label className="block space-y-1.5">
                <span className="text-[13px] font-medium">New price (Rs)</span>
                <input
                  type="number"
                  min={1}
                  step={5}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="h-11 w-full rounded-xl border border-input bg-background px-3.5 text-[16px] font-semibold tabular-nums outline-none focus:border-[#ea580c]"
                />
                {Number(newPrice) > 0 && repriceTarget.unitCost > 0 && (
                  <p className="text-[12px] text-muted-foreground tabular-nums">
                    Estimated new margin:{" "}
                    <b className="text-foreground">
                      {Math.round(((Number(newPrice) - repriceTarget.unitCost) / Number(newPrice)) * 100)}%
                    </b>
                  </p>
                )}
              </label>
              <DialogFooter className="gap-2">
                <button
                  type="button"
                  onClick={() => setRepriceTarget(null)}
                  className="inline-flex h-10 items-center justify-center rounded-full border border-[#e7e1da] px-4 text-[13px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] dark:border-white/10"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void confirmReprice()}
                  className="inline-flex h-10 items-center justify-center rounded-full bg-[#ea580c] px-5 text-[13px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#dc520b] active:scale-[0.97] disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save price"}
                </button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
