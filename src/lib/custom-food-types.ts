/* Types of food made by hand in "New category" (name, picture, sizes). Saved here so they come
   back as cards under "Type of food" the next time a category is made, in this browser, until
   a backend stores them. */

import { useSyncExternalStore } from "react";
import { apiPost } from "./api-client";
import { onStorageKey, readJson, writeJson } from "./persist";
import { toast } from "./toast";

export interface SavedFoodType {
  id: string;
  name: string;
  photo?: string;
  /** size names, smallest first; fewer than two means one price */
  sizes: string[];
}

const KEY = "spice-route:food-types:v1";
const EMPTY: SavedFoodType[] = [];
let current: SavedFoodType[] | null = null;
const listeners = new Set<() => void>();

function read(): SavedFoodType[] {
  if (current) return current;
  if (typeof window === "undefined") return EMPTY;
  const saved = readJson<SavedFoodType[]>(KEY);
  current = Array.isArray(saved) ? saved : EMPTY;
  return current;
}

function write(next: SavedFoodType[]) {
  current = next;
  writeJson(KEY, next);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // another tab saved or removed one
  const off = onStorageKey(KEY, () => {
    current = null;
    cb();
  });
  return () => {
    listeners.delete(cb);
    off();
  };
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The saved type with this name, if there is one (names are matched ignoring case and spaces). */
export const foodTypeNamed = (name: string) => read().find((t) => norm(t.name) === norm(name));

export function hydrateFoodTypesFromServer(
  items: Array<{ id: string; name: string; photoUrl: string; sizes: string[] }>,
) {
  write(
    items.map((t) => ({
      id: t.id,
      name: t.name,
      photo: t.photoUrl || undefined,
      sizes: t.sizes,
    })),
  );
}

export function addFoodType(t: Omit<SavedFoodType, "id">): SavedFoodType {
  const prev = read();
  const saved: SavedFoodType = { ...t, name: t.name.trim().replace(/\s+/g, " "), id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` };
  write([...prev, saved]);
  if (typeof window !== "undefined") {
    void apiPost("/api/menu/food-types", {
      id: saved.id,
      name: saved.name,
      photoUrl: saved.photo ?? "",
      sizes: saved.sizes,
    }).catch((err) => {
      write(prev);
      toast.error("Could not save food type", {
        description: err instanceof Error ? err.message : undefined,
      });
    });
  }
  return saved;
}

export function removeFoodType(id: string) {
  write(read().filter((t) => t.id !== id));
}

export function useFoodTypes() {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
