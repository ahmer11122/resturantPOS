"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "@/lib/toast";
import { ArrowLeft, Check, ChefHat, Crop, ChevronDown, Circle, Flame, ImagePlus, LayoutGrid, Plus, RefreshCw, Sparkles, Star, Trash2, Wheat, Wine, X } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useMenu } from "@/components/menu/menu-store";
import { RecipeEditor } from "@/components/menu/recipe-editor";
import { type CategoryId, type MenuItem, type ModifierGroup, type Variant } from "@/lib/menu-data";
import { emojiOf, pricingOf, stationOf, useSections, type MenuSection } from "@/lib/menu-sections";
import { NewCategoryDialog } from "@/components/items/new-category-dialog";
import { PhotoEditor, type PhotoEdit } from "@/components/items/photo-editor";
import { SectionCover } from "@/components/section-cover";
import { getCustomPhoto, imageFileToDataUrl, setCustomPhoto } from "@/lib/custom-photos";
import { DISH_PHOTO } from "@/lib/dish-media";
import { cleanMoneyInput, fmt, parseMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ProductCard } from "@/components/terminal/product-list";
import { suggestPrice, templateById, type SizeTemplate } from "@/lib/size-templates";

/* "Add item" as one calm page that reads like a document: the photo first, the name typed straight
   in as the page title, a few property rows (section, station, status), then Pricing and Guest
   options. Follows the newer product editors — identity (photo, title, description) first, price
   grouped in one place, at least one price to save — with the live POS card and Save kept in a
   sticky side column. */

const DRAFT_ID = "__draft__";
type Station = MenuItem["station"];

/** Round thumbnail for a category: its photo (built-in or uploaded), monogram or emoji. */
function SectionThumb({ section, className }: { section: MenuSection; className?: string }) {
  return <SectionCover section={section} className={cn("text-[14px]", className)} />;
}
const STATIONS: { id: Station; icon: typeof ChefHat }[] = [
  { id: "Kitchen", icon: ChefHat },
  { id: "BBQ", icon: Flame },
  { id: "Tandoor", icon: Wheat },
  { id: "Bar", icon: Wine },
];
const SPICE_GROUP: ModifierGroup = {
  id: "spice",
  label: "Spice level",
  type: "single",
  required: true,
  options: [
    { id: "mild", label: "Mild", price: 0 },
    { id: "medium", label: "Medium", price: 0 },
    { id: "hot", label: "Hot", price: 0 },
  ],
};

const uid = () => Math.random().toString(36).slice(2, 8);

/* ---------------------------------------------------------------- small parts */

function Money({ id, value, onChange, invalid, placeholder = "0", size = "md", label }: { id?: string; value: number; onChange: (n: number) => void; invalid?: boolean; placeholder?: string; size?: "md" | "lg"; label?: string }) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  const shown = focused ? draft : value ? fmt(value) : "";
  return (
    <div
      className={cn(
        "flex items-center rounded-xl border bg-white transition-[border-color,box-shadow] focus-within:border-[#a1a1aa] focus-within:ring-4 focus-within:ring-[#18181b]/[0.05] dark:bg-white/[0.03] dark:focus-within:border-white/40",
        size === "lg" ? "h-14" : "h-11",
        invalid ? "border-red-300 bg-red-50/40" : "border-[#e7e5e4] dark:border-white/10",
      )}
    >
      <span className={cn("pl-3.5 text-[#a8a29e]", size === "lg" ? "text-[15px]" : "text-[13px]")}>Rs</span>
      <input
        id={id}
        aria-label={label}
        inputMode="decimal"
        value={shown}
        onFocus={() => {
          setFocused(true);
          setDraft(value ? String(value) : "");
        }}
        onChange={(e) => {
          const cleaned = cleanMoneyInput(e.target.value);
          setDraft(cleaned);
          onChange(parseMoney(cleaned));
        }}
        onBlur={() => {
          onChange(parseMoney(draft));
          setFocused(false);
        }}
        placeholder={placeholder}
        className={cn("h-full min-w-0 flex-1 bg-transparent px-2 font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-[#d6d3d1]", size === "lg" ? "text-[22px] tracking-tight" : "text-[14.5px]")}
      />
    </div>
  );
}

/** A Notion-style property row: icon and label on the left, the value on the right. */
function Property({ icon: Icon, label, children }: { icon: typeof Star; label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-11 grid-cols-[140px_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
      <span className="flex items-center gap-2 text-[13.5px] text-[#78716c] dark:text-white/50">
        <Icon className="size-4 text-[#a8a29e]" /> {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Section({ title, hint, children, action }: { title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="border-t border-[#f0eeec] pt-8 dark:border-white/[0.07]">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1c1917] dark:text-white">{title}</h2>
          {hint && <p className="mt-1 text-[13.5px] text-[#78716c] dark:text-white/55">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Hint({ show, children }: { show: boolean; children: React.ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.p role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mt-2 text-[13px] text-red-600">
          {children}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

/* ---------------------------------------------------------------- page */

interface Extra {
  key: string;
  label: string;
  price: number;
}

/** Starting values for the form: empty for a new dish, or the dish being edited. */
function startFrom(item?: MenuItem) {
  const extras = item?.modifiers?.filter((g) => g.type === "multi").flatMap((g) => g.options) ?? [];
  return {
    name: item?.name ?? "",
    description: item?.description ?? "",
    category: (item?.category ?? null) as CategoryId | null,
    // an uploaded photo can be cropped again; a stock photo is shown but not re-cropped
    photo: item ? (getCustomPhoto(item.id) ?? DISH_PHOTO[item.id] ?? null) : null,
    photoSource: item ? (getCustomPhoto(item.id) ?? null) : null,
    priceMode: (item?.variants?.length ? "sizes" : "single") as "single" | "sizes",
    price: item && !item.variants?.length ? item.price : 0,
    sizes: item?.variants?.map((v) => ({ ...v, key: uid() })) ?? [],
    cost: item?.cost ?? 0,
    spice: !!item?.modifiers?.some((g) => g.id === "spice"),
    extras: extras.map((o) => ({ key: uid(), label: o.label, price: o.price })),
    station: item?.station ?? ("Kitchen" as Station),
    popular: !!item?.popular,
    available: item ? !item.soldOut : true,
  };
}

/** A comparable snapshot of the form, to tell whether anything changed while editing. */
const snapOf = (f: {
  name: string;
  description: string;
  category: CategoryId | null;
  photo: string | null;
  priceMode: string;
  price: number;
  sizes: { label: string; price: number }[];
  cost: number;
  spice: boolean;
  extras: { label: string; price: number }[];
  station: string;
  popular: boolean;
  available: boolean;
}) =>
  JSON.stringify([
    f.name.trim(),
    f.description.trim(),
    f.category,
    f.photo,
    f.priceMode,
    f.priceMode === "single" ? f.price : 0,
    f.priceMode === "sizes" ? f.sizes.map((x) => [x.label.trim(), x.price]) : [],
    f.cost,
    f.spice,
    f.extras.filter((x) => x.label.trim()).map((x) => [x.label.trim(), x.price]),
    f.station,
    f.popular,
    f.available,
  ]);

export function AddItemScreen({ onClose, onSaved, editing }: { onClose: () => void; onSaved: (item: MenuItem) => void; /** the dish to edit; leave out to add a new one */ editing?: MenuItem }) {
  const { items, save, getImageUrl } = useMenu();
  const [saving, setSaving] = useState(false);
  // the form's starting point (fixed for this screen's life) and its snapshot
  const [start] = useState(() => {
    const base = startFrom(editing);
    if (editing) {
      const serverUrl = getImageUrl(editing.id);
      if (serverUrl) {
        return { ...base, photo: serverUrl, photoSource: serverUrl };
      }
    }
    return base;
  });
  const [startSnap] = useState(() => snapOf(start));
  const fileRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const [name, setName] = useState(start.name);
  const [description, setDescription] = useState(start.description);
  const sections = useSections();
  const [category, setCategory] = useState<CategoryId | null>(start.category);
  const [newCategory, setNewCategory] = useState(false);
  // set when "Add category" is picked, so the closing menu doesn't pull focus away from the dialog
  const openingCategory = useRef(false);
  const [photo, setPhoto] = useState<string | null>(start.photo);
  // the original behind the edited photo, the crop settings used, and the photo open in the editor
  const [photoSource, setPhotoSource] = useState<string | null>(start.photoSource);
  const [photoEdit, setPhotoEdit] = useState<PhotoEdit | undefined>();
  const [editingPhoto, setEditingPhoto] = useState<{ src: string; edit?: PhotoEdit } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [priceMode, setPriceMode] = useState<"single" | "sizes">(start.priceMode);
  const [price, setPrice] = useState(start.price);
  const [sizes, setSizes] = useState<(Variant & { key: string })[]>(start.sizes);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [cost, setCost] = useState(start.cost);
  const [spice, setSpice] = useState(start.spice);
  const [extras, setExtras] = useState<Extra[]>(start.extras);
  const [station, setStation] = useState<Station>(start.station);
  // an edited dish keeps its station unless it is changed by hand
  const [stationTouched, setStationTouched] = useState(!!editing);
  const [popular, setPopular] = useState(start.popular);
  const [available, setAvailable] = useState(start.available);
  const [tried, setTried] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // the preview card reads the draft photo through the same store every other card uses
  useEffect(() => {
    setCustomPhoto(DRAFT_ID, photo ?? undefined);
  }, [photo]);
  useEffect(() => () => setCustomPhoto(DRAFT_ID), []);

  const trimmedName = name.trim();
  const cleanSizes = sizes.filter((s) => s.label.trim() || s.price);
  const cleanExtras = extras.filter((e) => e.label.trim());
  const duplicate = !!trimmedName && items.some((i) => i.id !== editing?.id && i.name.toLowerCase() === trimmedName.toLowerCase());
  const basePrice = priceMode === "single" ? price : cleanSizes.length ? Math.min(...cleanSizes.map((s) => s.price || Infinity)) : 0;
  const margin = Number.isFinite(basePrice) && basePrice > 0 && cost > 0 ? (basePrice - cost) / basePrice : null;
  const cat = sections.find((c) => c.id === category);

  const problems = {
    name: !trimmedName ? "Give the dish a name." : duplicate ? "There's already an item with this name." : null,
    category: !category ? "Choose a category." : null,
    price:
      priceMode === "single"
        ? price <= 0
          ? "Enter a selling price."
          : null
        : cleanSizes.length < 2
          ? "Add at least two sizes."
          : cleanSizes.some((s) => !s.label.trim() || s.price <= 0)
            ? "Every size needs a name and a price."
            : null,
  };
  const valid = !problems.name && !problems.category && !problems.price;
  const dirty = snapOf({ name, description, category, photo, priceMode, price, sizes, cost, spice, extras, station, popular, available }) !== startSnap;

  const draft: MenuItem = useMemo(() => {
    const modifiers: ModifierGroup[] = [];
    if (spice) modifiers.push(SPICE_GROUP);
    if (cleanExtras.length) modifiers.push({ id: "extras", label: "Extras", type: "multi", options: cleanExtras.map((e) => ({ id: e.key, label: e.label.trim(), price: e.price })) });
    const c = category ?? "curries";
    return {
      id: DRAFT_ID,
      name: trimmedName || "Dish name",
      category: c,
      emoji: emojiOf(c),
      description: description.trim() || undefined,
      price: Number.isFinite(basePrice) ? basePrice : 0,
      variants: priceMode === "sizes" && cleanSizes.length ? cleanSizes.map((s, i) => ({ id: `v${i}`, label: s.label.trim() || "Size", price: s.price })) : undefined,
      modifiers: modifiers.length ? modifiers : undefined,
      popular,
      soldOut: !available,
      station,
      cost: cost || undefined,
    };
  }, [trimmedName, category, description, priceMode, basePrice, cleanSizes, spice, cleanExtras, popular, available, station, cost]);

  const checklist = [
    { label: "Name", done: !problems.name },
    { label: "Category", done: !problems.category },
    { label: "Price", done: !problems.price },
    { label: "Photo", done: !!photo, optional: true },
  ];

  /** Set pricing up the way this category usually sells: its size template, or one price. */
  const applyCategoryPricing = (c: CategoryId) => {
    const t = pricingOf(c);
    if (t) return applyTemplate(t);
    setPrice((p) => p || sizes.find((s) => s.price > 0)?.price || 0);
    setPriceMode("single");
    setTemplateId(null);
    setSizes([]);
  };

  const pickCategory = (c: CategoryId) => {
    setCategory(c);
    if (!stationTouched) setStation(stationOf(c));
    // a new dish takes the category's usual sizes; an edited one keeps the prices it has
    if (!editing) applyCategoryPricing(c);
  };

  const takeFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast.error("Choose a JPG, PNG or WebP image.");
    if (file.size > 5 * 1024 * 1024) return toast.error("That photo is over 5 MB. Pick a smaller one.");
    try {
      // keep a sharp original to crop from; PhotoEditor uploads the cropped WebP via /api/uploads
      setEditingPhoto({ src: await imageFileToDataUrl(file, 2200) });
    } catch {
      toast.error("Couldn't read that photo. Try another file.");
    }
  };

  const template: SizeTemplate | undefined = templateId ? templateById(templateId) : undefined;

  /** Use a template's sizes, keeping any prices already typed (by position). */
  const applyTemplate = (t: SizeTemplate) => {
    setPriceMode("sizes");
    setTemplateId(t.id);
    setSizes(t.sizes.map((sz, i) => ({ key: uid(), id: `v${i}`, label: sz.label, price: sizes[i]?.price ?? 0 })));
  };


  // once the first size has a price, the others can be suggested from the template's usual ratios
  const firstPrice = sizes[0]?.price ?? 0;
  const canSuggest = !!template && firstPrice > 0 && sizes.length === template.sizes.length && sizes.slice(1).some((s, i) => s.price !== suggestPrice(firstPrice, template.sizes[i + 1].ratio));
  const suggestRest = () => {
    if (!template) return;
    setSizes((l) => l.map((s, i) => (i === 0 ? s : { ...s, price: suggestPrice(firstPrice, template.sizes[i]?.ratio ?? 1) })));
  };

  const submit = async () => {
    if (saving) return;
    setTried(true);
    if (!valid) {
      if (problems.name) titleRef.current?.focus();
      toast.error("A couple of things are missing", { description: [problems.name, problems.category, problems.price].filter(Boolean).join(" ") });
      return;
    }
    const safeImageUrl =
      photo && !photo.startsWith("data:") && !photo.startsWith("blob:")
        ? photo
        : "";
    setSaving(true);
    try {
      if (editing) {
        if (!dirty) return onClose();
        // option groups the form doesn't edit (e.g. a choice of meat) are kept as they were
        const kept = editing.modifiers?.filter((g) => g.type === "single" && g.id !== "spice") ?? [];
        const modifiers = [...kept, ...(draft.modifiers ?? [])];
        const item: MenuItem = { ...editing, ...draft, id: editing.id, name: trimmedName, emoji: editing.emoji, modifiers: modifiers.length ? modifiers : undefined };
        const saved = await save(item, { imageUrl: photo !== start.photo ? safeImageUrl : undefined });
        toast.success("Changes saved", { description: `${saved.name} · ${cat?.label}` });
        onSaved(saved);
        return;
      }
      const slug = trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item";
      const id = `${slug}-${Date.now().toString(36).slice(-4)}`;
      const item: MenuItem = { ...draft, id, name: trimmedName };
      const saved = await save(item, { imageUrl: safeImageUrl });
      toast.success(`${saved.name} is on the menu`, { description: `${cat?.label} · ${available ? "available now" : "saved as sold out"}` });
      onSaved(saved);
    } catch (err) {
      toast.error("Could not save item", { description: err instanceof Error ? err.message : "Check permissions and try again." });
    } finally {
      setSaving(false);
    }
  };

  const leave = () => (dirty ? setConfirmLeave(true) : onClose());

  // Ctrl+S saves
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

  // grow the title and description boxes with their text
  const autoGrow = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-background">
      {/* top bar */}
      <div className="flex items-center gap-3 border-b border-[#f0eeec] px-4 py-3 sm:px-6 dark:border-white/[0.07]">
        <button type="button" onClick={leave} aria-label="Back to menu" className="grid size-9 place-items-center rounded-full text-[#57534e] transition-colors hover:bg-[#f5f5f4] dark:text-white/70 dark:hover:bg-white/10">
          <ArrowLeft className="size-[18px]" />
        </button>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13.5px]">
          <button type="button" onClick={leave} className="text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white">
            Menu
          </button>
          <span className="text-[#d6d3d1]">/</span>
          <span className="truncate font-medium text-[#1c1917] dark:text-white">{trimmedName || (editing ? "Edit item" : "New item")}</span>
          {editing && <span className="hidden shrink-0 rounded-full bg-[#f5f5f4] px-2 py-0.5 text-[11.5px] font-medium text-[#78716c] sm:inline dark:bg-white/10 dark:text-white/60">Editing</span>}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="mr-1 hidden items-center gap-1.5 text-[12.5px] text-[#a8a29e] md:flex">
            {dirty ? (
              <>
                <span className="size-1.5 rounded-full bg-[#f59e0b]" /> {editing ? "Unsaved changes" : "Not saved yet"}
              </>
            ) : editing ? (
              "No changes yet"
            ) : (
              "Ctrl + S to save"
            )}
          </span>
          <button type="button" onClick={leave} className="h-9 rounded-full px-4 text-[13.5px] font-medium text-[#44403c] transition-colors hover:bg-[#f5f5f4] dark:text-white/80 dark:hover:bg-white/10">
            Cancel
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
        <div className="mx-auto grid max-w-[1160px] gap-12 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* document */}
          <div className="min-w-0">
            {/* photo first */}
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
            <PhotoEditor
              src={editingPhoto?.src ?? null}
              initial={editingPhoto?.edit}
              onCancel={() => setEditingPhoto(null)}
              onApply={(result, edit) => {
                setPhoto(result);
                setPhotoSource(editingPhoto?.src ?? null);
                setPhotoEdit(edit);
                setEditingPhoto(null);
              }}
            />
            {photo ? (
              <div className="group relative overflow-hidden rounded-[22px]">
                {/* eslint-disable-next-line @next/next/no-img-element -- local upload preview */}
                <img src={photo} alt="Dish photo" className="aspect-[21/9] w-full object-cover" />
                <div className="absolute right-3 bottom-3 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  {photoSource && (
                    <button
                      type="button"
                      onClick={() => setEditingPhoto({ src: photoSource, edit: photoEdit })}
                      className="flex h-9 items-center gap-1.5 rounded-full bg-white/95 px-3.5 text-[13px] font-medium text-[#1c1917] shadow-sm backdrop-blur hover:bg-white"
                    >
                      <Crop className="size-3.5" /> Crop & adjust
                    </button>
                  )}
                  <button type="button" onClick={() => fileRef.current?.click()} className="flex h-9 items-center gap-1.5 rounded-full bg-white/95 px-3.5 text-[13px] font-medium text-[#1c1917] shadow-sm backdrop-blur hover:bg-white">
                    <RefreshCw className="size-3.5" /> Change
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPhoto(null);
                      setPhotoSource(null);
                      setPhotoEdit(undefined);
                    }} aria-label="Remove photo" className="grid size-9 place-items-center rounded-full bg-white/95 text-red-600 shadow-sm backdrop-blur hover:bg-white">
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  takeFile(e.dataTransfer.files?.[0]);
                }}
                className={cn(
                  "flex aspect-[21/9] w-full flex-col items-center justify-center gap-2.5 rounded-[22px] border border-dashed text-center transition-colors",
                  dragging ? "border-[#ea580c] bg-[#fff7ed] dark:bg-[#ea580c]/10" : "border-[#d6d3d1] bg-[#fafaf9] hover:border-[#a8a29e] hover:bg-[#f5f5f4] dark:border-white/15 dark:bg-white/[0.02] dark:hover:bg-white/[0.04]",
                )}
              >
                <span className="grid size-11 place-items-center rounded-full bg-white text-[#57534e] shadow-[0_1px_3px_rgba(0,0,0,0.08)] dark:bg-white/10 dark:text-white/70">
                  <ImagePlus className="size-5" />
                </span>
                <span className="text-[14.5px] font-medium text-[#1c1917] dark:text-white">Add a photo</span>
                <span className="text-[12.5px] text-[#a8a29e]">Drag it here or click · JPG, PNG or WebP up to 5 MB</span>
              </button>
            )}

            {/* title & description, typed straight into the page */}
            <div className="mt-8">
              <textarea
                ref={titleRef}
                autoFocus
                rows={1}
                value={name}
                maxLength={40}
                onChange={(e) => {
                  setName(e.target.value.replace(/\n/g, ""));
                  autoGrow(e.target);
                }}
                placeholder="Dish name"
                aria-label="Dish name"
                aria-invalid={tried && !!problems.name}
                className="w-full resize-none overflow-hidden bg-transparent text-[36px] leading-[1.15] font-semibold tracking-[-0.025em] text-[#1c1917] outline-none placeholder:text-[#d6d3d1] dark:text-white dark:placeholder:text-white/20"
              />
              <Hint show={tried && !!problems.name}>{problems.name}</Hint>
              {!tried && duplicate && <p className="mt-1 text-[13px] text-amber-600">There&apos;s already an item with this name.</p>}
              <textarea
                rows={1}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value.slice(0, 140));
                  autoGrow(e.target);
                }}
                placeholder="Add a short description: how it's cooked, what it comes with"
                aria-label="Description"
                className="mt-2 w-full resize-none overflow-hidden bg-transparent text-[16px] leading-relaxed text-[#57534e] outline-none placeholder:text-[#c4c0bc] dark:text-white/70 dark:placeholder:text-white/25"
              />
            </div>

            {/* properties */}
            <div className="mt-6 space-y-1.5">
              <Property icon={LayoutGrid} label="Category">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className={cn("flex h-10 items-center gap-2.5 rounded-xl px-2.5 text-[14px] transition-colors hover:bg-[#f5f5f4] dark:hover:bg-white/[0.06]", tried && problems.category && "ring-1 ring-red-300")}
                    >
                      {cat ? (
                        <>
                          <SectionThumb section={cat} className="size-6" />
                          <span className="font-medium text-[#1c1917] dark:text-white">{cat.label}</span>
                        </>
                      ) : (
                        <span className="text-[#a8a29e]">Choose a category</span>
                      )}
                      <ChevronDown className="size-4 text-[#a8a29e]" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    collisionPadding={12}
                    onCloseAutoFocus={(e) => {
                      if (openingCategory.current) e.preventDefault();
                      openingCategory.current = false;
                    }} className="flex w-72 flex-col overflow-hidden rounded-2xl p-1.5">
                    {/* only the list scrolls; "Add category" stays pinned at the foot */}
                    <div className="max-h-[320px] min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:thin]">
                      {sections.map((c, i) => (
                        <div key={c.id}>
                          {c.custom && !sections[i - 1]?.custom && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[11px] font-medium tracking-[0.06em] text-[#a8a29e] uppercase">Your categories</DropdownMenuLabel>
                            </>
                          )}
                          <DropdownMenuItem onSelect={() => pickCategory(c.id)} className="gap-3 rounded-xl py-2">
                            <SectionThumb section={c} className="size-7" />
                            <span className="min-w-0 flex-1 truncate">{c.label}</span>
                            {category === c.id && <Check className="size-4 text-[#ea580c]" />}
                          </DropdownMenuItem>
                        </div>
                      ))}
                    </div>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        openingCategory.current = true;
                        setNewCategory(true);
                      }} className="gap-3 rounded-xl py-2 font-medium text-[#c2410c] focus:bg-[#fff7ed] focus:text-[#c2410c] dark:text-[#fb923c] dark:focus:bg-[#ea580c]/10">
                      <span className="grid size-7 place-items-center rounded-full border border-dashed border-[#f2a77a]">
                        <Plus className="size-3.5" />
                      </span>
                      Add category
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <NewCategoryDialog
                  open={newCategory}
                  onOpenChange={setNewCategory}
                  onCreated={(sec) => {
                    setNewCategory(false);
                    pickCategory(sec.id);
                  }}
                />
              </Property>

              <Property icon={ChefHat} label="Cooked at">
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Station">
                  {STATIONS.map((s) => {
                    const on = station === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          setStation(s.id);
                          setStationTouched(true);
                        }}
                        className={cn(
                          "flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors",
                          on ? "border-[#1c1917] bg-[#1c1917] font-medium text-white dark:border-white dark:bg-white dark:text-[#1c1917]" : "border-[#e7e5e4] text-[#57534e] hover:border-[#a8a29e] dark:border-white/10 dark:text-white/70",
                        )}
                      >
                        <s.icon className="size-3.5" /> {s.id}
                      </button>
                    );
                  })}
                </div>
              </Property>

              <Property icon={Flame} label="Spice level">
                {/* the switch is the one control; the pill is its label, so clicking anywhere on it still flips it
                    (a button with the switch inside would nest one button in another) */}
                <label className="flex h-9 w-fit cursor-pointer items-center gap-2.5 rounded-full bg-[#f5f5f4] pr-2 pl-3 text-[13px] font-medium text-[#1c1917] transition-colors select-none hover:bg-[#e7e5e4] dark:bg-white/[0.06] dark:text-white">
                  {spice ? "Asks Mild, Medium or Hot" : "Not asked"}
                  <Switch checked={spice} onCheckedChange={setSpice} aria-label="Ask for spice level" />
                </label>
              </Property>

              <Property icon={Circle} label="Status">
                <button
                  type="button"
                  onClick={() => setAvailable((v) => !v)}
                  aria-pressed={available}
                  className="flex h-9 items-center gap-2 rounded-full bg-[#f5f5f4] px-3 text-[13px] font-medium text-[#1c1917] transition-colors hover:bg-[#e7e5e4] dark:bg-white/[0.06] dark:text-white"
                >
                  <span className={cn("size-2 rounded-full", available ? "bg-[#22c55e]" : "bg-[#a8a29e]")} />
                  {available ? "On sale" : "Sold out"}
                  <span className="text-[12px] font-normal text-[#a8a29e]">· click to change</span>
                </button>
              </Property>

              <Property icon={Star} label="Bestseller">
                <button
                  type="button"
                  onClick={() => setPopular((v) => !v)}
                  aria-pressed={popular}
                  className={cn(
                    "flex h-9 items-center gap-2 rounded-full px-3 text-[13px] font-medium transition-colors",
                    popular ? "bg-[#fffbeb] text-[#b45309] dark:bg-amber-500/10 dark:text-amber-300" : "bg-[#f5f5f4] text-[#78716c] hover:bg-[#e7e5e4] dark:bg-white/[0.06] dark:text-white/60",
                  )}
                >
                  <Star className={cn("size-3.5", popular && "fill-current")} />
                  {popular ? "Shown under Popular" : "Not a bestseller"}
                </button>
              </Property>
              <Hint show={tried && !!problems.category}>{problems.category}</Hint>
            </div>

            <div className="mt-10 space-y-10">
              {/* pricing */}
              <Section
                title="Pricing"
                hint={category ? "Set up the way this category usually sells. Change it anytime." : "Pick a category above and its usual sizes fill in here."}
              >
                {priceMode === "single" ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="doc-price" className="mb-2 block text-[13px] font-medium text-[#44403c] dark:text-white/80">
                        Selling price
                      </label>
                      <Money id="doc-price" size="lg" value={price} onChange={setPrice} invalid={tried && !!problems.price} />
                    </div>
                    <div>
                      <label htmlFor="doc-cost" className="mb-2 block text-[13px] font-medium text-[#44403c] dark:text-white/80">
                        Food cost <span className="font-normal text-[#a8a29e]">· optional</span>
                      </label>
                      <Money id="doc-cost" size="lg" value={cost} onChange={setCost} />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="divide-y divide-[#f0eeec] rounded-2xl border border-[#e7e5e4] dark:divide-white/[0.07] dark:border-white/10">
                      <AnimatePresence initial={false}>
                        {sizes.map((s, i) => (
                          <motion.div key={s.key} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} className="grid grid-cols-[minmax(0,1fr)_160px_36px] items-center gap-3 px-3 py-2.5">
                            <input
                              value={s.label}
                              onChange={(e) => setSizes((l) => l.map((x) => (x.key === s.key ? { ...x, label: e.target.value } : x)))}
                              placeholder={`Size ${i + 1}`}
                              aria-label={`Size ${i + 1} name`}
                              className="h-10 min-w-0 rounded-lg bg-transparent px-2 text-[14.5px] font-medium outline-none placeholder:font-normal placeholder:text-[#c4c0bc] focus:bg-[#fafaf9] dark:focus:bg-white/[0.04]"
                            />
                            <Money value={s.price} onChange={(n) => setSizes((l) => l.map((x) => (x.key === s.key ? { ...x, price: n } : x)))} invalid={tried && s.price <= 0} label={`${s.label || `Size ${i + 1}`} price`} />
                            <button type="button" onClick={() => setSizes((l) => l.filter((x) => x.key !== s.key))} aria-label={`Remove ${s.label || `size ${i + 1}`}`} className="grid size-9 place-items-center rounded-full text-[#a8a29e] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
                              <X className="size-4" />
                            </button>
                          </motion.div>
                        ))}
                      </AnimatePresence>
                      <button type="button" onClick={() => setSizes((l) => [...l, { key: uid(), id: `v${l.length}`, label: "", price: 0 }])} className="flex w-full items-center gap-2 px-5 py-3 text-[13.5px] font-medium text-[#57534e] hover:bg-[#fafaf9] dark:text-white/70 dark:hover:bg-white/[0.03]">
                        <Plus className="size-4" /> Add a size
                      </button>
                    </div>
                    <AnimatePresence initial={false}>
                      {canSuggest && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                          <button
                            type="button"
                            onClick={suggestRest}
                            className="flex w-full items-center gap-3 rounded-xl border border-dashed border-[#f2c3a5] bg-[#fff7ed] px-4 py-3 text-left transition-colors hover:border-[#ea580c] dark:border-[#ea580c]/30 dark:bg-[#ea580c]/10"
                          >
                            <Sparkles className="size-4 shrink-0 text-[#ea580c]" />
                            <span className="min-w-0 flex-1 text-[13px] text-[#57534e] dark:text-white/70">
                              <b className="font-semibold text-[#1c1917] dark:text-white">Fill the other sizes</b> from {sizes[0]?.label} Rs {fmt(firstPrice)}:{" "}
                              {template?.sizes
                                .slice(1)
                                .map((sz) => `${sz.label} Rs ${fmt(suggestPrice(firstPrice, sz.ratio))}`)
                                .join(" · ")}
                            </span>
                            <span className="shrink-0 text-[12.5px] font-semibold text-[#c2410c] dark:text-[#fdba74]">Apply</span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
                <Hint show={tried && !!problems.price}>{problems.price}</Hint>
                {margin !== null && (
                  <div className="mt-5 flex items-center gap-3">
                    <div className="h-1.5 w-28 overflow-hidden rounded-full bg-[#f0eeec] dark:bg-white/10">
                      <div className={cn("h-full rounded-full", margin >= 0.6 ? "bg-[#22c55e]" : margin >= 0.4 ? "bg-[#f59e0b]" : "bg-[#ef4444]")} style={{ width: `${Math.max(0, Math.min(100, margin * 100))}%` }} />
                    </div>
                    <p className="text-[13px] text-[#57534e] dark:text-white/65">
                      <b className="font-semibold text-[#1c1917] dark:text-white">{Math.round(margin * 100)}% margin</b> · you keep Rs {fmt(Math.max(0, basePrice - cost))} a plate
                    </p>
                  </div>
                )}
              </Section>

              {/* add-ons */}
              <Section title="Add-ons" hint="Optional extras guests can add to this dish, like extra cheese or cream.">
                <div className="rounded-2xl border border-[#e7e5e4] px-5 py-4 dark:border-white/10">
                  <div className="space-y-2">
                    <AnimatePresence initial={false}>
                      {extras.map((x) => (
                        <motion.div key={x.key} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="grid grid-cols-[minmax(0,1fr)_150px_36px] items-center gap-2.5">
                          <input
                            value={x.label}
                            onChange={(e) => setExtras((l) => l.map((y) => (y.key === x.key ? { ...y, label: e.target.value } : y)))}
                            placeholder="e.g. Extra cream"
                            aria-label="Add-on name"
                            className="h-11 min-w-0 rounded-xl border border-[#e7e5e4] bg-white px-3.5 text-[14px] outline-none placeholder:text-[#c4c0bc] focus:border-[#a1a1aa] dark:border-white/10 dark:bg-white/[0.03]"
                          />
                          <Money value={x.price} onChange={(n) => setExtras((l) => l.map((y) => (y.key === x.key ? { ...y, price: n } : y)))} placeholder="Free" label="Add-on price" />
                          <button type="button" onClick={() => setExtras((l) => l.filter((y) => y.key !== x.key))} aria-label="Remove add-on" className="grid size-9 place-items-center rounded-full text-[#a8a29e] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
                            <X className="size-4" />
                          </button>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                  <button type="button" onClick={() => setExtras((l) => [...l, { key: uid(), label: "", price: 0 }])} className={cn("-ml-2 flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[13.5px] font-medium text-[#57534e] hover:bg-[#f5f5f4] dark:text-white/70 dark:hover:bg-white/10", extras.length && "mt-2")}>
                    <Plus className="size-4" /> Add an add-on
                  </button>
                </div>
              </Section>

              {/* recipe & COGS */}
              <Section
                title="Recipe & COGS"
                hint="Link stock ingredients to compute live dish cost and automatically deduct inventory on sale."
              >
                {editing ? (
                  <RecipeEditor
                    menuItemId={editing.id}
                    sellingPrice={Number.isFinite(basePrice) ? basePrice : 0}
                    currentCost={cost}
                    variants={cleanSizes
                      .filter((v) => v.id && v.label.trim())
                      .map((v) => ({ id: v.id, label: v.label, price: v.price }))}
                    onApplyCost={(nextCost) => setCost(nextCost)}
                  />
                ) : (
                  <div className="rounded-2xl border border-dashed border-[#d6d3d1] bg-[#fafaf9] px-5 py-4 text-[13.5px] text-[#78716c] dark:border-white/15 dark:bg-white/[0.02] dark:text-white/55">
                    Save this dish first to link recipe ingredients, view live COGS, and calculate exact margin.
                  </div>
                )}
              </Section>

              {/* the one Save button, at the foot of the form on the right */}
              <div className="flex items-center justify-end gap-3 border-t border-[#f0eeec] pt-6 dark:border-white/[0.07]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submit()}
                  className={cn("flex h-12 items-center justify-center rounded-full px-8 text-[14px] font-semibold text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60", valid ? "bg-[#ea580c] shadow-[0_8px_20px_-10px_rgba(234,88,12,0.9)] hover:bg-[#c2410c]" : "bg-[#ea580c]/45")}
                >
                  {saving ? "Saving…" : editing ? "Save changes" : "Save item"}
                </button>
              </div>
            </div>
          </div>

          {/* side column */}
          <aside className="lg:sticky lg:top-8 lg:self-start">
            <p className="mb-3 text-[12px] font-medium text-[#a8a29e]">How it looks on the POS</p>
            <div className="pointer-events-none select-none">
              <ProductCard item={draft} inCart={0} onCustomise={() => {}} />
            </div>

            <div className="mt-6 rounded-2xl bg-[#fafaf9] p-4 dark:bg-white/[0.03]">
              <p className="mb-3 text-[12px] font-medium text-[#a8a29e]">{editing ? "Ready to save" : "Before you save"}</p>
              <ul className="space-y-2.5">
                {checklist.map((c) => (
                  <li key={c.label} className="flex items-center gap-2.5 text-[13.5px]">
                    {c.done ? (
                      <span className="grid size-[18px] place-items-center rounded-full bg-[#1c1917] text-white dark:bg-white dark:text-[#1c1917]">
                        <Check className="size-3" strokeWidth={3} />
                      </span>
                    ) : (
                      <span className="size-[18px] rounded-full border-[1.5px] border-[#d6d3d1] dark:border-white/20" />
                    )}
                    <span className={cn(c.done ? "text-[#1c1917] dark:text-white" : "text-[#78716c] dark:text-muted-foreground")}>{c.label}</span>
                    {c.optional && !c.done && <span className="ml-auto text-[11.5px] text-[#a8a29e]">optional</span>}
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      </div>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent className="rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle>{editing ? "Discard your changes?" : "Leave without saving?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {editing ? `${editing.name} stays as it was before you started editing.` : `What you've entered for ${trimmedName || "the new item"} will be lost.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Keep editing</AlertDialogCancel>
            <AlertDialogAction className="rounded-full bg-red-600 text-white hover:bg-red-700" onClick={onClose}>
              {editing ? "Discard" : "Leave"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
