"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "@/lib/toast";
import { AlertCircle, MousePointerClick, Plus, RefreshCw, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-mobile";
import { useMenu, costOf, marginOf } from "./menu-store";
import { ItemEditor, blankItem } from "./item-editor";
import { MenuSuggestionsPanel } from "./menu-suggestions";
import { PriceDialog } from "./price-dialog";
import { DealScreen } from "@/components/items/deal-screen";
import { useMenuSuggestions } from "@/hooks/use-insights";
import { matchesDishQuery } from "@/lib/dish-search";
import { type CategoryId, type MenuItem } from "@/lib/menu-data";
import { useSections } from "@/lib/menu-sections";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

type Filter = "all" | "available" | "soldout" | "popular" | "lowmargin";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "available", label: "Available" },
  { id: "soldout", label: "Sold out" },
  { id: "popular", label: "Popular" },
  { id: "lowmargin", label: "Low margin" },
];
const LOW_MARGIN = 0.6;

function priceLabel(i: MenuItem, currency = true) {
  const rs = currency ? "Rs " : "";
  if (!i.variants?.length) return `${rs}${fmt(i.price)}`;
  const ps = i.variants.map((v) => v.price);
  const lo = Math.min(...ps);
  const hi = Math.max(...ps);
  return lo === hi ? `${rs}${fmt(lo)}` : `${rs}${fmt(lo)} – ${fmt(hi)}`;
}

function MarginBadge({ item }: { item: MenuItem }) {
  const m = marginOf(item);
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
        m < 0.5 ? "bg-destructive/10 text-destructive" : m < LOW_MARGIN ? "bg-warning/15 text-warning-foreground" : "bg-success/10 text-success",
      )}
    >
      {Math.round(m * 100)}%
    </span>
  );
}

export function MenuScreen() {
  const { items, isLoading, isError, error, refetch, toggleSoldOut, togglePopular } = useMenu();
  const sections = useSections();
  const suggestionsQuery = useMenuSuggestions();
  const starIdSet = new Set(suggestionsQuery.data?.starIds ?? []);
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [cat, setCat] = useState<CategoryId | "all">("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  // which dish is open in the editor; "new" holds a fresh draft
  const [editing, setEditing] = useState<{ id: string } | { draft: MenuItem; key: number } | null>(null);
  const [editingDeal, setEditingDeal] = useState<MenuItem | null>(null);

  const shown = items.filter((i) => {
    if (cat !== "all" && i.category !== cat) return false;
    if (query.trim() && !matchesDishQuery(i, query)) return false;
    if (filter === "available") return !i.soldOut;
    if (filter === "soldout") return !!i.soldOut;
    if (filter === "popular") return !!i.popular;
    if (filter === "lowmargin") return marginOf(i) < LOW_MARGIN;
    return true;
  });

  const soldOut = items.filter((i) => i.soldOut).length;
  const avgMargin = items.length ? items.reduce((a, i) => a + marginOf(i), 0) / items.length : null;
  const low = items.filter((i) => marginOf(i) < LOW_MARGIN).length;
  const stats = [
    { label: "Dishes", value: String(items.length), sub: `${sections.length} categories` },
    { label: "Available", value: String(items.length - soldOut), sub: soldOut ? `${soldOut} sold out` : "nothing sold out" },
    { label: "Popular", value: String(items.filter((i) => i.popular).length), sub: "shown first on POS" },
    { label: "Avg margin", value: avgMargin !== null ? `${Math.round(avgMargin * 100)}%` : "—", sub: avgMargin !== null ? "after food cost" : "no dishes yet" },
    { label: "Low margin", value: String(low), sub: `below ${LOW_MARGIN * 100}%` },
  ];

  const openForEdit = (i: MenuItem) => {
    if (i.deal?.length) {
      setEditing(null);
      setEditingDeal(i);
    } else {
      setEditingDeal(null);
      setEditing({ id: i.id });
    }
  };

  const current = editing && "id" in editing ? items.find((i) => i.id === editing.id) : undefined;
  const editor = editing ? (
    "draft" in editing ? (
      <ItemEditor key={editing.key} item={editing.draft} onDone={(id) => setEditing(id ? { id } : null)} onClose={() => setEditing(null)} />
    ) : current ? (
      <ItemEditor key={current.id} item={current} onDone={(id) => setEditing(id ? { id } : null)} onClose={() => setEditing(null)} />
    ) : null
  ) : null;

  const quickSoldOut = async (i: MenuItem) => {
    const ok = await toggleSoldOut(i.id);
    if (ok) {
      toast.success(i.soldOut ? `${i.name} is back on the menu` : `${i.name} marked sold out`, { description: "Cashiers see this immediately." });
    }
  };

  if (editingDeal) {
    return (
      <div className="flex h-[calc(100dvh-4rem)] min-h-0 flex-col overflow-hidden md:h-[calc(100dvh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] md:[clip-path:inset(5.5rem_0_0_0_round_22px)]">
        <DealScreen
          key={editingDeal.id}
          editing={editingDeal}
          onClose={() => setEditingDeal(null)}
          onSaved={() => setEditingDeal(null)}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-4rem)] min-h-0 md:h-[calc(100dvh-1.25rem)]">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom))] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
        <div className="space-y-5 p-4 sm:p-6 md:px-px md:pt-px">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <ScreenHeading trail={[{ label: "Restaurant" }, { label: "Menu pricing" }]} title="Menu pricing" description="All branches · one menu" />
            <div className="flex gap-2">
              <PriceDialog />
              <Button
                className="h-10 rounded-full bg-brand px-4 text-brand-foreground hover:bg-brand/90"
                onClick={() => setEditing({ draft: blankItem(cat === "all" ? "curries" : cat), key: Date.now() })}
              >
                <Plus /> New dish
              </Button>
            </div>
          </div>

          {isLoading ? (
            <div className="space-y-5" aria-busy="true" aria-label="Loading menu">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-[92px] rounded-2xl" />
                ))}
              </div>
              <div className="flex gap-1.5 overflow-hidden">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-9 w-24 shrink-0 rounded-full" />
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Skeleton className="h-10 w-full max-w-xs rounded-full" />
                <Skeleton className="h-10 w-80 rounded-full" />
              </div>
              <Skeleton className="h-[420px] w-full rounded-3xl" />
            </div>
          ) : isError ? (
            <div className="grid place-items-center gap-3 rounded-3xl border bg-card px-6 py-20 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
                <AlertCircle className="size-6" />
              </span>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">Unable to load menu</h2>
                <p className="max-w-sm text-sm text-muted-foreground">
                  {error?.message || "Check your connection and try again. Your dishes will appear once the server responds."}
                </p>
              </div>
              <Button
                type="button"
                onClick={refetch}
                className="mt-1 h-10 rounded-full bg-foreground px-5 text-background transition-[transform,opacity] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
              >
                <RefreshCw /> Retry
              </Button>
            </div>
          ) : (
            <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {stats.map((s) => (
              <div key={s.label} className="rounded-2xl border bg-card p-4">
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{s.value}</p>
                <p className="truncate text-xs text-muted-foreground">{s.sub}</p>
              </div>
            ))}
          </div>

          <MenuSuggestionsPanel />

          {/* categories; pulled out on the left only, so the row ends with the page instead of pushing it sideways */}
          <div className="-ml-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
            {[{ id: "all" as const, label: "All dishes", emoji: "🍽️" }, ...sections].map((c) => {
              const n = c.id === "all" ? items.length : items.filter((i) => i.category === c.id).length;
              return (
                <button
                  key={c.id}
                  onClick={() => setCat(c.id as CategoryId | "all")}
                  className={cn(
                    "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
                    cat === c.id && "text-background hover:text-background",
                  )}
                >
                  {cat === c.id && <motion.span layoutId="menu-cat" className="absolute inset-0 rounded-full bg-foreground" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                  <span className="relative">{c.emoji}</span>
                  <span className="relative">{c.label}</span>
                  <span className="relative text-xs opacity-60 tabular-nums">{n}</span>
                </button>
              );
            })}
          </div>

          {/* search + filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="relative w-full max-w-xs">
              <Search className={`${SEARCH_FIELD_ICON}`} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search dishes (e.g. chai, roti)" className={`${SEARCH_FIELD} h-10 pr-4`} />
            </label>
            <div className="flex max-w-full gap-1 overflow-x-auto rounded-full bg-muted p-1 [scrollbar-width:none]">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  className={cn("relative h-8 shrink-0 rounded-full px-3 text-xs font-medium whitespace-nowrap text-muted-foreground", filter === f.id && "text-foreground")}
                >
                  {filter === f.id && <motion.span layoutId="menu-filter" className="absolute inset-0 rounded-full bg-background shadow-sm" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                  <span className="relative">{f.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* table (md+) */}
          <div className="hidden overflow-x-auto rounded-3xl border bg-card md:block">
            <table className="data-table w-full min-w-[620px]">
              <thead>
                <tr>
                  <th>Dish</th>
                  <th className="hidden 2xl:table-cell">Station</th>
                  <th>Price (Rs)</th>
                  <th className="hidden 2xl:table-cell">Cost</th>
                  <th>Margin</th>
                  <th>Popular</th>
                  <th>Available</th>
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {shown.map((i) => {
                    const sel = editing && "id" in editing && editing.id === i.id;
                    return (
                      <motion.tr
                        key={i.id}
                        layout
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => openForEdit(i)}
                        className={cn("cursor-pointer transition-colors hover:bg-muted/40", sel && "bg-brand-soft/60 hover:bg-brand-soft/60", i.soldOut && "text-muted-foreground")}
                      >
                        <td>
                          <div className="flex items-center gap-3">
                            <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-xl", i.soldOut && "grayscale")} aria-hidden>
                              {i.emoji}
                            </span>
                            <div className="min-w-0">
                              <p className={cn("flex items-center gap-1.5 truncate font-medium", !i.soldOut && "text-foreground")}>
                                <span className="truncate">{i.name}</span>
                                {starIdSet.has(i.id) && (
                                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#ecfdf3] px-1.5 py-0.5 text-[10px] font-semibold text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]">
                                    <Star className="size-2.5 fill-current" /> Star
                                  </span>
                                )}
                              </p>
                              <p className="truncate text-xs text-muted-foreground">
                                {sections.find((c) => c.id === i.category)?.label ?? i.category}
                                {i.deal?.length ? " · Deal" : ""}
                                <span className="2xl:hidden"> · {i.station}</span>
                                {i.variants?.length ? ` · ${i.variants.length} sizes` : ""}
                                {i.modifiers?.length ? ` · ${i.modifiers.length} option groups` : ""}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="hidden text-muted-foreground 2xl:table-cell">{i.station}</td>
                        <td className="font-medium whitespace-nowrap tabular-nums">{priceLabel(i, false)}</td>
                        <td className="hidden text-muted-foreground tabular-nums 2xl:table-cell">{fmt(costOf(i))}</td>
                        <td title={`Food cost Rs ${fmt(costOf(i))}`}>
                          <MarginBadge item={i} />
                        </td>
                        <td>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePopular(i.id);
                            }}
                            className="rounded-full p-1.5 hover:bg-muted"
                            aria-pressed={!!i.popular}
                            aria-label={`${i.popular ? "Remove" : "Mark"} ${i.name} as popular`}
                          >
                            <Star className={cn("size-4", i.popular ? "fill-brand text-brand" : "text-muted-foreground/50")} />
                          </button>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <Switch checked={!i.soldOut} onCheckedChange={() => void quickSoldOut(i)} aria-label={`${i.name} available`} />
                        </td>
                      </motion.tr>
                    );
                  })}
                </AnimatePresence>
              </tbody>
            </table>
            {shown.length === 0 && (
              <div className="grid place-items-center gap-2 p-10 text-center">
                <p className="text-sm text-muted-foreground">{items.length === 0 ? "No dishes on the menu yet." : "No dishes match."}</p>
                {items.length === 0 && (
                  <Button
                    type="button"
                    size="sm"
                    className="mt-1 rounded-full bg-brand text-brand-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.97]"
                    onClick={() => setEditing({ draft: blankItem(cat === "all" ? "curries" : cat), key: Date.now() })}
                  >
                    <Plus /> New dish
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* cards (phones) */}
          <div className="grid gap-2 md:hidden">
            {shown.map((i) => (
              <div key={i.id} onClick={() => openForEdit(i)} className="flex items-center gap-3 rounded-2xl border bg-card p-3">
                <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl bg-muted text-2xl", i.soldOut && "grayscale")} aria-hidden>
                  {i.emoji}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 truncate text-sm font-medium">
                    {i.popular && <Star className="size-3 shrink-0 fill-brand text-brand" />}
                    <span className="truncate">{i.name}</span>
                  </p>
                  <p className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    {priceLabel(i)} <MarginBadge item={i} />
                  </p>
                </div>
                <span onClick={(e) => e.stopPropagation()}>
                  <Switch checked={!i.soldOut} onCheckedChange={() => void quickSoldOut(i)} aria-label={`${i.name} available`} />
                </span>
              </div>
            ))}
            {shown.length === 0 && (
              <div className="grid place-items-center gap-2 p-10 text-center">
                <p className="text-sm text-muted-foreground">{items.length === 0 ? "No dishes on the menu yet." : "No dishes match."}</p>
                {items.length === 0 && (
                  <Button
                    type="button"
                    size="sm"
                    className="mt-1 rounded-full bg-brand text-brand-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.97]"
                    onClick={() => setEditing({ draft: blankItem(cat === "all" ? "curries" : cat), key: Date.now() })}
                  >
                    <Plus /> New dish
                  </Button>
                )}
              </div>
            )}
          </div>
            </>
          )}
        </div>
      </div>

      <aside className="mt-px mr-px mb-6 ml-6 hidden md:mt-[calc(5.5rem+1px)] w-[400px] shrink-0 overflow-hidden rounded-[20px] bg-card ring-1 ring-[#ece8e4] lg:block dark:ring-white/[0.07]">
        {!isDesktop ? null : editor ?? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <MousePointerClick className="size-6" />
            </span>
            <p className="text-sm font-medium">Select a dish to edit</p>
            <p className="text-xs text-muted-foreground">Change prices and sizes, set the food cost to see your margin, or switch a dish off when it runs out.</p>
          </div>
        )}
      </aside>

      <Sheet open={!!editor && !isDesktop} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent side="bottom" className="max-h-[92dvh] gap-0 overflow-y-auto overscroll-contain rounded-t-3xl p-0 lg:hidden">
          <SheetTitle className="sr-only">Edit dish</SheetTitle>
          {editor}
        </SheetContent>
      </Sheet>
    </div>
  );
}
