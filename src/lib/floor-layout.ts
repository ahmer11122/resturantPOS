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

/** Room the chairs take around a table, on each side. */
export const CHAIR_REACH = 36;
const MARGIN = 16; // keep chairs off the canvas edge
const SNAP = 10;

const snap = (n: number) => Math.round(n / SNAP) * SNAP;

/** Keep a table (and its chairs) inside the canvas, snapped to a 10px grid. */
export function clampSpot(cx: number, cy: number, seats: number) {
  const { w, h } = tableSize(seats);
  const minX = w / 2 + CHAIR_REACH + MARGIN;
  const minY = h / 2 + CHAIR_REACH + MARGIN;
  return {
    cx: Math.min(FLOOR_W - minX, Math.max(minX, snap(cx))),
    cy: Math.min(FLOOR_H - minY, Math.max(minY, snap(cy))),
  };
}

interface Placed {
  cx: number;
  cy: number;
  seats: number;
}

function overlaps(a: Placed, b: Placed) {
  const sa = tableSize(a.seats);
  const sb = tableSize(b.seats);
  const gap = CHAIR_REACH * 2 + 8;
  return Math.abs(a.cx - b.cx) * 2 < sa.w + sb.w + gap && Math.abs(a.cy - b.cy) * 2 < sa.h + sb.h + gap;
}

/** The first free spot (scanning rows top to bottom, left to right) for a table of this size. */
export function findSpot(seats: number, taken: Placed[]) {
  for (let cy = 100; cy <= FLOOR_H - 80; cy += 20) {
    for (let cx = 120; cx <= FLOOR_W - 100; cx += 20) {
      const spot = clampSpot(cx, cy, seats);
      if (!taken.some((t) => overlaps({ ...spot, seats }, t))) return spot;
    }
  }
  // the floor is full: drop it in the middle and let the manager drag it somewhere
  return clampSpot(FLOOR_W / 2, FLOOR_H / 2, seats);
}
