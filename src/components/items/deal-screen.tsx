"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Gift, ImagePlus, Minus, Plus, Search, Sparkles, TriangleAlert, X } from "lucide-react";
import { basePrice, costOf, useMenu } from "@/components/menu/menu-store";
import { CategorySlider } from "@/components/terminal/category-slider";
import { DishImage } from "@/components/terminal/dish-image";
import { getCustomPhoto } from "@/lib/custom-photos";
import { dealSummary, dealWorth, ensureDealsSectionAsync, partName, resolveParts } from "@/lib/deals";
import { DISH_PHOTO } from "@/lib/dish-media";
import { cleanMoneyInput, fmt, parseMoney } from "@/lib/format";
import { uploadResizedImage } from "@/lib/image-resize";
import type { CategoryId, DealPart, MenuItem } from "@/lib/menu-data";
import { useSections } from "@/lib/menu-sections";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const uid = () => Math.random().toString(36).slice(2, 8);
const sameSlot = (a: DealPart, itemId: string, variantId?: string) => a.itemId === itemId && (a.variantId ?? "") === (variantId ?? "");

function isPersistedImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const lower = url.toLowerCase();
  return !lower.startsWith("data:") && !lower.startsWith("blob:") && !lower.startsWith("javascript:");
}

/**
 * Make (or edit) a deal: every dish on the menu is listed on the left, each size with its own add
 * button; what is in the deal builds up on the right with quantities, what it would cost bought
 * separately, the deal price and what the guest saves. Saved deals sit in a "Deals" section, so
 * they are on the POS straight away.
 */
export function DealScreen({ editing, onClose, onSaved }: { editing?: MenuItem; onClose: () => void; onSaved: (deal: MenuItem) => void }) {
  const { items, save, getImageUrl } = useMenu();
  const sections = useSections();
  const sectionLabelOf = useMemo(() => {
    const map = new Map(sections.map((s) => [s.id, s.label]));
    return (id: CategoryId) => map.get(id) ?? id;
  }, [sections]);
  const [name, setName] = useState(editing?.name ?? "");
  const [parts, setParts] = useState<DealPart[]>(editing?.deal ?? []);
  const [price, setPrice] = useState(editing?.price ?? 0);
  const [priceFocused, setPriceFocused] = useState(false);
  const [priceDraft, setPriceDraft] = useState("");
  const [photo, setPhoto] = useState<string | null>(() => {
    if (!editing) return null;
    const savedUrl = getImageUrl(editing.id);
    if (isPersistedImageUrl(savedUrl)) return savedUrl;
    const cached = getCustomPhoto(editing.id);
    return isPersistedImageUrl(cached) ? cached : null;
  });
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<CategoryId | "all" | "popular">("all");
  const [tried, setTried] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // dishes that can go in a deal: everything except other deals
  const dishes = useMemo(() => items.filter((i) => !i.deal), [items]);
  // the same round photo picker as the Menu and the order screen, counting only what can go in a deal
  const categoryOptions = useMemo(
    () => [
      { id: "all", label: "All menu", emoji: "🍽️", count: dishes.length },
      { id: "popular", label: "Popular", emoji: "⭐", count: dishes.filter((d) => d.popular).length },
      ...sections.flatMap((c) => {
        const count = dishes.filter((d) => d.category === c.id).length;
        return count ? [{ id: c.id, label: c.label, emoji: c.emoji, count }] : [];
      }),
    ],
    [sections, dishes],
  );
  const shown = useMemo(() => {
    const t = query.trim().toLowerCase();
    return dishes.filter((i) => (cat === "all" || (cat === "popular" ? i.popular : i.category === cat)) && (!t || `${i.name} ${sectionLabelOf(i.category)}`.toLowerCase().includes(t)));
  }, [dishes, cat, query, sectionLabelOf]);

  const resolved = useMemo(() => resolveParts(parts, items), [parts, items]);
  const worth = dealWorth(resolved);
  const pieces = parts.reduce((a, p) => a + p.qty, 0);
  const saving = worth - price;
  const savingPct = worth ? (saving / worth) * 100 : 0;
  const cost = resolved.reduce((a, r) => a + costOf(r.item) * (basePrice(r.item) ? r.unit / basePrice(r.item) : 1) * r.part.qty, 0);
  const margin = price ? (price - cost) / price : 0;
  // the biggest dish in the deal gives it its picture until a photo is uploaded
  const main = [...resolved].sort((a, z) => z.unit * z.part.qty - a.unit * a.part.qty)[0];
  const mainSavedUrl = main ? getImageUrl(main.item.id) : "";
  const autoPhoto = main
    ? (isPersistedImageUrl(mainSavedUrl) ? mainSavedUrl : isPersistedImageUrl(getCustomPhoto(main.item.id)) ? getCustomPhoto(main.item.id) : DISH_PHOTO[main.item.id])
    : undefined;
  const cover = photo ?? autoPhoto;

  const problems = {
    name: name.trim() ? null : "Give the deal a name guests will recognise.",
    parts: pieces >= 2 ? null : "A deal needs at least two dishes.",
    price: price > 0 ? null : "Set the deal price.",
  };
  const ok = !problems.name && !problems.parts && !problems.price;

  const qtyOf = (itemId: string, variantId?: string) => parts.find((p) => sameSlot(p, itemId, variantId))?.qty ?? 0;
  const add = (itemId: string, variantId?: string) =>
    setParts((l) => (l.some((p) => sameSlot(p, itemId, variantId)) ? l.map((p) => (sameSlot(p, itemId, variantId) ? { ...p, qty: p.qty + 1 } : p)) : [...l, { itemId, variantId, qty: 1 }]));
  const step = (i: number, d: number) => setParts((l) => l.flatMap((p, n) => (n !== i ? [p] : p.qty + d > 0 ? [{ ...p, qty: p.qty + d }] : [])));
  const drop = (i: number) => setParts((l) => l.filter((_, n) => n !== i));

  const takeFile = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      toast.error("That photo is over 5 MB. Pick a smaller one.");
      return;
    }
    setUploadingPhoto(true);
    try {
      const uploadedUrl = await uploadResizedImage(file);
      setPhoto(uploadedUrl);
    } catch (err) {
      toast.error("Could not upload photo", {
        description: err instanceof Error ? err.message : "Try a JPG, PNG or WebP file up to 5 MB.",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const submit = async () => {
    if (isSaving || uploadingPhoto) return;
    setTried(true);
    if (!ok) {
      if (problems.name) nameRef.current?.focus();
      return;
    }
    setIsSaving(true);
    try {
      const section = await ensureDealsSectionAsync();
      const id = editing?.id ?? `deal-${uid()}`;
      const deal: MenuItem = {
        id,
        name: name.trim().replace(/\s+/g, " "),
        category: section.id,
        emoji: "🎁",
        description: dealSummary(resolved),
        price,
        station: "Kitchen",
        cost: Math.round(cost / 10) * 10,
        deal: resolved.map((r) => r.part),
        popular: editing?.popular,
        soldOut: editing?.soldOut,
      };
      const imageUrl = isPersistedImageUrl(photo)
        ? photo
        : isPersistedImageUrl(autoPhoto)
          ? autoPhoto
          : "";
      const saved = await save(deal, { imageUrl });
      toast.success(editing ? `${saved.name} updated` : `${saved.name} added`, {
        description: `Rs ${fmt(price)} · on the POS under ${section.label}.`,
      });
      onSaved(saved);
    } catch (err) {
      toast.error("Could not save deal", {
        description: err instanceof Error ? err.message : "Check permissions and try again.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Ctrl + S saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-background">
      {/* top bar */}
      <div className="flex items-center gap-3 border-b border-[#f0eeec] px-4 py-3 sm:px-6 dark:border-white/[0.07]">
        <button type="button" onClick={onClose} aria-label="Back to menu" className="grid size-9 place-items-center rounded-full text-[#57534e] transition-colors hover:bg-[#f5f5f4] dark:text-white/70 dark:hover:bg-white/10">
          <ArrowLeft className="size-[18px]" />
        </button>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13.5px]">
          <button type="button" onClick={onClose} className="text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white">
            Menu
          </button>
          <span className="text-[#d6d3d1]">/</span>
          <span className="truncate font-medium text-[#1c1917] dark:text-white">{name.trim() || (editing ? "Edit deal" : "New deal")}</span>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="mr-1 hidden text-[12.5px] text-[#a8a29e] md:inline">Ctrl + S to save</span>
          <button type="button" onClick={onClose} className="h-9 rounded-full px-4 text-[13.5px] font-medium text-[#44403c] transition-colors hover:bg-[#f5f5f4] dark:text-white/80 dark:hover:bg-white/10">
            Cancel
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
        <div className="mx-auto grid max-w-[1240px] gap-8 px-5 pt-7 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* ---------------- the menu to pick from */}
          <section className="min-w-0">
            <h1 className="text-[26px] font-semibold tracking-tight">{editing ? "Edit deal" : "New deal"}</h1>
            <p className="mt-1 text-[13.5px] text-[#78716c] dark:text-white/55">Pick the dishes that go in it, then set one price for the lot.</p>

            <div className="sticky top-0 z-20 -mx-1 mt-5 space-y-3 bg-white px-1 pt-1 [&>*:last-child]:mb-0 pb-3 dark:bg-background">
              <label className={`${SEARCH_BOX} h-11`}>
                <Search className={`${SEARCH_ICON}`} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search dishes, e.g. karahi, naan, pepsi" aria-label="Search dishes" className={`${SEARCH_INPUT}`} />
                {query && (
                  <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="grid size-6 place-items-center rounded-full hover:bg-[#f4f4f5] dark:hover:bg-white/10">
                    <X className="size-3.5" />
                  </button>
                )}
              </label>
              <CategorySlider options={categoryOptions} value={cat} onChange={(id) => setCat(id as CategoryId | "all" | "popular")} />
            </div>

            <ul className="divide-y divide-[#f2f0ee] overflow-hidden rounded-[20px] border border-[#ece9e6] dark:divide-white/[0.06] dark:border-white/[0.08]">
              {shown.map((i) => {
                const sizes = i.variants?.length ? i.variants : [{ id: "", label: "", price: i.price }];
                const inDeal = parts.filter((p) => p.itemId === i.id).reduce((a, p) => a + p.qty, 0);
                return (
                  <li key={i.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 transition-colors", inDeal > 0 && "bg-[#fff8f3] dark:bg-[#ea580c]/[0.06]")}>
                    <div className="flex min-w-[200px] flex-1 items-center gap-3">
                      <span className="relative shrink-0">
                        <DishImage id={i.id} emoji={i.emoji} alt="" className={cn("size-12 rounded-[14px]", i.soldOut && "grayscale")} emojiClass="text-2xl" />
                        {inDeal > 0 && <span className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-[#ea580c] text-[11px] font-semibold text-white ring-2 ring-white dark:ring-background">{inDeal}</span>}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-[#1c1917] dark:text-white">{i.name}</p>
                        <p className="truncate text-[12.5px] text-[#a8a29e]">
                          {sectionLabelOf(i.category)}
                          {i.soldOut && <span className="ml-1.5 font-medium text-[#dc2626] dark:text-[#f87171]">· Sold out</span>}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sizes.map((v) => {
                        const n = qtyOf(i.id, v.id || undefined);
                        return (
                          <button
                            key={v.id || "one"}
                            type="button"
                            onClick={() => add(i.id, v.id || undefined)}
                            aria-label={`Add ${v.label ? `${v.label} ` : ""}${i.name} to the deal`}
                            className={cn(
                              "flex h-9 items-center gap-2 rounded-full border pr-1.5 pl-3 text-[13px] whitespace-nowrap transition-colors active:scale-[0.97]",
                              n ? "border-[#fdba74] bg-white text-[#9a3412] dark:border-[#ea580c]/50 dark:bg-transparent dark:text-[#fdba74]" : "border-[#e7e5e4] bg-white text-[#44403c] hover:border-[#a8a29e] dark:border-white/10 dark:bg-transparent dark:text-white/80",
                            )}
                          >
                            {v.label && <span className="font-medium">{v.label}</span>}
                            <span className="text-[#a8a29e] tabular-nums">Rs {fmt(v.price)}</span>
                            <span className={cn("grid size-6 place-items-center rounded-full", n ? "bg-[#ea580c] text-white" : "bg-[#f5f5f4] text-[#1c1917] dark:bg-white/10 dark:text-white")}>
                              {n ? <span className="text-[11.5px] font-semibold">{n}</span> : <Plus className="size-3.5" strokeWidth={2.5} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
              {!shown.length && <li className="px-4 py-12 text-center text-[13.5px] text-[#a8a29e]">{query ? `No dishes match “${query}”.` : "No dishes in this category."}</li>}
            </ul>
          </section>

          {/* ---------------- the deal */}
          <aside className="lg:self-start">
            <div className="flex flex-col overflow-clip rounded-[24px] border border-[#ece9e6] bg-white dark:border-white/[0.08] dark:bg-card">
              {/* photo */}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  takeFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div className="relative aspect-[5/2] shrink-0 bg-[radial-gradient(circle_at_30%_20%,#fff3ea,#fde0cc)] dark:bg-[radial-gradient(circle_at_30%_20%,#3a2a20,#2a1d16)]">
                {cover ? (
                  // eslint-disable-next-line @next/next/no-img-element -- uploads and stock photos
                  <img src={cover} alt="" className="absolute inset-0 size-full object-cover" />
                ) : (
                  <div className="grid size-full place-items-center text-center">
                    <div>
                      <Gift className="mx-auto size-8 text-[#ea580c]" strokeWidth={1.75} />
                      <p className="mt-2 text-[12.5px] text-[#a8a29e]">The main dish&apos;s photo shows here</p>
                    </div>
                  </div>
                )}
                <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                <span className="absolute top-3 left-3 flex h-7 items-center gap-1.5 rounded-full bg-white/95 px-2.5 text-[12px] font-semibold text-[#c2410c]">
                  <Gift className="size-3.5" /> Deal
                </span>
                <div className="absolute right-3 bottom-3 flex gap-1.5">
                  {photo && (
                    <button type="button" onClick={() => setPhoto(null)} className="h-8 rounded-full bg-black/40 px-3 text-[12px] font-medium text-white ring-1 ring-white/25 backdrop-blur-md hover:bg-black/55">
                      Use dish photo
                    </button>
                  )}
                  <button type="button" disabled={uploadingPhoto} onClick={() => fileRef.current?.click()} className="flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[12px] font-semibold text-[#18181b] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#f4f4f5] active:scale-[0.97] disabled:opacity-60">
                    <ImagePlus className="size-3.5" /> {uploadingPhoto ? "Uploading…" : photo ? "Change photo" : "Upload photo"}
                  </button>
                </div>
              </div>

              <div className="p-5 pb-0">
                <label htmlFor="deal-name" className="text-[12.5px] font-medium text-[#78716c] dark:text-white/55">
                  Deal name
                </label>
                <input
                  id="deal-name"
                  ref={nameRef}
                  value={name}
                  maxLength={40}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Karahi Family Deal"
                  aria-invalid={tried && !!problems.name}
                  className={cn(
                    "mt-1.5 h-11 w-full rounded-xl border bg-white px-3.5 text-[15px] font-semibold outline-none placeholder:font-normal placeholder:text-[#c4c0bc] focus:border-[#a1a1aa] focus:ring-4 focus:ring-[#18181b]/[0.05] dark:bg-white/[0.03]",
                    tried && problems.name ? "border-red-300" : "border-[#e7e5e4] dark:border-white/10",
                  )}
                />

                {/* what is in it */}
                <div className="mt-5 flex items-center justify-between">
                  <p className="text-[12.5px] font-medium text-[#78716c] dark:text-white/55">In this deal</p>
                  {pieces > 0 && <span className="text-[12px] text-[#a8a29e]">{pieces} {pieces === 1 ? "item" : "items"}</span>}
                </div>
                {resolved.length ? (
                  <ul className="mt-2 space-y-1">
                    <AnimatePresence initial={false}>
                      {resolved.map((r, i) => (
                        <motion.li key={`${r.part.itemId}-${r.part.variantId ?? ""}`} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="group flex items-center gap-2.5 rounded-xl py-1.5">
                          <DishImage id={r.item.id} emoji={r.item.emoji} alt="" className="size-9 shrink-0 rounded-[10px]" emojiClass="text-lg" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13.5px] font-medium text-[#1c1917] dark:text-white">{partName(r)}</p>
                            <p className="text-[12px] text-[#a8a29e] tabular-nums">Rs {fmt(r.unit * r.part.qty)}</p>
                          </div>
                          <div className="flex items-center rounded-full bg-[#f5f5f4] p-0.5 dark:bg-white/[0.06]">
                            <button type="button" onClick={() => step(i, -1)} aria-label={`One less ${partName(r)}`} className="grid size-7 place-items-center rounded-full text-[#44403c] hover:bg-white dark:text-white/80 dark:hover:bg-white/10">
                              <Minus className="size-3.5" />
                            </button>
                            <span className="w-6 text-center text-[13px] font-semibold tabular-nums">{r.part.qty}</span>
                            <button type="button" onClick={() => step(i, 1)} aria-label={`One more ${partName(r)}`} className="grid size-7 place-items-center rounded-full text-[#44403c] hover:bg-white dark:text-white/80 dark:hover:bg-white/10">
                              <Plus className="size-3.5" />
                            </button>
                          </div>
                          <button type="button" onClick={() => drop(i)} aria-label={`Remove ${partName(r)}`} className="grid size-7 place-items-center rounded-full text-[#a8a29e] hover:bg-[#fef2f2] hover:text-[#dc2626] dark:hover:bg-red-500/10 dark:hover:text-[#f87171]">
                            <X className="size-3.5" />
                          </button>
                        </motion.li>
                      ))}
                    </AnimatePresence>
                  </ul>
                ) : (
                  <div className={cn("mt-2 rounded-xl border border-dashed px-4 py-5 text-center text-[12.5px] leading-relaxed", tried && problems.parts ? "border-red-300 text-[#b91c1c] dark:text-[#fca5a5]" : "border-[#e7e5e4] text-[#a8a29e] dark:border-white/10")}>
                    Pick dishes from the list, e.g. a half karahi, 2 naan, a 1.5 L drink, raita and salad.
                  </div>
                )}
                {tried && problems.parts && resolved.length > 0 && <p className="mt-1.5 text-[12px] text-[#b91c1c] dark:text-[#fca5a5]">{problems.parts}</p>}

                {/* price */}
                <div className="mt-5 space-y-3 rounded-2xl bg-[#faf8f5] p-4 dark:bg-white/[0.03]">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#78716c] dark:text-white/55">Bought separately</span>
                    <span className={cn("font-medium tabular-nums", price > 0 && price < worth && "text-[#a8a29e] line-through")}>Rs {fmt(worth)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="deal-price" className="text-[13.5px] font-semibold">
                      Deal price
                    </label>
                    <div className={cn("flex h-11 w-[150px] items-center rounded-xl border bg-white focus-within:border-[#a1a1aa] focus-within:ring-4 focus-within:ring-[#18181b]/[0.05] dark:bg-white/[0.03]", tried && problems.price ? "border-red-300" : "border-[#e7e5e4] dark:border-white/10")}>
                      <span className="pl-3.5 text-[13px] text-[#a8a29e]">Rs</span>
                      <input
                        id="deal-price"
                        inputMode="decimal"
                        value={priceFocused ? priceDraft : price ? fmt(price) : ""}
                        onFocus={() => {
                          setPriceFocused(true);
                          setPriceDraft(price ? String(price) : "");
                        }}
                        onChange={(e) => {
                          const cleaned = cleanMoneyInput(e.target.value);
                          setPriceDraft(cleaned);
                          setPrice(parseMoney(cleaned));
                        }}
                        onBlur={() => {
                          setPrice(parseMoney(priceDraft));
                          setPriceFocused(false);
                        }}
                        placeholder={worth ? fmt(Math.round((worth * 0.85) / 10) * 10 - 1) : "0"}
                        className="h-full min-w-0 flex-1 bg-transparent pr-3.5 pl-1.5 text-right text-[16px] font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-[#c4c0bc]"
                      />
                    </div>
                  </div>
                  {worth > 0 && !price && (
                    <button type="button" onClick={() => setPrice(Math.round((worth * 0.85) / 10) * 10 - 1)} className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#c2410c] hover:underline dark:text-[#fb923c]">
                      <Sparkles className="size-3.5" /> Use Rs {fmt(Math.round((worth * 0.85) / 10) * 10 - 1)} (about 15% off)
                    </button>
                  )}
                  {price > 0 && worth > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                      {saving > 0 ? (
                        <span className="rounded-full bg-[#ecfdf3] px-2.5 py-1 font-semibold text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]">
                          Guests save Rs {fmt(saving)} · {Math.round(savingPct)}%
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 rounded-full bg-[#fffbeb] px-2.5 py-1 font-semibold text-[#b45309] dark:bg-amber-500/15 dark:text-amber-300">
                          <TriangleAlert className="size-3.5" /> {saving === 0 ? "Same as buying separately" : `Rs ${fmt(-saving)} more than buying separately`}
                        </span>
                      )}
                      <span className={cn("text-[#78716c] dark:text-white/55", margin < 0.3 && "font-medium text-[#b91c1c] dark:text-[#fca5a5]")}>About {Math.round(margin * 100)}% margin</span>
                    </div>
                  )}
                  {tried && problems.price && <p className="text-[12px] text-[#b91c1c] dark:text-[#fca5a5]">{problems.price}</p>}
                </div>

                {resolved.length > 0 && (
                  <p className="mt-4 text-[12px] leading-relaxed text-[#a8a29e]">
                    <span className="font-medium text-[#78716c] dark:text-white/55">On the POS and bill:</span> {dealSummary(resolved)}. The kitchen gets each dish at its own station.
                  </p>
                )}

              </div>
              {/* save stays in reach however long the deal gets */}
              <div className="sticky bottom-0 z-10 mt-4 border-t bg-white dark:bg-card border-[#f2f0ee] p-5 pt-4 dark:border-white/[0.06]">
                <button type="button" disabled={isSaving || uploadingPhoto} onClick={() => void submit()} className={cn("flex h-12 w-full items-center justify-center gap-2 rounded-full text-[14.5px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60", ok ? "bg-[#ea580c] text-white hover:bg-[#c2410c]" : "bg-[#f5f5f4] text-[#a8a29e] dark:bg-white/[0.06]")}>
                  {isSaving ? "Saving…" : editing ? "Save deal" : "Add deal"}
                </button>
                {!ok && !tried && <p className="mt-2 text-center text-[12px] text-[#a8a29e]">Name, at least two dishes and a price.</p>}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
