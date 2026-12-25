import { and, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import type { DealPart } from "@/lib/menu-data";
import { fromBaseUnits, toBaseUnits } from "@/lib/stock-units";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb } from "@/server/db";
import {
  attendancePunches,
  auditLogs,
  cashDrawerMoves,
  dishRecipes,
  menuItems,
  orderLines,
  orderRefunds,
  orders,
  settings,
  shifts,
  staffMembers,
  stockItems,
  stockMovements,
  suppliers,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { loadItemSalesAgg } from "./reports-menu";
import { localHourKarachi } from "./reports-ops";
import {
  createPurchaseOrder,
  listPurchaseOrders,
  listStockBoard,
  type PurchaseOrderDto,
} from "./stock";

const KARACHI_TZ = "Asia/Karachi";
const DAY_MS = 86_400_000;
const VOID_KINDS = ["order_line_voided", "bill_voided", "order_cancelled"] as const;

/* ------------------------------------------------------------ Shared Date Helpers */

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function formatDateLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function formatWeekdayPlural(dow: number): string {
  return ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][dow] ?? "days";
}

function formatHourRange(startHour: number, endHour: number): string {
  const fmtH = (h: number) => {
    const n = ((h % 24) + 24) % 24;
    const suffix = n >= 12 ? "PM" : "AM";
    const h12 = n % 12 === 0 ? 12 : n % 12;
    return `${h12}:00 ${suffix}`;
  };
  return `${fmtH(startHour)} – ${fmtH(endHour)}`;
}

function getDayClosesAt(db: PosDb, branchId: string): string {
  const row = db
    .select({ dayClosesAt: settings.dayClosesAt })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  return row?.dayClosesAt || "04:00";
}

function parseDealParts(raw: string | null | undefined): DealPart[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DealPart[]) : [];
  } catch {
    return [];
  }
}

function fmtRs(n: number): string {
  return `Rs ${Math.round(n).toLocaleString("en-PK")}`;
}

function roundToStep(price: number, dir: "nearest" | "up" = "nearest"): number {
  const step = price < 100 ? 5 : 10;
  if (dir === "up") return Math.ceil(price / step) * step;
  return Math.round(price / step) * step;
}

function roundUpQty(qty: number, baseScale: number): number {
  const step = baseScale <= 1 ? 1 : 0.5;
  return Math.max(step, Math.ceil(qty / step) * step);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function businessDateRangeMs(fromDate: string, toDate: string): { fromMs: number; toMs: number } {
  // Generous UTC window around Pakistan business days (04:00 cutoff) before exact getBusinessDate filtering.
  return {
    fromMs: Date.parse(`${fromDate}T00:00:00+05:00`) - 6 * 3_600_000,
    toMs: Date.parse(`${toDate}T23:59:59.999+05:00`) + 10 * 3_600_000,
  };
}

function chunk<T>(arr: readonly T[], size = 400): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/* ------------------------------------------------------------ 1. Morning Briefing */

export interface MorningBriefingDto {
  todayDate: string;
  yesterdayDate: string;
  yesterdayLabel: string;
  lastWeekDate: string;
  hasData: boolean;
  yesterdaySales: number;
  lastWeekSales: number;
  salesDeltaRs: number;
  salesDeltaPct: number | null;
  yesterdayOrderCount: number;
  yesterdayAvgBill: number;
  topDish: { name: string; qty: number; revenue: number } | null;
  cashVariance: number;
  closedShiftCount: number;
  shiftsWithVariance: Array<{ id: string; shiftKind: string; variance: number }>;
  lowStock: {
    totalUrgent: number;
    outCount: number;
    lowCount: number;
    expiredCount: number;
    items: Array<{
      id: string;
      name: string;
      onHand: number;
      unit: string;
      status: string;
      daysLeft: number | null;
    }>;
  };
  unusualVoids: {
    count: number;
    amount: number;
    dailyAvgCount: number;
    isUnusual: boolean;
  };
  plainSummary: string;
}

export function getMorningBriefing(db: PosDb, branchId: string, nowMs = Date.now()): MorningBriefingDto {
  const dayClosesAt = getDayClosesAt(db, branchId);
  const todayDate = getBusinessDate(nowMs, dayClosesAt, KARACHI_TZ);
  const yesterdayDate = addDays(todayDate, -1);
  const lastWeekDate = addDays(todayDate, -8);

  const loadDaySales = (date: string) => {
    const dayOrders = db
      .select({ id: orders.id, total: orders.total })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, branchId),
          eq(orders.status, "closed"),
          eq(orders.businessDate, date),
        ),
      )
      .all();
    if (dayOrders.length === 0) return { orderIds: [] as string[], gross: 0, refunds: 0, net: 0, count: 0 };

    const ids = dayOrders.map((o) => o.id);
    const gross = dayOrders.reduce((s, o) => s + o.total, 0);
    let refunds = 0;
    for (const part of chunk(ids)) {
      const refRows = db
        .select({ amount: orderRefunds.amount })
        .from(orderRefunds)
        .where(and(eq(orderRefunds.branchId, branchId), inArray(orderRefunds.orderId, part)))
        .all();
      for (const r of refRows) refunds += r.amount;
    }
    return { orderIds: ids, gross, refunds, net: Math.max(0, gross - refunds), count: dayOrders.length };
  };

  const yest = loadDaySales(yesterdayDate);
  const lastWk = loadDaySales(lastWeekDate);

  const salesDeltaRs = yest.net - lastWk.net;
  const salesDeltaPct = lastWk.net > 0 ? Math.round(((yest.net - lastWk.net) / lastWk.net) * 100) : null;
  const yesterdayAvgBill = yest.count > 0 ? Math.round(yest.net / yest.count) : 0;

  // Top dish from yesterday's closed order lines
  const dishMap = new Map<string, { name: string; qty: number; revenue: number }>();
  for (const part of chunk(yest.orderIds)) {
    const lines = db
      .select({ name: orderLines.name, qty: orderLines.qty, unitPrice: orderLines.unitPrice })
      .from(orderLines)
      .where(inArray(orderLines.orderId, part))
      .all();
    for (const l of lines) {
      if (l.qty <= 0) continue;
      const prev = dishMap.get(l.name) ?? { name: l.name, qty: 0, revenue: 0 };
      prev.qty += l.qty;
      prev.revenue += l.qty * l.unitPrice;
      dishMap.set(l.name, prev);
    }
  }
  const topDish =
    [...dishMap.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)[0] ?? null;

  // Closed shifts cash variance for yesterday
  const closedShifts = db
    .select({ id: shifts.id, shiftKind: shifts.shiftKind, variance: shifts.variance })
    .from(shifts)
    .where(
      and(
        eq(shifts.branchId, branchId),
        eq(shifts.status, "closed"),
        eq(shifts.businessDate, yesterdayDate),
      ),
    )
    .all();
  const cashVariance = closedShifts.reduce((s, sh) => s + (sh.variance ?? 0), 0);
  const shiftsWithVariance = closedShifts
    .filter((sh) => (sh.variance ?? 0) !== 0)
    .map((sh) => ({ id: sh.id, shiftKind: sh.shiftKind, variance: sh.variance ?? 0 }));

  // Low stock from existing stock service
  const stockRows = listStockBoard(db, branchId).items;
  const outItems = stockRows.filter((s) => s.status === "out");
  const lowItems = stockRows.filter((s) => s.status === "low");
  const expiredItems = stockRows.filter((s) => s.status === "expired");
  const urgentRank = (s: string) => (s === "out" ? 0 : s === "expired" ? 1 : 2);
  const urgentItems = [...outItems, ...expiredItems, ...lowItems]
    .sort((a, b) => urgentRank(a.status) - urgentRank(b.status) || (a.daysLeft ?? 999) - (b.daysLeft ?? 999))
    .slice(0, 4)
    .map((s) => ({
      id: s.id,
      name: s.name,
      onHand: s.onHand,
      unit: s.unit,
      status: s.status,
      daysLeft: s.daysLeft,
    }));

  // Void / cancellation watch (yesterday vs prior 7-day average)
  const priorStart = addDays(yesterdayDate, -7);
  const { fromMs, toMs } = businessDateRangeMs(priorStart, yesterdayDate);
  const voidLogs = db
    .select({ kind: auditLogs.kind, amount: auditLogs.amount, createdAt: auditLogs.createdAt })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.branchId, branchId),
        inArray(auditLogs.kind, [...VOID_KINDS]),
        gte(auditLogs.createdAt, fromMs),
        lte(auditLogs.createdAt, toMs),
      ),
    )
    .all();

  let yestVoidCount = 0;
  let yestVoidAmount = 0;
  let priorVoidCount = 0;
  for (const log of voidLogs) {
    const bd = getBusinessDate(log.createdAt, dayClosesAt, KARACHI_TZ);
    if (bd === yesterdayDate) {
      yestVoidCount += 1;
      yestVoidAmount += Math.abs(log.amount ?? 0);
    } else if (bd >= priorStart && bd < yesterdayDate) {
      priorVoidCount += 1;
    }
  }
  const dailyAvgCount = Number((priorVoidCount / 7).toFixed(1));
  const isUnusual =
    yestVoidCount >= 2 && (dailyAvgCount === 0 ? yestVoidCount >= 3 : yestVoidCount >= dailyAvgCount * 2);

  const hasData = yest.count > 0 || closedShifts.length > 0 || yestVoidCount > 0;

  let plainSummary: string;
  if (!hasData) {
    plainSummary =
      urgentItems.length > 0
        ? `No closed orders recorded yesterday. ${urgentItems.length} stock item${urgentItems.length === 1 ? "" : "s"} need attention before service starts.`
        : "No closed orders recorded yesterday. Your register is ready for a fresh service day.";
  } else {
    const parts: string[] = [];
    if (salesDeltaPct !== null) {
      const dir = salesDeltaPct >= 0 ? "up" : "down";
      parts.push(`Yesterday closed at ${fmtRs(yest.net)} (${dir} ${Math.abs(salesDeltaPct)}% vs last week) across ${yest.count} order${yest.count === 1 ? "" : "s"}.`);
    } else {
      parts.push(`Yesterday closed at ${fmtRs(yest.net)} across ${yest.count} order${yest.count === 1 ? "" : "s"}.`);
    }
    if (topDish) parts.push(`${topDish.name} led with ${topDish.qty} sold.`);
    if (cashVariance !== 0) {
      parts.push(`Cash was ${cashVariance < 0 ? "short" : "over"} by ${fmtRs(Math.abs(cashVariance))}.`);
    }
    if (isUnusual) {
      parts.push(`${yestVoidCount} voids stood out compared to your usual ${dailyAvgCount}/day.`);
    }
    plainSummary = parts.slice(0, 3).join(" ");
  }

  return {
    todayDate,
    yesterdayDate,
    yesterdayLabel: formatDateLabel(yesterdayDate),
    lastWeekDate,
    hasData,
    yesterdaySales: yest.net,
    lastWeekSales: lastWk.net,
    salesDeltaRs,
    salesDeltaPct,
    yesterdayOrderCount: yest.count,
    yesterdayAvgBill,
    topDish,
    cashVariance,
    closedShiftCount: closedShifts.length,
    shiftsWithVariance,
    lowStock: {
      totalUrgent: outItems.length + lowItems.length + expiredItems.length,
      outCount: outItems.length,
      lowCount: lowItems.length,
      expiredCount: expiredItems.length,
      items: urgentItems,
    },
    unusualVoids: {
      count: yestVoidCount,
      amount: yestVoidAmount,
      dailyAvgCount,
      isUnusual,
    },
    plainSummary,
  };
}

/* ------------------------------------------------------------ 2. Theft / Mistake Radar */

export interface RadarEventDto {
  id: string;
  kind: "void" | "discount" | "refund" | "drawer";
  summary: string;
  reason: string | null;
  amount: number;
  createdAt: number;
}

export interface RadarFlaggedStaffDto {
  staffId: string;
  name: string;
  role: string;
  reasons: string[];
  metrics: {
    voidCount: number;
    voidAmount: number;
    discountCount: number;
    discountAmount: number;
    refundCount: number;
    refundAmount: number;
    drawerOpens: number;
  };
  events: RadarEventDto[];
  reviewed: boolean;
  lastReviewedAt: number | null;
  reviewedByName: string | null;
}

export interface TheftRadarDto {
  windowDays: number;
  fromDate: string;
  toDate: string;
  totalEventsTracked: number;
  teamAvg: {
    voids: number;
    discounts: number;
    refunds: number;
    drawerOpens: number;
  };
  flagged: RadarFlaggedStaffDto[];
}

export function getTheftRadar(
  db: PosDb,
  branchId: string,
  days = 7,
  nowMs = Date.now(),
): TheftRadarDto {
  const windowDays = Math.min(30, Math.max(1, Math.round(days)));
  const dayClosesAt = getDayClosesAt(db, branchId);
  const toDate = getBusinessDate(nowMs, dayClosesAt, KARACHI_TZ);
  const fromDate = addDays(toDate, -(windowDays - 1));
  const { fromMs, toMs } = businessDateRangeMs(fromDate, toDate);

  const staffRows = db
    .select({
      id: staffMembers.id,
      name: staffMembers.name,
      role: staffMembers.role,
    })
    .from(staffMembers)
    .where(and(eq(staffMembers.branchId, branchId), eq(staffMembers.active, 1), isNull(staffMembers.deletedAt)))
    .all();
  const staffById = new Map(staffRows.map((s) => [s.id, s]));

  interface Bucket {
    voidCount: number;
    voidAmount: number;
    discountCount: number;
    discountAmount: number;
    refundCount: number;
    refundAmount: number;
    drawerOpens: number;
    hasActivity: boolean;
    latestEventAt: number;
    events: RadarEventDto[];
  }

  const buckets = new Map<string, Bucket>();
  const ensure = (id: string): Bucket => {
    let b = buckets.get(id);
    if (!b) {
      b = {
        voidCount: 0,
        voidAmount: 0,
        discountCount: 0,
        discountAmount: 0,
        refundCount: 0,
        refundAmount: 0,
        drawerOpens: 0,
        hasActivity: false,
        latestEventAt: 0,
        events: [],
      };
      buckets.set(id, b);
    }
    return b;
  };

  let totalEventsTracked = 0;

  // Voids & cancelled orders from audit logs
  const voidRows = db
    .select({
      id: auditLogs.id,
      actorId: auditLogs.actorId,
      summary: auditLogs.summary,
      reason: auditLogs.reason,
      amount: auditLogs.amount,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.branchId, branchId),
        inArray(auditLogs.kind, [...VOID_KINDS]),
        gte(auditLogs.createdAt, fromMs),
        lte(auditLogs.createdAt, toMs),
      ),
    )
    .all();

  for (const r of voidRows) {
    if (!r.actorId || !staffById.has(r.actorId)) continue;
    const bd = getBusinessDate(r.createdAt, dayClosesAt, KARACHI_TZ);
    if (bd < fromDate || bd > toDate) continue;
    const b = ensure(r.actorId);
    const amt = Math.abs(r.amount ?? 0);
    b.voidCount += 1;
    b.voidAmount += amt;
    b.hasActivity = true;
    b.latestEventAt = Math.max(b.latestEventAt, r.createdAt);
    b.events.push({ id: r.id, kind: "void", summary: r.summary, reason: r.reason, amount: amt, createdAt: r.createdAt });
    totalEventsTracked += 1;
  }

  // Orders in window (for discounts & active denominator)
  const orderRows = db
    .select({
      id: orders.id,
      billNo: orders.billNo,
      status: orders.status,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      discountAmount: orders.discountAmount,
      discountPct: orders.discountPct,
      promoCode: orders.promoCode,
      openedAt: orders.openedAt,
      updatedAt: orders.updatedAt,
      businessDate: orders.businessDate,
    })
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        gte(orders.businessDate, fromDate),
        lte(orders.businessDate, toDate),
      ),
    )
    .all();

  for (const o of orderRows) {
    const actorId = o.cashierId && staffById.has(o.cashierId) ? o.cashierId : o.serverId && staffById.has(o.serverId) ? o.serverId : null;
    if (!actorId) continue;
    const b = ensure(actorId);
    b.hasActivity = true;
    if (o.status !== "cancelled" && o.discountAmount > 0) {
      const ts = o.updatedAt || o.openedAt;
      b.discountCount += 1;
      b.discountAmount += o.discountAmount;
      b.latestEventAt = Math.max(b.latestEventAt, ts);
      b.events.push({
        id: `disc-${o.id}`,
        kind: "discount",
        summary: `Discount on Bill #${o.billNo}${o.discountPct > 0 ? ` (${Math.round(o.discountPct)}%)` : ""}`,
        reason: o.promoCode ? `Promo ${o.promoCode}` : null,
        amount: o.discountAmount,
        createdAt: ts,
      });
      totalEventsTracked += 1;
    }
  }

  // Refunds
  const refundRows = db
    .select({
      id: orderRefunds.id,
      actorId: orderRefunds.actorId,
      amount: orderRefunds.amount,
      reason: orderRefunds.reason,
      createdAt: orderRefunds.createdAt,
      method: orderRefunds.method,
    })
    .from(orderRefunds)
    .where(
      and(
        eq(orderRefunds.branchId, branchId),
        gte(orderRefunds.createdAt, fromMs),
        lte(orderRefunds.createdAt, toMs),
      ),
    )
    .all();

  for (const r of refundRows) {
    if (!staffById.has(r.actorId)) continue;
    const bd = getBusinessDate(r.createdAt, dayClosesAt, KARACHI_TZ);
    if (bd < fromDate || bd > toDate) continue;
    const b = ensure(r.actorId);
    b.refundCount += 1;
    b.refundAmount += r.amount;
    b.hasActivity = true;
    b.latestEventAt = Math.max(b.latestEventAt, r.createdAt);
    b.events.push({
      id: r.id,
      kind: "refund",
      summary: `${r.method} refund`,
      reason: r.reason || null,
      amount: r.amount,
      createdAt: r.createdAt,
    });
    totalEventsTracked += 1;
  }

  // No-sale drawer opens
  const drawerRows = db
    .select({
      id: cashDrawerMoves.id,
      actorId: cashDrawerMoves.actorId,
      reason: cashDrawerMoves.reason,
      createdAt: cashDrawerMoves.createdAt,
    })
    .from(cashDrawerMoves)
    .where(
      and(
        eq(cashDrawerMoves.branchId, branchId),
        eq(cashDrawerMoves.kind, "no_sale"),
        gte(cashDrawerMoves.createdAt, fromMs),
        lte(cashDrawerMoves.createdAt, toMs),
      ),
    )
    .all();

  for (const r of drawerRows) {
    if (!staffById.has(r.actorId)) continue;
    const bd = getBusinessDate(r.createdAt, dayClosesAt, KARACHI_TZ);
    if (bd < fromDate || bd > toDate) continue;
    const b = ensure(r.actorId);
    b.drawerOpens += 1;
    b.hasActivity = true;
    b.latestEventAt = Math.max(b.latestEventAt, r.createdAt);
    b.events.push({
      id: r.id,
      kind: "drawer",
      summary: "No-sale drawer open",
      reason: r.reason || null,
      amount: 0,
      createdAt: r.createdAt,
    });
    totalEventsTracked += 1;
  }

  const activeBuckets = [...buckets.values()].filter((b) => b.hasActivity);
  const denom = Math.max(1, activeBuckets.length);
  const avg = (n: number) => Number((n / denom).toFixed(1));
  const teamAvg = {
    voids: avg(activeBuckets.reduce((s, b) => s + b.voidCount, 0)),
    discounts: avg(activeBuckets.reduce((s, b) => s + b.discountCount, 0)),
    refunds: avg(activeBuckets.reduce((s, b) => s + b.refundCount, 0)),
    drawerOpens: avg(activeBuckets.reduce((s, b) => s + b.drawerOpens, 0)),
  };

  // Load latest radar reviews per staff member
  const reviewLogs = db
    .select({
      entityId: auditLogs.entityId,
      actorId: auditLogs.actorId,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.branchId, branchId),
        eq(auditLogs.kind, "radar_reviewed"),
        eq(auditLogs.entityType, "staff_member"),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .all();
  const latestReview = new Map<string, { createdAt: number; actorId: string | null }>();
  for (const rl of reviewLogs) {
    if (rl.entityId && !latestReview.has(rl.entityId)) {
      latestReview.set(rl.entityId, { createdAt: rl.createdAt, actorId: rl.actorId });
    }
  }

  const flagged: RadarFlaggedStaffDto[] = [];
  for (const [staffId, b] of buckets.entries()) {
    const member = staffById.get(staffId);
    if (!member) continue;
    const reasons: string[] = [];

    if (
      (b.voidCount >= 2 && (teamAvg.voids === 0 ? b.voidCount >= 3 : b.voidCount >= teamAvg.voids * 2)) ||
      (b.voidAmount >= 2000 && b.voidCount >= 2)
    ) {
      reasons.push(
        teamAvg.voids > 0
          ? `${b.voidCount} voids (${(b.voidCount / teamAvg.voids).toFixed(1)}× avg)`
          : `${b.voidCount} voids (${fmtRs(b.voidAmount)})`,
      );
    }

    if (
      (b.discountCount >= 3 && (teamAvg.discounts === 0 ? b.discountCount >= 4 : b.discountCount >= teamAvg.discounts * 2)) ||
      (b.discountAmount >= 3000 && b.discountCount >= 2)
    ) {
      reasons.push(`${b.discountCount} discounts (${fmtRs(b.discountAmount)})`);
    }

    if (b.refundCount >= 2 && (teamAvg.refunds === 0 ? b.refundCount >= 2 : b.refundCount >= teamAvg.refunds * 2)) {
      reasons.push(`${b.refundCount} refunds (${fmtRs(b.refundAmount)})`);
    }

    if (b.drawerOpens >= 3 && (teamAvg.drawerOpens === 0 ? b.drawerOpens >= 3 : b.drawerOpens >= teamAvg.drawerOpens * 2)) {
      reasons.push(`${b.drawerOpens} no-sale drawer opens`);
    }

    if (reasons.length === 0) continue;

    const rev = latestReview.get(staffId);
    const reviewed = Boolean(rev && rev.createdAt >= b.latestEventAt);
    const reviewer = rev?.actorId ? staffById.get(rev.actorId)?.name ?? null : null;

    flagged.push({
      staffId,
      name: member.name,
      role: member.role,
      reasons,
      metrics: {
        voidCount: b.voidCount,
        voidAmount: b.voidAmount,
        discountCount: b.discountCount,
        discountAmount: b.discountAmount,
        refundCount: b.refundCount,
        refundAmount: b.refundAmount,
        drawerOpens: b.drawerOpens,
      },
      events: b.events.sort((a, c) => c.createdAt - a.createdAt).slice(0, 25),
      reviewed,
      lastReviewedAt: rev?.createdAt ?? null,
      reviewedByName: reviewer,
    });
  }

  flagged.sort(
    (a, b) =>
      Number(a.reviewed) - Number(b.reviewed) ||
      b.reasons.length - a.reasons.length ||
      b.metrics.voidAmount + b.metrics.refundAmount + b.metrics.discountAmount - (a.metrics.voidAmount + a.metrics.refundAmount + a.metrics.discountAmount),
  );

  return { windowDays, fromDate, toDate, totalEventsTracked, teamAvg, flagged };
}

export function markRadarReviewed(
  db: PosDb,
  auth: AuthContext,
  staffId: string,
  note = "",
): { staffId: string; reviewedAt: number } {
  const target = db
    .select({ id: staffMembers.id, name: staffMembers.name })
    .from(staffMembers)
    .where(and(eq(staffMembers.id, staffId), eq(staffMembers.branchId, auth.branchId)))
    .get();
  if (!target) {
    throw new ApiError(404, "STAFF_NOT_FOUND", `Staff member "${staffId}" not found`);
  }

  const reviewedAt = Date.now();
  writeAuditLog(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "radar_reviewed",
    entityType: "staff_member",
    entityId: target.id,
    summary: `Reviewed radar alerts for ${target.name}`,
    reason: note.trim() || null,
  });

  return { staffId: target.id, reviewedAt };
}

/* ------------------------------------------------------------ 3. Tomorrow's Demand Forecast */

export interface ForecastPrepItemDto {
  stockItemId: string;
  name: string;
  unit: string;
  neededQty: number;
  onHand: number;
  shortfallQty: number;
}

export interface TomorrowForecastDto {
  tomorrowDate: string;
  tomorrowLabel: string;
  hasData: boolean;
  confidence: "high" | "medium" | "low";
  basisLabel: string;
  sampleDays: number;
  expectedOrders: number;
  peakWindowLabel: string;
  peakHourOrders: number;
  peakDineInOrders: number;
  recommendedWaiters: number;
  scheduledWaiters: number;
  prepItems: ForecastPrepItemDto[];
  hourlyOrders: number[];
}

export function getTomorrowForecast(
  db: PosDb,
  branchId: string,
  nowMs = Date.now(),
): TomorrowForecastDto {
  const dayClosesAt = getDayClosesAt(db, branchId);
  const todayDate = getBusinessDate(nowMs, dayClosesAt, KARACHI_TZ);
  const tomorrowDate = addDays(todayDate, 1);
  const tomorrowDow = weekdayOf(tomorrowDate);
  const tomorrowLabel = formatDateLabel(tomorrowDate);

  // Scheduled waiters tomorrow (attendance_punches holds roster schedules)
  const scheduledWaiters = db
    .select({ id: attendancePunches.id })
    .from(attendancePunches)
    .innerJoin(staffMembers, eq(attendancePunches.memberId, staffMembers.id))
    .where(
      and(
        eq(attendancePunches.branchId, branchId),
        eq(attendancePunches.businessDate, tomorrowDate),
        eq(staffMembers.role, "waiter"),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
        inArray(attendancePunches.status, ["scheduled", "clocked_in"]),
      ),
    )
    .all().length;

  const lookbackStart = addDays(todayDate, -56);
  const historyOrders = db
    .select({
      id: orders.id,
      businessDate: orders.businessDate,
      serviceType: orders.serviceType,
      openedAt: orders.openedAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.status, "closed"),
        gte(orders.businessDate, lookbackStart),
        lte(orders.businessDate, addDays(todayDate, -1)),
      ),
    )
    .all();

  if (historyOrders.length === 0) {
    return {
      tomorrowDate,
      tomorrowLabel,
      hasData: false,
      confidence: "low",
      basisLabel: "Not enough order history yet",
      sampleDays: 0,
      expectedOrders: 0,
      peakWindowLabel: "—",
      peakHourOrders: 0,
      peakDineInOrders: 0,
      recommendedWaiters: 0,
      scheduledWaiters,
      prepItems: [],
      hourlyOrders: Array(24).fill(0),
    };
  }

  const byDate = new Map<string, typeof historyOrders>();
  for (const o of historyOrders) {
    const arr = byDate.get(o.businessDate);
    if (arr) arr.push(o);
    else byDate.set(o.businessDate, [o]);
  }

  const sameDowDates = [...byDate.keys()].filter((d) => weekdayOf(d) === tomorrowDow);
  const recent14Start = addDays(todayDate, -14);
  const recentDates = [...byDate.keys()].filter((d) => d >= recent14Start);

  let sampleDates: string[];
  let confidence: "high" | "medium" | "low";
  let basisLabel: string;
  if (sameDowDates.length >= 2) {
    sampleDates = sameDowDates;
    confidence = sameDowDates.length >= 4 ? "high" : "medium";
    basisLabel = `Based on last ${sameDowDates.length} ${formatWeekdayPlural(tomorrowDow)}`;
  } else {
    sampleDates = recentDates.length > 0 ? recentDates : [...byDate.keys()];
    confidence = "low";
    basisLabel = `Early estimate (${sampleDates.length} recent active day${sampleDates.length === 1 ? "" : "s"})`;
  }

  const sampleDays = sampleDates.length;
  const matchedOrders = sampleDates.flatMap((d) => byDate.get(d) ?? []);
  const expectedOrders = Math.max(1, Math.round(matchedOrders.length / sampleDays));

  const hourlyTotal = Array(24).fill(0) as number[];
  const hourlyDineIn = Array(24).fill(0) as number[];
  for (const o of matchedOrders) {
    const h = localHourKarachi(o.openedAt);
    hourlyTotal[h] = (hourlyTotal[h] ?? 0) + 1;
    if (o.serviceType === "dine-in") {
      hourlyDineIn[h] = (hourlyDineIn[h] ?? 0) + 1;
    }
  }
  const hourlyOrders = hourlyTotal.map((n) => Number((n / sampleDays).toFixed(1)));

  // Peak 3-hour rush window (wrapping around midnight safely)
  let bestStart = 19;
  let bestWindowSum = -1;
  for (let start = 0; start < 24; start += 1) {
    const sum = (hourlyTotal[start] ?? 0) + (hourlyTotal[(start + 1) % 24] ?? 0) + (hourlyTotal[(start + 2) % 24] ?? 0);
    if (sum > bestWindowSum) {
      bestWindowSum = sum;
      bestStart = start;
    }
  }
  const peakHourOrders = Math.max(...hourlyTotal) / sampleDays;
  const peakDineInOrders = Math.max(...hourlyDineIn) / sampleDays;
  const recommendedWaiters = Math.max(1, Math.ceil(peakDineInOrders / 5));

  // Scale recipe ingredient usage from matched reference orders to expectedOrders
  const scaleFactor = matchedOrders.length > 0 ? expectedOrders / matchedOrders.length : 1;
  const menuRows = db.select().from(menuItems).all();
  const menuById = new Map(menuRows.map((m) => [m.id, m]));
  const recipeRows = db.select().from(dishRecipes).all();
  const recipesByMenu = new Map<string, typeof recipeRows>();
  for (const r of recipeRows) {
    const bucket = recipesByMenu.get(r.menuItemId);
    if (bucket) bucket.push(r);
    else recipesByMenu.set(r.menuItemId, [r]);
  }
  const stockRows = db
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.branchId, branchId), eq(stockItems.track, 1)))
    .all();
  const stockBySku = new Map(stockRows.map((s) => [s.sku, s]));

  const needBaseBySku = new Map<string, number>();
  const addMenuDemand = (menuItemId: string, variantId: string | null, qty: number) => {
    const candidates = recipesByMenu.get(menuItemId);
    if (!candidates || candidates.length === 0) return;
    const varMatch = variantId ? candidates.filter((r) => r.variantId === variantId) : [];
    const active = varMatch.length > 0 ? varMatch : candidates.filter((r) => r.variantId === null);
    for (const rec of active) {
      needBaseBySku.set(rec.stockSku, (needBaseBySku.get(rec.stockSku) ?? 0) + rec.qtyBasePerUnit * qty);
    }
  };

  for (const part of chunk(matchedOrders.map((o) => o.id))) {
    const lines = db
      .select({
        menuItemId: orderLines.menuItemId,
        variantId: orderLines.variantId,
        qty: orderLines.qty,
      })
      .from(orderLines)
      .where(inArray(orderLines.orderId, part))
      .all();
    for (const l of lines) {
      if (!l.menuItemId || l.qty <= 0) continue;
      const item = menuById.get(l.menuItemId);
      const parts = item?.isDeal === 1 ? parseDealParts(item.dealPartsJson) : [];
      if (parts.length > 0) {
        for (const dp of parts) {
          addMenuDemand(dp.itemId, dp.variantId ?? null, l.qty * dp.qty * scaleFactor);
        }
      } else {
        addMenuDemand(l.menuItemId, l.variantId, l.qty * scaleFactor);
      }
    }
  }

  const prepItems: ForecastPrepItemDto[] = [];
  for (const [sku, rawNeedBase] of needBaseBySku.entries()) {
    const st = stockBySku.get(sku);
    if (!st) continue;
    const neededQty = Number(fromBaseUnits(Math.round(rawNeedBase), st.baseScale).toFixed(st.unit === "pcs" ? 0 : 1));
    if (neededQty <= 0) continue;
    const onHand = Number(fromBaseUnits(st.onHandBase, st.baseScale).toFixed(st.unit === "pcs" ? 0 : 1));
    const shortfallQty = Math.max(0, Number((neededQty - onHand).toFixed(st.unit === "pcs" ? 0 : 1)));
    prepItems.push({ stockItemId: st.id, name: st.name, unit: st.unit, neededQty, onHand, shortfallQty });
  }
  prepItems.sort(
    (a, b) =>
      Number(b.shortfallQty > 0) - Number(a.shortfallQty > 0) ||
      b.shortfallQty - a.shortfallQty ||
      b.neededQty - a.neededQty,
  );

  return {
    tomorrowDate,
    tomorrowLabel,
    hasData: true,
    confidence,
    basisLabel,
    sampleDays,
    expectedOrders,
    peakWindowLabel: formatHourRange(bestStart, bestStart + 3),
    peakHourOrders: Number(peakHourOrders.toFixed(1)),
    peakDineInOrders: Number(peakDineInOrders.toFixed(1)),
    recommendedWaiters,
    scheduledWaiters,
    prepItems: prepItems.slice(0, 5),
    hourlyOrders,
  };
}

/* ------------------------------------------------------------ 4. Menu Suggestions */

export interface MenuStarSuggestionDto {
  id: string;
  name: string;
  qtySold: number;
  marginPct: number;
  price: number;
  popular: boolean;
  reason: string;
}

export interface MenuDeadSuggestionDto {
  id: string;
  name: string;
  price: number;
  daysSinceCreated: number;
  reason: string;
}

export interface MenuRepriceSuggestionDto {
  id: string;
  name: string;
  qtySold: number;
  currentPrice: number;
  unitCost: number;
  currentMarginPct: number;
  suggestedPrice: number;
  projectedMarginPct: number;
  reason: string;
}

export interface MenuSuggestionsDto {
  windowDays: number;
  hasSalesHistory: boolean;
  stars: MenuStarSuggestionDto[];
  deadWeight: MenuDeadSuggestionDto[];
  reprice: MenuRepriceSuggestionDto[];
  starIds: string[];
}

export function getMenuSuggestions(
  db: PosDb,
  branchId: string,
  days = 30,
  nowMs = Date.now(),
): MenuSuggestionsDto {
  const windowDays = Math.min(90, Math.max(7, Math.round(days)));
  const dayClosesAt = getDayClosesAt(db, branchId);
  const toDate = getBusinessDate(nowMs, dayClosesAt, KARACHI_TZ);
  const fromDate = addDays(toDate, -(windowDays - 1));

  const agg = loadItemSalesAgg(db, {
    branchId,
    dayClosesAt,
    todayBusinessDate: toDate,
    range: { from: fromDate, to: toDate },
    prevRange: null,
    groupBy: "day",
    channels: [],
    days: windowDays,
    prevDays: 0,
    buckets: [],
    prevBuckets: [],
  });

  const activeItems = db
    .select()
    .from(menuItems)
    .where(isNull(menuItems.deletedAt))
    .all();
  const itemById = new Map(activeItems.map((m) => [m.id, m]));

  const hasSalesHistory = agg.totals.qty > 0;
  const soldItems = agg.items.filter((i) => i.menuItemId && i.qty > 0 && itemById.has(i.menuItemId));
  const medQty = median(soldItems.map((i) => i.qty));
  const soldIds = new Set(soldItems.map((i) => i.menuItemId!));

  const stars: MenuStarSuggestionDto[] = [];
  const reprice: MenuRepriceSuggestionDto[] = [];

  for (const row of soldItems) {
    const item = itemById.get(row.menuItemId!)!;
    const unitPrice = row.qty > 0 ? row.net / row.qty : item.basePrice;
    const unitCost = row.qty > 0 ? row.cost / row.qty : item.costPrice;
    const marginPct = unitPrice > 0 ? Math.round(((unitPrice - unitCost) / unitPrice) * 100) : 0;

    if (row.qty >= Math.max(3, medQty) && marginPct >= 60) {
      stars.push({
        id: item.id,
        name: item.name,
        qtySold: row.qty,
        marginPct,
        price: item.basePrice,
        popular: item.popular === 1,
        reason: `Sold ${row.qty} in ${windowDays}d with a strong ${marginPct}% margin — keep it featured.`,
      });
    } else if (row.qty >= Math.max(3, medQty) && marginPct < 55 && item.basePrice > 0 && unitCost > 0) {
      const targetPrice = unitCost / (1 - 0.62);
      const maxPrice = item.basePrice * 1.15;
      const step = item.basePrice < 100 ? 5 : 10;
      const rawSuggested = Math.min(targetPrice, maxPrice);
      const suggestedPrice = Math.max(item.basePrice + step, roundToStep(rawSuggested, "nearest"));
      const projectedMarginPct = Math.round(((suggestedPrice - unitCost) / suggestedPrice) * 100);
      reprice.push({
        id: item.id,
        name: item.name,
        qtySold: row.qty,
        currentPrice: item.basePrice,
        unitCost: Math.round(unitCost),
        currentMarginPct: marginPct,
        suggestedPrice,
        projectedMarginPct,
        reason: `Popular (${row.qty} sold) but margin is ${marginPct}%. Raising to ${fmtRs(suggestedPrice)} lifts it to ~${projectedMarginPct}%.`,
      });
    }
  }

  stars.sort((a, b) => b.qtySold * b.marginPct - a.qtySold * a.marginPct);
  reprice.sort((a, b) => b.qtySold - a.qtySold || a.currentMarginPct - b.currentMarginPct);

  const deadWeight: MenuDeadSuggestionDto[] = [];
  if (hasSalesHistory) {
    const sevenDaysAgo = nowMs - 7 * DAY_MS;
    for (const item of activeItems) {
      if (item.soldOut === 1) continue;
      if (soldIds.has(item.id)) continue;
      if (item.createdAt > sevenDaysAgo) continue;
      const daysSinceCreated = Math.max(windowDays, Math.floor((nowMs - item.createdAt) / DAY_MS));
      deadWeight.push({
        id: item.id,
        name: item.name,
        price: item.basePrice,
        daysSinceCreated,
        reason: `Zero orders in the last ${windowDays} days. Consider pausing or trimming it from the menu.`,
      });
    }
    deadWeight.sort((a, b) => a.name.localeCompare(b.name));
  }

  const trimmedStars = stars.slice(0, 8);
  return {
    windowDays,
    hasSalesHistory,
    stars: trimmedStars,
    deadWeight: deadWeight.slice(0, 10),
    reprice: reprice.slice(0, 8),
    starIds: trimmedStars.map((s) => s.id),
  };
}

/* ------------------------------------------------------------ 5. Smart Reorder */

export interface SmartReorderItemDto {
  stockItemId: string;
  sku: string;
  name: string;
  unit: string;
  baseScale: number;
  onHand: number;
  parLevel: number;
  dailyBurn: number;
  daysLeft: number | null;
  deliveryEveryDays: number;
  suggestedQty: number;
  unitCost: number;
  estimatedCost: number;
  status: string;
  alreadyOnPoNo: string | null;
  urgent: boolean;
}

export interface SmartReorderSupplierGroupDto {
  supplierId: string;
  supplierName: string;
  deliveryEveryDays: number;
  itemCount: number;
  urgentCount: number;
  estimatedTotal: number;
  items: SmartReorderItemDto[];
}

export interface SmartReorderDto {
  draftOrders: PurchaseOrderDto[];
  supplierGroups: SmartReorderSupplierGroupDto[];
  unassignedItems: SmartReorderItemDto[];
  coveredCount: number;
}

function computeReorderPlan(db: PosDb, branchId: string, nowMs = Date.now()) {
  const dayClosesAt = getDayClosesAt(db, branchId);
  const todayDate = getBusinessDate(nowMs, dayClosesAt, KARACHI_TZ);
  const fromDate = addDays(todayDate, -13);
  const { fromMs, toMs } = businessDateRangeMs(fromDate, todayDate);

  const stockRows = listStockBoard(db, branchId).items.filter((s) => s.track);
  const stockBySku = new Map(stockRows.map((s) => [s.sku, s]));
  const supplierRows = db.select().from(suppliers).where(eq(suppliers.branchId, branchId)).all();
  const supplierMap = new Map(supplierRows.map((s) => [s.id, s]));

  // Movement-based daily burn (last 14 days sale_deduct)
  const movementBurnBase = new Map<string, number>();
  const moves = db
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
        gte(stockMovements.createdAt, fromMs),
        lte(stockMovements.createdAt, toMs),
      ),
    )
    .all();
  for (const m of moves) {
    const bd = getBusinessDate(m.createdAt, dayClosesAt, KARACHI_TZ);
    if (bd < fromDate || bd > todayDate) continue;
    movementBurnBase.set(m.stockItemId, (movementBurnBase.get(m.stockItemId) ?? 0) + Math.abs(m.qtyDeltaBase));
  }

  // Recipe-based daily burn (last 14 days closed order_lines × dish_recipes)
  const recipeBurnBaseByStockId = new Map<string, number>();
  const recentOrders = db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.status, "closed"),
        gte(orders.businessDate, fromDate),
        lte(orders.businessDate, todayDate),
      ),
    )
    .all();

  if (recentOrders.length > 0) {
    const menuRows = db.select().from(menuItems).all();
    const menuById = new Map(menuRows.map((m) => [m.id, m]));
    const recipeRows = db.select().from(dishRecipes).all();
    const recipesByMenu = new Map<string, typeof recipeRows>();
    for (const r of recipeRows) {
      const b = recipesByMenu.get(r.menuItemId);
      if (b) b.push(r);
      else recipesByMenu.set(r.menuItemId, [r]);
    }

    const addDemand = (menuItemId: string, variantId: string | null, qty: number) => {
      const candidates = recipesByMenu.get(menuItemId);
      if (!candidates || candidates.length === 0) return;
      const varMatch = variantId ? candidates.filter((r) => r.variantId === variantId) : [];
      const active = varMatch.length > 0 ? varMatch : candidates.filter((r) => r.variantId === null);
      for (const rec of active) {
        const st = stockBySku.get(rec.stockSku);
        if (!st) continue;
        recipeBurnBaseByStockId.set(
          st.id,
          (recipeBurnBaseByStockId.get(st.id) ?? 0) + rec.qtyBasePerUnit * qty,
        );
      }
    };

    for (const part of chunk(recentOrders.map((o) => o.id))) {
      const lines = db
        .select({ menuItemId: orderLines.menuItemId, variantId: orderLines.variantId, qty: orderLines.qty })
        .from(orderLines)
        .where(inArray(orderLines.orderId, part))
        .all();
      for (const l of lines) {
        if (!l.menuItemId || l.qty <= 0) continue;
        const item = menuById.get(l.menuItemId);
        const dps = item?.isDeal === 1 ? parseDealParts(item.dealPartsJson) : [];
        if (dps.length > 0) {
          for (const dp of dps) addDemand(dp.itemId, dp.variantId ?? null, l.qty * dp.qty);
        } else {
          addDemand(l.menuItemId, l.variantId, l.qty);
        }
      }
    }
  }

  // Track items already on open POs
  const allPos = listPurchaseOrders(db, branchId);
  const draftOrders = allPos.filter((p) => p.status === "draft");
  const openPos = allPos.filter((p) => p.status === "draft" || p.status === "ordered" || p.status === "partial");
  const openPoByItemId = new Map<string, string>();
  for (const po of openPos) {
    for (const line of po.lines) {
      if (!openPoByItemId.has(line.stockItemId)) openPoByItemId.set(line.stockItemId, po.poNo);
    }
  }

  const groupMap = new Map<string, SmartReorderSupplierGroupDto>();
  const unassignedItems: SmartReorderItemDto[] = [];
  let coveredCount = 0;

  for (const item of stockRows) {
    const movDailyBase = (movementBurnBase.get(item.id) ?? 0) / 14;
    const recDailyBase = (recipeBurnBaseByStockId.get(item.id) ?? 0) / 14;
    const dailyBurnBase = Math.max(movDailyBase, recDailyBase);
    const daysLeft = dailyBurnBase > 0 ? Number((item.onHandBase / dailyBurnBase).toFixed(1)) : null;

    const sup = item.supplierId ? supplierMap.get(item.supplierId) : undefined;
    const leadDays = sup?.deliveryEveryDays ?? 2;
    const needsReorder =
      item.status === "out" ||
      item.status === "low" ||
      (daysLeft !== null && daysLeft <= leadDays + 2);

    if (!needsReorder) continue;

    const alreadyOnPoNo = openPoByItemId.get(item.id) ?? null;
    if (alreadyOnPoNo) {
      coveredCount += 1;
      continue;
    }

    const targetBase = Math.max(item.parLevelBase, Math.ceil(dailyBurnBase * (leadDays + 3)));
    const gapBase = Math.max(0, targetBase - item.onHandBase);
    const rawQtyBase = gapBase > 0 ? gapBase : item.reorderQtyBase > 0 ? item.reorderQtyBase : item.parLevelBase > 0 ? item.parLevelBase : item.baseScale;
    const suggestedQty = roundUpQty(fromBaseUnits(rawQtyBase, item.baseScale), item.baseScale);
    const dailyBurn = Number(fromBaseUnits(Math.round(dailyBurnBase), item.baseScale).toFixed(item.baseScale <= 1 ? 0 : 2));
    const urgent = item.status === "out" || (daysLeft !== null && daysLeft <= leadDays);

    const dto: SmartReorderItemDto = {
      stockItemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      baseScale: item.baseScale,
      onHand: item.onHand,
      parLevel: item.parLevel,
      dailyBurn,
      daysLeft,
      deliveryEveryDays: leadDays,
      suggestedQty,
      unitCost: item.unitCost,
      estimatedCost: Math.round(suggestedQty * item.unitCost),
      status: item.status,
      alreadyOnPoNo: null,
      urgent,
    };

    if (!sup) {
      unassignedItems.push(dto);
      continue;
    }

    let g = groupMap.get(sup.id);
    if (!g) {
      g = {
        supplierId: sup.id,
        supplierName: sup.name,
        deliveryEveryDays: sup.deliveryEveryDays,
        itemCount: 0,
        urgentCount: 0,
        estimatedTotal: 0,
        items: [],
      };
      groupMap.set(sup.id, g);
    }
    g.items.push(dto);
    g.itemCount += 1;
    if (urgent) g.urgentCount += 1;
    g.estimatedTotal += dto.estimatedCost;
  }

  const supplierGroups = [...groupMap.values()].sort(
    (a, b) => b.urgentCount - a.urgentCount || b.estimatedTotal - a.estimatedTotal,
  );
  for (const g of supplierGroups) {
    g.items.sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
  }

  return { draftOrders, supplierGroups, unassignedItems, coveredCount };
}

export function getSmartReorderSuggestions(db: PosDb, branchId: string, nowMs = Date.now()): SmartReorderDto {
  return computeReorderPlan(db, branchId, nowMs);
}

export function createSmartDraftPurchaseOrders(
  db: PosDb,
  auth: AuthContext,
  supplierId?: string,
): { created: PurchaseOrderDto[]; skipped: number } {
  const plan = computeReorderPlan(db, auth.branchId);
  const targets = supplierId
    ? plan.supplierGroups.filter((g) => g.supplierId === supplierId)
    : plan.supplierGroups;

  const created: PurchaseOrderDto[] = [];
  let skipped = 0;

  for (const group of targets) {
    if (group.items.length === 0) {
      skipped += 1;
      continue;
    }
    const po = createPurchaseOrder(db, auth, {
      supplierId: group.supplierId,
      status: "draft",
      lines: group.items.map((it) => ({
        stockItemId: it.stockItemId,
        qty: it.suggestedQty,
        qtyBase: toBaseUnits(it.suggestedQty, it.baseScale),
        unitCost: it.unitCost,
      })),
    });
    created.push(po);
  }

  return { created, skipped };
}

/* ------------------------------------------------------------ 6. POS Auto-Favourites */

export interface PosFavouritesDto {
  source: "sales" | "manual";
  itemIds: string[];
  counts: Record<string, number>;
}

export function getPosFavourites(
  db: PosDb,
  branchId: string,
  limit = 12,
  nowMs = Date.now(),
): PosFavouritesDto {
  const dayClosesAt = getDayClosesAt(db, branchId);
  const toDate = getBusinessDate(nowMs, dayClosesAt, KARACHI_TZ);
  const fromDate = addDays(toDate, -29);

  const activeItems = db
    .select({ id: menuItems.id, popular: menuItems.popular, soldOut: menuItems.soldOut })
    .from(menuItems)
    .where(isNull(menuItems.deletedAt))
    .all();
  const availableSet = new Set(activeItems.filter((i) => i.soldOut === 0).map((i) => i.id));

  const recentOrders = db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.status, "closed"),
        gte(orders.businessDate, fromDate),
        lte(orders.businessDate, toDate),
      ),
    )
    .all();

  const qtyByItem = new Map<string, number>();
  for (const part of chunk(recentOrders.map((o) => o.id))) {
    const lines = db
      .select({ menuItemId: orderLines.menuItemId, qty: orderLines.qty })
      .from(orderLines)
      .where(inArray(orderLines.orderId, part))
      .all();
    for (const l of lines) {
      if (!l.menuItemId || l.qty <= 0 || !availableSet.has(l.menuItemId)) continue;
      qtyByItem.set(l.menuItemId, (qtyByItem.get(l.menuItemId) ?? 0) + l.qty);
    }
  }

  if (qtyByItem.size > 0) {
    const ranked = [...qtyByItem.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
    const counts: Record<string, number> = {};
    for (const [id, qty] of ranked) counts[id] = qty;
    return {
      source: "sales",
      itemIds: ranked.map(([id]) => id),
      counts,
    };
  }

  const manualIds = activeItems
    .filter((i) => i.popular === 1 && i.soldOut === 0)
    .slice(0, limit)
    .map((i) => i.id);

  return { source: "manual", itemIds: manualIds, counts: {} };
}
