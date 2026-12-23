"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, apiPost, apiPut } from "@/lib/api-client";
import { OPEN_TABS } from "@/lib/bills-data";
import { canvasHeightFor, clampSpot, findSpot } from "@/lib/floor-layout";
import { loadCachedTablesSnapshot, saveCachedTablesSnapshot } from "@/lib/offline/db";
import { FLOOR_H, areas as seedAreas, tables as seed, type Area, type AreaId, type DiningTable, type TableStatus } from "@/lib/pos-data";
import { priceOrder } from "@/lib/pricing";
import { useSession } from "@/lib/session";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { toast } from "@/lib/toast";

export interface StoredTable extends Omit<DiningTable, "mins"> {
  /** DB primary key when backed by SQLite */
  id?: string;
  /** whether the table currently has an active order on the server */
  hasActiveOrder?: boolean;
  /** the party paid before eating: still seated, nothing left to collect */
  prepaid?: boolean;
  /** epoch ms when the party sat down */
  seatedAt?: number;
  qrToken?: string;
  mergedIntoTableId?: string | null;
}

export interface LiveTable extends StoredTable {
  /** minutes since the party sat down */
  mins: number;
}

/** A floor taken out of the plan, kept so a delete can be undone. */
export interface RemovedFloor {
  area: Area;
  index: number;
  tables: StoredTable[];
}

export interface TableDraft {
  no: string;
  seats: number;
  area: AreaId;
}

interface ServerFloorResponse {
  areas: Array<{
    id: string;
    name: string;
    prefix: string;
    decor: Area["decor"];
    sortOrder: number;
  }>;
  tables: Array<{
    id: string;
    areaId: string;
    tableNo: string;
    seats: number;
    cx: number;
    cy: number;
    status: TableStatus;
    activeOrderId: string | null;
    activeOrderTotal: number | null;
    activeOrderPrepaid: boolean;
    mergedIntoTableId: string | null;
    assignedServerId: string | null;
    assignedServerName: string | null;
    guests: number | null;
    seatedAt: number | null;
    qrToken: string;
  }>;
}

interface TablesState {
  tables: LiveTable[];
  /** floors / dining areas, in display order */
  areas: Area[];
  /** true on initial authenticated load before cache or server responds */
  isLoading: boolean;
  /** true if initial authenticated load failed before cache or server responded */
  isError: boolean;
  /** re-fetch floor plan data from the server */
  refetch: () => void;
  /** `index` is where the floor goes in the tab order (default: last) */
  addArea: (name: string, index?: number) => AreaId;
  renameArea: (id: AreaId, name: string) => void;
  /** removes the floor and its (free) tables */
  removeArea: (id: AreaId) => RemovedFloor | undefined;
  /** put a just-deleted floor (and its tables) back where it was */
  restoreArea: (r: RemovedFloor) => void;
  addTable: (t: TableDraft) => void;
  /** change a table's number, seats or floor */
  editTable: (no: string, t: TableDraft) => void;
  /** drag a table to a new spot on its floor */
  placeTable: (no: string, cx: number, cy: number) => void;
  /** reposition multiple tables on a floor in one save; returns previous coordinates for undo */
  arrangeTables: (
    area: AreaId,
    placements: Array<{ no: string; cx: number; cy: number }>,
  ) => Array<{ no: string; cx: number; cy: number }>;
  /** returns the removed table so the delete can be undone */
  removeTable: (no: string) => StoredTable | undefined;
  restoreTable: (t: StoredTable) => void;
  /** next free number for a floor, e.g. "T13" */
  nextNumber: (area: AreaId) => string;
  byNo: (no: string) => LiveTable | undefined;
  seat: (no: string, guests: number, server?: string, serverId?: string | null) => void;
  /** POS sent a dine-in order — seat the table if nobody is there yet */
  occupyFromOrder: (no: string, guests: number, server?: string) => void;
  reserve: (no: string, r: NonNullable<DiningTable["reservation"]>) => void;
  cancelReservation: (no: string) => void;
  requestBill: (no: string) => void;
  /** bill paid — table goes to cleaning */
  settle: (no: string) => void;
  /** paid before the meal — the party stays seated until they leave */
  markPrepaid: (no: string) => void;
  /** bill paid and the table is free straight away (Settings › Tables › free tables on payment) */
  free: (no: string) => void;
  markClean: (no: string) => void;
  move: (from: string, to: string) => void;
}

const Ctx = createContext<TablesState | null>(null);
const TABLES_QUERY_KEY = ["tables"] as const;
const TICK_MS = 15_000;

const INITIAL_FALLBACK: StoredTable[] = seed.map(({ mins, ...t }) => ({
  ...t,
  bill: OPEN_TABS[t.no]
    ? priceOrder(OPEN_TABS[t.no].lines, "dine-in", 0, { s: DEFAULT_SETTINGS }).total
    : t.bill,
  seatedAt: mins !== undefined ? Date.now() - mins * 60_000 : undefined,
}));

function mapServerTables(data: ServerFloorResponse): { areas: Area[]; tables: StoredTable[] } {
  return {
    areas: data.areas.map((a) => ({ id: a.id, name: a.name, prefix: a.prefix, decor: a.decor })),
    tables: data.tables.map((t) => ({
      id: t.id,
      no: t.tableNo,
      seats: t.seats,
      area: t.areaId,
      cx: t.cx,
      cy: t.cy,
      status: t.status,
      hasActiveOrder: Boolean(t.activeOrderId),
      guests: t.guests ?? undefined,
      bill: t.activeOrderTotal ?? undefined,
      server: t.assignedServerName ?? undefined,
      seatedAt: t.seatedAt ?? undefined,
      prepaid: t.activeOrderPrepaid,
      qrToken: t.qrToken,
      mergedIntoTableId: t.mergedIntoTableId,
    })),
  };
}

export function TablesProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const enabled = Boolean(session && !session.locked);

  const query = useQuery({
    queryKey: TABLES_QUERY_KEY,
    queryFn: () => apiGet<ServerFloorResponse>("/api/tables"),
    enabled,
    staleTime: 15_000,
  });

  const { refetch: queryRefetch } = query;
  const [localState, setLocalState] = useState<{
    areas: Area[];
    tables: StoredTable[];
    hydrated: boolean;
  }>(() => {
    if (query.data) {
      const mapped = mapServerTables(query.data);
      return { areas: mapped.areas, tables: mapped.tables, hydrated: true };
    }
    return { areas: seedAreas, tables: INITIAL_FALLBACK, hydrated: false };
  });
  const [nowMs, setNowMs] = useState<number>(0);
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasServerDataRef = useRef(Boolean(query.data));

  useEffect(() => {
    if (hasServerDataRef.current) return;
    let active = true;
    void loadCachedTablesSnapshot<ServerFloorResponse>().then((snap) => {
      if (!active || !snap || hasServerDataRef.current) return;
      const mapped = mapServerTables(snap);
      setLocalState({ areas: mapped.areas, tables: mapped.tables, hydrated: true });
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!query.data) return;
    hasServerDataRef.current = true;
    const mapped = mapServerTables(query.data);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalState({ areas: mapped.areas, tables: mapped.tables, hydrated: true });
    void saveCachedTablesSnapshot(query.data);
  }, [query.data]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const areaRef = useRef(localState.areas);
  const listRef = useRef(localState.tables);
  useEffect(() => {
    areaRef.current = localState.areas;
  }, [localState.areas]);
  useEffect(() => {
    listRef.current = localState.tables;
  }, [localState.tables]);

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: TABLES_QUERY_KEY });
  }, [queryClient]);

  const refetch = useCallback(() => {
    void queryRefetch();
  }, [queryRefetch]);

  const scheduleLayoutSave = useCallback(
    (nextAreas: Area[], nextTables: StoredTable[]) => {
      if (!enabled) return;
      if (layoutTimer.current) clearTimeout(layoutTimer.current);
      layoutTimer.current = setTimeout(() => {
        void apiPut("/api/tables/layout", {
          areas: nextAreas.map((a) => ({ id: a.id, name: a.name, prefix: a.prefix, decor: a.decor })),
          tables: nextTables.map((t) => ({
            id: t.id,
            areaId: t.area,
            tableNo: t.no,
            seats: t.seats,
            cx: Math.round(t.cx),
            cy: Math.round(t.cy),
          })),
        })
          .then(() => invalidate())
          .catch((err) => {
            toast.error("Could not save floor layout", {
              description: err instanceof Error ? err.message : undefined,
            });
            invalidate();
          });
      }, 200);
    },
    [enabled, invalidate],
  );

  const persistStatus = useCallback(
    (
      no: string,
      status: TableStatus,
      guests?: number | null,
      assignedServerId?: string | null,
    ) => {
      if (!enabled) return;
      const match = listRef.current.find((t) => t.no === no);
      const id = match?.id ?? no;
      void apiPatch(`/api/tables/${encodeURIComponent(id)}/status`, {
        status,
        ...(guests !== undefined ? { guests } : {}),
        ...(assignedServerId !== undefined ? { assignedServerId } : {}),
      })
        .then(() => invalidate())
        .catch((err) => {
          toast.error("Could not update table status", {
            description: err instanceof Error ? err.message : undefined,
          });
          invalidate();
        });
    },
    [enabled, invalidate],
  );

  const update = useCallback(
    (no: string, fn: (t: StoredTable) => StoredTable) =>
      setLocalState((prev) => ({
        ...prev,
        tables: prev.tables.map((t) => (t.no === no ? fn(t) : t)),
      })),
    [],
  );

  const seat = useCallback(
    (no: string, guests: number, server = "Ayesha", serverId?: string | null) => {
      update(no, (t) => ({
        ...t,
        status: "occupied",
        guests,
        server,
        seatedAt: Date.now(),
        bill: 0,
        reservation: undefined,
        prepaid: false,
      }));
      persistStatus(no, "occupied", guests, serverId);
    },
    [update, persistStatus],
  );

  const occupyFromOrder = useCallback(
    (no: string, guests: number, server?: string) => {
      update(no, (t) =>
        t.status === "available" || t.status === "reserved" || t.status === "cleaning"
          ? {
              ...t,
              status: "occupied",
              guests,
              server: server ?? t.server ?? "Ayesha",
              seatedAt: Date.now(),
              bill: 0,
              reservation: undefined,
              prepaid: false,
            }
          : t,
      );
      persistStatus(no, "occupied", guests);
    },
    [update, persistStatus],
  );

  const reserve = useCallback(
    (no: string, r: NonNullable<DiningTable["reservation"]>) => {
      update(no, (t) => ({ ...t, status: "reserved", reservation: r }));
      persistStatus(no, "reserved");
    },
    [update, persistStatus],
  );

  const cancelReservation = useCallback(
    (no: string) => {
      update(no, (t) => ({ ...t, status: "available", reservation: undefined }));
      persistStatus(no, "available");
    },
    [update, persistStatus],
  );

  const requestBill = useCallback(
    (no: string) => {
      update(no, (t) => ({ ...t, status: "billing" as TableStatus }));
      persistStatus(no, "billing");
    },
    [update, persistStatus],
  );

  const settle = useCallback(
    (no: string) => {
      update(no, (t) => ({
        ...t,
        status: "cleaning",
        guests: undefined,
        bill: undefined,
        seatedAt: undefined,
        server: undefined,
        prepaid: false,
      }));
      persistStatus(no, "cleaning");
    },
    [update, persistStatus],
  );

  const markPrepaid = useCallback(
    (no: string) => {
      update(no, (t) => ({ ...t, status: "occupied", bill: 0, prepaid: true }));
      persistStatus(no, "occupied");
    },
    [update, persistStatus],
  );

  const markClean = useCallback(
    (no: string) => {
      update(no, (t) => ({ ...t, status: "available" }));
      persistStatus(no, "available");
    },
    [update, persistStatus],
  );

  const free = useCallback(
    (no: string) => {
      update(no, (t) => ({
        ...t,
        status: "available",
        guests: undefined,
        bill: undefined,
        seatedAt: undefined,
        server: undefined,
        prepaid: false,
      }));
      persistStatus(no, "available");
    },
    [update, persistStatus],
  );

  const move = useCallback(
    (from: string, to: string) => {
      const src = listRef.current.find((t) => t.no === from);
      const dst = listRef.current.find((t) => t.no === to);
      setLocalState((prev) => {
        const s = prev.tables.find((t) => t.no === from);
        if (!s) return prev;
        return {
          ...prev,
          tables: prev.tables.map((t) => {
            if (t.no === to) {
              return {
                ...t,
                status: s.status,
                guests: s.guests,
                bill: s.bill,
                server: s.server,
                seatedAt: s.seatedAt,
                reservation: undefined,
                prepaid: s.prepaid,
              };
            }
            if (t.no === from) {
              return {
                ...t,
                status: "cleaning",
                guests: undefined,
                bill: undefined,
                server: undefined,
                seatedAt: undefined,
                prepaid: false,
              };
            }
            return t;
          }),
        };
      });

      if (enabled) {
        const fromRef = src?.id ?? from;
        const toRef = dst?.id ?? to;
        void apiPost(`/api/tables/${encodeURIComponent(fromRef)}/transfer`, { toTableId: toRef })
          .then(() => invalidate())
          .catch((err) => {
            toast.error("Could not transfer table", {
              description: err instanceof Error ? err.message : undefined,
            });
            invalidate();
          });
      }
    },
    [enabled, invalidate],
  );

  /* ---- layout editing ---- */

  const prefixFor = useCallback(
    (area: AreaId) => areaRef.current.find((a) => a.id === area)?.prefix ?? "T",
    [],
  );

  const nextNumber = useCallback(
    (area: AreaId) => {
      const prefix = prefixFor(area);
      const used = listRef.current.map((t) => t.no.toUpperCase());
      let n =
        1 +
        Math.max(
          0,
          ...listRef.current
            .filter((t) => t.no.startsWith(prefix))
            .map((t) => Number(t.no.slice(prefix.length)) || 0),
        );
      while (used.includes(`${prefix}${n}`)) n++;
      return `${prefix}${n}`;
    },
    [prefixFor],
  );

  const addArea = useCallback(
    (name: string, index?: number) => {
      const currentAreas = areaRef.current;
      const base =
        name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "floor";
      let id = base;
      for (let i = 2; currentAreas.some((a) => a.id === id); i++) id = `${base}-${i}`;
      const taken = currentAreas.map((a) => a.prefix);
      const words = name.trim().toUpperCase().replace(/[^A-Z ]/g, "").split(/\s+/).filter(Boolean);
      const first = words[0] ?? "";
      const candidates = [
        first[0],
        words.map((w) => w[0]).join("").slice(0, 2),
        first.slice(0, 2),
        ..."ABCDEGHJKLMNPQSUVWXYZ",
      ].filter((c): c is string => !!c);
      const prefix = candidates.find((c) => !taken.includes(c)) ?? `X${currentAreas.length}`;
      const at = index === undefined ? currentAreas.length : Math.max(0, Math.min(currentAreas.length, index));
      const nextAreas = [
        ...currentAreas.slice(0, at),
        { id, name: name.trim(), prefix, decor: [] },
        ...currentAreas.slice(at),
      ];
      setLocalState((prev) => ({ ...prev, areas: nextAreas }));
      scheduleLayoutSave(nextAreas, listRef.current);
      return id;
    },
    [scheduleLayoutSave],
  );

  const renameArea = useCallback(
    (id: AreaId, name: string) => {
      const nextAreas = areaRef.current.map((a) => (a.id === id ? { ...a, name: name.trim() } : a));
      setLocalState((prev) => ({ ...prev, areas: nextAreas }));
      scheduleLayoutSave(nextAreas, listRef.current);
    },
    [scheduleLayoutSave],
  );

  const removeArea = useCallback(
    (id: AreaId): RemovedFloor | undefined => {
      const currentAreas = areaRef.current;
      const index = currentAreas.findIndex((a) => a.id === id);
      if (index < 0 || currentAreas.length <= 1) return undefined;
      const removed: RemovedFloor = {
        area: currentAreas[index],
        index,
        tables: listRef.current.filter((t) => t.area === id),
      };
      const nextAreas = currentAreas.filter((a) => a.id !== id);
      const nextTables = listRef.current.filter((t) => t.area !== id);
      setLocalState((prev) => ({ ...prev, areas: nextAreas, tables: nextTables }));
      scheduleLayoutSave(nextAreas, nextTables);
      return removed;
    },
    [scheduleLayoutSave],
  );

  const restoreArea = useCallback(
    (r: RemovedFloor) => {
      const nextAreas = areaRef.current.some((a) => a.id === r.area.id)
        ? areaRef.current
        : [...areaRef.current.slice(0, r.index), r.area, ...areaRef.current.slice(r.index)];
      const nextTables = [
        ...listRef.current,
        ...r.tables.filter((t) => !listRef.current.some((x) => x.no === t.no)),
      ];
      setLocalState((prev) => ({ ...prev, areas: nextAreas, tables: nextTables }));
      scheduleLayoutSave(nextAreas, nextTables);
    },
    [scheduleLayoutSave],
  );

  const addTable = useCallback(
    ({ no, seats, area }: TableDraft) => {
      const spot = findSpot(seats, listRef.current.filter((t) => t.area === area));
      const nextTables: StoredTable[] = [
        ...listRef.current,
        { no: no.trim().toUpperCase(), seats, area, ...spot, status: "available" },
      ];
      setLocalState((prev) => ({ ...prev, tables: nextTables }));
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const editTable = useCallback(
    (no: string, { no: next, seats, area }: TableDraft) => {
      const nextTables = listRef.current.map((t) => {
        if (t.no !== no) return t;
        const moved = area !== t.area;
        const sameArea = listRef.current.filter((x) => x.area === area);
        const spot = moved
          ? findSpot(seats, sameArea)
          : clampSpot(t.cx, t.cy, seats, Math.max(FLOOR_H, canvasHeightFor(sameArea) + 200));
        return { ...t, no: next.trim().toUpperCase(), seats, area, ...spot };
      });
      setLocalState((prev) => ({ ...prev, tables: nextTables }));
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const placeTable = useCallback(
    (no: string, cx: number, cy: number) => {
      const target = listRef.current.find((t) => t.no === no);
      if (!target) return;
      const sameArea = listRef.current.filter((t) => t.area === target.area);
      const floorH = Math.max(FLOOR_H, canvasHeightFor(sameArea) + 200);
      const nextTables = listRef.current.map((t) =>
        t.no === no ? { ...t, ...clampSpot(cx, cy, t.seats, floorH) } : t,
      );
      setLocalState((prev) => ({ ...prev, tables: nextTables }));
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const arrangeTables = useCallback(
    (area: AreaId, placements: Array<{ no: string; cx: number; cy: number }>) => {
      const byId = new Map(placements.map((p) => [p.no, p]));
      const previous: Array<{ no: string; cx: number; cy: number }> = [];
      const nextTables = listRef.current.map((t) => {
        if (t.area !== area) return t;
        const next = byId.get(t.no);
        if (!next) return t;
        previous.push({ no: t.no, cx: t.cx, cy: t.cy });
        return { ...t, cx: Math.round(next.cx), cy: Math.round(next.cy) };
      });
      setLocalState((prev) => ({ ...prev, tables: nextTables }));
      scheduleLayoutSave(areaRef.current, nextTables);
      return previous;
    },
    [scheduleLayoutSave],
  );

  const removeTable = useCallback(
    (no: string) => {
      const found = listRef.current.find((t) => t.no === no);
      if (!found) return undefined;
      const nextTables = listRef.current.filter((t) => t.no !== no);
      setLocalState((prev) => ({ ...prev, tables: nextTables }));
      scheduleLayoutSave(areaRef.current, nextTables);
      return found;
    },
    [scheduleLayoutSave],
  );

  const restoreTable = useCallback(
    (t: StoredTable) => {
      if (listRef.current.some((x) => x.no === t.no)) return;
      const nextTables = [...listRef.current, t];
      setLocalState((prev) => ({ ...prev, tables: nextTables }));
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const hasLoadedOnce = localState.hydrated;
  const isLoading = enabled && query.isLoading && !hasLoadedOnce;
  const isError = enabled && query.isError && !hasLoadedOnce;

  const tables = useMemo<LiveTable[]>(
    () =>
      enabled && !hasLoadedOnce
        ? []
        : localState.tables.map((t) => ({
            ...t,
            mins:
              t.seatedAt !== undefined && nowMs > 0
                ? Math.max(0, Math.floor((nowMs - t.seatedAt) / 60_000))
                : 0,
          })),
    [enabled, hasLoadedOnce, localState.tables, nowMs],
  );

  const byNo = useCallback((no: string) => tables.find((t) => t.no === no), [tables]);

  const value: TablesState = {
    tables,
    areas: localState.areas,
    isLoading,
    isError,
    refetch,
    addArea,
    renameArea,
    removeArea,
    restoreArea,
    addTable,
    editTable,
    placeTable,
    arrangeTables,
    removeTable,
    restoreTable,
    nextNumber,
    byNo,
    seat,
    occupyFromOrder,
    reserve,
    cancelReservation,
    requestBill,
    settle,
    markPrepaid,
    free,
    markClean,
    move,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTables() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useTables must be used inside <TablesProvider>");
  return ctx;
}
