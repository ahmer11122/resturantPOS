"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import { hydrateFoodTypesFromServer } from "@/lib/custom-food-types";
import { getCustomPhoto, setCustomPhoto } from "@/lib/custom-photos";
import { type CategoryId, type DealPart, type MenuItem, type ModifierGroup, type Variant } from "@/lib/menu-data";
import { costRatioOf, hydrateSectionsFromServer, type ServerMenuSectionSnapshot } from "@/lib/menu-sections";
import { loadCachedMenuSnapshot, saveCachedMenuSnapshot } from "@/lib/offline/db";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";

const round10 = (n: number) => Math.round(n / 10) * 10;

/**
 * New price after a % change: nearest Rs 5 under Rs 100, nearest Rs 10 above — and always at least
 * one step, so cheap items like a Rs 40 roti still move instead of rounding back to the old price.
 */
export function adjustedPrice(price: number, pct: number) {
  const step = price < 100 ? 5 : 10;
  let next = Math.round((price * (1 + pct / 100)) / step) * step;
  if (pct > 0 && next <= price) next = price + step;
  if (pct < 0 && next >= price) next = price - step;
  return Math.max(step, next);
}

/** Base selling price: the first (default) variant, or the item price. */
export const basePrice = (i: MenuItem) => i.variants?.[0]?.price ?? i.price;
export const costOf = (i: MenuItem) => i.cost ?? round10(basePrice(i) * costRatioOf(i.category));
export const marginOf = (i: MenuItem) => {
  const p = basePrice(i);
  return p ? (p - costOf(i)) / p : 0;
};

export interface Removed {
  item: MenuItem;
  index: number;
  imageUrl?: string;
}

interface MenuState {
  items: MenuItem[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: () => void;
  getImageUrl: (id: string) => string;
  save: (item: MenuItem, opts?: { imageUrl?: string }) => Promise<MenuItem>;
  remove: (id: string) => Promise<boolean>;
  /** delete several items; returns them with their places so the delete can be undone */
  removeMany: (ids: string[]) => Removed[];
  /** put deleted items back where they were */
  restore: (removed: Removed[]) => void;
  toggleSoldOut: (id: string) => Promise<boolean>;
  togglePopular: (id: string) => Promise<boolean>;
  /** raise (or lower) every price in a category by a percentage, rounded to Rs 5 / Rs 10 */
  adjustPrices: (category: CategoryId | "all", pct: number) => Promise<number>;
}

interface ServerMenuItem {
  id: string;
  sectionId: string;
  name: string;
  emoji: string;
  description: string;
  imageUrl: string;
  basePrice: number;
  costPrice: number;
  station: MenuItem["station"];
  popular: boolean;
  soldOut: boolean;
  isDeal: boolean;
  aliases?: string;
  variants: Variant[];
  modifiers: ModifierGroup[];
  dealParts: DealPart[];
}

interface ServerMenuResponse {
  sections: ServerMenuSectionSnapshot[];
  items: ServerMenuItem[];
  foodTypes: Array<{ id: string; name: string; photoUrl: string; sizes: string[] }>;
}

const Ctx = createContext<MenuState | null>(null);
const MENU_QUERY_KEY = ["menu"] as const;

function fromServerItem(s: ServerMenuItem): MenuItem {
  return {
    id: s.id,
    name: s.name,
    category: s.sectionId,
    emoji: s.emoji,
    description: s.description || undefined,
    price: s.basePrice,
    cost: s.costPrice,
    station: s.station,
    aliases: s.aliases || undefined,
    popular: s.popular || undefined,
    soldOut: s.soldOut || undefined,
    variants: s.variants.length ? s.variants : undefined,
    modifiers: s.modifiers.length ? s.modifiers : undefined,
    deal: s.dealParts.length ? s.dealParts : undefined,
  };
}

function isSafeImageUrl(url: string | undefined): url is string {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.startsWith("blob:") || lower.startsWith("data:") || lower.startsWith("javascript:")) {
    return false;
  }
  return true;
}

function toServerItemPayload(item: MenuItem, explicitImageUrl?: string) {
  const candidate = explicitImageUrl !== undefined ? explicitImageUrl : getCustomPhoto(item.id);
  const imageUrl = isSafeImageUrl(candidate) ? candidate : "";
  return {
    id: item.id,
    sectionId: item.category,
    name: item.name,
    emoji: item.emoji,
    description: item.description ?? "",
    imageUrl,
    basePrice: Math.round(item.price),
    costPrice: item.cost !== undefined ? Math.round(item.cost) : undefined,
    station: item.station,
    popular: Boolean(item.popular),
    soldOut: Boolean(item.soldOut),
    isDeal: Boolean(item.deal?.length),
    aliases: item.aliases ?? "",
    variants: item.variants ?? [],
    modifiers: item.modifiers ?? [],
    dealParts: item.deal ?? [],
  };
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const enabled = Boolean(session && !session.locked);

  const query = useQuery({
    queryKey: MENU_QUERY_KEY,
    queryFn: () => apiGet<ServerMenuResponse>("/api/menu"),
    enabled,
    staleTime: 30_000,
  });

  const [cachedMenu, setCachedMenu] = useState<ServerMenuResponse | null>(null);

  useEffect(() => {
    let active = true;
    void loadCachedMenuSnapshot<ServerMenuResponse>().then((snap) => {
      if (active && snap) setCachedMenu(snap);
    });
    return () => {
      active = false;
    };
  }, []);

  const { refetch: queryRefetch } = query;
  const effectiveData = query.data ?? cachedMenu;
  const isLoading = enabled && query.isLoading && !effectiveData;
  const isError = enabled && query.isError && !effectiveData;
  const error = useMemo(
    () =>
      isError
        ? query.error instanceof Error
          ? query.error
          : new Error("Could not load menu from the server.")
        : null,
    [isError, query.error],
  );
  const refetch = useCallback(() => {
    void queryRefetch();
  }, [queryRefetch]);

  useEffect(() => {
    if (!effectiveData) return;
    hydrateSectionsFromServer(effectiveData.sections);
    hydrateFoodTypesFromServer(effectiveData.foodTypes);
    for (const s of effectiveData.items) {
      if (isSafeImageUrl(s.imageUrl)) {
        setCustomPhoto(s.id, s.imageUrl);
      } else {
        setCustomPhoto(s.id, undefined);
      }
    }
    if (query.data) {
      void saveCachedMenuSnapshot(query.data);
    }
  }, [effectiveData, query.data]);

  const items = useMemo<MenuItem[]>(
    () => (effectiveData ? effectiveData.items.map(fromServerItem) : []),
    [effectiveData],
  );

  const imageUrlMap = useMemo(() => {
    const map = new Map<string, string>();
    if (effectiveData) {
      for (const s of effectiveData.items) {
        if (s.imageUrl) map.set(s.id, s.imageUrl);
      }
    }
    return map;
  }, [effectiveData]);

  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const imageUrlMapRef = useRef(imageUrlMap);
  useEffect(() => {
    imageUrlMapRef.current = imageUrlMap;
  }, [imageUrlMap]);

  const getImageUrl = useCallback((id: string) => imageUrlMap.get(id) ?? "", [imageUrlMap]);

  const updateCache = useCallback(
    (updater: (prev: ServerMenuItem[]) => ServerMenuItem[]) => {
      queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, (prev) =>
        prev ? { ...prev, items: updater(prev.items) } : prev,
      );
    },
    [queryClient],
  );

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: MENU_QUERY_KEY });
  }, [queryClient]);

  const save = useCallback(
    async (item: MenuItem, opts?: { imageUrl?: string }): Promise<MenuItem> => {
      const fixed: MenuItem = item.variants?.length
        ? { ...item, price: Math.min(...item.variants.map((v) => v.price)) }
        : { ...item, variants: undefined };

      const exists = itemsRef.current.some((x) => x.id === fixed.id);
      const preservedUrl =
        opts?.imageUrl !== undefined
          ? opts.imageUrl
          : imageUrlMapRef.current.get(fixed.id) ?? (isSafeImageUrl(getCustomPhoto(fixed.id)) ? getCustomPhoto(fixed.id) : "");
      const payload = toServerItemPayload(fixed, preservedUrl);

      const snapshot = queryClient.getQueryData<ServerMenuResponse>(MENU_QUERY_KEY);
      const optimistic: ServerMenuItem = {
        id: payload.id,
        sectionId: payload.sectionId,
        name: payload.name,
        emoji: payload.emoji,
        description: payload.description,
        imageUrl: payload.imageUrl,
        basePrice: payload.basePrice,
        costPrice: payload.costPrice ?? costOf(fixed),
        station: payload.station,
        popular: payload.popular,
        soldOut: payload.soldOut,
        isDeal: payload.isDeal,
        variants: payload.variants,
        modifiers: payload.modifiers,
        dealParts: payload.dealParts,
      };

      updateCache((prev) =>
        prev.some((x) => x.id === optimistic.id)
          ? prev.map((x) => (x.id === optimistic.id ? optimistic : x))
          : [optimistic, ...prev],
      );

      try {
        const savedServer = exists
          ? await apiPatch<ServerMenuItem>(`/api/menu/items/${encodeURIComponent(fixed.id)}`, payload)
          : await apiPost<ServerMenuItem>("/api/menu/items", payload);
        updateCache((prev) =>
          prev.some((x) => x.id === savedServer.id)
            ? prev.map((x) => (x.id === savedServer.id ? savedServer : x))
            : [savedServer, ...prev],
        );
        setCustomPhoto(savedServer.id, isSafeImageUrl(savedServer.imageUrl) ? savedServer.imageUrl : undefined);
        invalidate();
        return fromServerItem(savedServer);
      } catch (err) {
        if (snapshot) {
          queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, snapshot);
        }
        invalidate();
        throw err;
      }
    },
    [queryClient, updateCache, invalidate],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const snapshot = queryClient.getQueryData<ServerMenuResponse>(MENU_QUERY_KEY);
      updateCache((prev) => prev.filter((x) => x.id !== id));
      try {
        await apiDelete(`/api/menu/items/${encodeURIComponent(id)}`);
        invalidate();
        return true;
      } catch (err) {
        if (snapshot) {
          queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, snapshot);
        }
        toast.error("Could not delete menu item", { description: err instanceof Error ? err.message : undefined });
        invalidate();
        return false;
      }
    },
    [queryClient, updateCache, invalidate],
  );

  const removeMany = useCallback(
    (ids: string[]) => {
      const gone = new Set(ids);
      const removed = itemsRef.current.flatMap((item, index) =>
        gone.has(item.id)
          ? [{ item, index, imageUrl: imageUrlMapRef.current.get(item.id) ?? "" }]
          : [],
      );
      const snapshot = queryClient.getQueryData<ServerMenuResponse>(MENU_QUERY_KEY);
      updateCache((prev) => prev.filter((x) => !gone.has(x.id)));
      void Promise.all(ids.map((id) => apiDelete(`/api/menu/items/${encodeURIComponent(id)}`)))
        .then(() => invalidate())
        .catch((err) => {
          if (snapshot) {
            queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, snapshot);
          }
          toast.error("Could not delete selected items", { description: err instanceof Error ? err.message : undefined });
          invalidate();
        });
      return removed;
    },
    [queryClient, updateCache, invalidate],
  );

  const restore = useCallback(
    (removed: Removed[]) => {
      const ordered = [...removed].sort((a, b) => a.index - b.index);
      void Promise.all(
        ordered.map((r) => {
          const url = r.imageUrl ?? imageUrlMapRef.current.get(r.item.id) ?? "";
          return apiPost("/api/menu/items", toServerItemPayload(r.item, url));
        }),
      )
        .then(() => invalidate())
        .catch((err) => {
          toast.error("Could not restore items", { description: err instanceof Error ? err.message : undefined });
          invalidate();
        });
    },
    [invalidate],
  );

  const toggleSoldOut = useCallback(
    async (id: string): Promise<boolean> => {
      const curr = itemsRef.current.find((x) => x.id === id);
      const next = curr ? !curr.soldOut : true;
      const snapshot = queryClient.getQueryData<ServerMenuResponse>(MENU_QUERY_KEY);
      updateCache((prev) => prev.map((x) => (x.id === id ? { ...x, soldOut: next } : x)));
      try {
        await apiPatch(`/api/menu/items/${encodeURIComponent(id)}/sold-out`, { soldOut: next });
        invalidate();
        return true;
      } catch (err) {
        if (snapshot) {
          queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, snapshot);
        }
        toast.error("Could not update availability", { description: err instanceof Error ? err.message : undefined });
        invalidate();
        return false;
      }
    },
    [queryClient, updateCache, invalidate],
  );

  const togglePopular = useCallback(
    async (id: string): Promise<boolean> => {
      const curr = itemsRef.current.find((x) => x.id === id);
      const next = curr ? !curr.popular : true;
      const snapshot = queryClient.getQueryData<ServerMenuResponse>(MENU_QUERY_KEY);
      updateCache((prev) => prev.map((x) => (x.id === id ? { ...x, popular: next } : x)));
      try {
        await apiPatch(`/api/menu/items/${encodeURIComponent(id)}`, { popular: next });
        invalidate();
        return true;
      } catch (err) {
        if (snapshot) {
          queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, snapshot);
        }
        toast.error("Could not update item", { description: err instanceof Error ? err.message : undefined });
        invalidate();
        return false;
      }
    },
    [queryClient, updateCache, invalidate],
  );

  const adjustPrices = useCallback(
    async (category: CategoryId | "all", pct: number): Promise<number> => {
      const snapshot = queryClient.getQueryData<ServerMenuResponse>(MENU_QUERY_KEY);
      updateCache((prev) =>
        prev.map((i) => {
          if (category !== "all" && i.sectionId !== category) return i;
          const variants = i.variants.map((v) => ({ ...v, price: adjustedPrice(v.price, pct) }));
          const basePrice = variants.length ? Math.min(...variants.map((v) => v.price)) : adjustedPrice(i.basePrice, pct);
          return { ...i, basePrice, variants };
        }),
      );
      try {
        const res = await apiPost<{ updatedCount: number }>("/api/menu/items/bulk-price", {
          sectionId: category,
          pct,
        });
        invalidate();
        return res.updatedCount;
      } catch (err) {
        if (snapshot) {
          queryClient.setQueryData<ServerMenuResponse>(MENU_QUERY_KEY, snapshot);
        }
        invalidate();
        throw err;
      }
    },
    [queryClient, updateCache, invalidate],
  );

  const value = useMemo<MenuState>(
    () => ({
      items,
      isLoading,
      isError,
      error,
      refetch,
      getImageUrl,
      save,
      remove,
      removeMany,
      restore,
      toggleSoldOut,
      togglePopular,
      adjustPrices,
    }),
    [items, isLoading, isError, error, refetch, getImageUrl, save, remove, removeMany, restore, toggleSoldOut, togglePopular, adjustPrices],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMenu() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useMenu must be used inside <MenuProvider>");
  return ctx;
}
