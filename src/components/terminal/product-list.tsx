"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Minus, PenLine, Plus, Search, Sparkles } from "lucide-react";
import { usePos } from "@/components/pos/pos-store";
import { useMenu } from "@/components/menu/menu-store";
import { usePosFavourites } from "@/hooks/use-insights";
import { matchesDishQuery } from "@/lib/dish-search";
import { categories, type CategoryId, type MenuItem } from "@/lib/menu-data";
import { swapSections, useSections } from "@/lib/menu-sections";
import { useContainerColumns, visibleDishes } from "@/lib/use-grid-columns";
import { DISH_DEAL, dealPrice } from "@/lib/dish-media";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { withDeal, defaultMods } from "@/lib/cart-helpers";
import { DishImage } from "./dish-image";
import { toast } from "@/lib/toast";
import { AddToCartDialog } from "./add-to-cart-dialog";
import { CategorySlider } from "./category-slider";
import { ManualItemDialog } from "./manual-item-dialog";
import { useSettings } from "@/lib/use-settings";
import type { SortId } from "./terminal-header";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

type TabId = CategoryId | "all" | "popular";

const TAB_LABEL: Partial<Record<TabId, string>> = { all: "All menu", popular: "Favourites" };

export { withDeal, defaultMods } from "@/lib/cart-helpers";

function Stepper({ value, onChange, min = 1, size = "md" }: { value: number; onChange: (n: number) => void; min?: number; size?: "sm" | "md" }) {
  const btn = cn(
    "grid place-items-center rounded-full border bg-background text-foreground transition-colors hover:bg-muted disabled:opacity-40",
    size === "sm" ? "size-6" : "size-7",
  );
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" className={btn} onClick={() => onChange(value - 1)} disabled={value <= min} aria-label="Decrease quantity">
        <Minus className="size-3" />
      </button>
      <span className="w-5 text-center text-[13px] font-semibold tabular-nums">{value}</span>
      <button type="button" className={btn} onClick={() => onChange(value + 1)} aria-label="Increase quantity">
        <Plus className="size-3" />
      </button>
    </div>
  );
}
export { Stepper };

/**
 * POS product card, "full-photo tile": the dish photo fills the card, a dark fade at the foot
 * carries the name, a short description and the price in white, and a white "+ Add" pill opens
 * the add-to-cart form (it stays "+ Add" even when the dish is already in the order, so another
 * portion or size can be added) and an orange "n in order" tag sits on the photo. Offers and
 * sold-out show as a tag up top.
 */
export function ProductCard({
  item: raw,
  inCart,
  onCustomise,
  photo = true,
}: {
  item: MenuItem;
  inCart: number;
  onCustomise: (i: MenuItem) => void;
  /** Settings › Menu › show dish photos; off gives a flat tile with the dish's emoji */
  photo?: boolean;
}) {
  const item = useMemo(() => withDeal(raw), [raw]);
  const deal = DISH_DEAL[raw.id];
  // shown price: regular size with default options
  const variant = item.variants?.[0];
  const mods = defaultMods(item);
  const unit = (variant?.price ?? item.price) + mods.reduce((a, o) => a + o.price, 0);
  const open = () => !item.soldOut && onCustomise(raw);
  const tag = item.soldOut ? { text: "Sold out", orange: false } : inCart > 0 ? { text: `${inCart} in order`, orange: true } : deal ? { text: `${deal}% off`, orange: false } : null;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2 }}
      className={cn(
        "group @container relative aspect-[4/5] overflow-hidden rounded-[24px] bg-[#e7e5e4] shadow-[0_12px_28px_-16px_rgba(16,24,40,0.45)] transition-[box-shadow,translate] duration-300 hover:-translate-y-0.5 hover:shadow-[0_20px_36px_-18px_rgba(16,24,40,0.55)] dark:bg-white/[0.06]",
        !item.soldOut && "cursor-pointer",
      )}
      onClick={open}
    >
      {/* the photo fills the whole card */}
      {photo ? (
        <DishImage
          id={item.id}
          emoji={item.emoji}
          alt={item.name}
          className={cn("absolute inset-0 size-full transition-transform duration-500 group-hover:scale-[1.04]", item.soldOut && "brightness-75 grayscale")}
          emojiClass="text-6xl"
        />
      ) : (
        <div aria-hidden className={cn("absolute inset-0 grid place-items-center bg-[#3f3a36] pb-[38%] text-6xl", item.soldOut && "grayscale")}>
          {item.emoji}
        </div>
      )}
      {/* dark fade so the white text reads on any photo */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(10,10,10,0.86)_0%,rgba(10,10,10,0.45)_34%,rgba(10,10,10,0)_58%)]" />

      {tag && (
        <span
          className={cn(
            "absolute top-3.5 left-3.5 z-10 rounded-full px-2.5 py-1 text-[11.5px] font-semibold",
            tag.orange ? "bg-[#ea580c] text-white" : "bg-white/92 text-[#18181b]",
          )}
        >
          {tag.text}
        </span>
      )}

      <div className="absolute inset-x-4 bottom-4 z-10 text-white @max-[210px]:inset-x-3 @max-[210px]:bottom-3">
        <h3 className="truncate text-[17px] font-semibold tracking-[-0.01em] @max-[210px]:text-[15px]">{item.name}</h3>
        <p className="mt-0.5 truncate text-[12.5px] text-white/72">{item.description ?? `Freshly made at the ${item.station.toLowerCase()} station, served hot.`}</p>
        <div className="mt-3 flex items-center justify-between gap-2 @max-[210px]:mt-2.5 @max-[210px]:gap-1.5">
          <span className={cn("text-[18px] font-bold whitespace-nowrap tabular-nums @max-[210px]:text-[15px]", item.soldOut && "opacity-60")}>Rs {fmt(unit)}</span>
          {item.soldOut ? null : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                open();
              }}
              aria-haspopup={raw.deal ? undefined : "dialog"}
              className="flex shrink-0 items-center gap-1 rounded-full bg-white/95 px-4 py-[9px] text-[13.5px] @max-[210px]:px-3 @max-[210px]:py-2 @max-[210px]:text-[12.5px] font-semibold whitespace-nowrap text-[#18181b] transition-colors hover:bg-white"
            >
              <Plus className="size-3.5" strokeWidth={2.6} /> Add
            </button>
          )}
        </div>
      </div>
    </motion.article>
  );
}

export function ProductList({ globalQuery, sort, headerAction, onAdded }: { globalQuery: string; sort: SortId; headerAction?: React.ReactNode; onAdded?: () => void }) {
  const { items } = useMenu();
  const { state, dispatch } = usePos();
  const favQuery = usePosFavourites();
  const s = useSettings();
  const [manual, setManual] = useState(false);
  const [tab, setTab] = useState<TabId>("popular");
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const favIds = useMemo(() => {
    const serverIds = favQuery.data?.itemIds ?? [];
    if (serverIds.length > 0) return serverIds;
    return items.filter((i) => i.popular && !i.soldOut).map((i) => i.id);
  }, [favQuery.data?.itemIds, items]);
  const favRank = useMemo(() => new Map(favIds.map((id, idx) => [id, idx])), [favIds]);
  const favSource = favQuery.data?.source ?? "manual";

  /** A deal is fixed by the restaurant, so it goes straight into the cart; other dishes open the form. */
  const pickDish = (item: MenuItem) => {
    // Settings › Menu › ask for size & add-ons: off adds the regular size with its usual options in one tap
    if (!item.deal && !s.askModifiers) {
      const p = withDeal(item);
      const v = p.variants?.[0];
      const dm = defaultMods(p);
      const unit = (v?.price ?? p.price) + dm.reduce((a, o) => a + o.price, 0);
      dispatch({
        type: "add",
        line: { key: [p.id, v?.id, ...dm.map((o) => o.id)].filter(Boolean).join("|"), itemId: p.id, name: p.name, emoji: p.emoji, station: p.station, variant: v?.label, modifiers: dm.map((o) => o.label), unitPrice: unit },
      });
      toast.success(`${item.name} added`, { description: `Rs ${fmt(unit)}${v ? ` · ${v.label}` : ""}` });
      onAdded?.();
      return;
    }
    if (!item.deal) return setPicking(item);
    dispatch({
      type: "add",
      line: { key: item.id, itemId: item.id, name: item.name, emoji: item.emoji, station: item.station, modifiers: [], unitPrice: withDeal(item).price },
    });
    toast.success(`${item.name} added`, { description: `Rs ${fmt(withDeal(item).price)}` });
    onAdded?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        search.current?.focus();
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const el = document.activeElement;
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el?.closest("[role=dialog]")) return;
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const countFor = (id: TabId) => {
    if (id === "all") return items.length;
    if (id === "popular") return favIds.length;
    return items.filter((i) => i.category === id).length;
  };

  const inCart = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of state.order.lines) m.set(l.itemId, (m.get(l.itemId) ?? 0) + l.qty);
    return m;
  }, [state.order.lines]);

  const matches = useMemo(() => {
    const terms = [globalQuery, query].map((x) => x.trim()).filter(Boolean);
    const isSearching = terms.length > 0;
    const list = items.filter(
      (i) =>
        // Settings › Menu › sold-out dishes: hide them, or keep them greyed out
        !(s.soldOut === "hide" && i.soldOut) &&
        (isSearching || tab === "all" ? true : tab === "popular" ? favRank.has(i.id) : i.category === tab) &&
        terms.every((t) => matchesDishQuery(i, t)),
    );
    if (!isSearching && tab === "popular") {
      return [...list].sort((a, b) => (favRank.get(a.id) ?? 999) - (favRank.get(b.id) ?? 999));
    }
    const price = (i: MenuItem) => dealPrice(i.variants?.[0]?.price ?? i.price, DISH_DEAL[i.id]);
    const by: Record<SortId, (a: MenuItem, b: MenuItem) => number> = {
      // same order as the Items page (newest dishes first)
      menu: () => 0,
      popular: (a, b) =>
        Number(!!a.soldOut) - Number(!!b.soldOut) ||
        (favRank.get(a.id) ?? 999) - (favRank.get(b.id) ?? 999) ||
        Number(!!b.popular) - Number(!!a.popular) ||
        Number(!!DISH_DEAL[b.id]) - Number(!!DISH_DEAL[a.id]),
      "price-asc": (a, b) => price(a) - price(b),
      "price-desc": (a, b) => price(b) - price(a),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return [...list].sort(by[sort]);
  }, [items, tab, query, globalQuery, sort, s.soldOut, favRank]);

  // like the Items page: the first two rows of the grid, so both screens show the same dishes
  const [gridRef, columns] = useContainerColumns();
  const shown = useMemo(() => visibleDishes(matches, columns), [matches, columns]);

  const sections = useSections();
  // Favourites first, then All menu, then every section
  const tabs: TabId[] = ["popular", "all", ...sections.map((c) => c.id)];

  return (
    <section aria-labelledby="products-title">
      {/* heading, its tagline, then the search below (same layout as Items) */}
      <div className="mb-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading trail={[{ label: "Sales" }, { label: "Order" }]} title="Product Lists" description="Pick dishes to build the order. Tap Add on a dish to put it in the cart." />
          <div className="flex items-center gap-2">
            {/* Settings › Menu › open-price items */}
            {s.openPrice && (
              <button
                type="button"
                onClick={() => setManual(true)}
                className="flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-medium transition-colors hover:border-[#f2c3a5] hover:bg-[#fff3ea] hover:text-[#c2410c] dark:hover:bg-[#f26b2a]/10 dark:hover:text-[#fdba74]"
              >
                <PenLine className="size-4" /> Open item
              </button>
            )}
            {headerAction}
          </div>
        </div>
        <label className="relative block w-full sm:w-[440px]">
          <Search className={`${SEARCH_FIELD_ICON}`} />
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder='Search food (try "chai", "roti", "murghi")'
            className={`${SEARCH_FIELD} h-11 pr-12`}
          />
          <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-[#ddd5cd] bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground sm:inline-block dark:border-white/15 dark:bg-white/[0.06]">
            /
          </kbd>
        </label>
      </div>

      {/* category picker: round dish photos */}
      <CategorySlider
        value={tab}
        onChange={(id) => setTab(id as TabId)}
        // drag a category (or Alt + arrow keys) to trade places; the order is shared with the Menu screen
        onSwap={(a, b) => swapSections(a as CategoryId, b as CategoryId)}
        options={tabs.map((id) => {
          const c = categories.find((x) => x.id === id) ?? sections.find((x) => x.id === id)!;
          return { id, label: TAB_LABEL[id] ?? c.label, emoji: id === "popular" ? "⭐" : c.emoji, count: countFor(id) };
        })}
      />

      {tab === "popular" && !query.trim() && !globalQuery.trim() && favIds.length > 0 && (
        <div className="mb-3 flex items-center gap-2 text-[12px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#fff3eb] px-2.5 py-0.5 font-medium text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
            <Sparkles className="size-3" />
            {favSource === "sales" ? "Auto-updated from top sellers" : "Marked popular"}
          </span>
        </div>
      )}

      {/* cards sit straight on the page; room below so their shadows are not clipped. From md the grid runs edge to edge so the
          last column lines up with the top bar (the shadows don't reach sideways) */}
      <div ref={gridRef} className="@container px-0.5 pb-3 md:px-0">
        {shown.length ? (
          <motion.div layout className="grid grid-cols-2 gap-3 @[600px]:grid-cols-3 @[600px]:gap-4 @[780px]:grid-cols-4 @[1100px]:grid-cols-5 @[1400px]:gap-5 @[1600px]:grid-cols-6 @[1950px]:grid-cols-7">
            <AnimatePresence mode="popLayout">
              {shown.map((i) => (
                <ProductCard key={i.id} item={i} inCart={inCart.get(i.id) ?? 0} onCustomise={pickDish} photo={s.showPhotos} />
              ))}
            </AnimatePresence>
          </motion.div>
        ) : (
          <div className="grid place-items-center gap-2 py-16 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-card text-muted-foreground">
              <Search className="size-5" />
            </span>
            {!query.trim() && !globalQuery?.trim() && tab === "popular" ? (
              <>
                <p className="text-[13px] font-medium">No favourites yet</p>
                <p className="text-[12px] text-muted-foreground">Top sellers appear here automatically once orders close.</p>
                <button
                  type="button"
                  onClick={() => setTab("all")}
                  className="mt-1 inline-flex h-9 items-center rounded-full border border-[#e7e1da] bg-white px-4 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f3efeb] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.06]"
                >
                  Show all menu
                </button>
              </>
            ) : !query.trim() && !globalQuery?.trim() && sections.some((c) => c.id === tab && c.custom) ? (
              <>
                <p className="text-[13px] font-medium">No dishes in {sections.find((c) => c.id === tab)?.label} yet</p>
                <p className="text-[12px] text-muted-foreground">Add one from Menu, then Add item.</p>
              </>
            ) : (
              <>
                <p className="text-[13px] font-medium">No dishes found</p>
                <p className="text-[12px] text-muted-foreground">Try another name or Roman-Urdu word like &ldquo;chai&rdquo; or &ldquo;roti&rdquo;.</p>
              </>
            )}
          </div>
        )}
        {matches.length > shown.length && (
          <p className="mt-5 text-center text-[12.5px] text-muted-foreground">
            Showing {shown.length} of {matches.length} · search or pick a category to find the rest
          </p>
        )}
      </div>

      <AddToCartDialog item={picking} onClose={() => setPicking(null)} onAdded={() => onAdded?.()} />
      <ManualItemDialog open={manual} onOpenChange={setManual} />
    </section>
  );
}
