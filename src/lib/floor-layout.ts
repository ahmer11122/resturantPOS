/* Geometry for the floor plan: table footprints and finding room for a new table. */

import { FLOOR_H, FLOOR_W } from "./pos-data";

/** A table seats at least a pair. */
export const MIN_SEATS = 2;
export const MAX_SEATS = 16;
/** Common table sizes offered as one-tap choices. */
export const SEAT_PRESETS = [2, 4, 6, 8, 10, 12];

/** Table footprint on the 960 × 600 canvas, by number of seats. */
export function tableSize(seats: number) {
  if (seats <= 4) return { w: 84, h: 78 };
  const perSide = Math.ceil((seats - 2) / 2);
  return { w: 68 + perSide * 35, h: 80 };
}

/** Maximum dynamic canvas height for very large floors (50–150+ tables). */
export const MAX_FLOOR_H = 7600;

/** Room the chairs take around a table, on each side. */
export const CHAIR_REACH = 36;
const MARGIN = 16; // keep chairs off the top/bottom canvas edges
const SIDE_MARGIN = 24; // keep chairs clear of side landmarks (Cashier / Kitchen pass)
const SNAP = 10;

const snap = (n: number) => Math.round(n / SNAP) * SNAP;

export interface Placed {
  cx: number;
  cy: number;
  seats: number;
}

/** Whether two tables (including their chairs and an aisle cushion) overlap. */
export function tablesOverlap(a: Placed, b: Placed, extraGap = 12): boolean {
  const sa = tableSize(a.seats);
  const sb = tableSize(b.seats);
  const gap = CHAIR_REACH * 2 + extraGap;
  return (
    Math.abs(a.cx - b.cx) < (sa.w + sb.w) / 2 + gap &&
    Math.abs(a.cy - b.cy) < (sa.h + sb.h) / 2 + gap
  );
}

/** Minimum canvas height needed to fit all tables, chairs, and bottom entrance breathing room. */
export function canvasHeightFor(tables: Placed[]): number {
  if (tables.length === 0) return FLOOR_H;
  const needed = Math.max(
    FLOOR_H,
    ...tables.map((t) => Math.ceil((t.cy + tableSize(t.seats).h / 2 + CHAIR_REACH + 56) / 20) * 20),
  );
  return Math.min(MAX_FLOOR_H, needed);
}

/** Keep a table (and its chairs) inside the canvas, snapped to a 10px grid. */
export function clampSpot(cx: number, cy: number, seats: number, floorH = FLOOR_H) {
  const { w, h } = tableSize(seats);
  const safeH = Math.max(FLOOR_H, floorH);
  const minX = w / 2 + CHAIR_REACH + SIDE_MARGIN;
  const minY = h / 2 + CHAIR_REACH + MARGIN;
  return {
    cx: Math.min(FLOOR_W - minX, Math.max(minX, snap(cx))),
    cy: Math.min(safeH - minY, Math.max(minY, snap(cy))),
  };
}

/** Nudge a table by (dx, dy) while keeping it (and its chairs) inside the canvas, snapped to the grid. */
export function nudgeSpot(cx: number, cy: number, dx: number, dy: number, seats: number, floorH = FLOOR_H) {
  return clampSpot(cx + dx, cy + dy, seats, floorH);
}

/** The first free spot (scanning rows top to bottom, left to right, expanding downward as needed). */
export function findSpot(seats: number, taken: Placed[]) {
  for (let cy = 100; cy <= MAX_FLOOR_H - 120; cy += 20) {
    const floorH = Math.max(FLOOR_H, cy + 160);
    for (let cx = 110; cx <= FLOOR_W - 110; cx += 20) {
      const spot = clampSpot(cx, cy, seats, floorH);
      if (!taken.some((t) => tablesOverlap({ ...spot, seats }, t))) return spot;
    }
  }
  return clampSpot(FLOOR_W / 2, MAX_FLOOR_H - 120, seats, MAX_FLOOR_H);
}

/** Keep a dragged table at (cx, cy) if clear; otherwise snap to the nearest non-overlapping spot. */
export function findNearestFreeSpot(
  cx: number,
  cy: number,
  seats: number,
  others: Placed[],
  floorH = FLOOR_H,
) {
  const safeH = Math.max(FLOOR_H, floorH);
  const direct = clampSpot(cx, cy, seats, safeH);
  if (!others.some((o) => tablesOverlap({ ...direct, seats }, o))) return direct;

  for (let radius = 20; radius <= 400; radius += 20) {
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const candidate = clampSpot(
        cx + Math.cos(angle) * radius,
        cy + Math.sin(angle) * radius,
        seats,
        safeH,
      );
      if (!others.some((o) => tablesOverlap({ ...candidate, seats }, o))) {
        return candidate;
      }
    }
  }
  return findSpot(seats, others);
}

/** Pack tables cleanly into centered horizontal rows in natural numeric order with generous chair clearance. */
export function autoArrangeFloor<T extends Placed & { no: string }>(
  tables: T[],
): Array<{ no: string; cx: number; cy: number }> {
  const sorted = [...tables].sort((a, b) =>
    a.no.localeCompare(b.no, undefined, { numeric: true, sensitivity: "base" }),
  );
  const leftMargin = 68;
  const rightMargin = 68;
  const maxRowW = FLOOR_W - leftMargin - rightMargin;
  const hGap = CHAIR_REACH * 2 + 26;
  const rowPitch = 186;

  const rows: Array<{ items: Array<{ no: string; w: number; seats: number }>; width: number }> = [];
  let current: Array<{ no: string; w: number; seats: number }> = [];
  let currentW = 0;

  for (const t of sorted) {
    const { w } = tableSize(t.seats);
    const nextW = current.length === 0 ? w : currentW + hGap + w;
    if (current.length > 0 && nextW > maxRowW) {
      rows.push({ items: current, width: currentW });
      current = [{ no: t.no, w, seats: t.seats }];
      currentW = w;
    } else {
      current.push({ no: t.no, w, seats: t.seats });
      currentW = nextW;
    }
  }
  if (current.length > 0) rows.push({ items: current, width: currentW });

  const out: Array<{ no: string; cx: number; cy: number }> = [];
  rows.forEach((row, r) => {
    const cy = 110 + r * rowPitch;
    let cursor = Math.round((FLOOR_W - row.width) / 2);
    for (const item of row.items) {
      out.push({ no: item.no, cx: snap(cursor + item.w / 2), cy });
      cursor += item.w + hGap;
    }
  });
  return out;
}

/**
 * Compute collision-free display coordinates without mutating saved data.
 * Non-overlapping tables remain at their saved positions; colliding tables auto-space cleanly below.
 */
export function resolveDisplayLayout<T extends Placed & { no: string }>(
  tables: T[],
): {
  positions: Map<string, { cx: number; cy: number }>;
  overlappedNos: Set<string>;
  canvasH: number;
} {
  const positions = new Map<string, { cx: number; cy: number }>();
  const overlappedNos = new Set<string>();
  const placed: Placed[] = [];

  for (const t of tables) {
    if (!placed.some((p) => tablesOverlap(t, p))) {
      positions.set(t.no, { cx: t.cx, cy: t.cy });
      placed.push({ cx: t.cx, cy: t.cy, seats: t.seats });
    } else {
      overlappedNos.add(t.no);
      const spot = findSpot(t.seats, placed);
      positions.set(t.no, spot);
      placed.push({ ...spot, seats: t.seats });
    }
  }

  return {
    positions,
    overlappedNos,
    canvasH: canvasHeightFor(placed),
  };
}
