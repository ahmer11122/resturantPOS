import { and, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import type { CatId } from "@/lib/expenses-data";
import {
  bestIndex,
  periodName,
  type GroupBy,
  type ReportResult,
  type Row,
  type Tone,
} from "@/lib/report-core";
import { formatStockQty, fromBaseUnits } from "@/lib/stock-units";
import type { PosDb } from "@/server/db";
import {
  auditLogs,
  expenses,
  orderRefunds,
  orders,
  staffMembers,
  stockItems,
  stockMovements,
  suppliers,
} from "@/server/db/schema";

export type ReportChannel = "dine-in" | "takeaway" | "delivery" | "foodpanda";

export type ReportDaypart = "lunch" | "afternoon" | "dinner" | "late";

export const DAYPART_HOURS: Record<ReportDaypart, readonly number[]> = {
  lunch: [12, 13, 14],
  afternoon: [15, 16, 17],
  dinner: [18, 19, 20, 21],
  late: [22, 23, 0, 1, 2, 3],
};

export interface ReportDateRange {
  from: string;
  to: string;
}

export interface ReportBucket {
  key: string;
  label: string;
  sub: string;
  from: string;
  to: string;
}

export interface LiveReportCtx {
  branchId: string;
  dayClosesAt: string;
  todayBusinessDate: string;
  range: ReportDateRange;
  prevRange: ReportDateRange | null;
  groupBy: Exclude<GroupBy, "bill">;
  channels: ReportChannel[];
  staffIds?: string[];
  categories?: string[];
  dayparts?: ReportDaypart[];
  days: number;
  prevDays: number;
  buckets: ReportBucket[];
  prevBuckets: ReportBucket[];
}

const DAY_MS = 86_400_000;
const TIME_ZONE = "Asia/Karachi";

const HOUR_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

export function localHourKarachi(tsMs: number): number {
  const raw = HOUR_FORMATTER.format(new Date(tsMs));
  const h = Number(raw);
  return Number.isFinite(h) ? h % 24 : 0;
}

export function matchesDaypart(
  tsMs: number,
  dayparts?: readonly ReportDaypart[],
): boolean {
  if (!dayparts || dayparts.length === 0) return true;
  const h = localHourKarachi(tsMs);
  return dayparts.some((dp) => DAYPART_HOURS[dp].includes(h));
}

export function matchesOrderStaff(
  order: { cashierId: string | null; serverId: string | null; voidedById?: string | null },
  staffIds?: readonly string[],
): boolean {
  if (!staffIds || staffIds.length === 0) return true;
  return Boolean(
    (order.cashierId && staffIds.includes(order.cashierId)) ||
      (order.serverId && staffIds.includes(order.serverId)) ||
      (order.voidedById && staffIds.includes(order.voidedById)),
  );
}

const EXPENSE_CAT_LABEL: Record<CatId, string> = {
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

const CHANNEL_LABEL: Record<ReportChannel, string> = {
  "dine-in": "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
  foodpanda: "Foodpanda",
};

function div(a: number, b: number): number {
  return b ? a / b : 0;
}

function parseUtcDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatWhen(epochMs: number, dayClosesAt: string): { label: string; sub: string } {
  const bdate = getBusinessDate(epochMs, dayClosesAt, TIME_ZONE);
  const d = new Date(epochMs);
  const dateLabel = new Date(parseUtcDate(bdate)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const timeLabel = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
  return { label: dateLabel, sub: timeLabel };
}

function loadStaffNames(db: PosDb, ids: Array<string | null | undefined>): Map<string, string> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = db
    .select({ id: staffMembers.id, name: staffMembers.name })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function loadNetSalesForRange(
  db: PosDb,
  branchId: string,
  range: ReportDateRange,
  dayClosesAt: string,
  channels: ReportChannel[],
  staffIds?: readonly string[],
  dayparts?: readonly ReportDaypart[],
): number {
  const conds = [
    eq(orders.branchId, branchId),
    eq(orders.status, "closed"),
    gte(orders.businessDate, range.from),
    lte(orders.businessDate, range.to),
  ];
  if (channels.length > 0) {
    conds.push(inArray(orders.serviceType, channels));
  }
  const closed = db
    .select({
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
        matchesOrderStaff(o, staffIds) &&
        matchesDaypart(o.closedAt ?? o.openedAt, dayparts),
    );

  const windowStart = parseUtcDate(range.from) - DAY_MS;
  const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
  const refundConds = [
    eq(orderRefunds.branchId, branchId),
    gte(orderRefunds.createdAt, windowStart),
    lte(orderRefunds.createdAt, windowEnd),
  ];
  if (channels.length > 0) {
    refundConds.push(inArray(orders.serviceType, channels));
  }
  const refundRows = db
    .select({
      amount: orderRefunds.amount,
      createdAt: orderRefunds.createdAt,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      voidedById: orders.voidedById,
    })
    .from(orderRefunds)
    .innerJoin(orders, eq(orderRefunds.orderId, orders.id))
    .where(and(...refundConds))
    .all();

  let refundTotal = 0;
  for (const r of refundRows) {
    const bdate = getBusinessDate(r.createdAt, dayClosesAt, TIME_ZONE);
    if (
      bdate >= range.from &&
      bdate <= range.to &&
      matchesOrderStaff(r, staffIds) &&
      matchesDaypart(r.createdAt, dayparts)
    ) {
      refundTotal += r.amount;
    }
  }

  let grossMinusDisc = 0;
  for (const o of closed) {
    grossMinusDisc += o.subtotal - o.discountAmount;
  }
  return grossMinusDisc - refundTotal;
}

function topCount(items: string[]): [string, number] | null {
  const counts = new Map<string, number>();
  for (const raw of items) {
    const key = raw.trim() || "Not given";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: [string, number] | null = null;
  for (const entry of counts.entries()) {
    if (!best || entry[1] > best[1]) best = entry;
  }
  return best;
}

/* ------------------------------------------------------------ discounts-comps */

export function buildDiscountsCompsReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const conds = [
    eq(orders.branchId, ctx.branchId),
    eq(orders.status, "closed"),
    gte(orders.businessDate, ctx.range.from),
    lte(orders.businessDate, ctx.range.to),
  ];
  if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

  const closedRows = db
    .select({
      id: orders.id,
      billNo: orders.billNo,
      serviceType: orders.serviceType,
      subtotal: orders.subtotal,
      discountPct: orders.discountPct,
      discountAmount: orders.discountAmount,
      total: orders.total,
      promoCode: orders.promoCode,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      closedAt: orders.closedAt,
      openedAt: orders.openedAt,
    })
    .from(orders)
    .where(and(...conds))
    .orderBy(desc(orders.closedAt))
    .all()
    .filter(
      (o) =>
        matchesOrderStaff(o, ctx.staffIds) &&
        matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
    );

  const discounted = closedRows.filter((o) => o.discountAmount > 0);
  const gross = closedRows.reduce((s, o) => s + o.subtotal, 0);

  let prevDisc: number | null = null;
  if (ctx.prevRange) {
    const pConds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, ctx.prevRange.from),
      lte(orders.businessDate, ctx.prevRange.to),
    ];
    if (ctx.channels.length > 0) pConds.push(inArray(orders.serviceType, ctx.channels));
    const prevRows = db
      .select({
        discountAmount: orders.discountAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...pConds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );
    prevDisc = prevRows.reduce((s, o) => s + o.discountAmount, 0);
  }

  const orderIds = discounted.map((o) => o.id);
  const auditRows =
    orderIds.length > 0
      ? db
          .select({
            entityId: auditLogs.entityId,
            approvedById: auditLogs.approvedById,
            reason: auditLogs.reason,
          })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.branchId, ctx.branchId),
              eq(auditLogs.entityType, "order"),
              inArray(auditLogs.entityId, orderIds),
            ),
          )
          .all()
      : [];

  const approvalByOrder = new Map<string, { approvedById: string | null; reason: string | null }>();
  for (const a of auditRows) {
    if (!a.entityId) continue;
    if (a.approvedById || !approvalByOrder.has(a.entityId)) {
      approvalByOrder.set(a.entityId, { approvedById: a.approvedById, reason: a.reason });
    }
  }

  const staffNames = loadStaffNames(db, [
    ...discounted.map((o) => o.cashierId ?? o.serverId),
    ...auditRows.map((a) => a.approvedById),
  ]);

  let discountTotal = 0;
  let compTotal = 0;
  let compCount = 0;

  const rows: Row[] = discounted.map((o) => {
    const isComp = o.discountPct >= 100 || (o.total === 0 && o.subtotal > 0);
    if (isComp) {
      compTotal += o.discountAmount;
      compCount += 1;
    } else {
      discountTotal += o.discountAmount;
    }
    const audit = approvalByOrder.get(o.id);
    const w = formatWhen(o.closedAt ?? o.openedAt, ctx.dayClosesAt);
    const actorId = o.cashierId ?? o.serverId;
    const approvedName = audit?.approvedById
      ? (staffNames.get(audit.approvedById) ?? "Manager")
      : "Auto";
    const reason = o.promoCode
      ? `Promo ${o.promoCode}`
      : (audit?.reason ?? (isComp ? "Complimentary" : `${o.discountPct}% discount`));

    return {
      id: o.id,
      label: w.label,
      sub: w.sub,
      cells: {
        what: `Bill #${o.billNo} · ${CHANNEL_LABEL[o.serviceType]}`,
        kind: isComp ? "Comp" : "Discount",
        by: actorId ? (staffNames.get(actorId) ?? "Staff") : "—",
        approved: approvedName,
        reason,
        amount: o.discountAmount,
      },
      tones: { kind: (isComp ? "warn" : "info") as Tone },
    };
  });

  const totalAmount = discountTotal + compTotal;
  return {
    live: true,
    kpis: [
      {
        id: "disc",
        label: "Discounts",
        value: discountTotal,
        prev: prevDisc,
        fmt: "money",
        good: "down",
        sub: `${discounted.length - compCount} bill${discounted.length - compCount === 1 ? "" : "s"}`,
      },
      {
        id: "comp",
        label: "Complimentary",
        value: compTotal,
        fmt: "money",
        good: "down",
        sub: `${compCount} comp${compCount === 1 ? "" : "s"}`,
      },
      {
        id: "count",
        label: "Bills adjusted",
        value: discounted.length,
        fmt: "count",
        good: "none",
      },
      {
        id: "rate",
        label: "% of gross sales",
        value: div(totalAmount, gross) * 100,
        fmt: "pct",
        good: "down",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "what", label: "Bill", fmt: "text", left: true },
      { key: "kind", label: "Type", fmt: "text", left: true },
      { key: "by", label: "By", fmt: "text", left: true, optional: true },
      { key: "approved", label: "Approved by", fmt: "text", left: true, optional: true },
      { key: "reason", label: "Reason", fmt: "text", left: true },
      { key: "amount", label: "Amount", fmt: "money", strong: true },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `${rows.length} entries`,
          cells: { what: "", kind: "", by: "", approved: "", reason: "", amount: totalAmount },
        }
      : undefined,
    note: "Live discount & complimentary orders from closed bills in SQLite. Manager approvals come from audit logs.",
  };
}

/* ------------------------------------------------------------ void-orders */

export function buildVoidOrdersReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const conds = [
    eq(orders.branchId, ctx.branchId),
    inArray(orders.status, ["voided", "cancelled"]),
    gte(orders.businessDate, ctx.range.from),
    lte(orders.businessDate, ctx.range.to),
  ];
  if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

  const voidRows = db
    .select({
      id: orders.id,
      billNo: orders.billNo,
      status: orders.status,
      serviceType: orders.serviceType,
      subtotal: orders.subtotal,
      total: orders.total,
      voidReason: orders.voidReason,
      voidedById: orders.voidedById,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
      closedAt: orders.closedAt,
      updatedAt: orders.updatedAt,
    })
    .from(orders)
    .where(and(...conds))
    .orderBy(desc(orders.updatedAt))
    .all()
    .filter(
      (o) =>
        matchesOrderStaff(o, ctx.staffIds) &&
        matchesDaypart(o.closedAt ?? o.updatedAt, ctx.dayparts),
    );

  let prevValue: number | null = null;
  let prevCount: number | null = null;
  if (ctx.prevRange) {
    const pConds = [
      eq(orders.branchId, ctx.branchId),
      inArray(orders.status, ["voided", "cancelled"]),
      gte(orders.businessDate, ctx.prevRange.from),
      lte(orders.businessDate, ctx.prevRange.to),
    ];
    if (ctx.channels.length > 0) pConds.push(inArray(orders.serviceType, ctx.channels));
    const prevRows = db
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
      .where(and(...pConds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.updatedAt, ctx.dayparts),
      );
    prevValue = prevRows.reduce((s, o) => s + (o.total > 0 ? o.total : o.subtotal), 0);
    prevCount = prevRows.length;
  }

  const closedConds = [
    eq(orders.branchId, ctx.branchId),
    eq(orders.status, "closed"),
    gte(orders.businessDate, ctx.range.from),
    lte(orders.businessDate, ctx.range.to),
  ];
  if (ctx.channels.length > 0) closedConds.push(inArray(orders.serviceType, ctx.channels));
  const closedCount = db
    .select({
      id: orders.id,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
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
    ).length;

  const orderIds = voidRows.map((o) => o.id);
  const auditRows =
    orderIds.length > 0
      ? db
          .select({ entityId: auditLogs.entityId, approvedById: auditLogs.approvedById })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.branchId, ctx.branchId),
              eq(auditLogs.entityType, "order"),
              inArray(auditLogs.entityId, orderIds),
            ),
          )
          .all()
      : [];

  const approverByOrder = new Map<string, string>();
  for (const a of auditRows) {
    if (a.entityId && a.approvedById) approverByOrder.set(a.entityId, a.approvedById);
  }

  const staffNames = loadStaffNames(db, [
    ...voidRows.map((o) => o.voidedById ?? o.cashierId ?? o.serverId),
    ...auditRows.map((a) => a.approvedById),
  ]);

  let totalValue = 0;
  let autoCount = 0;
  const reasons: string[] = [];

  const rows: Row[] = voidRows.map((o) => {
    const val = o.total > 0 ? o.total : o.subtotal;
    totalValue += val;
    const approverId = approverByOrder.get(o.id);
    if (!approverId) autoCount += 1;
    const reason = o.voidReason?.trim() || "Not given";
    reasons.push(reason);
    const w = formatWhen(o.closedAt ?? o.updatedAt, ctx.dayClosesAt);
    const actorId = o.voidedById ?? o.cashierId ?? o.serverId;

    return {
      id: o.id,
      label: w.label,
      sub: w.sub,
      cells: {
        what: `Bill #${o.billNo} · ${o.status === "cancelled" ? "Cancelled" : "Voided"}`,
        by: actorId ? (staffNames.get(actorId) ?? "Staff") : "—",
        approved: approverId ? (staffNames.get(approverId) ?? "Manager") : "Auto",
        reason,
        amount: val,
      },
      tones: { approved: (approverId ? "good" : "warn") as Tone },
    };
  });

  const top = topCount(reasons);
  return {
    live: true,
    kpis: [
      { id: "value", label: "Voided value", value: totalValue, prev: prevValue, fmt: "money", good: "down" },
      {
        id: "count",
        label: "Voided bills",
        value: rows.length,
        prev: prevCount,
        fmt: "count",
        good: "down",
        sub: `${(div(rows.length, closedCount) * 100).toFixed(2)}% of orders`,
      },
      {
        id: "auto",
        label: "No manager PIN",
        value: autoCount,
        fmt: "count",
        good: "none",
        sub: autoCount ? "direct void / cancel permission" : "every void approved",
      },
      {
        id: "top",
        label: "Top reason",
        value: top?.[1] ?? 0,
        fmt: "count",
        good: "none",
        sub: top ? top[0] : "—",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "what", label: "Bill", fmt: "text", left: true },
      { key: "by", label: "By", fmt: "text", left: true, optional: true },
      { key: "approved", label: "Approved by", fmt: "text", left: true, optional: true },
      { key: "reason", label: "Reason", fmt: "text", left: true },
      { key: "amount", label: "Value", fmt: "money", strong: true },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `${rows.length} voided`,
          cells: { what: "", by: "", approved: "", reason: "", amount: totalValue },
        }
      : undefined,
    note: "Live voided & cancelled orders from SQLite. Voided bills never reach sales.",
  };
}

/* ------------------------------------------------------------ refunds */

export function buildRefundsReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const aggregateWindow = (range: ReportDateRange, buckets: ReportBucket[]) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;

    const refundConds = [
      eq(orderRefunds.branchId, ctx.branchId),
      gte(orderRefunds.createdAt, windowStart),
      lte(orderRefunds.createdAt, windowEnd),
    ];
    if (ctx.channels.length > 0) refundConds.push(inArray(orders.serviceType, ctx.channels));

    const refundRows = db
      .select({
        amount: orderRefunds.amount,
        createdAt: orderRefunds.createdAt,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        voidedById: orders.voidedById,
      })
      .from(orderRefunds)
      .innerJoin(orders, eq(orderRefunds.orderId, orders.id))
      .where(and(...refundConds))
      .all()
      .filter(
        (r) =>
          matchesOrderStaff(r, ctx.staffIds) &&
          matchesDaypart(r.createdAt, ctx.dayparts),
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
        businessDate: orders.businessDate,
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
        (v) =>
          matchesOrderStaff(v, ctx.staffIds) &&
          matchesDaypart(v.closedAt ?? v.updatedAt, ctx.dayparts),
      );

    const closedConds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) closedConds.push(inArray(orders.serviceType, ctx.channels));

    const closedRows = db
      .select({
        businessDate: orders.businessDate,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
      })
      .from(orders)
      .where(and(...closedConds))
      .all()
      .filter(
        (c) =>
          matchesOrderStaff(c, ctx.staffIds) &&
          matchesDaypart(c.closedAt ?? c.openedAt, ctx.dayparts),
      );

    const perBucket = buckets.map((b) => {
      let refunds = 0;
      let refundCount = 0;
      for (const r of refundRows) {
        const bdate = getBusinessDate(r.createdAt, ctx.dayClosesAt, TIME_ZONE);
        if (bdate >= b.from && bdate <= b.to) {
          refunds += r.amount;
          refundCount += 1;
        }
      }
      let voids = 0;
      let voidCount = 0;
      for (const v of voidRows) {
        if (v.businessDate >= b.from && v.businessDate <= b.to) {
          voids += v.total > 0 ? v.total : v.subtotal;
          voidCount += 1;
        }
      }
      let netBase = 0;
      for (const c of closedRows) {
        if (c.businessDate >= b.from && c.businessDate <= b.to) {
          netBase += c.subtotal - c.discountAmount;
        }
      }
      const net = netBase - refunds;
      return {
        refunds,
        refundCount,
        voids,
        voidCount,
        rate: div(refunds, Math.max(0, net)) * 100,
      };
    });

    const totals = perBucket.reduce(
      (acc, x) => ({
        refunds: acc.refunds + x.refunds,
        refundCount: acc.refundCount + x.refundCount,
        voids: acc.voids + x.voids,
        voidCount: acc.voidCount + x.voidCount,
      }),
      { refunds: 0, refundCount: 0, voids: 0, voidCount: 0 },
    );
    const totalNet =
      closedRows.reduce((s, c) => s + (c.subtotal - c.discountAmount), 0) - totals.refunds;

    return {
      perBucket,
      totals: {
        ...totals,
        rate: div(totals.refunds, Math.max(0, totalNet)) * 100,
      },
    };
  };

  const cur = aggregateWindow(ctx.range, ctx.buckets);
  const prev = ctx.prevRange ? aggregateWindow(ctx.prevRange, ctx.prevBuckets) : null;

  const rows: Row[] = ctx.buckets.map((b, i) => ({
    id: b.key,
    label: b.label,
    sub: b.sub,
    cells: cur.perBucket[i],
    prev: prev ? prev.perBucket[i] : null,
  }));

  return {
    live: true,
    kpis: [
      { id: "refunds", label: "Refunded", value: cur.totals.refunds, prev: prev?.totals.refunds ?? null, fmt: "money", good: "down", metric: "refunds" },
      {
        id: "refundCount",
        label: "Refund count",
        value: cur.totals.refundCount,
        prev: prev?.totals.refundCount ?? null,
        fmt: "count",
        good: "down",
        sub: `${cur.totals.rate.toFixed(2)}% of net sales`,
      },
      { id: "voids", label: "Voided bills", value: cur.totals.voids, prev: prev?.totals.voids ?? null, fmt: "money", good: "down", metric: "voids" },
      { id: "voidCount", label: "Voids", value: cur.totals.voidCount, prev: prev?.totals.voidCount ?? null, fmt: "count", good: "down" },
    ],
    chart: {
      labels: ctx.buckets.map((b) => b.label),
      subs: ctx.buckets.map((b) => b.sub),
      metrics: [
        { key: "refunds", label: "Refunds", fmt: "money" },
        { key: "voids", label: "Voided bills", fmt: "money" },
      ],
      cur: {
        refunds: cur.perBucket.map((x) => x.refunds),
        voids: cur.perBucket.map((x) => x.voids),
      },
      prev: prev
        ? {
            refunds: prev.perBucket.map((x) => x.refunds),
            voids: prev.perBucket.map((x) => x.voids),
          }
        : null,
    },
    firstCol: periodName[ctx.groupBy],
    columns: [
      { key: "refundCount", label: "Refunds", fmt: "count" },
      { key: "refunds", label: "Refunded", fmt: "money", strong: true },
      { key: "rate", label: "% of sales", fmt: "pct", optional: true },
      { key: "voidCount", label: "Voids", fmt: "count" },
      { key: "voids", label: "Voided value", fmt: "money" },
      { key: "dRef", label: "vs before", fmt: "pct", delta: "refunds", deltaGood: "down" },
    ],
    rows,
    total: {
      id: "total",
      label: "Total",
      cells: cur.totals,
      prev: prev ? prev.totals : null,
    },
    note: "Live refunds from order_refunds and voided/cancelled orders from SQLite.",
  };
}

/* ------------------------------------------------------------ stock-levels */

export function buildStockLevelsReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const items = db
    .select({
      id: stockItems.id,
      name: stockItems.name,
      sku: stockItems.sku,
      unit: stockItems.unit,
      baseScale: stockItems.baseScale,
      unitCost: stockItems.unitCost,
      onHandBase: stockItems.onHandBase,
      parLevelBase: stockItems.parLevelBase,
      minLevelBase: stockItems.minLevelBase,
      maxLevelBase: stockItems.maxLevelBase,
      supplierName: suppliers.name,
    })
    .from(stockItems)
    .leftJoin(suppliers, eq(stockItems.supplierId, suppliers.id))
    .where(and(eq(stockItems.branchId, ctx.branchId), eq(stockItems.track, 1)))
    .all();

  const weekAgoMs = Date.now() - 7 * DAY_MS;
  const moveRows = db
    .select({
      stockItemId: stockMovements.stockItemId,
      qtyDeltaBase: stockMovements.qtyDeltaBase,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.branchId, ctx.branchId),
        eq(stockMovements.kind, "sale_deduct"),
        gte(stockMovements.createdAt, weekAgoMs),
      ),
    )
    .all();

  const used7dByItem = new Map<string, number>();
  for (const m of moveRows) {
    used7dByItem.set(m.stockItemId, (used7dByItem.get(m.stockItemId) ?? 0) + Math.abs(m.qtyDeltaBase));
  }

  let totalValue = 0;
  let lowCount = 0;
  let outCount = 0;
  let reorderValue = 0;
  const outNames: string[] = [];

  const rows: Row[] = items
    .map((item) => {
      const avgDailyBase = (used7dByItem.get(item.id) ?? 0) / 7;
      const onHandDisplay = fromBaseUnits(item.onHandBase, item.baseScale);
      const value = Math.round(Math.max(0, onHandDisplay) * item.unitCost);
      totalValue += value;

      const reorderThresholdBase = item.minLevelBase > 0 ? item.minLevelBase : Math.round(avgDailyBase * 2);
      const isOut = item.onHandBase <= 0;
      const isLow = !isOut && reorderThresholdBase > 0 && item.onHandBase < reorderThresholdBase;
      const isOver = item.maxLevelBase > 0 && item.onHandBase > item.maxLevelBase;
      const status = isOut ? "Out of stock" : isLow ? "Low" : isOver ? "Overstock" : "OK";
      const tone: Tone = isOut ? "bad" : isLow ? "warn" : isOver ? "info" : "good";

      if (isOut) {
        outCount += 1;
        outNames.push(item.name.split(" (")[0]);
      } else if (isLow) {
        lowCount += 1;
      }

      const targetParBase = item.parLevelBase > 0 ? item.parLevelBase : reorderThresholdBase;
      const needBase = isOut || isLow ? Math.max(0, targetParBase - item.onHandBase) : 0;
      const needValue = Math.round(fromBaseUnits(needBase, item.baseScale) * item.unitCost);
      reorderValue += needValue;

      const daysLeft = avgDailyBase > 0 ? Math.max(0, Math.round((item.onHandBase / avgDailyBase) * 10) / 10) : 999;

      return {
        id: item.id,
        label: item.name,
        sub: item.supplierName ?? item.sku,
        cells: {
          onHand: formatStockQty(item.onHandBase, item.unit),
          use: avgDailyBase > 0 ? formatStockQty(Math.round(avgDailyBase), item.unit) : "—",
          days: avgDailyBase > 0 ? daysLeft : "—",
          reorder: reorderThresholdBase > 0 ? formatStockQty(reorderThresholdBase, item.unit) : "—",
          order: needBase > 0 ? formatStockQty(needBase, item.unit) : "—",
          value,
          status,
        },
        tones: { status: tone, days: tone },
      };
    })
    .sort((a, b) => {
      const av = typeof a.cells.days === "number" ? a.cells.days : 9999;
      const bv = typeof b.cells.days === "number" ? b.cells.days : 9999;
      return av - bv;
    });

  const chartSlice = rows.slice(0, 12);
  return {
    live: true,
    kpis: [
      { id: "value", label: "Stock value", value: totalValue, fmt: "money", good: "none", sub: `${rows.length} tracked items` },
      { id: "low", label: "Low stock", value: lowCount, fmt: "count", good: "none", sub: "below reorder level" },
      {
        id: "out",
        label: "Out of stock",
        value: outCount,
        fmt: "count",
        good: "none",
        sub: outNames.length ? outNames.slice(0, 4).join(", ") : "nothing has run out",
      },
      { id: "order", label: "To reorder", value: reorderValue, fmt: "money", good: "none", sub: "to bring low items back to par" },
    ],
    chart: {
      labels: chartSlice.map((r) => r.label.split(" (")[0]),
      metrics: [{ key: "value", label: "On-hand value", fmt: "money" }],
      cur: { value: chartSlice.map((r) => Number(r.cells.value)) },
      prev: null,
    },
    firstCol: "Ingredient",
    columns: [
      { key: "onHand", label: "On hand", fmt: "text" },
      { key: "use", label: "Use / day", fmt: "text", optional: true },
      { key: "days", label: "Days left", fmt: "count", strong: true },
      { key: "reorder", label: "Reorder at", fmt: "text", optional: true },
      { key: "order", label: "Order now", fmt: "text", optional: true },
      { key: "value", label: "Value", fmt: "money", optional: true },
      { key: "status", label: "Status", fmt: "text" },
    ],
    rows,
    note: `Live inventory snapshot from stock_items (as of ${ctx.todayBusinessDate}). Daily use averages the last 7 days of sale_deduct ledger movements.`,
  };
}

/* ------------------------------------------------------------ consumption */

export function buildConsumptionReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const aggregateRange = (range: ReportDateRange) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;

    const moves = db
      .select({
        stockItemId: stockMovements.stockItemId,
        qtyDeltaBase: stockMovements.qtyDeltaBase,
        moveUnitCost: stockMovements.unitCost,
        createdAt: stockMovements.createdAt,
        name: stockItems.name,
        unit: stockItems.unit,
        baseScale: stockItems.baseScale,
        itemUnitCost: stockItems.unitCost,
      })
      .from(stockMovements)
      .innerJoin(stockItems, eq(stockMovements.stockItemId, stockItems.id))
      .where(
        and(
          eq(stockMovements.branchId, ctx.branchId),
          eq(stockMovements.kind, "sale_deduct"),
          gte(stockMovements.createdAt, windowStart),
          lte(stockMovements.createdAt, windowEnd),
        ),
      )
      .all();

    const byItem = new Map<
      string,
      { name: string; unit: string; baseScale: number; qtyBase: number; cost: number }
    >();

    for (const m of moves) {
      const bdate = getBusinessDate(m.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (bdate < range.from || bdate > range.to) continue;
      const qtyBase = Math.abs(m.qtyDeltaBase);
      const costPerUnit = m.moveUnitCost > 0 ? m.moveUnitCost : m.itemUnitCost;
      const cost = (qtyBase / m.baseScale) * costPerUnit;
      const existing = byItem.get(m.stockItemId);
      if (existing) {
        existing.qtyBase += qtyBase;
        existing.cost += cost;
      } else {
        byItem.set(m.stockItemId, {
          name: m.name,
          unit: m.unit,
          baseScale: m.baseScale,
          qtyBase,
          cost,
        });
      }
    }
    return byItem;
  };

  const curMap = aggregateRange(ctx.range);
  const prevMap = ctx.prevRange ? aggregateRange(ctx.prevRange) : null;
  const curNet = loadNetSalesForRange(
    db,
    ctx.branchId,
    ctx.range,
    ctx.dayClosesAt,
    ctx.channels,
    ctx.staffIds,
    ctx.dayparts,
  );
  const prevNet = ctx.prevRange
    ? loadNetSalesForRange(
        db,
        ctx.branchId,
        ctx.prevRange,
        ctx.dayClosesAt,
        ctx.channels,
        ctx.staffIds,
        ctx.dayparts,
      )
    : null;

  const rows: Row[] = [...curMap.entries()]
    .map(([id, v]) => {
      const roundedCost = Math.round(v.cost);
      const prevCost = prevMap ? Math.round(prevMap.get(id)?.cost ?? 0) : null;
      return {
        id,
        label: v.name,
        sub: v.unit,
        cells: {
          qty: formatStockQty(v.qtyBase, v.unit),
          perDay: formatStockQty(Math.round(v.qtyBase / Math.max(1, ctx.days)), v.unit),
          cost: roundedCost,
        },
        prev: prevCost !== null ? { cost: prevCost } : null,
      };
    })
    .sort((a, b) => Number(b.cells.cost) - Number(a.cells.cost));

  const totalCost = rows.reduce((s, r) => s + Number(r.cells.cost), 0);
  const prevTotalCost = prevMap
    ? [...prevMap.values()].reduce((s, v) => s + Math.round(v.cost), 0)
    : null;
  const best = bestIndex(rows.map((r) => Number(r.cells.cost)));
  const top = rows[0];

  return {
    live: true,
    kpis: [
      { id: "cost", label: "Ingredients used", value: totalCost, prev: prevTotalCost, fmt: "money", good: "none", metric: "cost" },
      {
        id: "pct",
        label: "Of net sales",
        value: div(totalCost, curNet) * 100,
        prev: prevTotalCost !== null && prevNet !== null ? div(prevTotalCost, prevNet) * 100 : null,
        fmt: "pct",
        good: "down",
        sub: "recipe deduction cost",
      },
      { id: "day", label: "Per day", value: Math.round(div(totalCost, ctx.days)), fmt: "money", good: "none" },
      {
        id: "top",
        label: "Costs the most",
        value: Number(top?.cells.cost ?? 0),
        fmt: "money",
        good: "none",
        sub: top ? `${top.label} · ${top.cells.qty}` : "—",
      },
    ],
    chart: {
      labels: rows.slice(0, 12).map((r) => r.label.split(" (")[0]),
      metrics: [{ key: "cost", label: "Cost used", fmt: "money" }],
      cur: { cost: rows.slice(0, 12).map((r) => Number(r.cells.cost)) },
      prev: prevMap
        ? { cost: rows.slice(0, 12).map((r) => r.prev?.cost ?? 0) }
        : null,
      best: best >= 0 ? Math.min(best, 11) : undefined,
    },
    firstCol: "Ingredient",
    columns: [
      { key: "qty", label: "Used", fmt: "text" },
      { key: "perDay", label: "Per day", fmt: "text", optional: true },
      { key: "cost", label: "Cost", fmt: "money", strong: true },
      { key: "dCost", label: "vs before", fmt: "pct", delta: "cost" },
      { key: "share", label: "Share", fmt: "pct", share: "cost" },
    ],
    rows,
    total: {
      id: "total",
      label: "Total",
      cells: { qty: "", perDay: "", cost: totalCost },
      prev: prevTotalCost !== null ? { cost: prevTotalCost } : null,
    },
    note: "Live recipe consumption from stock_movements (kind = sale_deduct).",
  };
}

/* ------------------------------------------------------------ expenses */

export function buildExpensesReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const aggregateExpenses = (range: ReportDateRange) => {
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

    const byCat = new Map<CatId, { amount: number; count: number }>();
    let total = 0;
    for (const e of expRows) {
      total += e.amount;
      const cur = byCat.get(e.category);
      if (cur) {
        cur.amount += e.amount;
        cur.count += 1;
      } else {
        byCat.set(e.category, { amount: e.amount, count: 1 });
      }
    }
    return { byCat, total };
  };

  const cur = aggregateExpenses(ctx.range);
  const prev = ctx.prevRange ? aggregateExpenses(ctx.prevRange) : null;
  const curNet = loadNetSalesForRange(
    db,
    ctx.branchId,
    ctx.range,
    ctx.dayClosesAt,
    ctx.channels,
    ctx.staffIds,
    ctx.dayparts,
  );
  const prevNet = ctx.prevRange
    ? loadNetSalesForRange(
        db,
        ctx.branchId,
        ctx.prevRange,
        ctx.dayClosesAt,
        ctx.channels,
        ctx.staffIds,
        ctx.dayparts,
      )
    : null;

  const rows: Row[] = [...cur.byCat.entries()]
    .map(([cat, v]) => ({
      id: cat,
      label: EXPENSE_CAT_LABEL[cat] ?? cat,
      sub: `${v.count} entr${v.count === 1 ? "y" : "ies"}`,
      cells: {
        amount: v.amount,
        pct: div(v.amount, curNet) * 100,
        perDay: Math.round(div(v.amount, ctx.days)),
      },
      prev: prev ? { amount: prev.byCat.get(cat)?.amount ?? 0 } : null,
    }))
    .sort((a, b) => Number(b.cells.amount) - Number(a.cells.amount));

  return {
    live: true,
    kpis: [
      { id: "tot", label: "Total expenses", value: cur.total, prev: prev?.total ?? null, fmt: "money", good: "down", metric: "amount" },
      {
        id: "pct",
        label: "Of net sales",
        value: div(cur.total, curNet) * 100,
        prev: prev && prevNet !== null ? div(prev.total, prevNet) * 100 : null,
        fmt: "pct",
        good: "down",
      },
      { id: "day", label: "Per day", value: Math.round(div(cur.total, ctx.days)), fmt: "money", good: "none" },
      {
        id: "top",
        label: "Biggest cost",
        value: Number(rows[0]?.cells.amount ?? 0),
        fmt: "money",
        good: "none",
        sub: rows[0]?.label ?? "—",
      },
    ],
    chart: {
      labels: rows.map((r) => r.label),
      metrics: [{ key: "amount", label: "Spent", fmt: "money" }],
      cur: { amount: rows.map((r) => Number(r.cells.amount)) },
      prev: prev ? { amount: rows.map((r) => r.prev?.amount ?? 0) } : null,
      best: rows.length ? 0 : undefined,
    },
    firstCol: "Category",
    columns: [
      { key: "amount", label: "Spent", fmt: "money", strong: true },
      { key: "pct", label: "Of sales", fmt: "pct" },
      { key: "perDay", label: "Per day", fmt: "money", optional: true },
      { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount", deltaGood: "down" },
      { key: "share", label: "Share", fmt: "pct", share: "amount" },
    ],
    rows,
    total: {
      id: "total",
      label: "Total",
      cells: {
        amount: cur.total,
        pct: div(cur.total, curNet) * 100,
        perDay: Math.round(div(cur.total, ctx.days)),
      },
      prev: prev ? { amount: prev.total } : null,
    },
    note: "Live approved expenses from SQLite (pending and rejected requests excluded).",
  };
}
