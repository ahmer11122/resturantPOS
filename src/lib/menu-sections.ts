/* Menu sections: the built-in ones from the demo menu plus sections added by staff from the
   Add item page. Custom sections live in memory for this session (until a backend stores them)
   and every screen reads them reactively, so a new section shows up in the POS and on Items
   straight away. */

import { useSyncExternalStore } from "react";
import type { AddOn } from "./add-ons";
import { apiDelete, apiPost } from "./api-client";
import { COST_RATIO, categories, type BuiltInCategoryId, type CategoryId, type MenuItem } from "./menu-data";
import { onStorageKey, readJson, writeJson } from "./persist";
import { FOOD_TYPES, FOOD_TYPE_FOR, PRICING_FOR, templateById, type FoodType, type SizeTemplate } from "./size-templates";
import { toast } from "./toast";

export type Station = MenuItem["station"];

export interface MenuSection {
  id: CategoryId;
  label: string;
  emoji: string;
  /** uploaded cover for a custom section (built-ins use CATEGORY_PHOTO) */
  photo?: string;
  /** button colour for a custom section without a photo (shown as a monogram) */
  tint?: string;
  /** the size templates it starts on */
  foodType: FoodType;
  /** a type of food made by hand: its name, and its own sizes (fewer than two means one price) */
  typeName?: string;
  sizes?: string[];
  /** a picture of the hand-made type of food */
  typePhoto?: string;
  /** where new dishes in it are cooked by default */
  station: Station;
  /** section-level priced add-ons hydrated from the server */
  addOns?: AddOn[];
  /** typical food-cost share, for margin estimates */
  costRatio: number;
  /** one line shown on dishes that have no description */
  note?: string;
  custom?: boolean;
}

const BUILT_IN_STATION: Record<BuiltInCategoryId, Station> = {
  curries: "Kitchen",
  bbq: "BBQ",
  rice: "Kitchen",
  breads: "Tandoor",
  fastfood: "Kitchen",
  starters: "Kitchen",
  drinks: "Bar",
  desserts: "Kitchen",
};

/** Usual food-cost share by kind of food, for custom sections. */
export const COST_RATIO_FOR: Record<FoodType, number> = { desi: 0.38, fastfood: 0.36, bbq: 0.4, rice: 0.33, drinks: 0.22, desserts: 0.28 };

const BUILT_IN: MenuSection[] = categories
  .filter((c) => c.id !== "all" && c.id !== "popular")
  .map((c) => {
    const id = c.id as BuiltInCategoryId;
    return { id, label: c.label, emoji: c.emoji, foodType: FOOD_TYPE_FOR[id], station: BUILT_IN_STATION[id], costRatio: COST_RATIO[id] };
  });

const KEY = "spice-route:sections:v1";
/** the order staff dragged the categories into (ids); any not listed follow in their usual order */
const ORDER_KEY = "spice-route:section-order:v1";
let custom: MenuSection[] = [];
let hydrated: MenuSection[] | null = null;
let order: string[] = [];
let all: MenuSection[] = BUILT_IN;
let loaded = false;
const listeners = new Set<() => void>();

/** Pick up the saved custom categories the first time the browser asks for them. */
function load(force = false) {
  if ((loaded && !force) || typeof window === "undefined") return;
  loaded = true;
  const saved = readJson<MenuSection[]>(KEY);
  custom = Array.isArray(saved) ? saved : [];
  const savedOrder = readJson<string[]>(ORDER_KEY);
  order = Array.isArray(savedOrder) ? savedOrder : [];
  all = arrange();
}

function arrange() {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  const source = hydrated ?? [...BUILT_IN, ...custom];
  return [...source].sort((a, b) => rank(a.id) - rank(b.id));
}

function emit() {
  all = arrange();
  writeJson(KEY, custom);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // another tab added or removed a category
  const reload = () => {
    load(true);
    cb();
  };
  const off = onStorageKey(KEY, reload);
  const offOrder = onStorageKey(ORDER_KEY, reload);
  return () => {
    listeners.delete(cb);
    off();
    offOrder();
  };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The section already using this name, if any (names are matched ignoring case and spaces). */
export const sectionNamed = (name: string) => getSections().find((s) => norm(s.label) === norm(name));

export interface ServerMenuSectionSnapshot {
  id: string;
  label: string;
  emoji: string;
  photoUrl: string;
  tint: string;
  foodType: string;
  defaultStation: Station;
  addOns?: AddOn[];
  costRatio: number;
  note: string;
  sortOrder: number;
  isCustom: boolean;
}

function fromServerSection(s: ServerMenuSectionSnapshot, extra?: Partial<Pick<MenuSection, "sizes" | "typeName" | "typePhoto">>): MenuSection {
  return {
    id: s.id,
    label: s.label,
    emoji: s.emoji,
    photo: s.photoUrl || undefined,
    tint: s.tint || undefined,
    foodType: (s.foodType as FoodType) || "desi",
    station: s.defaultStation,
    addOns: Array.isArray(s.addOns) ? s.addOns : [],
    costRatio: s.costRatio,
    note: s.note || undefined,
    custom: s.isCustom,
    ...extra,
  };
}

/** Hydrates ALL server sections (built-in updates, addOns, custom sections) and sort order from `GET /api/menu`. */
export function hydrateSectionsFromServer(sections: ServerMenuSectionSnapshot[]) {
  loaded = true;
  if (!sections.length) {
    hydrated = [];
    custom = [];
    order = [];
    writeJson(ORDER_KEY, order);
    emit();
    return;
  }
  const sorted = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);
  const existingExtras = new Map(
    (hydrated ?? custom).map((s) => [s.id, { sizes: s.sizes, typeName: s.typeName, typePhoto: s.typePhoto }]),
  );
  const mapped = sorted.map((s) => fromServerSection(s, existingExtras.get(s.id)));
  hydrated = mapped;
  custom = mapped.filter((s) => s.custom);
  order = sorted.map((s) => s.id);
  writeJson(ORDER_KEY, order);
  emit();
}

/** Add a section on the server and commit it to local reactive state only after confirmation. */
export async function addSection(s: Omit<MenuSection, "id" | "custom">): Promise<MenuSection> {
  load();
  const cleanLabel = s.label.trim().replace(/\s+/g, " ");
  const base = `x-${slug(cleanLabel)}`;
  let id = base;
  for (let n = 2; all.some((x) => x.id === id); n++) id = `${base}-${n}`;

  const created = await apiPost<ServerMenuSectionSnapshot>("/api/menu/sections", {
    id,
    label: cleanLabel,
    emoji: s.emoji,
    photoUrl: s.photo ?? "",
    tint: s.tint ?? "",
    foodType: s.foodType,
    defaultStation: s.station,
    addOns: s.addOns ?? [],
    costRatio: s.costRatio,
    note: s.note ?? "",
    isCustom: true,
  });

  const section = fromServerSection(created, {
    sizes: s.sizes,
    typeName: s.typeName,
    typePhoto: s.typePhoto,
  });

  if (hydrated) {
    hydrated = [...hydrated.filter((x) => x.id !== section.id), section];
    custom = hydrated.filter((x) => x.custom);
  } else {
    custom = [...custom.filter((x) => x.id !== section.id), section];
  }
  if (!order.includes(section.id)) order = [...order, section.id];
  writeJson(ORDER_KEY, order);
  emit();
  return section;
}

export function removeSection(id: CategoryId) {
  load();
  const prevHydrated = hydrated;
  const prevCustom = custom;
  if (hydrated) hydrated = hydrated.filter((s) => s.id !== id);
  custom = custom.filter((s) => s.id !== id);
  emit();
  if (typeof window !== "undefined") {
    void apiDelete(`/api/menu/sections/${encodeURIComponent(id)}`).catch((err) => {
      hydrated = prevHydrated;
      custom = prevCustom;
      emit();
      toast.error("Could not delete category", {
        description: err instanceof Error ? err.message : undefined,
      });
    });
  }
}

/** Two categories trade places. The new order is saved and shows on every screen. */
export function swapSections(a: CategoryId, b: CategoryId) {
  load();
  const ids: string[] = all.map((s) => s.id);
  const i = ids.indexOf(a);
  const j = ids.indexOf(b);
  if (i < 0 || j < 0 || i === j) return;
  const prevOrder = order;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  order = ids;
  writeJson(ORDER_KEY, order);
  emit();
  if (typeof window !== "undefined") {
    void apiPost("/api/menu/sections/reorder", { orderedIds: ids }).catch((err) => {
      order = prevOrder;
      writeJson(ORDER_KEY, order);
      emit();
      toast.error("Could not save category order", {
        description: err instanceof Error ? err.message : undefined,
      });
    });
  }
}

export const getSections = () => {
  load();
  return all;
};
export const getSection = (id: CategoryId) => getSections().find((s) => s.id === id);

/** Every real section (not "All" or "Popular"), built-in first, then the ones staff added. */
export function useSections() {
  return useSyncExternalStore(subscribe, getSections, () => BUILT_IN);
}

/* lookups that work for custom sections too */
export const sectionLabel = (id: CategoryId) => getSection(id)?.label ?? id;
export const costRatioOf = (id: CategoryId) => getSection(id)?.costRatio ?? 0.35;
export const foodTypeOf = (id: CategoryId): FoodType => getSection(id)?.foodType ?? "desi";
export const stationOf = (id: CategoryId): Station => getSection(id)?.station ?? "Kitchen";
/** POS button colours for custom sections, in the same warm family as the rest of the app. */
export const SECTION_TINTS = ["#ea580c", "#dc2626", "#d97706", "#65a30d", "#0d9488", "#2563eb", "#7c3aed", "#44403c"];

/** One or two letters for a monogram: "Chinese Deals" → "CD", "Shawarma" → "S". */
export const monogram = (label: string) =>
  label
    .trim()
    .split(/\s+/)
    .filter((w) => /[a-z0-9]/i.test(w))
    .slice(0, 2)
    .map((w) => w.match(/[a-z0-9]/i)![0].toUpperCase())
    .join("") || "?";

/** The pricing a section starts with: built-ins use their usual one, custom sections the first
    template of their kind of food. Null means one price. */
export function pricingOf(id: CategoryId): SizeTemplate | null {
  const own = getSection(id);
  // a category with its own, hand-made sizes
  if (own?.sizes) {
    return own.sizes.length >= 2
      ? { id: `own-${id}`, name: own.typeName || own.label, use: "Your sizes", sizes: own.sizes.map((label, i) => ({ label, ratio: 1 + i * 0.75 })) }
      : null;
  }
  if (id in PRICING_FOR) {
    const t = PRICING_FOR[id as BuiltInCategoryId];
    return t ? (templateById(t) ?? null) : null;
  }
  return FOOD_TYPES.find((f) => f.id === foodTypeOf(id))?.template[0] ?? null;
}

export const emojiOf = (id: CategoryId) => getSection(id)?.emoji ?? "🍽️";
