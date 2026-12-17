/* The restaurant's floor layout (floors + where each table stands and how many it seats), saved in
   this browser so it survives a reload. Live table state (guests, bills) is not saved here.
   Read through useSyncExternalStore: the server and the first client render see "no saved layout",
   then the saved one is applied, so hydration always matches. */

import type { Area, AreaId } from "./pos-data";

const KEY = "spice-route.floor-layout.v1";

export interface SavedTable {
  no: string;
  seats: number;
  area: AreaId;
  cx: number;
  cy: number;
}

export interface SavedLayout {
  areas: Area[];
  tables: SavedTable[];
}

const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cached: SavedLayout | null = null;

function read(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null; // private mode / blocked storage: behave as if nothing is saved
  }
}

function parse(raw: string | null): SavedLayout | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as SavedLayout;
    if (!Array.isArray(data.areas) || !Array.isArray(data.tables) || !data.areas.length) return null;
    return data;
  } catch {
    return null;
  }
}

/** The saved layout, the same object until it changes (as useSyncExternalStore requires). */
export function getSavedLayout(): SavedLayout | null {
  const raw = read();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

export const getServerLayout = () => null;

export function subscribeLayout(cb: () => void) {
  listeners.add(cb);
  // another tab or window changed the layout
  const onStorage = (e: StorageEvent) => e.key === KEY && cb();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

const notify = () => listeners.forEach((l) => l());

/** Save the layout; does nothing when it has not changed. */
export function saveLayout(layout: SavedLayout) {
  const raw = JSON.stringify(layout);
  if (raw === read()) return;
  try {
    window.localStorage.setItem(KEY, raw);
  } catch {
    return; // storage full or blocked: the layout still works for this session
  }
  notify();
}

/** Forget the saved layout and go back to the default floors. */
export function clearLayout() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {}
  notify();
}
