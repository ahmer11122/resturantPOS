"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useReducedMotion } from "motion/react";
import { Clock3, Link2, Maximize2, Minus, Plus, Receipt, Sparkles, UsersRound } from "lucide-react";
import type { LiveTable } from "./tables-store";
import { FLOOR_H, FLOOR_W, type TableStatus } from "@/lib/pos-data";
import { compact, rs } from "@/lib/format";
import { findNearestFreeSpot, resolveDisplayLayout, tableSize, tablesOverlap } from "@/lib/floor-layout";
import { cn } from "@/lib/utils";

interface StatusStyle {
  label: string;
  dot: string;
  chip: string;
  surface: string;
  /** table top colour and tonal border on the floor plan */
  table: string;
  /** text colour on the table */
  ink: string;
  /** fill of an occupied chair; empty chairs are always drawn as outlines */
  chair: string;
}

/* Pastel floor-plan palette with crisp 1px tonal borders, harmonious chairs, and WCAG AA text contrast. */
export const STATUS: Record<TableStatus, StatusStyle> = {
  available: {
    label: "Available",
    dot: "bg-[#16a34a]",
    chip: "bg-[#dcfce7] text-[#166534] dark:bg-[#16a34a]/15 dark:text-[#86efac]",
    surface: "border-[#16a34a]/25 bg-[#dcfce7] dark:bg-[#16a34a]/10",
    table: "border border-[#16a34a]/25 bg-[#d3f5df] dark:border-[#4ade80]/22 dark:bg-[#1f2e25]",
    ink: "text-[#166534] dark:text-[#9ad7ae]",
    chair: "#22a055",
  },
  occupied: {
    label: "Occupied",
    dot: "bg-[#dc2626]",
    chip: "bg-[#fee2e2] text-[#b91c1c] dark:bg-[#dc2626]/20 dark:text-[#fca5a5]",
    surface: "border-[#dc2626]/22 bg-[#fee2e2] dark:bg-[#dc2626]/15",
    table: "border border-[#dc2626]/22 bg-[#fddede] dark:border-[#f87171]/24 dark:bg-[#3a2424]",
    ink: "text-[#b91c1c] dark:text-[#eeaaaa]",
    chair: "#cf3a3a",
  },
  billing: {
    label: "Bill requested",
    dot: "bg-[#d97706]",
    chip: "bg-[#fef3c7] text-[#92400e] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]",
    surface: "border-[#d97706]/28 bg-[#fef3c7] dark:bg-[#f59e0b]/10",
    table: "border border-[#d97706]/28 bg-[#feedc6] dark:border-[#fbbf24]/26 dark:bg-[#382e1d]",
    ink: "text-[#92400e] dark:text-[#e9cd85]",
    chair: "#d97706",
  },
  reserved: {
    label: "Reserved",
    dot: "bg-[#5b63b8]",
    chip: "bg-[#eef0ff] text-[#434aa3] dark:bg-[#8f97e0]/15 dark:text-[#bcc2fa]",
    surface: "border-[#4f46e5]/22 bg-[#eef0ff] dark:bg-[#8f97e0]/10",
    table: "border border-[#4f46e5]/22 bg-[#eceeff] dark:border-[#818cf8]/25 dark:bg-[#272a3b]",
    ink: "text-[#434aa3] dark:text-[#b8bce8]",
    chair: "#5b63b8",
  },
  cleaning: {
    label: "Cleaning",
    dot: "bg-[#71717a] dark:bg-[#a1a1aa]",
    chip: "bg-[#f1f1f3] text-[#52525b] dark:bg-white/10 dark:text-[#d4d4d8]",
    surface: "border-dashed border-[#a1a1aa] bg-[#f4f4f5] dark:bg-white/[0.05]",
    table: "border border-dashed border-[#a1a1aa] bg-[#efeff2] dark:border-white/25 dark:bg-white/[0.08]",
    ink: "text-[#52525b] dark:text-[#d4d4d8]",
    chair: "#71717a",
  },
};

export { tableSize };

export const CHAIR = 24; // chair icon size
const OFFSET = 6 + CHAIR / 2; // chair centre distance from the table edge

export type Side = "top" | "bottom" | "left" | "right";
const ROTATE: Record<Side, number> = { top: 0, bottom: 180, left: -90, right: 90 };

/**
 * Chairs around a table, in the order guests fill them. Square tables seat the ends first,
 * long tables fill the long sides column by column, then the ends.
 */
export function chairs(seats: number, w: number, h: number) {
  const at = (side: Side, i = 0, n = 1) => {
    const along = (len: number) => (len / (n + 1)) * (i + 1);
    if (side === "top") return { side, x: along(w), y: -OFFSET };
    if (side === "bottom") return { side, x: along(w), y: h + OFFSET };
    if (side === "left") return { side, x: -OFFSET, y: h / 2 };
    return { side, x: w + OFFSET, y: h / 2 };
  };
  if (seats <= 4) return [at("left"), at("right"), at("top"), at("bottom")].slice(0, seats);
  const sides = seats - 2;
  const top = Math.ceil(sides / 2);
  const bottom = Math.floor(sides / 2);
  const out: ReturnType<typeof at>[] = [];
  for (let i = 0; i < top; i++) {
    out.push(at("top", i, top));
    if (i < bottom) out.push(at("bottom", i, bottom));
  }
  out.push(at("left"), at("right"));
  return out;
}

/**
 * A dining chair seen from the front: slatted back, seat and two legs (back faces away from the table).
 * Also drawn by the new-booking table picker, so both floors show the same chairs. `className` tints an empty chair.
 */
export function Chair({ filled, color, side, x, y, wood = false, className }: { filled: boolean; color: string; side: Side; x: number; y: number; wood?: boolean; className?: string }) {
  const pad = wood ? "fill-[#efe4d3] dark:fill-white/10" : "fill-white dark:fill-transparent";
  return (
    <svg
      viewBox="0 0 24 24"
      width={CHAIR}
      height={CHAIR}
      aria-hidden
      className={cn("absolute transition-colors", !filled && (wood ? "text-[#c4a67d] dark:text-[#8f7656]" : "text-[#b4b8c2] dark:text-white/30"), className)}
      style={{ left: x - CHAIR / 2, top: y - CHAIR / 2, transform: `rotate(${ROTATE[side]}deg)` }}
    >
      {filled ? (
        <g fill={color} style={{ "--chair": color } as CSSProperties} className="dark:fill-[color-mix(in_oklab,var(--chair)_55%,#4a4440)]">
          <rect x="4.5" y="2" width="15" height="9" rx="2.4" />
          <rect x="3" y="12" width="18" height="5.5" rx="1.8" />
          <rect x="5" y="17" width="2.4" height="5" rx="1" />
          <rect x="16.6" y="17" width="2.4" height="5" rx="1" />
          <path d="M9.5 4.5v4M12 4.5v4M14.5 4.5v4" stroke="white" strokeOpacity="0.85" strokeWidth="1.3" className="dark:stroke-[#2b2623]/70" strokeLinecap="round" />
        </g>
      ) : (
        <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round">
          <rect x="5" y="2.5" width="14" height="8.3" rx="2.2" className={pad} />
          <rect x="3.5" y="12.2" width="17" height="5" rx="1.6" className={pad} />
          <path d="M6.3 17.2v4.3M17.7 17.2v4.3M9.5 5v3.3M12 5v3.3M14.5 5v3.3" />
        </g>
      )}
    </svg>
  );
}

export const tableName = (no: string) => `Table #${/^T\d+$/.test(no) ? no.slice(1) : no}`;

/** Compact duration label: "34m", "2h" / "2h 15m", "2d" / "2d 4h". */
export function fmtDuration(mins: number, style: "tile" | "full" = "tile"): string {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m}m`;
  if (m < 1440) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return style === "tile" ? `${h}h` : rem ? `${h}h ${rem}m` : `${h}h`;
  }
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return style === "tile" ? `${d}d` : h ? `${d}d ${h}h` : `${d}d`;
}

/** Room the chairs need around a table in the illustration (chair centre offset + half a chair). */
const CHAIR_ROOM = OFFSET + CHAIR / 2;

/**
 * One table with its chairs, drawn exactly like it appears on the floor plan. Used wherever a table
 * is shown outside the plan (e.g. the "add table" preview), so both always look the same.
 * `fit` scales the drawing down to fit a box of that many pixels, chairs included.
 * `wood` swaps the status colours for a natural oak table and beige chairs (used for previews of a table that doesn't exist yet).
 */
export function TableIllustration({
  no,
  seats,
  status = "available",
  seated = 0,
  fit,
  wood = false,
}: {
  no: string;
  seats: number;
  status?: TableStatus;
  seated?: number;
  fit?: { w: number; h: number };
  wood?: boolean;
}) {
  const { w, h } = tableSize(seats);
  const s = STATUS[status];
  const outerW = w + CHAIR_ROOM * 2;
  const outerH = h + CHAIR_ROOM * 2;
  const scale = fit ? Math.min(1, fit.w / outerW, fit.h / outerH) : 1;
  return (
    <div style={{ width: outerW * scale, height: outerH * scale }} className="relative" role="img" aria-label={`${tableName(no)}, ${seats} seats`}>
      <div className="absolute origin-top-left" style={{ left: 0, top: 0, width: outerW, height: outerH, transform: `scale(${scale})` }}>
        <div className="absolute" style={{ left: CHAIR_ROOM, top: CHAIR_ROOM, width: w, height: h }}>
          {chairs(seats, w, h).map((c, i) => (
            <Chair key={`${seats}-${i}`} {...c} filled={i < seated} color={s.chair} wood={wood} />
          ))}
          <span
            className={cn(
              "absolute inset-0 grid place-content-center gap-1.5 rounded-[12px] text-center",
              wood ? "border border-[#c49d6b] bg-[#e3c9a2] text-[#5a3d1c] dark:border-[#7d6446] dark:bg-[#5a4630] dark:text-[#f3e3cb]" : cn(s.table, s.ink),
            )}
          >
            <span className="text-[12.5px] leading-none font-semibold">{tableName(no)}</span>
            <span className={cn("flex items-center justify-center gap-1 text-[12px] leading-none font-medium tabular-nums", wood && "text-[#8a6a45] dark:text-[#d6bf9f]")}>
              <UsersRound className="size-3.5" strokeWidth={1.8} /> {seats}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

interface FloorPlanProps {
  tables: LiveTable[];
  /** quiet architectural room landmarks (entrance, cashier, kitchen pass…) */
  decor?: { label: string; x: number; y: number; w: number; h: number }[];
  selected: string | null;
  highlight: TableStatus | "all";
  billFor: (t: LiveTable) => number;
  onSelect: (no: string) => void;
  /** layout editing: tables can be dragged to a new spot */
  editing?: boolean;
  onPlace?: (no: string, cx: number, cy: number) => void;
  /** shown on an empty floor */
  emptyAction?: React.ReactNode;
  /** target turn time in minutes; occupied tables past it show a floating corner badge */
  turnTarget?: number;
  /** live booking lookup so reserved tables keep guest name and time after reload */
  reservationFor?: (t: LiveTable) => { name: string; at: string; guests: number } | undefined;
  /** table numbers dimmed by search while keeping room spatial memory intact */
  searchDimmed?: Set<string>;
  /** optional controlled zoom (`null` = responsive auto-fit width) */
  zoom?: number | null;
  onZoomChange?: (zoom: number | null) => void;
  /** reports computed responsive auto scale so keyboard +/- steps smoothly from current view */
  onAutoScale?: (scale: number) => void;
}

interface Drag {
  no: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
}

const MIN_MOBILE_SCALE = 0.65;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.25;
const ZOOM_STEP = 0.15;
const ALIGN_SNAP_TOLERANCE = 6;
const HOVER_DELAY_MS = 180;
const HOVER_WARM_WINDOW_MS = 400;
const PEEK_W = 228;

const clampZoom = (z: number) => Number(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)).toFixed(2));

export function FloorPlan({
  tables,
  decor,
  selected,
  highlight,
  billFor,
  onSelect,
  editing = false,
  onPlace,
  emptyAction,
  turnTarget,
  reservationFor,
  searchDimmed,
  zoom: controlledZoom,
  onZoomChange,
  onAutoScale,
}: FloorPlanProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const activePointerId = useRef<number | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isWarmRef = useRef(false);
  const reduce = useReducedMotion();

  const [containerW, setContainerW] = useState(0);
  const [measured, setMeasured] = useState(false);
  const [internalZoom, setInternalZoom] = useState<number | null>(null);
  const [scrollCue, setScrollCue] = useState({ left: false, right: false });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hoverNo, setHoverNo] = useState<string | null>(null);
  const [hoverInstant, setHoverInstant] = useState(false);

  const zoom = controlledZoom !== undefined ? controlledZoom : internalZoom;
  const setZoom = (next: number | null) => {
    if (onZoomChange) onZoomChange(next);
    else setInternalZoom(next);
  };

  // Resolve any DB overlap into a clean, dynamically sized non-overlapping display canvas
  const layout = useMemo(() => resolveDisplayLayout(tables), [tables]);
  const canvasH = layout.canvasH;
  const displayedPos = (t: LiveTable) => layout.positions.get(t.no) ?? { cx: t.cx, cy: t.cy };
  const { tableNoById, childNosByParentId } = useMemo(() => {
    const byId = new Map<string, string>();
    const children = new Map<string, string[]>();
    for (const tb of tables) {
      if (tb.id) byId.set(tb.id, tb.no);
    }
    for (const tb of tables) {
      if (tb.mergedIntoTableId) {
        const list = children.get(tb.mergedIntoTableId) ?? [];
        list.push(tb.no);
        children.set(tb.mergedIntoTableId, list);
      }
    }
    return { tableNoById: byId, childNosByParentId: children };
  }, [tables]);

  const autoScale =
    containerW <= 0
      ? 1
      : containerW < 640
        ? Math.max(MIN_MOBILE_SCALE, containerW / FLOOR_W)
        : Math.min(MAX_ZOOM, containerW / FLOOR_W);
  const scale = zoom === null ? autoScale : clampZoom(zoom);

  const syncScrollCue = (el: HTMLDivElement) => {
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setScrollCue((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };

  const clearHoverTimers = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (warmTimerRef.current) {
      clearTimeout(warmTimerRef.current);
      warmTimerRef.current = null;
    }
  };

  useEffect(() => clearHoverTimers, []);

  // Measure container width cleanly and report autoScale to parent keyboard zoom handler
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width <= 0) return;
      const nextAuto = width < 640 ? Math.max(MIN_MOBILE_SCALE, width / FLOOR_W) : Math.min(MAX_ZOOM, width / FLOOR_W);
      setContainerW(width);
      setMeasured(true);
      onAutoScale?.(nextAuto);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onAutoScale]);

  // Keep edge fade cues accurate whenever scale or canvas size updates
  useEffect(() => {
    const el = wrap.current;
    if (!el || !measured) return;
    const raf = requestAnimationFrame(() => syncScrollCue(el));
    return () => cancelAnimationFrame(raf);
  }, [scale, canvasH, containerW, measured]);

  const startDrag = (e: React.PointerEvent, no: string) => {
    if (!editing || e.button !== 0) return;
    if (activePointerId.current !== null) return;
    e.preventDefault();
    clearHoverTimers();
    isWarmRef.current = false;
    setHoverNo(null);
    activePointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // synthetic / pen events may reject capture; drag still tracks while pointer stays on the table
    }
    setDrag({ no, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
  };

  const delta = (e: React.PointerEvent, d: Drag) => ({
    dx: (e.clientX - d.startX) / scale,
    dy: (e.clientY - d.startY) / scale,
  });

  const moveDrag = (e: React.PointerEvent) => {
    if (!drag || e.pointerId !== activePointerId.current) return;
    setDrag({ ...drag, ...delta(e, drag) });
  };

  const finishDrag = (e: React.PointerEvent, t: LiveTable) => {
    if (!drag || e.pointerId !== activePointerId.current) return;
    activePointerId.current = null;
    const { dx, dy } = delta(e, drag);
    if (Math.hypot(dx, dy) > 4) {
      const disp = displayedPos(t);
      const others = tables
        .filter((x) => x.no !== t.no)
        .map((x) => ({ ...displayedPos(x), seats: x.seats }));
      const safe = findNearestFreeSpot(disp.cx + dx, disp.cy + dy, t.seats, others, canvasH);
      onPlace?.(t.no, safe.cx, safe.cy);
    } else {
      onSelect(t.no);
    }
    setDrag(null);
  };

  const cancelDrag = (e: React.PointerEvent) => {
    if (e.pointerId !== activePointerId.current) return;
    activePointerId.current = null;
    setDrag(null);
  };

  const handleHoverEnter = (e: React.PointerEvent, no: string) => {
    if (e.pointerType !== "mouse" || editing || drag) return;
    clearHoverTimers();
    if (isWarmRef.current) {
      setHoverInstant(true);
      setHoverNo(no);
      return;
    }
    hoverTimerRef.current = setTimeout(() => {
      setHoverInstant(false);
      setHoverNo(no);
    }, HOVER_DELAY_MS);
  };

  const handleHoverLeave = (e: React.PointerEvent, no: string) => {
    if (e.pointerType !== "mouse") return;
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (hoverNo === no) {
      isWarmRef.current = true;
      if (warmTimerRef.current) clearTimeout(warmTimerRef.current);
      warmTimerRef.current = setTimeout(() => {
        isWarmRef.current = false;
      }, HOVER_WARM_WINDOW_MS);
      setHoverNo(null);
    }
  };

  // Magnetic alignment guides & collision indicator while dragging in Arrange mode
  const dragMetrics = useMemo(() => {
    if (!drag) return null;
    const draggedTable = tables.find((t) => t.no === drag.no);
    if (!draggedTable) return null;
    const disp = layout.positions.get(draggedTable.no) ?? { cx: draggedTable.cx, cy: draggedTable.cy };
    const cx = disp.cx + drag.dx;
    const cy = disp.cy + drag.dy;
    const others = tables
      .filter((t) => t.no !== drag.no)
      .map((t) => ({ ...(layout.positions.get(t.no) ?? { cx: t.cx, cy: t.cy }), seats: t.seats }));

    let guideX: number | null = null;
    let guideY: number | null = null;
    let bestDx = ALIGN_SNAP_TOLERANCE + 1;
    let bestDy = ALIGN_SNAP_TOLERANCE + 1;

    for (const o of others) {
      const adx = Math.abs(cx - o.cx);
      const ady = Math.abs(cy - o.cy);
      if (adx <= ALIGN_SNAP_TOLERANCE && adx < bestDx) {
        bestDx = adx;
        guideX = o.cx;
      }
      if (ady <= ALIGN_SNAP_TOLERANCE && ady < bestDy) {
        bestDy = ady;
        guideY = o.cy;
      }
    }

    const overlaps = others.some((o) => tablesOverlap({ cx, cy, seats: draggedTable.seats }, o));
    return { guideX, guideY, overlaps };
  }, [drag, layout.positions, tables]);

  const hoveredTable = !editing && !drag && hoverNo ? tables.find((x) => x.no === hoverNo) : undefined;
  const scaledW = FLOOR_W * scale;
  const scaledH = canvasH * scale;
  const isDefaultHeight = canvasH === FLOOR_H;

  const fitFloor = () => {
    const w = containerW || FLOOR_W;
    const target = Math.min(w / FLOOR_W, 580 / canvasH);
    setZoom(clampZoom(target));
  };

  return (
    <div className="relative w-full">
      <div
        ref={wrap}
        role="region"
        aria-label="Floor plan canvas"
        tabIndex={0}
        onScroll={(e) => syncScrollCue(e.currentTarget)}
        className={cn(
          "w-full overflow-x-auto overscroll-x-contain rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f26b2a]",
          !measured && (isDefaultHeight ? "h-[390px] sm:h-auto sm:aspect-[960/600] sm:max-h-[750px]" : "min-h-[390px]"),
        )}
      >
        <div className="relative" style={measured ? { width: scaledW, height: scaledH } : undefined}>
          <div
            className={cn(
              "relative origin-top-left rounded-3xl border border-[#e8e4de] bg-[#faf9f7] [background-image:radial-gradient(rgba(120,113,108,0.14)_1px,transparent_1px)] [background-size:24px_24px] transition-[background-color,border-color] duration-150 select-none dark:border-white/[0.07] dark:bg-card dark:[background-image:radial-gradient(rgba(255,255,255,0.045)_1px,transparent_1px)]",
              editing &&
                "border-dashed border-[#f2c3a5] [background-image:radial-gradient(#e4d5c8_1.2px,transparent_1.2px)] [background-size:20px_20px] dark:border-[#f26b2a]/40 dark:[background-image:radial-gradient(rgba(255,255,255,0.08)_1.2px,transparent_1.2px)]",
            )}
            style={{ width: FLOOR_W, height: canvasH, transform: `scale(${scale})` }}
            role="group"
            aria-label="Floor plan"
          >
            {/* Dynamic architectural landmarks pinned cleanly as the canvas expands */}
            {decor?.map((d, i) => {
              const vertical = d.h > d.w * 1.5;
              const isBottom = d.y > FLOOR_H * 0.7;
              const top = vertical ? Math.round((canvasH - d.h) / 2) : isBottom ? canvasH - d.h - 4 : d.y;
              return (
                <div
                  key={`${d.label}-${i}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute flex items-center justify-center overflow-hidden rounded-xl border border-dashed border-[#ddd6ce] bg-[#f3efe9]/80 text-[#645c55] select-none dark:border-white/12 dark:bg-white/[0.04] dark:text-white/55"
                  style={{ left: d.x, top, width: d.w, height: d.h }}
                >
                  <span
                    className={cn(
                      "shrink-0 text-[10.5px] leading-none font-medium tracking-[0.06em] whitespace-nowrap uppercase",
                      vertical && "absolute -rotate-90",
                    )}
                  >
                    {d.label}
                  </span>
                </div>
              );
            })}

            {/* Magnetic alignment guides while dragging */}
            {editing && dragMetrics?.guideX !== null && dragMetrics?.guideX !== undefined && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-4 z-10 w-0 border-l border-dashed border-[#ea580c]/70"
                style={{ left: dragMetrics.guideX }}
              />
            )}
            {editing && dragMetrics?.guideY !== null && dragMetrics?.guideY !== undefined && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 z-10 h-0 border-t border-dashed border-[#ea580c]/70"
                style={{ top: dragMetrics.guideY }}
              />
            )}

            {editing && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 left-3 z-10 inline-flex items-center rounded-full border border-[#f2c3a5]/80 bg-white/95 px-2.5 py-1 text-[11px] font-medium text-[#9a3412] select-none dark:border-[#f26b2a]/30 dark:bg-card/95 dark:text-[#fdba74]"
              >
                Snaps to 10px grid · Arrow keys nudge
              </span>
            )}

            {!tables.length && (
              <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-center">
                <p className="text-sm font-medium text-muted-foreground">No tables on this floor yet</p>
                {emptyAction}
              </div>
            )}

            {tables.map((t) => {
              const { w, h } = tableSize(t.seats);
              const disp = displayedPos(t);
              const dragging = drag?.no === t.no;
              const left = disp.cx - w / 2;
              const top = disp.cy - h / 2;
              const s = STATUS[t.status];
              const dimByFilter = highlight !== "all" && highlight !== t.status;
              const dimBySearch = Boolean(searchDimmed?.has(t.no));
              const dim = !editing && (dimByFilter || dimBySearch);
              const isSel = selected === t.no;
              const seated = t.status === "occupied" || t.status === "billing" ? (t.guests ?? 0) : 0;
              const bill = t.status === "billing" ? billFor(t) : 0;
              const liveRes = t.status === "reserved" ? (reservationFor?.(t) ?? t.reservation) : undefined;
              const overTurn = t.status === "occupied" && turnTarget !== undefined && t.mins > turnTarget;
              const showOverlapWarning = dragging && Boolean(dragMetrics?.overlaps);
              const mergedParentNo = t.mergedIntoTableId ? tableNoById.get(t.mergedIntoTableId) : undefined;
              const isMergedChild = Boolean(t.mergedIntoTableId);
              const mergedChildNos = t.id ? (childNosByParentId.get(t.id) ?? []) : [];

              const ariaParts = [tableName(t.no), `${t.seats} seats`, s.label];
              if (isMergedChild) {
                ariaParts.push(mergedParentNo ? `merged into ${tableName(mergedParentNo)}` : "merged table");
              } else if (mergedChildNos.length > 0) {
                ariaParts.push(`merged with ${mergedChildNos.map(tableName).join(", ")}`);
              }
              if (t.status === "occupied") {
                ariaParts.push(`${seated} guests`, `${fmtDuration(t.mins, "full")} seated`);
                if (overTurn) ariaParts.push(`over ${turnTarget} minute target`);
              } else if (t.status === "billing") {
                ariaParts.push(`${seated} guests`, bill > 0 ? `Rs ${compact(bill)}` : "bill requested");
              } else if (t.status === "reserved" && liveRes) {
                ariaParts.push(`${liveRes.name} at ${liveRes.at}`);
              }

              const transform = dragging
                ? `translate3d(${drag.dx}px, ${drag.dy}px, 0)${reduce ? "" : " scale(1.03)"}`
                : undefined;

              const tileTitle = /^T\d+$/.test(t.no) || t.no.length <= 3 ? tableName(t.no) : t.no;

              return (
                <button
                  key={t.no}
                  type="button"
                  onClick={
                    editing
                      ? undefined
                      : () => {
                          clearHoverTimers();
                          isWarmRef.current = false;
                          setHoverNo(null);
                          onSelect(t.no);
                        }
                  }
                  onKeyDown={
                    editing
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelect(t.no);
                          }
                        }
                      : undefined
                  }
                  onPointerEnter={(e) => handleHoverEnter(e, t.no)}
                  onPointerLeave={(e) => handleHoverLeave(e, t.no)}
                  onPointerDown={(e) => startDrag(e, t.no)}
                  onPointerMove={moveDrag}
                  onPointerUp={(e) => finishDrag(e, t)}
                  onPointerCancel={cancelDrag}
                  onLostPointerCapture={cancelDrag}
                  className={cn(
                    "group absolute touch-none outline-none",
                    dragging
                      ? "z-20 cursor-grabbing transition-none"
                      : "transition-[transform,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
                    editing ? "cursor-grab" : !reduce && "active:scale-[0.97] [@media(hover:hover)_and_(pointer:fine)]:hover:-translate-y-0.5",
                    dim ? "opacity-25" : "opacity-100",
                  )}
                  style={{ left, top, width: w, height: h, transform }}
                  aria-label={ariaParts.join(", ")}
                  aria-pressed={isSel}
                >
                  {chairs(t.seats, w, h).map((c, i) => (
                    <Chair key={i} {...c} filled={t.status === "occupied" || t.status === "billing"} color={s.chair} />
                  ))}
                  {/* Strict 2-line interior surface (overflow-hidden protects side chairs) */}
                  <span
                    className={cn(
                      "absolute inset-0 flex flex-col items-center justify-center gap-1 overflow-hidden rounded-[12px] px-1.5 text-center shadow-[0_2px_6px_-2px_rgba(24,24,27,0.08)] transition-shadow duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] dark:shadow-[0_2px_8px_-2px_rgba(0,0,0,0.35)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:shadow-[0_10px_22px_-12px_rgba(24,24,27,0.3)] group-focus-visible:ring-2 group-focus-visible:ring-[#f26b2a]/70",
                      s.table,
                      s.ink,
                      isSel && !showOverlapWarning && "ring-2 ring-current ring-offset-4 ring-offset-[#faf9f7] dark:ring-offset-card",
                      editing && !isSel && !showOverlapWarning && "outline-2 outline-offset-4 outline-dashed outline-current/35",
                      showOverlapWarning && "ring-2 ring-[#dc2626] ring-offset-2 ring-offset-[#faf9f7] dark:ring-offset-card",
                      dragging && "shadow-[0_18px_34px_-14px_rgba(0,0,0,0.4)]",
                    )}
                  >
                    <span className="max-w-full truncate text-[12.5px] leading-none font-semibold">{tileTitle}</span>
                    <span className="flex max-w-full items-center justify-center gap-1 text-[11.5px] leading-none font-medium whitespace-nowrap tabular-nums">
                      {t.status === "available" ? (
                        <>
                          <UsersRound className="size-3.5 shrink-0" strokeWidth={1.8} /> {t.seats}
                        </>
                      ) : t.status === "occupied" ? (
                        <>
                          <UsersRound className="size-3 shrink-0" strokeWidth={1.8} />
                          <span className="truncate">
                            {seated} · {fmtDuration(t.mins, "tile")}
                          </span>
                        </>
                      ) : t.status === "billing" ? (
                        <>
                          <Receipt className="size-3.5 shrink-0" strokeWidth={1.8} />
                          <span className="truncate">{bill > 0 ? `Rs ${compact(bill)}` : "Bill"}</span>
                        </>
                      ) : t.status === "reserved" ? (
                        <>
                          <Clock3 className="size-3.5 shrink-0" strokeWidth={1.8} />
                          <span className="truncate">{liveRes?.at ?? "Reserved"}</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="size-3.5 shrink-0" strokeWidth={1.8} /> Reset
                        </>
                      )}
                    </span>
                  </span>

                  {/* Floating corner badges rendered as sibling so overflow-hidden never clips them */}
                  {!editing && (isMergedChild || mergedChildNos.length > 0) && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2.5 -left-2.5 z-10 inline-flex items-center gap-1 rounded-full border border-[#ea580c]/30 bg-[#fff7ed] px-1.5 py-0.5 text-[10px] leading-none font-semibold text-[#9a3412] shadow-sm dark:border-[#fdba74]/30 dark:bg-[#431407] dark:text-[#fdba74]"
                    >
                      <Link2 className="size-2.5 shrink-0" strokeWidth={2.2} />
                      {isMergedChild ? (mergedParentNo ?? "Merged") : `+${mergedChildNos.length}`}
                    </span>
                  )}
                  {!editing && overTurn && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2.5 -right-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-[#b91c1c] px-1.5 py-0.5 text-[10px] leading-none font-semibold text-white shadow-sm dark:bg-[#7f1d1d] dark:text-[#fecaca]"
                    >
                      <span className={cn("size-1.5 rounded-full bg-white dark:bg-[#fca5a5]", !reduce && "animate-pulse")} />
                      Over
                    </span>
                  )}
                  {!editing && t.status === "billing" && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2.5 -right-2.5 z-10 inline-flex items-center gap-1 rounded-full border border-[#b45309]/25 bg-[#fde68a] px-1.5 py-0.5 text-[10px] leading-none font-semibold text-[#78350f] shadow-sm dark:border-[#fbbf24]/30 dark:bg-[#78350f] dark:text-[#fef3c7]"
                    >
                      <span className={cn("size-1.5 rounded-full bg-[#b45309] dark:bg-[#fde68a]", !reduce && "animate-pulse")} />
                      Bill
                    </span>
                  )}
                  {showOverlapWarning && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-3 left-1/2 z-30 -translate-x-1/2 rounded-full bg-[#dc2626] px-2 py-0.5 text-[10px] leading-none font-semibold whitespace-nowrap text-white shadow-sm"
                    >
                      Overlaps
                    </span>
                  )}
                </button>
              );
            })}

            {/* Emil Kowalski hover quick-peek floating card (pointer-fine mouse only, 180ms first / 0ms warm) */}
            {hoveredTable && (() => {
              const disp = displayedPos(hoveredTable);
              const { h } = tableSize(hoveredTable.seats);
              const tTop = disp.cy - h / 2;
              const flipBelow = tTop < 110;
              const left = Math.min(FLOOR_W - PEEK_W - 12, Math.max(12, disp.cx - PEEK_W / 2));
              const hs = STATUS[hoveredTable.status];
              const hBill = billFor(hoveredTable);
              const hRes = hoveredTable.status === "reserved" ? (reservationFor?.(hoveredTable) ?? hoveredTable.reservation) : undefined;
              return (
                <div
                  key={hoverInstant ? "peek-warm" : `peek-${hoveredTable.no}`}
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute z-30 rounded-2xl border border-[#e4e4e7] bg-white/98 p-3 text-left shadow-[0_14px_34px_-12px_rgba(24,24,27,0.28)] dark:border-white/12 dark:bg-popover/98 dark:shadow-[0_16px_38px_-14px_rgba(0,0,0,0.6)]",
                    !hoverInstant && !reduce && "animate-in fade-in-0 slide-in-from-bottom-1 duration-125 ease-[cubic-bezier(0.23,1,0.32,1)]",
                    !hoverInstant && reduce && "animate-in fade-in-0 duration-125",
                  )}
                  style={{
                    width: PEEK_W,
                    left,
                    ...(flipBelow ? { top: disp.cy + h / 2 + 28 } : { bottom: canvasH - (disp.cy - h / 2) + 28 }),
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-foreground">{tableName(hoveredTable.no)}</span>
                    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap", hs.chip)}>
                      <span className={cn("size-1.5 rounded-full", hs.dot)} />
                      {hs.label}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12px] leading-snug text-[#52525b] tabular-nums dark:text-white/75">
                    {hoveredTable.status === "occupied" || hoveredTable.status === "billing" ? (
                      <>
                        {hoveredTable.guests ?? 0}/{hoveredTable.seats} guests · {fmtDuration(hoveredTable.mins, "full")} ·{" "}
                        {hoveredTable.server ?? "Unassigned"} ·{" "}
                        <span className="whitespace-nowrap">
                          {hoveredTable.prepaid && hBill === 0 ? "Prepaid" : rs(hBill)}
                        </span>
                      </>
                    ) : hoveredTable.status === "reserved" ? (
                      hRes ? (
                        `${hRes.name} · ${hRes.at} · ${hRes.guests} guests`
                      ) : (
                        "Reserved · View booking in Reservations"
                      )
                    ) : hoveredTable.status === "cleaning" ? (
                      "Being reset · Click to mark clean"
                    ) : (
                      `${hoveredTable.seats} seats · Click to seat or reserve`
                    )}
                  </p>
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Horizontal scroll edge fades (only visible when canvas exceeds viewport width) */}
      {scrollCue.left && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-px left-px w-8 rounded-l-3xl bg-gradient-to-r from-[#faf9f7] to-transparent dark:from-card"
        />
      )}
      {scrollCue.right && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-px right-px w-10 rounded-r-3xl bg-gradient-to-l from-[#faf9f7] to-transparent dark:from-card"
        />
      )}

      {/* Compact Zoom & Fit canvas control pill (floating on sm+, tucked below on mobile to avoid occlusion) */}
      <div className="mt-2.5 flex justify-end sm:mt-0">
        <div
          role="group"
          aria-label="Canvas zoom controls"
          className="inline-flex items-center gap-0.5 rounded-full border border-[#e4e4e7] bg-white/95 p-1 text-xs text-[#3f3f46] shadow-[0_8px_24px_-12px_rgba(24,24,27,0.28)] backdrop-blur-sm sm:absolute sm:right-3 sm:bottom-3 sm:z-20 dark:border-white/12 dark:bg-card/95 dark:text-white/80"
        >
          <span className="hidden px-2 text-[11px] font-medium text-[#52525b] tabular-nums md:inline dark:text-white/60">
            {tables.length} table{tables.length === 1 ? "" : "s"}
          </span>
          <span className="hidden h-4 w-px bg-[#e4e4e7] md:inline dark:bg-white/12" aria-hidden="true" />
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out (−)"
            disabled={scale <= MIN_ZOOM}
            onClick={() => setZoom(clampZoom(scale - ZOOM_STEP))}
            className="grid size-7 place-items-center rounded-full transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95 disabled:opacity-40"
          >
            <Minus className="size-3.5" />
          </button>
          <button
            type="button"
            title="Reset zoom (0)"
            onClick={() => setZoom(null)}
            className="h-7 min-w-11 rounded-full px-1.5 text-[11.5px] font-semibold tabular-nums transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95"
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={scale >= MAX_ZOOM}
            onClick={() => setZoom(clampZoom(scale + ZOOM_STEP))}
            className="grid size-7 place-items-center rounded-full transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95 disabled:opacity-40"
          >
            <Plus className="size-3.5" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#e4e4e7] dark:bg-white/12" aria-hidden="true" />
          <button
            type="button"
            title="Fit entire floor"
            onClick={fitFloor}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95"
          >
            <Maximize2 className="size-3" /> Fit
          </button>
        </div>
      </div>
    </div>
  );
}
