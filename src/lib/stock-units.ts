export type StandardStockUnit = "kg" | "L" | "pcs";

export const STOCK_UNIT_SCALE: Record<StandardStockUnit, 1000 | 1> = {
  kg: 1000,
  L: 1000,
  pcs: 1,
};

/** Returns integer base-unit scale (`1 kg = 1000 g`, `1 L = 1000 ml`, `1 pcs = 1`). */
export function getBaseScale(unit: string): 1000 | 1 {
  const normalized = unit.trim().toLowerCase();
  if (normalized === "kg" || normalized === "l") {
    return 1000;
  }
  return 1;
}

/** Human-readable base unit label for scaled integer storage. */
export function getBaseUnitLabel(unit: string): string {
  const normalized = unit.trim();
  const lower = normalized.toLowerCase();
  if (lower === "kg") return "g";
  if (lower === "l") return "ml";
  return normalized;
}

function resolveScale(unitOrScale: string | number): number {
  if (typeof unitOrScale === "number") {
    if (!Number.isFinite(unitOrScale) || unitOrScale <= 0) {
      throw new Error(`Invalid stock unit scale: ${unitOrScale}`);
    }
    return unitOrScale;
  }
  return getBaseScale(unitOrScale);
}

/** Converts a display quantity (e.g. 1.25 kg) to deterministic integer base units (1250 g). */
export function toBaseUnits(qty: number, unitOrScale: string | number): number {
  if (!Number.isFinite(qty)) {
    throw new Error(`Invalid stock quantity: ${qty}`);
  }
  return Math.round(qty * resolveScale(unitOrScale));
}

/** Converts integer base units (e.g. 1250 g) back to display quantity (1.25 kg). */
export function fromBaseUnits(baseQty: number, unitOrScale: string | number): number {
  if (!Number.isFinite(baseQty)) {
    throw new Error(`Invalid base stock quantity: ${baseQty}`);
  }
  return baseQty / resolveScale(unitOrScale);
}

/** Formats integer base units cleanly using the display unit. */
export function formatStockQty(baseQty: number, unit: string): string {
  const scale = getBaseScale(unit);
  const display = baseQty / scale;
  const formatted = scale === 1 ? String(Math.round(display)) : Number(display.toFixed(3)).toString();
  return `${formatted} ${unit}`;
}
