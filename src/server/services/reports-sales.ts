import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getBusinessDate } from "@/lib/business-date";
import type { CatId } from "@/lib/expenses-data";
import { ORDER_PAYMENT_METHODS, type OrderPaymentMethod } from "@/lib/pricing";
import {
  bestIndex,
  periodName,
  type Col,
  type Compare,
  type GroupBy,
  type ReportResult,
  type Row,
  type Tone,
} from "@/lib/report-core";
import { ALL_REPORT_IDS, canAccessReport, LIVE_REPORT_IDS } from "@/lib/report-defs";
import { xlsxBlob, type XCell } from "@/lib/xlsx";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb } from "@/server/db";
import {
  branches,
  cashDrawerMoves,
  dishRecipes,
  expenses,
  kitchenTickets,
  menuItems,
  orderLines,
  orderPayments,
  orderRefunds,
  orders,
  qrOrders,
  settings,
  shifts,
  staffMembers,
  stockItems,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import {
  buildCategorySalesReport,
  buildDealSalesReport,
  buildItemMarginReport,
  buildItemSalesReport,
  buildModifiersReport,
  buildTopSlowReport,
} from "./reports-menu";
import {
  buildDeliveryReport,
  buildPendingPaymentsReport,
  buildPurchasesReport,
  buildStockVarianceReport,
  buildTableTurnoverReport,
  buildTicketTimesReport,
  buildTipsServiceReport,
  buildWastageReport,
} from "./reports-ops-extra";
import {
  buildAttendanceReport,
  buildCustomerHistoryReport,
  buildKotChangesReport,
  buildLoyaltyCreditReport,
  buildReprintPriceReport,
  buildTopCustomersReport,
  buildUserActivityReport,
} from "./reports-people-audit";
import {
  buildGrossToNetReport,
  buildKpiDashboardReport,
} from "./reports-sales-extra";
import {
  buildConsumptionReport,
  buildDiscountsCompsReport,
  buildExpensesReport,
  buildRefundsReport,
  buildStockLevelsReport,
  buildVoidOrdersReport,
  DAYPART_HOURS,
  localHourKarachi,
  matchesDaypart,
  matchesOrderStaff,
  type LiveReportCtx,
  type ReportBucket,
  type ReportChannel,
  type ReportDateRange,
  type ReportDaypart,
} from "./reports-ops";
import { buildShiftReport, getOpenShift } from "./shifts";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const TIME_ZONE = "Asia/Karachi";
const VALID_CHANNELS = ["dine-in", "takeaway", "delivery", "foodpanda"] as const;
const VALID_DAYPARTS = ["lunch", "afternoon", "dinner", "late"] as const;

export const reportQuerySchema = z
  .object({
    from: z.string().regex(DATE_RE, "from must be YYYY-MM-DD").optional(),
    to: z.string().regex(DATE_RE, "to must be YYYY-MM-DD").optional(),
    compare: z.enum(["previous", "lastYear", "none"]).optional().default("previous"),
    groupBy: z.enum(["hour", "day", "week", "month"]).optional(),
    channels: z.array(z.enum(VALID_CHANNELS)).optional().default([]),
    staffIds: z.array(z.string().min(1)).optional().default([]),
    categories: z.array(z.string().min(1)).optional().default([]),
    dayparts: z.array(z.enum(VALID_DAYPARTS)).optional().default([]),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: "from date must not be after to date",
    path: ["to"],
  });

export type ReportQueryInput = z.infer<typeof reportQuerySchema>;

const METHOD_META: Record<OrderPaymentMethod, { label: string; color: string }> = {
  Cash: { label: "Cash", color: "#16a34a" },
  Card: { label: "Card", color: "#2563eb" },
  JazzCash: { label: "JazzCash", color: "#dc2626" },
  Easypaisa: { label: "Easypaisa", color: "#059669" },
  Bank: { label: "Bank transfer", color: "#4f46e5" },
  Account: { label: "Customer credit", color: "#d97706" },
  Foodpanda: { label: "Foodpanda", color: "#ec4899" },
  GiftVoucher: { label: "Gift voucher", color: "#9333ea" },
};

const CHANNEL_META: Record<ReportChannel, { label: string; color: string }> = {
  "dine-in": { label: "Dine-in", color: "#ea580c" },
  takeaway: { label: "Takeaway", color: "#2563eb" },
  delivery: { label: "Delivery", color: "#16a34a" },
  foodpanda: { label: "Foodpanda", color: "#ec4899" },
};

export interface OverviewSeriesPoint {
  label: string;
  axis: string;
  now: number | null;
  before: number;
}

export interface OverviewSeries {
  title: string;
  nowLabel: string;
  beforeLabel: string;
  total: number;
  beforeTotal: number;
  changePct: number;
  points: OverviewSeriesPoint[];
}

export interface OverviewTopDish {
  id: string;
  name: string;
  emoji: string;
  sold: number;
  revenue: number;
  changePct: number;
}

export interface OverviewReportDto {
  branchId: string;
  branchName: string;
  businessDate: string;
  dayClosesAt: string;
  generatedAt: number;
  liveCounts: {
    preparing: number;
    ready: number;
    out: number;
    delivered: number;
  };
  today: {
    netSales: number;
    grossSales: number;
    totalCollected: number;
    orderCount: number;
    avgBill: number;
    taxAmount: number;
    discounts: number;
    refunds: number;
    prevDayNetSales: number;
    changePct: number;
  };
  series: {
    day: OverviewSeries;
    week: OverviewSeries;
    month: OverviewSeries;
  };
  history30d: Array<{ date: string; sales: number; bills: number }>;
  topDishes: {
    today: OverviewTopDish[];
    week: OverviewTopDish[];
    month: OverviewTopDish[];
  };
  openShift: {
    id: string;
    shiftKind: string;
    openedAt: number;
    expectedCash: number;
    openingFloat: number;
  } | null;
  alerts: {
    lowStockCount: number;
    outOfStockCount: number;
    pendingExpensesCount: number;
    pendingQrOrdersCount: number;
  };
}

/* ------------------------------------------------------------ Access & dates */

export function assertReportAccess(auth: AuthContext, reportId: string): void {
  if (!ALL_REPORT_IDS.has(reportId)) {
    throw new ApiError(404, "REPORT_NOT_FOUND", `Unknown report "${reportId}"`);
  }
  if (!canAccessReport(auth.perms, reportId)) {
    throw new ApiError(403, "FORBIDDEN", `Permission denied for report "${reportId}"`);
  }
  if (!LIVE_REPORT_IDS.has(reportId)) {
    throw new ApiError(
      501,
      "NOT_CONNECTED",
      `Report "${reportId}" is not yet connected to live data`,
      { reportId, live: false },
    );
  }
}

export function parseChannelsParam(raw: string | null): ReportChannel[] {
  if (!raw) return [];
  const valid = new Set<string>(VALID_CHANNELS);
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is ReportChannel => valid.has(s));
}

function div(a: number, b: number): number {
  return b ? a / b : 0;
}

function pctChange(cur: number, prev: number): number {
  if (prev === 0) return cur === 0 ? 0 : 100;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function parseUtcDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatUtcDate(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function addDaysStr(dateStr: string, delta: number): string {
  return formatUtcDate(parseUtcDate(dateStr) + delta * DAY_MS);
}

function dayCountStr(from: string, to: string): number {
  return Math.max(1, Math.round((parseUtcDate(to) - parseUtcDate(from)) / DAY_MS) + 1);
}

function mondayOf(dateStr: string): string {
  const ms = parseUtcDate(dateStr);
  const dow = new Date(ms).getUTCDay();
  return formatUtcDate(ms - ((dow + 6) % 7) * DAY_MS);
}

function fmtDateUtc(dateStr: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(parseUtcDate(dateStr)).toLocaleDateString("en-GB", {
    ...opts,
    timeZone: "UTC",
  });
}

function hourLabel(h: number): string {
  const hr = ((h % 24) + 24) % 24;
  return `${hr % 12 || 12} ${hr < 12 ? "AM" : "PM"}`;
}

function formatClockKarachi(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
}

function resolveDateRange(
  from: string | undefined,
  to: string | undefined,
  todayBusinessDate: string,
): ReportDateRange {
  const resolvedTo = to ?? todayBusinessDate;
  const resolvedFrom = from ?? addDaysStr(resolvedTo, -6);
  if (resolvedFrom > resolvedTo) {
    throw new ApiError(400, "INVALID_DATE_RANGE", "from date must not be after to date");
  }
  return { from: resolvedFrom, to: resolvedTo };
}

function resolvePrevRange(range: ReportDateRange, compare: Compare): ReportDateRange | null {
  if (compare === "none") return null;
  if (compare === "lastYear") {
    return { from: addDaysStr(range.from, -364), to: addDaysStr(range.to, -364) };
  }
  const n = dayCountStr(range.from, range.to);
  return { from: addDaysStr(range.from, -n), to: addDaysStr(range.from, -1) };
}

function chooseGroupBy(
  range: ReportDateRange,
  requested: Exclude<GroupBy, "bill"> | undefined,
  allowHour: boolean,
): Exclude<GroupBy, "bill"> {
  if (requested && (allowHour || requested !== "hour")) return requested;
  const n = dayCountStr(range.from, range.to);
  if (n === 1) return allowHour ? "hour" : "day";
  if (n <= 31) return "day";
  if (n <= 120) return "week";
  return "month";
}

function buildBuckets(
  range: ReportDateRange,
  groupBy: Exclude<GroupBy, "bill">,
): ReportBucket[] {
  const out: ReportBucket[] = [];
  if (groupBy === "hour") {
    // 24 local Asia/Karachi hours for a single day (ordered 00..23)
    for (let h = 0; h < 24; h++) {
      out.push({
        key: String(h).padStart(2, "0"),
        label: hourLabel(h),
        sub: `– ${hourLabel(h + 1)}`,
        from: range.from,
        to: range.to,
      });
    }
    return out;
  }

  const days = dayCountStr(range.from, range.to);
  if (groupBy === "day") {
    for (let k = range.from; k <= range.to; k = addDaysStr(k, 1)) {
      out.push({
        key: k,
        label: days > 14 ? fmtDateUtc(k, { day: "numeric", month: "short" }) : fmtDateUtc(k, { weekday: "short" }),
        sub: days > 14 ? fmtDateUtc(k, { weekday: "short" }) : fmtDateUtc(k, { day: "numeric", month: "short" }),
        from: k,
        to: k,
      });
    }
    return out;
  }

  if (groupBy === "week") {
    for (let k = mondayOf(range.from); k <= range.to; k = addDaysStr(k, 7)) {
      const from = k < range.from ? range.from : k;
      const rawEnd = addDaysStr(k, 6);
      const to = rawEnd > range.to ? range.to : rawEnd;
      out.push({
        key: `${from}:${to}`,
        label: `Wk ${fmtDateUtc(from, { day: "numeric", month: "short" })}`,
        sub: `${fmtDateUtc(from, { day: "numeric", month: "short" })} – ${fmtDateUtc(to, { day: "numeric", month: "short" })}`,
        from,
        to,
      });
    }
    return out;
  }

  // month
  const startD = new Date(parseUtcDate(range.from));
  let curMs = Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth(), 1);
  while (formatUtcDate(curMs) <= range.to) {
    const curD = new Date(curMs);
    const endMs = Date.UTC(curD.getUTCFullYear(), curD.getUTCMonth() + 1, 0);
    const startKey = formatUtcDate(curMs);
    const endKey = formatUtcDate(endMs);
    const from = startKey < range.from ? range.from : startKey;
    const to = endKey > range.to ? range.to : endKey;
    out.push({
      key: `${startD.getUTCFullYear()}-${curD.getUTCMonth() + 1}-${from}`,
      label: curD.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
      sub: String(curD.getUTCFullYear()),
      from,
      to,
    });
    curMs = Date.UTC(curD.getUTCFullYear(), curD.getUTCMonth() + 1, 1);
  }
  return out;
}

function getBranchReportConfig(db: PosDb, branchId: string) {
  const s = db
    .select({
      dayClosesAt: settings.dayClosesAt,
      taxAuthority: settings.taxAuthority,
      taxCashBps: settings.taxCashBps,
      taxCardBps: settings.taxCardBps,
      taxInclusive: settings.taxInclusive,
    })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const b = db
    .select({ name: branches.name })
    .from(branches)
    .where(eq(branches.id, branchId))
    .get();

  return {
    branchName: b?.name ?? branchId,
    dayClosesAt: s?.dayClosesAt || "04:00",
    taxAuthority: s?.taxAuthority || "PRA",
    taxCashBps: s?.taxCashBps ?? 1600,
    taxCardBps: s?.taxCardBps ?? 500,
    taxInclusive: (s?.taxInclusive ?? 0) === 1,
  };
}

interface RefundFilterOpts {
  channels?: readonly ReportChannel[];
  staffIds?: readonly string[];
  dayparts?: readonly ReportDaypart[];
}

function chunkArray<T>(items: readonly T[], size = 400): T[][] {
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function filterNoteSuffix(ctx: LiveReportCtx, opts?: { refundsExcludedOnCat?: boolean; shiftWhole?: boolean }): string {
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
  if (
    opts?.shiftWhole &&
    ((ctx.categories && ctx.categories.length > 0) ||
      (ctx.staffIds && ctx.staffIds.length > 0) ||
      (ctx.dayparts && ctx.dayparts.length > 0))
  ) {
    parts.push("Drawer expected/counted/over-short reflect whole shifts and are not split by filter.");
  }
  return parts.length ? ` ${parts.join(" ")}` : "";
}

interface CategoryOrderScope {
  gross: number;
  discountShare: number;
  ratio: number;
}

function loadCategoryOrderScope(
  db: PosDb,
  ctx: LiveReportCtx,
  range: ReportDateRange,
): Map<string, CategoryOrderScope> | null {
  if (!ctx.categories || ctx.categories.length === 0) return null;

  const conds = [
    eq(orders.branchId, ctx.branchId),
    eq(orders.status, "closed"),
    gte(orders.businessDate, range.from),
    lte(orders.businessDate, range.to),
    inArray(menuItems.sectionId, ctx.categories),
  ];
  if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

  const lines = db
    .select({
      orderId: orderLines.orderId,
      qty: orderLines.qty,
      unitPrice: orderLines.unitPrice,
      orderSubtotal: orders.subtotal,
      orderDiscount: orders.discountAmount,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      closedAt: orders.closedAt,
      openedAt: orders.openedAt,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(menuItems, eq(orderLines.menuItemId, menuItems.id))
    .where(and(...conds))
    .all();

  const map = new Map<string, { gross: number; orderSubtotal: number; orderDiscount: number }>();
  for (const l of lines) {
    if (!matchesOrderStaff(l, ctx.staffIds) || !matchesDaypart(l.closedAt ?? l.openedAt, ctx.dayparts)) {
      continue;
    }
    // order_lines.qty already excludes voided qty (orders.ts decrements qty on void).
    const kept = Math.max(0, l.qty);
    if (kept <= 0) continue;
    const lineGross = kept * l.unitPrice;
    const prev = map.get(l.orderId);
    if (prev) {
      prev.gross += lineGross;
    } else {
      map.set(l.orderId, {
        gross: lineGross,
        orderSubtotal: l.orderSubtotal,
        orderDiscount: l.orderDiscount,
      });
    }
  }

  const out = new Map<string, CategoryOrderScope>();
  for (const [orderId, v] of map.entries()) {
    const ratio = v.orderSubtotal > 0 ? Math.min(1, v.gross / v.orderSubtotal) : 0;
    const discountShare = Math.min(
      v.gross,
      Math.min(v.orderDiscount, Math.round(v.orderDiscount * ratio)),
    );
    out.set(orderId, { gross: v.gross, discountShare, ratio });
  }
  return out;
}

function loadRefundsByBusinessDate(
  db: PosDb,
  branchId: string,
  range: ReportDateRange,
  dayClosesAt: string,
  filters?: RefundFilterOpts,
) {
  const windowStart = parseUtcDate(range.from) - DAY_MS;
  const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
  const conds = [
    eq(orderRefunds.branchId, branchId),
    gte(orderRefunds.createdAt, windowStart),
    lte(orderRefunds.createdAt, windowEnd),
  ];
  if (filters?.channels && filters.channels.length > 0) {
    conds.push(inArray(orders.serviceType, [...filters.channels]));
  }
  const rows = db
    .select({
      orderId: orderRefunds.orderId,
      amount: orderRefunds.amount,
      createdAt: orderRefunds.createdAt,
      method: orderRefunds.method,
      actorId: orderRefunds.actorId,
      serviceType: orders.serviceType,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      voidedById: orders.voidedById,
    })
    .from(orderRefunds)
    .innerJoin(orders, eq(orderRefunds.orderId, orders.id))
    .where(and(...conds))
    .all();

  return rows
    .map((r) => ({
      ...r,
      businessDate: getBusinessDate(r.createdAt, dayClosesAt, TIME_ZONE),
      hour: localHourKarachi(r.createdAt),
    }))
    .filter(
      (r) =>
        r.businessDate >= range.from &&
        r.businessDate <= range.to &&
        matchesOrderStaff(r, filters?.staffIds) &&
        matchesDaypart(r.createdAt, filters?.dayparts),
    );
}

/* ------------------------------------------------------------ 1. sales-summary */

function buildSalesSummaryReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const aggregate = (range: ReportDateRange, buckets: ReportBucket[]) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

    const catScope = loadCategoryOrderScope(db, ctx, range);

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
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    const refundRows = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          staffIds: ctx.staffIds,
          dayparts: ctx.dayparts,
        });

    const perBucket = buckets.map((b) => {
      let gross = 0;
      let discounts = 0;
      let orderCount = 0;
      let guests = 0;
      let refunds = 0;

      for (const o of closed) {
        const match =
          ctx.groupBy === "hour"
            ? o.businessDate === b.from && localHourKarachi(o.closedAt ?? o.openedAt) === Number(b.key)
            : o.businessDate >= b.from && o.businessDate <= b.to;
        if (!match) continue;
        const scoped = catScope?.get(o.id);
        gross += scoped ? scoped.gross : o.subtotal;
        discounts += scoped ? scoped.discountShare : o.discountAmount;
        guests += o.guests;
        orderCount += 1;
      }

      for (const r of refundRows) {
        const match =
          ctx.groupBy === "hour"
            ? r.businessDate === b.from && r.hour === Number(b.key)
            : r.businessDate >= b.from && r.businessDate <= b.to;
        if (match) refunds += r.amount;
      }

      const net = gross - discounts - refunds;
      return {
        orders: orderCount,
        guests,
        avg: orderCount > 0 ? Math.round(net / orderCount) : 0,
        gross,
        discounts,
        refunds,
        net,
      };
    });

    const channelMap = new Map<ReportChannel, { net: number; orders: number }>();
    let totalGross = 0;
    let totalDiscounts = 0;
    let totalGuests = 0;
    let totalOrders = 0;
    for (const o of closed) {
      const scoped = catScope?.get(o.id);
      const oGross = scoped ? scoped.gross : o.subtotal;
      const oDisc = scoped ? scoped.discountShare : o.discountAmount;
      totalGross += oGross;
      totalDiscounts += oDisc;
      totalGuests += o.guests;
      totalOrders += 1;
      const cur = channelMap.get(o.serviceType) ?? { net: 0, orders: 0 };
      cur.net += oGross - oDisc;
      cur.orders += 1;
      channelMap.set(o.serviceType, cur);
    }
    const totalRefunds = refundRows.reduce((s, r) => s + r.amount, 0);
    const totalNet = totalGross - totalDiscounts - totalRefunds;

    return {
      perBucket,
      channelMap,
      totals: {
        orders: totalOrders,
        guests: totalGuests,
        avg: totalOrders > 0 ? Math.round(totalNet / totalOrders) : 0,
        gross: totalGross,
        discounts: totalDiscounts,
        refunds: totalRefunds,
        net: totalNet,
      },
    };
  };

  const cur = aggregate(ctx.range, ctx.buckets);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange, ctx.prevBuckets) : null;
  const best = bestIndex(cur.perBucket.map((x) => x.net));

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
      { id: "net", label: "Net sales", value: cur.totals.net, prev: prev?.totals.net ?? null, fmt: "money", metric: "net" },
      { id: "orders", label: "Orders", value: cur.totals.orders, prev: prev?.totals.orders ?? null, fmt: "count", metric: "orders" },
      { id: "avg", label: "Avg bill", value: cur.totals.avg, prev: prev?.totals.avg ?? null, fmt: "money", metric: "avg" },
      {
        id: "guests",
        label: "Guests",
        value: cur.totals.guests,
        prev: prev?.totals.guests ?? null,
        fmt: "count",
        metric: "guests",
        sub: `${div(cur.totals.guests, cur.totals.orders).toFixed(1)} per order`,
      },
      {
        id: "disc",
        label: "Discounts",
        value: cur.totals.discounts,
        prev: prev?.totals.discounts ?? null,
        fmt: "money",
        good: "down",
        metric: "discounts",
        sub: `${(div(cur.totals.discounts, cur.totals.gross) * 100).toFixed(1)}% of gross sales`,
      },
    ],
    chart: {
      labels: ctx.buckets.map((b) => b.label),
      subs: ctx.buckets.map((b) => b.sub),
      metrics: [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "orders", label: "Orders", fmt: "count" },
        { key: "avg", label: "Avg bill", fmt: "money" },
        { key: "guests", label: "Guests", fmt: "count" },
        { key: "discounts", label: "Discounts", fmt: "money" },
      ],
      cur: {
        net: cur.perBucket.map((x) => x.net),
        orders: cur.perBucket.map((x) => x.orders),
        avg: cur.perBucket.map((x) => x.avg),
        guests: cur.perBucket.map((x) => x.guests),
        discounts: cur.perBucket.map((x) => x.discounts),
      },
      prev: prev
        ? {
            net: prev.perBucket.map((x) => x.net),
            orders: prev.perBucket.map((x) => x.orders),
            avg: prev.perBucket.map((x) => x.avg),
            guests: prev.perBucket.map((x) => x.guests),
            discounts: prev.perBucket.map((x) => x.discounts),
          }
        : null,
      best: best >= 0 ? best : undefined,
    },
    firstCol: periodName[ctx.groupBy],
    columns: [
      { key: "orders", label: "Orders", fmt: "count" },
      { key: "guests", label: "Guests", fmt: "count", optional: true },
      { key: "avg", label: "Avg bill", fmt: "money", optional: true },
      { key: "gross", label: "Gross sales", fmt: "money", optional: true },
      { key: "discounts", label: "Discounts", fmt: "money", minus: true, muted: true, optional: true },
      { key: "refunds", label: "Refunds", fmt: "money", minus: true, muted: true, optional: true },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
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
    note: `Live SQL: Net sales = gross subtotal − discounts − refunds. Voided/cancelled bills are excluded.${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ 2. payment-methods */

function buildPaymentMethodsReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const aggregate = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

    const catScope = loadCategoryOrderScope(db, ctx, range);

    const payRows = db
      .select({
        method: orderPayments.method,
        amount: orderPayments.amount,
        orderId: orderPayments.orderId,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orderPayments)
      .innerJoin(orders, eq(orderPayments.orderId, orders.id))
      .where(and(...conds))
      .all()
      .filter(
        (p) =>
          matchesOrderStaff(p, ctx.staffIds) &&
          matchesDaypart(p.closedAt ?? p.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(p.orderId)),
      );

    const byMethod = new Map<OrderPaymentMethod, { count: number; total: number }>();
    for (const m of ORDER_PAYMENT_METHODS) byMethod.set(m, { count: 0, total: 0 });
    const orderSet = new Set<string>();
    let totalCollected = 0;

    for (const p of payRows) {
      const scoped = catScope?.get(p.orderId);
      const amt = scoped ? Math.round(p.amount * scoped.ratio) : p.amount;
      const bucket = byMethod.get(p.method)!;
      bucket.count += 1;
      bucket.total += amt;
      totalCollected += amt;
      orderSet.add(p.orderId);
    }

    const expConds = [
      eq(expenses.branchId, ctx.branchId),
      eq(expenses.status, "approved"),
      isNull(expenses.deletedAt),
      gte(expenses.businessDate, range.from),
      lte(expenses.businessDate, range.to),
    ];
    if (ctx.staffIds && ctx.staffIds.length > 0) {
      expConds.push(inArray(expenses.submittedById, ctx.staffIds));
    }
    const expRows = db
      .select({ amount: expenses.amount, spentAt: expenses.spentAt })
      .from(expenses)
      .where(and(...expConds))
      .all()
      .filter((e) => matchesDaypart(e.spentAt, ctx.dayparts));
    const totalExpenses = expRows.reduce((s, e) => s + e.amount, 0);

    const refunds = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          staffIds: ctx.staffIds,
          dayparts: ctx.dayparts,
        });
    const totalRefunds = refunds.reduce((s, r) => s + r.amount, 0);

    return {
      byMethod,
      totalCollected,
      totalCount: payRows.length,
      orderCount: orderSet.size,
      totalExpenses,
      totalRefunds,
      creditTotal: byMethod.get("Account")?.total ?? 0,
    };
  };

  const cur = aggregate(ctx.range);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange) : null;

  return {
    live: true,
    paymentMix: true,
    kpis: [
      { id: "all", label: "Total collected", value: cur.totalCollected, prev: prev?.totalCollected ?? null, fmt: "money" },
      { id: "orders", label: "Paid orders", value: cur.orderCount, prev: prev?.orderCount ?? null, fmt: "count" },
      { id: "refunds", label: "Refunds", value: cur.totalRefunds, prev: prev?.totalRefunds ?? null, fmt: "money", good: "down" },
      { id: "expense", label: "Total expenses", value: cur.totalExpenses, prev: prev?.totalExpenses ?? null, fmt: "money", good: "down" },
      {
        id: "credit",
        label: "Customer credit",
        value: cur.creditTotal,
        prev: prev?.creditTotal ?? null,
        fmt: "money",
        good: "none",
        sub: `${(div(cur.creditTotal, cur.totalCollected) * 100).toFixed(1)}% on account`,
      },
    ],
    firstCol: "Method",
    columns: [
      { key: "count", label: "Payments", fmt: "count" },
      { key: "avg", label: "Avg payment", fmt: "money", optional: true },
      { key: "amount", label: "Amount", fmt: "money", strong: true },
      { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount" },
      { key: "share", label: "Share", fmt: "pct", share: "amount" },
    ],
    rows: ORDER_PAYMENT_METHODS.map((m) => {
      const c = cur.byMethod.get(m)!;
      const p = prev?.byMethod.get(m);
      return {
        id: m,
        label: METHOD_META[m].label,
        dot: METHOD_META[m].color,
        cells: {
          count: c.count,
          avg: c.count > 0 ? Math.round(c.total / c.count) : 0,
          amount: c.total,
        },
        prev: p ? { amount: p.total } : null,
      };
    }),
    total: {
      id: "total",
      label: "Total",
      cells: {
        count: cur.totalCount,
        avg: cur.totalCount > 0 ? Math.round(cur.totalCollected / cur.totalCount) : 0,
        amount: cur.totalCollected,
      },
      prev: prev ? { amount: prev.totalCollected } : null,
    },
    note: `Live SQL totals from order_payments for closed bills (includes tax, service charge, delivery, packaging, and tips).${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ 3. shift-report */

function buildShiftHistoryReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const shiftRows = db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.branchId, ctx.branchId),
        gte(shifts.businessDate, ctx.range.from),
        lte(shifts.businessDate, ctx.range.to),
      ),
    )
    .orderBy(desc(shifts.openedAt))
    .all();

  let totalFloat = 0;
  let totalOrders = 0;
  let totalNet = 0;
  let totalCash = 0;
  let totalCard = 0;
  let totalWallet = 0;
  let totalMoves = 0;
  let totalExpected = 0;
  let totalCounted = 0;
  let totalOver = 0;
  let shortCount = 0;
  let openCount = 0;

  const rows: Row[] = shiftRows.map((s) => {
    const rep = buildShiftReport(db, ctx.branchId, s.id);
    const wallet = rep.paymentsByMethod.JazzCash.total + rep.paymentsByMethod.Easypaisa.total;
    const moves = rep.drawerMoves.cashIn - rep.drawerMoves.cashOut;
    const counted = rep.countedCash ?? rep.expectedCash;
    const over = rep.variance ?? 0;
    const isOpen = rep.shift.status === "open";
    if (isOpen) openCount += 1;
    else if (over < 0) shortCount += 1;

    totalFloat += rep.openingFloat;
    totalOrders += rep.orders.closedCount;
    totalNet += rep.orders.netSales;
    totalCash += rep.paymentsByMethod.Cash.total;
    totalCard += rep.paymentsByMethod.Card.total;
    totalWallet += wallet;
    totalMoves += moves;
    totalExpected += rep.expectedCash;
    totalCounted += counted;
    totalOver += over;

    const kindLabel = s.shiftKind.charAt(0).toUpperCase() + s.shiftKind.slice(1);
    return {
      id: s.id,
      label: fmtDateUtc(s.businessDate, { day: "numeric", month: "short" }),
      sub: `${kindLabel} shift`,
      cells: {
        opened: `${formatClockKarachi(s.openedAt)} · ${rep.shift.openedByName ?? "Staff"}`,
        closed: isOpen
          ? "Still open"
          : `${formatClockKarachi(s.closedAt ?? s.openedAt)} · ${rep.shift.closedByName ?? "Staff"}`,
        float: rep.openingFloat,
        orders: rep.orders.closedCount,
        net: rep.orders.netSales,
        cash: rep.paymentsByMethod.Cash.total,
        card: rep.paymentsByMethod.Card.total,
        wallet,
        moves,
        expected: rep.expectedCash,
        counted,
        over,
      },
      tones: {
        closed: (isOpen ? "info" : "good") as Tone,
        over: (isOpen ? "info" : over < 0 ? "bad" : over > 0 ? "warn" : "good") as Tone,
      },
    };
  });

  const closedCount = shiftRows.length - openCount;
  return {
    live: true,
    kpis: [
      {
        id: "shifts",
        label: "Shifts",
        value: shiftRows.length,
        fmt: "count",
        good: "none",
        sub: openCount ? `${openCount} open right now` : "all closed",
      },
      { id: "net", label: "Shift takings", value: totalNet, fmt: "money" },
      {
        id: "over",
        label: "Over / short",
        value: totalOver,
        fmt: "money",
        good: "none",
        sub: totalOver === 0 ? "every drawer balanced" : totalOver < 0 ? "cash short" : "cash over",
      },
      {
        id: "short",
        label: "Shifts short",
        value: shortCount,
        fmt: "count",
        good: "none",
        sub: `of ${closedCount} closed shifts`,
      },
    ],
    firstCol: "Day",
    columns: [
      { key: "opened", label: "Opened", fmt: "text", left: true },
      { key: "closed", label: "Closed", fmt: "text", left: true },
      { key: "float", label: "Float", fmt: "money", muted: true, optional: true },
      { key: "orders", label: "Orders", fmt: "count", optional: true },
      { key: "net", label: "Sales", fmt: "money", strong: true },
      { key: "cash", label: "Cash", fmt: "money", optional: true },
      { key: "card", label: "Card", fmt: "money", optional: true },
      { key: "wallet", label: "Wallet", fmt: "money", optional: true },
      { key: "moves", label: "Cash in − out", fmt: "money", optional: true },
      { key: "expected", label: "Expected", fmt: "money", optional: true },
      { key: "counted", label: "Counted", fmt: "money", optional: true },
      { key: "over", label: "Over / short", fmt: "money" },
    ],
    rows,
    total: {
      id: "total",
      label: `${shiftRows.length} shifts`,
      cells: {
        opened: "",
        closed: "",
        float: totalFloat,
        orders: totalOrders,
        net: totalNet,
        cash: totalCash,
        card: totalCard,
        wallet: totalWallet,
        moves: totalMoves,
        expected: totalExpected,
        counted: totalCounted,
        over: totalOver,
      },
      tones: { over: totalOver < 0 ? "bad" : "good" },
    },
    note: "Expected = float + cash payments + cash credit collections + cash deposits + cash in − cash out − cash refunds.",
  };
}

/* ------------------------------------------------------------ 4. x-report */

function buildXReport(db: PosDb, ctx: LiveReportCtx, branchName: string): ReportResult {
  const open = getOpenShift(db, ctx.branchId);
  const target =
    open ??
    db
      .select()
      .from(shifts)
      .where(and(eq(shifts.branchId, ctx.branchId), eq(shifts.businessDate, ctx.todayBusinessDate)))
      .orderBy(desc(shifts.openedAt))
      .get() ??
    null;

  if (!target) {
    return {
      live: true,
      kpis: [
        { id: "net", label: "Sales so far", value: 0, fmt: "money", good: "none", sub: "no shift open" },
        { id: "orders", label: "Orders", value: 0, fmt: "count", good: "none" },
        { id: "avg", label: "Avg bill", value: 0, fmt: "money", good: "none" },
        { id: "drawer", label: "Cash expected in drawer", value: 0, fmt: "money", good: "none", sub: "open a shift to start" },
      ],
      firstCol: "Line",
      columns: [{ key: "amount", label: branchName, fmt: "money", strong: true }],
      rows: [],
      note: `No shift open or recorded for business day ${ctx.todayBusinessDate}.`,
    };
  }

  const rep = buildShiftReport(db, ctx.branchId, target.id);
  const netSales = rep.orders.grossSales - rep.orders.totalDiscounts - rep.totalRefunds;
  const rows: Row[] = [
    { id: "gross", label: "Gross sales", sub: "before discounts", cells: { amount: rep.orders.grossSales } },
    { id: "disc", label: "Discounts", cells: { amount: -rep.orders.totalDiscounts } },
    { id: "ref", label: "Refunds", cells: { amount: -rep.totalRefunds } },
    { id: "net", label: "Net sales", best: true, cells: { amount: netSales } },
    { id: "tax", label: "Sales tax", cells: { amount: rep.orders.totalTax } },
    { id: "service", label: "Service charge", cells: { amount: rep.orders.totalServiceCharge } },
    { id: "pack-del", label: "Packaging & delivery", cells: { amount: rep.orders.totalPackaging + rep.orders.totalDelivery } },
    { id: "tips", label: "Tips", cells: { amount: rep.orders.totalTips } },
    ...ORDER_PAYMENT_METHODS.map((m) => ({
      id: `pay-${m}`,
      label: METHOD_META[m].label,
      sub: "collected",
      dot: METHOD_META[m].color,
      cells: { amount: rep.paymentsByMethod[m].total },
    })),
    { id: "float", label: "Opening float", sub: "drawer", cells: { amount: rep.openingFloat } },
    { id: "credit-cash", label: "Credit cash collected", sub: "drawer", cells: { amount: rep.creditCollectionsByMethod.Cash.total } },
    { id: "cash-deposits", label: "Cash deposits", sub: "drawer", cells: { amount: rep.cashDeposits } },
    { id: "cash-in", label: "Cash in", sub: "drawer", cells: { amount: rep.drawerMoves.cashIn } },
    { id: "cash-out", label: "Cash out", sub: "drawer", cells: { amount: -rep.drawerMoves.cashOut } },
    { id: "cash-refunds", label: "Cash refunds", sub: "drawer", cells: { amount: -rep.refundsByMethod.Cash.total } },
    { id: "expected", label: "Expected in drawer", sub: "float + cash + deposits + in − out − refunds", best: true, cells: { amount: rep.expectedCash } },
  ];

  const isOpen = rep.shift.status === "open";
  return {
    live: true,
    kpis: [
      {
        id: "net",
        label: "Sales so far",
        value: rep.orders.netSales,
        fmt: "money",
        good: "none",
        sub: `${rep.shift.shiftKind} · opened ${formatClockKarachi(rep.shift.openedAt)}`,
      },
      { id: "orders", label: "Orders", value: rep.orders.closedCount, fmt: "count", good: "none" },
      { id: "avg", label: "Avg bill", value: rep.orders.closedCount > 0 ? Math.round(rep.orders.netSales / rep.orders.closedCount) : 0, fmt: "money", good: "none" },
      {
        id: "drawer",
        label: "Cash expected in drawer",
        value: rep.expectedCash,
        fmt: "money",
        good: "none",
        sub: isOpen ? "shift still open" : "shift already closed",
      },
    ],
    firstCol: "Line",
    columns: [{ key: "amount", label: branchName, fmt: "money", strong: true }],
    rows,
    note: `Live X-Report for ${rep.shift.shiftKind} shift (${rep.shift.businessDate}). Reading this report does not close the shift.`,
  };
}

/* ------------------------------------------------------------ 5. z-report */

function buildZReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const aggregate = (range: ReportDateRange, buckets: ReportBucket[]) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

    const catScope = loadCategoryOrderScope(db, ctx, range);

    const closed = db
      .select({
        id: orders.id,
        businessDate: orders.businessDate,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        taxAmount: orders.taxAmount,
        serviceCharge: orders.serviceCharge,
        tipAmount: orders.tipAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    const payRows = db
      .select({
        orderId: orderPayments.orderId,
        businessDate: orders.businessDate,
        amount: orderPayments.amount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orderPayments)
      .innerJoin(orders, eq(orderPayments.orderId, orders.id))
      .where(and(...conds))
      .all()
      .filter(
        (p) =>
          matchesOrderStaff(p, ctx.staffIds) &&
          matchesDaypart(p.closedAt ?? p.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(p.orderId)),
      );

    const refundRows = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          staffIds: ctx.staffIds,
          dayparts: ctx.dayparts,
        });

    const shiftRows = db
      .select({ id: shifts.id, businessDate: shifts.businessDate, status: shifts.status })
      .from(shifts)
      .where(
        and(
          eq(shifts.branchId, ctx.branchId),
          gte(shifts.businessDate, range.from),
          lte(shifts.businessDate, range.to),
        ),
      )
      .all();

    const shiftReports = shiftRows.map((s) => ({
      businessDate: s.businessDate,
      status: s.status,
      report: buildShiftReport(db, ctx.branchId, s.id),
    }));

    const perBucket = buckets.map((b) => {
      let grossMinusDisc = 0;
      let tax = 0;
      let service = 0;
      let tips = 0;
      for (const o of closed) {
        if (o.businessDate < b.from || o.businessDate > b.to) continue;
        const scoped = catScope?.get(o.id);
        if (scoped) {
          grossMinusDisc += scoped.gross - scoped.discountShare;
          tax += Math.round(o.taxAmount * scoped.ratio);
          service += Math.round(o.serviceCharge * scoped.ratio);
          tips += Math.round(o.tipAmount * scoped.ratio);
        } else {
          grossMinusDisc += o.subtotal - o.discountAmount;
          tax += o.taxAmount;
          service += o.serviceCharge;
          tips += o.tipAmount;
        }
      }

      let refunds = 0;
      for (const r of refundRows) {
        if (r.businessDate >= b.from && r.businessDate <= b.to) refunds += r.amount;
      }

      let collected = 0;
      for (const p of payRows) {
        if (p.businessDate < b.from || p.businessDate > b.to) continue;
        const scoped = catScope?.get(p.orderId);
        collected += scoped ? Math.round(p.amount * scoped.ratio) : p.amount;
      }

      let expected = 0;
      let counted = 0;
      let over = 0;
      let noSale = 0;
      let hasOpen = false;
      for (const sr of shiftReports) {
        if (sr.businessDate < b.from || sr.businessDate > b.to) continue;
        if (sr.status === "open") hasOpen = true;
        expected += sr.report.expectedCash;
        noSale += sr.report.drawerMoves.noSaleCount;
        const c = sr.report.countedCash ?? sr.report.expectedCash;
        counted += c;
        if (sr.report.countedCash !== null) {
          over += sr.report.countedCash - sr.report.expectedCash;
        }
      }

      return {
        net: grossMinusDisc - refunds,
        tax,
        service,
        tips,
        collected,
        expected,
        counted,
        over,
        noSale,
        hasOpen,
      };
    });

    const totals = perBucket.reduce(
      (acc, x) => ({
        net: acc.net + x.net,
        tax: acc.tax + x.tax,
        service: acc.service + x.service,
        tips: acc.tips + x.tips,
        collected: acc.collected + x.collected,
        expected: acc.expected + x.expected,
        counted: acc.counted + x.counted,
        over: acc.over + x.over,
        noSale: acc.noSale + x.noSale,
      }),
      { net: 0, tax: 0, service: 0, tips: 0, collected: 0, expected: 0, counted: 0, over: 0, noSale: 0 },
    );

    return { perBucket, totals };
  };

  const cur = aggregate(ctx.range, ctx.buckets);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange, ctx.prevBuckets) : null;
  const shortDays = ctx.groupBy === "day" ? cur.perBucket.filter((x) => x.over < 0).length : 0;

  return {
    live: true,
    kpis: [
      { id: "collected", label: "Total collected", value: cur.totals.collected, prev: prev?.totals.collected ?? null, fmt: "money", metric: "collected" },
      { id: "expected", label: "Cash expected", value: cur.totals.expected, prev: prev?.totals.expected ?? null, fmt: "money" },
      {
        id: "over",
        label: "Over / short",
        value: cur.totals.over,
        fmt: "money",
        good: "none",
        sub: cur.totals.over === 0 ? "Every drawer balanced" : cur.totals.over < 0 ? "Cash missing at close" : "Extra cash at close",
      },
      {
        id: "short",
        label: "Days short",
        value: shortDays,
        fmt: "count",
        good: "none",
        sub: ctx.groupBy === "day" ? `of ${ctx.buckets.length} days` : "group by day to count",
      },
      {
        id: "nosale",
        label: "No-sale openings",
        value: cur.totals.noSale,
        fmt: "count",
        good: "down",
        sub: "drawer opened without a bill",
      },
    ],
    chart: {
      labels: ctx.buckets.map((b) => b.label),
      subs: ctx.buckets.map((b) => b.sub),
      metrics: [
        { key: "collected", label: "Total collected", fmt: "money" },
        { key: "net", label: "Net sales", fmt: "money" },
      ],
      cur: {
        collected: cur.perBucket.map((x) => x.collected),
        net: cur.perBucket.map((x) => x.net),
      },
      prev: prev
        ? {
            collected: prev.perBucket.map((x) => x.collected),
            net: prev.perBucket.map((x) => x.net),
          }
        : null,
    },
    firstCol: periodName[ctx.groupBy],
    columns: [
      { key: "net", label: "Net sales", fmt: "money" },
      { key: "tax", label: "Sales tax", fmt: "money", optional: true },
      { key: "service", label: "Service", fmt: "money", optional: true },
      { key: "tips", label: "Tips", fmt: "money", optional: true },
      { key: "collected", label: "Collected", fmt: "money", strong: true },
      { key: "expected", label: "Cash expected", fmt: "money", muted: true, optional: true },
      { key: "counted", label: "Cash counted", fmt: "money", optional: true },
      { key: "over", label: "Over / short", fmt: "money" },
      { key: "noSale", label: "No-sale", fmt: "count", optional: true },
    ],
    rows: ctx.buckets.map((b, i) => {
      const x = cur.perBucket[i];
      return {
        id: b.key,
        label: b.label,
        sub: x.hasOpen && ctx.groupBy === "day" ? "Still open" : b.sub,
        cells: {
          net: x.net,
          tax: x.tax,
          service: x.service,
          tips: x.tips,
          collected: x.collected,
          expected: x.expected,
          counted: x.counted,
          over: x.over,
          noSale: x.noSale,
        },
        prev: prev ? { collected: prev.perBucket[i].collected, net: prev.perBucket[i].net } : null,
        tones: { over: (x.hasOpen ? "info" : x.over < 0 ? "bad" : x.over > 0 ? "warn" : "good") as Tone },
      };
    }),
    total: {
      id: "total",
      label: "Total",
      cells: cur.totals,
      prev: prev ? { collected: prev.totals.collected, net: prev.totals.net } : null,
      tones: { over: (cur.totals.over < 0 ? "bad" : "good") as Tone },
    },
    note: `Live Z-Report aggregated from closed orders, order_payments, order_refunds, and shifts in SQLite.${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories, shiftWhole: true })}`,
  };
}

/* ------------------------------------------------------------ 6. tax-summary */

function buildTaxSummaryReport(
  db: PosDb,
  ctx: LiveReportCtx,
  cfg: { taxAuthority: string; taxCashBps: number; taxCardBps: number },
): ReportResult {
  const highThreshold = Math.max(cfg.taxCashBps, cfg.taxCardBps + 1);
  const highPctLabel = `${(cfg.taxCashBps / 100).toFixed(0)}%`;
  const lowPctLabel = `${(cfg.taxCardBps / 100).toFixed(0)}%`;

  const aggregate = (range: ReportDateRange, buckets: ReportBucket[]) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

    const catScope = loadCategoryOrderScope(db, ctx, range);

    const closed = db
      .select({
        id: orders.id,
        businessDate: orders.businessDate,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        serviceCharge: orders.serviceCharge,
        packagingFee: orders.packagingFee,
        taxBps: orders.taxBps,
        taxAmount: orders.taxAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    const perBucket = buckets.map((b) => {
      let invoices = 0;
      let taxable = 0;
      let high = 0;
      let low = 0;
      let tax = 0;
      for (const o of closed) {
        if (o.businessDate < b.from || o.businessDate > b.to) continue;
        invoices += 1;
        const scoped = catScope?.get(o.id);
        const orderTaxable = o.subtotal - o.discountAmount + o.serviceCharge + o.packagingFee;
        const t = scoped ? Math.round(o.taxAmount * scoped.ratio) : o.taxAmount;
        taxable += scoped ? Math.round(orderTaxable * scoped.ratio) : orderTaxable;
        tax += t;
        if (o.taxBps >= highThreshold) high += t;
        else low += t;
      }
      return { invoices, taxable, high, low, tax };
    });

    const totals = perBucket.reduce(
      (acc, x) => ({
        invoices: acc.invoices + x.invoices,
        taxable: acc.taxable + x.taxable,
        high: acc.high + x.high,
        low: acc.low + x.low,
        tax: acc.tax + x.tax,
      }),
      { invoices: 0, taxable: 0, high: 0, low: 0, tax: 0 },
    );

    return { perBucket, totals };
  };

  const cur = aggregate(ctx.range, ctx.buckets);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange, ctx.prevBuckets) : null;

  return {
    live: true,
    kpis: [
      { id: "tax", label: "Sales tax payable", value: cur.totals.tax, prev: prev?.totals.tax ?? null, fmt: "money", good: "none", metric: "tax" },
      { id: "high", label: `On cash & credit · ${highPctLabel}`, value: cur.totals.high, prev: prev?.totals.high ?? null, fmt: "money", good: "none" },
      { id: "low", label: `On card & wallet · ${lowPctLabel}`, value: cur.totals.low, prev: prev?.totals.low ?? null, fmt: "money", good: "none" },
      { id: "inv", label: "Invoices reported", value: cur.totals.invoices, fmt: "count", good: "none", sub: "closed bills with frozen tax" },
      { id: "taxable", label: "Taxable sales", value: cur.totals.taxable, prev: prev?.totals.taxable ?? null, fmt: "money", metric: "taxable" },
    ],
    chart: {
      labels: ctx.buckets.map((b) => b.label),
      subs: ctx.buckets.map((b) => b.sub),
      metrics: [
        { key: "tax", label: "Sales tax", fmt: "money" },
        { key: "taxable", label: "Taxable sales", fmt: "money" },
      ],
      cur: {
        tax: cur.perBucket.map((x) => x.tax),
        taxable: cur.perBucket.map((x) => x.taxable),
      },
      prev: prev
        ? {
            tax: prev.perBucket.map((x) => x.tax),
            taxable: prev.perBucket.map((x) => x.taxable),
          }
        : null,
    },
    firstCol: periodName[ctx.groupBy],
    columns: [
      { key: "invoices", label: "Invoices", fmt: "count", optional: true },
      { key: "taxable", label: "Taxable sales", fmt: "money" },
      { key: "high", label: `Tax at ${highPctLabel}`, fmt: "money", optional: true },
      { key: "low", label: `Tax at ${lowPctLabel}`, fmt: "money", optional: true },
      { key: "tax", label: "Total tax", fmt: "money", strong: true },
      { key: "dTax", label: "vs before", fmt: "pct", delta: "tax" },
    ],
    rows: ctx.buckets.map((b, i) => ({
      id: b.key,
      label: b.label,
      sub: b.sub,
      cells: cur.perBucket[i],
      prev: prev ? prev.perBucket[i] : null,
    })),
    total: {
      id: "total",
      label: "Total",
      cells: cur.totals,
      prev: prev ? prev.totals : null,
    },
    note: `Live frozen tax figures filed under ${cfg.taxAuthority}. Cash/Bank/Account/Foodpanda (${highPctLabel}) and Card/JazzCash/Easypaisa (${lowPctLabel}) sum exactly to total tax.${filterNoteSuffix(ctx)}`,
  };
}

/* ------------------------------------------------------------ 7. sales-by-hour */

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_LABEL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function buildSalesByHourReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const aggregate = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));
    const catScope = loadCategoryOrderScope(db, ctx, range);

    const closed = db
      .select({
        id: orders.id,
        businessDate: orders.businessDate,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    const refundRows = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          staffIds: ctx.staffIds,
          dayparts: ctx.dayparts,
        });

    const hours = Array.from({ length: 24 }, () => ({ orders: 0, net: 0, refunds: 0 }));
    const weekdays = Array.from({ length: 7 }, () => ({ orders: 0, net: 0 }));
    let totalOrders = 0;
    let totalNet = 0;

    for (const o of closed) {
      const h = localHourKarachi(o.closedAt ?? o.openedAt);
      const scoped = catScope?.get(o.id);
      const val = scoped ? scoped.gross - scoped.discountShare : o.subtotal - o.discountAmount;
      hours[h].orders += 1;
      hours[h].net += val;
      const dow = new Date(parseUtcDate(o.businessDate)).getUTCDay();
      weekdays[dow].orders += 1;
      weekdays[dow].net += val;
      totalOrders += 1;
      totalNet += val;
    }

    for (const r of refundRows) {
      hours[r.hour].refunds += r.amount;
      hours[r.hour].net -= r.amount;
      const dow = new Date(parseUtcDate(r.businessDate)).getUTCDay();
      weekdays[dow].net -= r.amount;
      totalNet -= r.amount;
    }

    return { hours, weekdays, totalOrders, totalNet };
  };

  const cur = aggregate(ctx.range);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange) : null;

  const activeHours: number[] = [];
  for (let h = 0; h < 24; h++) {
    const ch = cur.hours[h];
    const ph = prev?.hours[h];
    if (
      ch.orders > 0 ||
      ch.net !== 0 ||
      ch.refunds > 0 ||
      (ph && (ph.orders > 0 || ph.net !== 0 || ph.refunds > 0))
    ) {
      activeHours.push(h);
    }
  }

  const bestPos = bestIndex(activeHours.map((h) => cur.hours[h].net));
  const bestHour = bestPos >= 0 ? activeHours[bestPos] : -1;

  const sumHours = (src: ReturnType<typeof aggregate>, hrs: readonly number[]) =>
    hrs.reduce((s, h) => s + src.hours[h].net, 0);

  const lunchNet = sumHours(cur, DAYPART_HOURS.lunch);
  const dinnerNet = sumHours(cur, DAYPART_HOURS.dinner);
  const lateNet = sumHours(cur, DAYPART_HOURS.late);

  const rows: Row[] = activeHours.map((h) => {
    const c = cur.hours[h];
    const p = prev?.hours[h];
    return {
      id: String(h).padStart(2, "0"),
      label: hourLabel(h),
      sub: `– ${hourLabel(h + 1)}`,
      cells: {
        orders: c.orders,
        avg: c.orders > 0 ? Math.round(c.net / c.orders) : 0,
        perDay: Math.round(c.net / Math.max(1, ctx.days)),
        net: c.net,
      },
      prev: p
        ? {
            orders: p.orders,
            avg: p.orders > 0 ? Math.round(p.net / p.orders) : 0,
            perDay: Math.round(p.net / Math.max(1, ctx.prevDays)),
            net: p.net,
          }
        : null,
      best: h === bestHour && activeHours.length > 1,
    };
  });

  const dowParts = WEEKDAY_ORDER.map((d) => ({
    label: WEEKDAY_LABEL[d],
    ...cur.weekdays[d],
  })).filter((d) => d.orders > 0 || d.net !== 0);
  const dowSummary = dowParts.length
    ? ` Day-of-week split: ${dowParts.map((d) => `${d.label} Rs ${d.net.toLocaleString("en-PK")} (${d.orders})`).join(" · ")}.`
    : " No closed sales in this date range.";

  return {
    live: true,
    kpis: [
      {
        id: "peak",
        label: "Busiest hour",
        value: bestHour >= 0 ? cur.hours[bestHour].net : 0,
        fmt: "money",
        good: "none",
        sub:
          bestHour >= 0
            ? `${hourLabel(bestHour)} – ${hourLabel(bestHour + 1)} · ${cur.hours[bestHour].orders} orders`
            : "No orders yet",
      },
      {
        id: "lunch",
        label: "Lunch · 12–3 PM",
        value: lunchNet,
        prev: prev ? sumHours(prev, DAYPART_HOURS.lunch) : null,
        fmt: "money",
      },
      {
        id: "dinner",
        label: "Dinner · 6–10 PM",
        value: dinnerNet,
        prev: prev ? sumHours(prev, DAYPART_HOURS.dinner) : null,
        fmt: "money",
        sub: `late night 10 PM–4 AM: Rs ${lateNet.toLocaleString("en-PK")}`,
      },
      {
        id: "oph",
        label: "Orders / active hour",
        value: div(cur.totalOrders, ctx.days * Math.max(1, activeHours.length)),
        prev: prev ? div(prev.totalOrders, Math.max(1, ctx.prevDays) * Math.max(1, activeHours.length)) : null,
        fmt: "count",
        sub: `${activeHours.length} active hour${activeHours.length === 1 ? "" : "s"}`,
      },
    ],
    chart: {
      labels: rows.map((r) => r.label),
      subs: rows.map((r) => r.sub ?? ""),
      metrics: [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "orders", label: "Orders", fmt: "count" },
      ],
      cur: {
        net: rows.map((r) => Number(r.cells.net)),
        orders: rows.map((r) => Number(r.cells.orders)),
      },
      prev: prev
        ? {
            net: rows.map((r) => r.prev?.net ?? 0),
            orders: rows.map((r) => r.prev?.orders ?? 0),
          }
        : null,
      best: bestPos >= 0 ? bestPos : undefined,
    },
    firstCol: "Hour",
    columns: [
      { key: "orders", label: "Orders", fmt: "count" },
      { key: "avg", label: "Avg bill", fmt: "money", optional: true },
      { key: "perDay", label: "Per day", fmt: "money", optional: true },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
      { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
      { key: "share", label: "Share", fmt: "pct", share: "net" },
    ],
    rows,
    total: {
      id: "total",
      label: "Total",
      cells: {
        orders: cur.totalOrders,
        avg: cur.totalOrders > 0 ? Math.round(cur.totalNet / cur.totalOrders) : 0,
        perDay: Math.round(cur.totalNet / Math.max(1, ctx.days)),
        net: cur.totalNet,
      },
      prev: prev ? { orders: prev.totalOrders, net: prev.totalNet } : null,
    },
    note: `Live SQL hourly sales grouped in Asia/Karachi (00–23, active hours shown).${dowSummary}${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ 8. sales-by-type */

type SalesTypeKey = "dine-in-pos" | "dine-in-qr" | "takeaway" | "delivery" | "foodpanda";

const SALES_TYPE_META: Array<{ id: SalesTypeKey; channel: ReportChannel; label: string; color: string }> = [
  { id: "dine-in-pos", channel: "dine-in", label: "Dine-in (POS)", color: "#ea580c" },
  { id: "dine-in-qr", channel: "dine-in", label: "Dine-in (QR)", color: "#f97316" },
  { id: "takeaway", channel: "takeaway", label: "Takeaway", color: "#2563eb" },
  { id: "delivery", channel: "delivery", label: "Delivery", color: "#16a34a" },
  { id: "foodpanda", channel: "foodpanda", label: "Foodpanda", color: "#ec4899" },
];

function loadQrLinkedOrderIds(db: PosDb, branchId: string, orderIds: string[]): Set<string> {
  const linked = new Set<string>();
  for (const chunk of chunkArray(orderIds)) {
    const rows = db
      .select({ linkedOrderId: qrOrders.linkedOrderId })
      .from(qrOrders)
      .where(
        and(
          eq(qrOrders.branchId, branchId),
          eq(qrOrders.status, "accepted"),
          inArray(qrOrders.linkedOrderId, chunk),
        ),
      )
      .all();
    for (const r of rows) {
      if (r.linkedOrderId) linked.add(r.linkedOrderId);
    }
  }
  return linked;
}

function buildSalesByTypeReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const visibleTypes =
    ctx.channels.length > 0
      ? SALES_TYPE_META.filter((t) => ctx.channels.includes(t.channel))
      : SALES_TYPE_META;

  const aggregate = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));
    const catScope = loadCategoryOrderScope(db, ctx, range);

    const closed = db
      .select({
        id: orders.id,
        serviceType: orders.serviceType,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    const refundRows = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          staffIds: ctx.staffIds,
          dayparts: ctx.dayparts,
        });

    const dineInIds = [
      ...new Set([
        ...closed.filter((o) => o.serviceType === "dine-in").map((o) => o.id),
        ...refundRows.filter((r) => r.serviceType === "dine-in").map((r) => r.orderId),
      ]),
    ];
    const qrLinked = loadQrLinkedOrderIds(db, ctx.branchId, dineInIds);

    const bucketOf = (orderId: string, serviceType: ReportChannel): SalesTypeKey => {
      if (serviceType === "dine-in") return qrLinked.has(orderId) ? "dine-in-qr" : "dine-in-pos";
      return serviceType;
    };

    const byType = new Map<SalesTypeKey, { orders: number; net: number; refunds: number }>();
    for (const t of SALES_TYPE_META) byType.set(t.id, { orders: 0, net: 0, refunds: 0 });

    let totalOrders = 0;
    let totalNet = 0;

    for (const o of closed) {
      const key = bucketOf(o.id, o.serviceType);
      const scoped = catScope?.get(o.id);
      const net = scoped ? scoped.gross - scoped.discountShare : o.subtotal - o.discountAmount;
      const b = byType.get(key)!;
      b.orders += 1;
      b.net += net;
      totalOrders += 1;
      totalNet += net;
    }

    for (const r of refundRows) {
      const key = bucketOf(r.orderId, r.serviceType);
      const b = byType.get(key)!;
      b.refunds += r.amount;
      b.net -= r.amount;
      totalNet -= r.amount;
    }

    return { byType, totalOrders, totalNet };
  };

  const cur = aggregate(ctx.range);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange) : null;

  const rows: Row[] = visibleTypes.map((t) => {
    const c = cur.byType.get(t.id)!;
    const p = prev?.byType.get(t.id);
    return {
      id: t.id,
      label: t.label,
      dot: t.color,
      cells: {
        orders: c.orders,
        avg: c.orders > 0 ? Math.round(c.net / c.orders) : 0,
        net: c.net,
      },
      prev: p ? { orders: p.orders, net: p.net } : null,
    };
  });

  const bestPos = bestIndex(rows.map((r) => Number(r.cells.net)));

  return {
    live: true,
    kpis: visibleTypes.map((t) => {
      const c = cur.byType.get(t.id)!;
      const p = prev?.byType.get(t.id);
      return {
        id: t.id,
        label: t.label,
        value: c.net,
        prev: p ? p.net : null,
        fmt: "money" as const,
        sub: `${c.orders} order${c.orders === 1 ? "" : "s"}`,
      };
    }),
    chart: {
      labels: visibleTypes.map((t) => t.label),
      metrics: [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "orders", label: "Orders", fmt: "count" },
      ],
      cur: {
        net: visibleTypes.map((t) => cur.byType.get(t.id)!.net),
        orders: visibleTypes.map((t) => cur.byType.get(t.id)!.orders),
      },
      prev: prev
        ? {
            net: visibleTypes.map((t) => prev.byType.get(t.id)!.net),
            orders: visibleTypes.map((t) => prev.byType.get(t.id)!.orders),
          }
        : null,
      best: bestPos >= 0 ? bestPos : undefined,
    },
    firstCol: "Order type",
    columns: [
      { key: "orders", label: "Orders", fmt: "count" },
      { key: "dOrders", label: "Orders vs before", fmt: "pct", delta: "orders", optional: true },
      { key: "avg", label: "Avg bill", fmt: "money" },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
      { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
      { key: "share", label: "Share", fmt: "pct", share: "net" },
    ],
    rows,
    total: {
      id: "total",
      label: "Total",
      cells: {
        orders: cur.totalOrders,
        avg: cur.totalOrders > 0 ? Math.round(cur.totalNet / cur.totalOrders) : 0,
        net: cur.totalNet,
      },
      prev: prev ? { orders: prev.totalOrders, net: prev.totalNet } : null,
    },
    note: `Live SQL order types with channel refunds subtracted. Dine-in (QR) includes closed dine-in orders linked via qr_orders.linkedOrderId. Foodpanda sales are before Foodpanda commission.${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ 9. cash-drawer */

const MOVE_KIND_LABEL: Record<"cash_in" | "cash_out" | "no_sale", string> = {
  cash_in: "Cash in",
  cash_out: "Cash out",
  no_sale: "No sale",
};

const MOVE_KIND_TONE: Record<"cash_in" | "cash_out" | "no_sale", Tone> = {
  cash_in: "good",
  cash_out: "warn",
  no_sale: "info",
};

function buildCashDrawerReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const shiftRows = db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.branchId, ctx.branchId),
        gte(shifts.businessDate, ctx.range.from),
        lte(shifts.businessDate, ctx.range.to),
      ),
    )
    .orderBy(desc(shifts.openedAt))
    .all();

  const staffFilterSet = ctx.staffIds && ctx.staffIds.length > 0 ? new Set(ctx.staffIds) : null;

  let totalFloat = 0;
  let totalCashSales = 0;
  let totalCreditCash = 0;
  let totalCashDeposits = 0;
  let totalCashIn = 0;
  let totalCashOut = 0;
  let totalCashRefunds = 0;
  let totalExpected = 0;
  let totalCounted = 0;
  let totalOver = 0;
  let shortSum = 0;
  let excessSum = 0;
  let totalNoSale = 0;
  let cashInEntries = 0;
  let cashOutEntries = 0;
  let closedCount = 0;
  let openCount = 0;
  let matchedShiftCount = 0;

  const shiftDetailRows: Row[] = [];
  const moveDetailRows: Row[] = [];

  for (const s of shiftRows) {
    const rep = buildShiftReport(db, ctx.branchId, s.id);
    const filteredMoves = rep.drawerMoves.moves.filter(
      (m) =>
        (!staffFilterSet || staffFilterSet.has(m.actorId)) &&
        matchesDaypart(m.createdAt, ctx.dayparts),
    );
    const shiftMatchesStaff =
      !staffFilterSet ||
      staffFilterSet.has(s.openedById) ||
      (s.closedById !== null && staffFilterSet.has(s.closedById)) ||
      filteredMoves.length > 0;
    if (!shiftMatchesStaff) continue;

    matchedShiftCount += 1;
    const isOpen = rep.shift.status === "open";
    const over = rep.variance ?? 0;
    if (isOpen) {
      openCount += 1;
    } else {
      closedCount += 1;
      totalCounted += rep.countedCash ?? 0;
      totalOver += over;
      if (over < 0) shortSum += Math.abs(over);
      else if (over > 0) excessSum += over;
    }

    totalFloat += rep.openingFloat;
    totalCashSales += rep.paymentsByMethod.Cash.total;
    totalCreditCash += rep.creditCollectionsByMethod.Cash.total;
    totalCashDeposits += rep.cashDeposits;
    totalCashIn += rep.drawerMoves.cashIn;
    totalCashOut += rep.drawerMoves.cashOut;
    totalCashRefunds += rep.refundsByMethod.Cash.total;
    totalExpected += rep.expectedCash;
    totalNoSale += rep.drawerMoves.noSaleCount;

    const kindLabel = s.shiftKind.charAt(0).toUpperCase() + s.shiftKind.slice(1);
    const statusLabel = isOpen ? "Open" : over < 0 ? "Short" : over > 0 ? "Over" : "Balanced";
    const statusTone: Tone = isOpen ? "info" : over < 0 ? "bad" : over > 0 ? "warn" : "good";
    const openTime = formatClockKarachi(s.openedAt);
    const closeTime = isOpen ? "open" : formatClockKarachi(s.closedAt ?? s.openedAt);

    shiftDetailRows.push({
      id: `shift:${s.id}`,
      label: fmtDateUtc(s.businessDate, { day: "numeric", month: "short" }),
      sub: `${kindLabel} shift`,
      cells: {
        kind: "Shift",
        status: statusLabel,
        float: rep.openingFloat,
        cashSales: rep.paymentsByMethod.Cash.total,
        creditCash: rep.creditCollectionsByMethod.Cash.total,
        cashDeposits: rep.cashDeposits,
        cashIn: rep.drawerMoves.cashIn,
        cashOut: rep.drawerMoves.cashOut,
        cashRefunds: rep.refundsByMethod.Cash.total,
        expected: rep.expectedCash,
        counted: isOpen ? "" : (rep.countedCash ?? ""),
        over: isOpen ? "" : over,
        noSale: rep.drawerMoves.noSaleCount,
        detail: `${openTime}–${closeTime} · ${rep.shift.openedByName ?? "Staff"}`,
      },
      tones: {
        kind: "info",
        status: statusTone,
        over: statusTone,
      },
    });

    for (const m of filteredMoves) {
      if (m.kind === "cash_in") cashInEntries += 1;
      else if (m.kind === "cash_out") cashOutEntries += 1;
      const moveDate = getBusinessDate(m.createdAt, ctx.dayClosesAt, TIME_ZONE);
      moveDetailRows.push({
        id: `move:${m.id}`,
        label: fmtDateUtc(moveDate, { day: "numeric", month: "short" }),
        sub: `${formatClockKarachi(m.createdAt)} · ${kindLabel}`,
        subtotal: true,
        cells: {
          kind: MOVE_KIND_LABEL[m.kind],
          status: m.actorName ?? "Staff",
          float: "",
          cashSales: "",
          creditCash: "",
          cashDeposits: "",
          cashIn: m.kind === "cash_in" ? m.amount : "",
          cashOut: m.kind === "cash_out" ? m.amount : "",
          cashRefunds: "",
          expected: "",
          counted: "",
          over: "",
          noSale: m.kind === "no_sale" ? 1 : "",
          detail: m.reason || "—",
        },
        tones: { kind: MOVE_KIND_TONE[m.kind] },
      });
    }
  }

  // Fallback count for filtered moves summary when no shift filter excluded shifts
  const rows: Row[] = [...shiftDetailRows, ...moveDetailRows];

  const prevMovesConds = [
    eq(cashDrawerMoves.branchId, ctx.branchId),
    gte(cashDrawerMoves.createdAt, ctx.prevRange ? parseUtcDate(ctx.prevRange.from) - DAY_MS : 0),
    lte(cashDrawerMoves.createdAt, ctx.prevRange ? parseUtcDate(ctx.prevRange.to) + 2 * DAY_MS : 0),
  ];
  let prevCashIn: number | null = null;
  let prevCashOut: number | null = null;
  let prevNoSale: number | null = null;
  if (ctx.prevRange) {
    if (ctx.staffIds && ctx.staffIds.length > 0) {
      prevMovesConds.push(inArray(cashDrawerMoves.actorId, ctx.staffIds));
    }
    const prevMoves = db
      .select({
        kind: cashDrawerMoves.kind,
        amount: cashDrawerMoves.amount,
        createdAt: cashDrawerMoves.createdAt,
      })
      .from(cashDrawerMoves)
      .where(and(...prevMovesConds))
      .all()
      .filter((m) => {
        const bdate = getBusinessDate(m.createdAt, ctx.dayClosesAt, TIME_ZONE);
        return (
          bdate >= ctx.prevRange!.from &&
          bdate <= ctx.prevRange!.to &&
          matchesDaypart(m.createdAt, ctx.dayparts)
        );
      });
    prevCashIn = prevMoves.filter((m) => m.kind === "cash_in").reduce((s, m) => s + m.amount, 0);
    prevCashOut = prevMoves.filter((m) => m.kind === "cash_out").reduce((s, m) => s + m.amount, 0);
    prevNoSale = prevMoves.filter((m) => m.kind === "no_sale").length;
  }

  return {
    live: true,
    kpis: [
      {
        id: "in",
        label: "Cash in",
        value: totalCashIn,
        prev: prevCashIn,
        fmt: "money",
        good: "none",
        sub: `${cashInEntries} entr${cashInEntries === 1 ? "y" : "ies"}`,
      },
      {
        id: "out",
        label: "Cash out / payouts",
        value: totalCashOut,
        prev: prevCashOut,
        fmt: "money",
        good: "down",
        sub: `${cashOutEntries} entr${cashOutEntries === 1 ? "y" : "ies"}`,
      },
      {
        id: "refunds",
        label: "Cash refunds",
        value: totalCashRefunds,
        fmt: "money",
        good: "down",
        sub: `${matchedShiftCount} shift${matchedShiftCount === 1 ? "" : "s"}${openCount ? ` · ${openCount} open` : ""}`,
      },
      {
        id: "short",
        label: "Over / short",
        value: totalOver,
        fmt: "money",
        good: "none",
        sub: closedCount
          ? `short Rs ${shortSum.toLocaleString("en-PK")} · over Rs ${excessSum.toLocaleString("en-PK")}`
          : "no closed shifts yet",
      },
      {
        id: "nosale",
        label: "No-sale openings",
        value: totalNoSale,
        prev: prevNoSale,
        fmt: "count",
        good: "down",
        sub: "drawer opened without a bill",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "kind", label: "Entry", fmt: "text", left: true },
      { key: "status", label: "Status / By", fmt: "text", left: true },
      { key: "float", label: "Float", fmt: "money", muted: true, optional: true },
      { key: "cashSales", label: "Cash sales", fmt: "money", optional: true },
      { key: "creditCash", label: "Credit cash", fmt: "money", optional: true },
      { key: "cashDeposits", label: "Cash deposits", fmt: "money", optional: true },
      { key: "cashIn", label: "Cash in", fmt: "money", optional: true },
      { key: "cashOut", label: "Cash out", fmt: "money", minus: true, optional: true },
      { key: "cashRefunds", label: "Cash refunds", fmt: "money", minus: true, optional: true },
      { key: "expected", label: "Expected", fmt: "money", strong: true },
      { key: "counted", label: "Counted", fmt: "money", optional: true },
      { key: "over", label: "Over / short", fmt: "money" },
      { key: "noSale", label: "No-sale", fmt: "count", optional: true },
      { key: "detail", label: "Details / Reason", fmt: "text", left: true },
    ],
    rows,
    total: matchedShiftCount
      ? {
          id: "total",
          label: `${matchedShiftCount} shift${matchedShiftCount === 1 ? "" : "s"}`,
          cells: {
            kind: "",
            status: `${moveDetailRows.length} move${moveDetailRows.length === 1 ? "" : "s"}`,
            float: totalFloat,
            cashSales: totalCashSales,
            creditCash: totalCreditCash,
            cashDeposits: totalCashDeposits,
            cashIn: totalCashIn,
            cashOut: totalCashOut,
            cashRefunds: totalCashRefunds,
            expected: totalExpected,
            counted: closedCount ? totalCounted : "",
            over: closedCount ? totalOver : "",
            noSale: totalNoSale,
            detail: "",
          },
          tones: closedCount ? { over: totalOver < 0 ? "bad" : totalOver > 0 ? "warn" : "good" } : undefined,
        }
      : undefined,
    note: `Expected = float + cash sales + cash credit collections + cash deposits + cash in − cash out − cash refunds. Drawer-move detail rows are listed under shifts and excluded from the shift total to prevent double-counting. Open shifts show blank counted cash until closed.${filterNoteSuffix(ctx, { shiftWhole: true })}`,
  };
}

/* ------------------------------------------------------------ 10. staff-sales */

const ROLE_LABEL: Record<string, string> = {
  manager: "Manager",
  cashier: "Cashier",
  waiter: "Waiter",
  host: "Host",
  "kitchen-lead": "Kitchen lead",
  kitchen: "Kitchen",
  rider: "Rider",
};

function buildStaffSalesReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const staffFilterSet = ctx.staffIds && ctx.staffIds.length > 0 ? new Set(ctx.staffIds) : null;

  const ownerOfOrder = (o: {
    serviceType: ReportChannel;
    cashierId: string | null;
    serverId: string | null;
  }): string => {
    const picked = o.serviceType === "dine-in" ? (o.serverId ?? o.cashierId) : (o.cashierId ?? o.serverId);
    return picked ?? "unassigned";
  };

  const aggregate = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));
    const catScope = loadCategoryOrderScope(db, ctx, range);

    const closed = db
      .select({
        id: orders.id,
        serviceType: orders.serviceType,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        tipAmount: orders.tipAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    const voidConds = [
      eq(orders.branchId, ctx.branchId),
      inArray(orders.status, ["voided", "cancelled"]),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) voidConds.push(inArray(orders.serviceType, ctx.channels));

    const voidRows = db
      .select({
        subtotal: orders.subtotal,
        total: orders.total,
        voidedById: orders.voidedById,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        updatedAt: orders.updatedAt,
      })
      .from(orders)
      .where(and(...voidConds))
      .all()
      .filter((o) => matchesDaypart(o.closedAt ?? o.updatedAt, ctx.dayparts));

    const refundRows = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          dayparts: ctx.dayparts,
        });

    const map = new Map<
      string,
      {
        orders: number;
        net: number;
        discounts: number;
        voidCount: number;
        voidValue: number;
        refundCount: number;
        refundAmount: number;
        tips: number;
      }
    >();
    const ensure = (id: string) => {
      let row = map.get(id);
      if (!row) {
        row = {
          orders: 0,
          net: 0,
          discounts: 0,
          voidCount: 0,
          voidValue: 0,
          refundCount: 0,
          refundAmount: 0,
          tips: 0,
        };
        map.set(id, row);
      }
      return row;
    };

    for (const o of closed) {
      const ownerId = ownerOfOrder(o);
      if (staffFilterSet && !staffFilterSet.has(ownerId)) continue;
      const scoped = catScope?.get(o.id);
      const oGross = scoped ? scoped.gross : o.subtotal;
      const oDisc = scoped ? scoped.discountShare : o.discountAmount;
      const oTip = scoped ? Math.round(o.tipAmount * scoped.ratio) : o.tipAmount;
      const entry = ensure(ownerId);
      entry.orders += 1;
      entry.net += oGross - oDisc;
      entry.discounts += oDisc;
      entry.tips += oTip;
    }

    for (const v of voidRows) {
      const actorId = v.voidedById ?? v.cashierId ?? v.serverId ?? "unassigned";
      if (staffFilterSet && !staffFilterSet.has(actorId)) continue;
      const entry = ensure(actorId);
      entry.voidCount += 1;
      entry.voidValue += v.total > 0 ? v.total : v.subtotal;
    }

    for (const r of refundRows) {
      const actorId = r.actorId || "unassigned";
      if (staffFilterSet && !staffFilterSet.has(actorId)) continue;
      const entry = ensure(actorId);
      entry.refundCount += 1;
      entry.refundAmount += r.amount;
    }

    return map;
  };

  const curMap = aggregate(ctx.range);
  const prevMap = ctx.prevRange ? aggregate(ctx.prevRange) : null;

  const staffIdsToLoad = [...curMap.keys()].filter((id) => id !== "unassigned");
  const staffById = new Map<string, { name: string; role: string }>();
  for (const chunk of chunkArray(staffIdsToLoad)) {
    const members = db
      .select({ id: staffMembers.id, name: staffMembers.name, role: staffMembers.role })
      .from(staffMembers)
      .where(inArray(staffMembers.id, chunk))
      .all();
    for (const m of members) staffById.set(m.id, { name: m.name, role: m.role });
  }

  const rows: Row[] = [...curMap.entries()]
    .map(([id, v]) => {
      const info = id === "unassigned" ? null : staffById.get(id);
      const roleText = info ? (ROLE_LABEL[info.role] ?? info.role) : "Unassigned";
      const prev = prevMap?.get(id);
      return {
        id,
        label: info?.name ?? (id === "unassigned" ? "Unassigned" : "Former staff"),
        sub: roleText,
        cells: {
          role: roleText,
          orders: v.orders,
          avg: v.orders > 0 ? Math.round(v.net / v.orders) : 0,
          net: v.net,
          discounts: v.discounts,
          voidCount: v.voidCount,
          voidValue: v.voidValue,
          refundCount: v.refundCount,
          refundAmount: v.refundAmount,
          tips: v.tips,
        },
        prev: prevMap ? { net: prev?.net ?? 0, orders: prev?.orders ?? 0 } : null,
        tones: {
          ...(v.voidCount > 0 ? { voidCount: "warn" as Tone } : {}),
          ...(v.refundCount > 0 ? { refundCount: "warn" as Tone } : {}),
        },
      };
    })
    .sort((a, b) => Number(b.cells.net) - Number(a.cells.net) || Number(b.cells.voidCount) - Number(a.cells.voidCount));

  let totalOrders = 0;
  let totalNet = 0;
  let totalDiscounts = 0;
  let totalVoidCount = 0;
  let totalVoidValue = 0;
  let totalRefundCount = 0;
  let totalRefundAmount = 0;
  let totalTips = 0;
  for (const v of curMap.values()) {
    totalOrders += v.orders;
    totalNet += v.net;
    totalDiscounts += v.discounts;
    totalVoidCount += v.voidCount;
    totalVoidValue += v.voidValue;
    totalRefundCount += v.refundCount;
    totalRefundAmount += v.refundAmount;
    totalTips += v.tips;
  }
  const prevTotalNet = prevMap ? [...prevMap.values()].reduce((s, v) => s + v.net, 0) : null;
  const topSeller = rows[0];

  return {
    live: true,
    kpis: [
      { id: "net", label: "Net sales (pre-refund)", value: totalNet, prev: prevTotalNet, fmt: "money", metric: "net" },
      {
        id: "top",
        label: "Top seller",
        value: Number(topSeller?.cells.net ?? 0),
        fmt: "money",
        good: "none",
        sub: topSeller ? `${topSeller.label} · ${topSeller.cells.role}` : "No sales yet",
      },
      {
        id: "disc",
        label: "Discounts given",
        value: totalDiscounts,
        fmt: "money",
        good: "down",
        sub: `${(div(totalDiscounts, Math.max(1, totalNet + totalDiscounts)) * 100).toFixed(1)}% of gross`,
      },
      {
        id: "voids",
        label: "Voids",
        value: totalVoidCount,
        fmt: "count",
        good: "down",
        sub: `Rs ${totalVoidValue.toLocaleString("en-PK")} value`,
      },
      {
        id: "refunds",
        label: "Refunds",
        value: totalRefundCount,
        fmt: "count",
        good: "down",
        sub: `Rs ${totalRefundAmount.toLocaleString("en-PK")} refunded`,
      },
    ],
    chart: {
      labels: rows.slice(0, 12).map((r) => r.label.split(" ")[0]),
      metrics: [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "orders", label: "Bills", fmt: "count" },
      ],
      cur: {
        net: rows.slice(0, 12).map((r) => Number(r.cells.net)),
        orders: rows.slice(0, 12).map((r) => Number(r.cells.orders)),
      },
      prev: prevMap
        ? {
            net: rows.slice(0, 12).map((r) => r.prev?.net ?? 0),
            orders: rows.slice(0, 12).map((r) => r.prev?.orders ?? 0),
          }
        : null,
      best: rows.length ? 0 : undefined,
    },
    firstCol: "Staff member",
    columns: [
      { key: "role", label: "Role", fmt: "text", left: true, optional: true },
      { key: "orders", label: "Bills", fmt: "count" },
      { key: "avg", label: "Avg bill", fmt: "money", optional: true },
      { key: "net", label: "Net sales", fmt: "money", strong: true },
      { key: "discounts", label: "Discounts", fmt: "money", minus: true, muted: true },
      { key: "voidCount", label: "Voids", fmt: "count" },
      { key: "voidValue", label: "Void value", fmt: "money", optional: true },
      { key: "refundCount", label: "Refunds", fmt: "count" },
      { key: "refundAmount", label: "Refunded", fmt: "money", optional: true },
      { key: "tips", label: "Tips", fmt: "money", optional: true },
      { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `${rows.length} staff`,
          cells: {
            role: "",
            orders: totalOrders,
            avg: totalOrders > 0 ? Math.round(totalNet / totalOrders) : 0,
            net: totalNet,
            discounts: totalDiscounts,
            voidCount: totalVoidCount,
            voidValue: totalVoidValue,
            refundCount: totalRefundCount,
            refundAmount: totalRefundAmount,
            tips: totalTips,
          },
          prev: prevTotalNet !== null ? { net: prevTotalNet } : null,
        }
      : undefined,
    note: `Dine-in bills count for the waiter (serverId); takeaway, delivery and Foodpanda count for the cashier (cashierId). Net sales = subtotal − discounts rung up by that staff member; voids (by voidedById) and refunds (by actorId) sit beside performance. Rider attribution only applies via the Delivery report (not duplicated here).${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ 11. pnl */

const PNL_EXPENSE_CAT_LABEL: Record<CatId, string> = {
  ing: "Ingredients",
  bev: "Beverages",
  sal: "Salaries & wages",
  rent: "Rent",
  util: "Electricity & water",
  fuel: "Gas & fuel",
  pack: "Packaging",
  rep: "Repairs",
  cln: "Cleaning",
  mkt: "Marketing",
  del: "Delivery",
  oth: "Other",
};

const PNL_PURCHASE_CATS: ReadonlySet<CatId> = new Set<CatId>(["ing", "bev", "pack"]);

function buildPnlReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const hasCategories = Boolean(ctx.categories && ctx.categories.length > 0);
  const categorySet = hasCategories ? new Set(ctx.categories!) : null;

  const aggregate = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));
    const catScope = loadCategoryOrderScope(db, ctx, range);

    const closed = db
      .select({
        id: orders.id,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        serviceCharge: orders.serviceCharge,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts) &&
          (!catScope || catScope.has(o.id)),
      );

    let grossSales = 0;
    let discounts = 0;
    let serviceCharge = 0;
    for (const o of closed) {
      const scoped = catScope?.get(o.id);
      if (scoped) {
        grossSales += scoped.gross;
        discounts += scoped.discountShare;
        serviceCharge += Math.round(o.serviceCharge * scoped.ratio);
      } else {
        grossSales += o.subtotal;
        discounts += o.discountAmount;
        serviceCharge += o.serviceCharge;
      }
    }

    const refundRows = hasCategories
      ? []
      : loadRefundsByBusinessDate(db, ctx.branchId, range, ctx.dayClosesAt, {
          channels: ctx.channels,
          staffIds: ctx.staffIds,
          dayparts: ctx.dayparts,
        });
    const refunds = refundRows.reduce((s, r) => s + r.amount, 0);
    const netSales = grossSales - discounts - refunds;
    const totalRevenue = netSales + serviceCharge;

    // Sold order lines for recipe-based COGS
    const lineRows = db
      .select({
        orderId: orderLines.orderId,
        menuItemId: orderLines.menuItemId,
        variantId: orderLines.variantId,
        name: orderLines.name,
        qty: orderLines.qty,
        unitCost: orderLines.unitCost,
        menuItemCostPrice: menuItems.costPrice,
        sectionId: menuItems.sectionId,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orderLines.orderId, orders.id))
      .leftJoin(menuItems, eq(orderLines.menuItemId, menuItems.id))
      .where(and(...conds))
      .all()
      .filter((l) => {
        if (!matchesOrderStaff(l, ctx.staffIds) || !matchesDaypart(l.closedAt ?? l.openedAt, ctx.dayparts)) {
          return false;
        }
        if (categorySet && (!l.sectionId || !categorySet.has(l.sectionId))) {
          return false;
        }
        // order_lines.qty already excludes voided qty (orders.ts decrements qty on void).
        return l.qty > 0;
      });

    const menuIds = [...new Set(lineRows.flatMap((l) => (l.menuItemId ? [l.menuItemId] : [])))];
    const recipesByMenu = new Map<
      string,
      Array<{ variantId: string | null; stockSku: string; qtyBasePerUnit: number }>
    >();
    const neededSkus = new Set<string>();
    for (const chunk of chunkArray(menuIds)) {
      const recs = db
        .select({
          menuItemId: dishRecipes.menuItemId,
          variantId: dishRecipes.variantId,
          stockSku: dishRecipes.stockSku,
          qtyBasePerUnit: dishRecipes.qtyBasePerUnit,
        })
        .from(dishRecipes)
        .where(inArray(dishRecipes.menuItemId, chunk))
        .all();
      for (const r of recs) {
        neededSkus.add(r.stockSku);
        const list = recipesByMenu.get(r.menuItemId);
        if (list) list.push(r);
        else recipesByMenu.set(r.menuItemId, [r]);
      }
    }

    const stockBySku = new Map<string, { unitCost: number; baseScale: number }>();
    for (const chunk of chunkArray([...neededSkus])) {
      const items = db
        .select({
          sku: stockItems.sku,
          unitCost: stockItems.unitCost,
          baseScale: stockItems.baseScale,
        })
        .from(stockItems)
        .where(and(eq(stockItems.branchId, ctx.branchId), inArray(stockItems.sku, chunk)))
        .all();
      for (const it of items) {
        stockBySku.set(it.sku, { unitCost: it.unitCost, baseScale: it.baseScale });
      }
    }

    let cogsFloat = 0;
    const missingRecipeDishes = new Set<string>();
    const soldDishes = new Set<string>();

    for (const l of lineRows) {
      // order_lines.qty already excludes voided qty (orders.ts decrements qty on void).
      const kept = Math.max(0, l.qty);
      if (kept <= 0) continue;
      const dishKey = l.menuItemId ?? `custom:${l.name}`;
      soldDishes.add(dishKey);

      const candidates = l.menuItemId ? (recipesByMenu.get(l.menuItemId) ?? []) : [];
      const variantSpecific = l.variantId
        ? candidates.filter((r) => r.variantId === l.variantId)
        : [];
      const activeRecipes =
        variantSpecific.length > 0 ? variantSpecific : candidates.filter((r) => r.variantId === null);

      let resolvedCount = 0;
      let recipeUnitCost = 0;
      for (const r of activeRecipes) {
        const stock = stockBySku.get(r.stockSku);
        if (!stock || stock.baseScale <= 0) continue;
        resolvedCount += 1;
        recipeUnitCost += (r.qtyBasePerUnit / stock.baseScale) * stock.unitCost;
      }

      if (resolvedCount > 0) {
        cogsFloat += kept * recipeUnitCost;
      } else {
        missingRecipeDishes.add(dishKey);
        const fallbackUnitCost = l.unitCost > 0 ? l.unitCost : (l.menuItemCostPrice ?? 0);
        cogsFloat += kept * fallbackUnitCost;
      }
    }

    const cogs = Math.round(cogsFloat);
    const grossProfit = totalRevenue - cogs;

    // Approved expenses: separate OpEx from ing/bev/pack purchases (never double-count!)
    const expConds = [
      eq(expenses.branchId, ctx.branchId),
      eq(expenses.status, "approved"),
      isNull(expenses.deletedAt),
      gte(expenses.businessDate, range.from),
      lte(expenses.businessDate, range.to),
    ];
    if (ctx.staffIds && ctx.staffIds.length > 0) {
      expConds.push(inArray(expenses.submittedById, ctx.staffIds));
    }
    const expRows = db
      .select({
        category: expenses.category,
        amount: expenses.amount,
        spentAt: expenses.spentAt,
      })
      .from(expenses)
      .where(and(...expConds))
      .all()
      .filter((e) => matchesDaypart(e.spentAt, ctx.dayparts));

    const opexByCat = new Map<CatId, number>();
    let totalOpex = 0;
    let purchaseTotal = 0;
    const purchaseByCat = new Map<CatId, number>();
    for (const e of expRows) {
      if (PNL_PURCHASE_CATS.has(e.category)) {
        purchaseTotal += e.amount;
        purchaseByCat.set(e.category, (purchaseByCat.get(e.category) ?? 0) + e.amount);
      } else {
        totalOpex += e.amount;
        opexByCat.set(e.category, (opexByCat.get(e.category) ?? 0) + e.amount);
      }
    }

    const netProfit = grossProfit - totalOpex;

    return {
      grossSales,
      discounts,
      refunds,
      netSales,
      serviceCharge,
      totalRevenue,
      cogs,
      grossProfit,
      opexByCat,
      totalOpex,
      purchaseTotal,
      purchaseByCat,
      netProfit,
      missingRecipeCount: missingRecipeDishes.size,
      soldDishCount: soldDishes.size,
    };
  };

  const cur = aggregate(ctx.range);
  const prev = ctx.prevRange ? aggregate(ctx.prevRange) : null;

  const cogsSub =
    cur.missingRecipeCount > 0
      ? `Recipe-based estimate · ${cur.missingRecipeCount} sold ${cur.missingRecipeCount === 1 ? "dish has" : "dishes have"} no recipe`
      : cur.soldDishCount > 0
        ? "Recipe cost of sold order lines"
        : "No sold dishes in period";

  const opexCats = [
    ...new Set([...cur.opexByCat.keys(), ...(prev ? prev.opexByCat.keys() : [])]),
  ].sort((a, b) => (cur.opexByCat.get(b) ?? 0) - (cur.opexByCat.get(a) ?? 0));

  const pctOfRev = (v: number) => div(v, cur.totalRevenue) * 100;

  const rows: Row[] = [
    {
      id: "net",
      label: "Net sales (ex-tax)",
      sub:
        cur.discounts > 0 || cur.refunds > 0
          ? `Gross Rs ${cur.grossSales.toLocaleString("en-PK")} − Disc Rs ${cur.discounts.toLocaleString("en-PK")} − Refunds Rs ${cur.refunds.toLocaleString("en-PK")}`
          : "Gross subtotal ex-tax",
      cells: { amount: cur.netSales, pct: pctOfRev(cur.netSales) },
      prev: prev ? { amount: prev.netSales } : null,
    },
    {
      id: "service",
      label: "Service charge",
      cells: { amount: cur.serviceCharge, pct: pctOfRev(cur.serviceCharge) },
      prev: prev ? { amount: prev.serviceCharge } : null,
    },
    {
      id: "revenue",
      label: "Total revenue",
      best: true,
      subtotal: true,
      cells: { amount: cur.totalRevenue, pct: cur.totalRevenue ? 100 : 0 },
      prev: prev ? { amount: prev.totalRevenue } : null,
    },
    {
      id: "cogs",
      label: "COGS (cost of goods sold)",
      sub: cogsSub,
      cells: { amount: -cur.cogs, pct: -pctOfRev(cur.cogs) },
      prev: prev ? { amount: -prev.cogs } : null,
      tones: cur.missingRecipeCount > 0 ? { amount: "warn" } : undefined,
    },
    {
      id: "gross",
      label: "Gross profit",
      best: true,
      subtotal: true,
      cells: { amount: cur.grossProfit, pct: pctOfRev(cur.grossProfit) },
      prev: prev ? { amount: prev.grossProfit } : null,
      tones: {
        amount: cur.grossProfit >= 0 ? "good" : "bad",
        pct: cur.grossProfit >= 0 ? "good" : "bad",
      },
    },
    ...opexCats.map<Row>((cat) => {
      const amt = cur.opexByCat.get(cat) ?? 0;
      const pAmt = prev?.opexByCat.get(cat) ?? 0;
      return {
        id: `opex:${cat}`,
        label: PNL_EXPENSE_CAT_LABEL[cat] ?? cat,
        sub: "Operating expense (approved)",
        cells: { amount: -amt, pct: -pctOfRev(amt) },
        prev: prev ? { amount: -pAmt } : null,
      };
    }),
    {
      id: "opex",
      label: "Operating expenses",
      best: true,
      subtotal: true,
      cells: { amount: -cur.totalOpex, pct: -pctOfRev(cur.totalOpex) },
      prev: prev ? { amount: -prev.totalOpex } : null,
    },
    {
      id: "profit",
      label: "Net profit",
      sub: "before income tax",
      best: true,
      subtotal: true,
      cells: { amount: cur.netProfit, pct: pctOfRev(cur.netProfit) },
      prev: prev ? { amount: prev.netProfit } : null,
      tones: {
        amount: cur.netProfit >= 0 ? "good" : "bad",
        pct: cur.netProfit >= 0 ? "good" : "bad",
      },
    },
  ];

  const prevPurchaseTotal = prev?.purchaseTotal ?? 0;
  if (cur.purchaseTotal > 0 || prevPurchaseTotal > 0) {
    const parts = (["ing", "bev", "pack"] as const)
      .filter((k) => (cur.purchaseByCat.get(k) ?? 0) > 0)
      .map((k) => `${PNL_EXPENSE_CAT_LABEL[k]} Rs ${(cur.purchaseByCat.get(k) ?? 0).toLocaleString("en-PK")}`);
    rows.push({
      id: "memo-purchases",
      label: "Stock purchases (memo · excluded)",
      sub: `${parts.length ? `${parts.join(" · ")} — ` : ""}Excluded from operating expenses to avoid double-counting with COGS`,
      subtotal: true,
      cells: { amount: cur.purchaseTotal, pct: pctOfRev(cur.purchaseTotal) },
      prev: prev ? { amount: prev.purchaseTotal } : null,
      tones: { amount: "info" },
    });
  }

  return {
    live: true,
    kpis: [
      { id: "revenue", label: "Revenue (ex-tax)", value: cur.totalRevenue, prev: prev?.totalRevenue ?? null, fmt: "money" },
      {
        id: "cogs",
        label: "COGS",
        value: cur.cogs,
        prev: prev?.cogs ?? null,
        fmt: "money",
        good: "down",
        sub: cogsSub,
      },
      {
        id: "gross",
        label: "Gross profit",
        value: cur.grossProfit,
        prev: prev?.grossProfit ?? null,
        fmt: "money",
        sub: `${pctOfRev(cur.grossProfit).toFixed(1)}% margin`,
      },
      {
        id: "opex",
        label: "Operating expenses",
        value: cur.totalOpex,
        prev: prev?.totalOpex ?? null,
        fmt: "money",
        good: "down",
        sub: `${pctOfRev(cur.totalOpex).toFixed(1)}% of revenue`,
      },
      {
        id: "profit",
        label: "Net profit",
        value: cur.netProfit,
        prev: prev?.netProfit ?? null,
        fmt: "money",
        sub: `${pctOfRev(cur.netProfit).toFixed(1)}% net margin`,
      },
    ],
    chart: {
      labels: ["Revenue", "COGS", "Gross profit", "OpEx", "Net profit"],
      metrics: [{ key: "amount", label: "Rs", fmt: "money" }],
      cur: { amount: [cur.totalRevenue, cur.cogs, cur.grossProfit, cur.totalOpex, cur.netProfit] },
      prev: prev
        ? { amount: [prev.totalRevenue, prev.cogs, prev.grossProfit, prev.totalOpex, prev.netProfit] }
        : null,
    },
    firstCol: "Line",
    columns: [
      { key: "amount", label: "Amount", fmt: "money", strong: true },
      { key: "pct", label: "% of revenue", fmt: "pct" },
      { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount" },
    ],
    rows,
    note: `Net profit = Net sales (ex-tax) + Service charge − COGS − Approved operating expenses. Sales tax and tips are excluded from revenue. COGS uses dish_recipes × stock_items.unitCost/baseScale when recipes exist, falling back to order_lines.unitCost / menu_items.costPrice.${cur.purchaseTotal > 0 ? ` Approved ing/bev/pack purchases (Rs ${cur.purchaseTotal.toLocaleString("en-PK")}) are shown as memo only so stock is never double-counted.` : ""}${filterNoteSuffix(ctx, { refundsExcludedOnCat: hasCategories })}`,
  };
}

/* ------------------------------------------------------------ Unified dispatcher */

export function runLiveReport(
  db: PosDb,
  opts: { auth: AuthContext; reportId: string; query: ReportQueryInput },
): {
  reportId: string;
  range: ReportDateRange;
  prevRange: ReportDateRange | null;
  groupBy: Exclude<GroupBy, "bill">;
  result: ReportResult;
} {
  assertReportAccess(opts.auth, opts.reportId);

  const cfg = getBranchReportConfig(db, opts.auth.branchId);
  const todayBusinessDate = getBusinessDate(Date.now(), cfg.dayClosesAt, TIME_ZONE);
  const range = resolveDateRange(opts.query.from, opts.query.to, todayBusinessDate);
  const prevRange = resolvePrevRange(range, opts.query.compare);
  const allowHour =
    opts.reportId === "sales-summary" ||
    opts.reportId === "sales-by-hour" ||
    opts.reportId === "kpi-dashboard" ||
    opts.reportId === "gross-to-net";
  const groupBy = chooseGroupBy(range, opts.query.groupBy, allowHour);
  const buckets = buildBuckets(range, groupBy);
  const prevBuckets = prevRange ? buildBuckets(prevRange, groupBy) : [];

  const ctx: LiveReportCtx = {
    branchId: opts.auth.branchId,
    dayClosesAt: cfg.dayClosesAt,
    todayBusinessDate,
    range,
    prevRange,
    groupBy,
    channels: opts.query.channels,
    staffIds: opts.query.staffIds,
    categories: opts.query.categories,
    dayparts: opts.query.dayparts,
    days: dayCountStr(range.from, range.to),
    prevDays: prevRange ? dayCountStr(prevRange.from, prevRange.to) : 0,
    buckets,
    prevBuckets,
  };

  let result: ReportResult;
  switch (opts.reportId) {
    case "sales-summary":
      result = buildSalesSummaryReport(db, ctx);
      break;
    case "sales-by-hour":
      result = buildSalesByHourReport(db, ctx);
      break;
    case "sales-by-type":
      result = buildSalesByTypeReport(db, ctx);
      break;
    case "payment-methods":
      result = buildPaymentMethodsReport(db, ctx);
      break;
    case "shift-report":
      result = buildShiftHistoryReport(db, ctx);
      break;
    case "x-report":
      result = buildXReport(db, ctx, cfg.branchName);
      break;
    case "z-report":
      result = buildZReport(db, ctx);
      break;
    case "cash-drawer":
      result = buildCashDrawerReport(db, ctx);
      break;
    case "tax-summary":
      result = buildTaxSummaryReport(db, ctx, cfg);
      break;
    case "discounts-comps":
      result = buildDiscountsCompsReport(db, ctx);
      break;
    case "void-orders":
      result = buildVoidOrdersReport(db, ctx);
      break;
    case "refunds":
      result = buildRefundsReport(db, ctx);
      break;
    case "stock-levels":
      result = buildStockLevelsReport(db, ctx);
      break;
    case "consumption":
      result = buildConsumptionReport(db, ctx);
      break;
    case "staff-sales":
      result = buildStaffSalesReport(db, ctx);
      break;
    case "expenses":
      result = buildExpensesReport(db, ctx);
      break;
    case "pnl":
      result = buildPnlReport(db, ctx);
      break;
    case "item-sales":
      result = buildItemSalesReport(db, ctx);
      break;
    case "category-sales":
      result = buildCategorySalesReport(db, ctx);
      break;
    case "top-slow":
      result = buildTopSlowReport(db, ctx);
      break;
    case "kpi-dashboard":
      result = buildKpiDashboardReport(db, ctx);
      break;
    case "gross-to-net":
      result = buildGrossToNetReport(db, ctx);
      break;
    case "item-margin":
      result = buildItemMarginReport(db, ctx);
      break;
    case "modifiers":
      result = buildModifiersReport(db, ctx);
      break;
    case "deal-sales":
      result = buildDealSalesReport(db, ctx);
      break;
    case "pending-payments":
      result = buildPendingPaymentsReport(db, ctx);
      break;
    case "purchases":
      result = buildPurchasesReport(db, ctx);
      break;
    case "wastage":
      result = buildWastageReport(db, ctx);
      break;
    case "stock-variance":
      result = buildStockVarianceReport(db, ctx);
      break;
    case "table-turnover":
      result = buildTableTurnoverReport(db, ctx);
      break;
    case "ticket-times":
      result = buildTicketTimesReport(db, ctx);
      break;
    case "delivery":
      result = buildDeliveryReport(db, ctx);
      break;
    case "tips-service":
      result = buildTipsServiceReport(db, ctx);
      break;
    case "attendance":
      result = buildAttendanceReport(db, ctx);
      break;
    case "reprint-price":
      result = buildReprintPriceReport(db, ctx);
      break;
    case "kot-changes":
      result = buildKotChangesReport(db, ctx);
      break;
    case "user-activity":
      result = buildUserActivityReport(db, ctx);
      break;
    case "top-customers":
      result = buildTopCustomersReport(db, ctx);
      break;
    case "customer-history":
      result = buildCustomerHistoryReport(db, ctx);
      break;
    case "loyalty-credit":
      result = buildLoyaltyCreditReport(db, ctx);
      break;
    default:
      throw new ApiError(501, "NOT_CONNECTED", `Report "${opts.reportId}" is not yet connected to live data`);
  }

  return { reportId: opts.reportId, range, prevRange, groupBy, result };
}

/* ------------------------------------------------------------ Overview report */

function topDishesForRange(
  db: PosDb,
  branchId: string,
  range: ReportDateRange,
  prevRange: ReportDateRange,
  emojiByItemId: Map<string, string>,
): OverviewTopDish[] {
  const aggregate = (r: ReportDateRange) => {
    const rows = db
      .select({
        menuItemId: orderLines.menuItemId,
        name: orderLines.name,
        qty: orderLines.qty,
        unitPrice: orderLines.unitPrice,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orderLines.orderId, orders.id))
      .where(
        and(
          eq(orders.branchId, branchId),
          eq(orders.status, "closed"),
          gte(orders.businessDate, r.from),
          lte(orders.businessDate, r.to),
        ),
      )
      .all();

    const map = new Map<string, { id: string; name: string; emoji: string; sold: number; revenue: number }>();
    for (const row of rows) {
      // order_lines.qty already excludes voided qty (orders.ts decrements qty on void).
      const kept = Math.max(0, row.qty);
      if (kept <= 0) continue;
      const key = row.menuItemId ?? `custom:${row.name}`;
      const existing = map.get(key);
      if (existing) {
        existing.sold += kept;
        existing.revenue += kept * row.unitPrice;
      } else {
        map.set(key, {
          id: row.menuItemId ?? key,
          name: row.name,
          emoji: row.menuItemId ? (emojiByItemId.get(row.menuItemId) ?? "🍽️") : "🍽️",
          sold: kept,
          revenue: kept * row.unitPrice,
        });
      }
    }
    return map;
  };

  const cur = aggregate(range);
  const prev = aggregate(prevRange);

  return [...cur.entries()]
    .map(([key, v]) => ({
      id: v.id,
      name: v.name,
      emoji: v.emoji,
      sold: v.sold,
      revenue: v.revenue,
      changePct: Math.round(pctChange(v.sold, prev.get(key)?.sold ?? 0)),
    }))
    .sort((a, b) => b.sold - a.sold || b.revenue - a.revenue)
    .slice(0, 5);
}

export function getOverviewReport(
  db: PosDb,
  opts: { auth: AuthContext },
): OverviewReportDto {
  const { auth } = opts;
  const branchId = auth.branchId;
  const cfg = getBranchReportConfig(db, branchId);
  const nowMs = Date.now();
  const todayDate = getBusinessDate(nowMs, cfg.dayClosesAt, TIME_ZONE);
  const yesterdayDate = addDaysStr(todayDate, -1);
  const start60d = addDaysStr(todayDate, -59);

  // Pull 60 business days of closed orders + refunds once for all overview series & KPIs
  const closed60 = db
    .select({
      businessDate: orders.businessDate,
      subtotal: orders.subtotal,
      discountAmount: orders.discountAmount,
      taxAmount: orders.taxAmount,
      closedAt: orders.closedAt,
      openedAt: orders.openedAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.status, "closed"),
        gte(orders.businessDate, start60d),
        lte(orders.businessDate, todayDate),
      ),
    )
    .all();

  const refund60 = loadRefundsByBusinessDate(
    db,
    branchId,
    { from: start60d, to: todayDate },
    cfg.dayClosesAt,
  );

  const dayMap = new Map<
    string,
    { gross: number; discounts: number; tax: number; refunds: number; orders: number }
  >();
  for (const o of closed60) {
    const entry = dayMap.get(o.businessDate) ?? {
      gross: 0,
      discounts: 0,
      tax: 0,
      refunds: 0,
      orders: 0,
    };
    entry.gross += o.subtotal;
    entry.discounts += o.discountAmount;
    entry.tax += o.taxAmount;
    entry.orders += 1;
    dayMap.set(o.businessDate, entry);
  }
  for (const r of refund60) {
    const entry = dayMap.get(r.businessDate) ?? {
      gross: 0,
      discounts: 0,
      tax: 0,
      refunds: 0,
      orders: 0,
    };
    entry.refunds += r.amount;
    dayMap.set(r.businessDate, entry);
  }

  const netOf = (d: string) => {
    const e = dayMap.get(d);
    return e ? e.gross - e.discounts - e.refunds : 0;
  };

  const todayEntry = dayMap.get(todayDate) ?? {
    gross: 0,
    discounts: 0,
    tax: 0,
    refunds: 0,
    orders: 0,
  };
  const todayNet = todayEntry.gross - todayEntry.discounts - todayEntry.refunds;
  const prevDayNet = netOf(yesterdayDate);

  const todayPayments = db
    .select({ amount: orderPayments.amount })
    .from(orderPayments)
    .innerJoin(orders, eq(orderPayments.orderId, orders.id))
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.status, "closed"),
        eq(orders.businessDate, todayDate),
      ),
    )
    .all();
  const todayCollected = todayPayments.reduce((s, p) => s + p.amount, 0);

  // Live kitchen & delivery counts
  const ticketRows = db
    .select({ status: kitchenTickets.status, kind: kitchenTickets.kind })
    .from(kitchenTickets)
    .where(
      and(
        eq(kitchenTickets.branchId, branchId),
        inArray(kitchenTickets.status, ["new", "preparing", "ready"]),
      ),
    )
    .all();
  const preparingCount = ticketRows.filter(
    (t) => t.kind !== "void_kot" && (t.status === "new" || t.status === "preparing"),
  ).length;
  const readyCount = ticketRows.filter((t) => t.kind !== "void_kot" && t.status === "ready").length;

  const outCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, branchId),
          inArray(orders.serviceType, ["delivery", "foodpanda"]),
          inArray(orders.dispatchStatus, ["assigned", "out_for_delivery"]),
          or(
            and(
              eq(orders.businessDate, todayDate),
              inArray(orders.status, ["open", "parked", "closed"]),
            ),
            inArray(orders.status, ["open", "parked"]),
          ),
        ),
      )
      .get()?.c ?? 0;

  const deliveredCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, branchId),
          eq(orders.businessDate, todayDate),
          inArray(orders.serviceType, ["delivery", "foodpanda"]),
          or(
            and(
              eq(orders.dispatchStatus, "delivered"),
              inArray(orders.status, ["open", "parked", "closed"]),
            ),
            and(isNull(orders.dispatchStatus), eq(orders.status, "closed")),
          ),
        ),
      )
      .get()?.c ?? 0;

  // Hourly series for today vs 7 days ago across the full 24h business day starting at dayClosesAt hour
  const parsedCloseHour = Number.parseInt(cfg.dayClosesAt.split(":")[0] ?? "", 10);
  const startHour =
    Number.isFinite(parsedCloseHour) && parsedCloseHour >= 0 && parsedCloseHour <= 23
      ? parsedCloseHour
      : 4;
  const tradingHours = Array.from({ length: 24 }, (_, i) => (startHour + i) % 24);
  const weekAgoDate = addDaysStr(todayDate, -7);
  const nowHour = localHourKarachi(nowMs);
  const nowHourIdx = tradingHours.indexOf(nowHour);

  const hourNetToday = new Map<number, number>();
  const hourNetLastWeek = new Map<number, number>();
  for (const o of closed60) {
    if (o.businessDate !== todayDate && o.businessDate !== weekAgoDate) continue;
    const hr = localHourKarachi(o.closedAt ?? o.openedAt);
    const val = o.subtotal - o.discountAmount;
    const target = o.businessDate === todayDate ? hourNetToday : hourNetLastWeek;
    target.set(hr, (target.get(hr) ?? 0) + val);
  }
  for (const r of refund60) {
    if (r.businessDate !== todayDate && r.businessDate !== weekAgoDate) continue;
    const target = r.businessDate === todayDate ? hourNetToday : hourNetLastWeek;
    target.set(r.hour, (target.get(r.hour) ?? 0) - r.amount);
  }

  const dayPoints: OverviewSeriesPoint[] = tradingHours.map((h, i) => ({
    label: hourLabel(h),
    axis: i % 4 === 0 || i === tradingHours.length - 1 ? hourLabel(h) : "",
    now: nowHourIdx === -1 || i <= nowHourIdx ? (hourNetToday.get(h) ?? 0) : null,
    before: hourNetLastWeek.get(h) ?? 0,
  }));
  const dayBeforeTotal = dayPoints.reduce((s, p) => s + (p.now !== null ? p.before : 0), 0);

  // Weekly series: last 7 business days vs prior 7
  const weekPoints: OverviewSeriesPoint[] = Array.from({ length: 7 }, (_, i) => {
    const curD = addDaysStr(todayDate, i - 6);
    const prevD = addDaysStr(curD, -7);
    const label = fmtDateUtc(curD, { weekday: "short", day: "numeric" });
    return {
      label,
      axis: fmtDateUtc(curD, { weekday: "short" }),
      now: netOf(curD),
      before: netOf(prevD),
    };
  });
  const weekTotal = weekPoints.reduce((s, p) => s + (p.now ?? 0), 0);
  const weekBeforeTotal = weekPoints.reduce((s, p) => s + p.before, 0);

  // Monthly series: last 30 business days vs prior 30
  const history30d: Array<{ date: string; sales: number; bills: number }> = [];
  const monthPoints: OverviewSeriesPoint[] = Array.from({ length: 30 }, (_, i) => {
    const curD = addDaysStr(todayDate, i - 29);
    const prevD = addDaysStr(curD, -30);
    const sales = netOf(curD);
    history30d.push({ date: curD, sales, bills: dayMap.get(curD)?.orders ?? 0 });
    return {
      label: fmtDateUtc(curD, { day: "numeric", month: "short" }),
      axis: i % 6 === 0 || i === 29 ? fmtDateUtc(curD, { day: "numeric", month: "short" }) : "",
      now: sales,
      before: netOf(prevD),
    };
  });
  const monthTotal = monthPoints.reduce((s, p) => s + (p.now ?? 0), 0);
  const monthBeforeTotal = monthPoints.reduce((s, p) => s + p.before, 0);

  // Top dishes across today / week / month
  const menuRows = db.select({ id: menuItems.id, emoji: menuItems.emoji }).from(menuItems).all();
  const emojiByItemId = new Map(menuRows.map((m) => [m.id, m.emoji]));

  const topDishes = {
    today: topDishesForRange(
      db,
      branchId,
      { from: todayDate, to: todayDate },
      { from: weekAgoDate, to: weekAgoDate },
      emojiByItemId,
    ),
    week: topDishesForRange(
      db,
      branchId,
      { from: addDaysStr(todayDate, -6), to: todayDate },
      { from: addDaysStr(todayDate, -13), to: addDaysStr(todayDate, -7) },
      emojiByItemId,
    ),
    month: topDishesForRange(
      db,
      branchId,
      { from: addDaysStr(todayDate, -29), to: todayDate },
      { from: addDaysStr(todayDate, -59), to: addDaysStr(todayDate, -30) },
      emojiByItemId,
    ),
  };

  // Open shift summary & alerts
  const open = getOpenShift(db, branchId);
  const openShift = open
    ? (() => {
        const rep = buildShiftReport(db, branchId, open.id);
        return {
          id: open.id,
          shiftKind: open.shiftKind,
          openedAt: open.openedAt,
          expectedCash: rep.expectedCash,
          openingFloat: rep.openingFloat,
        };
      })()
    : null;

  const trackedStock = db
    .select({ onHandBase: stockItems.onHandBase, minLevelBase: stockItems.minLevelBase })
    .from(stockItems)
    .where(and(eq(stockItems.branchId, branchId), eq(stockItems.track, 1)))
    .all();
  const outOfStockCount = trackedStock.filter((s) => s.onHandBase <= 0).length;
  const lowStockCount = trackedStock.filter(
    (s) => s.onHandBase > 0 && s.minLevelBase > 0 && s.onHandBase < s.minLevelBase,
  ).length;

  const pendingExpensesCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(expenses)
      .where(
        and(eq(expenses.branchId, branchId), eq(expenses.status, "pending"), isNull(expenses.deletedAt)),
      )
      .get()?.c ?? 0;

  const pendingQrOrdersCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(qrOrders)
      .where(and(eq(qrOrders.branchId, branchId), eq(qrOrders.status, "waiting")))
      .get()?.c ?? 0;

  return {
    branchId,
    branchName: cfg.branchName,
    businessDate: todayDate,
    dayClosesAt: cfg.dayClosesAt,
    generatedAt: nowMs,
    liveCounts: {
      preparing: preparingCount,
      ready: readyCount,
      out: outCount,
      delivered: deliveredCount,
    },
    today: {
      netSales: todayNet,
      grossSales: todayEntry.gross,
      totalCollected: todayCollected,
      orderCount: todayEntry.orders,
      avgBill: todayEntry.orders > 0 ? Math.round(todayNet / todayEntry.orders) : 0,
      taxAmount: todayEntry.tax,
      discounts: todayEntry.discounts,
      refunds: todayEntry.refunds,
      prevDayNetSales: prevDayNet,
      changePct: pctChange(todayNet, prevDayNet),
    },
    series: {
      day: {
        title: "Sales today",
        nowLabel: "Today",
        beforeLabel: "Last week",
        total: todayNet,
        beforeTotal: dayBeforeTotal,
        changePct: pctChange(todayNet, dayBeforeTotal),
        points: dayPoints,
      },
      week: {
        title: "Sales this week",
        nowLabel: "Last 7 days",
        beforeLabel: "Previous 7 days",
        total: weekTotal,
        beforeTotal: weekBeforeTotal,
        changePct: pctChange(weekTotal, weekBeforeTotal),
        points: weekPoints,
      },
      month: {
        title: "Sales this month",
        nowLabel: "Last 30 days",
        beforeLabel: "Previous 30 days",
        total: monthTotal,
        beforeTotal: monthBeforeTotal,
        changePct: pctChange(monthTotal, monthBeforeTotal),
        points: monthPoints,
      },
    },
    history30d,
    topDishes,
    openShift,
    alerts: {
      lowStockCount,
      outOfStockCount,
      pendingExpensesCount,
      pendingQrOrdersCount,
    },
  };
}

/* ------------------------------------------------------------ Server exports */

function deltaOf(r: Row, key: string): number | null {
  const a = Number(r.cells[key] ?? 0);
  const b = r.prev?.[key];
  return b ? (a - b) / Math.abs(b) : null;
}

function shareOf(result: ReportResult, r: Row, key: string): number | null {
  const tot =
    Number(result.total?.cells[key] ?? 0) ||
    result.rows.reduce((s, x) => s + Number(x.cells[key] ?? 0), 0);
  return tot ? Number(r.cells[key] ?? 0) / tot : null;
}

function rowName(r: Row): string {
  return r.sub && !r.sub.startsWith("–") ? `${r.label} · ${r.sub}` : r.label;
}

function escapeCsvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function reportResultToCsv(result: ReportResult, compare: boolean): string {
  const cols = result.columns.filter((c) => !c.delta || compare);
  const formatCell = (r: Row, c: Col): string => {
    if (c.delta) {
      const d = deltaOf(r, c.delta);
      return d === null ? "" : `${(d * 100).toFixed(1)}%`;
    }
    if (c.share) {
      const s = shareOf(result, r, c.share);
      return s === null ? "" : `${(s * 100).toFixed(1)}%`;
    }
    const v = r.cells[c.key];
    if (typeof v === "number") {
      if (c.fmt === "pct") return `${v.toFixed(1)}%`;
      if (c.fmt === "count" || c.fmt === "mins") return String(Math.round(v * 10) / 10);
      return String(Math.round(v));
    }
    return String(v ?? "");
  };

  const lines = [
    [result.firstCol, ...cols.map((c) => c.label + (c.fmt === "money" ? " (Rs)" : ""))]
      .map(escapeCsvCell)
      .join(","),
  ];
  for (const r of result.rows) {
    lines.push([rowName(r), ...cols.map((c) => formatCell(r, c))].map(escapeCsvCell).join(","));
  }
  if (result.total) {
    lines.push(
      [result.total.label, ...cols.map((c) => (c.share ? "100%" : formatCell(result.total!, c)))]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

export async function reportResultToXlsxBuffer(
  result: ReportResult,
  compare: boolean,
  title: string,
  sub: string,
): Promise<ArrayBuffer> {
  const cols = result.columns.filter((c) => !c.delta || compare);
  const toCell = (r: Row, c: Col, bold = false): XCell => {
    if (c.delta) return { v: deltaOf(r, c.delta), s: bold ? "pctBold" : "pct" };
    if (c.share) {
      return { v: r === result.total ? 1 : shareOf(result, r, c.share), s: bold ? "pctBold" : "pct" };
    }
    const v = r.cells[c.key];
    if (typeof v !== "number") return { v: v ?? "", s: bold ? "bold" : "text" };
    if (c.fmt === "pct") return { v: v / 100, s: bold ? "pctBold" : "pct" };
    if (c.fmt === "count" || c.fmt === "mins") {
      return { v: Math.round(v * 10) / 10, s: bold ? "numBold" : "dec" };
    }
    return { v: Math.round(v), s: bold ? "numBold" : "num" };
  };

  const sheetRows: XCell[][] = [
    [{ v: title, s: "title" }],
    [{ v: sub, s: "muted" }],
    [],
    ...result.kpis.map<XCell[]>((k) => [
      { v: k.label, s: "bold" },
      k.fmt === "pct"
        ? { v: k.value / 100, s: "pct" }
        : { v: Math.round(k.value * 10) / 10, s: k.fmt === "money" ? "num" : "dec" },
      { v: k.sub ?? "", s: "muted" },
    ]),
    [],
    [
      { v: result.firstCol, s: "bold" },
      ...cols.map<XCell>((c) => ({ v: c.label + (c.fmt === "money" ? " (Rs)" : ""), s: "bold" })),
    ],
    ...result.rows.map<XCell[]>((r) => [{ v: rowName(r) }, ...cols.map((c) => toCell(r, c))]),
    ...(result.total
      ? [[{ v: result.total.label, s: "bold" as const }, ...cols.map((c) => toCell(result.total!, c, true))]]
      : []),
    [],
    [{ v: result.note, s: "muted" }],
  ];

  const widths = [
    Math.min(46, Math.max(18, ...result.rows.map((r) => rowName(r).length * 0.95))),
    ...cols.map((c) => Math.max(12, c.label.length + 4, c.fmt === "text" ? 22 : 0)),
  ];
  const blob = xlsxBlob(title, sheetRows, widths);
  return await blob.arrayBuffer();
}
