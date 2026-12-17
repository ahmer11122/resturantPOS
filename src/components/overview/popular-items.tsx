"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import { ArrowUpRight, Check, Plus, Search, Star } from "lucide-react";
import { useMenu } from "@/components/menu/menu-store";
import { usePos } from "@/components/pos/pos-store";
import { DishImage } from "@/components/terminal/dish-image";
import { defaultMods, withDeal } from "@/components/terminal/product-list";
import { DISH_DEAL } from "@/lib/dish-media";
import { ratingOf } from "@/lib/overview-data";
import { rs } from "@/lib/format";
import type { MenuItem } from "@/lib/menu-data";
import { cn } from "@/lib/utils";
import { CARD } from "./overview-cards";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";

function ItemCard({ item: raw, index }: { item: MenuItem; index: number }) {
  const { dispatch } = usePos();
  const router = useRouter();
  const [added, setAdded] = useState(false);
  const item = useMemo(() => withDeal(raw), [raw]);
  const variant = item.variants?.[0];
  const mods = defaultMods(item);
  const price = (variant?.price ?? item.price) + mods.reduce((a, o) => a + o.price, 0);
  const was = (raw.variants?.[0]?.price ?? raw.price) + mods.reduce((a, o) => a + o.price, 0);
  const deal = DISH_DEAL[raw.id];

  const add = () => {
    dispatch({
      type: "add",
      line: {
        key: [item.id, variant?.id, ...mods.map((o) => o.id)].filter(Boolean).join("|"),
        itemId: item.id,
        name: item.name,
        emoji: item.emoji,
        station: item.station,
        variant: variant?.label,
        modifiers: mods.map((o) => o.label),
        unitPrice: price,
      },
    });
    setAdded(true);
    setTimeout(() => setAdded(false), 1200);
    toast.success(`${item.name} added to the order`, {
      description: variant ? `${variant.label} · ${rs(price)}` : rs(price),
      action: { label: "Open terminal", onClick: () => router.push("/pos") },
    });
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04 }}
      className="group flex w-[210px] shrink-0 snap-start flex-col rounded-[20px] bg-white p-3.5 ring-1 ring-[#ececf0] transition-shadow hover:shadow-[0_16px_32px_-20px_rgba(0,0,0,0.25)] sm:w-auto dark:bg-white/[0.03] dark:ring-white/[0.06]"
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1 text-[12.5px] font-semibold">
          <Star className="size-3.5 fill-[#f59e0b] text-[#f59e0b]" /> {ratingOf(raw.id).toFixed(1)}
        </span>
        {deal ? <span className="rounded-full bg-[#fff1e8] px-2 py-0.5 text-[10.5px] font-semibold text-[#f26b2a] dark:bg-[#f26b2a]/15">-{deal}%</span> : null}
      </div>
      <div className="relative mx-auto my-2 grid size-[120px] place-items-center">
        <span className="absolute inset-3 translate-y-3 rounded-full bg-black/10 blur-xl" />
        <DishImage
          id={raw.id}
          emoji={raw.emoji}
          alt={raw.name}
          className="relative size-[112px] rounded-full ring-4 ring-white transition-transform duration-500 group-hover:scale-105 group-hover:rotate-6 dark:ring-white/10"
          emojiClass="text-5xl"
        />
      </div>
      <h3 className="truncate text-[14px] font-semibold">{raw.name}</h3>
      <p className="mt-0.5 line-clamp-2 min-h-[34px] text-[12px] leading-[17px] text-muted-foreground">{raw.description ?? `Freshly made ${raw.category === "drinks" ? "at the bar" : `on the ${raw.station.toLowerCase()} line`}, served hot.`}</p>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="min-w-0 leading-tight">
          <span className="block text-[15px] font-semibold tabular-nums">{rs(price)}</span>
          {was !== price && <span className="text-[11.5px] text-muted-foreground tabular-nums line-through">{rs(was)}</span>}
        </div>
        <button
          type="button"
          onClick={add}
          disabled={raw.soldOut}
          className={cn(
            "flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold text-white transition-colors disabled:opacity-40",
            added ? "bg-green-600" : "bg-gradient-to-b from-[#ff9a5c] to-[#f26b2a] shadow-[0_6px_14px_-6px_#f26b2a] hover:brightness-105 dark:bg-none dark:bg-[#e8601f] dark:shadow-none",
          )}
        >
          {added ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
          {raw.soldOut ? "Sold out" : added ? "Added" : "Add"}
        </button>
      </div>
    </motion.article>
  );
}

export function PopularItems() {
  const { items } = useMenu();
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pool = term ? items.filter((i) => `${i.name} ${i.description ?? ""} ${i.category}`.toLowerCase().includes(term)) : items.filter((i) => i.popular && !i.soldOut);
    return pool.slice(0, term ? 8 : 4);
  }, [items, q]);

  return (
    <section className={cn(CARD, "p-4")}>
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-[16px] font-semibold">Popular Items</h2>
        <Link
          href="/items"
          className="flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-b from-[#ff9a5c] to-[#f26b2a] pr-1.5 pl-4 text-[12.5px] font-semibold text-white shadow-[0_8px_18px_-8px_#f26b2a] hover:brightness-105 dark:bg-none dark:bg-[#e8601f] dark:shadow-none"
        >
          Go to Menu
          <span className="grid size-6 place-items-center rounded-full bg-white/25">
            <ArrowUpRight className="size-3.5" />
          </span>
        </Link>
      </div>

      <label className={`${SEARCH_BOX} mt-3 h-10`}>
        <Search className={`${SEARCH_ICON}`} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search dishes, drinks, desserts…"
          className={`${SEARCH_INPUT}`}
        />
      </label>

      {list.length ? (
        <div className="-mx-1 mt-4 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] sm:grid sm:grid-cols-2 sm:overflow-visible lg:grid-cols-4">
          {list.map((i, n) => (
            <ItemCard key={i.id} item={i} index={n} />
          ))}
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">No dish matches “{q}”.</p>
      )}
    </section>
  );
}
