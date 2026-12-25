import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import {
  bestIndex,
  periodName,
  type ReportResult,
  type Row,
  type Tone,
} from "@/lib/report-core";
import type { PosDb } from "@/server/db";
import {
  dishRecipes,
  menuItems,
  orderLines,
  orderPayments,
  orderRefunds,
  orders,
  settings,
} from "@/server/db/schema";
import {
  localHourKarachi,
  matchesDaypart,
  matchesOrderStaff,
  type LiveReportCtx,
  type ReportBucket,
  type ReportChannel,
  type ReportDateRange,
} from "./reports-ops";

const DAY_MS = 86_400_000;
const TIME_ZONE = "Asia/Karachi";
const SQL_CHUNK_SIZE = 450;
const VALID_CHANNELS: readonly ReportChannel[] = [
  "dine-in",
  "takeaway",
  "delivery",
  "foodpanda",
];

const CHANNEL_META: Record<ReportChannel, { label: string; color: string }> = {
  "dine-in": { label: "Dine-in", color: "#ea580c" },
  takeaway: { label: "Takeaway", color: "#2563eb" },
  delivery: { label: "Delivery", color: "#16a34a" },
  foodpanda: { label: "Foodpanda", color: "#ec4899" },
};

function div(a: number, b: number): number {
  return b ? a / b : 0;
}

function parseUtcDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function chunkIds<T>(items: readonly T[], size = SQL_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function isCompOrder(order: {
  discountPct: number;
  total: number;
  subtotal: number;
}): boolean {
  return order.discountPct >= 100 || (order.total === 0 && order.subtotal > 0);
}

function filterNoteSuffix(
  ctx: LiveReportCtx,
  opts?: { refundsExcludedOnCat?: boolean },
): string {
  const parts: string[] = [];
  if (ctx.categories && ctx.categories.length > 0) {
    parts.push(
      opts?.refundsExcludedOnCat
        ? "Filtered by menu category (line-level proportional allocation; order-level refunds excluded)."
        : "Filtered by menu category (line-level proportional allocation).",
    );
  }
  if (ctx.staffIds && ctx.staffIds.length > 0) {
    parts.push("Filtered by selected staff.");
  }
  if (ctx.dayparts && ctx.dayparts.length > 0) {
    parts.push(`Filtered by daypart (${ctx.dayparts.join(", ")}).`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function recipeCoverageNote(missingCount: number): string {
  if (missingCount <= 0) return "";
  return ` Recipe-based estimate · ${missingCount} sold dish${missingCount === 1 ? " has" : "es have"} no recipe (cost uses recorded unitCost / menu costPrice).`;
}

function loadRecipeItemIds(db: PosDb): Set<string> {
  const rows = db.select({ menuItemId: dishRecipes.menuItemId }).from(dishRecipes).all();
  return new Set(rows.map((r) => r.menuItemId));
}

function loadRefundRowsForRange(
  db: PosDb,
  ctx: LiveReportCtx,
  range: ReportDateRange,
) {
  const windowStart = parseUtcDate(range.from) - DAY_MS;
  const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
  const conds = [
    eq(orderRefunds.branchId, ctx.branchId),
    gte(orderRefunds.createdAt, windowStart),
    lte(orderRefunds.createdAt, windowEnd),
  ];
  if (ctx.channels.length > 0) {
    conds.push(inArray(orders.serviceType, ctx.channels));
  }
  return db
    .select({
      orderId: orderRefunds.orderId,
      amount: orderRefunds.amount,
      createdAt: orderRefunds.createdAt,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      voidedById: orders.voidedById,
    })
    .from(orderRefunds)
    .innerJoin(orders, eq(orderRefunds.orderId, orders.id))
    .where(and(...conds))
    .all()
    .map((r) => ({
      ...r,
      businessDate: getBusinessDate(r.createdAt, ctx.dayClosesAt, TIME_ZONE),
      hour: localHourKarachi(r.createdAt),
    }))
    .filter(
      (r) =>
        r.businessDate >= range.from &&
        r.businessDate <= range.to &&
        matchesOrderStaff(r, ctx.staffIds) &&
        matchesDaypart(r.createdAt, ctx.dayparts),
    );
}

interface ClosedOrderLineAgg {
  gross: number;
  cost: number;
  ratio: number;
  discountShare: number;
  partialVoidValue: number;
  partialVoidLines: number;
}

/**
 * Loads line-level kept gross, COGS, partial-void value, and missing-recipe item keys
 * across the given closed orders. `order_lines.qty` already excludes voided quantity
 * (orders.ts decrements `qty` and increments `voidedQty` on void).
 */
function loadOrderLineAgg(
  db: PosDb,
  orderRows: ReadonlyArray<{ id: string; subtotal: number; discountAmount: number }>,
  categorySet: ReadonlySet<string> | null,
  recipeItemIds: ReadonlySet<string>,
): {
  byOrder: Map<string, ClosedOrderLineAgg>;
  missingRecipeKeys: Set<string>;
} {
  const byOrder = new Map<string, ClosedOrderLineAgg>();
  const missingRecipeKeys = new Set<string>();
  if (orderRows.length === 0) return { byOrder, missingRecipeKeys };

  const orderMeta = new Map(orderRows.map((o) => [o.id, o]));
  for (const idChunk of chunkIds(orderRows.map((o) => o.id))) {
    const lines = db
      .select({
        orderId: orderLines.orderId,
        menuItemId: orderLines.menuItemId,
        name: orderLines.name,
        qty: orderLines.qty,
        voidedQty: orderLines.voidedQty,
        unitPrice: orderLines.unitPrice,
        unitCost: orderLines.unitCost,
        itemCostPrice: menuItems.costPrice,
        sectionId: menuItems.sectionId,
      })
      .from(orderLines)
      .leftJoin(menuItems, eq(orderLines.menuItemId, menuItems.id))
      .where(inArray(orderLines.orderId, idChunk))
      .all();

    for (const line of lines) {
      if (categorySet && (!line.sectionId || !categorySet.has(line.sectionId))) {
        continue;
      }
      const order = orderMeta.get(line.orderId);
      if (!order) continue;

      const kept = Math.max(0, line.qty);
      const voided = Math.max(0, line.voidedQty);
      const unitPrice = Math.max(0, line.unitPrice);
      const unitCost = Math.max(0, line.unitCost || line.itemCostPrice || 0);
      const lineGross = kept * unitPrice;
      const lineCost = kept * unitCost;
      const lineVoidVal = voided * unitPrice;

      if (kept > 0) {
        const hasRecipe = line.menuItemId !== null && recipeItemIds.has(line.menuItemId);
        if (!hasRecipe) {
          missingRecipeKeys.add(line.menuItemId ?? `custom:${line.name.trim() || "Custom item"}`);
        }
      }

      const prev = byOrder.get(line.orderId);
      if (prev) {
        prev.gross += lineGross;
        prev.cost += lineCost;
        prev.partialVoidValue += lineVoidVal;
        if (voided > 0) prev.partialVoidLines += 1;
      } else {
        byOrder.set(line.orderId, {
          gross: lineGross,
          cost: lineCost,
          ratio: 0,
          discountShare: 0,
          partialVoidValue: lineVoidVal,
          partialVoidLines: voided > 0 ? 1 : 0,
        });
      }
    }
  }

  for (const [orderId, agg] of byOrder.entries()) {
    const order = orderMeta.get(orderId)!;
    const ratio = order.subtotal > 0 ? Math.min(1, agg.gross / order.subtotal) : 0;
    const discountShare = Math.min(
      agg.gross,
      Math.min(Math.max(0, order.discountAmount), Math.round(Math.max(0, order.discountAmount) * ratio)),
    );
    agg.ratio = ratio;
    agg.discountShare = discountShare;
  }

  return { byOrder, missingRecipeKeys };
}

function matchesBucket(
  ctx: LiveReportCtx,
  bucket: ReportBucket,
  businessDate: string,
  hour: number,
): boolean {
  if (ctx.groupBy === "hour") {
    return businessDate === bucket.from && hour === Number(bucket.key);
  }
  return businessDate >= bucket.from && businessDate <= bucket.to;
}

/* ------------------------------------------------------------ kpi-dashboard */

export function buildKpiDashboardReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const categorySet = ctx.categories && ctx.categories.length > 0 ? new Set(ctx.categories) : null;
  const hasCategories = categorySet !== null;
  const recipeItemIds = loadRecipeItemIds(db);

  const aggregate = (range: ReportDateRange, buckets: ReportBucket[]) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) {
      conds.push(inArray(orders.serviceType, ctx.channels));
    }

    const closed = db
      .select({
        id: orders.id,
        serviceType: orders.serviceType,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        guests: orders.guests,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        businessDate: orders.businessDate,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );

    const { byOrder, missingRecipeKeys } = loadOrderLineAgg(
      db,
      closed,
      categorySet,
      recipeItemIds,
    );

    const scopedOrders = hasCategories
      ? closed.filter((o) => (byOrder.get(o.id)?.gross ?? 0) > 0)
      : closed;

    const refundRows = hasCategories ? [] : loadRefundRowsForRange(db, ctx, range);

    const perBucket = buckets.map((b) => {
      let gross = 0;
      let discounts = 0;
      let cost = 0;
      let orderCount = 0;
      let guests = 0;
      let refunds = 0;

      for (const o of scopedOrders) {
        const hr = localHourKarachi(o.closedAt ?? o.openedAt);
        if (!matchesBucket(ctx, b, o.businessDate, hr)) continue;
        const lineAgg = byOrder.get(o.id);
        gross += hasCategories ? (lineAgg?.gross ?? 0) : Math.max(0, o.subtotal);
        discounts += hasCategories ? (lineAgg?.discountShare ?? 0) : Math.max(0, o.discountAmount);
        cost += lineAgg?.cost ?? 0;
        guests += Math.max(0, o.guests);
        orderCount += 1;
      }

      for (const r of refundRows) {
        if (matchesBucket(ctx, b, r.businessDate, r.hour)) {
          refunds += Math.max(0, r.amount);
        }
      }

      const net = gross - discounts - refunds;
      const profit = net - cost;
      return {
        orders: orderCount,
        guests,
        aov: orderCount > 0 ? Math.round(net / orderCount) : 0,
        gross,
        discounts,
        refunds,
        net,
        cost,
        profit,
        foodCost: net > 0 ? div(cost, net) * 100 : 0,
      };
    });

    const channelMap = new Map<ReportChannel, { net: number; orders: number }>();
    let totalGross = 0;
    let totalDiscounts = 0;
    let totalCost = 0;
    let totalGuests = 0;
    let totalOrders = 0;

    for (const o of scopedOrders) {
      const lineAgg = byOrder.get(o.id);
      const oGross = hasCategories ? (lineAgg?.gross ?? 0) : Math.max(0, o.subtotal);
      const oDisc = hasCategories ? (lineAgg?.discountShare ?? 0) : Math.max(0, o.discountAmount);
      totalGross += oGross;
      totalDiscounts += oDisc;
      totalCost += lineAgg?.cost ?? 0;
      totalGuests += Math.max(0, o.guests);
      totalOrders += 1;
      const ch = channelMap.get(o.serviceType) ?? { net: 0, orders: 0 };
      ch.net += oGross - oDisc;
      ch.orders += 1;
      channelMap.set(o.serviceType, ch);
    }

    const totalRefunds = refundRows.reduce((s, r) => s + Math.max(0, r.amount), 0);
    const totalNet = totalGross - totalDiscounts - totalRefunds;
    const totalProfit = totalNet - totalCost;

    return {
      perBucket,
      channelMap,
      missingRecipes: missingRecipeKeys.size,
      refundCount: refundRows.length,
      totals: {
        orders: totalOrders,
        guests: totalGuests,
        aov: totalOrders > 0 ? Math.round(totalNet / totalOrders) : 0,
        gross: totalGross,
        discounts: totalDiscounts,
        refunds: totalRefunds,
        net: totalNet,
        cost: totalCost,
        profit: totalProfit,
        foodCost: totalNet > 0 ? div(totalCost, totalNet) * 100 : 0,
      },
    };
  };

  const cur = aggregate(ctx.range, ctx.buckets);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange, ctx.prevBuckets) : null;
  const best = bestIndex(cur.perBucket.map((x) => x.net));
  const marginPct = cur.totals.net > 0 ? div(cur.totals.profit, cur.totals.net) * 100 : 0;

  const channels = VALID_CHANNELS.map((ch) => ({
    id: ch,
    label: CHANNEL_META[ch].label,
    color: CHANNEL_META[ch].color,
    net: cur.channelMap.get(ch)?.net ?? 0,
    orders: cur.channelMap.get(ch)?.orders ?? 0,
    prevNet: prev ? (prev.channelMap.get(ch)?.net ?? 0) : null,
  })).filter((c) => c.orders > 0 || c.net > 0);

  return {
    live: true,
    channels,
    kpis: [
      {
        id: "net",
        label: "Net sales",
        value: cur.totals.net,
        prev: prev?.totals.net ?? null,
        fmt: "money",
        metric: "net",
        sub: `${cur.totals.orders.toLocaleString("en-PK")} bill${cur.totals.orders === 1 ? "" : "s"} · ex-tax`,
      },
      {
        id: "profit",
        label: "Gross profit",
        value: cur.totals.profit,
        prev: prev?.totals.profit ?? null,
        fmt: "money",
        metric: "profit",
        sub:
          cur.totals.net > 0
            ? `${marginPct.toFixed(1)}% after recipe COGS`
            : "No closed sales in this period",
      },
      {
        id: "orders",
        label: "Orders",
        value: cur.totals.orders,
        prev: prev?.totals.orders ?? null,
        fmt: "count",
        metric: "orders",
        sub: `avg bill Rs ${cur.totals.aov.toLocaleString("en-PK")}`,
      },
      {
        id: "aov",
        label: "Avg bill",
        value: cur.totals.aov,
        prev: prev?.totals.aov ?? null,
        fmt: "money",
        metric: "aov",
        sub: `${cur.totals.guests.toLocaleString("en-PK")} guests · ${div(cur.totals.guests, cur.totals.orders).toFixed(1)}/order`,
      },
      {
        id: "guests",
        label: "Guests",
        value: cur.totals.guests,
        prev: prev?.totals.guests ?? null,
        fmt: "count",
        good: "up",
        sub: `${div(cur.totals.guests, cur.totals.orders).toFixed(1)} per order`,
      },
      {
        id: "foodCost",
        label: "Food cost",
        value: cur.totals.foodCost,
        prev: prev?.totals.foodCost ?? null,
        fmt: "pct",
        good: "down",
        sub:
          cur.missingRecipes > 0
            ? `Rs ${cur.totals.cost.toLocaleString("en-PK")} · ${cur.missingRecipes} no recipe`
            : `Rs ${cur.totals.cost.toLocaleString("en-PK")} · recipe COGS`,
      },
      {
        id: "discounts",
        label: "Discounts",
        value: cur.totals.discounts,
        prev: prev?.totals.discounts ?? null,
        fmt: "money",
        good: "down",
        sub: `${(div(cur.totals.discounts, cur.totals.gross) * 100).toFixed(1)}% of gross`,
      },
      {
        id: "refunds",
        label: "Refunds",
        value: cur.totals.refunds,
        prev: prev?.totals.refunds ?? null,
        fmt: "money",
        good: "down",
        sub: hasCategories
          ? "excluded (category filter)"
          : `${cur.refundCount} refund${cur.refundCount === 1 ? "" : "s"}`,
      },
    ],
    chart: {
      labels: ctx.buckets.map((b) => b.label),
      subs: ctx.buckets.map((b) => b.sub),
      metrics: [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "profit", label: "Gross profit", fmt: "money" },
        { key: "orders", label: "Orders", fmt: "count" },
        { key: "aov", label: "Avg bill", fmt: "money" },
      ],
      cur: {
        net: cur.perBucket.map((x) => x.net),
        profit: cur.perBucket.map((x) => x.profit),
        orders: cur.perBucket.map((x) => x.orders),
        aov: cur.perBucket.map((x) => x.aov),
      },
      prev: prev
        ? {
            net: prev.perBucket.map((x) => x.net),
            profit: prev.perBucket.map((x) => x.profit),
            orders: prev.perBucket.map((x) => x.orders),
            aov: prev.perBucket.map((x) => x.aov),
          }
        : null,
      best: best >= 0 ? best : undefined,
    },
    firstCol: periodName[ctx.groupBy],
    columns: [
      { key: "orders", label: "Orders", fmt: "count" },
      { key: "aov", label: "Avg bill", fmt: "money", optional: true },
      { key: "guests", label: "Guests", fmt: "count", optional: true },
      { key: "discounts", label: "Discounts", fmt: "money", minus: true, muted: true, optional: true },
      { key: "refunds", label: "Refunds", fmt: "money", minus: true, muted: true, optional: true },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
      { key: "profit", label: "Gross profit", fmt: "money", optional: true },
      { key: "foodCost", label: "Food cost", fmt: "pct", optional: true },
      { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
      { key: "share", label: "Share", fmt: "pct", share: "net" },
    ],
    rows: ctx.buckets.map((b, i) => ({
      id: b.key,
      label: b.label,
      sub: b.sub,
      cells: cur.perBucket[i],
      prev: prev ? prev.perBucket[i] : null,
      best: i === best && ctx.buckets.length > 2,
    })),
    total: {
      id: "total",
      label: "Total",
      cells: cur.totals,
      prev: prev ? prev.totals : null,
    },
    note: `Live SQL period overview: Net sales = gross subtotal − discounts − refunds (ex-tax); Gross profit = net − recipe COGS (integer PKR). Voided/cancelled bills are excluded.${recipeCoverageNote(cur.missingRecipes)}${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ gross-to-net */

interface WaterfallAgg {
  closedCount: number;
  grossSubtotal: number;
  regularDiscounts: number;
  discountOrderCount: number;
  comps: number;
  compOrderCount: number;
  partialVoidValue: number;
  partialVoidLines: number;
  partialVoidOrderCount: number;
  voidedOrderValue: number;
  voidedOrderCount: number;
  refunds: number;
  refundCount: number;
  loyaltyDiscounts: number;
  loyaltyOrderCount: number;
  netExTax: number;
  tax: number;
  service: number;
  packaging: number;
  delivery: number;
  roundOff: number;
  grandTotal: number;
  tips: number;
  tipOrderCount: number;
  depositCredit: number;
  depositOrderCount: number;
  collectedGross: number;
  paymentCount: number;
  netCollected: number;
  perBucket: Array<{
    gross: number;
    deductions: number;
    net: number;
    tax: number;
    billed: number;
  }>;
}

export function buildGrossToNetReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const categorySet = ctx.categories && ctx.categories.length > 0 ? new Set(ctx.categories) : null;
  const hasCategories = categorySet !== null;
  const recipeItemIds = loadRecipeItemIds(db);

  const branchCfg = db
    .select({
      taxAuthority: settings.taxAuthority,
      taxInclusive: settings.taxInclusive,
    })
    .from(settings)
    .where(eq(settings.branchId, ctx.branchId))
    .get();
  const taxAuthority = branchCfg?.taxAuthority || "PRA";
  const taxInclusive = (branchCfg?.taxInclusive ?? 0) === 1;

  const aggregate = (range: ReportDateRange, buckets: ReportBucket[]): WaterfallAgg => {
    const closedConds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) {
      closedConds.push(inArray(orders.serviceType, ctx.channels));
    }

    const closedAll = db
      .select({
        id: orders.id,
        subtotal: orders.subtotal,
        discountPct: orders.discountPct,
        discountAmount: orders.discountAmount,
        serviceCharge: orders.serviceCharge,
        packagingFee: orders.packagingFee,
        deliveryFee: orders.deliveryFee,
        taxAmount: orders.taxAmount,
        roundOff: orders.roundOff,
        total: orders.total,
        tipAmount: orders.tipAmount,
        loyaltyDiscountAmount: orders.loyaltyDiscountAmount,
        depositCreditAmount: orders.depositCreditAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        businessDate: orders.businessDate,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...closedConds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );

    const { byOrder } = loadOrderLineAgg(db, closedAll, categorySet, recipeItemIds);
    const closed = hasCategories
      ? closedAll.filter((o) => {
          const agg = byOrder.get(o.id);
          return agg && (agg.gross > 0 || agg.partialVoidValue > 0);
        })
      : closedAll;

    const voidConds = [
      eq(orders.branchId, ctx.branchId),
      inArray(orders.status, ["voided", "cancelled"]),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) {
      voidConds.push(inArray(orders.serviceType, ctx.channels));
    }
    const voidedOrders = hasCategories
      ? []
      : db
          .select({
            subtotal: orders.subtotal,
            total: orders.total,
            cashierId: orders.cashierId,
            serverId: orders.serverId,
            voidedById: orders.voidedById,
            closedAt: orders.closedAt,
            updatedAt: orders.updatedAt,
          })
          .from(orders)
          .where(and(...voidConds))
          .all()
          .filter(
            (o) =>
              matchesOrderStaff(o, ctx.staffIds) &&
              matchesDaypart(o.closedAt ?? o.updatedAt, ctx.dayparts),
          );

    const refundRows = hasCategories ? [] : loadRefundRowsForRange(db, ctx, range);

    const payByOrder = new Map<string, { amount: number; count: number }>();
    for (const idChunk of chunkIds(closed.map((o) => o.id))) {
      const payRows = db
        .select({
          orderId: orderPayments.orderId,
          amount: orderPayments.amount,
        })
        .from(orderPayments)
        .where(inArray(orderPayments.orderId, idChunk))
        .all();
      for (const p of payRows) {
        const curPay = payByOrder.get(p.orderId);
        if (curPay) {
          curPay.amount += Math.max(0, p.amount);
          curPay.count += 1;
        } else {
          payByOrder.set(p.orderId, { amount: Math.max(0, p.amount), count: 1 });
        }
      }
    }

    let grossSubtotal = 0;
    let regularDiscounts = 0;
    let discountOrderCount = 0;
    let comps = 0;
    let compOrderCount = 0;
    let partialVoidValue = 0;
    let partialVoidLines = 0;
    let partialVoidOrderCount = 0;
    let loyaltyDiscounts = 0;
    let loyaltyOrderCount = 0;
    let tax = 0;
    let service = 0;
    let packaging = 0;
    let delivery = 0;
    let roundOff = 0;
    let grandTotal = 0;
    let tips = 0;
    let tipOrderCount = 0;
    let depositCredit = 0;
    let depositOrderCount = 0;
    let collectedGross = 0;
    let paymentCount = 0;

    const perBucket = buckets.map(() => ({
      gross: 0,
      deductions: 0,
      net: 0,
      tax: 0,
      billed: 0,
    }));

    for (const o of closed) {
      const agg = byOrder.get(o.id);
      const ratio = hasCategories ? (agg?.ratio ?? 0) : 1;
      const scale = (v: number) => (hasCategories ? Math.round(v * ratio) : v);

      const oGross = hasCategories ? (agg?.gross ?? 0) : Math.max(0, o.subtotal);
      const oDisc = hasCategories ? (agg?.discountShare ?? 0) : Math.max(0, o.discountAmount);
      const oComp = isCompOrder(o);
      const oLoyalty = scale(Math.max(0, o.loyaltyDiscountAmount));
      const oTax = scale(Math.max(0, o.taxAmount));
      const oService = scale(Math.max(0, o.serviceCharge));
      const oPack = scale(Math.max(0, o.packagingFee));
      const oDel = scale(Math.max(0, o.deliveryFee));
      const oRound = scale(o.roundOff);
      const oTotal = scale(Math.max(0, o.total));
      const oTip = scale(Math.max(0, o.tipAmount));
      const oDeposit = scale(Math.max(0, o.depositCreditAmount));

      const oVoidVal = agg?.partialVoidValue ?? 0;
      const oVoidLines = agg?.partialVoidLines ?? 0;
      if (oVoidVal > 0 || oVoidLines > 0) {
        partialVoidValue += oVoidVal;
        partialVoidLines += oVoidLines;
        partialVoidOrderCount += 1;
      }

      grossSubtotal += oGross;
      if (oDisc > 0) {
        if (oComp) {
          comps += oDisc;
          compOrderCount += 1;
        } else {
          regularDiscounts += oDisc;
          discountOrderCount += 1;
        }
      }
      if (oLoyalty > 0) {
        loyaltyDiscounts += oLoyalty;
        loyaltyOrderCount += 1;
      }
      tax += oTax;
      service += oService;
      packaging += oPack;
      delivery += oDel;
      roundOff += oRound;
      grandTotal += oTotal;
      if (oTip > 0) {
        tips += oTip;
        tipOrderCount += 1;
      }
      if (oDeposit > 0) {
        depositCredit += oDeposit;
        depositOrderCount += 1;
      }

      const pay = payByOrder.get(o.id);
      if (pay) {
        collectedGross += scale(pay.amount);
        paymentCount += pay.count;
      }

      const hr = localHourKarachi(o.closedAt ?? o.openedAt);
      for (let i = 0; i < buckets.length; i += 1) {
        if (!matchesBucket(ctx, buckets[i], o.businessDate, hr)) continue;
        perBucket[i].gross += oGross;
        perBucket[i].deductions += oDisc + oLoyalty;
        perBucket[i].net += oGross - oDisc - oLoyalty - (taxInclusive ? oTax : 0);
        perBucket[i].tax += oTax;
        perBucket[i].billed += oTotal;
        break;
      }
    }

    const voidedOrderValue = voidedOrders.reduce(
      (s, o) => s + Math.max(0, o.total > 0 ? o.total : o.subtotal),
      0,
    );
    const refunds = refundRows.reduce((s, r) => s + Math.max(0, r.amount), 0);

    for (const r of refundRows) {
      for (let i = 0; i < buckets.length; i += 1) {
        if (!matchesBucket(ctx, buckets[i], r.businessDate, r.hour)) continue;
        perBucket[i].deductions += Math.max(0, r.amount);
        perBucket[i].net -= Math.max(0, r.amount);
        break;
      }
    }

    const netExTax =
      grossSubtotal -
      regularDiscounts -
      comps -
      refunds -
      loyaltyDiscounts -
      (taxInclusive ? tax : 0);
    const netCollected = collectedGross - refunds;

    return {
      closedCount: closed.length,
      grossSubtotal,
      regularDiscounts,
      discountOrderCount,
      comps,
      compOrderCount,
      partialVoidValue,
      partialVoidLines,
      partialVoidOrderCount,
      voidedOrderValue,
      voidedOrderCount: voidedOrders.length,
      refunds,
      refundCount: refundRows.length,
      loyaltyDiscounts,
      loyaltyOrderCount,
      netExTax,
      tax,
      service,
      packaging,
      delivery,
      roundOff,
      grandTotal,
      tips,
      tipOrderCount,
      depositCredit,
      depositOrderCount,
      collectedGross,
      paymentCount,
      netCollected,
      perBucket,
    };
  };

  const cur = aggregate(ctx.range, ctx.buckets);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange, ctx.prevBuckets) : null;

  const pctGross = (amount: number) =>
    cur.grossSubtotal > 0 ? (amount / cur.grossSubtotal) * 100 : 0;

  const wfRow = (
    id: string,
    label: string,
    kind: string,
    count: number | "",
    amount: number,
    prevAmount: number | null,
    opts?: {
      sub?: string;
      subtotal?: boolean;
      kindTone?: Tone;
      amountTone?: Tone;
    },
  ): Row => ({
    id,
    label,
    sub: opts?.sub,
    subtotal: opts?.subtotal,
    cells: {
      kind,
      count,
      amount,
      pctGross: pctGross(amount),
    },
    prev: prevAmount !== null ? { amount: prevAmount } : null,
    tones:
      opts?.kindTone || opts?.amountTone
        ? {
            ...(opts.kindTone ? { kind: opts.kindTone } : {}),
            ...(opts.amountTone ? { amount: opts.amountTone } : {}),
          }
        : undefined,
  });

  const rows: Row[] = [
    wfRow("gross", "Gross subtotal", "Revenue", cur.closedCount, cur.grossSubtotal, prev?.grossSubtotal ?? null, {
      sub: "kept non-voided closed order lines",
      kindTone: "info",
    }),
    wfRow("discounts", "Discounts", "Deduction", cur.discountOrderCount, -cur.regularDiscounts, prev ? -prev.regularDiscounts : null, {
      sub: "promo & manual discounts (excl. comps)",
      kindTone: cur.regularDiscounts > 0 ? "warn" : undefined,
    }),
    wfRow("comps", "Comps", "Deduction", cur.compOrderCount, -cur.comps, prev ? -prev.comps : null, {
      sub: "100% off or Rs 0 billed orders",
      kindTone: cur.comps > 0 ? "warn" : undefined,
    }),
    wfRow("void-lines", "Partial line voids (memo)", "Excluded", cur.partialVoidLines, -cur.partialVoidValue, prev ? -prev.partialVoidValue : null, {
      sub: `already excluded from subtotal · ${cur.partialVoidOrderCount} closed order${cur.partialVoidOrderCount === 1 ? "" : "s"}`,
    }),
    wfRow("void-orders", "Voided & cancelled orders (memo)", "Excluded", cur.voidedOrderCount, -cur.voidedOrderValue, prev ? -prev.voidedOrderValue : null, {
      sub: hasCategories ? "excluded under category filter" : "never entered sales",
    }),
    wfRow("refunds", "Refunds", "Deduction", cur.refundCount, -cur.refunds, prev ? -prev.refunds : null, {
      sub: hasCategories ? "excluded under category filter" : "by refund business date",
      kindTone: cur.refunds > 0 ? "bad" : undefined,
    }),
    wfRow("loyalty", "Loyalty discounts", "Deduction", cur.loyaltyOrderCount, -cur.loyaltyDiscounts, prev ? -prev.loyaltyDiscounts : null, {
      sub: "points redeemed at payment",
      kindTone: cur.loyaltyDiscounts > 0 ? "warn" : undefined,
    }),
    wfRow("net", "Net sales (ex-tax)", "Subtotal", cur.closedCount, cur.netExTax, prev?.netExTax ?? null, {
      sub: taxInclusive
        ? "gross − discounts − comps − refunds − loyalty − tax"
        : "gross − discounts − comps − refunds − loyalty",
      subtotal: true,
      kindTone: "good",
      amountTone: cur.netExTax >= 0 ? "good" : "bad",
    }),
    wfRow("tax", `Sales tax (${taxAuthority})`, "Add-on", cur.closedCount, cur.tax, prev?.tax ?? null, {
      sub: taxInclusive ? "tax-inclusive pricing (extracted from gross)" : "collected on top of net sales",
    }),
    wfRow("service", "Service charge", "Add-on", cur.closedCount, cur.service, prev?.service ?? null),
    wfRow("packaging", "Packaging fees", "Add-on", cur.closedCount, cur.packaging, prev?.packaging ?? null),
    wfRow("delivery", "Delivery fees", "Add-on", cur.closedCount, cur.delivery, prev?.delivery ?? null),
    wfRow("round-off", "Rounding", "Rounding", cur.closedCount, cur.roundOff, prev?.roundOff ?? null, {
      sub: "bill rounding adjustment",
    }),
    wfRow("grand-total", "Grand total (billed)", "Subtotal", cur.closedCount, cur.grandTotal, prev?.grandTotal ?? null, {
      sub: "closed orders.total (before refunds & loyalty/deposit settlement)",
      subtotal: true,
      kindTone: "info",
    }),
    wfRow("tips", "Tips collected", "Tip", cur.tipOrderCount, cur.tips, prev?.tips ?? null, {
      sub: "included in order_payments (not restaurant revenue)",
    }),
    wfRow("deposit-credit", "Deposit credits applied", "Credit", cur.depositOrderCount, -cur.depositCredit, prev ? -prev.depositCredit : null, {
      sub: "reservation deposits applied at settlement",
    }),
    wfRow("collected", "Collected (gross payments)", "Settlement", cur.paymentCount, cur.collectedGross, prev?.collectedGross ?? null, {
      sub: "sum of order_payments on closed orders (incl. tips & vouchers)",
      subtotal: true,
    }),
    wfRow("net-collected", "Net collected (after refunds)", "Settlement", cur.closedCount, cur.netCollected, prev?.netCollected ?? null, {
      sub: "collected payments − refunds in range",
      subtotal: true,
      kindTone: "good",
      amountTone: cur.netCollected >= 0 ? "good" : "bad",
    }),
  ];

  const totalDeductions = cur.regularDiscounts + cur.comps + cur.refunds + cur.loyaltyDiscounts;
  const prevTotalDeductions = prev
    ? prev.regularDiscounts + prev.comps + prev.refunds + prev.loyaltyDiscounts
    : null;
  const best = bestIndex(cur.perBucket.map((x) => x.net));

  return {
    live: true,
    kpis: [
      {
        id: "gross",
        label: "Gross subtotal",
        value: cur.grossSubtotal,
        prev: prev?.grossSubtotal ?? null,
        fmt: "money",
        metric: "gross",
        sub: `${cur.closedCount.toLocaleString("en-PK")} closed bill${cur.closedCount === 1 ? "" : "s"}`,
      },
      {
        id: "deductions",
        label: "Discounts, comps, refunds & loyalty",
        value: totalDeductions,
        prev: prevTotalDeductions,
        fmt: "money",
        good: "down",
        metric: "deductions",
        sub: `${(div(totalDeductions, cur.grossSubtotal) * 100).toFixed(1)}% of gross`,
      },
      {
        id: "net",
        label: "Net sales (ex-tax)",
        value: cur.netExTax,
        prev: prev?.netExTax ?? null,
        fmt: "money",
        metric: "net",
        sub: taxInclusive ? "tax-inclusive pricing" : "before tax & fees",
      },
      {
        id: "billed",
        label: "Grand total (billed)",
        value: cur.grandTotal,
        prev: prev?.grandTotal ?? null,
        fmt: "money",
        metric: "billed",
        sub: `Net collected: Rs ${cur.netCollected.toLocaleString("en-PK")}`,
      },
      {
        id: "tax",
        label: `Sales tax (${taxAuthority})`,
        value: cur.tax,
        prev: prev?.tax ?? null,
        fmt: "money",
        good: "none",
        sub: `Service Rs ${cur.service.toLocaleString("en-PK")} · Pack Rs ${cur.packaging.toLocaleString("en-PK")} · Del Rs ${cur.delivery.toLocaleString("en-PK")}`,
      },
      {
        id: "voids",
        label: "Voids (memo)",
        value: cur.partialVoidValue + cur.voidedOrderValue,
        prev: prev ? prev.partialVoidValue + prev.voidedOrderValue : null,
        fmt: "money",
        good: "down",
        sub: `${cur.partialVoidLines} partial line${cur.partialVoidLines === 1 ? "" : "s"} + ${cur.voidedOrderCount} voided order${cur.voidedOrderCount === 1 ? "" : "s"}`,
      },
      {
        id: "collected",
        label: "Collected (gross)",
        value: cur.collectedGross,
        prev: prev?.collectedGross ?? null,
        fmt: "money",
        good: "up",
        sub: `${cur.paymentCount} payment leg${cur.paymentCount === 1 ? "" : "s"}`,
      },
    ],
    chart: {
      title: `Gross-to-net trend by ${periodName[ctx.groupBy].toLowerCase()}`,
      labels: ctx.buckets.map((b) => b.label),
      subs: ctx.buckets.map((b) => b.sub),
      metrics: [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "gross", label: "Gross subtotal", fmt: "money" },
        { key: "deductions", label: "Deductions", fmt: "money" },
        { key: "billed", label: "Grand total", fmt: "money" },
      ],
      cur: {
        net: cur.perBucket.map((x) => x.net),
        gross: cur.perBucket.map((x) => x.gross),
        deductions: cur.perBucket.map((x) => x.deductions),
        billed: cur.perBucket.map((x) => x.billed),
      },
      prev: prev
        ? {
            net: prev.perBucket.map((x) => x.net),
            gross: prev.perBucket.map((x) => x.gross),
            deductions: prev.perBucket.map((x) => x.deductions),
            billed: prev.perBucket.map((x) => x.billed),
          }
        : null,
      best: best >= 0 ? best : undefined,
    },
    firstCol: "Line item",
    columns: [
      { key: "kind", label: "Type", fmt: "text", left: true, optional: true },
      { key: "count", label: "Count", fmt: "count", optional: true },
      { key: "amount", label: "Amount", fmt: "money", strong: true },
      { key: "pctGross", label: "% of gross", fmt: "pct" },
      { key: "dAmount", label: "vs before", fmt: "pct", delta: "amount" },
    ],
    rows,
    note: `Exact integer PKR waterfall from SQLite closed orders, refunds, and payments. Partial line voids (order_lines.voided_qty × unit_price on closed orders) and voided/cancelled orders are shown as memo rows because they are already excluded from Gross subtotal. Grand total (orders.total) reconciles as gross − discounts − comps + service + packaging + delivery + ${taxInclusive ? "rounding (tax inclusive)" : "tax + rounding"}. Refunds reduce Net sales (ex-tax) and Net collected. Loyalty discounts and deposit credits reduce settlement due; tips are collected on top inside order_payments.${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}
