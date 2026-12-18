import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { newId } from "@/lib/id";
import type { DealPart } from "@/lib/menu-data";
import { skuOf, type Status as StockStatus } from "@/lib/stock-data";
import { fromBaseUnits, getBaseScale, toBaseUnits } from "@/lib/stock-units";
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
  unitCost: number;
  lineTotal: number;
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

function computeStatus(row: StockItemRow, now: number): { status: StockStatus; expiresInDays: number | null } {
  const expiresInDays =
    row.expiresAt != null ? Math.ceil((row.expiresAt - now) / 86_400_000) : null;

  if (row.onHandBase <= 0) {
    return { status: "out", expiresInDays };
  }
  if (expiresInDays !== null && expiresInDays <= 0) {
    return { status: "expired", expiresInDays };
  }
  if (row.parLevelBase > 0 && row.onHandBase < Math.round(row.parLevelBase * 0.5)) {
    return { status: "low", expiresInDays };
  }
  if (row.parLevelBase === 0 && row.minLevelBase > 0 && row.onHandBase <= row.minLevelBase) {
    return { status: "low", expiresInDays };
  }
  if (row.parLevelBase > 0 && row.onHandBase > Math.round(row.parLevelBase * 1.15)) {
    return { status: "over", expiresInDays };
  }
  return { status: "ok", expiresInDays };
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
): StockItemDto {
  const onHand = fromBaseUnits(row.onHandBase, row.baseScale);
  const parLevel = fromBaseUnits(row.parLevelBase, row.baseScale);
  const minLevel = fromBaseUnits(row.minLevelBase, row.baseScale);
  const maxLevel = fromBaseUnits(row.maxLevelBase, row.baseScale);
  const reorderQty = fromBaseUnits(row.reorderQtyBase, row.baseScale);
  const { status, expiresInDays } = computeStatus(row, now);
  const value = Math.max(0, Math.round(onHand * row.unitCost));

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
  };
}

function toPurchaseOrderDto(row: PurchaseOrderRow, supplierNames: Map<string, string>): PurchaseOrderDto {
  return {
    id: row.id,
    branchId: row.branchId,
    poNo: row.poNo,
    supplierId: row.supplierId,
    supplierName: supplierNames.get(row.supplierId) ?? "Supplier",
    status: row.status,
    lines: parseJsonArray<PurchaseOrderLineDto>(row.linesJson),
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
): { movementsInserted: number; deductedItems: Array<{ stockItemId: string; sku: string; qtyBase: number }> } {
  if (opts.items.length === 0) {
    return { movementsInserted: 0, deductedItems: [] };
  }

  const settingsRow = tx
    .select()
    .from(settings)
    .where(eq(settings.branchId, opts.branchId))
    .get();
  if (!settingsRow || settingsRow.deductOn !== opts.trigger) {
    return { movementsInserted: 0, deductedItems: [] };
  }

  const prefs = parseJsonObject(settingsRow.prefsJson);
  if (prefs.trackStock === false) {
    return { movementsInserted: 0, deductedItems: [] };
  }

  const primaryMenuIds = [
    ...new Set(
      opts.items
        .filter((e) => e.qty > 0 && e.line.menuItemId)
        .map((e) => e.line.menuItemId!),
    ),
  ];
  if (primaryMenuIds.length === 0) {
    return { movementsInserted: 0, deductedItems: [] };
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
    return { movementsInserted: 0, deductedItems: [] };
  }

  const allRecipes = tx
    .select()
    .from(dishRecipes)
    .where(inArray(dishRecipes.menuItemId, [...recipeMenuIds]))
    .all();

  if (allRecipes.length === 0) {
    return { movementsInserted: 0, deductedItems: [] };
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

  return { movementsInserted, deductedItems };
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
  const supRows = db
    .select()
    .from(suppliers)
    .where(eq(suppliers.branchId, branchId))
    .orderBy(asc(suppliers.name))
    .all();
  const supplierNames = new Map(supRows.map((s) => [s.id, s.name]));

  const itemRows = db
    .select()
    .from(stockItems)
    .where(eq(stockItems.branchId, branchId))
    .orderBy(asc(stockItems.sku))
    .all();
  const items = itemRows.map((row) => toStockItemDto(row, supplierNames, now));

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

  const supplierNames = loadSupplierNameMap(db, branchId);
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
    item: toStockItemDto(row, supplierNames),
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
        lastCountedAt: now,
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
    return toStockItemDto(row, loadSupplierNameMap(tx, auth.branchId), now);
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
          input.parLevel !== undefined ? toBaseUnits(input.parLevel, nextScale) : existing.parLevelBase,
        minLevelBase:
          input.minLevel !== undefined ? toBaseUnits(input.minLevel, nextScale) : existing.minLevelBase,
        maxLevelBase:
          input.maxLevel !== undefined ? toBaseUnits(input.maxLevel, nextScale) : existing.maxLevelBase,
        reorderQtyBase:
          input.reorderQty !== undefined
            ? toBaseUnits(input.reorderQty, nextScale)
            : existing.reorderQtyBase,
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
    return toStockItemDto(updated, loadSupplierNameMap(tx, auth.branchId), now);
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
): { item: StockItemDto; movement: StockMovementDto | null; applied: boolean } {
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
    return {
      item: toStockItemDto(updated, loadSupplierNameMap(tx, auth.branchId), now),
      movement: null,
      applied: false,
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

  const updated = tx.select().from(stockItems).where(eq(stockItems.id, item.id)).get()!;
  const moveRow =
    ins.changes > 0
      ? tx.select().from(stockMovements).where(eq(stockMovements.id, moveId)).get()
      : null;

  return {
    item: toStockItemDto(updated, loadSupplierNameMap(tx, auth.branchId), now),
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
): { purchaseOrder: PurchaseOrderDto; movementsInserted: number } {
  return db.transaction((tx) => {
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

    const lines = parseJsonArray<PurchaseOrderLineDto>(po.linesJson);
    const now = Date.now();
    let movementsInserted = 0;

    lines.forEach((line, idx) => {
      const item = tx
        .select()
        .from(stockItems)
        .where(and(eq(stockItems.id, line.stockItemId), eq(stockItems.branchId, auth.branchId)))
        .get();
      if (!item) return;

      const refId = `po:${po.id}:line:${idx}`;
      const ins = tx
        .insert(stockMovements)
        .values({
          id: newId(),
          branchId: auth.branchId,
          stockItemId: item.id,
          kind: "purchase",
          qtyDeltaBase: line.qtyBase,
          unitCost: line.unitCost,
          refType: "po",
          refId,
          reason: `Received ${po.poNo}`,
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
            onHandBase: sql`${stockItems.onHandBase} + ${line.qtyBase}`,
            unitCost: line.unitCost,
            expiresAt: nextExpiresAt,
            updatedAt: now,
          })
          .where(eq(stockItems.id, item.id))
          .run();
        movementsInserted += 1;
      }
    });

    tx.update(purchaseOrders)
      .set({ status: "received", receivedAt: now })
      .where(eq(purchaseOrders.id, po.id))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "po_received",
      entityType: "purchase_order",
      entityId: po.id,
      amount: po.totalAmount,
      summary: `Received ${po.poNo} (${movementsInserted} stock movements booked)`,
      meta: { poNo: po.poNo, movementsInserted },
    });

    const updated = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)).get()!;
    return {
      purchaseOrder: toPurchaseOrderDto(updated, loadSupplierNameMap(tx, auth.branchId)),
      movementsInserted,
    };
  });
}
