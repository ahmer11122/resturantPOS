"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { motion } from "motion/react";
import { Clock3, Sparkles, UsersRound } from "lucide-react";
import type { LiveTable } from "./tables-store";
import { FLOOR_H, FLOOR_W, type TableStatus } from "@/lib/pos-data";
import { tableSize } from "@/lib/floor-layout";
import { cn } from "@/lib/utils";

interface StatusStyle {
  label: string;
  dot: string;
  chip: string;
  surface: string;
  /** table top colour on the floor plan */
  table: string;
  /** text colour on the table */
  ink: string;
  /** fill of an occupied chair; empty chairs are always drawn as outlines */
  chair: string;
}

/* Pastel floor-plan palette: green = free, red = seated, amber = bill requested, lavender = reserved. */
export const STATUS: Record<TableStatus, StatusStyle> = {
  available: {
    label: "Available",
    dot: "bg-[#16a34a]",
    chip: "bg-[#dcfce7] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#86efac]",
    surface: "border-[#16a34a]/30 bg-[#dcfce7] dark:bg-[#16a34a]/10",
    table: "bg-[#d3f5df] dark:bg-[#1f2e25]",
    ink: "text-[#15803d] dark:text-[#9ad7ae]",
    chair: "#16a34a",
  },
  occupied: {
    label: "Occupied",
    dot: "bg-[#dc2626]",
    chip: "bg-[#fee2e2] text-[#b91c1c] dark:bg-[#dc2626]/20 dark:text-[#fca5a5]",
    surface: "border-[#dc2626]/30 bg-[#fee2e2] dark:bg-[#dc2626]/15",
    table: "bg-[#fddede] dark:bg-[#3a2424]",
    ink: "text-[#b91c1c] dark:text-[#eeaaaa]",
    chair: "#dc2626",
  },
  billing: {
    label: "Bill requested",
    dot: "bg-[#f59e0b]",
    chip: "bg-[#fef3c7] text-[#b45309] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]",
    surface: "border-[#f59e0b]/35 bg-[#fef3c7] dark:bg-[#f59e0b]/10",
    table: "bg-[#feedc6] dark:bg-[#382e1d]",
    ink: "text-[#b45309] dark:text-[#e9cd85]",
    chair: "#e08a0b",
  },
  reserved: {
    label: "Reserved",
    dot: "bg-[#6b74c9]",
    chip: "bg-[#eef0ff] text-[#5b63b8] dark:bg-[#8f97e0]/15 dark:text-[#bcc2fa]",
    surface: "border-[#8f97e0]/35 bg-[#eef0ff] dark:bg-[#8f97e0]/10",
    table: "bg-[#eceeff] dark:bg-[#272a3b]",
    ink: "text-[#5b63b8] dark:text-[#b8bce8]",
    chair: "#6b74c9",
  },
  cleaning: {
    label: "Cleaning",
    dot: "bg-[#a1a1aa]",
    chip: "bg-[#f1f1f3] text-[#71717a] dark:bg-white/10 dark:text-white/60",
    surface: "border-dashed border-[#a1a1aa]/50 bg-[#f4f4f5] dark:bg-white/[0.05]",
    table: "bg-[#efeff2] dark:bg-white/[0.08]",
    ink: "text-[#8b8b95] dark:text-white/55",
    chair: "#a1a1aa",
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
  /** room landmarks (entrance, cashier…); the plan is drawn clean, so these are not shown */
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
}

interface Drag {
  no: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
}

export function FloorPlan({ tables, selected, highlight, onSelect, editing = false, onPlace, emptyAction }: FloorPlanProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [drag, setDrag] = useState<Drag | null>(null);

  const startDrag = (e: React.PointerEvent, no: string) => {
    if (!editing || e.button !== 0) return;
    e.preventDefault(); // no text selection while dragging
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // some synthetic / pen events cannot be captured; the drag still works while the pointer stays on the table
    }
    setDrag({ no, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
  };
  const delta = (e: React.PointerEvent, d: Drag) => ({ dx: (e.clientX - d.startX) / scale, dy: (e.clientY - d.startY) / scale });
  const moveDrag = (e: React.PointerEvent) => {
    if (!drag) return;
    setDrag({ ...drag, ...delta(e, drag) });
  };
  const endDrag = (e: React.PointerEvent, t: LiveTable) => {
    if (!drag) return;
    // measured from the release point, so even a quick flick lands where the pointer let go
    const { dx, dy } = delta(e, drag);
    // a short press is a click (select); anything further is a move
    if (Math.hypot(dx, dy) > 4) onPlace?.(t.no, t.cx + dx, t.cy + dy);
    else onSelect(t.no);
    setDrag(null);
  };

  // scale the fixed 960 × 600 canvas to whatever width is available
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1.25, entry.contentRect.width / FLOOR_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrap} className="w-full" style={{ height: FLOOR_H * scale }}>
      <div
        className={cn(
          "relative origin-top-left rounded-3xl border border-[#ededf0] bg-white transition-[background-color,border-color] select-none dark:border-white/[0.06] dark:bg-card",
          editing && "border-dashed border-[#f2c3a5] [background-image:radial-gradient(#ecdcd0_1.2px,transparent_1.2px)] [background-size:20px_20px] dark:border-[#f26b2a]/40 dark:[background-image:radial-gradient(rgba(255,255,255,0.08)_1.2px,transparent_1.2px)]",
        )}
        style={{ width: FLOOR_W, height: FLOOR_H, transform: `scale(${scale})` }}
        role="group"
        aria-label="Floor plan"
      >
        {!tables.length && (
          <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-center">
            <p className="text-sm font-medium text-muted-foreground">No tables on this floor yet</p>
            {emptyAction}
          </div>
        )}
        {tables.map((t) => {
          const { w, h } = tableSize(t.seats);
          const dragging = drag?.no === t.no;
          const left = t.cx + (dragging ? drag.dx : 0) - w / 2;
          const top = t.cy + (dragging ? drag.dy : 0) - h / 2;
          const s = STATUS[t.status];
          const dim = highlight !== "all" && highlight !== t.status;
          const isSel = selected === t.no;
          const seated = t.status === "occupied" || t.status === "billing" ? (t.guests ?? 0) : 0;
          return (
            <motion.button
              key={t.no}
              type="button"
              onClick={editing ? undefined : () => onSelect(t.no)}
              onKeyDown={editing ? (e) => (e.key === "Enter" || e.key === " ") && onSelect(t.no) : undefined}
              onPointerDown={(e) => startDrag(e, t.no)}
              onPointerMove={moveDrag}
              onPointerUp={(e) => endDrag(e, t)}
              onPointerCancel={() => setDrag(null)}
              whileHover={editing ? undefined : { y: -2 }}
              whileTap={editing ? undefined : { scale: 0.97 }}
              animate={{ opacity: dim && !editing ? 0.25 : 1, scale: dragging ? 1.04 : 1 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              className={cn("group absolute touch-none outline-none", editing && "cursor-grab", dragging && "z-10 cursor-grabbing")}
              style={{ left, top, width: w, height: h }}
              aria-label={`${tableName(t.no)}, ${t.seats} seats, ${s.label}${seated ? `, ${seated} guests` : ""}`}
              aria-pressed={isSel}
            >
              {chairs(t.seats, w, h).map((c, i) => (
                // a party takes the whole table: every chair shows as occupied, even when fewer guests turned up than were booked
                <Chair key={i} {...c} filled={t.status === "occupied" || t.status === "billing"} color={s.chair} />
              ))}
              <span
                className={cn(
                  "absolute inset-0 grid place-content-center gap-1.5 rounded-[12px] text-center transition-shadow duration-300 group-hover:shadow-[0_10px_22px_-14px_rgba(0,0,0,0.35)] group-focus-visible:ring-2 group-focus-visible:ring-[#f26b2a]/60",
                  s.table,
                  s.ink,
                  t.status === "cleaning" && "border border-dashed border-[#c4c4cc] dark:border-white/20",
                  isSel && "ring-2 ring-current ring-offset-4 ring-offset-white dark:ring-offset-card",
                  editing && !isSel && "outline-2 outline-offset-4 outline-dashed outline-current/30",
                  dragging && "shadow-[0_18px_34px_-14px_rgba(0,0,0,0.4)]",
                )}
              >
                <span className="text-[12.5px] leading-none font-medium">{tableName(t.no)}</span>
                <span className="flex items-center justify-center gap-1 text-[12px] leading-none font-medium tabular-nums">
                  {t.status === "reserved" ? (
                    <>
                      <Clock3 className="size-3.5" strokeWidth={1.8} /> {t.reservation?.at ?? "Reserved"}
                    </>
                  ) : t.status === "cleaning" ? (
                    <>
                      <Sparkles className="size-3.5" strokeWidth={1.8} /> Cleaning
                    </>
                  ) : (
                    <>
                      <UsersRound className="size-3.5" strokeWidth={1.8} /> {seated}
                    </>
                  )}
                </span>
              </span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
