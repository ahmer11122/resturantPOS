/* Tiny helpers to keep the demo menu in the browser (localStorage) until a backend stores it, so
   dishes added on Items are still there on the order screen after a reload, a new tab or a
   restart. Reads and writes never throw: with storage blocked or full the app just carries on in
   memory, as before. */

export function readJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Returns false when it could not be stored (private mode, quota full). */
export function writeJson(key: string, value: unknown): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Run `fn` when another tab changes this key, so every open tab shows the same menu. */
export function onStorageKey(key: string, fn: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = (e: StorageEvent) => {
    if (e.key === key || e.key === null) fn();
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}
