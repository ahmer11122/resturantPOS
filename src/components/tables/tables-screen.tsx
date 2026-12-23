"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertCircle,
  Check,
  CircleHelp,
  LayoutGrid,
  List as ListIcon,
  Move,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile, useMediaQuery } from "@/hooks/use-mobile";
import { useTables, type LiveTable } from "./tables-store";
import { FloorPlan, STATUS, fmtDuration, tableName } from "./floor-plan";
import { TablePanel } from "./table-panel";
import { DeleteFloorButton, EditIntro, FloorDialog, TableEditor } from "./layout-editor";
import { AddLayoutDialog, type AddMode } from "./add-layout-dialog";
import { TablesList } from "./tables-list";
import { TableStatCards, TableStatCardsSkeleton, type TableStat } from "./table-stat-cards";
import { EditTableDialog } from "./table-dialogs";
import { DeleteTableDialog, DeleteTablesDialog } from "./confirm-delete-dialog";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { useReservations } from "@/components/reservations/reservations-store";
import { fmtMin, isActive } from "@/lib/reservations-data";
import { usePos, computeTotals } from "@/components/pos/pos-store";
import { autoArrangeFloor, nudgeSpot, resolveDisplayLayout } from "@/lib/floor-layout";
import { FLOOR_H, type AreaId, type TableStatus } from "@/lib/pos-data";
import { compact } from "@/lib/format";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";
import { toast } from "@/lib/toast";
import { useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";
import { ScreenHeading } from "@/components/screen-heading";

/** the same flat orange as "Add item" on the Items screen */
const SOLID =
  "rounded-full bg-[#ea580c] text-white hover:bg-[#c2410c] active:scale-[0.97] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]";
const PILL_PRESS = "transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]";
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** "floor" is the Grid tab: tables drawn with their chairs, laid out like the room */
type View = "floor" | "list";

function isEditableTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}

function hasOpenOverlay() {
  return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]'));
}

export function TablesScreen() {
  const { tables, byNo, areas, placeTable, arrangeTables, isLoading, isError, refetch } = useTables();
  const { bookings } = useReservations();
  const { state } = usePos();
  const cfg = useSettings();
  const reduce = useReducedMotion();
  const isMobile = useIsMobile();
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const searchRef = useRef<HTMLInputElement>(null);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const autoScaleRef = useRef(1);
  const [tabsMoreRight, setTabsMoreRight] = useState(false);
  const [chosenArea, setArea] = useState<AreaId>("main");
  // fall back to the first floor if the chosen one was deleted
  const area = areas.some((a) => a.id === chosenArea) ? chosenArea : (areas[0]?.id ?? "");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState<AddMode | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [skipMotion, setSkipMotion] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // tables ticked in the list, for removing several at once
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [deletingPicked, setDeletingPicked] = useState(false);
  const [editTarget, setEditTarget] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<null | { id: AreaId; name: string }>(null);
  const [highlight, setHighlight] = useState<TableStatus | "all">("all");
  const [chosenView, setChosenView] = useState<View | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  // layout editing always happens on the plan
  const view: View = editing ? "floor" : (chosenView ?? (isMobile ? "list" : "floor"));
  const currentFloor = areas.find((a) => a.id === area);

  // a table's bill is its open POS orders when there are any, otherwise the stored figure
  const posOrders = useMemo(
    () => [state.order, ...state.held].filter((o) => o.type === "dine-in" && o.table && o.lines.length),
    [state.order, state.held],
  );
  const billFor = useCallback(
    (t: LiveTable) => {
      const mine = posOrders.filter((o) => o.table === t.no);
      return mine.length ? mine.reduce((a, o) => a + computeTotals(o).total, 0) : (t.bill ?? 0);
    },
    [posOrders],
  );

  // live booking lookup so reserved tables keep guest name & booking time after reload
  const reservationFor = useCallback(
    (t: LiveTable) => {
      const booking = bookings.find((b) => b.table === t.no && b.day === 0 && isActive(b));
      if (booking) return { name: booking.name, at: fmtMin(booking.start), guests: booking.guests };
      return t.reservation;
    },
    [bookings],
  );

  const trimmedSearch = search.trim().toLowerCase();
  const matchesSearch = useCallback(
    (t: LiveTable) => {
      if (!trimmedSearch) return true;
      const res = reservationFor(t);
      const haystack = [t.no, tableName(t.no), t.server ?? "", res?.name ?? "", STATUS[t.status].label].join(" ").toLowerCase();
      return haystack.includes(trimmedSearch);
    },
    [trimmedSearch, reservationFor],
  );

  const inArea = useMemo(() => tables.filter((t) => t.area === area), [tables, area]);
  const displayLayout = useMemo(() => resolveDisplayLayout(inArea), [inArea]);
  const overlappedCount = displayLayout.overlappedNos.size;

  const areaSearchMatches = useMemo(() => {
    const base = trimmedSearch ? inArea.filter(matchesSearch) : inArea;
    return [...base].sort((a, b) => a.no.localeCompare(b.no, undefined, { numeric: true, sensitivity: "base" }));
  }, [inArea, trimmedSearch, matchesSearch]);

  const searchDimmed = useMemo(() => {
    if (!trimmedSearch) return undefined;
    const matched = new Set(areaSearchMatches.map((t) => t.no));
    const dimmed = new Set<string>();
    for (const t of inArea) {
      if (!matched.has(t.no)) dimmed.add(t.no);
    }
    return dimmed;
  }, [trimmedSearch, areaSearchMatches, inArea]);

  // if search has 0 matches on active floor, offer one-click chips to jump to floors that do match
  const otherFloorMatches = useMemo(() => {
    if (!trimmedSearch || areaSearchMatches.length > 0) return [];
    return areas
      .filter((a) => a.id !== area)
      .map((a) => ({
        area: a,
        count: tables.filter((t) => t.area === a.id && matchesSearch(t)).length,
      }))
      .filter((x) => x.count > 0);
  }, [trimmedSearch, areaSearchMatches.length, areas, area, tables, matchesSearch]);

  // what the list shows, and which of the ticked tables are still among them
  const listed = areaSearchMatches.filter((t) => highlight === "all" || t.status === highlight);
  const pickedListed = listed.filter((t) => picked.has(t.no));

  const seated = tables.filter((t) => t.status === "occupied" || t.status === "billing");
  const occupancy = tables.length ? (seated.length / tables.length) * 100 : 0;
  const guests = seated.reduce((a, t) => a + (t.guests ?? 0), 0);
  const avgMins = seated.length ? seated.reduce((a, t) => a + t.mins, 0) / seated.length : 0;
  const openBills = seated.reduce((a, t) => a + billFor(t), 0);
  const availableCount = tables.filter((t) => t.status === "available").length;
  const totalSeats = tables.reduce((a, t) => a + t.seats, 0);
  const areaSeats = inArea.reduce((a, t) => a + t.seats, 0);
  const overTurnCount = seated.filter((t) => t.mins > cfg.turnTarget).length;
  const billingCount = seated.filter((t) => t.status === "billing").length;

  const stats: TableStat[] = [
    {
      label: "Occupancy",
      value: `${Math.round(occupancy)}%`,
      hint: tables.length ? `${seated.length} of ${tables.length} tables` : "No tables yet",
      tone: "neutral",
      photo: "/images/tables/occupancy-full.webp",
    },
    {
      label: "Guests seated",
      value: String(guests),
      hint: `${availableCount} free · ${totalSeats} total seats`,
      tone: "neutral",
      photo: "/images/tables/guests-full.webp",
    },
    {
      label: "Avg time seated",
      value: seated.length ? fmtDuration(avgMins, "full") : "—",
      hint: overTurnCount > 0 ? `${overTurnCount} over ${cfg.turnTarget}m target` : `Target ${cfg.turnTarget}m`,
      tone: overTurnCount > 0 ? "warn" : "neutral",
      photo: "/images/tables/time-full.webp",
    },
    {
      label: "Open bills",
      value: `Rs ${compact(openBills)}`,
      hint: billingCount > 0 ? `${billingCount} awaiting bill` : seated.length ? `${seated.length} active tabs` : "No open tabs",
      tone: billingCount > 0 ? "warn" : "neutral",
      photo: "/images/tables/bills-full.webp",
    },
  ];

  const sel = selected ? byNo(selected) : undefined;
  const counts = inArea.reduce<Record<string, number>>((a, t) => ((a[t.status] = (a[t.status] ?? 0) + 1), a), {});
  const hasFilters = Boolean(trimmedSearch) || highlight !== "all";

  const handleAutoScale = useCallback((s: number) => {
    autoScaleRef.current = s;
  }, []);

  const switchArea = useCallback(
    (nextArea: AreaId, fromKeyboard: boolean) => {
      setSkipMotion(fromKeyboard);
      setArea(nextArea);
      setPicked(new Set());
      const nextName = areas.find((a) => a.id === nextArea)?.name;
      if (nextName) setAnnouncement(`Switched to ${nextName}`);
    },
    [areas],
  );

  const toggleArrange = useCallback(() => {
    setEditing((prev) => {
      const next = !prev;
      setSelected(null);
      if (next) setHighlight("all");
      setAnnouncement(next ? "Arrange mode on. Drag tables or use arrow keys to nudge." : "Arrange mode off.");
      return next;
    });
  }, []);

  const handleAutoArrange = useCallback(() => {
    if (!inArea.length) return;
    const placements = autoArrangeFloor(inArea);
    const previous = arrangeTables(area, placements);
    setAnnouncement(`Arranged ${placements.length} tables on ${currentFloor?.name ?? "this floor"}.`);
    toast.success("Floor layout tidied", {
      description: `${placements.length} table${placements.length === 1 ? "" : "s"} spaced cleanly without overlap.`,
      action: {
        label: "Undo",
        onClick: () => {
          arrangeTables(area, previous);
          setAnnouncement("Previous floor layout restored.");
        },
      },
    });
  }, [area, arrangeTables, currentFloor?.name, inArea]);

  // Guarded keyboard shortcuts (never animate keyboard-triggered view/floor switches)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;

      const dialogOpen = hasOpenOverlay();

      // '?' toggles ShortcutsDialog (works unless typing in an input or another dialog is open)
      if (e.key === "?" && !isEditableTarget(e.target)) {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (!dialogOpen) {
          e.preventDefault();
          setShortcutsOpen(true);
          return;
        }
      }

      // Esc: layered close — let open dialogs handle Escape first
      if (e.key === "Escape") {
        if (dialogOpen) return;
        const searchIsFocused = document.activeElement === searchRef.current;
        if (searchIsFocused || search.length > 0) {
          e.preventDefault();
          setSearch("");
          searchRef.current?.blur();
          setAnnouncement("Search cleared");
        } else if (selected) {
          e.preventDefault();
          setSelected(null);
        } else if (highlight !== "all") {
          e.preventDefault();
          setHighlight("all");
          setAnnouncement("Filter cleared");
        } else if (editing) {
          e.preventDefault();
          setEditing(false);
          setAnnouncement("Arrange mode off.");
        }
        return;
      }

      if (dialogOpen || isEditableTarget(e.target)) return;

      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }

      // 1-9 switches floor instantly
      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const target = areas[idx];
        if (target) {
          e.preventDefault();
          switchArea(target.id, true);
        }
        return;
      }

      // Canvas zoom shortcuts (+ / - / 0) when viewing the Grid floor plan
      if (view === "floor") {
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setZoom((prev) => Number(Math.min(1.25, Math.max(0.5, (prev ?? autoScaleRef.current) + 0.15)).toFixed(2)));
          return;
        }
        if (e.key === "-") {
          e.preventDefault();
          setZoom((prev) => Number(Math.min(1.25, Math.max(0.5, (prev ?? autoScaleRef.current) - 0.15)).toFixed(2)));
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          setZoom(null);
          setAnnouncement("Zoom reset to fit width");
          return;
        }
      }

      const lower = e.key.toLowerCase();
      if (lower === "g" && !editing) {
        e.preventDefault();
        setSkipMotion(true);
        setChosenView("floor");
        setAnnouncement("Grid view");
        return;
      }
      if (lower === "l" && !editing) {
        e.preventDefault();
        setSkipMotion(true);
        setChosenView("list");
        setAnnouncement("List view");
        return;
      }
      if (lower === "e") {
        e.preventDefault();
        toggleArrange();
        return;
      }
      if (lower === "n") {
        e.preventDefault();
        setAdding("tables");
        return;
      }

      // Arrow keys nudge selected table in Arrange mode using dynamic canvas height
      if (editing && sel && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const step = e.shiftKey ? 40 : 10;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const disp = displayLayout.positions.get(sel.no) ?? { cx: sel.cx, cy: sel.cy };
        const next = nudgeSpot(disp.cx, disp.cy, dx, dy, sel.seats, Math.max(FLOOR_H, displayLayout.canvasH));
        placeTable(sel.no, next.cx, next.cy);
        setAnnouncement(`Moved ${tableName(sel.no)} to ${next.cx}, ${next.cy}`);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [areas, displayLayout, editing, highlight, placeTable, search, sel, selected, shortcutsOpen, switchArea, toggleArrange, view]);

  // show subtle right-edge fade cue on floor tabs only when tabs overflow horizontally
  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const sync = () => {
      const more = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setTabsMoreRight((prev) => (prev === more ? prev : more));
    };
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    el.addEventListener("scroll", sync, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", sync);
    };
  }, [areas.length, isLoading, isError]);

  const listFooter = currentFloor ? (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f1eeeb] bg-[#faf9f7]/70 px-5 py-2.5 text-xs text-[#57534e] dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-white/60">
      <span className="tabular-nums">
        <span className="font-semibold text-foreground">{currentFloor.name}</span> · {inArea.length} table{inArea.length === 1 ? "" : "s"} · {areaSeats} seats
      </span>
      {hasFilters && (
        <span className="tabular-nums">
          Showing {listed.length} of {inArea.length}
        </span>
      )}
    </div>
  ) : null;

  return (
    <div className="flex h-[calc(100svh-4rem)] min-h-0 md:h-[calc(100svh-1.25rem)]">
      {/* Persistent polite live region for keyboard/search announcements */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto md:scroll-pt-[5.5rem] md:pt-[5.5rem]">
        <div className="space-y-5 p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            className="mb-4"
            trail={[{ label: "Restaurant" }, { label: "Tables & floor" }]}
            title="Tables & floor"
            description="Live floor plan, seating and table status"
          />

          {isLoading ? (
            <>
              <TableStatCardsSkeleton />
              <div className="space-y-5" aria-hidden="true">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="h-10 w-full max-w-[330px] animate-pulse rounded-full bg-muted" />
                  <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full">
                    <div className="h-10 w-full animate-pulse rounded-full bg-muted sm:w-[240px] lg:w-[260px]" />
                    <div className="h-10 w-[108px] animate-pulse rounded-full bg-muted" />
                    <div className="h-10 w-[88px] animate-pulse rounded-full bg-muted" />
                    <div className="size-10 animate-pulse rounded-full bg-muted" />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    <div className="h-9 w-16 animate-pulse rounded-full bg-muted sm:h-8" />
                    <div className="h-9 w-24 animate-pulse rounded-full bg-muted sm:h-8" />
                    <div className="h-9 w-24 animate-pulse rounded-full bg-muted sm:h-8" />
                    <div className="h-9 w-28 animate-pulse rounded-full bg-muted sm:h-8" />
                  </div>
                  <div className="ml-auto h-10 w-[156px] animate-pulse rounded-full bg-muted" />
                </div>
                <div className="h-[390px] w-full animate-pulse rounded-3xl border border-[#e8e4de] bg-[#faf9f7] sm:h-auto sm:aspect-[960/600] sm:max-h-[750px] dark:border-white/[0.07] dark:bg-card" />
              </div>
            </>
          ) : isError ? (
            <div className="grid place-items-center gap-3 rounded-3xl border border-[#e8e4de] bg-white px-6 py-20 text-center dark:border-white/[0.07] dark:bg-card">
              <span className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
                <AlertCircle className="size-6" />
              </span>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">Unable to load tables</h2>
                <p className="max-w-sm text-sm text-[#71717a] dark:text-white/60">
                  Check your connection and try again. Your floor plan will appear once the server responds.
                </p>
              </div>
              <Button type="button" onClick={refetch} className={cn(SOLID, "mt-1 h-10 px-5")}>
                <RefreshCw /> Retry
              </Button>
            </div>
          ) : (
            <>
              <TableStatCards stats={stats} />

              {/* Row 1: workspace controls — floors left, search + arrange + add + shortcuts right */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <div className="relative min-w-0 max-w-full rounded-full bg-muted">
                    <div
                      ref={tabsScrollRef}
                      role="tablist"
                      aria-label="Floors"
                      className="flex max-w-full gap-1 overflow-x-auto rounded-full p-1 [scrollbar-width:none]"
                    >
                      {areas.map((a) => {
                        const busy = tables.filter((t) => t.area === a.id && (t.status === "occupied" || t.status === "billing")).length;
                        const total = tables.filter((t) => t.area === a.id).length;
                        const active = area === a.id;
                        return (
                          <button
                            key={a.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => switchArea(a.id, false)}
                            className={cn(
                              "relative inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground active:scale-[0.97] sm:h-8",
                              active && "text-foreground",
                            )}
                          >
                            {active && (
                              <motion.span
                                layoutId="tables-area"
                                className="absolute inset-0 rounded-full bg-background shadow-sm"
                                transition={skipMotion || reduce ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 38 }}
                              />
                            )}
                            <span className="relative">{a.name}</span>
                            <span className="relative text-xs text-muted-foreground tabular-nums">
                              {busy}/{total}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {tabsMoreRight && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-1 right-1 w-8 rounded-r-full bg-gradient-to-l from-muted to-transparent"
                      />
                    )}
                  </div>
                  {editing && (
                    <button
                      type="button"
                      onClick={() => setAdding("floor")}
                      className={cn(
                        "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-dashed border-[#f2c3a5] px-3.5 text-sm font-medium text-[#c2410c] hover:bg-[#fff3ea] dark:border-[#f26b2a]/40 dark:text-[#ff8a4c] dark:hover:bg-[#f26b2a]/10",
                        PILL_PRESS,
                      )}
                    >
                      <Plus className="size-4" /> Floor
                    </button>
                  )}
                </div>

                <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full">
                  <label className={cn(SEARCH_BOX, "h-10 w-full sm:w-[240px] lg:w-[260px]")}>
                    <Search className={SEARCH_ICON} aria-hidden />
                    <input
                      ref={searchRef}
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && trimmedSearch) {
                          const first = view === "floor" ? areaSearchMatches[0] : listed[0];
                          if (first) {
                            e.preventDefault();
                            setSelected(first.no);
                            setAnnouncement(`Selected ${tableName(first.no)}`);
                          }
                        }
                      }}
                      onFocus={() => setSearchFocused(true)}
                      onBlur={() => setSearchFocused(false)}
                      placeholder="Search table, guest, server…"
                      aria-label="Search tables"
                      className={cn(SEARCH_INPUT, "text-base sm:text-[13.5px] [&::-webkit-search-cancel-button]:hidden")}
                    />
                    {search ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch("");
                          searchRef.current?.focus();
                        }}
                        aria-label="Clear search"
                        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[#71717a] transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    ) : !searchFocused ? (
                      <kbd className="hidden rounded-md border border-[#e4e4e7] bg-[#fafaf9] px-1.5 font-sans text-[11px] font-medium text-[#71717a] sm:inline dark:border-white/15 dark:bg-white/[0.06] dark:text-white/60">
                        /
                      </kbd>
                    ) : null}
                  </label>

                  {editing ? (
                    <Button type="button" onClick={toggleArrange} className={cn(SOLID, "h-10 px-4")}>
                      <Check /> Done arranging
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={toggleArrange}
                        className={cn("h-10 rounded-full bg-white px-4 dark:bg-card", PILL_PRESS)}
                      >
                        <Move /> Arrange
                      </Button>
                      <Button type="button" onClick={() => setAdding("tables")} className={cn(SOLID, "h-10 px-5")}>
                        <Plus /> Add
                      </Button>
                    </>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Keyboard shortcuts"
                    title="Keyboard shortcuts (?)"
                    onClick={() => setShortcutsOpen(true)}
                    className={cn("size-10 shrink-0 rounded-full bg-white text-[#52525b] hover:text-foreground dark:bg-card dark:text-white/70", PILL_PRESS)}
                  >
                    <CircleHelp className="size-4" />
                  </Button>
                </div>
              </div>

              {/* Cross-floor search rescue chips when active floor has 0 matches */}
              {otherFloorMatches.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525b] dark:text-white/70">
                  <span>No matches on {currentFloor?.name}.</span>
                  {otherFloorMatches.map(({ area: other, count }) => (
                    <button
                      key={other.id}
                      type="button"
                      onClick={() => {
                        setHighlight("all");
                        switchArea(other.id, false);
                      }}
                      className={cn(
                        "inline-flex h-7 items-center gap-1.5 rounded-full border border-[#f2c3a5] bg-[#fff6f0] px-3 font-medium text-[#c2410c] hover:bg-[#ffedd5] dark:border-[#f26b2a]/35 dark:bg-[#f26b2a]/10 dark:text-[#fdba74]",
                        PILL_PRESS,
                      )}
                    >
                      Found {count} on {other.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Row 2: filter pills (or floor edit controls while arranging) left, view switch right */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {editing ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {currentFloor && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className={cn("h-9 rounded-full", PILL_PRESS)}
                          onClick={() => setRenaming({ id: currentFloor.id, name: currentFloor.name })}
                        >
                          <Pencil /> Rename floor
                        </Button>
                      )}
                      <DeleteFloorButton id={area} onDeleted={() => setSelected(null)} />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!inArea.length}
                        className={cn("h-9 rounded-full bg-white px-3.5 dark:bg-card", PILL_PRESS)}
                        onClick={handleAutoArrange}
                      >
                        <Sparkles className="size-3.5" /> Auto-arrange
                      </Button>
                      <Button type="button" className={cn(SOLID, "h-9 px-4")} onClick={() => setAdding("tables")}>
                        <Plus /> Add table
                      </Button>
                    </div>
                    <span className="text-xs text-[#71717a] dark:text-white/60">Drag tables or use arrow keys to nudge</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHighlight("all")}
                      aria-pressed={highlight === "all"}
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap text-[#52525b] hover:text-foreground sm:h-8 dark:text-white/75",
                        PILL_PRESS,
                        highlight === "all" && "border-foreground bg-foreground text-background hover:text-background dark:border-foreground dark:bg-foreground dark:text-background",
                      )}
                    >
                      All
                      <span className="tabular-nums opacity-75">{inArea.length}</span>
                    </button>
                    {(Object.keys(STATUS) as TableStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setHighlight((h) => (h === st ? "all" : st))}
                        aria-pressed={highlight === st}
                        className={cn(
                          "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap text-[#52525b] hover:text-foreground sm:h-8 dark:text-white/75",
                          PILL_PRESS,
                          highlight === st && "border-foreground bg-foreground text-background hover:text-background dark:border-foreground dark:bg-foreground dark:text-background",
                        )}
                      >
                        <span className={cn("size-2 shrink-0 rounded-full", STATUS[st].dot)} />
                        {STATUS[st].label}
                        <span className="tabular-nums opacity-75">{counts[st] ?? 0}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div
                  className={cn("ml-auto inline-flex rounded-full bg-muted p-1", editing && "opacity-50")}
                  role="tablist"
                  aria-label="View"
                  aria-disabled={editing}
                  title={editing ? "Arrange mode uses Grid view" : undefined}
                >
                  {(
                    [
                      ["floor", "Grid", LayoutGrid],
                      ["list", "List", ListIcon],
                    ] as const
                  ).map(([id, label, Icon]) => {
                    const active = view === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        disabled={editing}
                        onClick={() => {
                          setSkipMotion(false);
                          setChosenView(id);
                        }}
                        className={cn(
                          "relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-muted-foreground transition-colors disabled:cursor-not-allowed sm:h-8",
                          !editing && "hover:text-foreground active:scale-[0.97]",
                          active && "text-foreground",
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="tables-view"
                            className="absolute inset-0 rounded-full bg-background shadow-sm"
                            transition={skipMotion || reduce ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 38 }}
                          />
                        )}
                        <Icon className="relative size-4" />
                        <span className="relative">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subtle 1-click rescue chip when stored DB coordinates overlap and were auto-spaced */}
              {!editing && view === "floor" && overlappedCount > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAutoArrange}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border border-[#f2c3a5] bg-[#fff6f0] px-3 text-xs font-medium text-[#9a3412] hover:bg-[#ffedd5] dark:border-[#f26b2a]/35 dark:bg-[#f26b2a]/10 dark:text-[#fdba74]",
                      PILL_PRESS,
                    )}
                  >
                    <Sparkles className="size-3.5 shrink-0" />
                    {overlappedCount} overlapping table{overlappedCount === 1 ? "" : "s"} auto-spaced · Save tidy layout
                  </button>
                </div>
              )}

              {/* floor or list — snappy fade-only swap on clicks, instant on keyboard switches */}
              <motion.div
                key={`${view}-${area}`}
                initial={skipMotion || reduce ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={skipMotion || reduce ? { duration: 0 } : { duration: 0.14, ease: EASE_OUT }}
              >
                {view === "floor" ? (
                  <FloorPlan
                    tables={inArea}
                    decor={currentFloor?.decor}
                    selected={selected}
                    highlight={highlight}
                    billFor={billFor}
                    reservationFor={reservationFor}
                    searchDimmed={searchDimmed}
                    turnTarget={cfg.turnTarget}
                    zoom={zoom}
                    onZoomChange={setZoom}
                    onAutoScale={handleAutoScale}
                    onSelect={setSelected}
                    editing={editing}
                    onPlace={placeTable}
                    emptyAction={
                      <Button type="button" className={cn(SOLID, "h-10 px-5")} onClick={() => setAdding("tables")}>
                        <Plus /> Add table
                      </Button>
                    }
                  />
                ) : (
                  <TablesList
                    tables={listed}
                    selected={selected}
                    picked={picked}
                    onPick={(no) =>
                      setPicked((p) => {
                        const n = new Set(p);
                        if (n.has(no)) n.delete(no);
                        else n.add(no);
                        return n;
                      })
                    }
                    onPickAll={() => setPicked(new Set(listed.map((t) => t.no)))}
                    onClearPicks={() => setPicked(new Set())}
                    onDeletePicked={() => setDeletingPicked(true)}
                    billFor={billFor}
                    reservationFor={reservationFor}
                    hasFilters={hasFilters}
                    onResetFilters={() => {
                      setSearch("");
                      setHighlight("all");
                    }}
                    footer={listFooter}
                    onSelect={setSelected}
                    onEdit={(t) => setEditTarget(t.no)}
                    onDelete={(t) => setDeleteTarget(t.no)}
                  />
                )}
              </motion.div>
            </>
          )}
        </div>
      </div>

      {/* details: animated docked panel on desktop */}
      <AnimatePresence initial={false}>
        {(sel || editing) && !isLoading && !isError && (
          <motion.aside
            key="tables-aside"
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
            transition={{ duration: reduce ? 0.12 : 0.18, ease: EASE_OUT }}
            className="mt-px mr-px mb-6 ml-6 hidden w-[360px] shrink-0 overflow-hidden rounded-[20px] bg-card ring-1 ring-[#ece8e4] md:mt-[calc(5.5rem+1px)] lg:block dark:ring-white/[0.07]"
          >
            {editing ? (
              sel ? (
                <TableEditor key={sel.no} table={sel} onClose={() => setSelected(null)} onRenamed={setSelected} />
              ) : (
                <EditIntro area={area} onAddTable={() => setAdding("tables")} onAddFloor={() => setAdding("floor")} />
              )
            ) : (
              sel && <TablePanel key={sel.no} table={sel} onClose={() => setSelected(null)} onMoved={setSelected} />
            )}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* details: bottom sheet on smaller screens */}
      <Sheet open={!!sel && !isDesktop && !isLoading && !isError} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent side="bottom" className="max-h-[85svh] gap-0 overflow-y-auto overscroll-contain rounded-t-3xl p-0 lg:hidden">
          <SheetTitle className="sr-only">Table details</SheetTitle>
          {sel &&
            (editing ? (
              <TableEditor key={sel.no} table={sel} onClose={() => setSelected(null)} onRenamed={setSelected} />
            ) : (
              <TablePanel key={sel.no} table={sel} onMoved={setSelected} />
            ))}
        </SheetContent>
      </Sheet>

      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

      {adding && (
        <AddLayoutDialog
          key={adding}
          open
          onOpenChange={(o) => !o && setAdding(null)}
          initialMode={adding}
          area={area}
          onTablesAdded={(floor, first) => {
            setArea(floor);
            setChosenView("floor");
            setSelected(first);
          }}
          onFloorAdded={(floor) => {
            setArea(floor);
            setSelected(null);
          }}
          onArrange={() => {
            setEditing(true);
            setSelected(null);
            setHighlight("all");
          }}
        />
      )}
      {deletingPicked && pickedListed.length > 0 && (
        <DeleteTablesDialog
          tables={pickedListed}
          onClose={() => setDeletingPicked(false)}
          onDeleted={() => {
            setSelected((cur) => (cur && pickedListed.some((t) => t.no === cur) ? null : cur));
            setPicked(new Set());
            setDeletingPicked(false);
          }}
        />
      )}
      {editTarget && byNo(editTarget) && (
        <EditTableDialog
          table={byNo(editTarget)!}
          onClose={() => setEditTarget(null)}
          onRenamed={(no) => setSelected((cur) => (cur === editTarget ? no : cur))}
        />
      )}
      {deleteTarget && byNo(deleteTarget) && (
        <DeleteTableDialog
          table={byNo(deleteTarget)!}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            setSelected((cur) => (cur === deleteTarget ? null : cur));
            setDeleteTarget(null);
          }}
        />
      )}
      {renaming && (
        <FloorDialog
          open
          onOpenChange={(o) => !o && setRenaming(null)}
          editing={renaming}
          onSaved={(id) => {
            setArea(id);
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}
