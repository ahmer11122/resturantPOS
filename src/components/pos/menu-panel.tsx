"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Search, Star, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { usePos } from "./pos-store";
import { ItemDialog } from "./item-dialog";
import { categories, fromPrice, needsOptions, type MenuItem } from "@/lib/menu-data";
import { useMenu } from "@/components/menu/menu-store";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";

type CatId = (typeof categories)[number]["id"];

export function MenuPanel() {
  const { state, dispatch } = usePos();
  const { items: menu } = useMenu();
  const [cat, setCat] = useState<CatId>("popular");
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" jumps to search, like most POS and web apps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const inCart = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of state.order.lines) m[l.itemId] = (m[l.itemId] ?? 0) + l.qty;
    return m;
  }, [state.order.lines]);

  const q = query.trim().toLowerCase();
  const items = menu.filter((i) =>
    q ? i.name.toLowerCase().includes(q) : cat === "all" ? true : cat === "popular" ? i.popular : i.category === cat,
  );

  const tap = (item: MenuItem) => {
    if (item.soldOut) return;
    if (needsOptions(item)) return setPicking(item);
    dispatch({
      type: "add",
      line: { key: item.id, itemId: item.id, name: item.name, emoji: item.emoji, station: item.station, modifiers: [], unitPrice: item.price },
    });
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="space-y-3 border-b px-4 pt-4 pb-3 sm:px-6">
        <label className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the menu…"
            className="h-11 rounded-full border-transparent bg-muted/70 pr-10 pl-10 shadow-none focus-visible:border-border focus-visible:bg-background"
          />
          {query ? (
            <button onClick={() => setQuery("")} className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="Clear search">
              <X className="size-4" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 rounded-md border bg-background px-1.5 font-mono text-[11px] text-muted-foreground">/</kbd>
          )}
        </label>

        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6">
          {categories.map((c) => {
            const active = !q && cat === c.id;
            return (
              <button
                key={c.id}
                onClick={() => {
                  setCat(c.id);
                  setQuery("");
                }}
                className={cn(
                  "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
                  active && "text-background hover:text-background",
                )}
              >
                {active && <motion.span layoutId="pos-cat" className="absolute inset-0 rounded-full bg-foreground" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                <span className="relative z-10">{c.emoji}</span>
                <span className="relative z-10">{c.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-24 sm:px-6 lg:pb-6">
        {q && (
          <p className="mb-3 text-sm text-muted-foreground">
            {items.length} result{items.length === 1 ? "" : "s"} for “{query}”
          </p>
        )}
        <motion.div layout className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
          <AnimatePresence mode="popLayout" initial={false}>
            {items.map((item) => {
              const count = inCart[item.id] ?? 0;
              return (
                <motion.button
                  key={item.id}
                  layout
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ type: "spring", stiffness: 460, damping: 34 }}
                  whileTap={item.soldOut ? undefined : { scale: 0.97 }}
                  onClick={() => tap(item)}
                  disabled={item.soldOut}
                  className={cn(
                    "group relative flex flex-col rounded-2xl border bg-card p-3 text-left transition-[border-color,box-shadow] hover:border-foreground/15 hover:shadow-[0_10px_28px_-18px_rgba(60,30,10,0.45)] disabled:cursor-not-allowed",
                    count > 0 && "border-brand/50 ring-1 ring-brand/40",
                  )}
                >
                  <span className={cn("grid aspect-[16/10] place-items-center rounded-xl bg-muted text-4xl transition-transform group-hover:scale-[1.02]", item.soldOut && "opacity-40 grayscale")} aria-hidden>
                    {item.emoji}
                  </span>

                  {item.popular && !item.soldOut && (
                    <span className="absolute top-4 left-4 inline-flex items-center gap-1 rounded-full bg-background/90 px-2 py-0.5 text-[11px] font-medium backdrop-blur">
                      <Star className="size-3 fill-brand text-brand" /> Popular
                    </span>
                  )}
                  {item.soldOut && <span className="absolute top-4 left-4 rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">Sold out</span>}

                  <AnimatePresence>
                    {count > 0 && (
                      <motion.span
                        key={count}
                        initial={{ scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.6, opacity: 0 }}
                        className="absolute top-4 right-4 grid size-7 place-items-center rounded-full bg-brand text-xs font-semibold text-brand-foreground tabular-nums shadow"
                      >
                        {count}
                      </motion.span>
                    )}
                  </AnimatePresence>

                  <span className="mt-3 line-clamp-1 text-sm font-medium">{item.name}</span>
                  <span className="mt-0.5 flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-semibold tabular-nums">
                      {item.variants && <span className="mr-1 text-xs font-normal text-muted-foreground">from</span>}
                      Rs {fmt(fromPrice(item))}
                    </span>
                    {needsOptions(item) && <span className="text-[11px] text-muted-foreground">Options</span>}
                  </span>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </motion.div>
        {items.length === 0 && <p className="py-16 text-center text-sm text-muted-foreground">Nothing matches “{query}”. Try another dish name.</p>}
      </div>

      <ItemDialog item={picking} onClose={() => setPicking(null)} />
    </section>
  );
}
