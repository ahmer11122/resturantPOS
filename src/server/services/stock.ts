import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { DealPart } from "@/lib/menu-data";
import { skuOf, type Status as StockStatus } from "@/lib/stock-data";
import { formatStockQty, fromBaseUnits, getBaseScale, toBaseUnits } from "@/lib/stock-units";
import type {
  AdjustStockInput,
  CreatePurchaseOrderInput,
  CreateStockItemInput,
  CreateSupplierInput,
  UpdateStockItemInput,
} from "@/lib/validators/stock";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  dishRecipes,
  menuItems,
  notifications,
  purchaseOrders,
  settings,
  staffMembers,
  stockItems,
  stockMovements,
  suppliers,
  type DishRecipeRow,
  type MenuItemRow,
  type OrderLineRow,
  type PurchaseOrderRow,
  type StockItemRow,
  type StockMovementRow,
  type SupplierRow,
} from "@/server/db/schema";
import { nextSequence } from "@/server/db/sequences";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";

export interface SupplierDto {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  deliveryEveryDays: number;
  creditTermsDays: number;
  createdAt: number;
}

export interface StockItemDto {
  id: string;
  branchId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  baseScale: number;
  location: string;
  supplierId: string | null;
  supplierName: string;
  unitCost: number;
  onHandBase: number;
  parLevelBase: number;
  minLevelBase: number;
  maxLevelBase: number;
  reorderQtyBase: number;
  onHand: number;
  parLevel: number;
  minLevel: number;
  maxLevel: number;
  reorderQty: number;
  shelfDays: number;
  perishable: boolean;
  track: boolean;
  expiresAt: number | null;
  expiresInDays: number | null;
  lastCountedAt: number | null;
  updatedAt: number;
  status: StockStatus;
  value: number;
  use7: number[];
  use7Dates: string[];
  dailyAvg: number | null;
  daysLeft: number | null;
  varPct: number | null;
  deliveryEveryDays: number | null;
  unitScaleLocked: boolean;
}

export interface StockMovementDto {
  id: string;
  branchId: string;
  stockItemId: string;
  kind: StockMovementRow["kind"];
  qtyDeltaBase: number;
  qtyDelta: number;
  unit: string;
  unitCost: number;
  refType: string | null;
  refId: string | null;
  reason: string;
  actorId: string | null;
  actorName: string | null;
  createdAt: number;
}

export interface PurchaseOrderLineDto {
  stockItemId: string;
  sku: string;
  name: string;
  unit: string;
  baseScale: number;
  qtyBase: number;
  qty: number;
  receivedQtyBase?: number;
  receivedQty?: number;
  unitCost: number;
  lineTotal: number;
}

export interface ReceivePurchaseOrderLineInput {
  stockItemId: string;
  receivedQty?: number;
  receivedQtyBase?: number;
}

export interface ReceivePurchaseOrderInput {
  lines?: ReceivePurchaseOrderLineInput[];
  batchKey?: string;
}

export interface MenuItemRecipeLineDto {
  id: string;
  menuItemId: string;
  variantId: string | null;
  stockSku: string;
  stockItemId: string | null;
  name: string;
  unit: string;
  baseScale: number;
  unitCost: number;
  onHandBase: number;
  onHand: number;
  qtyBasePerUnit: number;
  qty: number;
  lineCost: number;
}

export interface MenuItemRecipeDto {
  menuItemId: string;
  basePrice: number;
  costPrice: number;
  variants: Array<{ id: string; label: string; price: number }>;
  lines: MenuItemRecipeLineDto[];
  totalRecipeCost: number;
  totalCostByVariant: Record<string, number>;
}

export interface ReplaceRecipeInput {
  variantId?: string | null;
  lines: Array<{ stockSku: string; qty?: number; qtyBasePerUnit?: number }>;
  applyCostToDish?: boolean;
}

export type StockAdjustmentKind = "waste" | "count_adjust" | "return_to_stock" | "purchase";

export interface StockAdjustmentRowDto {
  id: string;
  stockItemId: string;
  sku: string;
  stockName: string;
  unit: string;
  baseScale: number;
  kind: StockAdjustmentKind;
  qtyDeltaBase: number;
  qtyDelta: number;
  unitCost: number;
  valueImpact: number;
  refType: string | null;
  refId: string | null;
  reason: string;
  actorId: string | null;
  actorName: string | null;
  createdAt: number;
  businessDate: string;
}

export interface StockAdjustmentsSummaryDto {
  totalWasteValue: number;
  totalCountVarianceValue: number;
  totalReturnValue: number;
  totalPurchaseValue: number;
  wasteCount: number;
  countAdjustCount: number;
  returnCount: number;
  purchaseCount: number;
}

export interface StockAdjustmentsResponseDto {
  rows: StockAdjustmentRowDto[];
  summary: StockAdjustmentsSummaryDto;
  wasteNeedsReason: boolean;
}

export interface PurchaseOrderDto {
  id: string;
  branchId: string;
  poNo: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseOrderRow["status"];
  lines: PurchaseOrderLineDto[];
  totalAmount: number;
  paidAt: number | null;
  createdAt: number;
  receivedAt: number | null;
}

export interface StockBoardDto {
  items: StockItemDto[];
  suppliers: SupplierDto[];
  purchaseOrders: PurchaseOrderDto[];
  lowStockPct: number;
  summary: {
    totalItems: number;
    totalValue: number;
    lowCount: number;
    outCount: number;
    expiredCount: number;
  };
}

export interface ReconcileMismatchDto {
  stockItemId: string;
  sku: string;
  name: string;
  onHandBase: number;
  ledgerSumBase: number;
  driftBase: number;
}

export interface ReconcileReportDto {
  ok: boolean;
  checkedCount: number;
  repairedCount: number;
  mismatches: ReconcileMismatchDto[];
}

export interface DeductLineEvent {
  line: Pick<OrderLineRow, "id" | "menuItemId" | "variantId" | "name">;
  qty: number;
  roundNo: number;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const KARACHI_TZ = "Asia/Karachi";

interface BranchStockConfig {
  lowStockPct: number;
  dayClosesAt: string;
}

interface StockItemAnalytics {
  use7: number[];
  use7Dates: string[];
  dailyAvg: number | null;
  daysLeft: number | null;
  varPct: number | null;
  deliveryEveryDays: number | null;
  unitScaleLocked: boolean;
}

function getBranchStockConfig(tx: PosDbOrTx, branchId: string): BranchStockConfig {
  const row = tx
    .select({ dayClosesAt: settings.dayClosesAt, prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = parseJsonObject(row?.prefsJson);
  const rawPct =
    typeof prefs.lowStockPct === "number" && Number.isFinite(prefs.lowStockPct)
      ? prefs.lowStockPct
      : 20;
  return {
    lowStockPct: Math.min(100, Math.max(0, rawPct)),
    dayClosesAt: row?.dayClosesAt || "04:00",
  };
}

function buildLast7BusinessDates(now: number, dayClosesAt: string): string[] {
  const today = getBusinessDate(now, dayClosesAt, KARACHI_TZ);
  const [year, month, day] = today.split("-").map(Number);
  const dates: string[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(year, month - 1, day - offset));
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    dates.push(`${y}-${m}-${d}`);
  }
  return dates;
}

function roundDisplayQty(val: number, scale: number): number {
  return scale === 1 ? Math.round(val) : Number(val.toFixed(3));
}

function computeStatus(
  row: StockItemRow,
  now: number,
  lowStockPct = 20,
): { status: StockStatus; expiresInDays: number | null } {
  const expiresInDays =
    row.expiresAt != null ? Math.ceil((row.expiresAt - now) / 86_400_000) : null;

  if (row.onHandBase <= 0) {
    return { status: "out", expiresInDays };
  }
  if (expiresInDays !== null && expiresInDays <= 0) {
    return { status: "expired", expiresInDays };
  }
  if (row.minLevelBase > 0 && row.onHandBase <= row.minLevelBase) {
    return { status: "low", expiresInDays };
  }
  if (
    row.parLevelBase > 0 &&
    lowStockPct > 0 &&
    row.onHandBase <= Math.round(row.parLevelBase * (lowStockPct / 100))
  ) {
    return { status: "low", expiresInDays };
  }
  if (row.parLevelBase > 0 && row.onHandBase > Math.round(row.parLevelBase * 1.15)) {
    return { status: "over", expiresInDays };
  }
  return { status: "ok", expiresInDays };
}

function computeAnalyticsForItems(
  tx: PosDbOrTx,
  branchId: string,
  itemRows: StockItemRow[],
  supplierDeliveryDays: Map<string, number>,
  cfg: BranchStockConfig,
  now: number,
): Map<string, StockItemAnalytics> {
  const result = new Map<string, StockItemAnalytics>();
  const use7Dates = buildLast7BusinessDates(now, cfg.dayClosesAt);
  if (itemRows.length === 0) return result;

  const dateIndex = new Map<string, number>(use7Dates.map((d, i) => [d, i]));
  const itemIds = itemRows.map((r) => r.id);
  const sinceMs = now - 9 * 86_400_000;

  // Real 7-day consumption strictly from sale_deduct movements bucketed by Asia/Karachi business date
  const saleRows = tx
    .select({
      stockItemId: stockMovements.stockItemId,
      qtyDeltaBase: stockMovements.qtyDeltaBase,
      createdAt: stockMovements.createdAt,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.branchId, branchId),
        eq(stockMovements.kind, "sale_deduct"),
        inArray(stockMovements.stockItemId, itemIds),
        gte(stockMovements.createdAt, sinceMs),
      ),
    )
    .all();

  const use7BaseByItem = new Map<string, number[]>();
  for (const mv of saleRows) {
    const bDate = getBusinessDate(mv.createdAt, cfg.dayClosesAt, KARACHI_TZ);
    const idx = dateIndex.get(bDate);
    if (idx === undefined) continue;
    let buckets = use7BaseByItem.get(mv.stockItemId);
    if (!buckets) {
      buckets = [0, 0, 0, 0, 0, 0, 0];
      use7BaseByItem.set(mv.stockItemId, buckets);
    }
    buckets[idx] += Math.abs(mv.qtyDeltaBase);
  }

  // Real variance % from latest count_adjust movement vs ledger balance immediately before that count
  const countRows = tx
    .select({
      stockItemId: stockMovements.stockItemId,
      qtyDeltaBase: stockMovements.qtyDeltaBase,
      createdAt: stockMovements.createdAt,
      rowid: sql<number>`rowid`,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.branchId, branchId),
        eq(stockMovements.kind, "count_adjust"),
        inArray(stockMovements.stockItemId, itemIds),
      ),
    )
    .orderBy(desc(stockMovements.createdAt), desc(sql`rowid`))
    .all();

  const varPctByItem = new Map<string, number | null>();
  for (const c of countRows) {
    if (varPctByItem.has(c.stockItemId)) continue;
    const before = tx
      .select({ sumBase: sql<number>`COALESCE(SUM(${stockMovements.qtyDeltaBase}), 0)` })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.stockItemId, c.stockItemId),
          sql`(${stockMovements.createdAt} < ${c.createdAt} OR (${stockMovements.createdAt} = ${c.createdAt} AND rowid < ${c.rowid}))`,
        ),
      )
      .get();
    const expectedBeforeBase = Number(before?.sumBase ?? 0);
    if (expectedBeforeBase > 0) {
      varPctByItem.set(
        c.stockItemId,
        Number(((c.qtyDeltaBase / expectedBeforeBase) * 100).toFixed(1)),
      );
    } else if (c.qtyDeltaBase === 0) {
      varPctByItem.set(c.stockItemId, 0);
    } else {
      varPctByItem.set(c.stockItemId, null);
    }
  }

  // Determine which items have movements or recipes referencing them (unit scale locked)
  const movedRows = tx
    .select({ stockItemId: stockMovements.stockItemId })
    .from(stockMovements)
    .where(and(eq(stockMovements.branchId, branchId), inArray(stockMovements.stockItemId, itemIds)))
    .groupBy(stockMovements.stockItemId)
    .all();
  const movedIds = new Set(movedRows.map((r) => r.stockItemId));

  const skus = [...new Set(itemRows.map((r) => r.sku))];
  const recipeRows = skus.length
    ? tx
        .select({ stockSku: dishRecipes.stockSku })
        .from(dishRecipes)
        .where(inArray(dishRecipes.stockSku, skus))
        .groupBy(dishRecipes.stockSku)
        .all()
    : [];
  const recipeSkus = new Set(recipeRows.map((r) => r.stockSku));

  for (const row of itemRows) {
    const baseBuckets = use7BaseByItem.get(row.id) ?? [0, 0, 0, 0, 0, 0, 0];
    const use7 = baseBuckets.map((b) => roundDisplayQty(fromBaseUnits(b, row.baseScale), row.baseScale));
    const total7Base = baseBuckets.reduce((a, b) => a + b, 0);
    const total7Display = fromBaseUnits(total7Base, row.baseScale);
    const dailyAvg = total7Base > 0 ? total7Display / 7 : null;
    const onHand = fromBaseUnits(row.onHandBase, row.baseScale);
    const daysLeft = dailyAvg !== null && dailyAvg > 0 ? Math.max(0, onHand) / dailyAvg : null;
    const deliveryEveryDays = row.supplierId
      ? (supplierDeliveryDays.get(row.supplierId) ?? null)
      : null;

    result.set(row.id, {
      use7,
      use7Dates,
      dailyAvg,
      daysLeft,
      varPct: varPctByItem.has(row.id) ? (varPctByItem.get(row.id) ?? null) : null,
      deliveryEveryDays,
      unitScaleLocked: movedIds.has(row.id) || recipeSkus.has(row.sku),
    });
  }

  return result;
}

export function toSupplierDto(row: SupplierRow): SupplierDto {
  return {
    id: row.id,
    branchId: row.branchId,
    name: row.name,
    phone: row.phone,
    deliveryEveryDays: row.deliveryEveryDays,
    creditTermsDays: row.creditTermsDays,
    createdAt: row.createdAt,
  };
}

export function toStockItemDto(
  row: StockItemRow,
  supplierNames: Map<string, string>,
  now = Date.now(),
  opts: { lowStockPct?: number; analytics?: StockItemAnalytics } = {},
): StockItemDto {
  const onHand = fromBaseUnits(row.onHandBase, row.baseScale);
  const parLevel = fromBaseUnits(row.parLevelBase, row.baseScale);
  const minLevel = fromBaseUnits(row.minLevelBase, row.baseScale);
  const maxLevel = fromBaseUnits(row.maxLevelBase, row.baseScale);
  const reorderQty = fromBaseUnits(row.reorderQtyBase, row.baseScale);
  const { status, expiresInDays } = computeStatus(row, now, opts.lowStockPct ?? 20);
  const value = Math.max(0, Math.round(onHand * row.unitCost));
  const analytics = opts.analytics ?? {
    use7: [0, 0, 0, 0, 0, 0, 0],
    use7Dates: [],
    dailyAvg: null,
    daysLeft: null,
    varPct: null,
    deliveryEveryDays: null,
    unitScaleLocked: false,
  };

  return {
    id: row.id,
    branchId: row.branchId,
    sku: row.sku,
    name: row.name,
    category: row.category,
    unit: row.unit,
    baseScale: row.baseScale,
    location: row.location,
    supplierId: row.supplierId,
    supplierName: row.supplierId ? (supplierNames.get(row.supplierId) ?? "Supplier") : "Unassigned",
    unitCost: row.unitCost,
    onHandBase: row.onHandBase,
    parLevelBase: row.parLevelBase,
    minLevelBase: row.minLevelBase,
    maxLevelBase: row.maxLevelBase,
    reorderQtyBase: row.reorderQtyBase,
    onHand,
    parLevel,
    minLevel,
    maxLevel,
    reorderQty,
    shelfDays: row.shelfDays,
    perishable: row.perishable === 1,
    track: row.track === 1,
    expiresAt: row.expiresAt,
    expiresInDays,
    lastCountedAt: row.lastCountedAt,
    updatedAt: row.updatedAt,
    status,
    value,
    use7: analytics.use7,
    use7Dates: analytics.use7Dates,
    dailyAvg: analytics.dailyAvg,
    daysLeft: analytics.daysLeft,
    varPct: analytics.varPct,
    deliveryEveryDays: analytics.deliveryEveryDays,
    unitScaleLocked: analytics.unitScaleLocked,
  };
}

function toPurchaseOrderDto(row: PurchaseOrderRow, supplierNames: Map<string, string>): PurchaseOrderDto {
  const rawLines = parseJsonArray<PurchaseOrderLineDto>(row.linesJson);
  const lines = rawLines.map((line) => {
    const receivedQtyBase =
      typeof line.receivedQtyBase === "number" && Number.isFinite(line.receivedQtyBase)
        ? Math.max(0, Math.min(line.qtyBase, Math.round(line.receivedQtyBase)))
        : row.status === "received"
          ? line.qtyBase
          : 0;
    return {
      ...line,
      receivedQtyBase,
      receivedQty: fromBaseUnits(receivedQtyBase, line.baseScale || 1),
    };
  });

  return {
    id: row.id,
    branchId: row.branchId,
    poNo: row.poNo,
    supplierId: row.supplierId,
    supplierName: supplierNames.get(row.supplierId) ?? "Supplier",
    status: row.status,
    lines,
    totalAmount: row.totalAmount,
    paidAt: row.paidAt,
    createdAt: row.createdAt,
    receivedAt: row.receivedAt,
  };
}

function loadSupplierNameMap(tx: PosDbOrTx, branchId: string): Map<string, string> {
  const rows = tx
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.branchId, branchId))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Auto-86: when `prefs.trackStock !== false && prefs.auto86 === true`, marks active menu items
 * whose `dish_recipes` reference any tracked stock item now at `onHandBase <= 0` as `soldOut = 1`,
 * writes `audit_logs(kind='menu_auto_86')`, and inserts a persistent deduplicated notification.
 *
 * Returns the list of newly sold-out `menuItemId`s so API callers can publish `menu.updated` AFTER commit.
 */
export function enforceAuto86ForStockItemsTx(
  tx: PosTx,
  branchId: string,
  stockItemIds: readonly string[],
  actorId: string | null = null,
): string[] {
  const uniqueIds = [...new Set(stockItemIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const settingsRow = tx
    .select({ prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = parseJsonObject(settingsRow?.prefsJson);
  if (prefs.trackStock === false || prefs.auto86 !== true) return [];

  const depletedRows = tx
    .select()
    .from(stockItems)
    .where(
      and(
        eq(stockItems.branchId, branchId),
        eq(stockItems.track, 1),
        inArray(stockItems.id, uniqueIds),
        lte(stockItems.onHandBase, 0),
      ),
    )
    .all();
  if (depletedRows.length === 0) return [];

  const depletedBySku = new Map<string, StockItemRow>(depletedRows.map((s) => [s.sku, s]));
  const recipeRows = tx
    .select()
    .from(dishRecipes)
    .where(inArray(dishRecipes.stockSku, [...depletedBySku.keys()]))
    .all();
  if (recipeRows.length === 0) return [];

  const causeByMenuItemId = new Map<string, StockItemRow>();
  for (const r of recipeRows) {
    if (!causeByMenuItemId.has(r.menuItemId)) {
      const depleted = depletedBySku.get(r.stockSku);
      if (depleted) causeByMenuItemId.set(r.menuItemId, depleted);
    }
  }
  const candidateMenuIds = [...causeByMenuItemId.keys()];
  if (candidateMenuIds.length === 0) return [];

  const activeItems = tx
    .select()
    .from(menuItems)
    .where(
      and(
        inArray(menuItems.id, candidateMenuIds),
        isNull(menuItems.deletedAt),
        eq(menuItems.soldOut, 0),
      ),
    )
    .all();
  if (activeItems.length === 0) return [];

  const now = Date.now();
  const soldOutIds: string[] = [];

  for (const item of activeItems) {
    const cause = causeByMenuItemId.get(item.id);
    if (!cause) continue;

    tx.update(menuItems)
      .set({ soldOut: 1, updatedAt: now })
      .where(eq(menuItems.id, item.id))
      .run();

    writeAuditLog(tx, {
      branchId,
      actorId,
      kind: "menu_auto_86",
      entityType: "menu_item",
      entityId: item.id,
      summary: `Auto-86: "${item.name}" marked sold out (${cause.name} out of stock)`,
      meta: {
        stockItemId: cause.id,
        stockSku: cause.sku,
        stockName: cause.name,
        onHandBase: cause.onHandBase,
      },
    });

    tx.insert(notifications)
      .values({
        id: newId(),
        branchId,
        kind: "menu_auto_86",
        severity: "warn",
        title: `${item.name} marked sold out`,
        body: `${cause.name} (${cause.sku}) reached zero on hand.`,
        href: "/menu",
        entityType: "menu_item",
        entityId: item.id,
        dedupKey: `auto_86:${item.id}`,
        targetRolesJson: JSON.stringify(["manager", "cashier", "waiter", "kitchen-lead"]),
        createdAt: now,
      })
      .onConflictDoNothing()
      .run();

    soldOutIds.push(item.id);
  }

  return soldOutIds;
}

/**
 * Sell-when-zero check for Wave 4b (`orders.ts`):
 * When `prefs.trackStock !== false && prefs.sellWhenOut === false`, aggregates recipe requirements
 * across all requested lines (expanding deals & honoring variant-specific recipes) and throws
 * `409 INSUFFICIENT_STOCK` naming the dish and ingredient if any tracked ingredient would fall short.
 */
export function assertStockAvailableForOrderLinesTx(
  tx: PosTx,
  branchId: string,
  lines: Array<{ menuItemId: string | null; variantId?: string | null; qty: number; name?: string }>,
): void {
  if (lines.length === 0) return;

  const settingsRow = tx
    .select({ prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = parseJsonObject(settingsRow?.prefsJson);
  if (prefs.trackStock === false || prefs.sellWhenOut !== false) return;

  const primaryMenuIds = [
    ...new Set(lines.filter((l) => l.qty > 0 && l.menuItemId).map((l) => l.menuItemId!)),
  ];
  if (primaryMenuIds.length === 0) return;

  const primaryMenuRows = tx
    .select()
    .from(menuItems)
    .where(inArray(menuItems.id, primaryMenuIds))
    .all();
  const menuMap = new Map<string, MenuItemRow>(primaryMenuRows.map((m) => [m.id, m]));

  interface ExpandedReq {
    dishName: string;
    menuItemId: string;
    variantId: string | null;
    unitQty: number;
  }

  const expanded: ExpandedReq[] = [];
  const recipeMenuIds = new Set<string>();

  for (const line of lines) {
    if (line.qty <= 0 || !line.menuItemId) continue;
    const menuItem = menuMap.get(line.menuItemId);
    const dishName = line.name?.trim() || menuItem?.name || line.menuItemId;
    const dealParts =
      menuItem && menuItem.isDeal === 1 ? parseJsonArray<DealPart>(menuItem.dealPartsJson) : [];

    if (dealParts.length > 0) {
      for (const part of dealParts) {
        if (part.qty <= 0) continue;
        recipeMenuIds.add(part.itemId);
        expanded.push({
          dishName,
          menuItemId: part.itemId,
          variantId: part.variantId ?? null,
          unitQty: line.qty * part.qty,
        });
      }
    } else {
      recipeMenuIds.add(line.menuItemId);
      expanded.push({
        dishName,
        menuItemId: line.menuItemId,
        variantId: line.variantId ?? null,
        unitQty: line.qty,
      });
    }
  }

  if (recipeMenuIds.size === 0) return;

  const allRecipes = tx
    .select()
    .from(dishRecipes)
    .where(inArray(dishRecipes.menuItemId, [...recipeMenuIds]))
    .all();
  if (allRecipes.length === 0) return;

  const recipesByMenu = new Map<string, DishRecipeRow[]>();
  const neededSkus = new Set<string>();
  for (const r of allRecipes) {
    neededSkus.add(r.stockSku);
    const bucket = recipesByMenu.get(r.menuItemId);
    if (bucket) bucket.push(r);
    else recipesByMenu.set(r.menuItemId, [r]);
  }

  const stockRows = tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.branchId, branchId), inArray(stockItems.sku, [...neededSkus])))
    .all();
  const stockBySku = new Map<string, StockItemRow>(stockRows.map((s) => [s.sku, s]));

  const requiredByStockId = new Map<
    string,
    { stock: StockItemRow; requiredBase: number; dishNames: Set<string>; menuItemId: string }
  >();

  for (const part of expanded) {
    const candidates = recipesByMenu.get(part.menuItemId);
    if (!candidates || candidates.length === 0) continue;

    const variantSpecific = part.variantId
      ? candidates.filter((r) => r.variantId === part.variantId)
      : [];
    const activeRecipes =
      variantSpecific.length > 0 ? variantSpecific : candidates.filter((r) => r.variantId === null);

    for (const recipe of activeRecipes) {
      const stockItem = stockBySku.get(recipe.stockSku);
      if (!stockItem || stockItem.track !== 1) continue;

      const qtyBase = Math.round(recipe.qtyBasePerUnit * part.unitQty);
      if (qtyBase <= 0) continue;

      const existing = requiredByStockId.get(stockItem.id);
      if (existing) {
        existing.requiredBase += qtyBase;
        existing.dishNames.add(part.dishName);
      } else {
        requiredByStockId.set(stockItem.id, {
          stock: stockItem,
          requiredBase: qtyBase,
          dishNames: new Set([part.dishName]),
          menuItemId: part.menuItemId,
        });
      }
    }
  }

  for (const entry of requiredByStockId.values()) {
    if (entry.requiredBase > entry.stock.onHandBase) {
      const dishList = [...entry.dishNames].join(", ");
      const needLabel = formatStockQty(entry.requiredBase, entry.stock.unit);
      const availLabel = formatStockQty(Math.max(0, entry.stock.onHandBase), entry.stock.unit);
      throw new ApiError(
        409,
        "INSUFFICIENT_STOCK",
        `Insufficient stock for ${dishList}: needs ${needLabel} of ${entry.stock.name}, only ${availLabel} available.`,
        {
          menuItemId: entry.menuItemId,
          dishes: [...entry.dishNames],
          stockItemId: entry.stock.id,
          stockSku: entry.stock.sku,
          stockName: entry.stock.name,
          requiredBase: entry.requiredBase,
          availableBase: entry.stock.onHandBase,
        },
      );
    }
  }
}

/**
 * Contract #7 — Atomic Recipe Stock Deduction (`deductStockForEvent`).
 *
 * - Runs 100% synchronously inside the caller's `better-sqlite3` transaction.
 * - Honors `settings.deduct_on` ("sent" | "paid") and `prefs.trackStock`.
 * - Uses event-unique `ref_id = "order_line:<lineId>:r<roundNo>:p<partIdx>"` backed by
 *   partial unique index `uq_stock_move_ref`.
 * - CRITICAL DOUBLE-DEDUCT GUARD: decrements `stock_items.on_hand_base` ONLY when
 *   `INSERT INTO stock_movements ... ON CONFLICT DO NOTHING` returns `changes > 0`!
 */
export function deductStockForEvent(
  tx: PosTx,
  opts: {
    branchId: string;
    actorId: string | null;
    trigger: "sent" | "paid";
    items: readonly DeductLineEvent[];
  },
): {
  movementsInserted: number;
  deductedItems: Array<{ stockItemId: string; sku: string; qtyBase: number }>;
  auto86MenuItemIds: string[];
} {
  if (opts.items.length === 0) {
    return { movementsInserted: 0, deductedItems: [], auto86MenuItemIds: [] };
  }

  const settingsRow = tx
    .select()
    .from(settings)
    .where(eq(settings.branchId, opts.branchId))
    .get();
  if (!settingsRow || settingsRow.deductOn !== opts.trigger) {
    return { movementsInserted: 0, deductedItems: [], auto86MenuItemIds: [] };
  }

  const prefs = parseJsonObject(settingsRow.prefsJson);
  if (prefs.trackStock === false) {
    return { movementsInserted: 0, deductedItems: [], auto86MenuItemIds: [] };
  }

  const primaryMenuIds = [
    ...new Set(
      opts.items
        .filter((e) => e.qty > 0 && e.line.menuItemId)
        .map((e) => e.line.menuItemId!),
    ),
  ];
  if (primaryMenuIds.length === 0) {
    return { movementsInserted: 0, deductedItems: [], auto86MenuItemIds: [] };
  }

  const primaryMenuRows = tx
    .select()
    .from(menuItems)
    .where(inArray(menuItems.id, primaryMenuIds))
    .all();
  const menuMap = new Map<string, MenuItemRow>(primaryMenuRows.map((m) => [m.id, m]));

  // Expand deals into component parts so each deal component gets its own deterministic partIdx
  interface ExpandedPart {
    line: DeductLineEvent["line"];
    roundNo: number;
    partIdx: number;
    menuItemId: string;
    variantId: string | null;
    unitQty: number;
  }

  const expanded: ExpandedPart[] = [];
  const recipeMenuIds = new Set<string>();

  for (const ev of opts.items) {
    if (ev.qty <= 0 || !ev.line.menuItemId) continue;
    const menuItem = menuMap.get(ev.line.menuItemId);
    const dealParts =
      menuItem && menuItem.isDeal === 1 ? parseJsonArray<DealPart>(menuItem.dealPartsJson) : [];

    if (dealParts.length > 0) {
      dealParts.forEach((part, idx) => {
        if (part.qty <= 0) return;
        recipeMenuIds.add(part.itemId);
        expanded.push({
          line: ev.line,
          roundNo: ev.roundNo,
          partIdx: idx,
          menuItemId: part.itemId,
          variantId: part.variantId ?? null,
          unitQty: ev.qty * part.qty,
        });
      });
    } else {
      recipeMenuIds.add(ev.line.menuItemId);
      expanded.push({
        line: ev.line,
        roundNo: ev.roundNo,
        partIdx: 0,
        menuItemId: ev.line.menuItemId,
        variantId: ev.line.variantId ?? null,
        unitQty: ev.qty,
      });
    }
  }

  if (recipeMenuIds.size === 0) {
    return { movementsInserted: 0, deductedItems: [], auto86MenuItemIds: [] };
  }

  const allRecipes = tx
    .select()
    .from(dishRecipes)
    .where(inArray(dishRecipes.menuItemId, [...recipeMenuIds]))
    .all();

  if (allRecipes.length === 0) {
    return { movementsInserted: 0, deductedItems: [], auto86MenuItemIds: [] };
  }

  const recipesByMenu = new Map<string, DishRecipeRow[]>();
  const neededSkus = new Set<string>();
  for (const r of allRecipes) {
    neededSkus.add(r.stockSku);
    const bucket = recipesByMenu.get(r.menuItemId);
    if (bucket) bucket.push(r);
    else recipesByMenu.set(r.menuItemId, [r]);
  }

  const stockRows = tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.branchId, opts.branchId), inArray(stockItems.sku, [...neededSkus])))
    .all();
  const stockBySku = new Map<string, StockItemRow>(stockRows.map((s) => [s.sku, s]));

  const now = Date.now();
  let movementsInserted = 0;
  const deductedItems: Array<{ stockItemId: string; sku: string; qtyBase: number }> = [];

  for (const part of expanded) {
    const candidates = recipesByMenu.get(part.menuItemId);
    if (!candidates || candidates.length === 0) continue;

    // Prefer variant-specific recipe rows when defined for this variant; otherwise fall back to base (variantId === null)
    const variantSpecific = part.variantId
      ? candidates.filter((r) => r.variantId === part.variantId)
      : [];
    const activeRecipes =
      variantSpecific.length > 0 ? variantSpecific : candidates.filter((r) => r.variantId === null);

    for (const recipe of activeRecipes) {
      const stockItem = stockBySku.get(recipe.stockSku);
      if (!stockItem || stockItem.track !== 1) continue;

      const qtyBase = Math.round(recipe.qtyBasePerUnit * part.unitQty);
      if (qtyBase <= 0) continue;

      const refId = `order_line:${part.line.id}:r${part.roundNo}:p${part.partIdx}`;

      const ins = tx
        .insert(stockMovements)
        .values({
          id: newId(),
          branchId: opts.branchId,
          stockItemId: stockItem.id,
          kind: "sale_deduct",
          qtyDeltaBase: -qtyBase,
          unitCost: stockItem.unitCost,
          refType: "order_line",
          refId,
          reason: `Sale deduction: ${part.line.name} (${opts.trigger === "paid" ? "paid" : `round ${part.roundNo}`})`,
          actorId: opts.actorId,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();

      // CRITICAL DOUBLE-DEDUCT GUARD: never update on_hand_base unless ins.changes > 0
      if (ins.changes > 0) {
        tx.update(stockItems)
          .set({
            onHandBase: sql`${stockItems.onHandBase} - ${qtyBase}`,
            updatedAt: now,
          })
          .where(eq(stockItems.id, stockItem.id))
          .run();
        movementsInserted += 1;
        deductedItems.push({ stockItemId: stockItem.id, sku: stockItem.sku, qtyBase });
      }
    }
  }

  const auto86MenuItemIds =
    deductedItems.length > 0
      ? enforceAuto86ForStockItemsTx(
          tx,
          opts.branchId,
          deductedItems.map((d) => d.stockItemId),
          opts.actorId,
        )
      : [];

  return { movementsInserted, deductedItems, auto86MenuItemIds };
}

/* ------------------------------------------------------------ Stock CRUD & Ledger */

export function listSuppliers(db: PosDb, branchId: string): SupplierDto[] {
  return db
    .select()
    .from(suppliers)
    .where(eq(suppliers.branchId, branchId))
    .orderBy(asc(suppliers.name))
    .all()
    .map(toSupplierDto);
}

export function createSupplier(
  db: PosDb,
  auth: AuthContext,
  input: CreateSupplierInput,
): SupplierDto {
  return db.transaction((tx) => {
    const id = newId();
    const now = Date.now();
    tx.insert(suppliers)
      .values({
        id,
        branchId: auth.branchId,
        name: input.name,
        phone: input.phone,
        deliveryEveryDays: input.deliveryEveryDays,
        creditTermsDays: input.creditTermsDays,
        createdAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "supplier_created",
      entityType: "supplier",
      entityId: id,
      summary: `Created supplier "${input.name}"`,
    });

    const row = tx.select().from(suppliers).where(eq(suppliers.id, id)).get()!;
    return toSupplierDto(row);
  });
}

export function listStockBoard(db: PosDb, branchId: string): StockBoardDto {
  const now = Date.now();
  const cfg = getBranchStockConfig(db, branchId);
  const supRows = db
    .select()
    .from(suppliers)
    .where(eq(suppliers.branchId, branchId))
    .orderBy(asc(suppliers.name))
    .all();
  const supplierNames = new Map(supRows.map((s) => [s.id, s.name]));
  const supplierDeliveryDays = new Map(supRows.map((s) => [s.id, s.deliveryEveryDays]));

  const itemRows = db
    .select()
    .from(stockItems)
    .where(eq(stockItems.branchId, branchId))
    .orderBy(asc(stockItems.sku))
    .all();
  const analyticsByItem = computeAnalyticsForItems(
    db,
    branchId,
    itemRows,
    supplierDeliveryDays,
    cfg,
    now,
  );
  const items = itemRows.map((row) =>
    toStockItemDto(row, supplierNames, now, {
      lowStockPct: cfg.lowStockPct,
      analytics: analyticsByItem.get(row.id),
    }),
  );

  const poRows = db
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.branchId, branchId))
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(50)
    .all();

  return {
    items,
    suppliers: supRows.map(toSupplierDto),
    purchaseOrders: poRows.map((p) => toPurchaseOrderDto(p, supplierNames)),
    lowStockPct: cfg.lowStockPct,
    summary: {
      totalItems: items.length,
      totalValue: items.reduce((acc, i) => acc + i.value, 0),
      lowCount: items.filter((i) => i.status === "low").length,
      outCount: items.filter((i) => i.status === "out").length,
      expiredCount: items.filter((i) => i.status === "expired").length,
    },
  };
}

export function getStockItemDetail(
  db: PosDb,
  branchId: string,
  itemId: string,
): { item: StockItemDto; movements: StockMovementDto[] } {
  const row = db
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.id, itemId), eq(stockItems.branchId, branchId)))
    .get();
  if (!row) {
    throw new ApiError(404, "STOCK_ITEM_NOT_FOUND", `Stock item "${itemId}" not found`);
  }

  const now = Date.now();
  const cfg = getBranchStockConfig(db, branchId);
  const supRows = db
    .select({ id: suppliers.id, name: suppliers.name, deliveryEveryDays: suppliers.deliveryEveryDays })
    .from(suppliers)
    .where(eq(suppliers.branchId, branchId))
    .all();
  const supplierNames = new Map(supRows.map((s) => [s.id, s.name]));
  const supplierDeliveryDays = new Map(supRows.map((s) => [s.id, s.deliveryEveryDays]));
  const analyticsByItem = computeAnalyticsForItems(
    db,
    branchId,
    [row],
    supplierDeliveryDays,
    cfg,
    now,
  );
  const moveRows = db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.stockItemId, itemId))
    .orderBy(desc(stockMovements.createdAt))
    .limit(50)
    .all();

  const actorIds = [...new Set(moveRows.map((m) => m.actorId).filter((id): id is string => Boolean(id)))];
  const actorRows = actorIds.length
    ? db
        .select({ id: staffMembers.id, name: staffMembers.name })
        .from(staffMembers)
        .where(inArray(staffMembers.id, actorIds))
        .all()
    : [];
  const actorNames = new Map(actorRows.map((a) => [a.id, a.name]));

  return {
    item: toStockItemDto(row, supplierNames, now, {
      lowStockPct: cfg.lowStockPct,
      analytics: analyticsByItem.get(row.id),
    }),
    movements: moveRows.map((m) => ({
      id: m.id,
      branchId: m.branchId,
      stockItemId: m.stockItemId,
      kind: m.kind,
      qtyDeltaBase: m.qtyDeltaBase,
      qtyDelta: fromBaseUnits(m.qtyDeltaBase, row.baseScale),
      unit: row.unit,
      unitCost: m.unitCost,
      refType: m.refType,
      refId: m.refId,
      reason: m.reason,
      actorId: m.actorId,
      actorName: m.actorId ? (actorNames.get(m.actorId) ?? null) : null,
      createdAt: m.createdAt,
    })),
  };
}

export function createStockItem(
  db: PosDb,
  auth: AuthContext,
  input: CreateStockItemInput,
): StockItemDto {
  return db.transaction((tx) => {
    const now = Date.now();
    const scale = getBaseScale(input.unit);
    const id = newId();

    let resolvedSupplierId: string | null = null;
    if (input.supplierId) {
      const sup = tx
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.branchId, auth.branchId)))
        .get();
      if (!sup) {
        throw new ApiError(404, "SUPPLIER_NOT_FOUND", `Supplier "${input.supplierId}" not found`);
      }
      resolvedSupplierId = sup.id;
    }

    const sku = input.sku ?? skuOf(nextSequence(tx, `sku:${auth.branchId}`));
    const existingSku = tx
      .select({ id: stockItems.id })
      .from(stockItems)
      .where(and(eq(stockItems.branchId, auth.branchId), eq(stockItems.sku, sku)))
      .get();
    if (existingSku) {
      throw new ApiError(409, "DUPLICATE_SKU", `Stock SKU "${sku}" already exists in this branch`);
    }

    const openingBase =
      input.openingQtyBase !== undefined
        ? input.openingQtyBase
        : input.openingQty !== undefined
          ? toBaseUnits(input.openingQty, scale)
          : 0;
    const minLevelBase = input.minLevel !== undefined ? toBaseUnits(input.minLevel, scale) : 0;
    const reorderQtyBase = input.reorderQty !== undefined ? toBaseUnits(input.reorderQty, scale) : 0;
    const maxLevelBase =
      input.maxLevel !== undefined
        ? toBaseUnits(input.maxLevel, scale)
        : Math.max(reorderQtyBase, minLevelBase) * 2;
    const parLevelBase =
      input.parLevel !== undefined ? toBaseUnits(input.parLevel, scale) : maxLevelBase;

    const expiresAt =
      input.track && input.shelfDays > 0 && openingBase > 0
        ? now + input.shelfDays * 86_400_000
        : null;

    tx.insert(stockItems)
      .values({
        id,
        branchId: auth.branchId,
        sku,
        name: input.name,
        category: input.category,
        unit: input.unit,
        baseScale: scale,
        location: input.location,
        supplierId: resolvedSupplierId,
        unitCost: input.unitCost,
        onHandBase: 0,
        parLevelBase,
        minLevelBase,
        maxLevelBase,
        reorderQtyBase,
        shelfDays: input.shelfDays,
        perishable: input.perishable ? 1 : 0,
        track: input.track ? 1 : 0,
        expiresAt,
        lastCountedAt: null,
        updatedAt: now,
      })
      .run();

    if (openingBase > 0) {
      const ins = tx
        .insert(stockMovements)
        .values({
          id: newId(),
          branchId: auth.branchId,
          stockItemId: id,
          kind: "purchase",
          qtyDeltaBase: openingBase,
          unitCost: input.unitCost,
          refType: "opening",
          refId: `opening:${id}`,
          reason: "Opening stock balance",
          actorId: auth.member.id,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();

      if (ins.changes > 0) {
        tx.update(stockItems)
          .set({
            onHandBase: sql`${stockItems.onHandBase} + ${openingBase}`,
            updatedAt: now,
          })
          .where(eq(stockItems.id, id))
          .run();
      }
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "stock_item_created",
      entityType: "stock_item",
      entityId: id,
      summary: `Created stock item ${sku} "${input.name}"`,
      meta: { sku, unit: input.unit, openingBase },
    });

    const row = tx.select().from(stockItems).where(eq(stockItems.id, id)).get()!;
    const cfg = getBranchStockConfig(tx, auth.branchId);
    return toStockItemDto(row, loadSupplierNameMap(tx, auth.branchId), now, {
      lowStockPct: cfg.lowStockPct,
    });
  });
}

export function updateStockItem(
  db: PosDb,
  auth: AuthContext,
  itemId: string,
  input: UpdateStockItemInput,
): StockItemDto {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(stockItems)
      .where(and(eq(stockItems.id, itemId), eq(stockItems.branchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "STOCK_ITEM_NOT_FOUND", `Stock item "${itemId}" not found`);
    }

    let supplierId = existing.supplierId;
    if (input.supplierId !== undefined) {
      if (input.supplierId === null) {
        supplierId = null;
      } else {
        const sup = tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.branchId, auth.branchId)))
          .get();
        if (!sup) {
          throw new ApiError(404, "SUPPLIER_NOT_FOUND", `Supplier "${input.supplierId}" not found`);
        }
        supplierId = sup.id;
      }
    }

    const now = Date.now();
    const nextUnit = input.unit ?? existing.unit;
    const nextScale = getBaseScale(nextUnit);
    if (nextScale !== existing.baseScale) {
      const hasMovement = tx
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(eq(stockMovements.stockItemId, existing.id))
        .get();
      const hasRecipe = tx
        .select({ id: dishRecipes.id })
        .from(dishRecipes)
        .where(eq(dishRecipes.stockSku, existing.sku))
        .get();
      if (hasMovement || hasRecipe) {
        throw new ApiError(
          409,
          "UNIT_SCALE_LOCKED",
          `Cannot change unit from "${existing.unit}" to "${nextUnit}" because stock movements or dish recipes already reference this item.`,
        );
      }
    }

    const rescaleExisting = (baseQty: number) =>
      nextScale === existing.baseScale
        ? baseQty
        : toBaseUnits(fromBaseUnits(baseQty, existing.baseScale), nextScale);

    const nextTrack = input.track !== undefined ? (input.track ? 1 : 0) : existing.track;
    const nextShelfDays = input.shelfDays ?? existing.shelfDays;

    let nextExpiresAt = existing.expiresAt;
    if (input.expiresInDays !== undefined) {
      nextExpiresAt =
        input.expiresInDays === null ? null : now + input.expiresInDays * 86_400_000;
    } else if (input.track === false) {
      nextExpiresAt = null;
    }

    tx.update(stockItems)
      .set({
        name: input.name ?? existing.name,
        category: input.category ?? existing.category,
        unit: nextUnit,
        baseScale: nextScale,
        location: input.location ?? existing.location,
        supplierId,
        unitCost: input.unitCost ?? existing.unitCost,
        parLevelBase:
          input.parLevel !== undefined
            ? toBaseUnits(input.parLevel, nextScale)
            : rescaleExisting(existing.parLevelBase),
        minLevelBase:
          input.minLevel !== undefined
            ? toBaseUnits(input.minLevel, nextScale)
            : rescaleExisting(existing.minLevelBase),
        maxLevelBase:
          input.maxLevel !== undefined
            ? toBaseUnits(input.maxLevel, nextScale)
            : rescaleExisting(existing.maxLevelBase),
        reorderQtyBase:
          input.reorderQty !== undefined
            ? toBaseUnits(input.reorderQty, nextScale)
            : rescaleExisting(existing.reorderQtyBase),
        shelfDays: nextShelfDays,
        perishable: input.perishable !== undefined ? (input.perishable ? 1 : 0) : existing.perishable,
        track: nextTrack,
        expiresAt: nextExpiresAt,
        updatedAt: now,
      })
      .where(eq(stockItems.id, itemId))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "stock_item_updated",
      entityType: "stock_item",
      entityId: itemId,
      summary: `Updated stock item ${existing.sku} "${input.name ?? existing.name}"`,
    });

    const updated = tx.select().from(stockItems).where(eq(stockItems.id, itemId)).get()!;
    const cfg = getBranchStockConfig(tx, auth.branchId);
    return toStockItemDto(updated, loadSupplierNameMap(tx, auth.branchId), now, {
      lowStockPct: cfg.lowStockPct,
    });
  });
}

export function deleteStockItem(db: PosDb, auth: AuthContext, itemId: string): { id: string } {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(stockItems)
      .where(and(eq(stockItems.id, itemId), eq(stockItems.branchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "STOCK_ITEM_NOT_FOUND", `Stock item "${itemId}" not found`);
    }

    tx.delete(stockItems).where(eq(stockItems.id, itemId)).run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "stock_item_deleted",
      entityType: "stock_item",
      entityId: itemId,
      summary: `Deleted stock item ${existing.sku} "${existing.name}"`,
    });

    return { id: itemId };
  });
}

/**
 * Records an explicit inventory movement (`purchase`, `waste`, `return_to_stock`, `count_adjust`)
 * inside an existing synchronous transaction and atomically updates `on_hand_base` iff `changes > 0`.
 */
export function adjustStockItemTx(
  tx: PosTx,
  opts: { auth: AuthContext; itemId: string; input: AdjustStockInput },
): {
  item: StockItemDto;
  movement: StockMovementDto | null;
  applied: boolean;
  auto86MenuItemIds: string[];
} {
  const { auth, itemId, input } = opts;
  const item = tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.id, itemId), eq(stockItems.branchId, auth.branchId)))
    .get();
  if (!item) {
    throw new ApiError(404, "STOCK_ITEM_NOT_FOUND", `Stock item "${itemId}" not found`);
  }

  const settingsRow = tx.select().from(settings).where(eq(settings.branchId, auth.branchId)).get();
  const prefs = parseJsonObject(settingsRow?.prefsJson);
  const wasteNeedsReason = prefs.wasteNeedsReason !== false;

  if (input.kind === "waste" && wasteNeedsReason && !input.reason.trim()) {
    throw new ApiError(400, "REASON_REQUIRED", "Waste adjustments require a reason (e.g. spoiled, dropped)");
  }

  let qtyDeltaBase: number;
  if (input.kind === "count_adjust") {
    if (input.countedOnHandBase !== undefined) {
      qtyDeltaBase = input.countedOnHandBase - item.onHandBase;
    } else if (input.countedOnHand !== undefined) {
      qtyDeltaBase = toBaseUnits(input.countedOnHand, item.baseScale) - item.onHandBase;
    } else if (input.qtyBase !== undefined) {
      qtyDeltaBase = input.qtyBase;
    } else {
      qtyDeltaBase = toBaseUnits(input.qty ?? 0, item.baseScale);
    }
  } else {
    const absBase =
      input.qtyBase !== undefined
        ? Math.abs(input.qtyBase)
        : Math.abs(toBaseUnits(input.qty ?? 0, item.baseScale));
    if (absBase <= 0) {
      throw new ApiError(400, "INVALID_QTY", "Adjustment quantity must be greater than zero");
    }
    qtyDeltaBase = input.kind === "waste" ? -absBase : absBase;
  }

  const now = Date.now();
  const movementUnitCost = input.unitCost ?? item.unitCost;

  if (qtyDeltaBase === 0 && input.kind === "count_adjust") {
    tx.update(stockItems)
      .set({ lastCountedAt: now, updatedAt: now })
      .where(eq(stockItems.id, item.id))
      .run();
    const updated = tx.select().from(stockItems).where(eq(stockItems.id, item.id)).get()!;
    const cfg = getBranchStockConfig(tx, auth.branchId);
    return {
      item: toStockItemDto(updated, loadSupplierNameMap(tx, auth.branchId), now, {
        lowStockPct: cfg.lowStockPct,
      }),
      movement: null,
      applied: false,
      auto86MenuItemIds: [],
    };
  }

  const moveId = newId();
  const ins = tx
    .insert(stockMovements)
    .values({
      id: moveId,
      branchId: auth.branchId,
      stockItemId: item.id,
      kind: input.kind,
      qtyDeltaBase,
      unitCost: movementUnitCost,
      refType: input.refType ?? null,
      refId: input.refId ?? null,
      reason: input.reason.trim() || `${input.kind.replace(/_/g, " ")}`,
      actorId: auth.member.id,
      createdAt: now,
    })
    .onConflictDoNothing()
    .run();

  if (ins.changes > 0) {
    const nextExpiresAt =
      input.kind === "purchase" && item.track === 1 && item.shelfDays > 0
        ? now + item.shelfDays * 86_400_000
        : item.expiresAt;

    tx.update(stockItems)
      .set({
        onHandBase: sql`${stockItems.onHandBase} + ${qtyDeltaBase}`,
        unitCost: input.kind === "purchase" && input.unitCost !== undefined ? input.unitCost : item.unitCost,
        expiresAt: nextExpiresAt,
        lastCountedAt: input.kind === "count_adjust" ? now : item.lastCountedAt,
        updatedAt: now,
      })
      .where(eq(stockItems.id, item.id))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "stock_adjusted",
      entityType: "stock_item",
      entityId: item.id,
      amount: Math.round((Math.abs(qtyDeltaBase) / item.baseScale) * movementUnitCost),
      reason: input.reason.trim() || null,
      summary: `${input.kind} ${qtyDeltaBase > 0 ? "+" : ""}${fromBaseUnits(qtyDeltaBase, item.baseScale)} ${item.unit} on ${item.sku} (${item.name})`,
      meta: { kind: input.kind, qtyDeltaBase, refId: input.refId ?? null },
    });
  }

  const auto86MenuItemIds =
    ins.changes > 0 && qtyDeltaBase < 0
      ? enforceAuto86ForStockItemsTx(tx, auth.branchId, [item.id], auth.member.id)
      : [];

  const updated = tx.select().from(stockItems).where(eq(stockItems.id, item.id)).get()!;
  const cfg = getBranchStockConfig(tx, auth.branchId);
  const moveRow =
    ins.changes > 0
      ? tx.select().from(stockMovements).where(eq(stockMovements.id, moveId)).get()
      : null;

  return {
    item: toStockItemDto(updated, loadSupplierNameMap(tx, auth.branchId), now, {
      lowStockPct: cfg.lowStockPct,
    }),
    movement: moveRow
      ? {
          id: moveRow.id,
          branchId: moveRow.branchId,
          stockItemId: moveRow.stockItemId,
          kind: moveRow.kind,
          qtyDeltaBase: moveRow.qtyDeltaBase,
          qtyDelta: fromBaseUnits(moveRow.qtyDeltaBase, updated.baseScale),
          unit: updated.unit,
          unitCost: moveRow.unitCost,
          refType: moveRow.refType,
          refId: moveRow.refId,
          reason: moveRow.reason,
          actorId: moveRow.actorId,
          actorName: auth.member.name,
          createdAt: moveRow.createdAt,
        }
      : null,
    applied: ins.changes > 0,
    auto86MenuItemIds,
  };
}

/**
 * Verifies `stock_items.on_hand_base === SUM(stock_movements.qty_delta_base)` for every item
 * in the branch. Optionally repairs cached `on_hand_base` from the immutable ledger when `fix: true`.
 */
export function reconcileStock(
  db: PosDb,
  branchId: string,
  opts: { fix?: boolean; actorId?: string } = {},
): ReconcileReportDto {
  return db.transaction((tx) => {
    const items = tx
      .select()
      .from(stockItems)
      .where(eq(stockItems.branchId, branchId))
      .orderBy(asc(stockItems.sku))
      .all();

    const ledgerRows = tx
      .select({
        stockItemId: stockMovements.stockItemId,
        sumBase: sql<number>`COALESCE(SUM(${stockMovements.qtyDeltaBase}), 0)`,
      })
      .from(stockMovements)
      .where(eq(stockMovements.branchId, branchId))
      .groupBy(stockMovements.stockItemId)
      .all();

    const ledgerByItem = new Map<string, number>(
      ledgerRows.map((r) => [r.stockItemId, Number(r.sumBase) || 0]),
    );

    const mismatches: ReconcileMismatchDto[] = [];
    for (const item of items) {
      const ledgerSumBase = ledgerByItem.get(item.id) ?? 0;
      const driftBase = item.onHandBase - ledgerSumBase;
      if (driftBase !== 0) {
        mismatches.push({
          stockItemId: item.id,
          sku: item.sku,
          name: item.name,
          onHandBase: item.onHandBase,
          ledgerSumBase,
          driftBase,
        });
      }
    }

    let repairedCount = 0;
    if (opts.fix && mismatches.length > 0) {
      const now = Date.now();
      for (const m of mismatches) {
        tx.update(stockItems)
          .set({ onHandBase: m.ledgerSumBase, updatedAt: now })
          .where(eq(stockItems.id, m.stockItemId))
          .run();
        repairedCount += 1;
      }

      if (opts.actorId) {
        writeAuditLog(tx, {
          branchId,
          actorId: opts.actorId,
          kind: "stock_reconciled",
          entityType: "branch",
          entityId: branchId,
          summary: `Reconciled ${repairedCount} stock balance mismatch${repairedCount === 1 ? "" : "es"} from ledger`,
          meta: { mismatches },
        });
      }
    }

    return {
      ok: opts.fix ? true : mismatches.length === 0,
      checkedCount: items.length,
      repairedCount,
      mismatches: opts.fix ? [] : mismatches,
    };
  });
}

/* ------------------------------------------------------------ Purchase Orders */

export function listPurchaseOrders(db: PosDb, branchId: string): PurchaseOrderDto[] {
  const supplierNames = loadSupplierNameMap(db, branchId);
  return db
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.branchId, branchId))
    .orderBy(desc(purchaseOrders.createdAt))
    .all()
    .map((p) => toPurchaseOrderDto(p, supplierNames));
}

export function createPurchaseOrder(
  db: PosDb,
  auth: AuthContext,
  input: CreatePurchaseOrderInput,
): PurchaseOrderDto {
  return db.transaction((tx) => {
    const sup = tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.branchId, auth.branchId)))
      .get();
    if (!sup) {
      throw new ApiError(404, "SUPPLIER_NOT_FOUND", `Supplier "${input.supplierId}" not found`);
    }

    const itemIds = [...new Set(input.lines.map((l) => l.stockItemId))];
    const itemRows = tx
      .select()
      .from(stockItems)
      .where(and(eq(stockItems.branchId, auth.branchId), inArray(stockItems.id, itemIds)))
      .all();
    const itemMap = new Map(itemRows.map((i) => [i.id, i]));

    const lines: PurchaseOrderLineDto[] = input.lines.map((l) => {
      const item = itemMap.get(l.stockItemId);
      if (!item) {
        throw new ApiError(404, "STOCK_ITEM_NOT_FOUND", `Stock item "${l.stockItemId}" not found`);
      }
      const qtyBase =
        l.qtyBase !== undefined ? l.qtyBase : toBaseUnits(l.qty ?? 0, item.baseScale);
      if (qtyBase <= 0) {
        throw new ApiError(400, "INVALID_QTY", `Quantity for "${item.name}" must be positive`);
      }
      const qty = fromBaseUnits(qtyBase, item.baseScale);
      const unitCost = l.unitCost ?? item.unitCost;
      const lineTotal = Math.round(qty * unitCost);
      return {
        stockItemId: item.id,
        sku: item.sku,
        name: item.name,
        unit: item.unit,
        baseScale: item.baseScale,
        qtyBase,
        qty,
        unitCost,
        lineTotal,
      };
    });

    const totalAmount = lines.reduce((acc, l) => acc + l.lineTotal, 0);
    const seq = nextSequence(tx, `po:${auth.branchId}`);
    const poNo = `PO-${seq}`;
    const id = newId();
    const now = Date.now();

    tx.insert(purchaseOrders)
      .values({
        id,
        branchId: auth.branchId,
        poNo,
        supplierId: sup.id,
        status: input.status,
        linesJson: JSON.stringify(lines),
        totalAmount,
        createdAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "po_created",
      entityType: "purchase_order",
      entityId: id,
      amount: totalAmount,
      summary: `Created ${poNo} for ${sup.name} (${lines.length} items, Rs ${totalAmount})`,
      meta: { poNo, supplierId: sup.id, lineCount: lines.length },
    });

    const created = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).get()!;
    return toPurchaseOrderDto(created, new Map([[sup.id, sup.name]]));
  });
}

export function receivePurchaseOrder(
  db: PosDb,
  auth: AuthContext,
  poId: string,
  input: ReceivePurchaseOrderInput = {},
): { purchaseOrder: PurchaseOrderDto; movementsInserted: number } {
  return db.transaction((tx) => {
    const res = receivePurchaseOrderTx(tx, auth, poId, input);
    return res;
  });
}

export function receivePurchaseOrderTx(
  tx: PosTx,
  auth: AuthContext,
  poId: string,
  input: ReceivePurchaseOrderInput = {},
): { purchaseOrder: PurchaseOrderDto; movementsInserted: number } {
  const po = tx
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.branchId, auth.branchId)))
    .get();
  if (!po) {
    throw new ApiError(404, "PO_NOT_FOUND", `Purchase order "${poId}" not found`);
  }
  if (po.status === "received") {
    throw new ApiError(409, "PO_ALREADY_RECEIVED", `Purchase order ${po.poNo} has already been received`);
  }
  if (po.status === "cancelled") {
    throw new ApiError(409, "PO_CANCELLED", `Purchase order ${po.poNo} has been cancelled and cannot be received`);
  }

  const lines = parseJsonArray<PurchaseOrderLineDto>(po.linesJson).map((line) => {
    const receivedQtyBase =
      typeof line.receivedQtyBase === "number" && Number.isFinite(line.receivedQtyBase)
        ? Math.max(0, Math.min(line.qtyBase, Math.round(line.receivedQtyBase)))
        : 0;
    return {
      ...line,
      receivedQtyBase,
      receivedQty: fromBaseUnits(receivedQtyBase, line.baseScale || 1),
    };
  });

  const lineIndexByStockId = new Map<string, number>();
  lines.forEach((line, idx) => lineIndexByStockId.set(line.stockItemId, idx));

  const requestedByIndex = new Map<number, number>();
  if (input.lines && input.lines.length > 0) {
    const seen = new Set<string>();
    for (const reqLine of input.lines) {
      if (seen.has(reqLine.stockItemId)) {
        throw new ApiError(400, "DUPLICATE_PO_LINE", `Duplicate stock item "${reqLine.stockItemId}" in receive payload`);
      }
      seen.add(reqLine.stockItemId);

      const idx = lineIndexByStockId.get(reqLine.stockItemId);
      if (idx === undefined) {
        throw new ApiError(400, "INVALID_PO_LINE", `Stock item "${reqLine.stockItemId}" is not on ${po.poNo}`);
      }
      const line = lines[idx]!;
      const scale = line.baseScale || getBaseScale(line.unit);
      const qtyBase =
        reqLine.receivedQtyBase !== undefined
          ? Math.round(reqLine.receivedQtyBase)
          : reqLine.receivedQty !== undefined
            ? toBaseUnits(reqLine.receivedQty, scale)
            : 0;
      if (qtyBase < 0 || !Number.isFinite(qtyBase)) {
        throw new ApiError(400, "INVALID_QTY", `Received quantity for "${line.name}" cannot be negative`);
      }
      const remainingBase = Math.max(0, line.qtyBase - (line.receivedQtyBase ?? 0));
      if (qtyBase > remainingBase) {
        throw new ApiError(
          400,
          "EXCEEDS_REMAINING",
          `Cannot receive ${formatStockQty(qtyBase, line.unit)} of "${line.name}"; only ${formatStockQty(remainingBase, line.unit)} remaining on ${po.poNo}`,
        );
      }
      if (qtyBase > 0) {
        requestedByIndex.set(idx, qtyBase);
      }
    }
    if (requestedByIndex.size === 0) {
      throw new ApiError(400, "INVALID_QTY", "Enter a positive quantity for at least one line to receive");
    }
  } else {
    lines.forEach((line, idx) => {
      const remainingBase = Math.max(0, line.qtyBase - (line.receivedQtyBase ?? 0));
      if (remainingBase > 0) requestedByIndex.set(idx, remainingBase);
    });
  }

  const batchKey = (input.batchKey?.trim() || newId()).slice(0, 64);
  const now = Date.now();
  let movementsInserted = 0;
  const updatedLines = lines.map((l) => ({ ...l }));

  for (const [idx, receiveBase] of requestedByIndex.entries()) {
    const line = updatedLines[idx]!;
    const item = tx
      .select()
      .from(stockItems)
      .where(and(eq(stockItems.id, line.stockItemId), eq(stockItems.branchId, auth.branchId)))
      .get();
    if (!item) continue;

    const isPartialBatch = receiveBase < line.qtyBase || (line.receivedQtyBase ?? 0) > 0;
    const refId = `po:${po.id}:line:${idx}:b:${batchKey}`;
    const ins = tx
      .insert(stockMovements)
      .values({
        id: newId(),
        branchId: auth.branchId,
        stockItemId: item.id,
        kind: "purchase",
        qtyDeltaBase: receiveBase,
        unitCost: line.unitCost,
        refType: "po",
        refId,
        reason: isPartialBatch ? `Received ${po.poNo} (partial)` : `Received ${po.poNo}`,
        actorId: auth.member.id,
        createdAt: now,
      })
      .onConflictDoNothing()
      .run();

    if (ins.changes > 0) {
      const nextExpiresAt =
        item.track === 1 && item.shelfDays > 0 ? now + item.shelfDays * 86_400_000 : item.expiresAt;
      tx.update(stockItems)
        .set({
          onHandBase: sql`${stockItems.onHandBase} + ${receiveBase}`,
          unitCost: line.unitCost,
          expiresAt: nextExpiresAt,
          updatedAt: now,
        })
        .where(eq(stockItems.id, item.id))
        .run();

      const nextReceivedBase = Math.min(line.qtyBase, (line.receivedQtyBase ?? 0) + receiveBase);
      line.receivedQtyBase = nextReceivedBase;
      line.receivedQty = fromBaseUnits(nextReceivedBase, line.baseScale || 1);
      movementsInserted += 1;
    }
  }

  const allReceived = updatedLines.every((l) => (l.receivedQtyBase ?? 0) >= l.qtyBase);
  const anyReceived = updatedLines.some((l) => (l.receivedQtyBase ?? 0) > 0);
  const nextStatus: PurchaseOrderRow["status"] = allReceived
    ? "received"
    : anyReceived
      ? "partial"
      : po.status;

  tx.update(purchaseOrders)
    .set({
      linesJson: JSON.stringify(updatedLines),
      status: nextStatus,
      receivedAt: allReceived ? now : po.receivedAt,
    })
    .where(eq(purchaseOrders.id, po.id))
    .run();

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: allReceived ? "po_received" : "po_partially_received",
    entityType: "purchase_order",
    entityId: po.id,
    amount: po.totalAmount,
    summary: allReceived
      ? `Received ${po.poNo} (${movementsInserted} stock movements booked)`
      : `Partially received ${po.poNo} (${movementsInserted} stock movements booked)`,
    meta: { poNo: po.poNo, batchKey, nextStatus, movementsInserted },
  });

  const updated = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)).get()!;
  return {
    purchaseOrder: toPurchaseOrderDto(updated, loadSupplierNameMap(tx, auth.branchId)),
    movementsInserted,
  };
}

export function cancelPurchaseOrder(
  db: PosDb,
  auth: AuthContext,
  poId: string,
  reason = "",
): PurchaseOrderDto {
  return db.transaction((tx) => {
    const po = tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.branchId, auth.branchId)))
      .get();
    if (!po) {
      throw new ApiError(404, "PO_NOT_FOUND", `Purchase order "${poId}" not found`);
    }
    if (po.status === "cancelled") {
      throw new ApiError(409, "PO_ALREADY_CANCELLED", `Purchase order ${po.poNo} is already cancelled`);
    }
    if (po.status === "partial" || po.status === "received") {
      throw new ApiError(
        409,
        "PO_CANNOT_CANCEL",
        `Cannot cancel ${po.poNo} because stock has already been ${po.status === "received" ? "received" : "partially received"}`,
      );
    }

    tx.update(purchaseOrders)
      .set({ status: "cancelled" })
      .where(eq(purchaseOrders.id, po.id))
      .run();

    const trimmedReason = reason.trim();
    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "po_cancelled",
      entityType: "purchase_order",
      entityId: po.id,
      amount: po.totalAmount,
      reason: trimmedReason || null,
      summary: `Cancelled ${po.poNo}`,
      meta: { poNo: po.poNo, prevStatus: po.status },
    });

    const updated = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)).get()!;
    return toPurchaseOrderDto(updated, loadSupplierNameMap(tx, auth.branchId));
  });
}

/** Transitions a draft purchase order to "ordered" in one tap. */
export function approvePurchaseOrder(
  db: PosDb,
  auth: AuthContext,
  poId: string,
): PurchaseOrderDto {
  return db.transaction((tx) => {
    const po = tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.branchId, auth.branchId)))
      .get();
    if (!po) {
      throw new ApiError(404, "PO_NOT_FOUND", `Purchase order "${poId}" not found`);
    }
    if (po.status !== "draft") {
      throw new ApiError(
        409,
        "INVALID_STATE",
        `Only draft purchase orders can be approved (${po.poNo} is "${po.status}")`,
      );
    }

    tx.update(purchaseOrders)
      .set({ status: "ordered" })
      .where(eq(purchaseOrders.id, po.id))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "po_approved",
      entityType: "purchase_order",
      entityId: po.id,
      amount: po.totalAmount,
      summary: `Approved ${po.poNo} and marked ordered`,
      meta: { poNo: po.poNo, prevStatus: po.status },
    });

    const updated = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)).get()!;
    return toPurchaseOrderDto(updated, loadSupplierNameMap(tx, auth.branchId));
  });
}

/* ------------------------------------------------------------ Dish Recipes */

function buildMenuItemRecipeDto(
  dbOrTx: PosDbOrTx,
  branchId: string,
  item: MenuItemRow,
): MenuItemRecipeDto {
  const recipeRows = dbOrTx
    .select()
    .from(dishRecipes)
    .where(eq(dishRecipes.menuItemId, item.id))
    .orderBy(asc(dishRecipes.id))
    .all();

  const skus = [...new Set(recipeRows.map((r) => r.stockSku))];
  const stockRows = skus.length
    ? dbOrTx
        .select()
        .from(stockItems)
        .where(and(eq(stockItems.branchId, branchId), inArray(stockItems.sku, skus)))
        .all()
    : [];
  const stockBySku = new Map<string, StockItemRow>(stockRows.map((s) => [s.sku, s]));

  const lines: MenuItemRecipeLineDto[] = recipeRows.map((r) => {
    const stock = stockBySku.get(r.stockSku);
    const baseScale = stock?.baseScale ?? 1;
    const unitCost = stock?.unitCost ?? 0;
    const qty = fromBaseUnits(r.qtyBasePerUnit, baseScale);
    const lineCost = Number(((r.qtyBasePerUnit / baseScale) * unitCost).toFixed(2));
    return {
      id: r.id,
      menuItemId: r.menuItemId,
      variantId: r.variantId,
      stockSku: r.stockSku,
      stockItemId: stock?.id ?? null,
      name: stock?.name ?? r.stockSku,
      unit: stock?.unit ?? "unit",
      baseScale,
      unitCost,
      onHandBase: stock?.onHandBase ?? 0,
      onHand: stock ? fromBaseUnits(stock.onHandBase, baseScale) : 0,
      qtyBasePerUnit: r.qtyBasePerUnit,
      qty: roundDisplayQty(qty, baseScale),
      lineCost,
    };
  });

  const baseSum = lines
    .filter((l) => l.variantId === null)
    .reduce((acc, l) => acc + l.lineCost, 0);

  const totalCostByVariant: Record<string, number> = {};
  const variantIds = new Set(
    lines.map((l) => l.variantId).filter((v): v is string => Boolean(v)),
  );
  for (const vid of variantIds) {
    totalCostByVariant[vid] = Math.round(
      lines.filter((l) => l.variantId === vid).reduce((acc, l) => acc + l.lineCost, 0),
    );
  }

  const variants = parseJsonArray<{ id: string; label: string; price: number }>(item.variantsJson);

  return {
    menuItemId: item.id,
    basePrice: item.basePrice,
    costPrice: item.costPrice,
    variants,
    lines,
    totalRecipeCost: Math.round(baseSum),
    totalCostByVariant,
  };
}

export function getMenuItemRecipe(
  db: PosDb,
  branchId: string,
  menuItemId: string,
): MenuItemRecipeDto {
  const item = db
    .select()
    .from(menuItems)
    .where(and(eq(menuItems.id, menuItemId), isNull(menuItems.deletedAt)))
    .get();
  if (!item) {
    throw new ApiError(404, "MENU_ITEM_NOT_FOUND", `Menu item "${menuItemId}" not found`);
  }
  return buildMenuItemRecipeDto(db, branchId, item);
}

export function replaceMenuItemRecipe(
  db: PosDb,
  auth: AuthContext,
  menuItemId: string,
  input: ReplaceRecipeInput,
): MenuItemRecipeDto & { costApplied: boolean } {
  return db.transaction((tx) => {
    const item = tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, menuItemId), isNull(menuItems.deletedAt)))
      .get();
    if (!item) {
      throw new ApiError(404, "MENU_ITEM_NOT_FOUND", `Menu item "${menuItemId}" not found`);
    }

    const targetVariantId = input.variantId?.trim() || null;
    if (targetVariantId) {
      const variants = parseJsonArray<{ id: string; label: string; price: number }>(item.variantsJson);
      if (!variants.some((v) => v.id === targetVariantId)) {
        throw new ApiError(400, "INVALID_VARIANT", `Variant "${targetVariantId}" does not exist on "${item.name}"`);
      }
    }

    const seenSkus = new Set<string>();
    const requestedSkus: string[] = [];
    for (const line of input.lines) {
      const sku = line.stockSku.trim();
      if (seenSkus.has(sku)) {
        throw new ApiError(400, "DUPLICATE_INGREDIENT", `Ingredient SKU "${sku}" is listed more than once`);
      }
      seenSkus.add(sku);
      requestedSkus.push(sku);
    }

    const stockRows = requestedSkus.length
      ? tx
          .select()
          .from(stockItems)
          .where(and(eq(stockItems.branchId, auth.branchId), inArray(stockItems.sku, requestedSkus)))
          .all()
      : [];
    const stockBySku = new Map<string, StockItemRow>(stockRows.map((s) => [s.sku, s]));

    for (const sku of requestedSkus) {
      if (!stockBySku.has(sku)) {
        throw new ApiError(404, "STOCK_ITEM_NOT_FOUND", `Stock SKU "${sku}" not found in this branch`);
      }
    }

    const toInsert = input.lines.map((line) => {
      const sku = line.stockSku.trim();
      const stock = stockBySku.get(sku)!;
      const qtyBasePerUnit =
        line.qtyBasePerUnit !== undefined
          ? Math.round(line.qtyBasePerUnit)
          : toBaseUnits(line.qty ?? 0, stock.baseScale);
      if (!Number.isFinite(qtyBasePerUnit) || qtyBasePerUnit <= 0) {
        throw new ApiError(400, "INVALID_QTY", `Quantity for "${stock.name}" must be greater than zero`);
      }
      return {
        id: newId(),
        menuItemId: item.id,
        variantId: targetVariantId,
        stockSku: sku,
        qtyBasePerUnit,
        unitCost: stock.unitCost,
        baseScale: stock.baseScale,
      };
    });

    if (targetVariantId === null) {
      tx.delete(dishRecipes)
        .where(and(eq(dishRecipes.menuItemId, item.id), isNull(dishRecipes.variantId)))
        .run();
    } else {
      tx.delete(dishRecipes)
        .where(and(eq(dishRecipes.menuItemId, item.id), eq(dishRecipes.variantId, targetVariantId)))
        .run();
    }

    for (const row of toInsert) {
      tx.insert(dishRecipes)
        .values({
          id: row.id,
          menuItemId: row.menuItemId,
          variantId: row.variantId,
          stockSku: row.stockSku,
          qtyBasePerUnit: row.qtyBasePerUnit,
        })
        .run();
    }

    const scopedTotalCost = Math.round(
      toInsert.reduce((acc, row) => acc + (row.qtyBasePerUnit / row.baseScale) * row.unitCost, 0),
    );
    const now = Date.now();
    let costApplied = false;
    if (input.applyCostToDish) {
      tx.update(menuItems)
        .set({ costPrice: scopedTotalCost, updatedAt: now })
        .where(eq(menuItems.id, item.id))
        .run();
      costApplied = true;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "recipe_updated",
      entityType: "menu_item",
      entityId: item.id,
      amount: scopedTotalCost,
      summary: `Updated recipe for "${item.name}"${targetVariantId ? ` (${targetVariantId})` : ""} (${toInsert.length} ingredients${costApplied ? `, applied cost Rs ${scopedTotalCost}` : ""})`,
      meta: { variantId: targetVariantId, lineCount: toInsert.length, totalCost: scopedTotalCost, costApplied },
    });

    const refreshedItem = tx.select().from(menuItems).where(eq(menuItems.id, item.id)).get()!;
    return {
      ...buildMenuItemRecipeDto(tx, auth.branchId, refreshedItem),
      costApplied,
    };
  });
}

/* ------------------------------------------------------------ Stock Adjustments Ledger */

const ADJUSTMENT_KINDS: StockAdjustmentKind[] = ["waste", "count_adjust", "return_to_stock", "purchase"];

export function listStockAdjustments(
  db: PosDb,
  branchId: string,
  filters: { from?: string; to?: string; kind?: string; q?: string; limit?: number } = {},
): StockAdjustmentsResponseDto {
  const settingsRow = db
    .select({ dayClosesAt: settings.dayClosesAt, prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = parseJsonObject(settingsRow?.prefsJson);
  const wasteNeedsReason = prefs.wasteNeedsReason !== false;
  const dayClosesAt = settingsRow?.dayClosesAt || "04:00";

  const requestedKind = filters.kind?.trim() as StockAdjustmentKind | undefined;
  const allowedKinds: StockAdjustmentKind[] =
    requestedKind && ADJUSTMENT_KINDS.includes(requestedKind) ? [requestedKind] : ADJUSTMENT_KINDS;

  const conds = [
    eq(stockMovements.branchId, branchId),
    inArray(stockMovements.kind, allowedKinds),
  ];

  const fromStr = filters.from?.trim() || "";
  const toStr = filters.to?.trim() || "";
  const isDateFrom = /^\d{4}-\d{2}-\d{2}$/.test(fromStr);
  const isDateTo = /^\d{4}-\d{2}-\d{2}$/.test(toStr);

  if (isDateFrom) {
    const startMs = Date.parse(`${fromStr}T00:00:00+05:00`) - 86_400_000;
    if (Number.isFinite(startMs)) conds.push(gte(stockMovements.createdAt, startMs));
  } else if (/^\d+$/.test(fromStr)) {
    conds.push(gte(stockMovements.createdAt, Number(fromStr)));
  }

  if (isDateTo) {
    const endMs = Date.parse(`${toStr}T23:59:59.999+05:00`) + 86_400_000;
    if (Number.isFinite(endMs)) conds.push(lte(stockMovements.createdAt, endMs));
  } else if (/^\d+$/.test(toStr)) {
    conds.push(lte(stockMovements.createdAt, Number(toStr)));
  }

  const limit = Math.min(500, Math.max(1, filters.limit ?? 250));

  const joined = db
    .select({
      id: stockMovements.id,
      stockItemId: stockMovements.stockItemId,
      sku: stockItems.sku,
      stockName: stockItems.name,
      unit: stockItems.unit,
      baseScale: stockItems.baseScale,
      kind: stockMovements.kind,
      qtyDeltaBase: stockMovements.qtyDeltaBase,
      unitCost: stockMovements.unitCost,
      refType: stockMovements.refType,
      refId: stockMovements.refId,
      reason: stockMovements.reason,
      actorId: stockMovements.actorId,
      actorName: staffMembers.name,
      createdAt: stockMovements.createdAt,
    })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockMovements.stockItemId, stockItems.id))
    .leftJoin(staffMembers, eq(stockMovements.actorId, staffMembers.id))
    .where(and(...conds))
    .orderBy(desc(stockMovements.createdAt))
    .limit(limit)
    .all();

  const q = (filters.q?.trim() || "").toLowerCase();
  const rows: StockAdjustmentRowDto[] = [];
  const summary: StockAdjustmentsSummaryDto = {
    totalWasteValue: 0,
    totalCountVarianceValue: 0,
    totalReturnValue: 0,
    totalPurchaseValue: 0,
    wasteCount: 0,
    countAdjustCount: 0,
    returnCount: 0,
    purchaseCount: 0,
  };

  for (const r of joined) {
    if (r.kind === "sale_deduct") continue;
    const businessDate = getBusinessDate(r.createdAt, dayClosesAt, KARACHI_TZ);
    if (isDateFrom && businessDate < fromStr) continue;
    if (isDateTo && businessDate > toStr) continue;
    if (
      q &&
      !r.stockName.toLowerCase().includes(q) &&
      !r.sku.toLowerCase().includes(q) &&
      !r.reason.toLowerCase().includes(q) &&
      !(r.actorName ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }

    const baseScale = r.baseScale || 1;
    const valueImpact = Math.round((r.qtyDeltaBase / baseScale) * r.unitCost);
    const absValue = Math.round((Math.abs(r.qtyDeltaBase) / baseScale) * r.unitCost);

    if (r.kind === "waste") {
      summary.totalWasteValue += absValue;
      summary.wasteCount += 1;
    } else if (r.kind === "count_adjust") {
      summary.totalCountVarianceValue += valueImpact;
      summary.countAdjustCount += 1;
    } else if (r.kind === "return_to_stock") {
      summary.totalReturnValue += absValue;
      summary.returnCount += 1;
    } else if (r.kind === "purchase") {
      summary.totalPurchaseValue += absValue;
      summary.purchaseCount += 1;
    }

    rows.push({
      id: r.id,
      stockItemId: r.stockItemId,
      sku: r.sku,
      stockName: r.stockName,
      unit: r.unit,
      baseScale,
      kind: r.kind,
      qtyDeltaBase: r.qtyDeltaBase,
      qtyDelta: fromBaseUnits(r.qtyDeltaBase, baseScale),
      unitCost: r.unitCost,
      valueImpact,
      refType: r.refType,
      refId: r.refId,
      reason: r.reason,
      actorId: r.actorId,
      actorName: r.actorName ?? null,
      createdAt: r.createdAt,
      businessDate,
    });
  }

  return { rows, summary, wasteNeedsReason };
}
