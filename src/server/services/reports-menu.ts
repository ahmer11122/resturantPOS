import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import type { AddOn } from "@/lib/add-ons";
import {
  type ChartSpec,
  type ReportResult,
  type Row,
  type Tone,
} from "@/lib/report-core";
import type { PosDb } from "@/server/db";
import {
  dishRecipes,
  menuItems,
  menuSections,
  orderLines,
  orders,
} from "@/server/db/schema";
import type { LiveReportCtx, ReportDateRange } from "./reports-ops";

const TIME_ZONE = "Asia/Karachi";
const SQL_CHUNK_SIZE = 500;
const CUSTOM_SECTION_ID = "custom";
const CUSTOM_SECTION_LABEL = "Custom / Open";

export type ReportDaypart = "lunch" | "afternoon" | "dinner" | "late";

const DAYPART_HOURS: Record<ReportDaypart, ReadonlySet<number>> = {
  lunch: new Set([12, 13, 14]),
  afternoon: new Set([15, 16, 17]),
  dinner: new Set([18, 19, 20, 21]),
  late: new Set([22, 23, 0, 1, 2, 3]),
};

const HOUR_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

/**
 * Compatible both before and after `LiveReportCtx` gains `staffIds`, `categories`, and `dayparts`.
 */
export type MenuReportCtx = LiveReportCtx & {
  staffIds?: string[];
  categories?: string[];
  dayparts?: Array<"lunch" | "afternoon" | "dinner" | "late">;
};

export interface ItemSalesAggRow {
  /** `menuItemId` for catalog dishes, or `custom:<name>` for open-price/unlinked lines. */
  key: string;
  menuItemId: string | null;
  name: string;
  sectionId: string;
  sectionLabel: string;
  sectionEmoji: string;
  isDeal: boolean;
  hasRecipe: boolean;
  qty: number;
  orderCount: number;
  gross: number;
  discountShare: number;
  net: number;
  cost: number;
}

export interface CategorySalesAggRow {
  sectionId: string;
  label: string;
  emoji: string;
  qty: number;
  itemCount: number;
  gross: number;
  discountShare: number;
  net: number;
  cost: number;
  hasMissingRecipe: boolean;
}

export interface AddOnSalesAggRow {
  key: string;
  id: string;
  label: string;
  sectionId: string;
  sectionLabel: string;
  unitPrice: number;
  qty: number;
  gross: number;
}

export interface ItemSalesAgg {
  range: ReportDateRange;
  items: ItemSalesAggRow[];
  byKey: Map<string, ItemSalesAggRow>;
  categories: CategorySalesAggRow[];
  addOns: AddOnSalesAggRow[];
  deals: {
    qty: number;
    gross: number;
    discountShare: number;
    net: number;
    cost: number;
  };
  totals: {
    qty: number;
    gross: number;
    discountShare: number;
    net: number;
    cost: number;
    marginPct: number;
    orderCount: number;
    itemsWithoutRecipe: number;
  };
}

function div(a: number, b: number): number {
  return b ? a / b : 0;
}

function localHourKarachi(epochMs: number): number {
  const raw = Number(HOUR_FORMATTER.format(new Date(epochMs)));
  return Number.isFinite(raw) ? raw % 24 : 0;
}

function matchesDaypart(epochMs: number, dayparts?: readonly ReportDaypart[]): boolean {
  if (!dayparts || dayparts.length === 0) return true;
  const hour = localHourKarachi(epochMs);
  return dayparts.some((dp) => DAYPART_HOURS[dp]?.has(hour));
}

function matchesOrderStaff(
  order: { cashierId: string | null; serverId: string | null },
  staffSet: ReadonlySet<string> | null,
): boolean {
  if (!staffSet) return true;
  return (
    (order.cashierId !== null && staffSet.has(order.cashierId)) ||
    (order.serverId !== null && staffSet.has(order.serverId))
  );
}

function parseAddOns(raw: string | null | undefined): AddOn[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is AddOn =>
        x !== null &&
        typeof x === "object" &&
        typeof (x as AddOn).id === "string" &&
        typeof (x as AddOn).label === "string" &&
        typeof (x as AddOn).price === "number" &&
        Number.isFinite((x as AddOn).price),
    );
  } catch {
    return [];
  }
}

function chunkIds<T>(list: readonly T[], size = SQL_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
}

/**
 * Allocates an order-level discount across its kept lines as integer PKR rupees.
 * When `orderSubtotal === grossSum`, uses largest-remainder allocation so shares sum
 * exactly to `min(orderDiscount, grossSum)`. Otherwise scales proportionally against
 * `orderSubtotal` so filtering or partial voided lines never distort another line's share.
 */
function allocateDiscountShares(
  lineGrosses: readonly number[],
  orderSubtotal: number,
  orderDiscount: number,
): number[] {
  const count = lineGrosses.length;
  const shares = new Array<number>(count).fill(0);
  if (count === 0 || orderDiscount <= 0) return shares;

  const grossSum = lineGrosses.reduce((s, g) => s + g, 0);
  if (grossSum <= 0) return shares;

  if (orderSubtotal > 0 && orderSubtotal !== grossSum) {
    const effectiveDiscount = Math.min(orderDiscount, orderSubtotal);
    for (let i = 0; i < count; i += 1) {
      const g = lineGrosses[i];
      if (g <= 0) continue;
      shares[i] = Math.min(g, Math.round((effectiveDiscount * g) / orderSubtotal));
    }
    return shares;
  }

  const target = Math.min(Math.round(orderDiscount), grossSum);
  const remainders: Array<{ index: number; frac: number; gross: number }> = [];
  let assigned = 0;

  for (let i = 0; i < count; i += 1) {
    const g = lineGrosses[i];
    if (g <= 0) continue;
    const exact = (target * g) / grossSum;
    const base = Math.floor(exact);
    shares[i] = base;
    assigned += base;
    remainders.push({ index: i, frac: exact - base, gross: g });
  }

  let leftover = target - assigned;
  if (leftover > 0) {
    remainders.sort((a, b) => b.frac - a.frac || b.gross - a.gross || a.index - b.index);
    for (let k = 0; k < remainders.length && leftover > 0; k += 1) {
      const idx = remainders[k].index;
      if (shares[idx] < lineGrosses[idx]) {
        shares[idx] += 1;
        leftover -= 1;
      }
    }
  }

  return shares;
}

function buildShortLabels(names: readonly string[]): string[] {
  const trimmed = names.map((n) => n.replace(/\s*\(.*\)/, "").trim() || n);
  const counts = new Map<string, number>();
  for (const label of trimmed) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return names.map((orig, i) => ((counts.get(trimmed[i]) ?? 0) > 1 ? orig : trimmed[i]));
}

function emptyAgg(range: ReportDateRange): ItemSalesAgg {
  return {
    range,
    items: [],
    byKey: new Map(),
    categories: [],
    addOns: [],
    deals: { qty: 0, gross: 0, discountShare: 0, net: 0, cost: 0 },
    totals: {
      qty: 0,
      gross: 0,
      discountShare: 0,
      net: 0,
      cost: 0,
      marginPct: 0,
      orderCount: 0,
      itemsWithoutRecipe: 0,
    },
  };
}

function marginTone(marginPct: number): Tone {
  if (marginPct >= 65) return "good";
  if (marginPct >= 55) return "info";
  return "warn";
}

function fmtSignedMoney(amount: number): string {
  const rounded = Math.round(amount);
  return `${rounded < 0 ? "−" : ""}Rs ${Math.abs(rounded).toLocaleString("en-PK")}`;
}

function loadRecipeItemIds(db: PosDb): Set<string> {
  const rows = db.select({ menuItemId: dishRecipes.menuItemId }).from(dishRecipes).all();
  return new Set(rows.map((r) => r.menuItemId));
}

function loadRecipeNoteSuffix(itemsWithoutRecipe: number): string {
  if (itemsWithoutRecipe <= 0) return "";
  return ` ${itemsWithoutRecipe} sold dish${itemsWithoutRecipe === 1 ? "" : "es"} ha${itemsWithoutRecipe === 1 ? "s" : "ve"} no recipe in dish_recipes (cost uses recorded unitCost / menu costPrice).`;
}

/* ------------------------------------------------------------ reusable agg */

export function loadItemSalesAgg(
  db: PosDb,
  ctx: MenuReportCtx,
  range?: ReportDateRange,
): ItemSalesAgg {
  const targetRange = range ?? ctx.range;
  const staffSet = ctx.staffIds && ctx.staffIds.length > 0 ? new Set(ctx.staffIds) : null;
  const categorySet = ctx.categories && ctx.categories.length > 0 ? new Set(ctx.categories) : null;
  const dayparts = ctx.dayparts && ctx.dayparts.length > 0 ? ctx.dayparts : undefined;

  const orderConds = [
    eq(orders.branchId, ctx.branchId),
    eq(orders.status, "closed"),
    gte(orders.businessDate, targetRange.from),
    lte(orders.businessDate, targetRange.to),
  ];
  if (ctx.channels.length > 0) {
    orderConds.push(inArray(orders.serviceType, ctx.channels));
  }

  const orderRows = db
    .select({
      id: orders.id,
      subtotal: orders.subtotal,
      discountAmount: orders.discountAmount,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      closedAt: orders.closedAt,
      openedAt: orders.openedAt,
    })
    .from(orders)
    .where(and(...orderConds))
    .all()
    .filter(
      (o) =>
        matchesOrderStaff(o, staffSet) &&
        matchesDaypart(o.closedAt ?? o.openedAt, dayparts),
    );

  if (orderRows.length === 0) return emptyAgg(targetRange);

  const orderMetaById = new Map(orderRows.map((o) => [o.id, o]));
  const recipeItemIds = loadRecipeItemIds(db);

  interface JoinedLine {
    orderId: string;
    menuItemId: string | null;
    lineName: string;
    addOnsJson: string;
    unitPrice: number;
    unitCost: number;
    qty: number;
    itemName: string | null;
    itemCostPrice: number | null;
    itemIsDeal: number | null;
    sectionId: string | null;
    sectionLabel: string | null;
    sectionEmoji: string | null;
    sectionDeletedAt: number | null;
  }

  const linesByOrder = new Map<string, JoinedLine[]>();
  for (const idChunk of chunkIds(orderRows.map((o) => o.id))) {
    const chunkLines = db
      .select({
        orderId: orderLines.orderId,
        menuItemId: orderLines.menuItemId,
        lineName: orderLines.name,
        addOnsJson: orderLines.addOnsJson,
        unitPrice: orderLines.unitPrice,
        unitCost: orderLines.unitCost,
        qty: orderLines.qty,
        itemName: menuItems.name,
        itemCostPrice: menuItems.costPrice,
        itemIsDeal: menuItems.isDeal,
        sectionId: menuSections.id,
        sectionLabel: menuSections.label,
        sectionEmoji: menuSections.emoji,
        sectionDeletedAt: menuSections.deletedAt,
      })
      .from(orderLines)
      .leftJoin(menuItems, eq(orderLines.menuItemId, menuItems.id))
      .leftJoin(menuSections, eq(menuItems.sectionId, menuSections.id))
      .where(inArray(orderLines.orderId, idChunk))
      .all();

    for (const line of chunkLines) {
      const bucket = linesByOrder.get(line.orderId);
      if (bucket) bucket.push(line);
      else linesByOrder.set(line.orderId, [line]);
    }
  }

  interface MutableItem {
    key: string;
    menuItemId: string | null;
    name: string;
    sectionId: string;
    sectionLabel: string;
    sectionEmoji: string;
    isDeal: boolean;
    hasRecipe: boolean;
    qty: number;
    orderIds: Set<string>;
    gross: number;
    discountShare: number;
    net: number;
    cost: number;
  }

  interface MutableCategory {
    sectionId: string;
    label: string;
    emoji: string;
    qty: number;
    itemKeys: Set<string>;
    gross: number;
    discountShare: number;
    net: number;
    cost: number;
    hasMissingRecipe: boolean;
  }

  const itemMap = new Map<string, MutableItem>();
  const categoryMap = new Map<string, MutableCategory>();
  const addOnMap = new Map<string, AddOnSalesAggRow>();
  const matchingOrderIds = new Set<string>();
  const deals = { qty: 0, gross: 0, discountShare: 0, net: 0, cost: 0 };

  for (const [orderId, rawLines] of linesByOrder.entries()) {
    const order = orderMetaById.get(orderId);
    if (!order) continue;

    const keptEntries = rawLines
      .map((line) => {
        // order_lines.qty already excludes voided qty (orders.ts decrements qty on void).
        const kept = Math.max(0, line.qty);
        return { line, kept, gross: kept * Math.max(0, line.unitPrice) };
      })
      .filter((e) => e.kept > 0);

    if (keptEntries.length === 0) continue;

    // Allocate discount across ALL kept lines of the order before applying category filter
    const discountShares = allocateDiscountShares(
      keptEntries.map((e) => e.gross),
      Math.max(0, order.subtotal),
      Math.max(0, order.discountAmount),
    );

    for (let i = 0; i < keptEntries.length; i += 1) {
      const { line, kept, gross } = keptEntries[i];
      const sectionActive = line.sectionId !== null && line.sectionDeletedAt === null;
      const sectionId = sectionActive ? line.sectionId! : CUSTOM_SECTION_ID;
      const sectionLabel = sectionActive
        ? (line.sectionLabel?.trim() || CUSTOM_SECTION_LABEL)
        : CUSTOM_SECTION_LABEL;
      const sectionEmoji = sectionActive ? (line.sectionEmoji ?? "") : "";

      if (categorySet && !categorySet.has(sectionId)) continue;

      const discountShare = discountShares[i];
      const net = gross - discountShare;
      const unitCost = Math.max(0, line.unitCost || line.itemCostPrice || 0);
      const cost = kept * unitCost;
      const trimmedName = line.itemName?.trim() || line.lineName.trim() || "Custom item";
      const key = line.menuItemId ?? `custom:${trimmedName}`;
      const isDeal = line.itemIsDeal === 1;
      const hasRecipe = line.menuItemId !== null && recipeItemIds.has(line.menuItemId);

      matchingOrderIds.add(orderId);

      const existingItem = itemMap.get(key);
      if (existingItem) {
        existingItem.qty += kept;
        existingItem.orderIds.add(orderId);
        existingItem.gross += gross;
        existingItem.discountShare += discountShare;
        existingItem.net += net;
        existingItem.cost += cost;
      } else {
        itemMap.set(key, {
          key,
          menuItemId: line.menuItemId,
          name: trimmedName,
          sectionId,
          sectionLabel,
          sectionEmoji,
          isDeal,
          hasRecipe,
          qty: kept,
          orderIds: new Set([orderId]),
          gross,
          discountShare,
          net,
          cost,
        });
      }

      const existingCat = categoryMap.get(sectionId);
      if (existingCat) {
        existingCat.qty += kept;
        existingCat.itemKeys.add(key);
        existingCat.gross += gross;
        existingCat.discountShare += discountShare;
        existingCat.net += net;
        existingCat.cost += cost;
        if (!hasRecipe) existingCat.hasMissingRecipe = true;
      } else {
        categoryMap.set(sectionId, {
          sectionId,
          label: sectionLabel,
          emoji: sectionEmoji,
          qty: kept,
          itemKeys: new Set([key]),
          gross,
          discountShare,
          net,
          cost,
          hasMissingRecipe: !hasRecipe,
        });
      }

      if (isDeal) {
        deals.qty += kept;
        deals.gross += gross;
        deals.discountShare += discountShare;
        deals.net += net;
        deals.cost += cost;
      }

      for (const addOn of parseAddOns(line.addOnsJson)) {
        const addKey = `${sectionId}|${addOn.id}`;
        const addPrice = Math.max(0, Math.round(addOn.price));
        const addGross = kept * addPrice;
        const existingAdd = addOnMap.get(addKey);
        if (existingAdd) {
          existingAdd.qty += kept;
          existingAdd.gross += addGross;
        } else {
          addOnMap.set(addKey, {
            key: addKey,
            id: addOn.id,
            label: addOn.label,
            sectionId,
            sectionLabel,
            unitPrice: addPrice,
            qty: kept,
            gross: addGross,
          });
        }
      }
    }
  }

  const items: ItemSalesAggRow[] = [...itemMap.values()]
    .map((m) => ({
      key: m.key,
      menuItemId: m.menuItemId,
      name: m.name,
      sectionId: m.sectionId,
      sectionLabel: m.sectionLabel,
      sectionEmoji: m.sectionEmoji,
      isDeal: m.isDeal,
      hasRecipe: m.hasRecipe,
      qty: m.qty,
      orderCount: m.orderIds.size,
      gross: m.gross,
      discountShare: m.discountShare,
      net: m.net,
      cost: m.cost,
    }))
    .sort((a, b) => b.net - a.net || b.qty - a.qty || a.name.localeCompare(b.name));

  const byKey = new Map(items.map((item) => [item.key, item]));

  const categories: CategorySalesAggRow[] = [...categoryMap.values()]
    .map((c) => ({
      sectionId: c.sectionId,
      label: c.label,
      emoji: c.emoji,
      qty: c.qty,
      itemCount: c.itemKeys.size,
      gross: c.gross,
      discountShare: c.discountShare,
      net: c.net,
      cost: c.cost,
      hasMissingRecipe: c.hasMissingRecipe,
    }))
    .sort((a, b) => b.net - a.net || b.qty - a.qty || a.label.localeCompare(b.label));

  const addOns = [...addOnMap.values()].sort(
    (a, b) => b.qty - a.qty || b.gross - a.gross || a.label.localeCompare(b.label),
  );

  let totalQty = 0;
  let totalGross = 0;
  let totalDiscountShare = 0;
  let totalNet = 0;
  let totalCost = 0;
  let itemsWithoutRecipe = 0;

  for (const item of items) {
    totalQty += item.qty;
    totalGross += item.gross;
    totalDiscountShare += item.discountShare;
    totalNet += item.net;
    totalCost += item.cost;
    if (!item.hasRecipe) itemsWithoutRecipe += 1;
  }

  return {
    range: targetRange,
    items,
    byKey,
    categories,
    addOns,
    deals,
    totals: {
      qty: totalQty,
      gross: totalGross,
      discountShare: totalDiscountShare,
      net: totalNet,
      cost: totalCost,
      marginPct: totalNet > 0 ? div(totalNet - totalCost, totalNet) * 100 : 0,
      orderCount: matchingOrderIds.size,
      itemsWithoutRecipe,
    },
  };
}

/* ------------------------------------------------------------ item-sales */

export function buildItemSalesReport(db: PosDb, ctx: MenuReportCtx): ReportResult {
  const cur = loadItemSalesAgg(db, ctx, ctx.range);
  const prev = ctx.prevRange ? loadItemSalesAgg(db, ctx, ctx.prevRange) : null;

  const topByQty = [...cur.items].sort(
    (a, b) => b.qty - a.qty || b.net - a.net || a.name.localeCompare(b.name),
  )[0];

  const rows: Row[] = cur.items.map((item, idx) => {
    const p = prev?.byKey.get(item.key);
    const margin = item.net > 0 ? div(item.net - item.cost, item.net) * 100 : 0;
    return {
      id: item.key,
      label: item.name,
      sub: item.sectionLabel,
      best: idx === 0 && item.net > 0,
      cells: {
        qty: item.qty,
        gross: item.gross,
        disc: item.discountShare,
        net: item.net,
        cost: item.cost,
        margin,
      },
      prev: prev ? { qty: p?.qty ?? 0, net: p?.net ?? 0, cost: p?.cost ?? 0 } : null,
      tones: item.net > 0 ? { margin: marginTone(margin) } : undefined,
    };
  });

  const top12 = cur.items.slice(0, 12);
  const chart: ChartSpec | undefined =
    top12.length > 0
      ? {
          labels: buildShortLabels(top12.map((x) => x.name)),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "qty", label: "Qty sold", fmt: "count" },
          ],
          cur: {
            net: top12.map((x) => x.net),
            qty: top12.map((x) => x.qty),
          },
          prev: prev
            ? {
                net: top12.map((x) => prev.byKey.get(x.key)?.net ?? 0),
                qty: top12.map((x) => prev.byKey.get(x.key)?.qty ?? 0),
              }
            : null,
          best: top12[0].net > 0 ? 0 : undefined,
        }
      : undefined;

  const foodCostPct = cur.totals.net > 0 ? div(cur.totals.cost, cur.totals.net) * 100 : 0;
  const prevFoodCostPct =
    prev && prev.totals.net > 0 ? div(prev.totals.cost, prev.totals.net) * 100 : null;

  return {
    live: true,
    kpis: [
      {
        id: "qty",
        label: "Items sold",
        value: cur.totals.qty,
        prev: prev ? prev.totals.qty : null,
        fmt: "count",
        metric: "qty",
        sub: cur.totals.orderCount > 0 ? `across ${cur.totals.orderCount.toLocaleString("en-PK")} bills` : "no closed bills",
      },
      {
        id: "net",
        label: "Item sales",
        value: cur.totals.net,
        prev: prev ? prev.totals.net : null,
        fmt: "money",
        metric: "net",
        sub:
          cur.totals.discountShare > 0
            ? `Rs ${cur.totals.discountShare.toLocaleString("en-PK")} discounts`
            : "no discounts",
      },
      {
        id: "cost",
        label: "Food cost",
        value: foodCostPct,
        prev: prevFoodCostPct,
        fmt: "pct",
        good: "down",
        sub: `Rs ${cur.totals.cost.toLocaleString("en-PK")}${
          cur.totals.itemsWithoutRecipe > 0
            ? ` · ${cur.totals.itemsWithoutRecipe} no recipe`
            : ""
        }`,
      },
      {
        id: "top",
        label: "Best seller",
        value: topByQty?.qty ?? 0,
        fmt: "count",
        good: "none",
        sub: topByQty ? `${topByQty.name} · sold` : "No sales in this period",
      },
    ],
    chart,
    firstCol: "Item",
    columns: [
      { key: "qty", label: "Qty", fmt: "count" },
      { key: "gross", label: "Gross", fmt: "money", optional: true },
      { key: "disc", label: "Discounts", fmt: "money", minus: true, muted: true, optional: true },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
      { key: "share", label: "Share", fmt: "pct", share: "net" },
      { key: "cost", label: "Cost", fmt: "money", muted: true, optional: true },
      { key: "margin", label: "Margin", fmt: "pct" },
      { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
    ],
    rows,
    total:
      rows.length > 0
        ? {
            id: "total",
            label: "Total",
            cells: {
              qty: cur.totals.qty,
              gross: cur.totals.gross,
              disc: cur.totals.discountShare,
              net: cur.totals.net,
              cost: cur.totals.cost,
              margin: cur.totals.marginPct,
            },
            prev: prev
              ? { qty: prev.totals.qty, net: prev.totals.net, cost: prev.totals.cost }
              : null,
          }
        : undefined,
    note:
      rows.length === 0
        ? "No closed-order item sales recorded for these dates and filters."
        : `Live product mix from closed orders in SQLite. Order-level discounts are allocated proportionally across kept line items (integer PKR). Chart shows top ${top12.length} dish${top12.length === 1 ? "" : "es"} by net sales.${loadRecipeNoteSuffix(cur.totals.itemsWithoutRecipe)}`,
  };
}

/* ------------------------------------------------------------ category-sales */

export function buildCategorySalesReport(db: PosDb, ctx: MenuReportCtx): ReportResult {
  const cur = loadItemSalesAgg(db, ctx, ctx.range);
  const prev = ctx.prevRange ? loadItemSalesAgg(db, ctx, ctx.prevRange) : null;
  const prevByCat = new Map((prev?.categories ?? []).map((c) => [c.sectionId, c]));

  const rows: Row[] = cur.categories.map((cat, idx) => {
    const p = prevByCat.get(cat.sectionId);
    const margin = cat.net > 0 ? div(cat.net - cat.cost, cat.net) * 100 : 0;
    return {
      id: cat.sectionId,
      label: cat.label,
      sub: `${cat.itemCount} item${cat.itemCount === 1 ? "" : "s"}`,
      best: idx === 0 && cat.net > 0,
      cells: {
        qty: cat.qty,
        gross: cat.gross,
        disc: cat.discountShare,
        net: cat.net,
        cost: cat.cost,
        margin,
      },
      prev: prev ? { qty: p?.qty ?? 0, net: p?.net ?? 0, cost: p?.cost ?? 0 } : null,
      tones: cat.net > 0 ? { margin: marginTone(margin) } : undefined,
    };
  });

  const chart: ChartSpec | undefined =
    cur.categories.length > 0
      ? {
          labels: cur.categories.map((c) => c.label),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "qty", label: "Qty sold", fmt: "count" },
          ],
          cur: {
            net: cur.categories.map((c) => c.net),
            qty: cur.categories.map((c) => c.qty),
          },
          prev: prev
            ? {
                net: cur.categories.map((c) => prevByCat.get(c.sectionId)?.net ?? 0),
                qty: cur.categories.map((c) => prevByCat.get(c.sectionId)?.qty ?? 0),
              }
            : null,
          best: cur.categories[0].net > 0 ? 0 : undefined,
        }
      : undefined;

  const topCat = cur.categories[0];
  const grossProfit = cur.totals.net - cur.totals.cost;

  return {
    live: true,
    kpis: [
      {
        id: "net",
        label: "Category sales",
        value: cur.totals.net,
        prev: prev ? prev.totals.net : null,
        fmt: "money",
        metric: "net",
        sub: `${cur.categories.length} categor${cur.categories.length === 1 ? "y" : "ies"} with sales`,
      },
      {
        id: "qty",
        label: "Items sold",
        value: cur.totals.qty,
        prev: prev ? prev.totals.qty : null,
        fmt: "count",
        metric: "qty",
      },
      {
        id: "margin",
        label: "Gross margin",
        value: cur.totals.marginPct,
        prev: prev ? prev.totals.marginPct : null,
        fmt: "pct",
        good: "up",
        sub: `${fmtSignedMoney(grossProfit)} gross profit`,
      },
      {
        id: "top",
        label: "Top category",
        value: topCat?.net ?? 0,
        fmt: "money",
        good: "none",
        sub: topCat
          ? `${topCat.label} · ${Math.round(div(topCat.net, cur.totals.net) * 100)}% share`
          : "No sales in this period",
      },
    ],
    chart,
    firstCol: "Category",
    columns: [
      { key: "qty", label: "Qty", fmt: "count" },
      { key: "gross", label: "Gross", fmt: "money", optional: true },
      { key: "disc", label: "Discounts", fmt: "money", minus: true, muted: true, optional: true },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
      { key: "share", label: "Share", fmt: "pct", share: "net" },
      { key: "cost", label: "Cost", fmt: "money", muted: true, optional: true },
      { key: "margin", label: "Margin", fmt: "pct" },
      { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
    ],
    rows,
    total:
      rows.length > 0
        ? {
            id: "total",
            label: "Total",
            cells: {
              qty: cur.totals.qty,
              gross: cur.totals.gross,
              disc: cur.totals.discountShare,
              net: cur.totals.net,
              cost: cur.totals.cost,
              margin: cur.totals.marginPct,
            },
            prev: prev
              ? { qty: prev.totals.qty, net: prev.totals.net, cost: prev.totals.cost }
              : null,
          }
        : undefined,
    note:
      rows.length === 0
        ? "No closed-order category sales recorded for these dates and filters."
        : `Live sales grouped by menu_sections from closed orders in SQLite. Open-price or deleted-section lines are grouped under "${CUSTOM_SECTION_LABEL}". Discounts allocated proportionally (integer PKR).${loadRecipeNoteSuffix(cur.totals.itemsWithoutRecipe)}`,
  };
}

/* ------------------------------------------------------------ top-slow */

export function buildTopSlowReport(db: PosDb, ctx: MenuReportCtx): ReportResult {
  const cur = loadItemSalesAgg(db, ctx, ctx.range);
  const prev = ctx.prevRange ? loadItemSalesAgg(db, ctx, ctx.prevRange) : null;
  const days = Math.max(1, ctx.days);
  const categorySet = ctx.categories && ctx.categories.length > 0 ? new Set(ctx.categories) : null;

  const activeItems = db
    .select({
      id: menuItems.id,
      name: menuItems.name,
      sectionId: menuSections.id,
      sectionLabel: menuSections.label,
      sectionDeletedAt: menuSections.deletedAt,
    })
    .from(menuItems)
    .leftJoin(menuSections, eq(menuItems.sectionId, menuSections.id))
    .where(isNull(menuItems.deletedAt))
    .all()
    .map((m) => {
      const sectionActive = m.sectionId !== null && m.sectionDeletedAt === null;
      return {
        id: m.id,
        name: m.name,
        sectionId: sectionActive ? m.sectionId! : CUSTOM_SECTION_ID,
        sectionLabel: sectionActive
          ? (m.sectionLabel?.trim() || CUSTOM_SECTION_LABEL)
          : CUSTOM_SECTION_LABEL,
      };
    })
    .filter((m) => !categorySet || categorySet.has(m.sectionId));

  const zeroSalesItems = activeItems
    .filter((item) => {
      const sold = cur.byKey.get(item.id);
      return !sold || sold.qty <= 0;
    })
    .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || a.name.localeCompare(b.name));

  const sold = cur.items;
  const byQtyDesc = [...sold].sort(
    (a, b) => b.qty - a.qty || b.net - a.net || a.name.localeCompare(b.name),
  );
  const byQtyAsc = [...sold].sort(
    (a, b) => a.qty - b.qty || a.net - b.net || a.name.localeCompare(b.name),
  );
  const byNetDesc = [...sold].sort(
    (a, b) => b.net - a.net || b.qty - a.qty || a.name.localeCompare(b.name),
  );
  const byNetAsc = [...sold].sort(
    (a, b) => a.net - b.net || a.qty - b.qty || a.name.localeCompare(b.name),
  );

  const qtyRank = new Map(byQtyDesc.map((x, i) => [x.key, i + 1]));
  const netRank = new Map(byNetDesc.map((x, i) => [x.key, i + 1]));

  const top10Qty = new Set(byQtyDesc.slice(0, 10).map((x) => x.key));
  const top10Net = new Set(byNetDesc.slice(0, 10).map((x) => x.key));
  const bot10Qty = new Set(byQtyAsc.slice(0, 10).map((x) => x.key));
  const bot10Net = new Set(byNetAsc.slice(0, 10).map((x) => x.key));

  const topSelected = byQtyDesc.filter((x) => top10Qty.has(x.key) || top10Net.has(x.key));
  const topSelectedKeys = new Set(topSelected.map((x) => x.key));
  const slowSelected = byQtyAsc
    .filter((x) => !topSelectedKeys.has(x.key) && (bot10Qty.has(x.key) || bot10Net.has(x.key)))
    .reverse();

  const bucketOf = (key: string): string => {
    const inTq = top10Qty.has(key);
    const inTn = top10Net.has(key);
    if (inTq && inTn) return "Top 10 · qty & net";
    if (inTq) return "Top 10 · qty";
    if (inTn) return "Top 10 · net";
    const inBq = bot10Qty.has(key);
    const inBn = bot10Net.has(key);
    if (inBq && inBn) return "Bottom 10 · qty & net";
    if (inBq) return "Bottom 10 · qty";
    return "Bottom 10 · net";
  };

  const rows: Row[] = [
    ...topSelected.map((item, idx) => {
      const p = prev?.byKey.get(item.key);
      return {
        id: item.key,
        label: item.name,
        sub: item.sectionLabel,
        best: idx === 0 && item.qty > 0,
        cells: {
          qtyRank: qtyRank.get(item.key) ?? "",
          netRank: netRank.get(item.key) ?? "",
          qty: item.qty,
          perDay: div(item.qty, days),
          net: item.net,
          list: bucketOf(item.key),
          status: "Top seller",
        },
        prev: prev ? { qty: p?.qty ?? 0, net: p?.net ?? 0 } : null,
        tones: { status: "good" as Tone },
      };
    }),
    ...slowSelected.map((item) => {
      const p = prev?.byKey.get(item.key);
      return {
        id: item.key,
        label: item.name,
        sub: item.sectionLabel,
        cells: {
          qtyRank: qtyRank.get(item.key) ?? "",
          netRank: netRank.get(item.key) ?? "",
          qty: item.qty,
          perDay: div(item.qty, days),
          net: item.net,
          list: bucketOf(item.key),
          status: "Slow mover",
        },
        prev: prev ? { qty: p?.qty ?? 0, net: p?.net ?? 0 } : null,
        tones: { status: "warn" as Tone },
      };
    }),
    ...zeroSalesItems.map((item) => {
      const p = prev?.byKey.get(item.id);
      return {
        id: item.id,
        label: item.name,
        sub: item.sectionLabel,
        cells: {
          qtyRank: "",
          netRank: "",
          qty: 0,
          perDay: 0,
          net: 0,
          list: "Active menu · 0 sold",
          status: "Zero sales",
        },
        prev: prev ? { qty: p?.qty ?? 0, net: p?.net ?? 0 } : null,
        tones: { status: "bad" as Tone },
      };
    }),
  ];

  // Chart highlights top 8 sellers and bottom 4 sold items (deduped) when sales exist
  const chartItems: ItemSalesAggRow[] = [];
  const chartSeen = new Set<string>();
  for (const item of [...byQtyDesc.slice(0, 8), ...byQtyAsc.slice(0, 4).reverse()]) {
    if (!chartSeen.has(item.key)) {
      chartSeen.add(item.key);
      chartItems.push(item);
    }
  }

  const chart: ChartSpec | undefined =
    chartItems.length > 0
      ? {
          labels: buildShortLabels(chartItems.map((x) => x.name)),
          metrics: [
            { key: "qty", label: "Plates sold", fmt: "count" },
            { key: "net", label: "Net sales", fmt: "money" },
          ],
          cur: {
            qty: chartItems.map((x) => x.qty),
            net: chartItems.map((x) => x.net),
          },
          prev: prev
            ? {
                qty: chartItems.map((x) => prev.byKey.get(x.key)?.qty ?? 0),
                net: chartItems.map((x) => prev.byKey.get(x.key)?.net ?? 0),
              }
            : null,
          best: chartItems[0].qty > 0 ? 0 : undefined,
        }
      : undefined;

  const middleCount = Math.max(0, sold.length - topSelected.length - slowSelected.length);
  const deadWeightPct =
    activeItems.length > 0 ? Math.round(div(zeroSalesItems.length, activeItems.length) * 100) : 0;

  let note: string;
  if (sold.length === 0) {
    note =
      zeroSalesItems.length > 0
        ? `No closed-order sales in this period. Showing all ${zeroSalesItems.length} active menu item${zeroSalesItems.length === 1 ? "" : "s"} with 0 sales.`
        : "No closed-order sales and no active menu items matched these filters.";
  } else {
    note = `Shows the union of Top 10 and Bottom 10 sold items by qty and by net sales, plus all ${zeroSalesItems.length} active non-deleted menu item${zeroSalesItems.length === 1 ? "" : "s"} with zero sales.${
      middleCount > 0
        ? ` ${middleCount} middle-ranked sold item${middleCount === 1 ? "" : "s"} are omitted from the rows (totals cover all ${sold.length} sold items).`
        : ""
    } Chart shows top 8 and bottom 4 sold items by qty.`;
  }

  return {
    live: true,
    kpis: [
      {
        id: "top",
        label: "Best seller",
        value: byQtyDesc[0]?.qty ?? 0,
        fmt: "count",
        good: "none",
        sub: byQtyDesc[0] ? `${byQtyDesc[0].name} · sold` : "No sales in this period",
      },
      {
        id: "topNet",
        label: "Top earner",
        value: byNetDesc[0]?.net ?? 0,
        fmt: "money",
        good: "none",
        sub: byNetDesc[0] ? byNetDesc[0].name : "No sales in this period",
      },
      {
        id: "slow",
        label: "Slowest sold",
        value: byQtyAsc[0]?.qty ?? 0,
        fmt: "count",
        good: "none",
        sub: byQtyAsc[0] ? `${byQtyAsc[0].name} · sold` : "No sales in this period",
      },
      {
        id: "zero",
        label: "Zero-sales items",
        value: zeroSalesItems.length,
        fmt: "count",
        good: "down",
        sub:
          activeItems.length > 0
            ? `${deadWeightPct}% of ${activeItems.length} active items`
            : "No active menu items",
      },
    ],
    chart,
    firstCol: "Item",
    columns: [
      { key: "qtyRank", label: "Qty rank", fmt: "count", optional: true },
      { key: "netRank", label: "Net rank", fmt: "count", optional: true },
      { key: "qty", label: "Plates", fmt: "count", strong: true },
      { key: "perDay", label: "Per day", fmt: "count", optional: true },
      { key: "net", label: "Net sales", fmt: "money" },
      { key: "dQty", label: "vs before", fmt: "pct", delta: "qty" },
      { key: "list", label: "Bucket", fmt: "text", left: true, optional: true },
      { key: "status", label: "Status", fmt: "text" },
    ],
    rows,
    total:
      sold.length > 0
        ? {
            id: "total",
            label: `All sold items (${sold.length})`,
            cells: {
              qtyRank: "",
              netRank: "",
              qty: cur.totals.qty,
              perDay: div(cur.totals.qty, days),
              net: cur.totals.net,
              list: zeroSalesItems.length > 0 ? `${zeroSalesItems.length} zero sales` : "",
              status: "",
            },
            prev: prev ? { qty: prev.totals.qty, net: prev.totals.net } : null,
          }
        : undefined,
    note,
  };
}
