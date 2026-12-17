"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "@/lib/toast";
import { Angry, Check, ChefHat, Meh, Minus, Plus, Smile, X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { usePos } from "@/components/pos/pos-store";
import { useMenu } from "@/components/menu/menu-store";
import { getSection } from "@/lib/menu-sections";
import { type CategoryId, type MenuItem, type ModifierGroup } from "@/lib/menu-data";
import { CATEGORY_ADD_ONS, DRINK_IDS, SIDE_IDS } from "@/lib/add-ons";
import { DISH_DEAL } from "@/lib/dish-media";
import { defaultMods, withDeal } from "@/lib/cart-helpers";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DishImage } from "./dish-image";

const rs = (n: number) => `Rs ${fmt(n)}`;
const HEAT: Record<string, number> = { mild: 1, medium: 2, hot: 3 };
const QUICK_NOTES = ["Less oil", "No onion", "Extra crispy", "Pack separately"];

/** House copy for dishes that don't have their own description yet. */
const HOUSE_NOTE: Partial<Record<CategoryId, string>> = {
  curries: "Slow-cooked in the karahi with tomato, ginger and green chilli.",
  bbq: "Charcoal-grilled, finished with lemon and our mint chutney.",
  rice: "Dum-cooked basmati, layered with whole spices and a little saffron.",
  breads: "Straight from the tandoor, brushed with butter.",
  fastfood: "Made to order: crisp outside, generous inside.",
  starters: "A light start, made fresh for every table.",
  drinks: "Poured fresh at the bar and served chilled.",
  desserts: "A sweet finish, made in-house every morning.",
};

/* ---------------------------------------------------------------- building blocks */

function Group({ title, required, hint, children }: { title: string; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline gap-2.5">
        <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[#1c1917] dark:text-white">{title}</h3>
        {required !== undefined && (
          <span className={cn("text-[11.5px] font-medium", required ? "text-[#c2410c] dark:text-[#fb923c]" : "text-[#a8a29e]")}>{required ? "Required" : "Optional"}</span>
        )}
        {hint && <span className="ml-auto text-[12px] text-[#a8a29e]">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/** Portion tile: the size and its price; the chosen one is tinted orange with a tick on its corner. */
function SizeTile({ on, label, price, onClick }: { on: boolean; label: string; price: number; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "relative flex items-center justify-center rounded-[14px] border-[1.5px] px-3 py-3.5 text-center transition-colors",
        on ? "border-[#ea580c] bg-[#fff7ed] dark:bg-[#ea580c]/10" : "border-[#e7e5e4] bg-white hover:border-[#d6d3d1] dark:border-white/10 dark:bg-transparent",
      )}
    >
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[14px] font-semibold text-[#1c1917] dark:text-white">{label}</span>
        <span className="mt-0.5 block text-[13px] text-[#57534e] tabular-nums dark:text-white/60">{rs(price)}</span>
      </span>
      {on && (
        <span className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-[#ea580c] text-white ring-2 ring-white dark:ring-card">
          <Check className="size-3" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

/** Outline face for a spice level: smiling (mild), unsure (medium), angry (hot); all in the app's orange. */
function SpiceFace({ level }: { level: number }) {
  const Icon = level <= 1 ? Smile : level === 2 ? Meh : Angry;
  return <Icon className="size-5 shrink-0 text-[#ea580c]" strokeWidth={2} aria-hidden />;
}

/** Segmented control for short single-choice groups. */
function Segmented({ group, value, onChange }: { group: ModifierGroup; value: string; onChange: (id: string) => void }) {
  return (
    <div role="radiogroup" aria-label={group.label} className="grid rounded-[14px] bg-[#f5f5f4] p-1 dark:bg-white/[0.06]" style={{ gridTemplateColumns: `repeat(${group.options.length}, minmax(0, 1fr))` }}>
      {group.options.map((o) => {
        const on = value === o.id;
        const heat = group.id === "spice" ? HEAT[o.id] : 0;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={cn("relative flex h-10 items-center justify-center gap-2 rounded-[10px] text-[13.5px] transition-colors", on ? "font-semibold text-[#1c1917] dark:text-white" : "text-[#78716c] hover:text-[#1c1917] dark:text-white/55")}
          >
            {on && <motion.span layoutId={`seg-${group.id}`} className="absolute inset-0 rounded-[10px] bg-white shadow-[0_1px_3px_rgba(28,25,23,0.12)] dark:bg-white/15" transition={{ type: "spring", stiffness: 520, damping: 38 }} />}
            {heat > 0 && (
              <span className={cn("relative transition-opacity", !on && "opacity-80")}>
                <SpiceFace level={heat} />
              </span>
            )}
            <span className="relative">{o.label}</span>
            {o.price > 0 && <span className="relative text-[11.5px] font-normal text-[#a8a29e]">+{fmt(o.price)}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Chip({ on, label, price, onClick }: { on: boolean; label: string; price: number; onClick: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "flex h-9 items-center gap-1.5 rounded-full border pr-3.5 pl-2.5 text-[13px] transition-colors",
        on ? "border-[#1c1917] bg-[#1c1917] text-white dark:border-white dark:bg-white dark:text-[#1c1917]" : "border-[#e7e5e4] bg-white text-[#44403c] hover:border-[#a8a29e] dark:border-white/10 dark:bg-transparent dark:text-white/80",
      )}
    >
      {on ? <Check className="size-3.5" strokeWidth={2.5} /> : <Plus className="size-3.5 text-[#a8a29e]" strokeWidth={2.5} />}
      <span className={cn(on && "font-medium")}>{label}</span>
      <span className={cn("tabular-nums", on ? "text-white/55 dark:text-[#1c1917]/55" : "text-[#a8a29e]")}>{price ? `+${fmt(price)}` : "free"}</span>
    </button>
  );
}

const MAX_EACH = 9;

/** Orange − n + pill. */
function Counter({ n, onChange, label }: { n: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="flex items-center rounded-full bg-[#ea580c] p-[2px] text-white" onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => onChange(n - 1)} aria-label={`One less ${label}`} className="grid size-7 place-items-center rounded-full hover:bg-white/15">
        <Minus className="size-3.5" strokeWidth={2.4} />
      </button>
      <span className="min-w-4 text-center text-[13px] font-semibold tabular-nums" aria-live="polite">
        {n}
      </span>
      <button type="button" onClick={() => onChange(Math.min(MAX_EACH, n + 1))} aria-label={`One more ${label}`} className="grid size-7 place-items-center rounded-full hover:bg-white/15">
        <Plus className="size-3.5" strokeWidth={2.4} />
      </button>
    </span>
  );
}

/** Add-on tile: tap to add one; once added it shows its own counter, so two garlic mayos is two taps. */
function AddOnTile({ label, price, n, onChange }: { label: string; price: number; n: number; onChange: (n: number) => void }) {
  const on = n > 0;
  const tap = () => onChange(on ? n : 1);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={on}
      aria-label={`${label}${price ? ` plus ${price} rupees` : ", free"}`}
      onClick={tap}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          tap();
        }
      }}
      className={cn(
        "flex h-[72px] cursor-pointer items-center justify-between gap-2 rounded-[18px] border-[1.5px] px-3.5 text-left outline-none transition-colors focus-visible:ring-4 focus-visible:ring-[#ea580c]/20",
        on ? "border-[#ea580c] bg-[#fff7ed] dark:bg-[#ea580c]/10" : "border-[#e4e4e7] bg-white hover:border-[#a1a1aa] dark:border-white/10 dark:bg-transparent",
      )}
    >
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-semibold text-[#18181b] dark:text-white">{label}</span>
        <span className="text-[12.5px] text-[#71717a] dark:text-white/55">{price ? `+Rs ${fmt(price)}` : "Free"}</span>
      </span>
      {on ? (
        <Counter n={n} onChange={onChange} label={label} />
      ) : (
        <span className="grid size-[30px] shrink-0 place-items-center rounded-full bg-[#f4f4f5] text-[#3f3f46] dark:bg-white/10 dark:text-white/80">
          <Plus className="size-4" />
        </span>
      )}
    </div>
  );
}

/** Key for one drink / side in one size, e.g. "pepsi::1.5l". */
const pairKey = (id: string, variantId?: string | null) => `${id}::${variantId ?? ""}`;

/** Price of a drink / side in a size (default options). */
function pairPrice(m: MenuItem, variantId?: string | null) {
  const p = withDeal(m);
  const v = p.variants?.find((x) => x.id === variantId) ?? p.variants?.[0];
  return (v?.price ?? p.price) + defaultMods(p).reduce((a, o) => a + o.price, 0);
}

/** Drink / side card. Bottled drinks show their sizes (300 ml … 2.25 L); each size keeps its own count. */
function MealCard({ item, counts, onQty }: { item: MenuItem; counts: Record<string, number>; onQty: (variantId: string | null, n: number) => void }) {
  const sizes = item.variants && item.variants.length > 1 ? item.variants : null;
  const [size, setSize] = useState<string | null>(item.variants?.[0]?.id ?? null);
  const qty = counts[pairKey(item.id, size)] ?? 0;
  const totalForItem = Object.entries(counts).reduce((a, [k, n]) => (k.startsWith(`${item.id}::`) ? a + n : a), 0);
  const label = item.variants?.find((v) => v.id === size)?.label;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-[14px] border bg-white transition-colors dark:bg-white/[0.03]",
        totalForItem ? "border-[#ea580c] ring-1 ring-[#ea580c]" : "border-[#e7e5e4] dark:border-white/10",
      )}
    >
      <div className="relative">
        <DishImage id={item.id} emoji={item.emoji} alt={item.name} className="aspect-[3/2] w-full" emojiClass="text-3xl" />
        {totalForItem > 0 && (
          <span className="absolute top-1.5 left-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-[#ea580c] px-1 text-[11px] font-semibold text-white tabular-nums">{totalForItem}</span>
        )}
      </div>
      <div className="flex flex-1 flex-col px-2 pt-1.5 pb-2">
        <p className="truncate text-[12.5px] font-medium text-[#1c1917] dark:text-white">{item.name}</p>
        {sizes && (
          <div role="radiogroup" aria-label={`${item.name} size`} className="mt-1 grid grid-cols-2 gap-[3px]">
            {sizes.map((v) => {
              const on = size === v.id;
              const n = counts[pairKey(item.id, v.id)] ?? 0;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSize(v.id)}
                  className={cn(
                    "relative h-[22px] truncate rounded-md border px-0.5 text-[10.5px] font-medium tabular-nums transition-colors",
                    on ? "border-[#1c1917] bg-[#1c1917] text-white dark:border-white dark:bg-white dark:text-[#1c1917]" : "border-[#e7e5e4] text-[#57534e] hover:border-[#a8a29e] dark:border-white/15 dark:text-white/70",
                  )}
                >
                  {v.label}
                  {n > 0 && <span className="absolute -top-1.5 -right-1.5 grid size-3.5 place-items-center rounded-full bg-[#ea580c] text-[8.5px] font-bold text-white">{n}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="mt-auto flex items-center justify-between pt-1.5">
          <span className="text-[12px] text-[#78716c] tabular-nums dark:text-muted-foreground">{rs(pairPrice(item, size))}</span>
          {qty ? (
            <span className="flex items-center gap-1">
              <button type="button" onClick={() => onQty(size, qty - 1)} aria-label={`One less ${item.name} ${label ?? ""}`} className="grid size-6 place-items-center rounded-full border border-[#e7e5e4] hover:border-[#a8a29e] dark:border-white/15">
                <Minus className="size-3" />
              </button>
              <span className="w-4 text-center text-[12px] font-semibold tabular-nums">{qty}</span>
              <button type="button" onClick={() => onQty(size, qty + 1)} aria-label={`One more ${item.name} ${label ?? ""}`} className="grid size-6 place-items-center rounded-full bg-[#1c1917] text-white dark:bg-white dark:text-[#1c1917]">
                <Plus className="size-3" />
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => onQty(size, 1)} aria-label={`Add ${item.name}${label ? ` ${label}` : ""}`} className="grid size-6 place-items-center rounded-full border border-[#e7e5e4] text-[#1c1917] hover:border-[#1c1917] dark:border-white/15 dark:text-white">
              <Plus className="size-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- form */

function AddToCartForm({ item: raw, onDone }: { item: MenuItem; onDone: () => void }) {
  const { dispatch } = usePos();
  const { items: menu } = useMenu();
  const item = useMemo(() => withDeal(raw), [raw]);
  const category = getSection(raw.category);
  // the category's usual add-ons, plus any added on this dish itself
  const ownGroup = raw.modifiers?.find((g) => g.id === "extras" && g.type === "multi");
  const addOns = [...(CATEGORY_ADD_ONS[raw.category] ?? []), ...(ownGroup?.options.map((o) => ({ id: `own-${o.id}`, label: o.label, price: o.price })) ?? [])];

  const [variantId, setVariantId] = useState(item.variants?.[0]?.id ?? null);
  // single-choice groups start on their default (Medium spice), multi-choice groups start empty
  const [mods, setMods] = useState<Record<string, string[]>>(() =>
    Object.fromEntries((item.modifiers ?? []).map((g) => [g.id, g.type === "single" ? [defaultMods({ ...item, modifiers: [g] })[0].id] : []])),
  );
  // add-ons with a count each: { "extra-cheese": 2 }
  const [extras, setExtras] = useState<Record<string, number>>({});
  const [pairs, setPairs] = useState<Record<string, number>>({});
  const [pairTab, setPairTab] = useState<"drinks" | "sides">("drinks");
  const [note, setNote] = useState("");
  const [qty, setQty] = useState(1);

  const drinks = raw.category === "drinks" ? [] : DRINK_IDS.map((id) => menu.find((m) => m.id === id)).filter((m): m is MenuItem => !!m && !m.soldOut);
  const sides =
    raw.category === "drinks" || raw.category === "desserts"
      ? []
      : SIDE_IDS.map((id) => menu.find((m) => m.id === id)).filter((m): m is MenuItem => !!m && !m.soldOut && m.id !== raw.id).slice(0, 5);
  const tab = pairTab === "drinks" && drinks.length ? "drinks" : sides.length ? "sides" : "drinks";
  const rail = tab === "drinks" ? drinks : sides;

  const variant = item.variants?.find((v) => v.id === variantId);
  const cheapest = Math.min(...(item.variants?.map((v) => v.price) ?? [item.price]));
  const chosenMods = (item.modifiers ?? []).flatMap((g) => g.options.filter((o) => mods[g.id]?.includes(o.id)));
  const chosenExtras = addOns.filter((a) => (extras[a.id] ?? 0) > 0).map((a) => ({ ...a, n: extras[a.id] }));
  const extraCount = chosenExtras.reduce((a, e) => a + e.n, 0);
  const extraLabel = (e: { label: string; n: number }) => (e.n > 1 ? `${e.label} ×${e.n}` : e.label);
  const unit = (variant?.price ?? item.price) + chosenMods.reduce((a, o) => a + o.price, 0) + chosenExtras.reduce((a, e) => a + e.price * e.n, 0);

  // drinks / sides chosen, one entry per item and size
  const picks = Object.entries(pairs)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => {
      const [id, vid] = k.split("::");
      return { m: menu.find((x) => x.id === id), vid: vid || null, n };
    })
    .filter((p): p is { m: MenuItem; vid: string | null; n: number } => !!p.m);
  const pairCount = picks.reduce((a, p) => a + p.n, 0);
  const total = unit * qty + picks.reduce((a, p) => a + pairPrice(p.m, p.vid) * p.n, 0);

  // the order as it stands, shown on the photo
  const summary = [variant?.label, ...chosenMods.map((o) => o.label), ...chosenExtras.map(extraLabel)].filter(Boolean).join(" · ");
  const sideSummary = picks
    .map((p) => {
      const v = p.m.variants && p.m.variants.length > 1 ? p.m.variants.find((x) => x.id === p.vid)?.label : null;
      return `${p.n}× ${p.m.name}${v ? ` ${v}` : ""}`;
    })
    .join(", ");

  const toggleMod = (groupId: string, optionId: string, single: boolean) =>
    setMods((m) => {
      const cur = m[groupId] ?? [];
      return { ...m, [groupId]: single ? [optionId] : cur.includes(optionId) ? cur.filter((x) => x !== optionId) : [...cur, optionId] };
    });
  const addQuickNote = (t: string) => setNote((n) => (n.toLowerCase().includes(t.toLowerCase()) ? n : n.trim() ? `${n.trim()}, ${t.toLowerCase()}` : t));

  const submit = () => {
    const trimmed = note.trim();
    dispatch({
      type: "add",
      qty,
      line: {
        // add-ons and a note make the line unique, so a customised plate never merges with a plain one
        key: [item.id, variantId, ...chosenMods.map((o) => o.id), ...chosenExtras.map((e) => `x:${e.id}:${e.n}`), trimmed && `note:${trimmed}`].filter(Boolean).join("|"),
        itemId: item.id,
        name: item.name,
        emoji: item.emoji,
        station: item.station,
        variant: variant?.label,
        modifiers: [...chosenMods.map((o) => o.label), ...chosenExtras.map(extraLabel)],
        unitPrice: unit,
        note: trimmed || undefined,
      },
    });
    // drinks and sides go on their own lines, in the size picked on their card
    for (const pick of picks) {
      const p = withDeal(pick.m);
      const v = p.variants?.find((x) => x.id === pick.vid) ?? p.variants?.[0];
      const dm = defaultMods(p);
      dispatch({
        type: "add",
        qty: pick.n,
        line: {
          key: [p.id, v?.id, ...dm.map((o) => o.id)].filter(Boolean).join("|"),
          itemId: p.id,
          name: p.name,
          emoji: p.emoji,
          station: p.station,
          variant: v?.label,
          modifiers: dm.map((o) => o.label),
          unitPrice: pairPrice(pick.m, v?.id),
        },
      });
    }
    const count = qty + pairCount;
    toast.success(`${item.name} added`, { description: `${count} item${count > 1 ? "s" : ""} · ${rs(total)}` });
    onDone();
  };

  const badge = raw.popular ? "Bestseller" : DISH_DEAL[raw.id] ? `${DISH_DEAL[raw.id]}% off` : null;

  return (
    <div className="grid h-[min(90svh,720px)] md:grid-cols-[minmax(0,41fr)_minmax(0,59fr)]">
      {/* photo side */}
      <div className="relative hidden min-h-0 overflow-hidden md:block">
        <DishImage id={raw.id} emoji={raw.emoji} alt={raw.name} className="size-full" emojiClass="text-8xl" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0c0a09]/90 via-[#0c0a09]/20 to-transparent" />

        <div className="absolute top-5 left-5 flex gap-2">
          {category && <span className="rounded-full bg-white/90 px-3 py-1 text-[12px] font-medium text-[#1c1917]">{category.label}</span>}
          {badge && (
            <span className="flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-[12px] font-medium text-[#1c1917]">
              <span className="size-1.5 rounded-full bg-[#ea580c]" /> {badge}
            </span>
          )}
        </div>

        <div className="absolute inset-x-6 bottom-6 text-white">
          <DialogTitle className="text-[30px] leading-[1.1] font-semibold tracking-[-0.02em] text-white">{raw.name}</DialogTitle>
          <DialogDescription className="mt-2 max-w-[34ch] text-[13.5px] leading-relaxed text-white/75">{raw.description ?? category?.note ?? HOUSE_NOTE[raw.category] ?? "Made fresh to order."}</DialogDescription>
          <div className="mt-3 flex items-center gap-3 text-[13px] text-white/70">
            <span className="text-[20px] font-semibold text-white tabular-nums">{item.variants ? `from ${rs(cheapest)}` : rs(cheapest)}</span>
            <span className="h-3.5 w-px bg-white/30" />
            <span className="flex items-center gap-1.5">
              <ChefHat className="size-4" /> {raw.station}
            </span>
          </div>

          {/* the order as it stands */}
          <div className="mt-4 border-t border-white/15 pt-3.5">
            <p className="text-[11px] font-medium tracking-[0.08em] text-white/55 uppercase">Your order</p>
            <p className="mt-1 text-[13.5px] leading-snug text-white">
              <span className="font-semibold tabular-nums">{qty}×</span> {summary || "Regular"}
            </p>
            <AnimatePresence initial={false}>
              {sideSummary && (
                <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mt-0.5 text-[12.5px] text-white/65">
                  with {sideSummary}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* choices */}
      <div className="flex min-h-0 flex-col bg-white dark:bg-card">
        <div className="flex items-center justify-between gap-3 border-b border-[#f0efed] px-6 py-4 dark:border-white/[0.06]">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] font-semibold tracking-[-0.01em] text-[#1c1917] dark:text-white">
              <span className="md:hidden">{raw.name}</span>
              <span className="hidden md:inline">Customise your order</span>
            </h2>
            <p className="text-[12.5px] text-[#a8a29e]">Pick a portion and heat, then any extras.</p>
          </div>
          <DialogClose className="grid size-9 shrink-0 place-items-center rounded-full border border-[#e7e5e4] text-[#57534e] transition-colors hover:bg-[#f5f5f4] dark:border-white/10 dark:text-white/70 dark:hover:bg-white/[0.06]" aria-label="Close">
            <X className="size-4" />
          </DialogClose>
        </div>

        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {item.variants && (
            <Group title="Choose size" required>
              <div role="radiogroup" aria-label="Size" className={cn("grid gap-2.5", item.variants.length > 2 ? "grid-cols-3" : "grid-cols-2")}>
                {item.variants.map((v) => (
                  <SizeTile key={v.id} on={variantId === v.id} label={v.label} price={v.price} onClick={() => setVariantId(v.id)} />
                ))}
              </div>
            </Group>
          )}

          {item.modifiers?.filter((g) => g.id !== "extras").map((g) =>
            g.type === "single" ? (
              <Group key={g.id} title={g.label} required>
                <Segmented group={g} value={mods[g.id]?.[0] ?? ""} onChange={(id) => toggleMod(g.id, id, true)} />
              </Group>
            ) : (
              <Group key={g.id} title={g.label} required={false} hint={mods[g.id]?.length ? `${mods[g.id].length} selected` : undefined}>
                <div className="flex flex-wrap gap-2">
                  {g.options.map((o) => (
                    <Chip key={o.id} on={mods[g.id]?.includes(o.id) ?? false} label={o.label} price={o.price} onClick={() => toggleMod(g.id, o.id, false)} />
                  ))}
                </div>
              </Group>
            ),
          )}

          {addOns.length > 0 && (
            <Group title="Add-ons" required={false} hint={extraCount ? `${extraCount} added` : "Tap to add"}>
              <div className="grid grid-cols-2 gap-2.5">
                {addOns.map((a) => (
                  <AddOnTile key={a.id} label={a.label} price={a.price} n={extras[a.id] ?? 0} onChange={(n) => setExtras((x) => ({ ...x, [a.id]: Math.max(0, n) }))} />
                ))}
              </div>
            </Group>
          )}

          {(drinks.length > 0 || sides.length > 0) && (
            <section className="space-y-3">
              <div className="flex items-center gap-3">
                <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[#1c1917] dark:text-white">Complete your meal</h3>
                {drinks.length > 0 && sides.length > 0 && (
                  <div className="ml-auto inline-flex rounded-[10px] bg-[#f5f5f4] p-0.5 dark:bg-white/[0.06]">
                    {(["drinks", "sides"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setPairTab(t)}
                        className={cn("h-7 rounded-[8px] px-3 text-[12.5px] capitalize transition-colors", tab === t ? "bg-white font-medium text-[#1c1917] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/15 dark:text-white" : "text-[#78716c] dark:text-muted-foreground")}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {rail.map((m) => (
                  <MealCard key={m.id} item={m} counts={pairs} onQty={(vid, n) => setPairs((p) => ({ ...p, [pairKey(m.id, vid)]: Math.max(0, n) }))} />
                ))}
              </div>
            </section>
          )}

          <Group title="Note for the kitchen" required={false}>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={140}
              placeholder="Allergies, how they like it…"
              className="w-full resize-none rounded-[12px] border border-[#e7e5e4] bg-transparent px-3.5 py-2.5 text-[13.5px] outline-none placeholder:text-[#a8a29e] focus:border-[#1c1917] dark:border-white/10 dark:focus:border-white/50"
            />
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {QUICK_NOTES.map((t) => (
                <button key={t} type="button" onClick={() => addQuickNote(t)} className="text-[12.5px] text-[#78716c] transition-colors hover:text-[#1c1917] dark:hover:text-white">
                  + {t}
                </button>
              ))}
            </div>
          </Group>
        </div>

        {/* footer */}
        <div className="flex items-center gap-3 border-t border-[#f0efed] px-6 py-4 dark:border-white/[0.06]">
          <div className="flex items-center rounded-full border border-[#e7e5e4] p-1 dark:border-white/10">
            <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label="Fewer" className="grid size-9 place-items-center rounded-full transition-colors hover:bg-[#f5f5f4] disabled:opacity-35 dark:hover:bg-white/10">
              <Minus className="size-4" />
            </button>
            <span className="w-8 text-center text-[15px] font-semibold tabular-nums">{qty}</span>
            <button type="button" onClick={() => setQty((q) => q + 1)} aria-label="More" className="grid size-9 place-items-center rounded-full transition-colors hover:bg-[#f5f5f4] dark:hover:bg-white/10">
              <Plus className="size-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={submit}
            disabled={raw.soldOut}
            className="flex h-12 flex-1 items-center justify-between rounded-full bg-[#ea580c] pr-5 pl-6 text-white transition-colors hover:bg-[#c2410c] active:bg-[#9a3412] disabled:opacity-50"
          >
            <span className="text-[14.5px] font-semibold">Add to cart</span>
            <span className="text-[14.5px] font-semibold tabular-nums">{rs(total)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** The terminal's add-to-cart window: photo and summary on the left, choices on the right. */
export function AddToCartDialog({ item, onClose, onAdded }: { item: MenuItem | null; onClose: () => void; onAdded: () => void }) {
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden rounded-[24px] border-0 p-0 shadow-[0_24px_60px_-20px_rgba(12,10,9,0.45)] sm:max-w-[960px]">
        {/* keyed so every dish opens with fresh choices */}
        {item && (
          <AddToCartForm
            key={item.id}
            item={item}
            onDone={() => {
              onClose();
              onAdded();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
