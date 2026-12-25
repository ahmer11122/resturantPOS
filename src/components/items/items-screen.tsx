"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, Check, Flame, Gift, LayoutGrid, List, Minus, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Star, Trash2, Undo2, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Pager } from "@/components/pager";
import { useMenu } from "@/components/menu/menu-store";
import { MenuSuggestionsPanel } from "@/components/menu/menu-suggestions";
import { DishImage } from "@/components/terminal/dish-image";
import { useMenuSuggestions } from "@/hooks/use-insights";
import { matchesDishQuery } from "@/lib/dish-search";
import { type CategoryId, type MenuItem } from "@/lib/menu-data";
import { sectionLabel, useSections, swapSections } from "@/lib/menu-sections";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AddItemScreen } from "./add-item-screen";
import { DealScreen } from "./deal-screen";
import { CategorySlider } from "@/components/terminal/category-slider";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

const fromPrice = (i: MenuItem) => (i.variants?.length ? Math.min(...i.variants.map((v) => v.price)) : i.price);

type View = "grid" | "list";

/* ---------------------------------------------------------------- pieces */

/**
 * Catalogue card: the dish photo fills the card; name, description, price and the on-sale switch sit
 * on a dark fade at the foot. Hovering shows a three-dot button for edit and delete.
 */
function ItemCard({ item, isStar, onToggleSold, onEdit, onDelete }: { item: MenuItem; isStar?: boolean; onToggleSold: () => void; onEdit: () => void; onDelete: () => void }) {
  return (
    <motion.article
      layout
      id={`item-${item.id}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      className="group relative isolate aspect-[4/5] overflow-hidden rounded-[24px] bg-[#1c1917] shadow-[0_1px_2px_rgba(16,24,40,0.06),0_14px_30px_-18px_rgba(16,24,40,0.4)] transition-[box-shadow,translate] duration-300 hover:-translate-y-0.5 hover:shadow-[0_2px_4px_rgba(16,24,40,0.06),0_22px_40px_-20px_rgba(16,24,40,0.5)]"
    >
      <DishImage
        id={item.id}
        emoji={item.emoji}
        alt={item.name}
        className={cn("absolute inset-0 -z-10 size-full transition-transform duration-500 group-hover:scale-[1.05]", item.soldOut && "grayscale")}
        emojiClass="text-6xl"
      />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[62%] bg-gradient-to-t from-black/90 via-black/55 to-transparent" />

      {/* top: sold out, star, deal, and the actions button on hover */}
      <div className="absolute inset-x-3 top-3 flex items-start gap-1.5">
        {item.soldOut && <span className="flex h-7 items-center rounded-full bg-[#dc2626]/90 px-2.5 text-[12px] font-semibold text-white backdrop-blur-md">Sold out</span>}
        {!item.soldOut && isStar && (
          <span className="flex h-7 items-center gap-1 rounded-full bg-[#15803d]/90 px-2.5 text-[11.5px] font-semibold text-white backdrop-blur-md">
            <Star className="size-3 fill-current" /> Star
          </span>
        )}
        {item.deal && !item.soldOut && (
          <span className="flex h-7 items-center gap-1 rounded-full bg-[#ea580c] px-2.5 text-[12px] font-semibold text-white">
            <Gift className="size-3.5" /> Deal
          </span>
        )}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`More actions for ${item.name}`}
              className="ml-auto grid size-8 place-items-center rounded-full bg-black/35 text-white opacity-0 ring-1 ring-white/25 backdrop-blur-md transition-[opacity,transform,background-color] group-hover:opacity-100 hover:scale-105 focus-visible:opacity-100 active:scale-95 data-[state=open]:bg-white data-[state=open]:text-[#18181b] data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <MoreHorizontal className="size-[17px]" strokeWidth={2.4} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 rounded-2xl p-1.5">
            <DropdownMenuItem onSelect={onEdit} className="gap-2.5 rounded-xl py-2">
              <Pencil className="size-4" /> Edit item
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onDelete} className="gap-2.5 rounded-xl py-2 text-[#dc2626] focus:bg-[#fef2f2] focus:text-[#dc2626] dark:focus:bg-red-500/10 dark:text-[#f87171] dark:focus:text-[#f87171]">
              <Trash2 className="size-4 text-current" /> Delete item
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* foot */}
      <div className="absolute inset-x-0 bottom-0 px-5 pb-5 text-white">
        <h3 className="truncate text-[18px] leading-tight font-bold tracking-[-0.02em] drop-shadow-sm">{item.name}</h3>
        <p className="mt-1.5 truncate text-[13px] text-white/65">{item.description || "No description yet"}</p>
        <div className="mt-4 flex h-8 items-center justify-between gap-3">
          <p className="text-[19px] font-bold tracking-[-0.02em] whitespace-nowrap tabular-nums">Rs {fmt(fromPrice(item))}</p>
          <Switch
            checked={!item.soldOut}
            onCheckedChange={onToggleSold}
            aria-label={`${item.name} available to order`}
            title={item.soldOut ? "Sold out" : "On sale"}
            className="cursor-pointer border-2 ring-1 ring-white/45 data-[size=default]:h-[22px] data-[size=default]:w-10 data-checked:bg-[#18181b] data-unchecked:bg-white/35 data-unchecked:backdrop-blur-md dark:data-checked:bg-[#18181b] dark:data-unchecked:bg-white/35 [&>[data-slot=switch-thumb]]:!size-[18px] [&>[data-slot=switch-thumb]]:!bg-white [&>[data-slot=switch-thumb][data-state=checked]]:!translate-x-[18px]"
          />
        </div>
      </div>
    </motion.article>
  );
}

/** Table checkbox: empty, ticked, or a dash when only some rows are picked. */
function Tick({ state, label, onClick, className }: { state: boolean | "mixed"; label: string; onClick: (e: React.MouseEvent) => void; className?: string }) {
  const on = state !== false;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "grid size-[18px] shrink-0 place-items-center rounded-[6px] border transition-[background-color,border-color,opacity,box-shadow] outline-none focus-visible:ring-4 focus-visible:ring-[#ea580c]/20",
        on ? "border-[#ea580c] bg-[#ea580c] text-white shadow-[0_1px_2px_rgba(234,88,12,0.35)]" : "border-[#d4d4d8] bg-white hover:border-[#a1a1aa] dark:border-white/25 dark:bg-transparent",
        className,
      )}
    >
      {state === "mixed" ? <Minus className="size-3" strokeWidth={3.5} /> : on ? <Check className="size-3" strokeWidth={3.5} /> : null}
    </button>
  );
}

function ItemRow({
  item,
  isStar,
  onToggleSold,
  picked,
  picking,
  onPick,
}: {
  item: MenuItem;
  isStar?: boolean;
  onToggleSold: () => void;
  picked: boolean;
  /** some row is picked, so every checkbox stays visible */
  picking: boolean;
  onPick: (shift: boolean) => void;
}) {
  return (
    <motion.tr
      layout
      id={`item-${item.id}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      aria-selected={picked}
      className={cn(
        "group transition-colors",
        picked ? "bg-[#fff7ed] dark:bg-[#ea580c]/10" : "hover:bg-[#fafafa] dark:hover:bg-white/[0.02]",
      )}
    >
      <td className="h-[72px] pl-4">
        <Tick
          state={picked}
          label={`Select ${item.name}`}
          onClick={(e) => onPick(e.shiftKey)}
          // shown on hover, or always once anything is picked (and on touch screens)
          className={cn(!picked && !picking && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100")}
        />
      </td>
      <td className="pl-1 !text-left">
        <div className="flex items-center gap-3">
          <DishImage id={item.id} emoji={item.emoji} alt={item.name} className={cn("size-11 shrink-0 rounded-xl", item.soldOut && "grayscale")} emojiClass="text-xl" />
          <div className="min-w-0 leading-tight">
            <p className="flex items-center gap-1.5 truncate text-[13.5px] font-semibold">
              <span className="truncate">{item.name}</span>
              {isStar && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#ecfdf3] px-1.5 py-0.5 text-[10px] font-semibold text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]">
                  <Star className="size-2.5 fill-current" /> Star
                </span>
              )}
            </p>
            <p className="truncate text-[12px] text-[#a1a1aa]">{item.description ?? "—"}</p>
          </div>
        </div>
      </td>
      <td className="text-[#52525b] dark:text-white/70">{sectionLabel(item.category)}</td>
      <td className="text-[#52525b] dark:text-white/70">{item.station}</td>
      <td className="font-semibold whitespace-nowrap tabular-nums">Rs {fmt(fromPrice(item))}</td>
      <td>
        <Switch checked={!item.soldOut} onCheckedChange={onToggleSold} aria-label={`${item.name} available`} />
      </td>
    </motion.tr>
  );
}

/**
 * Confirm before deleting. Follows the usual guidance for destructive dialogs (NN/g, Apple HIG):
 * names the exact dish with its photo, category and price; one line on what happens; Cancel is
 * focused by default and Delete repeats the verb; undo is offered right after.
 */
function DeleteDialog({ items, onCancel, onConfirm }: { items: MenuItem[]; onCancel: () => void; onConfirm: () => void }) {
  const one = items[0];
  const many = items.length > 1;
  return (
    <AlertDialog open={items.length > 0} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialogContent className="block w-[calc(100%-2rem)] max-w-[400px] gap-0 overflow-hidden rounded-[28px] border-0 p-0 shadow-[0_24px_70px_-20px_rgba(24,24,27,0.45)] ring-1 ring-black/[0.06] data-[size=default]:max-w-[400px] data-[size=default]:sm:max-w-[400px] dark:ring-white/10">
        {one && (
          <div className="flex flex-col items-center px-8 pt-9 text-center">
            {/* the dish being deleted */}
            <div className="relative">
              {many ? (
                <div className="flex">
                  {items.slice(0, 3).map((i, n) => (
                    <span key={i.id} className={cn("block size-[72px] overflow-hidden rounded-[20px] ring-4 ring-white dark:ring-popover", n > 0 && "-ml-6")} style={{ zIndex: 5 - n, rotate: `${(n - 1) * 6}deg` }}>
                      <DishImage id={i.id} emoji={i.emoji} alt="" className="size-full" emojiClass="text-3xl" />
                    </span>
                  ))}
                </div>
              ) : (
                <span className="block size-[84px] overflow-hidden rounded-[24px] shadow-[0_10px_24px_-12px_rgba(24,24,27,0.45)] ring-1 ring-black/[0.06]">
                  <DishImage id={one.id} emoji={one.emoji} alt="" className="size-full" emojiClass="text-4xl" />
                </span>
              )}
            </div>

            <AlertDialogTitle className="mt-6 text-[19px] leading-snug font-semibold tracking-[-0.02em] text-[#18181b] dark:text-white">
              {many ? `Delete ${items.length} items?` : `Delete ${one.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-2 max-w-[30ch] text-[14px] leading-relaxed text-[#71717a] dark:text-white/60">
              {many ? "They'll be removed" : "It'll be removed"} from the POS and the Menu list. Orders already placed stay as they are.
            </AlertDialogDescription>
          </div>
        )}

        {/* actions: Cancel is the safe default */}
        <div className="grid grid-cols-2 gap-3 px-8 pt-8">
          <AlertDialogCancel
            autoFocus
            className="h-12 rounded-full! border-0 bg-[#f4f4f5]! text-[14px] font-semibold text-[#18181b] shadow-none transition-colors hover:bg-[#e8e8ea]! focus-visible:ring-4 focus-visible:ring-[#18181b]/10 dark:bg-white/10! dark:text-white dark:hover:bg-white/15!"
          >
            Cancel
          </AlertDialogCancel>
          <button
            type="button"
            onClick={onConfirm}
            className="h-12 rounded-full bg-[#dc2626] text-[14px] font-semibold text-white transition-colors hover:bg-[#c81e1e] focus-visible:ring-4 focus-visible:ring-red-500/25 focus-visible:outline-none active:bg-[#b91c1c]"
          >
            Delete
          </button>
        </div>
        <p className="flex items-center justify-center gap-1.5 px-8 pt-5 pb-7 text-[12px] text-[#a1a1aa]">
          <Undo2 className="size-3.5" /> You&apos;ll have a few seconds to undo
        </p>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------------------------------------------------------------- screen */

/** Items: the whole menu as a catalogue, with search, category filter, on/off switches and Add item. */
export function ItemsScreen() {
  const { items, isLoading, isError, error, refetch, toggleSoldOut, removeMany, restore } = useMenu();
  // the item waiting on the delete confirmation
  const [confirming, setConfirming] = useState<string[]>([]);
  const sections = useSections();
  const suggestionsQuery = useMenuSuggestions();
  const starIdSet = useMemo(() => new Set(suggestionsQuery.data?.starIds ?? []), [suggestionsQuery.data?.starIds]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [dealing, setDealing] = useState(false);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<CategoryId | "all">("all");
  const [view, setView] = useState<View>("grid");
  // an edited card to scroll back into view (no highlight)
  const reveal = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    return items.filter(
      (i) =>
        (cat === "all" || i.category === cat) &&
        (!query.trim() || matchesDishQuery({ ...i, category: `${i.category} ${i.station}` }, query)),
    );
  }, [items, cat, query]);

  // pagination, shared by Grid and List: back to page 1 whenever the filter changes
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const cur = Math.min(page, pages);
  const shown = useMemo(() => matches.slice((cur - 1) * pageSize, cur * pageSize), [matches, cur, pageSize]);
  const listKey = `${cat}|${query}|${pageSize}`;
  const [seenKey, setSeenKey] = useState(listKey);
  if (seenKey !== listKey) {
    setSeenKey(listKey);
    setPage(1);
  }

  // same round photo picker as the POS terminal: All menu, Popular, then each section
  const sliderOptions = useMemo(
    () => [
      { id: "all", label: "All menu", emoji: "🍽️", count: items.length },
      ...sections.map((c) => ({ id: c.id, label: c.label, emoji: c.emoji, count: items.filter((i) => i.category === c.id).length })),
    ],
    [items, sections],
  );

  // list view: rows picked for bulk actions (only the ones still shown count)
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const lastPick = useRef<number | null>(null);
  const pickedShown = shown.filter((i) => picked.has(i.id));
  const allPicked = shown.length > 0 && pickedShown.length === shown.length;
  const headState: boolean | "mixed" = allPicked ? true : pickedShown.length ? "mixed" : false;
  // header cells stick to the top of the page while scrolling, so the selection bar stays in reach
  const stick = cn(
    "sticky top-0 z-20 border-b first:rounded-tl-[18px] last:rounded-tr-[18px]",
    "bg-[#faf9f7] dark:bg-[#232020]",
    pickedShown.length && "text-[#18181b] dark:text-white",
  );
  const clearPicks = () => {
    setPicked(new Set());
    lastPick.current = null;
  };

  // picks belong to the page they were made on, so Delete never touches rows that are out of sight
  const goPage = (n: number) => {
    setPage(n);
    clearPicks();
    // a new page starts at its first item: bring the list's top back into view when it has scrolled away
    const el = listRef.current;
    if (el && el.getBoundingClientRect().top < 72) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pager = {
    noun: "item",
    from: matches.length ? (cur - 1) * pageSize + 1 : 0,
    to: Math.min(cur * pageSize, matches.length),
    total: matches.length,
    page: cur,
    pages,
    pageSize,
    onPage: goPage,
    onPageSize: (n: number) => {
      setPageSize(n);
      clearPicks();
    },
  };

  /** Tick a row; with Shift, tick (or untick) every row between it and the last one clicked. */
  const pick = (index: number, shift: boolean) => {
    const id = shown[index].id;
    const turnOn = !picked.has(id);
    setPicked((prev) => {
      const next = new Set(prev);
      const from = shift && lastPick.current !== null ? Math.min(lastPick.current, index) : index;
      const to = shift && lastPick.current !== null ? Math.max(lastPick.current, index) : index;
      for (let n = from; n <= to; n++) {
        if (turnOn) next.add(shown[n].id);
        else next.delete(shown[n].id);
      }
      return next;
    });
    lastPick.current = index;
  };

  /** Put every picked row on sale, or mark them all sold out. */
  const setSoldOut = (soldOut: boolean) => {
    const hit = pickedShown.filter((i) => !!i.soldOut !== soldOut);
    hit.forEach((i) => toggleSoldOut(i.id));
    toast.success(`${pickedShown.length} item${pickedShown.length === 1 ? "" : "s"} ${soldOut ? "marked sold out" : "on sale"}`);
    clearPicks();
  };

  // list keys: Esc clears the picks, Delete asks to delete them
  useEffect(() => {
    if (view !== "list" || !picked.size || confirming.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, [role=menu], [role=dialog], [role=alertdialog]")) return;
      if (e.key === "Escape") {
        setPicked(new Set());
        lastPick.current = null;
      }
      if (e.key === "Delete") {
        const ids = items.filter((i) => picked.has(i.id)).map((i) => i.id);
        if (ids.length) setConfirming(ids);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, picked, confirming.length, items]);

  const confirmItems = useMemo(() => confirming.map((id) => items.find((i) => i.id === id)).filter((i): i is MenuItem => !!i), [confirming, items]);

  /** Delete after the confirm, then offer Undo for a few seconds (puts everything back in place). */
  const deleteConfirmed = () => {
    const removed = removeMany(confirming);
    setConfirming([]);
    clearPicks();
    if (!removed.length) return;
    toast.success(removed.length === 1 ? `${removed[0].item.name} deleted` : `${removed.length} items deleted`, {
      description: "Removed from the POS and Menu.",
      action: {
        label: "Undo",
        onClick: () => {
          restore(removed);
          toast.success(removed.length === 1 ? `${removed[0].item.name} is back` : `${removed.length} items are back`);
        },
      },
    });
  };

  // bring a just-added item into view, turning to the page it is on first
  useEffect(() => {
    const id = reveal.current;
    if (!id || adding || editing || dealing) return;
    const frame = requestAnimationFrame(() => {
      reveal.current = null;
      const at = matches.findIndex((i) => i.id === id);
      if (at >= 0) setPage(Math.floor(at / pageSize) + 1);
      // once that page has rendered
      setTimeout(() => document.getElementById(`item-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
    });
    return () => cancelAnimationFrame(frame);
  }, [adding, editing, dealing, matches, pageSize]);

  if (dealing || editing?.deal) {
    return (
      <div className="flex h-[calc(100dvh-4rem)] min-h-0 flex-col overflow-hidden md:h-[calc(100dvh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] md:[clip-path:inset(5.5rem_0_0_0_round_22px)]">
        <DealScreen
          key={editing?.id ?? "new-deal"}
          editing={editing ?? undefined}
          onClose={() => {
            setDealing(false);
            setEditing(null);
          }}
          onSaved={(deal) => {
            const wasNew = !editing;
            setDealing(false);
            setEditing(null);
            if (wasNew) {
              setCat(deal.category);
              setQuery("");
            }
            reveal.current = deal.id;
          }}
        />
      </div>
    );
  }

  if (adding || editing) {
    return (
      <div className="flex h-[calc(100dvh-4rem)] min-h-0 flex-col overflow-hidden md:h-[calc(100dvh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] md:[clip-path:inset(5.5rem_0_0_0_round_22px)]">
        <AddItemScreen
          // a fresh form for each dish
          key={editing?.id ?? "new"}
          editing={editing ?? undefined}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSaved={(item) => {
            const wasNew = !editing;
            setAdding(false);
            setEditing(null);
            if (wasNew) {
              setCat("all");
              setQuery("");
            }
            // new or edited, it is just a normal card; the page scrolls it into view
            reveal.current = item.id;
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-4rem)] min-h-0 flex-col md:h-[calc(100dvh-1.25rem)]">
      <div className="min-h-0 flex-1 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom))] md:pt-[5.5rem] md:scroll-pt-[5.5rem] [scrollbar-width:thin]">
        <div className="space-y-5 p-4 sm:p-6 md:px-px md:pt-px">
          {/* heading */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <ScreenHeading trail={[{ label: "Restaurant" }, { label: "Menu" }]} title="Menu" description="Add new dishes, set what's on sale and pick your bestsellers." />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDealing(true)}
                className="flex h-11 items-center gap-2 rounded-full border border-[#e4e4e7] bg-white pr-5 pl-4 text-[14px] font-semibold text-[#18181b] transition-colors hover:border-[#a1a1aa] hover:bg-[#fafafa] dark:border-white/10 dark:bg-card dark:text-white dark:hover:bg-white/[0.06]"
              >
                <Gift className="size-4 text-[#ea580c]" strokeWidth={2.2} /> Add deal
              </button>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex h-11 items-center gap-2 rounded-full bg-[#ea580c] pr-5 pl-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#c2410c]"
              >
                <Plus className="size-4" strokeWidth={2.5} /> Add item
              </button>
            </div>
          </div>

          {/* tools */}
          <div className="flex flex-wrap items-center gap-3">
            <label className={`${SEARCH_BOX} h-10 flex-1 sm:max-w-sm`}>
              <Search className={`${SEARCH_ICON}`} />
              <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search items" className={`${SEARCH_INPUT}`} />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="grid size-6 place-items-center rounded-full hover:bg-[#f4f4f5] dark:hover:bg-white/10">
                  <X className="size-3.5" />
                </button>
              )}
            </label>
            <div className="ml-auto inline-flex rounded-full bg-[#f4f4f5] p-1 dark:bg-white/[0.06]" role="tablist" aria-label="View">
              {(
                [
                  ["grid", LayoutGrid, "Grid"],
                  ["list", List, "List"],
                ] as const
              ).map(([id, Icon, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={view === id}
                  onClick={() => {
                    setView(id);
                    clearPicks();
                  }}
                  className={cn("relative flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium", view === id ? "text-[#18181b] dark:text-white" : "text-[#71717a]")}
                >
                  {view === id && <motion.span layoutId="items-view" className="absolute inset-0 rounded-full bg-white shadow-sm dark:bg-white/15" />}
                  <Icon className="relative size-3.5" />
                  <span className="relative">{label}</span>
                </button>
              ))}
            </div>
          </div>

          <CategorySlider options={sliderOptions} value={cat} onChange={(id) => setCat(id as CategoryId | "all")} onSwap={(a, b) => swapSections(a as CategoryId, b as CategoryId)} />

          <MenuSuggestionsPanel compact />

          {/* items: an @container for the grid's column count, shared by Grid and List */}
          <div ref={listRef} className="@container scroll-mt-5">
          {isLoading ? (
            view === "grid" ? (
              <div aria-busy="true" aria-label="Loading menu items" className="grid grid-cols-2 gap-4 @[600px]:grid-cols-3 @[780px]:grid-cols-4 @[1100px]:grid-cols-5 @[1600px]:grid-cols-6 @[1950px]:grid-cols-7">
                {Array.from({ length: 10 }, (_, i) => (
                  <Skeleton key={i} className="aspect-[4/5] rounded-[24px]" />
                ))}
              </div>
            ) : (
              <Skeleton aria-busy="true" aria-label="Loading menu items" className="h-[520px] w-full rounded-[18px]" />
            )
          ) : isError ? (
            <div className="grid place-items-center gap-3 rounded-[20px] border border-[#e4e4e7] bg-white px-6 py-20 text-center dark:border-white/10 dark:bg-card">
              <span className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
                <AlertCircle className="size-6" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[16px] font-semibold text-[#18181b] dark:text-white">Unable to load menu items</h2>
                <p className="max-w-sm text-[13.5px] text-[#71717a] dark:text-white/60">
                  {error?.message || "Check your connection and try again. Your catalogue will appear once the server responds."}
                </p>
              </div>
              <button
                type="button"
                onClick={refetch}
                className="mt-1 inline-flex h-10 items-center gap-2 rounded-full bg-[#18181b] px-5 text-[13.5px] font-semibold text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#27272a] active:scale-[0.97] dark:bg-white dark:text-[#18181b] dark:hover:bg-white/90"
              >
                <RefreshCw className="size-4" /> Retry
              </button>
            </div>
          ) : matches.length === 0 ? (
            <div className="grid place-items-center gap-3 rounded-[20px] border border-dashed border-[#e4e4e7] py-16 text-center dark:border-white/10">
              <span className="grid size-12 place-items-center rounded-full bg-[#f4f4f5] dark:bg-white/10">
                <Flame className="size-5 text-[#a1a1aa]" />
              </span>
              <p className="text-[14px] font-medium">
                {items.length === 0
                  ? "No items on the menu yet"
                  : query
                    ? `No items match “${query}”`
                    : "No items in this category yet"}
              </p>
              <button type="button" onClick={() => setAdding(true)} className="flex h-10 items-center gap-2 rounded-full bg-[#18181b] px-4 text-[13px] font-semibold text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#27272a] active:scale-[0.97] dark:bg-white dark:text-[#18181b]">
                <Plus className="size-4" /> Add item
              </button>
            </div>
          ) : view === "grid" ? (
            <>
              <div key={cur} className="grid grid-cols-2 gap-4 @[600px]:grid-cols-3 @[780px]:grid-cols-4 @[1100px]:grid-cols-5 @[1600px]:grid-cols-6 @[1950px]:grid-cols-7">
                <AnimatePresence mode="popLayout">
                  {shown.map((i) => (
                    <ItemCard key={i.id} item={i} isStar={starIdSet.has(i.id)} onToggleSold={() => toggleSoldOut(i.id)} onEdit={() => setEditing(i)} onDelete={() => setConfirming([i.id])} />
                  ))}
                </AnimatePresence>
              </div>
              <Pager {...pager} className="mt-5 px-1" />
            </>
          ) : (
            <div className="rounded-[18px] bg-white ring-1 ring-[#ececee] max-lg:overflow-x-auto lg:overflow-clip dark:bg-card dark:ring-white/[0.07]">
              <table className="data-table w-full min-w-[760px] table-fixed">
                <colgroup>
                  <col className="w-14" />
                  <col />
                  <col className="w-[22%]" />
                  <col className="w-[14%]" />
                  <col className="w-[14%]" />
                  <col className="w-28" />
                </colgroup>
                <thead>
                  <tr>
                    <th className={cn(stick, "pl-4")}>
                      <Tick state={headState} label={allPicked ? "Unselect all" : "Select all shown"} onClick={() => (allPicked ? clearPicks() : setPicked(new Set(shown.map((i) => i.id))))} />
                    </th>
                    {pickedShown.length ? (
                      // selection bar, in place of the column labels
                      <th colSpan={5} className={cn(stick, "pr-5 pl-1 font-normal tracking-normal normal-case")}>
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-[#18181b] tabular-nums dark:text-white">{pickedShown.length} selected</span>
                          {!allPicked && (
                            <button type="button" onClick={() => setPicked(new Set(shown.map((i) => i.id)))} className="rounded-full px-2 py-1 text-[12.5px] font-medium text-[#c2410c] hover:bg-[#ffedd5] dark:text-[#fb923c] dark:hover:bg-[#ea580c]/15">
                              Select all {shown.length}
                            </button>
                          )}
                          <button type="button" onClick={clearPicks} className="rounded-full px-2 py-1 text-[12.5px] font-medium text-[#71717a] hover:bg-black/[0.04] hover:text-[#18181b] dark:hover:bg-white/10 dark:hover:text-white">
                            Clear
                          </button>
                          <div className="ml-auto flex items-center gap-1.5">
                            <button type="button" onClick={() => setSoldOut(false)} className="h-8 rounded-full border border-[#e4e4e7] bg-white px-3 text-[12.5px] font-medium text-[#3f3f46] transition-colors hover:border-[#a1a1aa] dark:border-white/10 dark:bg-white/5 dark:text-white/80">
                              Put on sale
                            </button>
                            <button type="button" onClick={() => setSoldOut(true)} className="h-8 rounded-full border border-[#e4e4e7] bg-white px-3 text-[12.5px] font-medium text-[#3f3f46] transition-colors hover:border-[#a1a1aa] dark:border-white/10 dark:bg-white/5 dark:text-white/80">
                              Mark sold out
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirming(pickedShown.map((i) => i.id))}
                              className="flex h-8 items-center gap-1.5 rounded-full bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#c81e1e]"
                            >
                              <Trash2 className="size-3.5" /> Delete {pickedShown.length}
                            </button>
                          </div>
                        </div>
                      </th>
                    ) : (
                      <>
                        <th className={cn(stick, "pl-1 !text-left")}>Item</th>
                        <th className={stick}>Category</th>
                        <th className={stick}>Station</th>
                        <th className={stick}>Price</th>
                        <th className={stick}>On sale</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody key={cur}>
                  <AnimatePresence initial={false}>
                  {shown.map((i, n) => (
                    <ItemRow
                      key={i.id}
                      item={i}
                      isStar={starIdSet.has(i.id)}
                      onToggleSold={() => toggleSoldOut(i.id)}
                      picked={picked.has(i.id)}
                      picking={pickedShown.length > 0}
                      onPick={(shift) => pick(n, shift)}
                    />
                  ))}
                  </AnimatePresence>
                </tbody>
              </table>
              <Pager {...pager} className="border-t border-[#f0f0f2] px-5 py-3 dark:border-white/[0.06]" />
            </div>
          )}
          </div>
        </div>
      </div>

      <DeleteDialog items={confirmItems} onCancel={() => setConfirming([])} onConfirm={deleteConfirmed} />
    </div>
  );
}
