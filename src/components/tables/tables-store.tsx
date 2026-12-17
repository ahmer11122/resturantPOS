"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { areas as seedAreas, tables as seed, type Area, type AreaId, type DiningTable, type TableStatus } from "@/lib/pos-data";
import { clampSpot, findSpot } from "@/lib/floor-layout";
import { tabTotal } from "@/lib/bills-data";

export interface StoredTable extends Omit<DiningTable, "mins"> {
  /** the party paid before eating: still seated, nothing left to collect */
  prepaid?: boolean;
  /** tick (seconds since mount) when the party sat down; negative for parties already seated */
  seatedAt?: number;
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

const TICK_MS = 15_000;

export function TablesProvider({ children }: { children: ReactNode }) {
  const [areaList, setAreas] = useState<Area[]>(seedAreas);
  const [list, setList] = useState<StoredTable[]>(() =>
    seed.map(({ mins, ...t }) => ({ ...t, bill: tabTotal(t.no) ?? t.bill, seatedAt: mins !== undefined ? -mins * 60 : undefined })),
  );
  // a counter (not wall-clock time) so server and client render the same minutes
  const [secs, setSecs] = useState(0);
  const secsRef = useRef(0);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      secsRef.current = Math.floor((Date.now() - start) / 1000);
      setSecs(secsRef.current);
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  const update = useCallback((no: string, fn: (t: StoredTable) => StoredTable) => setList((l) => l.map((t) => (t.no === no ? fn(t) : t))), []);

  const seat = useCallback(
    (no: string, guests: number, server = "Ayesha") =>
      update(no, (t) => ({ ...t, status: "occupied", guests, server, seatedAt: secsRef.current, bill: 0, reservation: undefined, prepaid: false })),
    [update],
  );

  const occupyFromOrder = useCallback(
    (no: string, guests: number, server?: string) =>
      update(no, (t) =>
        t.status === "available" || t.status === "reserved" || t.status === "cleaning"
          ? { ...t, status: "occupied", guests, server: server ?? t.server ?? "Ayesha", seatedAt: secsRef.current, bill: 0, reservation: undefined, prepaid: false }
          : t,
      ),
    [update],
  );

  const reserve = useCallback((no: string, r: NonNullable<DiningTable["reservation"]>) => update(no, (t) => ({ ...t, status: "reserved", reservation: r })), [update]);
  const cancelReservation = useCallback((no: string) => update(no, (t) => ({ ...t, status: "available", reservation: undefined })), [update]);
  const requestBill = useCallback((no: string) => update(no, (t) => ({ ...t, status: "billing" as TableStatus })), [update]);
  const settle = useCallback(
    (no: string) => update(no, (t) => ({ ...t, status: "cleaning", guests: undefined, bill: undefined, seatedAt: undefined, server: undefined, prepaid: false })),
    [update],
  );
  const markPrepaid = useCallback((no: string) => update(no, (t) => ({ ...t, status: "occupied", bill: 0, prepaid: true })), [update]);
  const markClean = useCallback((no: string) => update(no, (t) => ({ ...t, status: "available" })), [update]);
  const free = useCallback(
    (no: string) => update(no, (t) => ({ ...t, status: "available", guests: undefined, bill: undefined, seatedAt: undefined, server: undefined, prepaid: false })),
    [update],
  );

  const move = useCallback((from: string, to: string) => {
    setList((l) => {
      const src = l.find((t) => t.no === from);
      if (!src) return l;
      return l.map((t) => {
        if (t.no === to) return { ...t, status: src.status, guests: src.guests, bill: src.bill, server: src.server, seatedAt: src.seatedAt, reservation: undefined, prepaid: src.prepaid };
        if (t.no === from) return { ...t, status: "cleaning", guests: undefined, bill: undefined, server: undefined, seatedAt: undefined, prepaid: false };
        return t;
      });
    });
  }, []);

  /* ---- layout editing ---- */

  const prefixFor = useCallback((area: AreaId) => areaList.find((a) => a.id === area)?.prefix ?? "T", [areaList]);

  const nextNumber = useCallback(
    (area: AreaId) => {
      const prefix = prefixFor(area);
      const used = list.map((t) => t.no.toUpperCase());
      let n = 1 + Math.max(0, ...list.filter((t) => t.no.startsWith(prefix)).map((t) => Number(t.no.slice(prefix.length)) || 0));
      while (used.includes(`${prefix}${n}`)) n++;
      return `${prefix}${n}`;
    },
    [list, prefixFor],
  );

  const addArea = useCallback(
    (name: string, index?: number) => {
      const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "floor";
      let id = base;
      for (let i = 2; areaList.some((a) => a.id === id); i++) id = `${base}-${i}`;
      // a table-number prefix nobody uses yet: the first letter ("T" for Terrace), else the initials
      // ("FF" for First floor), else the first two letters, else any free letter
      const taken = areaList.map((a) => a.prefix);
      const words = name.trim().toUpperCase().replace(/[^A-Z ]/g, "").split(/\s+/).filter(Boolean);
      const first = words[0] ?? "";
      const candidates = [first[0], words.map((w) => w[0]).join("").slice(0, 2), first.slice(0, 2), ..."ABCDEGHJKLMNPQSUVWXYZ"].filter((c): c is string => !!c);
      const prefix = candidates.find((c) => !taken.includes(c)) ?? `X${areaList.length}`;
      setAreas((l) => {
        const at = index === undefined ? l.length : Math.max(0, Math.min(l.length, index));
        return [...l.slice(0, at), { id, name: name.trim(), prefix, decor: [] }, ...l.slice(at)];
      });
      return id;
    },
    [areaList],
  );

  const renameArea = useCallback((id: AreaId, name: string) => setAreas((l) => l.map((a) => (a.id === id ? { ...a, name: name.trim() } : a))), []);

  const removeArea = useCallback(
    (id: AreaId): RemovedFloor | undefined => {
      const index = areaList.findIndex((a) => a.id === id);
      if (index < 0 || areaList.length <= 1) return undefined;
      const removed: RemovedFloor = { area: areaList[index], index, tables: list.filter((t) => t.area === id) };
      setAreas((l) => (l.length > 1 ? l.filter((a) => a.id !== id) : l));
      setList((l) => l.filter((t) => t.area !== id));
      return removed;
    },
    [areaList, list],
  );

  const restoreArea = useCallback((r: RemovedFloor) => {
    setAreas((l) => (l.some((a) => a.id === r.area.id) ? l : [...l.slice(0, r.index), r.area, ...l.slice(r.index)]));
    setList((l) => [...l, ...r.tables.filter((t) => !l.some((x) => x.no === t.no))]);
  }, []);

  const addTable = useCallback(
    ({ no, seats, area }: TableDraft) =>
      setList((l) => {
        const spot = findSpot(seats, l.filter((t) => t.area === area));
        return [...l, { no: no.trim().toUpperCase(), seats, area, ...spot, status: "available" }];
      }),
    [],
  );

  const editTable = useCallback(
    (no: string, { no: next, seats, area }: TableDraft) =>
      setList((l) =>
        l.map((t) => {
          if (t.no !== no) return t;
          const moved = area !== t.area;
          const spot = moved ? findSpot(seats, l.filter((x) => x.area === area)) : clampSpot(t.cx, t.cy, seats);
          return { ...t, no: next.trim().toUpperCase(), seats, area, ...spot };
        }),
      ),
    [],
  );

  const placeTable = useCallback(
    (no: string, cx: number, cy: number) => setList((l) => l.map((t) => (t.no === no ? { ...t, ...clampSpot(cx, cy, t.seats) } : t))),
    [],
  );

  const removeTable = useCallback(
    (no: string) => {
      const found = list.find((t) => t.no === no);
      if (!found) return undefined;
      setList((l) => l.filter((t) => t.no !== no));
      return found;
    },
    [list],
  );

  const restoreTable = useCallback((t: StoredTable) => setList((l) => (l.some((x) => x.no === t.no) ? l : [...l, t])), []);

  const tables = useMemo(
    () => list.map((t) => ({ ...t, mins: t.seatedAt !== undefined ? Math.max(0, Math.floor((secs - t.seatedAt) / 60)) : 0 })),
    [list, secs],
  );
  const byNo = useCallback((no: string) => tables.find((t) => t.no === no), [tables]);

  const value: TablesState = {
    tables,
    areas: areaList,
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
    settle, markPrepaid, free,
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
