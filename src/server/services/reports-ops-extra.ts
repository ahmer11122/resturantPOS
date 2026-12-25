import { and, desc, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import type { ReportResult, Row, Tone } from "@/lib/report-core";
import { formatStockQty } from "@/lib/stock-units";
import type { PosDb } from "@/server/db";
import {
  customers,
  diningTables,
  floorAreas,
  kitchenTickets,
  orderPayments,
  orders,
  purchaseOrders,
  riderSettlements,
  settings,
  staffMembers,
  stockItems,
  stockMovements,
  suppliers,
} from "@/server/db/schema";
import {
  localHourKarachi,
  matchesDaypart,
  matchesOrderStaff,
  type LiveReportCtx,
  type ReportChannel,
  type ReportDateRange,
  type ReportDaypart,
} from "./reports-ops";

const DAY_MS = 86_400_000;
const TIME_ZONE = "Asia/Karachi";
const SQL_CHUNK_SIZE = 400;
const DEFAULT_KDS_TARGET_MINS = 20;

const CHANNEL_LABEL: Record<ReportChannel, string> = {
  "dine-in": "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
  foodpanda: "Foodpanda",
};

const CHANNEL_COLOR: Record<"delivery" | "foodpanda", string> = {
  delivery: "#16a34a",
  foodpanda: "#ec4899",
};

function div(a: number, b: number): number {
  return b ? a / b : 0;
}

function parseUtcDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function daysBetweenDates(older: string, newer: string): number {
  return Math.max(0, Math.round((parseUtcDate(newer) - parseUtcDate(older)) / DAY_MS));
}

function formatShortDate(dateStr: string): string {
  return new Date(parseUtcDate(dateStr)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function formatWhen(epochMs: number, dayClosesAt: string): { label: string; sub: string } {
  const bdate = getBusinessDate(epochMs, dayClosesAt, TIME_ZONE);
  const dateLabel = formatShortDate(bdate);
  const timeLabel = new Date(epochMs).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
  return { label: dateLabel, sub: timeLabel };
}

function formatPkr(amount: number): string {
  const sign = amount < 0 ? "−" : "";
  return `${sign}Rs ${Math.abs(Math.round(amount)).toLocaleString("en-PK")}`;
}

function chunkArray<T>(items: readonly T[], size = SQL_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function safeJsonObject(raw: string | null | undefined): Record<string, unknown> {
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

function safeJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function matchesActorStaff(actorId: string | null, staffIds?: readonly string[]): boolean {
  if (!staffIds || staffIds.length === 0) return true;
  return Boolean(actorId && staffIds.includes(actorId));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function loadStaffNames(db: PosDb, ids: Array<string | null | undefined>): Map<string, string> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const map = new Map<string, string>();
  for (const chunk of chunkArray(unique)) {
    const rows = db
      .select({ id: staffMembers.id, name: staffMembers.name })
      .from(staffMembers)
      .where(inArray(staffMembers.id, chunk))
      .all();
    for (const r of rows) map.set(r.id, r.name);
  }
  return map;
}

function loadKdsTargetMinutes(db: PosDb, branchId: string): number {
  const row = db
    .select({ prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = safeJsonObject(row?.prefsJson);
  const raw = prefs.kdsTarget;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw);
  }
  return DEFAULT_KDS_TARGET_MINS;
}

function loadSaleDeductCostForRange(
  db: PosDb,
  branchId: string,
  range: ReportDateRange,
  dayClosesAt: string,
  dayparts?: readonly ReportDaypart[],
): number {
  const windowStart = parseUtcDate(range.from) - DAY_MS;
  const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
  const moves = db
    .select({
      qtyDeltaBase: stockMovements.qtyDeltaBase,
      moveUnitCost: stockMovements.unitCost,
      createdAt: stockMovements.createdAt,
      baseScale: stockItems.baseScale,
      itemUnitCost: stockItems.unitCost,
    })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockMovements.stockItemId, stockItems.id))
    .where(
      and(
        eq(stockMovements.branchId, branchId),
        eq(stockMovements.kind, "sale_deduct"),
        gte(stockMovements.createdAt, windowStart),
        lte(stockMovements.createdAt, windowEnd),
      ),
    )
    .all();

  let cost = 0;
  for (const m of moves) {
    const bdate = getBusinessDate(m.createdAt, dayClosesAt, TIME_ZONE);
    if (bdate < range.from || bdate > range.to) continue;
    if (!matchesDaypart(m.createdAt, dayparts)) continue;
    const costPerUnit = m.moveUnitCost > 0 ? m.moveUnitCost : m.itemUnitCost;
    const scale = m.baseScale > 0 ? m.baseScale : 1;
    cost += (Math.abs(m.qtyDeltaBase) / scale) * costPerUnit;
  }
  return Math.round(cost);
}

/* ------------------------------------------------------------ 1. pending-payments */

export function buildPendingPaymentsReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  // (a) Open & parked orders minus any partial payments recorded in order_payments.
  const openConds = [
    eq(orders.branchId, ctx.branchId),
    inArray(orders.status, ["open", "parked"]),
  ];
  if (ctx.channels.length > 0) openConds.push(inArray(orders.serviceType, ctx.channels));

  const openOrders = db
    .select({
      id: orders.id,
      billNo: orders.billNo,
      status: orders.status,
      serviceType: orders.serviceType,
      customerName: orders.customerName,
      tableNo: orders.tableNo,
      total: orders.total,
      businessDate: orders.businessDate,
      openedAt: orders.openedAt,
      cashierId: orders.cashierId,
      serverId: orders.serverId,
    })
    .from(orders)
    .where(and(...openConds))
    .all()
    .filter(
      (o) =>
        matchesOrderStaff(o, ctx.staffIds) &&
        matchesDaypart(o.openedAt, ctx.dayparts),
    );

  const paidByOrder = new Map<string, number>();
  for (const chunk of chunkArray(openOrders.map((o) => o.id))) {
    const payRows = db
      .select({
        orderId: orderPayments.orderId,
        paid: sql<number>`COALESCE(SUM(${orderPayments.amount}), 0)`,
      })
      .from(orderPayments)
      .where(and(eq(orderPayments.branchId, ctx.branchId), inArray(orderPayments.orderId, chunk)))
      .groupBy(orderPayments.orderId)
      .all();
    for (const p of payRows) paidByOrder.set(p.orderId, Number(p.paid ?? 0));
  }

  interface PendingEntry {
    id: string;
    label: string;
    sub: string;
    what: string;
    kind: string;
    bill: string;
    total: number;
    paid: number;
    balance: number;
    status: string;
    age: number;
    tone: Tone;
  }

  const openEntries: PendingEntry[] = [];
  let openBalanceTotal = 0;
  let partialBillCount = 0;

  for (const o of openOrders) {
    const paid = Math.max(0, Math.round(paidByOrder.get(o.id) ?? 0));
    const balance = Math.max(0, o.total - paid);
    if (balance <= 0) continue;

    openBalanceTotal += balance;
    if (paid > 0) partialBillCount += 1;

    const age = daysBetweenDates(o.businessDate, ctx.todayBusinessDate);
    const when = formatWhen(o.openedAt, ctx.dayClosesAt);
    const who =
      o.customerName.trim() ||
      (o.tableNo ? `Table ${o.tableNo}` : `${CHANNEL_LABEL[o.serviceType]} guest`);
    const isPartial = paid > 0;
    const status = isPartial ? "Partly paid" : o.status === "parked" ? "Parked" : "Open";

    openEntries.push({
      id: `order:${o.id}`,
      label: when.label,
      sub: when.sub,
      what: who,
      kind: `${isPartial ? "Partial" : o.status === "parked" ? "Parked" : "Open"} · ${CHANNEL_LABEL[o.serviceType]}`,
      bill: `#${o.billNo}`,
      total: o.total,
      paid,
      balance,
      status,
      age,
      tone: isPartial ? "warn" : "bad",
    });
  }

  // (b) Customer Khata balances (customers.creditBalance > 0) + FIFO aging from Account bills.
  const accountPayments = db
    .select({
      orderId: orders.id,
      billNo: orders.billNo,
      customerId: orders.customerId,
      businessDate: orders.businessDate,
      closedAt: orders.closedAt,
      openedAt: orders.openedAt,
      amount: orderPayments.amount,
    })
    .from(orderPayments)
    .innerJoin(orders, eq(orderPayments.orderId, orders.id))
    .where(
      and(
        eq(orderPayments.branchId, ctx.branchId),
        eq(orderPayments.method, "Account"),
        ne(orders.status, "voided"),
        ne(orders.status, "cancelled"),
      ),
    )
    .orderBy(desc(orders.businessDate), desc(orders.openedAt))
    .all();

  const branchAccountCustomerIds = new Set<string>();
  const accountByCustomer = new Map<
    string,
    Array<{ orderId: string; businessDate: string; billNo: number; amount: number; at: number }>
  >();
  for (const row of accountPayments) {
    if (!row.customerId) continue;
    branchAccountCustomerIds.add(row.customerId);
    const list = accountByCustomer.get(row.customerId) ?? [];
    list.push({
      orderId: row.orderId,
      businessDate: row.businessDate,
      billNo: row.billNo,
      amount: row.amount,
      at: row.closedAt ?? row.openedAt,
    });
    accountByCustomer.set(row.customerId, list);
  }

  const customerConds = [sql`${customers.creditBalance} > 0`];
  const linkedIds = [...branchAccountCustomerIds];
  if (linkedIds.length > 0 && linkedIds.length <= SQL_CHUNK_SIZE) {
    customerConds.push(
      or(eq(customers.homeBranchId, ctx.branchId), inArray(customers.id, linkedIds))!,
    );
  } else {
    customerConds.push(eq(customers.homeBranchId, ctx.branchId));
  }

  const khataCustomerMap = new Map<string, typeof customers.$inferSelect>();
  for (const c of db.select().from(customers).where(and(...customerConds)).all()) {
    khataCustomerMap.set(c.id, c);
  }
  if (linkedIds.length > SQL_CHUNK_SIZE) {
    for (const chunk of chunkArray(linkedIds)) {
      const extra = db
        .select()
        .from(customers)
        .where(and(sql`${customers.creditBalance} > 0`, inArray(customers.id, chunk)))
        .all();
      for (const c of extra) khataCustomerMap.set(c.id, c);
    }
  }

  const khataEntries: PendingEntry[] = [];
  let khataBalanceTotal = 0;

  for (const c of khataCustomerMap.values()) {
    const balance = Math.max(0, c.creditBalance);
    if (balance <= 0) continue;
    khataBalanceTotal += balance;

    // Walk Account bills newest-first to locate the oldest unpaid bill covering current creditBalance.
    const bills = accountByCustomer.get(c.id) ?? [];
    let remaining = balance;
    let oldestDate: string | null = null;
    let oldestBillNo: number | null = null;
    const unpaidOrderIds = new Set<string>();
    let accountTotal = 0;
    for (const b of bills) {
      accountTotal += b.amount;
      if (remaining > 0) {
        oldestDate = b.businessDate;
        oldestBillNo = b.billNo;
        unpaidOrderIds.add(b.orderId);
        remaining -= b.amount;
      }
    }
    const unpaidBillCount = unpaidOrderIds.size;

    const fallbackDate = getBusinessDate(c.createdAt, ctx.dayClosesAt, TIME_ZONE);
    const refDate = oldestDate ?? fallbackDate;
    const age = daysBetweenDates(refDate, ctx.todayBusinessDate);
    const tone: Tone = age >= 30 ? "bad" : age >= 7 ? "warn" : "info";
    const status = age >= 30 ? "Overdue 30d+" : age >= 7 ? "Aging" : "Current";

    khataEntries.push({
      id: `khata:${c.id}`,
      label: formatShortDate(refDate),
      sub: oldestDate
        ? `${unpaidBillCount} unpaid bill${unpaidBillCount === 1 ? "" : "s"}`
        : "Opening balance",
      what: c.name,
      kind: "Customer Khata",
      bill: oldestBillNo !== null ? `Oldest #${oldestBillNo}` : "Account",
      total: accountTotal > balance ? accountTotal : balance,
      paid: accountTotal > balance ? accountTotal - balance : 0,
      balance,
      status,
      age,
      tone,
    });
  }

  const allEntries = [...openEntries, ...khataEntries].sort(
    (a, b) => b.age - a.age || b.balance - a.balance,
  );
  const totalOwed = openBalanceTotal + khataBalanceTotal;
  const maxAge = allEntries.length > 0 ? Math.max(...allEntries.map((e) => e.age)) : 0;

  const rows: Row[] = allEntries.map((e) => ({
    id: e.id,
    label: e.label,
    sub: e.sub,
    cells: {
      what: e.what,
      kind: e.kind,
      bill: e.bill,
      total: e.total,
      paid: e.paid,
      balance: e.balance,
      status: e.status,
      age: e.age,
    },
    tones: { status: e.tone },
  }));

  const filterParts: string[] = [];
  if (ctx.channels.length > 0 || (ctx.staffIds && ctx.staffIds.length > 0) || (ctx.dayparts && ctx.dayparts.length > 0)) {
    filterParts.push("Active filters apply to open/parked orders; Khata reflects whole-customer balances.");
  }

  return {
    live: true,
    kpis: [
      {
        id: "owed",
        label: "Still owed",
        value: totalOwed,
        fmt: "money",
        good: "none",
        sub: `${openEntries.length} open bill${openEntries.length === 1 ? "" : "s"} · ${khataEntries.length} Khata account${khataEntries.length === 1 ? "" : "s"}`,
      },
      {
        id: "open",
        label: "Open / parked bills",
        value: openBalanceTotal,
        fmt: "money",
        good: "none",
        sub: partialBillCount > 0 ? `${partialBillCount} partly paid` : `${openEntries.length} unpaid`,
      },
      {
        id: "khata",
        label: "Customer Khata",
        value: khataBalanceTotal,
        fmt: "money",
        good: "none",
        sub: `${khataEntries.length} customer${khataEntries.length === 1 ? "" : "s"} with balance`,
      },
      {
        id: "oldest",
        label: "Oldest unpaid",
        value: maxAge,
        fmt: "count",
        good: "none",
        sub: allEntries.length === 0 ? "nothing owed" : maxAge === 0 ? "all from today" : "days since oldest bill",
      },
    ],
    firstCol: "Since",
    columns: [
      { key: "what", label: "Customer / Guest", fmt: "text", left: true },
      { key: "kind", label: "Source", fmt: "text", left: true, optional: true },
      { key: "bill", label: "Bill", fmt: "text", left: true, optional: true },
      { key: "total", label: "Bill total", fmt: "money", optional: true },
      { key: "paid", label: "Paid", fmt: "money", muted: true },
      { key: "balance", label: "Balance", fmt: "money", strong: true },
      { key: "status", label: "Status", fmt: "text" },
      { key: "age", label: "Days", fmt: "count", optional: true },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `${rows.length} entries`,
          cells: {
            what: "",
            kind: "",
            bill: "",
            total: allEntries.reduce((s, e) => s + e.total, 0),
            paid: allEntries.reduce((s, e) => s + e.paid, 0),
            balance: totalOwed,
            status: "",
            age: maxAge,
          },
        }
      : undefined,
    note:
      allEntries.length === 0
        ? "No open unpaid bills or outstanding customer Khata balances."
        : `Live receivables as of ${ctx.todayBusinessDate}: open/parked orders minus partial order_payments, plus customer Khata balances aged FIFO against Account bills.${filterParts.length ? ` ${filterParts.join(" ")}` : ""}`,
  };
}

/* ------------------------------------------------------------ 2. purchases */

interface RawPoLine {
  baseScale?: number;
  qtyBase?: number;
  qty?: number;
  receivedQtyBase?: number;
  receivedQty?: number;
  unitCost?: number;
  lineTotal?: number;
}

function computePoAmounts(po: {
  status: "draft" | "ordered" | "partial" | "received" | "cancelled";
  linesJson: string;
  totalAmount: number;
}): { ordered: number; received: number } {
  const lines = safeJsonArray<RawPoLine>(po.linesJson);
  if (lines.length === 0) {
    const ordered = Math.max(0, Math.round(po.totalAmount));
    return { ordered, received: po.status === "received" ? ordered : 0 };
  }

  let orderedSum = 0;
  let receivedSum = 0;

  for (const line of lines) {
    const scale =
      typeof line.baseScale === "number" && Number.isFinite(line.baseScale) && line.baseScale > 0
        ? line.baseScale
        : 1;
    const qtyBase =
      typeof line.qtyBase === "number" && Number.isFinite(line.qtyBase)
        ? Math.max(0, Math.round(line.qtyBase))
        : typeof line.qty === "number" && Number.isFinite(line.qty)
          ? Math.max(0, Math.round(line.qty * scale))
          : 0;
    const unitCost =
      typeof line.unitCost === "number" && Number.isFinite(line.unitCost) ? Math.max(0, line.unitCost) : 0;
    const lineOrdered =
      typeof line.lineTotal === "number" && Number.isFinite(line.lineTotal) && line.lineTotal >= 0
        ? Math.round(line.lineTotal)
        : Math.round((qtyBase / scale) * unitCost);

    let receivedBase: number;
    if (typeof line.receivedQtyBase === "number" && Number.isFinite(line.receivedQtyBase)) {
      receivedBase = Math.max(0, Math.min(qtyBase, Math.round(line.receivedQtyBase)));
    } else if (typeof line.receivedQty === "number" && Number.isFinite(line.receivedQty)) {
      receivedBase = Math.max(0, Math.min(qtyBase, Math.round(line.receivedQty * scale)));
    } else if (po.status === "received") {
      receivedBase = qtyBase;
    } else {
      receivedBase = 0;
    }

    const lineReceived =
      qtyBase > 0
        ? receivedBase >= qtyBase
          ? lineOrdered
          : Math.round(lineOrdered * (receivedBase / qtyBase))
        : po.status === "received"
          ? lineOrdered
          : 0;

    orderedSum += lineOrdered;
    receivedSum += lineReceived;
  }

  return { ordered: orderedSum, received: receivedSum };
}

export function buildPurchasesReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const aggregateRange = (range: ReportDateRange) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
    const poRows = db
      .select({
        id: purchaseOrders.id,
        supplierId: purchaseOrders.supplierId,
        supplierName: suppliers.name,
        creditTermsDays: suppliers.creditTermsDays,
        status: purchaseOrders.status,
        linesJson: purchaseOrders.linesJson,
        totalAmount: purchaseOrders.totalAmount,
        paidAt: purchaseOrders.paidAt,
        createdAt: purchaseOrders.createdAt,
        receivedAt: purchaseOrders.receivedAt,
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
      .where(
        and(
          eq(purchaseOrders.branchId, ctx.branchId),
          gte(purchaseOrders.createdAt, windowStart),
          lte(purchaseOrders.createdAt, windowEnd),
        ),
      )
      .all();

    const bySupplier = new Map<
      string,
      {
        name: string;
        creditTermsDays: number;
        count: number;
        orderedCount: number;
        partialCount: number;
        receivedCount: number;
        ordered: number;
        received: number;
        unpaidCount: number;
        lastDate: string;
      }
    >();

    let draftCount = 0;
    let cancelledCount = 0;

    for (const po of poRows) {
      const bdate = getBusinessDate(po.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (bdate < range.from || bdate > range.to) continue;
      if (!matchesDaypart(po.createdAt, ctx.dayparts)) continue;

      if (po.status === "draft") {
        draftCount += 1;
        continue;
      }
      if (po.status === "cancelled") {
        cancelledCount += 1;
        continue;
      }

      const { ordered, received } = computePoAmounts(po);
      const cur = bySupplier.get(po.supplierId) ?? {
        name: po.supplierName,
        creditTermsDays: po.creditTermsDays,
        count: 0,
        orderedCount: 0,
        partialCount: 0,
        receivedCount: 0,
        ordered: 0,
        received: 0,
        unpaidCount: 0,
        lastDate: bdate,
      };
      cur.count += 1;
      if (po.status === "ordered") cur.orderedCount += 1;
      if (po.status === "partial") cur.partialCount += 1;
      if (po.status === "received") cur.receivedCount += 1;
      cur.ordered += ordered;
      cur.received += received;
      if (po.paidAt === null) cur.unpaidCount += 1;
      if (bdate > cur.lastDate) cur.lastDate = bdate;
      bySupplier.set(po.supplierId, cur);
    }

    return { bySupplier, draftCount, cancelledCount };
  };

  const cur = aggregateRange(ctx.range);
  const prev = ctx.prevRange ? aggregateRange(ctx.prevRange) : null;

  const rows: Row[] = [...cur.bySupplier.entries()]
    .map(([supplierId, s]) => {
      const recvPct = div(s.received, s.ordered) * 100;
      const pending = Math.max(0, s.ordered - s.received);
      const parts: string[] = [];
      if (s.receivedCount > 0) parts.push(`${s.receivedCount} received`);
      if (s.partialCount > 0) parts.push(`${s.partialCount} partial`);
      if (s.orderedCount > 0) parts.push(`${s.orderedCount} open`);
      const tone: Tone =
        s.partialCount > 0 ? "warn" : s.orderedCount > 0 ? "info" : "good";
      return {
        id: supplierId,
        label: s.name,
        sub: s.creditTermsDays > 0 ? `${s.creditTermsDays} days credit` : "cash on delivery",
        cells: {
          pos: s.count,
          status: parts.join(" · "),
          last: formatShortDate(s.lastDate),
          ordered: s.ordered,
          received: s.received,
          pending,
          recvPct,
        },
        prev: prev ? { ordered: prev.bySupplier.get(supplierId)?.ordered ?? 0 } : null,
        tones: {
          status: tone,
          recvPct: (recvPct >= 100 ? "good" : recvPct > 0 ? "warn" : "info") as Tone,
        },
      };
    })
    .sort((a, b) => Number(b.cells.ordered) - Number(a.cells.ordered));

  const totalOrdered = [...cur.bySupplier.values()].reduce((s, x) => s + x.ordered, 0);
  const totalReceived = [...cur.bySupplier.values()].reduce((s, x) => s + x.received, 0);
  const totalPending = Math.max(0, totalOrdered - totalReceived);
  const totalCount = [...cur.bySupplier.values()].reduce((s, x) => s + x.count, 0);
  const totalUnpaid = [...cur.bySupplier.values()].reduce((s, x) => s + x.unpaidCount, 0);
  const totalRecvPct = div(totalReceived, totalOrdered) * 100;

  const prevOrdered = prev
    ? [...prev.bySupplier.values()].reduce((s, x) => s + x.ordered, 0)
    : null;
  const prevReceived = prev
    ? [...prev.bySupplier.values()].reduce((s, x) => s + x.received, 0)
    : null;

  const excludedNotes: string[] = [];
  if (cur.draftCount > 0) excludedNotes.push(`${cur.draftCount} draft`);
  if (cur.cancelledCount > 0) excludedNotes.push(`${cur.cancelledCount} cancelled`);
  const excludedText = excludedNotes.length > 0 ? ` Excludes ${excludedNotes.join(" and ")} PO(s).` : "";

  return {
    live: true,
    kpis: [
      {
        id: "ordered",
        label: "Ordered",
        value: totalOrdered,
        prev: prevOrdered,
        fmt: "money",
        good: "none",
        metric: "ordered",
      },
      {
        id: "received",
        label: "Received",
        value: totalReceived,
        prev: prevReceived,
        fmt: "money",
        good: "none",
        metric: "received",
        sub: totalOrdered > 0 ? `${totalRecvPct.toFixed(1)}% of ordered` : "no active POs",
      },
      {
        id: "pos",
        label: "Purchase orders",
        value: totalCount,
        fmt: "count",
        good: "none",
        sub: `${rows.length} supplier${rows.length === 1 ? "" : "s"}`,
      },
      {
        id: "pending",
        label: "Yet to receive",
        value: totalPending,
        fmt: "money",
        good: "none",
        sub: totalUnpaid > 0 ? `${totalUnpaid} PO${totalUnpaid === 1 ? "" : "s"} unpaid` : "all paid or settled",
      },
    ],
    chart: rows.length
      ? {
          labels: rows.map((r) => r.label),
          metrics: [
            { key: "ordered", label: "Ordered", fmt: "money" },
            { key: "received", label: "Received", fmt: "money" },
          ],
          cur: {
            ordered: rows.map((r) => Number(r.cells.ordered)),
            received: rows.map((r) => Number(r.cells.received)),
          },
          prev: prev
            ? {
                ordered: rows.map((r) => r.prev?.ordered ?? 0),
                received: rows.map((r) => prev.bySupplier.get(r.id)?.received ?? 0),
              }
            : null,
          best: 0,
        }
      : undefined,
    firstCol: "Supplier",
    columns: [
      { key: "pos", label: "POs", fmt: "count" },
      { key: "status", label: "Status", fmt: "text", left: true, optional: true },
      { key: "last", label: "Last PO", fmt: "text", optional: true },
      { key: "ordered", label: "Ordered", fmt: "money", strong: true },
      { key: "received", label: "Received", fmt: "money" },
      { key: "pending", label: "Pending", fmt: "money", optional: true },
      { key: "recvPct", label: "Recv %", fmt: "pct" },
      { key: "dOrd", label: "vs before", fmt: "pct", delta: "ordered" },
      { key: "share", label: "Share", fmt: "pct", share: "ordered" },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: "Total",
          cells: {
            pos: totalCount,
            status: "",
            last: "",
            ordered: totalOrdered,
            received: totalReceived,
            pending: totalPending,
            recvPct: totalRecvPct,
          },
          prev: prevOrdered !== null ? { ordered: prevOrdered } : null,
        }
      : undefined,
    note:
      rows.length === 0
        ? `No ordered, partial, or received purchase orders in this period.${excludedText}`
        : `Live purchase_orders grouped by supplier; received totals reflect partial linesJson receivedQty.${excludedText}`,
  };
}

/* ------------------------------------------------------------ 3. wastage */

export function buildWastageReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const loadWaste = (range: ReportDateRange) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
    return db
      .select({
        id: stockMovements.id,
        stockItemId: stockMovements.stockItemId,
        qtyDeltaBase: stockMovements.qtyDeltaBase,
        moveUnitCost: stockMovements.unitCost,
        reason: stockMovements.reason,
        actorId: stockMovements.actorId,
        createdAt: stockMovements.createdAt,
        itemName: stockItems.name,
        unit: stockItems.unit,
        baseScale: stockItems.baseScale,
        itemUnitCost: stockItems.unitCost,
      })
      .from(stockMovements)
      .innerJoin(stockItems, eq(stockMovements.stockItemId, stockItems.id))
      .where(
        and(
          eq(stockMovements.branchId, ctx.branchId),
          eq(stockMovements.kind, "waste"),
          gte(stockMovements.createdAt, windowStart),
          lte(stockMovements.createdAt, windowEnd),
        ),
      )
      .orderBy(desc(stockMovements.createdAt))
      .all()
      .filter((m) => {
        const bdate = getBusinessDate(m.createdAt, ctx.dayClosesAt, TIME_ZONE);
        return (
          bdate >= range.from &&
          bdate <= range.to &&
          matchesDaypart(m.createdAt, ctx.dayparts) &&
          matchesActorStaff(m.actorId, ctx.staffIds)
        );
      });
  };

  const curMoves = loadWaste(ctx.range);
  const prevMoves = ctx.prevRange ? loadWaste(ctx.prevRange) : null;
  const staffNames = loadStaffNames(
    db,
    curMoves.map((m) => m.actorId),
  );

  const calcValue = (m: (typeof curMoves)[number]) => {
    const unitCost = m.moveUnitCost > 0 ? m.moveUnitCost : m.itemUnitCost;
    const scale = m.baseScale > 0 ? m.baseScale : 1;
    return Math.round((Math.abs(m.qtyDeltaBase) / scale) * unitCost);
  };

  let totalCost = 0;
  const byItem = new Map<string, { name: string; cost: number }>();

  const rows: Row[] = curMoves.map((m) => {
    const unitCost = m.moveUnitCost > 0 ? m.moveUnitCost : m.itemUnitCost;
    const cost = calcValue(m);
    totalCost += cost;
    const prevAgg = byItem.get(m.stockItemId);
    if (prevAgg) prevAgg.cost += cost;
    else byItem.set(m.stockItemId, { name: m.itemName, cost });

    const when = formatWhen(m.createdAt, ctx.dayClosesAt);
    const reason = m.reason.trim() || "Not given";
    return {
      id: m.id,
      label: when.label,
      sub: when.sub,
      cells: {
        reason,
        what: m.itemName,
        qty: formatStockQty(Math.abs(m.qtyDeltaBase), m.unit),
        unitCost,
        by: m.actorId ? (staffNames.get(m.actorId) ?? "Staff") : "—",
        cost,
      },
      tones: {
        reason: (reason.toLowerCase().includes("spoil") || reason.toLowerCase().includes("expir")
          ? "warn"
          : "info") as Tone,
      },
    };
  });

  const prevCost = prevMoves ? prevMoves.reduce((s, m) => s + calcValue(m), 0) : null;
  const prevCount = prevMoves ? prevMoves.length : null;
  const cogs = loadSaleDeductCostForRange(db, ctx.branchId, ctx.range, ctx.dayClosesAt, ctx.dayparts);
  const prevCogs = ctx.prevRange
    ? loadSaleDeductCostForRange(db, ctx.branchId, ctx.prevRange, ctx.dayClosesAt, ctx.dayparts)
    : null;
  const wastePct = div(totalCost, cogs) * 100;
  const top = [...byItem.values()].sort((a, b) => b.cost - a.cost)[0];

  return {
    live: true,
    kpis: [
      {
        id: "cost",
        label: "Wasted",
        value: totalCost,
        prev: prevCost,
        fmt: "money",
        good: "down",
      },
      {
        id: "pct",
        label: "Of ingredients used",
        value: wastePct,
        prev: prevCost !== null && prevCogs !== null ? div(prevCost, prevCogs) * 100 : null,
        fmt: "pct",
        good: "down",
        sub: cogs > 0 ? "vs sale_deduct COGS · target < 3%" : "no recipe deductions in period",
      },
      {
        id: "count",
        label: "Entries",
        value: rows.length,
        prev: prevCount,
        fmt: "count",
        good: "down",
      },
      {
        id: "top",
        label: "Wasted most",
        value: top?.cost ?? 0,
        fmt: "money",
        good: "none",
        sub: top?.name ?? "—",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "reason", label: "Reason", fmt: "text", left: true },
      { key: "what", label: "Ingredient", fmt: "text", left: true },
      { key: "qty", label: "Qty", fmt: "text" },
      { key: "unitCost", label: "Unit cost", fmt: "money", optional: true },
      { key: "by", label: "Logged by", fmt: "text", left: true },
      { key: "cost", label: "Value", fmt: "money", strong: true },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `${rows.length} entries`,
          cells: { reason: "", what: "", qty: "", unitCost: "", by: "", cost: totalCost },
        }
      : undefined,
    note:
      rows.length === 0
        ? "No wastage entries recorded in this period."
        : `Live stock_movements (kind = waste). Waste % compares against ${formatPkr(cogs)} of sale_deduct ingredient cost in the same period.`,
  };
}

/* ------------------------------------------------------------ 4. stock-variance */

export function buildStockVarianceReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const windowStart = parseUtcDate(ctx.range.from) - DAY_MS;
  const windowEnd = parseUtcDate(ctx.range.to) + 2 * DAY_MS;

  const counts = db
    .select({
      id: stockMovements.id,
      rowid: sql<number>`${stockMovements}.rowid`,
      stockItemId: stockMovements.stockItemId,
      qtyDeltaBase: stockMovements.qtyDeltaBase,
      moveUnitCost: stockMovements.unitCost,
      reason: stockMovements.reason,
      actorId: stockMovements.actorId,
      createdAt: stockMovements.createdAt,
      itemName: stockItems.name,
      unit: stockItems.unit,
      baseScale: stockItems.baseScale,
      itemUnitCost: stockItems.unitCost,
    })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockMovements.stockItemId, stockItems.id))
    .where(
      and(
        eq(stockMovements.branchId, ctx.branchId),
        eq(stockMovements.kind, "count_adjust"),
        gte(stockMovements.createdAt, windowStart),
        lte(stockMovements.createdAt, windowEnd),
      ),
    )
    .orderBy(desc(stockMovements.createdAt), desc(sql`${stockMovements}.rowid`))
    .all()
    .filter((c) => {
      const bdate = getBusinessDate(c.createdAt, ctx.dayClosesAt, TIME_ZONE);
      return (
        bdate >= ctx.range.from &&
        bdate <= ctx.range.to &&
        matchesDaypart(c.createdAt, ctx.dayparts) &&
        matchesActorStaff(c.actorId, ctx.staffIds)
      );
    });

  if (counts.length === 0) {
    return {
      live: true,
      kpis: [
        {
          id: "net",
          label: "Net variance",
          value: 0,
          fmt: "money",
          good: "none",
          sub: "No stock counts recorded in this period",
        },
        { id: "short", label: "Counts short", value: 0, fmt: "count", good: "none" },
        { id: "counts", label: "Counts logged", value: 0, fmt: "count", good: "none" },
        { id: "worst", label: "Biggest gap", value: 0, fmt: "money", good: "none", sub: "—" },
      ],
      firstCol: "Ingredient",
      columns: [
        { key: "system", label: "System stock", fmt: "text" },
        { key: "phys", label: "Physical count", fmt: "text" },
        { key: "gap", label: "Difference", fmt: "text", optional: true },
        { key: "pct", label: "Variance %", fmt: "pct" },
        { key: "value", label: "Value", fmt: "money", strong: true },
        { key: "reason", label: "Note", fmt: "text", left: true, optional: true },
      ],
      rows: [],
      note: "No stock counts recorded in this period.",
    };
  }

  const staffNames = loadStaffNames(
    db,
    counts.map((c) => c.actorId),
  );

  const uniqueItems = new Set<string>();
  let netValue = 0;
  let shortCount = 0;
  let missingValue = 0;

  const built = counts.map((c) => {
    uniqueItems.add(c.stockItemId);
    const before = db
      .select({ sumBase: sql<number>`COALESCE(SUM(${stockMovements.qtyDeltaBase}), 0)` })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.stockItemId, c.stockItemId),
          sql`(${stockMovements.createdAt} < ${c.createdAt} OR (${stockMovements.createdAt} = ${c.createdAt} AND rowid < ${c.rowid}))`,
        ),
      )
      .get();

    const systemBase = Number(before?.sumBase ?? 0);
    const countedBase = systemBase + c.qtyDeltaBase;
    const scale = c.baseScale > 0 ? c.baseScale : 1;
    const unitCost = c.moveUnitCost > 0 ? c.moveUnitCost : c.itemUnitCost;
    const value = Math.round((c.qtyDeltaBase / scale) * unitCost);
    const pctVal = systemBase > 0 ? (c.qtyDeltaBase / systemBase) * 100 : null;

    netValue += value;
    if (c.qtyDeltaBase < 0) {
      shortCount += 1;
      missingValue += Math.abs(value);
    }

    const when = formatWhen(c.createdAt, ctx.dayClosesAt);
    const actor = c.actorId ? (staffNames.get(c.actorId) ?? "Staff") : "—";
    const gapPrefix = c.qtyDeltaBase > 0 ? "+" : c.qtyDeltaBase < 0 ? "−" : "";
    const pctTone: Tone =
      pctVal === null
        ? value < 0
          ? "bad"
          : value > 0
            ? "info"
            : "good"
        : pctVal < -3
          ? "bad"
          : pctVal < -1
            ? "warn"
            : "good";

    return {
      id: c.id,
      label: c.itemName,
      sub: `${when.label} · ${when.sub} · ${actor}`,
      value,
      absValue: Math.abs(value),
      row: {
        id: c.id,
        label: c.itemName,
        sub: `${when.label} · ${when.sub} · ${actor}`,
        cells: {
          system: formatStockQty(systemBase, c.unit),
          phys: formatStockQty(countedBase, c.unit),
          gap: `${gapPrefix}${formatStockQty(Math.abs(c.qtyDeltaBase), c.unit)}`,
          pct: pctVal !== null ? pctVal : "—",
          value,
          reason: c.reason.trim() || "—",
        },
        tones: {
          pct: pctTone,
          value: (value < 0 ? "bad" : value > 0 ? "good" : "info") as Tone,
        },
      } as Row,
    };
  });

  built.sort((a, b) => a.value - b.value || b.absValue - a.absValue);
  const worst = [...built].sort((a, b) => b.absValue - a.absValue)[0];
  const chartSlice = [...built].sort((a, b) => b.absValue - a.absValue).slice(0, 12);

  return {
    live: true,
    kpis: [
      {
        id: "net",
        label: "Net variance",
        value: netValue,
        fmt: "money",
        good: "none",
        sub: netValue < 0 ? "net shortage" : netValue > 0 ? "net surplus" : "balanced",
      },
      {
        id: "short",
        label: "Counts short",
        value: shortCount,
        fmt: "count",
        good: "none",
        sub: missingValue > 0 ? `${formatPkr(missingValue)} missing` : "no shortages",
      },
      {
        id: "counts",
        label: "Counts logged",
        value: built.length,
        fmt: "count",
        good: "none",
        sub: `${uniqueItems.size} ingredient${uniqueItems.size === 1 ? "" : "s"}`,
      },
      {
        id: "worst",
        label: "Biggest gap",
        value: worst?.value ?? 0,
        fmt: "money",
        good: "none",
        sub: worst?.label ?? "—",
      },
    ],
    chart: {
      labels: chartSlice.map((x) => x.label.split(" (")[0]),
      metrics: [{ key: "value", label: "Variance (Rs)", fmt: "money" }],
      cur: { value: chartSlice.map((x) => x.value) },
      prev: null,
    },
    firstCol: "Ingredient",
    columns: [
      { key: "system", label: "System stock", fmt: "text" },
      { key: "phys", label: "Physical count", fmt: "text" },
      { key: "gap", label: "Difference", fmt: "text", optional: true },
      { key: "pct", label: "Variance %", fmt: "pct" },
      { key: "value", label: "Value", fmt: "money", strong: true },
      { key: "reason", label: "Note", fmt: "text", left: true, optional: true },
    ],
    rows: built.map((b) => b.row),
    total: {
      id: "total",
      label: `${built.length} counts`,
      cells: { system: "", phys: "", gap: "", pct: "", value: netValue, reason: "" },
    },
    note: "Live stock_movements (kind = count_adjust). System stock is reconstructed from the ledger balance immediately prior to each count.",
  };
}

/* ------------------------------------------------------------ 5. table-turnover */

export function buildTableTurnoverReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const dineIncluded = ctx.channels.length === 0 || ctx.channels.includes("dine-in");
  if (!dineIncluded) {
    return {
      live: true,
      kpis: [
        { id: "turns", label: "Turns / table / day", value: 0, fmt: "count", good: "none" },
        { id: "mins", label: "Avg seated time", value: 0, fmt: "mins", good: "none" },
        { id: "covers", label: "Covers served", value: 0, fmt: "count", good: "none" },
        { id: "sales", label: "Dine-in net sales", value: 0, fmt: "money", good: "none" },
      ],
      firstCol: "Table",
      columns: [
        { key: "area", label: "Area", fmt: "text", left: true },
        { key: "orders", label: "Orders", fmt: "count" },
        { key: "turns", label: "Turns / day", fmt: "count" },
        { key: "guests", label: "Covers", fmt: "count" },
        { key: "mins", label: "Avg seated", fmt: "mins" },
        { key: "sales", label: "Net sales", fmt: "money", strong: true },
        { key: "share", label: "Share", fmt: "pct", share: "sales" },
      ],
      rows: [],
      note: "Table turnover applies to dine-in orders only; dine-in is excluded by the active channel filter.",
    };
  }

  const floorTableCount =
    db
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(diningTables)
      .where(eq(diningTables.branchId, ctx.branchId))
      .get()?.cnt ?? 0;

  const loadDineIn = (range: ReportDateRange) =>
    db
      .select({
        id: orders.id,
        tableId: orders.tableId,
        tableNo: orders.tableNo,
        guests: orders.guests,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        openedAt: orders.openedAt,
        closedAt: orders.closedAt,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        dtTableNo: diningTables.tableNo,
        dtSeats: diningTables.seats,
        areaName: floorAreas.name,
      })
      .from(orders)
      .leftJoin(diningTables, eq(orders.tableId, diningTables.id))
      .leftJoin(floorAreas, eq(diningTables.areaId, floorAreas.id))
      .where(
        and(
          eq(orders.branchId, ctx.branchId),
          eq(orders.serviceType, "dine-in"),
          eq(orders.status, "closed"),
          gte(orders.businessDate, range.from),
          lte(orders.businessDate, range.to),
        ),
      )
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );

  const curOrders = loadDineIn(ctx.range);
  const prevOrders = ctx.prevRange ? loadDineIn(ctx.prevRange) : null;

  const byTable = new Map<
    string,
    {
      label: string;
      area: string;
      seats: number | null;
      orders: number;
      guests: number;
      sales: number;
      minsSum: number;
      timedCount: number;
    }
  >();

  let totalSales = 0;
  let totalGuests = 0;
  let totalMinsSum = 0;
  let totalTimedCount = 0;

  for (const o of curOrders) {
    const key = o.tableId ?? (o.tableNo ? `label:${o.tableNo}` : "unassigned");
    const label = o.dtTableNo ?? o.tableNo ?? "Unassigned";
    const area = o.areaName ?? "Unassigned";
    const net = o.subtotal - o.discountAmount;
    const guests = Math.max(0, o.guests);
    const hasDuration = o.closedAt !== null && o.closedAt >= o.openedAt;
    const mins = hasDuration ? (o.closedAt! - o.openedAt) / 60_000 : 0;

    totalSales += net;
    totalGuests += guests;
    if (hasDuration) {
      totalMinsSum += mins;
      totalTimedCount += 1;
    }

    const cur = byTable.get(key) ?? {
      label,
      area,
      seats: o.dtSeats ?? null,
      orders: 0,
      guests: 0,
      sales: 0,
      minsSum: 0,
      timedCount: 0,
    };
    cur.orders += 1;
    cur.guests += guests;
    cur.sales += net;
    if (hasDuration) {
      cur.minsSum += mins;
      cur.timedCount += 1;
    }
    byTable.set(key, cur);
  }

  const prevByTableSales = new Map<string, number>();
  let prevSales = 0;
  let prevGuests = 0;
  let prevMinsSum = 0;
  let prevTimedCount = 0;
  if (prevOrders) {
    for (const o of prevOrders) {
      const key = o.tableId ?? (o.tableNo ? `label:${o.tableNo}` : "unassigned");
      const net = o.subtotal - o.discountAmount;
      prevByTableSales.set(key, (prevByTableSales.get(key) ?? 0) + net);
      prevSales += net;
      prevGuests += Math.max(0, o.guests);
      if (o.closedAt !== null && o.closedAt >= o.openedAt) {
        prevMinsSum += (o.closedAt - o.openedAt) / 60_000;
        prevTimedCount += 1;
      }
    }
  }

  const days = Math.max(1, ctx.days);
  const prevDays = Math.max(1, ctx.prevDays);
  const denomTables = Math.max(1, Number(floorTableCount) || byTable.size || 1);
  const turnsPerTableDay = div(curOrders.length, denomTables * days);
  const prevTurnsPerTableDay = prevOrders ? div(prevOrders.length, denomTables * prevDays) : null;
  const avgMins = div(totalMinsSum, totalTimedCount);
  const prevAvgMins = prevOrders && prevTimedCount > 0 ? div(prevMinsSum, prevTimedCount) : null;

  const rows: Row[] = [...byTable.entries()]
    .map(([key, t]) => ({
      id: key,
      label: t.label,
      sub: t.seats ? `${t.seats} seats` : undefined,
      cells: {
        area: t.area,
        orders: t.orders,
        turns: div(t.orders, days),
        guests: t.guests,
        mins: t.timedCount > 0 ? div(t.minsSum, t.timedCount) : "—",
        avg: t.orders > 0 ? Math.round(t.sales / t.orders) : 0,
        sales: t.sales,
      },
      prev: prevOrders ? { sales: prevByTableSales.get(key) ?? 0 } : null,
    }))
    .sort((a, b) => Number(b.cells.sales) - Number(a.cells.sales));

  const chartSlice = rows.slice(0, 12);

  return {
    live: true,
    kpis: [
      {
        id: "turns",
        label: "Turns / table / day",
        value: turnsPerTableDay,
        prev: prevTurnsPerTableDay,
        fmt: "count",
        good: "none",
        sub: `${Number(floorTableCount) || byTable.size} table${(Number(floorTableCount) || byTable.size) === 1 ? "" : "s"} on floor`,
      },
      {
        id: "mins",
        label: "Avg seated time",
        value: avgMins,
        prev: prevAvgMins,
        fmt: "mins",
        good: "none",
        sub: `${totalTimedCount} timed order${totalTimedCount === 1 ? "" : "s"}`,
      },
      {
        id: "covers",
        label: "Covers served",
        value: totalGuests,
        prev: prevOrders ? prevGuests : null,
        fmt: "count",
        good: "none",
        sub: curOrders.length > 0 ? `${div(totalGuests, curOrders.length).toFixed(1)} guests / bill` : "no dine-in bills",
      },
      {
        id: "sales",
        label: "Dine-in net sales",
        value: totalSales,
        prev: prevOrders ? prevSales : null,
        fmt: "money",
        metric: "sales",
      },
    ],
    chart: chartSlice.length
      ? {
          labels: chartSlice.map((r) => r.label),
          metrics: [
            { key: "sales", label: "Net sales", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
            { key: "mins", label: "Avg seated", fmt: "mins" },
          ],
          cur: {
            sales: chartSlice.map((r) => Number(r.cells.sales)),
            orders: chartSlice.map((r) => Number(r.cells.orders)),
            mins: chartSlice.map((r) => (typeof r.cells.mins === "number" ? r.cells.mins : 0)),
          },
          prev: null,
          best: 0,
        }
      : undefined,
    firstCol: "Table",
    columns: [
      { key: "area", label: "Area", fmt: "text", left: true },
      { key: "orders", label: "Orders", fmt: "count" },
      { key: "turns", label: "Turns / day", fmt: "count" },
      { key: "guests", label: "Covers", fmt: "count" },
      { key: "mins", label: "Avg seated", fmt: "mins" },
      { key: "avg", label: "Avg bill", fmt: "money", optional: true },
      { key: "sales", label: "Net sales", fmt: "money", strong: true },
      { key: "dSales", label: "vs before", fmt: "pct", delta: "sales" },
      { key: "share", label: "Share", fmt: "pct", share: "sales" },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `${rows.length} tables`,
          cells: {
            area: "",
            orders: curOrders.length,
            turns: div(curOrders.length, days),
            guests: totalGuests,
            mins: totalTimedCount > 0 ? avgMins : "—",
            avg: curOrders.length > 0 ? Math.round(totalSales / curOrders.length) : 0,
            sales: totalSales,
          },
          prev: prevOrders ? { sales: prevSales } : null,
        }
      : undefined,
    note:
      rows.length === 0
        ? "No closed dine-in orders recorded in this period."
        : "Live closed dine-in orders joined with dining_tables and floor_areas. Seated time = closedAt − openedAt.",
  };
}

/* ------------------------------------------------------------ 6. ticket-times */

export function buildTicketTimesReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const targetMins = loadKdsTargetMinutes(db, ctx.branchId);

  const loadCompleted = (range: ReportDateRange) => {
    const conds = [
      eq(kitchenTickets.branchId, ctx.branchId),
      eq(kitchenTickets.kind, "kot"),
      sql`${kitchenTickets.readyAt} IS NOT NULL`,
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

    return db
      .select({
        station: kitchenTickets.station,
        startedAt: kitchenTickets.startedAt,
        preparingAt: kitchenTickets.preparingAt,
        readyAt: kitchenTickets.readyAt,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
      })
      .from(kitchenTickets)
      .innerJoin(orders, eq(kitchenTickets.orderId, orders.id))
      .where(and(...conds))
      .all()
      .filter(
        (t) =>
          t.readyAt !== null &&
          t.readyAt >= t.startedAt &&
          matchesOrderStaff(t, ctx.staffIds) &&
          matchesDaypart(t.startedAt, ctx.dayparts),
      )
      .map((t) => ({
        station: t.station,
        mins: (t.readyAt! - t.startedAt) / 60_000,
        hasPrepStamp: t.preparingAt !== null && t.preparingAt >= t.startedAt && t.readyAt! >= t.preparingAt,
      }));
  };

  const curTickets = loadCompleted(ctx.range);
  const prevTickets = ctx.prevRange ? loadCompleted(ctx.prevRange) : null;

  if (curTickets.length === 0) {
    return {
      live: true,
      kpis: [
        {
          id: "tickets",
          label: "Completed tickets",
          value: 0,
          prev: prevTickets ? prevTickets.length : null,
          fmt: "count",
          good: "none",
          sub: "No completed tickets",
        },
        { id: "avg", label: "Avg ticket time", value: 0, fmt: "mins", good: "down", sub: `target ${targetMins} min` },
        { id: "slowest", label: "Slowest ticket", value: 0, fmt: "mins", good: "none", sub: "—" },
        { id: "latePct", label: "Over target", value: 0, fmt: "pct", good: "down", sub: "no completed tickets" },
      ],
      firstCol: "Station",
      columns: [
        { key: "tickets", label: "Tickets", fmt: "count" },
        { key: "avg", label: "Avg time", fmt: "mins", strong: true },
        { key: "median", label: "Median", fmt: "mins" },
        { key: "slowest", label: "Slowest", fmt: "mins", optional: true },
        { key: "late", label: "Over target", fmt: "count" },
        { key: "latePct", label: "Over %", fmt: "pct" },
      ],
      rows: [],
      note: `No completed kitchen tickets (kind = kot with readyAt recorded) in this period. Target threshold: ${targetMins} min.`,
    };
  }

  const byStation = new Map<string, number[]>();
  const allMins: number[] = [];
  let lateTotal = 0;
  let slowestOverall = 0;
  let slowestStation = "";
  let prepStampedCount = 0;

  for (const t of curTickets) {
    const arr = byStation.get(t.station) ?? [];
    arr.push(t.mins);
    byStation.set(t.station, arr);
    allMins.push(t.mins);
    if (t.mins > targetMins) lateTotal += 1;
    if (t.mins >= slowestOverall) {
      slowestOverall = t.mins;
      slowestStation = t.station;
    }
    if (t.hasPrepStamp) prepStampedCount += 1;
  }

  const prevByStation = new Map<string, number[]>();
  let prevLateTotal = 0;
  let prevSum = 0;
  if (prevTickets) {
    for (const t of prevTickets) {
      const arr = prevByStation.get(t.station) ?? [];
      arr.push(t.mins);
      prevByStation.set(t.station, arr);
      prevSum += t.mins;
      if (t.mins > targetMins) prevLateTotal += 1;
    }
  }

  const stationOrder = ["Kitchen", "BBQ", "Tandoor", "Bar"];
  const stationKeys = [...byStation.keys()].sort((a, b) => {
    const ai = stationOrder.indexOf(a);
    const bi = stationOrder.indexOf(b);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });

  const rows: Row[] = stationKeys.map((station) => {
    const list = byStation.get(station)!;
    const avg = list.reduce((s, v) => s + v, 0) / list.length;
    const med = median(list);
    const slowest = Math.max(...list);
    const late = list.filter((v) => v > targetMins).length;
    const latePct = div(late, list.length) * 100;
    const pList = prevByStation.get(station);
    const prevAvg = pList && pList.length > 0 ? pList.reduce((s, v) => s + v, 0) / pList.length : null;

    return {
      id: station,
      label: station,
      sub: `target ${targetMins} min`,
      cells: {
        tickets: list.length,
        avg,
        median: med,
        slowest,
        late,
        latePct,
      },
      prev: prevAvg !== null ? { avg: prevAvg, tickets: pList!.length } : null,
      tones: {
        avg: (avg > targetMins ? "bad" : "good") as Tone,
        latePct: (latePct > 15 ? "bad" : latePct > 8 ? "warn" : "good") as Tone,
      },
    };
  });

  const avgOverall = allMins.reduce((s, v) => s + v, 0) / allMins.length;
  const medianOverall = median(allMins);
  const latePctOverall = div(lateTotal, allMins.length) * 100;
  const prevAvgOverall =
    prevTickets && prevTickets.length > 0 ? prevSum / prevTickets.length : null;
  const prevLatePctOverall =
    prevTickets && prevTickets.length > 0 ? div(prevLateTotal, prevTickets.length) * 100 : null;

  return {
    live: true,
    kpis: [
      {
        id: "tickets",
        label: "Completed tickets",
        value: allMins.length,
        prev: prevTickets ? prevTickets.length : null,
        fmt: "count",
        good: "none",
        metric: "tickets",
      },
      {
        id: "avg",
        label: "Avg ticket time",
        value: avgOverall,
        prev: prevAvgOverall,
        fmt: "mins",
        good: "down",
        metric: "avg",
        sub: `median ${medianOverall.toFixed(1)} min · target ${targetMins} min`,
      },
      {
        id: "slowest",
        label: "Slowest ticket",
        value: slowestOverall,
        fmt: "mins",
        good: "none",
        sub: slowestStation,
      },
      {
        id: "latePct",
        label: "Over target",
        value: latePctOverall,
        prev: prevLatePctOverall,
        fmt: "pct",
        good: "down",
        sub: `${lateTotal} of ${allMins.length} > ${targetMins} min`,
      },
    ],
    chart: {
      labels: rows.map((r) => r.label),
      metrics: [
        { key: "avg", label: "Avg minutes", fmt: "mins" },
        { key: "tickets", label: "Tickets", fmt: "count" },
      ],
      cur: {
        avg: rows.map((r) => Number(r.cells.avg)),
        tickets: rows.map((r) => Number(r.cells.tickets)),
      },
      prev: prevTickets
        ? {
            avg: rows.map((r) => r.prev?.avg ?? 0),
            tickets: rows.map((r) => r.prev?.tickets ?? 0),
          }
        : null,
    },
    firstCol: "Station",
    columns: [
      { key: "tickets", label: "Tickets", fmt: "count" },
      { key: "avg", label: "Avg time", fmt: "mins", strong: true },
      { key: "median", label: "Median", fmt: "mins" },
      { key: "slowest", label: "Slowest", fmt: "mins", optional: true },
      { key: "late", label: "Over target", fmt: "count" },
      { key: "latePct", label: "Over %", fmt: "pct" },
      { key: "dAvg", label: "vs before", fmt: "pct", delta: "avg", deltaGood: "down" },
    ],
    rows,
    total: {
      id: "total",
      label: "All stations",
      cells: {
        tickets: allMins.length,
        avg: avgOverall,
        median: medianOverall,
        slowest: slowestOverall,
        late: lateTotal,
        latePct: latePctOverall,
      },
      prev: prevAvgOverall !== null ? { avg: prevAvgOverall } : null,
    },
    note: `Timed from ticket startedAt to readyAt (excluding void_kot). Target = ${targetMins} min (settings.prefs.kdsTarget). ${prepStampedCount} of ${allMins.length} ticket(s) also have persisted preparingAt stamps.`,
  };
}

/* ------------------------------------------------------------ 7. delivery */

export function buildDeliveryReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const allowedChannels: Array<"delivery" | "foodpanda"> =
    ctx.channels.length === 0
      ? ["delivery", "foodpanda"]
      : ctx.channels.filter(
          (ch): ch is "delivery" | "foodpanda" => ch === "delivery" || ch === "foodpanda",
        );

  if (allowedChannels.length === 0) {
    return {
      live: true,
      kpis: [
        { id: "delivered", label: "Delivered", value: 0, fmt: "count", good: "none" },
        { id: "mins", label: "Avg delivery time", value: 0, fmt: "mins", good: "down" },
        { id: "failed", label: "Failed deliveries", value: 0, fmt: "count", good: "down" },
        { id: "codVar", label: "COD variance", value: 0, fmt: "money", good: "none" },
      ],
      firstCol: "Rider / Channel",
      columns: [
        { key: "orders", label: "Delivered", fmt: "count", strong: true },
        { key: "failed", label: "Failed", fmt: "count" },
        { key: "mins", label: "Avg time", fmt: "mins" },
        { key: "codExpected", label: "COD expected", fmt: "money" },
        { key: "codSubmitted", label: "Handed in", fmt: "money" },
        { key: "variance", label: "Variance", fmt: "money" },
        { key: "status", label: "COD status", fmt: "text" },
      ],
      rows: [],
      note: "Delivery and Foodpanda channels are excluded by the active channel filter.",
    };
  }

  const matchesDeliveryStaff = (
    o: { riderId: string | null; cashierId: string | null; serverId: string | null },
    staffIds?: readonly string[],
  ) => {
    if (!staffIds || staffIds.length === 0) return true;
    return Boolean(
      (o.riderId && staffIds.includes(o.riderId)) || matchesOrderStaff(o, staffIds),
    );
  };

  const loadDeliveryOrders = (range: ReportDateRange) =>
    db
      .select({
        id: orders.id,
        serviceType: orders.serviceType,
        status: orders.status,
        dispatchStatus: orders.dispatchStatus,
        riderId: orders.riderId,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        openedAt: orders.openedAt,
        deliveredAt: orders.deliveredAt,
        codExpected: orders.codExpected,
        riderSettlementId: orders.riderSettlementId,
      })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, ctx.branchId),
          inArray(orders.serviceType, allowedChannels),
          gte(orders.businessDate, range.from),
          lte(orders.businessDate, range.to),
        ),
      )
      .all()
      .filter(
        (o) =>
          o.status !== "voided" &&
          matchesDeliveryStaff(o, ctx.staffIds) &&
          matchesDaypart(o.deliveredAt ?? o.openedAt, ctx.dayparts),
      );

  const curOrders = loadDeliveryOrders(ctx.range);
  const prevOrders = ctx.prevRange ? loadDeliveryOrders(ctx.prevRange) : null;

  const settlementRows = db
    .select({
      riderId: riderSettlements.riderId,
      orderCount: riderSettlements.orderCount,
      expectedCash: riderSettlements.expectedCash,
      submittedCash: riderSettlements.submittedCash,
      variance: riderSettlements.variance,
      settledAt: riderSettlements.settledAt,
    })
    .from(riderSettlements)
    .where(
      and(
        eq(riderSettlements.branchId, ctx.branchId),
        gte(riderSettlements.businessDate, ctx.range.from),
        lte(riderSettlements.businessDate, ctx.range.to),
      ),
    )
    .all()
    .filter(
      (s) =>
        matchesActorStaff(s.riderId, ctx.staffIds) &&
        matchesDaypart(s.settledAt, ctx.dayparts),
    );

  // Channel split (Own Delivery vs Foodpanda)
  const channelAgg: Record<
    "delivery" | "foodpanda",
    { orders: number; delivered: number; failed: number; cancelled: number; net: number }
  > = {
    delivery: { orders: 0, delivered: 0, failed: 0, cancelled: 0, net: 0 },
    foodpanda: { orders: 0, delivered: 0, failed: 0, cancelled: 0, net: 0 },
  };
  const prevChannelNet: Record<"delivery" | "foodpanda", number> = {
    delivery: 0,
    foodpanda: 0,
  };
  if (prevOrders) {
    for (const o of prevOrders) {
      if (o.status === "cancelled") continue;
      if (o.serviceType === "delivery" || o.serviceType === "foodpanda") {
        prevChannelNet[o.serviceType] += o.subtotal - o.discountAmount;
      }
    }
  }

  interface RiderAgg {
    key: string;
    label: string;
    sub: string;
    dot?: string;
    delivered: number;
    failed: number;
    minsSum: number;
    timedCount: number;
    settledExpected: number;
    settledSubmitted: number;
    settledVariance: number;
    settledCount: number;
    unsettledExpected: number;
    unsettledCount: number;
  }

  const riderIds = new Set<string>();
  for (const o of curOrders) if (o.riderId) riderIds.add(o.riderId);
  for (const s of settlementRows) riderIds.add(s.riderId);
  const staffNames = loadStaffNames(db, [...riderIds]);

  const bucketMap = new Map<string, RiderAgg>();
  const ensureBucket = (key: string, label: string, sub: string, dot?: string): RiderAgg => {
    let b = bucketMap.get(key);
    if (!b) {
      b = {
        key,
        label,
        sub,
        dot,
        delivered: 0,
        failed: 0,
        minsSum: 0,
        timedCount: 0,
        settledExpected: 0,
        settledSubmitted: 0,
        settledVariance: 0,
        settledCount: 0,
        unsettledExpected: 0,
        unsettledCount: 0,
      };
      bucketMap.set(key, b);
    }
    return b;
  };

  let totalDelivered = 0;
  let totalFailed = 0;
  let totalCancelled = 0;
  let totalMinsSum = 0;
  let totalTimedCount = 0;

  for (const o of curOrders) {
    const ch = o.serviceType === "foodpanda" ? "foodpanda" : "delivery";
    const isCancelled = o.status === "cancelled";
    const isFailed = o.dispatchStatus === "failed";
    const isDelivered =
      !isCancelled &&
      (o.dispatchStatus === "delivered" || (o.status === "closed" && o.dispatchStatus === null));

    channelAgg[ch].orders += 1;
    if (isCancelled) {
      channelAgg[ch].cancelled += 1;
      totalCancelled += 1;
    } else {
      channelAgg[ch].net += o.subtotal - o.discountAmount;
    }
    if (isFailed) {
      channelAgg[ch].failed += 1;
      totalFailed += 1;
    }
    if (isDelivered) {
      channelAgg[ch].delivered += 1;
      totalDelivered += 1;
    }

    const bucket =
      ch === "foodpanda"
        ? ensureBucket("foodpanda", "Foodpanda", "Platform riders", CHANNEL_COLOR.foodpanda)
        : o.riderId
          ? ensureBucket(
              `rider:${o.riderId}`,
              staffNames.get(o.riderId) ?? "Rider",
              "Own rider",
            )
          : ensureBucket("unassigned", "Unassigned delivery", "Own delivery · no rider assigned");

    if (isDelivered) bucket.delivered += 1;
    if (isFailed) bucket.failed += 1;

    if (isDelivered && o.deliveredAt !== null && o.deliveredAt >= o.openedAt) {
      const mins = (o.deliveredAt - o.openedAt) / 60_000;
      bucket.minsSum += mins;
      bucket.timedCount += 1;
      totalMinsSum += mins;
      totalTimedCount += 1;
    }

    if (
      o.dispatchStatus === "delivered" &&
      o.codExpected > 0 &&
      o.riderSettlementId === null &&
      (o.status === "open" || o.status === "parked")
    ) {
      bucket.unsettledExpected += o.codExpected;
      bucket.unsettledCount += 1;
    }
  }

  for (const s of settlementRows) {
    const bucket = ensureBucket(
      `rider:${s.riderId}`,
      staffNames.get(s.riderId) ?? "Rider",
      "Own rider",
    );
    bucket.settledExpected += s.expectedCash;
    bucket.settledSubmitted += s.submittedCash;
    bucket.settledVariance += s.variance;
    bucket.settledCount += 1;
  }

  const aggList = [...bucketMap.values()].sort(
    (a, b) =>
      b.unsettledExpected - a.unsettledExpected ||
      b.delivered - a.delivered ||
      b.settledExpected - a.settledExpected,
  );

  let totalSettledExpected = 0;
  let totalSettledSubmitted = 0;
  let totalSettledVariance = 0;
  let totalUnsettledExpected = 0;
  let totalUnsettledCount = 0;

  const rows: Row[] = aggList.map((b) => {
    const codExpected = b.settledExpected + b.unsettledExpected;
    totalSettledExpected += b.settledExpected;
    totalSettledSubmitted += b.settledSubmitted;
    totalSettledVariance += b.settledVariance;
    totalUnsettledExpected += b.unsettledExpected;
    totalUnsettledCount += b.unsettledCount;

    let codStatus = "Prepaid";
    let statusTone: Tone = "good";
    if (b.key === "foodpanda" && codExpected === 0) {
      codStatus = "Platform";
      statusTone = "info";
    } else if (b.unsettledExpected > 0 && b.settledVariance !== 0) {
      codStatus = `Unsettled · ${b.settledVariance < 0 ? "Short" : "Over"}`;
      statusTone = b.settledVariance < 0 ? "bad" : "warn";
    } else if (b.unsettledExpected > 0) {
      codStatus = `Unsettled (${b.unsettledCount})`;
      statusTone = "warn";
    } else if (b.settledCount > 0) {
      if (b.settledVariance < 0) {
        codStatus = "Short";
        statusTone = "bad";
      } else if (b.settledVariance > 0) {
        codStatus = "Over";
        statusTone = "warn";
      } else {
        codStatus = "Balanced";
        statusTone = "good";
      }
    }

    const varTone: Tone =
      b.settledVariance < 0 ? "bad" : b.settledVariance > 0 ? "warn" : b.unsettledExpected > 0 ? "warn" : "good";

    return {
      id: b.key,
      label: b.label,
      sub:
        b.unsettledExpected > 0
          ? `${b.sub} · ${formatPkr(b.unsettledExpected)} pending handover`
          : b.sub,
      dot: b.dot,
      cells: {
        orders: b.delivered,
        failed: b.failed,
        mins: b.timedCount > 0 ? div(b.minsSum, b.timedCount) : "—",
        codExpected,
        codSubmitted: b.settledSubmitted,
        variance: b.settledVariance,
        status: codStatus,
      },
      tones: {
        failed: (b.failed > 0 ? "bad" : "good") as Tone,
        variance: varTone,
        status: statusTone,
      },
    };
  });

  const totalCodExpected = totalSettledExpected + totalUnsettledExpected;
  const avgMins = div(totalMinsSum, totalTimedCount);

  const prevDelivered = prevOrders
    ? prevOrders.filter(
        (o) =>
          o.status !== "cancelled" &&
          (o.dispatchStatus === "delivered" || (o.status === "closed" && o.dispatchStatus === null)),
      ).length
    : null;
  const prevFailed = prevOrders
    ? prevOrders.filter((o) => o.dispatchStatus === "failed").length
    : null;
  const prevTimed = prevOrders
    ? prevOrders.filter(
        (o) =>
          o.status !== "cancelled" &&
          o.dispatchStatus === "delivered" &&
          o.deliveredAt !== null &&
          o.deliveredAt >= o.openedAt,
      )
    : null;
  const prevAvgMins =
    prevTimed && prevTimed.length > 0
      ? prevTimed.reduce((s, o) => s + (o.deliveredAt! - o.openedAt) / 60_000, 0) / prevTimed.length
      : null;

  const channels = allowedChannels
    .map((ch) => ({
      id: ch,
      label: ch === "delivery" ? "Own delivery" : "Foodpanda",
      color: CHANNEL_COLOR[ch],
      net: channelAgg[ch].net,
      orders: channelAgg[ch].orders,
      prevNet: prevOrders ? prevChannelNet[ch] : null,
    }))
    .filter((c) => c.orders > 0 || c.net > 0);

  const totalOrderCount = channelAgg.delivery.orders + channelAgg.foodpanda.orders;

  return {
    live: true,
    channels,
    kpis: [
      {
        id: "delivered",
        label: "Delivered",
        value: totalDelivered,
        prev: prevDelivered,
        fmt: "count",
        good: "none",
        sub: `${channelAgg.delivery.delivered} own · ${channelAgg.foodpanda.delivered} Foodpanda`,
      },
      {
        id: "mins",
        label: "Avg delivery time",
        value: avgMins,
        prev: prevAvgMins,
        fmt: "mins",
        good: "down",
        sub:
          totalTimedCount > 0
            ? `${totalTimedCount} order${totalTimedCount === 1 ? "" : "s"} with deliveredAt`
            : "no deliveredAt timestamps",
      },
      {
        id: "failed",
        label: "Failed deliveries",
        value: totalFailed,
        prev: prevFailed,
        fmt: "count",
        good: "down",
        sub:
          totalCancelled > 0
            ? `${totalCancelled} cancelled separately`
            : `${(div(totalFailed, totalOrderCount) * 100).toFixed(1)}% of orders`,
      },
      {
        id: "codVar",
        label: "COD variance",
        value: totalSettledVariance,
        fmt: "money",
        good: "none",
        sub:
          totalUnsettledExpected > 0
            ? `${formatPkr(totalUnsettledExpected)} unsettled (${totalUnsettledCount})`
            : totalSettledExpected > 0
              ? `expected ${formatPkr(totalSettledExpected)} · in ${formatPkr(totalSettledSubmitted)}`
              : "no COD orders",
      },
    ],
    chart: rows.length
      ? {
          labels: rows.map((r) => r.label.split(" ")[0]),
          metrics: [
            { key: "orders", label: "Delivered", fmt: "count" },
            { key: "codExpected", label: "COD expected", fmt: "money" },
            { key: "codSubmitted", label: "Handed in", fmt: "money" },
          ],
          cur: {
            orders: rows.map((r) => Number(r.cells.orders)),
            codExpected: rows.map((r) => Number(r.cells.codExpected)),
            codSubmitted: rows.map((r) => Number(r.cells.codSubmitted)),
          },
          prev: null,
          best: rows.length > 0 ? 0 : undefined,
        }
      : undefined,
    firstCol: "Rider / Channel",
    columns: [
      { key: "orders", label: "Delivered", fmt: "count", strong: true },
      { key: "failed", label: "Failed", fmt: "count" },
      { key: "mins", label: "Avg time", fmt: "mins" },
      { key: "codExpected", label: "COD expected", fmt: "money" },
      { key: "codSubmitted", label: "Handed in", fmt: "money" },
      { key: "variance", label: "Variance", fmt: "money" },
      { key: "status", label: "COD status", fmt: "text" },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: "All deliveries",
          cells: {
            orders: totalDelivered,
            failed: totalFailed,
            mins: totalTimedCount > 0 ? avgMins : "—",
            codExpected: totalCodExpected,
            codSubmitted: totalSettledSubmitted,
            variance: totalSettledVariance,
            status:
              totalUnsettledExpected > 0
                ? `${totalUnsettledCount} unsettled`
                : totalSettledVariance === 0
                  ? "Balanced"
                  : totalSettledVariance < 0
                    ? "Short"
                    : "Over",
          },
          tones: {
            variance: (totalSettledVariance < 0 ? "bad" : totalSettledVariance > 0 ? "warn" : "good") as Tone,
          },
        }
      : undefined,
    note:
      rows.length === 0
        ? "No delivery orders or rider settlements recorded in this period."
        : "Delivery time = deliveredAt − openedAt (only orders with deliveredAt). COD variance compares settled rider_settlements (submittedCash − expectedCash); unsettled delivered COD orders are flagged separately.",
  };
}

/* ------------------------------------------------------------ 8. tips-service */

export function buildTipsServiceReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const loadTipsOrders = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
      or(sql`${orders.tipAmount} > 0`, sql`${orders.serviceCharge} > 0`)!,
    ];
    if (ctx.channels.length > 0) conds.push(inArray(orders.serviceType, ctx.channels));

    return db
      .select({
        businessDate: orders.businessDate,
        closedAt: orders.closedAt,
        openedAt: orders.openedAt,
        serverId: orders.serverId,
        cashierId: orders.cashierId,
        tipAmount: orders.tipAmount,
        serviceCharge: orders.serviceCharge,
      })
      .from(orders)
      .where(and(...conds))
      .all()
      .filter(
        (o) =>
          matchesOrderStaff(o, ctx.staffIds) &&
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );
  };

  const curOrders = loadTipsOrders(ctx.range);
  const prevOrders = ctx.prevRange ? loadTipsOrders(ctx.prevRange) : null;

  const staffNames = loadStaffNames(
    db,
    curOrders.map((o) => o.serverId ?? o.cashierId),
  );

  // Period buckets matching ctx.groupBy (hour | day | week | month).
  const matchBucket = (
    o: { businessDate: string; closedAt: number | null; openedAt: number },
    b: { key: string; from: string; to: string },
  ) =>
    ctx.groupBy === "hour"
      ? o.businessDate === b.from && localHourKarachi(o.closedAt ?? o.openedAt) === Number(b.key)
      : o.businessDate >= b.from && o.businessDate <= b.to;

  const staffTotals = new Map<
    string,
    { label: string; tips: number; service: number; both: number; orders: number }
  >();
  let totalTips = 0;
  let totalService = 0;
  let tippedCount = 0;
  let serviceCount = 0;

  for (const o of curOrders) {
    totalTips += o.tipAmount;
    totalService += o.serviceCharge;
    if (o.tipAmount > 0) tippedCount += 1;
    if (o.serviceCharge > 0) serviceCount += 1;

    const staffId = o.serverId ?? o.cashierId;
    const key = staffId ?? "unassigned";
    const label = staffId ? (staffNames.get(staffId) ?? "Staff") : "Unassigned";
    const cur = staffTotals.get(key) ?? { label, tips: 0, service: 0, both: 0, orders: 0 };
    cur.tips += o.tipAmount;
    cur.service += o.serviceCharge;
    cur.both += o.tipAmount + o.serviceCharge;
    cur.orders += 1;
    staffTotals.set(key, cur);
  }

  const totalBoth = totalTips + totalService;
  const staffRanked = [...staffTotals.values()].sort((a, b) => b.both - a.both || b.tips - a.tips);
  const topStaff = staffRanked[0];

  const prevTipsTotal = prevOrders ? prevOrders.reduce((s, o) => s + o.tipAmount, 0) : null;
  const prevServiceTotal = prevOrders ? prevOrders.reduce((s, o) => s + o.serviceCharge, 0) : null;
  const prevBothTotal =
    prevTipsTotal !== null && prevServiceTotal !== null ? prevTipsTotal + prevServiceTotal : null;

  const perBucket = ctx.buckets.map((b) => {
    let bills = 0;
    let tips = 0;
    let service = 0;
    const bucketStaff = new Map<string, number>();

    for (const o of curOrders) {
      if (!matchBucket(o, b)) continue;
      bills += 1;
      tips += o.tipAmount;
      service += o.serviceCharge;
      const staffId = o.serverId ?? o.cashierId;
      const label = staffId ? (staffNames.get(staffId) ?? "Staff") : "Unassigned";
      bucketStaff.set(label, (bucketStaff.get(label) ?? 0) + o.tipAmount + o.serviceCharge);
    }

    const topInBucket = [...bucketStaff.entries()].sort((a, z) => z[1] - a[1])[0];
    return {
      orders: bills,
      tips,
      service,
      both: tips + service,
      topStaff: topInBucket ? topInBucket[0] : "—",
    };
  });

  const prevPerBucket =
    prevOrders && ctx.prevBuckets.length > 0
      ? ctx.prevBuckets.map((b) => {
          let tips = 0;
          let service = 0;
          for (const o of prevOrders) {
            if (!matchBucket(o, b)) continue;
            tips += o.tipAmount;
            service += o.serviceCharge;
          }
          return { tips, service, both: tips + service };
        })
      : null;

  const hasData = curOrders.length > 0;
  const rows: Row[] = hasData
    ? ctx.buckets.map((b, i) => ({
        id: b.key,
        label: b.label,
        sub: b.sub,
        cells: perBucket[i],
        prev: prevPerBucket && prevPerBucket[i] ? prevPerBucket[i] : null,
      }))
    : [];

  const staffSummary = staffRanked
    .slice(0, 8)
    .map(
      (s) =>
        `${s.label}: ${formatPkr(s.both)} (${(div(s.both, totalBoth) * 100).toFixed(1)}%, tips ${formatPkr(s.tips)}, svc ${formatPkr(s.service)})`,
    )
    .join(" · ");

  return {
    live: true,
    kpis: [
      {
        id: "both",
        label: "Tips + service",
        value: totalBoth,
        prev: prevBothTotal,
        fmt: "money",
        good: "none",
        metric: "both",
      },
      {
        id: "tips",
        label: "Tips",
        value: totalTips,
        prev: prevTipsTotal,
        fmt: "money",
        good: "none",
        metric: "tips",
        sub: `${tippedCount} bill${tippedCount === 1 ? "" : "s"} tipped`,
      },
      {
        id: "service",
        label: "Service charge",
        value: totalService,
        prev: prevServiceTotal,
        fmt: "money",
        good: "none",
        metric: "service",
        sub: `${serviceCount} bill${serviceCount === 1 ? "" : "s"} charged`,
      },
      {
        id: "top",
        label: "Top staff",
        value: topStaff?.both ?? 0,
        fmt: "money",
        good: "none",
        sub: topStaff
          ? `${topStaff.label} · ${(div(topStaff.both, totalBoth) * 100).toFixed(1)}% share`
          : "—",
      },
    ],
    chart: hasData
      ? {
          labels: ctx.buckets.map((b) => b.label),
          subs: ctx.buckets.map((b) => b.sub),
          metrics: [
            { key: "both", label: "Tips + service", fmt: "money" },
            { key: "tips", label: "Tips", fmt: "money" },
            { key: "service", label: "Service charge", fmt: "money" },
          ],
          cur: {
            both: perBucket.map((x) => x.both),
            tips: perBucket.map((x) => x.tips),
            service: perBucket.map((x) => x.service),
          },
          prev: prevPerBucket
            ? {
                both: prevPerBucket.map((x) => x.both),
                tips: prevPerBucket.map((x) => x.tips),
                service: prevPerBucket.map((x) => x.service),
              }
            : null,
        }
      : undefined,
    firstCol: ctx.groupBy === "hour" ? "Hour" : ctx.groupBy === "day" ? "Day" : ctx.groupBy === "week" ? "Week" : "Month",
    columns: [
      { key: "orders", label: "Bills", fmt: "count" },
      { key: "tips", label: "Tips", fmt: "money" },
      { key: "service", label: "Service charge", fmt: "money" },
      { key: "both", label: "Total", fmt: "money", strong: true },
      { key: "topStaff", label: "Top staff", fmt: "text", left: true, optional: true },
      { key: "dBoth", label: "vs before", fmt: "pct", delta: "both" },
      { key: "share", label: "Share", fmt: "pct", share: "both" },
    ],
    rows,
    total: hasData
      ? {
          id: "total",
          label: "Total",
          cells: {
            orders: curOrders.length,
            tips: totalTips,
            service: totalService,
            both: totalBoth,
            topStaff: topStaff?.label ?? "—",
          },
          prev: prevBothTotal !== null ? { both: prevBothTotal } : null,
        }
      : undefined,
    note: hasData
      ? `Closed orders with tipAmount > 0 or serviceCharge > 0, attributed to serverId ?? cashierId. Staff share: ${staffSummary}.`
      : "No tips or service charges recorded on closed orders in this period.",
  };
}
