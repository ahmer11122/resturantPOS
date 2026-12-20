"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, apiPost, apiPut } from "@/lib/api-client";
import { tabTotal } from "@/lib/bills-data";
import { clampSpot, findSpot } from "@/lib/floor-layout";
import { loadCachedTablesSnapshot, saveCachedTablesSnapshot } from "@/lib/offline/db";
import { areas as seedAreas, tables as seed, type Area, type AreaId, type DiningTable, type TableStatus } from "@/lib/pos-data";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";

export interface StoredTable extends Omit<DiningTable, "mins"> {
  /** DB primary key when backed by SQLite */
  id?: string;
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
  /** returns the removed table so the delete can be undone */
  removeTable: (no: string) => StoredTable | undefined;
  restoreTable: (t: StoredTable) => void;
  /** next free number for a floor, e.g. "T13" */
  nextNumber: (area: AreaId) => string;
  byNo: (no: string) => LiveTable | undefined;
  seat: (no: string, guests: number, server?: string) => void;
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
  bill: tabTotal(t.no) ?? t.bill,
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

  const [localAreas, setLocalAreas] = useState<Area[]>(seedAreas);
  const [localTables, setLocalTables] = useState<StoredTable[]>(INITIAL_FALLBACK);
  const [nowMs, setNowMs] = useState<number>(0);
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    void loadCachedTablesSnapshot<ServerFloorResponse>().then((snap) => {
      if (!active || !snap || query.data) return;
      const mapped = mapServerTables(snap);
      setLocalAreas(mapped.areas);
      setLocalTables(mapped.tables);
    });
    return () => {
      active = false;
    };
  }, [query.data]);

  useEffect(() => {
    if (!query.data) return;
    const mapped = mapServerTables(query.data);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalAreas(mapped.areas);
    setLocalTables(mapped.tables);
    void saveCachedTablesSnapshot(query.data);
  }, [query.data]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const areaRef = useRef(localAreas);
  const listRef = useRef(localTables);
  useEffect(() => {
    areaRef.current = localAreas;
  }, [localAreas]);
  useEffect(() => {
    listRef.current = localTables;
  }, [localTables]);

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: TABLES_QUERY_KEY });
  }, [queryClient]);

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
    (no: string, status: TableStatus, guests?: number | null) => {
      if (!enabled) return;
      const match = listRef.current.find((t) => t.no === no);
      const id = match?.id ?? no;
      void apiPatch(`/api/tables/${encodeURIComponent(id)}/status`, {
        status,
        ...(guests !== undefined ? { guests } : {}),
      })
        .then(() => invalidate())
        .catch(() => invalidate());
    },
    [enabled, invalidate],
  );

  const update = useCallback(
    (no: string, fn: (t: StoredTable) => StoredTable) =>
      setLocalTables((l) => l.map((t) => (t.no === no ? fn(t) : t))),
    [],
  );

  const seat = useCallback(
    (no: string, guests: number, server = "Ayesha") => {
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
      persistStatus(no, "occupied", guests);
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
      setLocalTables((l) => {
        const s = l.find((t) => t.no === from);
        if (!s) return l;
        return l.map((t) => {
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
        });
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
      setLocalAreas(nextAreas);
      scheduleLayoutSave(nextAreas, listRef.current);
      return id;
    },
    [scheduleLayoutSave],
  );

  const renameArea = useCallback(
    (id: AreaId, name: string) => {
      const nextAreas = areaRef.current.map((a) => (a.id === id ? { ...a, name: name.trim() } : a));
      setLocalAreas(nextAreas);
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
      setLocalAreas(nextAreas);
      setLocalTables(nextTables);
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
      setLocalAreas(nextAreas);
      setLocalTables(nextTables);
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
      setLocalTables(nextTables);
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const editTable = useCallback(
    (no: string, { no: next, seats, area }: TableDraft) => {
      const nextTables = listRef.current.map((t) => {
        if (t.no !== no) return t;
        const moved = area !== t.area;
        const spot = moved
          ? findSpot(seats, listRef.current.filter((x) => x.area === area))
          : clampSpot(t.cx, t.cy, seats);
        return { ...t, no: next.trim().toUpperCase(), seats, area, ...spot };
      });
      setLocalTables(nextTables);
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const placeTable = useCallback(
    (no: string, cx: number, cy: number) => {
      const nextTables = listRef.current.map((t) =>
        t.no === no ? { ...t, ...clampSpot(cx, cy, t.seats) } : t,
      );
      setLocalTables(nextTables);
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const removeTable = useCallback(
    (no: string) => {
      const found = listRef.current.find((t) => t.no === no);
      if (!found) return undefined;
      const nextTables = listRef.current.filter((t) => t.no !== no);
      setLocalTables(nextTables);
      scheduleLayoutSave(areaRef.current, nextTables);
      return found;
    },
    [scheduleLayoutSave],
  );

  const restoreTable = useCallback(
    (t: StoredTable) => {
      if (listRef.current.some((x) => x.no === t.no)) return;
      const nextTables = [...listRef.current, t];
      setLocalTables(nextTables);
      scheduleLayoutSave(areaRef.current, nextTables);
    },
    [scheduleLayoutSave],
  );

  const tables = useMemo<LiveTable[]>(
    () =>
      localTables.map((t) => ({
        ...t,
        mins:
          t.seatedAt !== undefined && nowMs > 0
            ? Math.max(0, Math.floor((nowMs - t.seatedAt) / 60_000))
            : 0,
      })),
    [localTables, nowMs],
  );

  const byNo = useCallback((no: string) => tables.find((t) => t.no === no), [tables]);

  const value: TablesState = {
    tables,
    areas: localAreas,
    addArea,
    renameArea,
    removeArea,
    restoreArea,
    addTable,
    editTable,
    placeTable,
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
