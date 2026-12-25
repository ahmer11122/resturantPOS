import { and, desc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { getBusinessDate } from "@/lib/business-date";
import type { OrderPaymentMethod } from "@/lib/pricing";
import {
  type Col,
  type ReportResult,
  type Row,
  type Tone,
} from "@/lib/report-core";
import type { PosDb } from "@/server/db";
import {
  attendancePunches,
  auditLogs,
  customerCreditPayments,
  customers,
  kitchenTickets,
  loyaltyTransactions,
  orderPayments,
  orderRefunds,
  orders,
  settings,
  staffLeaves,
  staffMembers,
} from "@/server/db/schema";
import {
  matchesDaypart,
  matchesOrderStaff,
  type LiveReportCtx,
  type ReportChannel,
  type ReportDateRange,
} from "./reports-ops";
import { getBranchSecurityConfig } from "./settings";
import {
  computePunchWorkedMins,
  mondayOfBusinessDate,
  OVERTIME_MULTIPLIER,
  ROLE_DISPLAY_NAMES,
  WEEK_OVERTIME_THRESHOLD_MINS,
} from "./staff";

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;
const LATE_GRACE_MS = 5 * MIN_MS;
const TIME_ZONE = "Asia/Karachi";
const SQLITE_IN_CHUNK = 400;
const MAX_ACTIVITY_ROWS = 500;

const CHANNEL_LABEL: Record<ReportChannel, string> = {
  "dine-in": "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
  foodpanda: "Foodpanda",
};

const METHOD_LABEL: Record<OrderPaymentMethod, string> = {
  Cash: "Cash",
  Card: "Card",
  JazzCash: "JazzCash",
  Easypaisa: "Easypaisa",
  Bank: "Bank transfer",
  Account: "Customer credit",
  Foodpanda: "Foodpanda",
  GiftVoucher: "Gift voucher",
};

const ACTION_LABEL: Record<string, string> = {
  order_created: "Order created",
  order_round_sent: "Round sent",
  order_updated: "Order updated",
  order_line_voided: "Line voided",
  order_discount: "Discount applied",
  order_discount_applied: "Discount applied",
  order_paid: "Bill paid",
  order_cancelled: "Order cancelled",
  cancel_order: "Order cancelled",
  bill_voided: "Bill voided",
  bill_refunded: "Bill refunded",
  bill_reprinted: "Bill reprinted",
  shift_opened: "Shift opened",
  DayClose: "Day closed",
  cash_drawer_move: "Drawer move",
  expense_created: "Expense recorded",
  expense_requested: "Expense requested",
  expense_paid: "Expense paid",
  menu_section_created: "Section created",
  menu_section_updated: "Section updated",
  menu_section_deleted: "Section deleted",
  menu_sections_reordered: "Sections reordered",
  menu_item_created: "Menu item created",
  menu_item_updated: "Menu item updated",
  menu_item_deleted: "Menu item deleted",
  menu_bulk_price: "Bulk price change",
  recipe_updated: "Recipe updated",
  settings_updated: "Settings updated",
  branch_updated: "Branch updated",
  attendance_punch: "Clock punch",
  attendance_punch_edited: "Punch edited",
  roster_updated: "Roster updated",
  staff_created: "Staff created",
  staff_updated: "Staff updated",
  staff_deleted: "Staff deleted",
  staff_pin_reset: "PIN reset",
  staff_leave_created: "Leave recorded",
  staff_leave_cancelled: "Leave cancelled",
  staff_advance_issued: "Advance issued",
  payroll_run_created: "Pay run created",
  payroll_paid: "Payroll paid",
  customer_created: "Customer added",
  customer_updated: "Customer updated",
  customer_credit_paid: "Credit payment",
  qr_order_accepted: "QR order accepted",
  qr_order_auto_accepted: "QR auto-accepted",
  qr_order_declined: "QR order declined",
  table_qr_rotated: "Table QR rotated",
  po_created: "PO created",
  po_partially_received: "PO partial receipt",
  po_received: "PO received",
  po_cancelled: "PO cancelled",
  backup_restored: "Backup restored",
};

const SENSITIVE_AUDIT_KINDS = new Set<string>([
  "bill_voided",
  "bill_refunded",
  "order_line_voided",
  "order_cancelled",
  "cancel_order",
  "bill_reprinted",
  "cash_drawer_move",
  "order_discount",
  "order_discount_applied",
  "menu_bulk_price",
  "menu_item_updated",
  "attendance_punch_edited",
  "staff_advance_issued",
  "payroll_paid",
  "table_qr_rotated",
  "backup_restored",
]);

const PRICE_CHANGE_FIELDS = new Set<string>([
  "basePrice",
  "price",
  "variants",
  "priceDelta",
  "oldPrice",
  "newPrice",
]);

/* ------------------------------------------------------------ Shared helpers */

function div(a: number, b: number): number {
  return b ? a / b : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseUtcDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function diffDaysInclusive(fromDate: string, toDate: string): number {
  if (fromDate > toDate) return 0;
  return Math.round((parseUtcDate(toDate) - parseUtcDate(fromDate)) / DAY_MS) + 1;
}

function daysBetween(earlierDate: string, laterDate: string): number {
  return Math.round((parseUtcDate(laterDate) - parseUtcDate(earlierDate)) / DAY_MS);
}

function formatWhen(epochMs: number, dayClosesAt: string): { label: string; sub: string } {
  const bdate = getBusinessDate(epochMs, dayClosesAt, TIME_ZONE);
  const dateLabel = new Date(parseUtcDate(bdate)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const timeLabel = new Date(epochMs).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
  return { label: dateLabel, sub: timeLabel };
}

function chunkArray<T>(items: readonly T[], size = SQLITE_IN_CHUNK): T[][] {
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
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

function rs(n: number): string {
  return `Rs ${Math.round(n).toLocaleString("en-PK")}`;
}

function formatPhone(phone: string, mask: boolean): string {
  const p = phone.trim();
  if (!p) return "—";
  if (!mask) return p;
  if (p.length <= 4) return "••••";
  if (p.length <= 8) return `${p.slice(0, 2)}•••${p.slice(-2)}`;
  return `${p.slice(0, 5)}•••${p.slice(-3)}`;
}

function formatActionLabel(kind: string): string {
  if (ACTION_LABEL[kind]) return ACTION_LABEL[kind];
  const spaced = kind.replace(/[_-]+/g, " ").trim();
  if (!spaced) return "Activity";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function auditKindTone(kind: string): Tone {
  if (
    kind === "bill_voided" ||
    kind === "order_line_voided" ||
    kind === "order_cancelled" ||
    kind === "cancel_order" ||
    kind === "staff_deleted" ||
    kind === "po_cancelled"
  ) {
    return "bad";
  }
  if (
    kind === "bill_refunded" ||
    kind === "cash_drawer_move" ||
    kind === "menu_bulk_price" ||
    kind === "menu_item_updated" ||
    kind === "attendance_punch_edited" ||
    kind === "backup_restored" ||
    kind === "table_qr_rotated" ||
    kind === "staff_pin_reset"
  ) {
    return "warn";
  }
  if (kind === "order_paid" || kind === "shift_opened" || kind === "payroll_paid") {
    return "good";
  }
  return "info";
}

function topCount(items: readonly string[]): [string, number] | null {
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

function matchesStaffId(
  ids: readonly (string | null | undefined)[],
  staffIds?: readonly string[],
): boolean {
  if (!staffIds || staffIds.length === 0) return true;
  return ids.some((id) => Boolean(id) && staffIds.includes(id!));
}

function loadStaffNames(db: PosDb, ids: readonly (string | null | undefined)[]): Map<string, string> {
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

function readBranchPrefs(db: PosDb, branchId: string): {
  paidBreaks: boolean;
  loyaltyEnabled: boolean;
  loyaltyRate: number;
  loyaltyMaxRedeemPct: number;
} {
  const row = db
    .select({ prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = parseJsonObject(row?.prefsJson);
  const rawRate = prefs.loyaltyRate;
  const rawMax = prefs.loyaltyMaxRedeemPct;
  return {
    paidBreaks: prefs.paidBreaks === true,
    loyaltyEnabled: prefs.loyalty === true,
    loyaltyRate:
      typeof rawRate === "number" && Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 1,
    loyaltyMaxRedeemPct:
      typeof rawMax === "number" && Number.isFinite(rawMax)
        ? Math.min(100, Math.max(0, rawMax))
        : 50,
  };
}

function loadNetSalesForRange(
  db: PosDb,
  ctx: LiveReportCtx,
  range: ReportDateRange,
): number {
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
        matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
    );

  const windowStart = parseUtcDate(range.from) - DAY_MS;
  const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
  const refundConds = [
    eq(orderRefunds.branchId, ctx.branchId),
    gte(orderRefunds.createdAt, windowStart),
    lte(orderRefunds.createdAt, windowEnd),
  ];
  if (ctx.channels.length > 0) {
    refundConds.push(inArray(orders.serviceType, ctx.channels));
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
    const bdate = getBusinessDate(r.createdAt, ctx.dayClosesAt, TIME_ZONE);
    if (
      bdate >= range.from &&
      bdate <= range.to &&
      matchesOrderStaff(r, ctx.staffIds) &&
      matchesDaypart(r.createdAt, ctx.dayparts)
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

function loadOrderChannelMap(db: PosDb, branchId: string, orderIds: readonly string[]): Map<string, ReportChannel> {
  const unique = [...new Set(orderIds)];
  const map = new Map<string, ReportChannel>();
  for (const chunk of chunkArray(unique)) {
    const rows = db
      .select({ id: orders.id, serviceType: orders.serviceType })
      .from(orders)
      .where(and(eq(orders.branchId, branchId), inArray(orders.id, chunk)))
      .all();
    for (const r of rows) map.set(r.id, r.serviceType);
  }
  return map;
}

function filterSuffix(parts: readonly string[]): string {
  const clean = parts.filter(Boolean);
  return clean.length ? ` ${clean.join(" ")}` : "";
}

/* ------------------------------------------------------------ 1. attendance */

export function buildAttendanceReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const { paidBreaks } = readBranchPrefs(db, ctx.branchId);
  const nowMs = Date.now();
  const hasStaffFilter = Boolean(ctx.staffIds && ctx.staffIds.length > 0);

  const memberConds = [eq(staffMembers.branchId, ctx.branchId)];
  if (hasStaffFilter) {
    memberConds.push(inArray(staffMembers.id, ctx.staffIds!));
  }
  const members = db
    .select({
      id: staffMembers.id,
      empId: staffMembers.empId,
      name: staffMembers.name,
      role: staffMembers.role,
      hourlyRate: staffMembers.hourlyRate,
      active: staffMembers.active,
      deletedAt: staffMembers.deletedAt,
    })
    .from(staffMembers)
    .where(and(...memberConds))
    .all();

  const aggregateWindow = (range: ReportDateRange) => {
    const punchConds = [
      eq(attendancePunches.branchId, ctx.branchId),
      gte(attendancePunches.businessDate, range.from),
      lte(attendancePunches.businessDate, range.to),
    ];
    if (hasStaffFilter) {
      punchConds.push(inArray(attendancePunches.memberId, ctx.staffIds!));
    }
    const punches = db
      .select()
      .from(attendancePunches)
      .where(and(...punchConds))
      .all();

    const leaveConds = [
      eq(staffLeaves.branchId, ctx.branchId),
      eq(staffLeaves.status, "approved"),
      lte(staffLeaves.fromDate, range.to),
      gte(staffLeaves.toDate, range.from),
    ];
    if (hasStaffFilter) {
      leaveConds.push(inArray(staffLeaves.memberId, ctx.staffIds!));
    }
    const leaves = db
      .select({
        memberId: staffLeaves.memberId,
        fromDate: staffLeaves.fromDate,
        toDate: staffLeaves.toDate,
      })
      .from(staffLeaves)
      .where(and(...leaveConds))
      .all();

    const punchesByMember = new Map<string, typeof punches>();
    for (const p of punches) {
      const bucket = punchesByMember.get(p.memberId);
      if (bucket) bucket.push(p);
      else punchesByMember.set(p.memberId, [p]);
    }

    const leaveDaysByMember = new Map<string, number>();
    for (const lv of leaves) {
      const overlapFrom = lv.fromDate > range.from ? lv.fromDate : range.from;
      const overlapTo = lv.toDate < range.to ? lv.toDate : range.to;
      const days = diffDaysInclusive(overlapFrom, overlapTo);
      if (days > 0) {
        leaveDaysByMember.set(lv.memberId, (leaveDaysByMember.get(lv.memberId) ?? 0) + days);
      }
    }

    let totalScheduled = 0;
    let totalPresent = 0;
    let totalLate = 0;
    let totalLateMins = 0;
    let totalAbsent = 0;
    let totalLeaveDays = 0;
    let totalOpenPunches = 0;
    let totalWorkedMins = 0;
    let totalRegularMins = 0;
    let totalOvertimeMins = 0;
    let totalOvertimePay = 0;
    let totalLaborCost = 0;

    const people: Array<{
      id: string;
      name: string;
      sub: string;
      scheduled: number;
      present: number;
      late: number;
      lateMins: number;
      absent: number;
      leaveDays: number;
      workedMins: number;
      overtimeMins: number;
      overtimePay: number;
      laborCost: number;
    }> = [];

    for (const m of members) {
      const mPunches = punchesByMember.get(m.id) ?? [];
      const mLeaveDays = leaveDaysByMember.get(m.id) ?? 0;

      if ((m.deletedAt !== null || m.active !== 1) && mPunches.length === 0 && mLeaveDays === 0) {
        continue;
      }

      let scheduled = 0;
      let present = 0;
      let late = 0;
      let lateMins = 0;
      let absent = 0;
      let openCount = 0;
      let workedMins = 0;
      const weekMinsMap = new Map<string, number>();

      for (const p of mPunches) {
        const isScheduled =
          (p.scheduledStart !== null && p.status !== "off" && p.status !== "leave") ||
          p.status === "scheduled";
        if (isScheduled) scheduled += 1;

        if (p.clockIn !== null) {
          present += 1;
          if (p.scheduledStart !== null && p.clockIn > p.scheduledStart + LATE_GRACE_MS) {
            late += 1;
            lateMins += Math.round((p.clockIn - p.scheduledStart) / MIN_MS);
          }
          if (p.clockOut !== null) {
            const mins = computePunchWorkedMins(p, { nowMs, paidBreaks });
            workedMins += mins;
            const wk = mondayOfBusinessDate(p.businessDate);
            weekMinsMap.set(wk, (weekMinsMap.get(wk) ?? 0) + mins);
          } else {
            openCount += 1;
          }
        } else if (p.status === "scheduled" && p.businessDate < ctx.todayBusinessDate) {
          absent += 1;
        }
      }

      let regularMins = 0;
      let overtimeMins = 0;
      for (const wkMins of weekMinsMap.values()) {
        regularMins += Math.min(wkMins, WEEK_OVERTIME_THRESHOLD_MINS);
        overtimeMins += Math.max(0, wkMins - WEEK_OVERTIME_THRESHOLD_MINS);
      }

      const regularPay = Math.round((regularMins / 60) * m.hourlyRate);
      const overtimePay = Math.round((overtimeMins / 60) * m.hourlyRate * OVERTIME_MULTIPLIER);
      const laborCost = regularPay + overtimePay;

      totalScheduled += scheduled;
      totalPresent += present;
      totalLate += late;
      totalLateMins += lateMins;
      totalAbsent += absent;
      totalLeaveDays += mLeaveDays;
      totalOpenPunches += openCount;
      totalWorkedMins += workedMins;
      totalRegularMins += regularMins;
      totalOvertimeMins += overtimeMins;
      totalOvertimePay += overtimePay;
      totalLaborCost += laborCost;

      people.push({
        id: m.id,
        name: m.name,
        sub: `${ROLE_DISPLAY_NAMES[m.role]} · ${m.empId}${m.hourlyRate > 0 ? ` · ${rs(m.hourlyRate)}/h` : ""}`,
        scheduled,
        present,
        late,
        lateMins,
        absent,
        leaveDays: mLeaveDays,
        workedMins,
        overtimeMins,
        overtimePay,
        laborCost,
      });
    }

    people.sort(
      (a, b) => b.laborCost - a.laborCost || b.workedMins - a.workedMins || a.name.localeCompare(b.name),
    );

    const netSales = loadNetSalesForRange(db, ctx, range);
    const totalHours = totalWorkedMins / 60;
    const laborCostPct = netSales > 0 ? div(totalLaborCost, netSales) * 100 : 0;
    const salesPerLaborHour = totalWorkedMins > 0 ? Math.round(netSales / totalHours) : 0;

    return {
      people,
      totals: {
        scheduled: totalScheduled,
        present: totalPresent,
        late: totalLate,
        lateMins: totalLateMins,
        absent: totalAbsent,
        leaveDays: totalLeaveDays,
        openPunches: totalOpenPunches,
        workedMins: totalWorkedMins,
        regularMins: totalRegularMins,
        overtimeMins: totalOvertimeMins,
        overtimePay: totalOvertimePay,
        laborCost: totalLaborCost,
        netSales,
        laborCostPct,
        salesPerLaborHour,
      },
    };
  };

  const cur = aggregateWindow(ctx.range);
  const prev = ctx.prevRange ? aggregateWindow(ctx.prevRange) : null;

  const rows: Row[] = cur.people.map((p) => {
    const attendancePct = div(p.present, p.scheduled) * 100;
    const prevPerson = prev?.people.find((x) => x.id === p.id);
    const rateTone: Tone =
      p.scheduled === 0 ? "info" : attendancePct >= 95 ? "good" : attendancePct >= 85 ? "warn" : "bad";
    return {
      id: p.id,
      label: p.name,
      sub: p.sub,
      cells: {
        days: p.scheduled,
        present: p.present,
        late: p.late,
        absent: p.absent,
        leaveDays: p.leaveDays,
        rate: attendancePct,
        hours: round2(p.workedMins / 60),
        overtimeHours: round2(p.overtimeMins / 60),
        overtimePay: p.overtimePay,
        laborCost: p.laborCost,
      },
      prev: prevPerson
        ? {
            hours: round2(prevPerson.workedMins / 60),
            laborCost: prevPerson.laborCost,
          }
        : null,
      tones: {
        rate: rateTone,
        late: (p.late > 2 ? "warn" : "good") as Tone,
        absent: (p.absent > 0 ? "bad" : "good") as Tone,
      },
    };
  });

  const curHours = round2(cur.totals.workedMins / 60);
  const curOtHours = round2(cur.totals.overtimeMins / 60);
  const avgLateMins = Math.round(div(cur.totals.lateMins, cur.totals.late));

  const noteParts = [
    `Live attendance from attendance_punches and approved staff_leaves (${paidBreaks ? "paid breaks included" : "breaks deducted"}).`,
    `Late = clock-in more than 5 minutes after scheduled start; absent = past scheduled shift with no clock-in.`,
    `Overtime = hours above ${WEEK_OVERTIME_THRESHOLD_MINS / 60}h per Monday–Sunday week inside the selected range at ${OVERTIME_MULTIPLIER}x rate.`,
  ];
  if (cur.totals.openPunches > 0) {
    noteParts.push(
      `${cur.totals.openPunches} unclosed open punch${cur.totals.openPunches === 1 ? " is" : "es are"} excluded from paid hours and labor cost.`,
    );
  }
  if (ctx.channels.length > 0 || (ctx.dayparts && ctx.dayparts.length > 0)) {
    noteParts.push("Channel/daypart filters apply to net sales KPIs only; shift hours and labor cost are whole-shift.");
  }

  return {
    live: true,
    kpis: [
      {
        id: "rate",
        label: "Attendance",
        value: div(cur.totals.present, cur.totals.scheduled) * 100,
        prev: prev ? div(prev.totals.present, prev.totals.scheduled) * 100 : null,
        fmt: "pct",
        good: "up",
        sub: `${cur.totals.present} of ${cur.totals.scheduled} scheduled · ${cur.totals.absent} absent`,
      },
      {
        id: "hours",
        label: "Hours worked",
        value: curHours,
        prev: prev ? round2(prev.totals.workedMins / 60) : null,
        fmt: "count",
        good: "none",
        metric: "hours",
        sub: `${cur.totals.late} late${cur.totals.late ? ` (avg ${avgLateMins}m)` : ""} · ${cur.totals.leaveDays} leave d`,
      },
      {
        id: "labor",
        label: "Labor cost",
        value: cur.totals.laborCost,
        prev: prev?.totals.laborCost ?? null,
        fmt: "money",
        good: "down",
        metric: "laborCost",
        sub: `${curOtHours}h OT (${rs(cur.totals.overtimePay)})`,
      },
      {
        id: "laborPct",
        label: "Labor cost % of sales",
        value: cur.totals.laborCostPct,
        prev: prev && prev.totals.netSales > 0 ? prev.totals.laborCostPct : null,
        fmt: "pct",
        good: "down",
        sub: cur.totals.netSales > 0 ? `${rs(cur.totals.netSales)} net sales` : "no sales in range",
      },
      {
        id: "splh",
        label: "Sales per labor hour",
        value: cur.totals.salesPerLaborHour,
        prev: prev && prev.totals.workedMins > 0 ? prev.totals.salesPerLaborHour : null,
        fmt: "money",
        good: "up",
        sub: cur.totals.workedMins > 0 ? `net sales ÷ ${curHours}h worked` : "no closed punches",
      },
    ],
    chart: rows.length
      ? {
          labels: rows.slice(0, 12).map((r) => r.label.split(" ")[0]),
          metrics: [
            { key: "hours", label: "Hours worked", fmt: "count" },
            { key: "laborCost", label: "Labor cost", fmt: "money" },
            { key: "late", label: "Late arrivals", fmt: "count" },
          ],
          cur: {
            hours: rows.slice(0, 12).map((r) => Number(r.cells.hours)),
            laborCost: rows.slice(0, 12).map((r) => Number(r.cells.laborCost)),
            late: rows.slice(0, 12).map((r) => Number(r.cells.late)),
          },
          prev: prev
            ? {
                hours: rows.slice(0, 12).map((r) => r.prev?.hours ?? 0),
                laborCost: rows.slice(0, 12).map((r) => r.prev?.laborCost ?? 0),
                late: rows.slice(0, 12).map(() => 0),
              }
            : null,
          best: 0,
        }
      : undefined,
    firstCol: "Staff member",
    columns: [
      { key: "days", label: "Scheduled", fmt: "count", optional: true },
      { key: "present", label: "Present", fmt: "count" },
      { key: "late", label: "Late", fmt: "count" },
      { key: "absent", label: "Absent", fmt: "count" },
      { key: "leaveDays", label: "Leave days", fmt: "count", optional: true },
      { key: "rate", label: "Attendance", fmt: "pct" },
      { key: "hours", label: "Hours", fmt: "count", strong: true },
      { key: "overtimeHours", label: "OT hrs", fmt: "count", optional: true },
      { key: "overtimePay", label: "OT pay", fmt: "money", optional: true },
      { key: "laborCost", label: "Labor cost", fmt: "money", strong: true },
    ],
    rows,
    total: rows.length
      ? {
          id: "total",
          label: `Total (${rows.length})`,
          cells: {
            days: cur.totals.scheduled,
            present: cur.totals.present,
            late: cur.totals.late,
            absent: cur.totals.absent,
            leaveDays: cur.totals.leaveDays,
            rate: div(cur.totals.present, cur.totals.scheduled) * 100,
            hours: curHours,
            overtimeHours: curOtHours,
            overtimePay: cur.totals.overtimePay,
            laborCost: cur.totals.laborCost,
          },
          prev: prev
            ? {
                hours: round2(prev.totals.workedMins / 60),
                laborCost: prev.totals.laborCost,
              }
            : null,
        }
      : undefined,
    note: noteParts.join(" "),
  };
}

/* ------------------------------------------------------------ 2. reprint-price */

type MenuItemEditClassification = "confirmed_price" | "unverified_edit" | "non_price";

function classifyMenuItemUpdate(
  metaRaw: string,
  summary: string,
): MenuItemEditClassification {
  const meta = parseJsonObject(metaRaw);
  if (meta.priceChanged === true) return "confirmed_price";
  if (meta.priceChanged === false) return "non_price";

  const oldPrice = meta.oldPrice ?? meta.prevBasePrice;
  const newPrice = meta.newPrice ?? meta.basePrice ?? meta.price;
  if (
    typeof oldPrice === "number" &&
    typeof newPrice === "number" &&
    Number.isFinite(oldPrice) &&
    Number.isFinite(newPrice)
  ) {
    return oldPrice !== newPrice ? "confirmed_price" : "non_price";
  }

  if (Array.isArray(meta.changedFields) && meta.changedFields.length > 0) {
    const hasPriceKey = meta.changedFields.some(
      (f) => typeof f === "string" && PRICE_CHANGE_FIELDS.has(f),
    );
    return hasPriceKey ? "confirmed_price" : "non_price";
  }

  if (/\bprice\b/i.test(summary)) return "confirmed_price";
  return "unverified_edit";
}

export function buildReprintPriceReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const targetKinds = ["bill_reprinted", "menu_bulk_price", "menu_item_updated"] as const;

  const loadRange = (range: ReportDateRange) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;

    const raw = db
      .select({
        id: auditLogs.id,
        kind: auditLogs.kind,
        entityId: auditLogs.entityId,
        actorId: auditLogs.actorId,
        approvedById: auditLogs.approvedById,
        summary: auditLogs.summary,
        reason: auditLogs.reason,
        amount: auditLogs.amount,
        metaJson: auditLogs.metaJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.branchId, ctx.branchId),
          inArray(auditLogs.kind, [...targetKinds]),
          gte(auditLogs.createdAt, windowStart),
          lte(auditLogs.createdAt, windowEnd),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .all();

    const filtered = raw.filter((row) => {
      const bdate = getBusinessDate(row.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (bdate < range.from || bdate > range.to) return false;
      if (!matchesStaffId([row.actorId, row.approvedById], ctx.staffIds)) return false;
      if (!matchesDaypart(row.createdAt, ctx.dayparts)) return false;
      return true;
    });

    // Optional channel filter applies to bill_reprinted logs linked to orders
    let channelMap: Map<string, ReportChannel> | null = null;
    if (ctx.channels.length > 0) {
      const reprintOrderIds = filtered
        .filter((r) => r.kind === "bill_reprinted" && r.entityId)
        .map((r) => r.entityId!);
      channelMap = loadOrderChannelMap(db, ctx.branchId, reprintOrderIds);
    }

    let reprints = 0;
    let reprintAmount = 0;
    let bulkPriceChanges = 0;
    let confirmedItemPrice = 0;
    let unverifiedItemEdits = 0;
    let excludedNonPriceEdits = 0;

    const kept: Array<{
      row: (typeof filtered)[number];
      labelKind: string;
      tone: Tone;
    }> = [];

    for (const row of filtered) {
      if (row.kind === "bill_reprinted") {
        if (channelMap && row.entityId) {
          const ch = channelMap.get(row.entityId);
          if (ch && !ctx.channels.includes(ch)) continue;
        }
        reprints += 1;
        reprintAmount += row.amount ?? 0;
        kept.push({ row, labelKind: "Bill reprint", tone: "info" });
      } else if (row.kind === "menu_bulk_price") {
        bulkPriceChanges += 1;
        kept.push({ row, labelKind: "Bulk price", tone: "warn" });
      } else if (row.kind === "menu_item_updated") {
        const cls = classifyMenuItemUpdate(row.metaJson, row.summary);
        if (cls === "non_price") {
          excludedNonPriceEdits += 1;
          continue;
        }
        if (cls === "confirmed_price") {
          confirmedItemPrice += 1;
          kept.push({ row, labelKind: "Price edit", tone: "warn" });
        } else {
          unverifiedItemEdits += 1;
          kept.push({ row, labelKind: "Menu edit*", tone: "info" });
        }
      }
    }

    return {
      kept,
      reprints,
      reprintAmount,
      bulkPriceChanges,
      confirmedItemPrice,
      unverifiedItemEdits,
      excludedNonPriceEdits,
    };
  };

  const cur = loadRange(ctx.range);
  const prev = ctx.prevRange ? loadRange(ctx.prevRange) : null;

  const staffNames = loadStaffNames(
    db,
    cur.kept.flatMap((x) => [x.row.actorId, x.row.approvedById]),
  );

  const reprintActors: string[] = [];
  let sumNonNullAmount = 0;
  let hasNumericAmount = false;

  const rows: Row[] = cur.kept.map(({ row, labelKind, tone }) => {
    const w = formatWhen(row.createdAt, ctx.dayClosesAt);
    const actorName = row.actorId ? (staffNames.get(row.actorId) ?? "Staff") : "System";
    const approverName = row.approvedById
      ? (staffNames.get(row.approvedById) ?? "Manager")
      : row.kind === "bill_reprinted"
        ? "Auto"
        : "—";

    if (row.kind === "bill_reprinted") {
      reprintActors.push(actorName);
    }
    if (row.amount !== null) {
      sumNonNullAmount += row.amount;
      hasNumericAmount = true;
    }

    return {
      id: row.id,
      label: w.label,
      sub: w.sub,
      cells: {
        kind: labelKind,
        detail: row.summary,
        by: actorName,
        approved: approverName,
        reason: row.reason?.trim() || "—",
        amount: row.amount !== null ? row.amount : "",
      },
      tones: {
        kind: tone,
        approved: (row.kind === "bill_reprinted" && !row.approvedById ? "warn" : "good") as Tone,
      },
    };
  });

  const topReprinter = topCount(reprintActors);
  const itemPriceTotal = cur.confirmedItemPrice + cur.unverifiedItemEdits;
  const prevItemPriceTotal = prev ? prev.confirmedItemPrice + prev.unverifiedItemEdits : null;

  const noteParts = [
    "Live audit log entries for bill_reprinted, menu_bulk_price, and menu_item_updated.",
  ];
  if (cur.unverifiedItemEdits > 0) {
    noteParts.push(
      `*${cur.unverifiedItemEdits} menu_item_updated entr${cur.unverifiedItemEdits === 1 ? "y lacks" : "ies lack"} before/after price metadata in audit_logs and cannot be separated into price vs non-price edits.`,
    );
  }
  if (cur.excludedNonPriceEdits > 0) {
    noteParts.push(`${cur.excludedNonPriceEdits} non-price menu item update(s) excluded.`);
  }
  if (ctx.channels.length > 0) {
    noteParts.push("Channel filter applies to bill reprints only; menu price logs are branch-wide.");
  }

  return {
    live: true,
    kpis: [
      {
        id: "reprints",
        label: "Bill reprints",
        value: cur.reprints,
        prev: prev?.reprints ?? null,
        fmt: "count",
        good: "down",
        sub: `${rs(cur.reprintAmount)} of bills`,
      },
      {
        id: "bulk",
        label: "Bulk price changes",
        value: cur.bulkPriceChanges,
        prev: prev?.bulkPriceChanges ?? null,
        fmt: "count",
        good: "down",
        sub: "section-wide % updates",
      },
      {
        id: "itemEdits",
        label: "Item price / menu edits",
        value: itemPriceTotal,
        prev: prevItemPriceTotal,
        fmt: "count",
        good: "none",
        sub:
          cur.unverifiedItemEdits > 0
            ? `${cur.confirmedItemPrice} confirmed · ${cur.unverifiedItemEdits} unverified`
            : `${cur.confirmedItemPrice} confirmed price edits`,
      },
      {
        id: "top",
        label: "Most reprints",
        value: topReprinter?.[1] ?? 0,
        fmt: "count",
        good: "none",
        sub: topReprinter ? topReprinter[0] : "—",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "kind", label: "Type", fmt: "text", left: true },
      { key: "detail", label: "Summary", fmt: "text", left: true },
      { key: "by", label: "By", fmt: "text", left: true },
      { key: "approved", label: "Approved by", fmt: "text", left: true, optional: true },
      { key: "reason", label: "Reason", fmt: "text", left: true, optional: true },
      { key: "amount", label: "Amount", fmt: "money", strong: true },
    ],
    rows,
    total:
      rows.length > 0
        ? {
            id: "total",
            label: `${rows.length} entries`,
            cells: {
              kind: "",
              detail: "",
              by: "",
              approved: "",
              reason: "",
              amount: hasNumericAmount ? sumNonNullAmount : "",
            },
          }
        : undefined,
    note: noteParts.join(" "),
  };
}

/* ------------------------------------------------------------ 3. kot-changes */

interface KotItemJson {
  qty?: number;
  name?: string;
  detail?: string;
  note?: string;
}

export function buildKotChangesReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const loadRange = (range: ReportDateRange) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;

    const ticketConds = [
      eq(kitchenTickets.branchId, ctx.branchId),
      gte(kitchenTickets.startedAt, windowStart),
      lte(kitchenTickets.startedAt, windowEnd),
    ];
    if (ctx.channels.length > 0) {
      ticketConds.push(inArray(orders.serviceType, ctx.channels));
    }

    const tickets = db
      .select({
        id: kitchenTickets.id,
        orderId: kitchenTickets.orderId,
        ticketNo: kitchenTickets.ticketNo,
        kind: kitchenTickets.kind,
        station: kitchenTickets.station,
        sourceLabel: kitchenTickets.sourceLabel,
        serviceType: kitchenTickets.serviceType,
        itemsJson: kitchenTickets.itemsJson,
        startedAt: kitchenTickets.startedAt,
        claimedById: kitchenTickets.claimedById,
        claimedByName: kitchenTickets.claimedByName,
        billNo: orders.billNo,
        cashierId: orders.cashierId,
        serverId: orders.serverId,
        voidedById: orders.voidedById,
      })
      .from(kitchenTickets)
      .innerJoin(orders, eq(kitchenTickets.orderId, orders.id))
      .where(and(...ticketConds))
      .all()
      .filter((t) => {
        const bdate = getBusinessDate(t.startedAt, ctx.dayClosesAt, TIME_ZONE);
        if (bdate < range.from || bdate > range.to) return false;
        if (!matchesDaypart(t.startedAt, ctx.dayparts)) return false;
        if (!matchesStaffId([t.claimedById, t.cashierId, t.serverId, t.voidedById], ctx.staffIds)) {
          return false;
        }
        return true;
      });

    const totalKotTickets = tickets.filter((t) => t.kind === "kot").length;
    const voidKots = tickets.filter((t) => t.kind === "void_kot");

    const auditRaw = db
      .select({
        id: auditLogs.id,
        actorId: auditLogs.actorId,
        approvedById: auditLogs.approvedById,
        summary: auditLogs.summary,
        reason: auditLogs.reason,
        amount: auditLogs.amount,
        metaJson: auditLogs.metaJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.branchId, ctx.branchId),
          eq(auditLogs.kind, "order_line_voided"),
          gte(auditLogs.createdAt, windowStart),
          lte(auditLogs.createdAt, windowEnd),
        ),
      )
      .all()
      .filter((a) => {
        const bdate = getBusinessDate(a.createdAt, ctx.dayClosesAt, TIME_ZONE);
        if (bdate < range.from || bdate > range.to) return false;
        if (!matchesDaypart(a.createdAt, ctx.dayparts)) return false;
        if (!matchesStaffId([a.actorId, a.approvedById], ctx.staffIds)) return false;
        return true;
      });

    let lineVoids = auditRaw;
    if (ctx.channels.length > 0 && auditRaw.length > 0) {
      const orderIds = auditRaw
        .map((a) => {
          const oid = parseJsonObject(a.metaJson).orderId;
          return typeof oid === "string" ? oid : null;
        })
        .filter((x): x is string => Boolean(x));
      const chMap = loadOrderChannelMap(db, ctx.branchId, orderIds);
      lineVoids = auditRaw.filter((a) => {
        const oid = parseJsonObject(a.metaJson).orderId;
        if (typeof oid !== "string") return false;
        const ch = chMap.get(oid);
        return ch ? ctx.channels.includes(ch) : false;
      });
    }

    const voidValue = lineVoids.reduce((s, a) => s + (a.amount ?? 0), 0);
    const pctChanged = div(voidKots.length, totalKotTickets) * 100;

    return {
      totalKotTickets,
      voidKots,
      lineVoids,
      voidValue,
      pctChanged,
    };
  };

  const cur = loadRange(ctx.range);
  const prev = ctx.prevRange ? loadRange(ctx.prevRange) : null;

  const staffNames = loadStaffNames(db, [
    ...cur.lineVoids.flatMap((a) => [a.actorId, a.approvedById]),
    ...cur.voidKots.map((t) => t.claimedById ?? t.voidedById ?? t.cashierId ?? t.serverId),
  ]);

  const reasons: string[] = [];
  const combined: Array<{ sortTs: number; row: Row }> = [];

  for (const t of cur.voidKots) {
    const items = parseJsonArray<KotItemJson>(t.itemsJson);
    const itemSummary = items.length
      ? items.map((i) => `${i.qty ?? 1}x ${i.name ?? "Item"}`).join(", ")
      : "Voided ticket";
    const rawNote = items.find((i) => i.note)?.note ?? "";
    const reason = rawNote.replace(/^CANCEL:\s*/i, "").replace(/^CANCEL$/i, "").trim() || "Not given";
    reasons.push(reason);

    const w = formatWhen(t.startedAt, ctx.dayClosesAt);
    const actorId = t.claimedById ?? t.voidedById ?? t.cashierId ?? t.serverId;
    const byName = t.claimedByName ?? (actorId ? (staffNames.get(actorId) ?? "Staff") : "—");

    combined.push({
      sortTs: t.startedAt,
      row: {
        id: `kot:${t.id}`,
        label: w.label,
        sub: w.sub,
        cells: {
          kind: "Void KOT",
          ref: `${t.ticketNo} · ${t.station}`,
          detail: `${itemSummary} (${t.sourceLabel || `Bill #${t.billNo}`})`,
          by: byName,
          approved: "—",
          reason,
          amount: "",
        },
        tones: { kind: "bad" },
      },
    });
  }

  for (const a of cur.lineVoids) {
    const w = formatWhen(a.createdAt, ctx.dayClosesAt);
    const reason = a.reason?.trim() || "Not given";
    reasons.push(reason);
    const actorName = a.actorId ? (staffNames.get(a.actorId) ?? "Staff") : "System";
    const approverName = a.approvedById ? (staffNames.get(a.approvedById) ?? "Manager") : "Auto";

    combined.push({
      sortTs: a.createdAt,
      row: {
        id: `audit:${a.id}`,
        label: w.label,
        sub: w.sub,
        cells: {
          kind: "Line voided",
          ref: a.summary.match(/#\d+/)?.[0] ?? "Order line",
          detail: a.summary,
          by: actorName,
          approved: approverName,
          reason,
          amount: a.amount !== null ? a.amount : "",
        },
        tones: {
          kind: "warn",
          approved: (a.approvedById ? "good" : "warn") as Tone,
        },
      },
    });
  }

  combined.sort((a, b) => b.sortTs - a.sortTs);
  const rows = combined.map((c) => c.row);
  const topReason = topCount(reasons);

  return {
    live: true,
    kpis: [
      {
        id: "voidKots",
        label: "Void KOTs",
        value: cur.voidKots.length,
        prev: prev ? prev.voidKots.length : null,
        fmt: "count",
        good: "down",
        sub: `of ${cur.totalKotTickets} KOT tickets`,
      },
      {
        id: "lineVoids",
        label: "Voided lines",
        value: cur.lineVoids.length,
        prev: prev ? prev.lineVoids.length : null,
        fmt: "count",
        good: "down",
        sub: `${rs(cur.voidValue)} line value`,
      },
      {
        id: "rate",
        label: "% changed",
        value: cur.pctChanged,
        prev: prev ? prev.pctChanged : null,
        fmt: "pct",
        good: "down",
        sub: "void KOTs ÷ total KOTs",
      },
      {
        id: "top",
        label: "Top reason",
        value: topReason?.[1] ?? 0,
        fmt: "count",
        good: "none",
        sub: topReason ? topReason[0] : "—",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "kind", label: "Type", fmt: "text", left: true },
      { key: "ref", label: "Ticket / Bill", fmt: "text", left: true, optional: true },
      { key: "detail", label: "Items / Summary", fmt: "text", left: true },
      { key: "by", label: "By", fmt: "text", left: true },
      { key: "approved", label: "Approved by", fmt: "text", left: true, optional: true },
      { key: "reason", label: "Reason", fmt: "text", left: true, optional: true },
      { key: "amount", label: "Value", fmt: "money", strong: true },
    ],
    rows,
    total:
      rows.length > 0
        ? {
            id: "total",
            label: `${rows.length} entries`,
            cells: {
              kind: "",
              ref: "",
              detail: "",
              by: "",
              approved: "",
              reason: "",
              amount: cur.voidValue,
            },
          }
        : undefined,
    note: "Voiding a sent line writes both a void_kot ticket and an order_line_voided audit entry; % changed compares void_kot tickets against total kot tickets, and Value totals only order_line_voided audit amounts to avoid double counting.",
  };
}

/* ------------------------------------------------------------ 4. user-activity */

export function buildUserActivityReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const actorStaff = alias(staffMembers, "actor_staff");
  const approverStaff = alias(staffMembers, "approver_staff");

  const loadRange = (range: ReportDateRange, withNames: boolean) => {
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;

    const raw = db
      .select({
        id: auditLogs.id,
        kind: auditLogs.kind,
        entityType: auditLogs.entityType,
        summary: auditLogs.summary,
        reason: auditLogs.reason,
        amount: auditLogs.amount,
        actorId: auditLogs.actorId,
        approvedById: auditLogs.approvedById,
        actorName: withNames ? actorStaff.name : auditLogs.actorId,
        approverName: withNames ? approverStaff.name : auditLogs.approvedById,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(actorStaff, eq(auditLogs.actorId, actorStaff.id))
      .leftJoin(approverStaff, eq(auditLogs.approvedById, approverStaff.id))
      .where(
        and(
          eq(auditLogs.branchId, ctx.branchId),
          gte(auditLogs.createdAt, windowStart),
          lte(auditLogs.createdAt, windowEnd),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .all();

    return raw.filter((r) => {
      const bdate = getBusinessDate(r.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (bdate < range.from || bdate > range.to) return false;
      if (!matchesStaffId([r.actorId, r.approvedById], ctx.staffIds)) return false;
      if (!matchesDaypart(r.createdAt, ctx.dayparts)) return false;
      return true;
    });
  };

  const cur = loadRange(ctx.range, true);
  const prev = ctx.prevRange ? loadRange(ctx.prevRange, false) : null;

  const activeUsers = new Set<string>();
  const sensitiveActors: string[] = [];
  let sensitiveCount = 0;

  for (const r of cur) {
    const actorName = r.actorName ?? (r.actorId ? "Staff" : "System");
    if (r.actorId) activeUsers.add(r.actorId);
    if (SENSITIVE_AUDIT_KINDS.has(r.kind)) {
      sensitiveCount += 1;
      sensitiveActors.push(actorName);
    }
  }

  const prevSensitive = prev
    ? prev.filter((r) => SENSITIVE_AUDIT_KINDS.has(r.kind)).length
    : null;

  const truncated = cur.length > MAX_ACTIVITY_ROWS;
  const visible = truncated ? cur.slice(0, MAX_ACTIVITY_ROWS) : cur;

  const rows: Row[] = visible.map((r) => {
    const w = formatWhen(r.createdAt, ctx.dayClosesAt);
    const byName = r.actorName ?? (r.actorId ? "Staff" : "System");
    const approverName = r.approverName ?? (r.approvedById ? "Manager" : "—");
    return {
      id: r.id,
      label: w.label,
      sub: w.sub,
      cells: {
        by: byName,
        kind: formatActionLabel(r.kind),
        detail: r.summary,
        approved: approverName,
        reason: r.reason?.trim() || "—",
        amount: r.amount !== null ? r.amount : "",
      },
      tones: {
        kind: auditKindTone(r.kind),
      },
    };
  });

  const topSensitive = topCount(sensitiveActors);
  const noteParts = [
    "Immutable POS activity from audit_logs joined with staff_members. Amounts span unrelated action types and are not summed.",
  ];
  if (truncated) {
    noteParts.push(`Showing newest ${MAX_ACTIVITY_ROWS} of ${cur.length} actions; KPIs cover all ${cur.length}.`);
  }
  if (ctx.channels.length > 0) {
    noteParts.push("Audit logs are branch-wide and not filtered by order channel.");
  }

  return {
    live: true,
    kpis: [
      {
        id: "n",
        label: "Actions logged",
        value: cur.length,
        prev: prev ? prev.length : null,
        fmt: "count",
        good: "none",
      },
      {
        id: "users",
        label: "Users active",
        value: activeUsers.size,
        fmt: "count",
        good: "none",
        sub: "distinct staff actors",
      },
      {
        id: "sens",
        label: "Sensitive actions",
        value: sensitiveCount,
        prev: prevSensitive,
        fmt: "count",
        good: "none",
        sub: "voids, refunds, reprints, drawer, edits",
      },
      {
        id: "top",
        label: "Most sensitive",
        value: topSensitive?.[1] ?? 0,
        fmt: "count",
        good: "none",
        sub: topSensitive ? topSensitive[0] : "—",
      },
    ],
    firstCol: "When",
    columns: [
      { key: "by", label: "User", fmt: "text", left: true },
      { key: "kind", label: "Action", fmt: "text", left: true },
      { key: "detail", label: "Detail", fmt: "text", left: true },
      { key: "approved", label: "Approved by", fmt: "text", left: true, optional: true },
      { key: "reason", label: "Reason", fmt: "text", left: true, optional: true },
      { key: "amount", label: "Amount", fmt: "money", strong: true },
    ],
    rows,
    note: noteParts.join(" "),
  };
}

/* ------------------------------------------------------------ 5. top-customers */

export function buildTopCustomersReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const { maskPhones } = getBranchSecurityConfig(db, ctx.branchId);

  const loadRange = (range: ReportDateRange) => {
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
        customerId: orders.customerId,
        serviceType: orders.serviceType,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        businessDate: orders.businessDate,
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
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );

    const totalClosedOrders = closed.length;
    let walkInOrders = 0;

    const byCustomer = new Map<
      string,
      {
        customerId: string;
        orders: number;
        netSpend: number;
        lastDate: string;
        channels: Set<string>;
      }
    >();

    for (const o of closed) {
      if (!o.customerId) {
        walkInOrders += 1;
        continue;
      }
      const existing = byCustomer.get(o.customerId);
      const netBase = o.subtotal - o.discountAmount;
      if (existing) {
        existing.orders += 1;
        existing.netSpend += netBase;
        if (o.businessDate > existing.lastDate) existing.lastDate = o.businessDate;
        existing.channels.add(CHANNEL_LABEL[o.serviceType]);
      } else {
        byCustomer.set(o.customerId, {
          customerId: o.customerId,
          orders: 1,
          netSpend: netBase,
          lastDate: o.businessDate,
          channels: new Set([CHANNEL_LABEL[o.serviceType]]),
        });
      }
    }

    // Subtract real refunds linked to customers in this business-date window
    const windowStart = parseUtcDate(range.from) - DAY_MS;
    const windowEnd = parseUtcDate(range.to) + 2 * DAY_MS;
    const refundConds = [
      eq(orderRefunds.branchId, ctx.branchId),
      isNotNull(orders.customerId),
      gte(orderRefunds.createdAt, windowStart),
      lte(orderRefunds.createdAt, windowEnd),
    ];
    if (ctx.channels.length > 0) {
      refundConds.push(inArray(orders.serviceType, ctx.channels));
    }

    const refundRows = db
      .select({
        customerId: orders.customerId,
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

    for (const r of refundRows) {
      if (!r.customerId) continue;
      const bdate = getBusinessDate(r.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (
        bdate < range.from ||
        bdate > range.to ||
        !matchesOrderStaff(r, ctx.staffIds) ||
        !matchesDaypart(r.createdAt, ctx.dayparts)
      ) {
        continue;
      }
      const existing = byCustomer.get(r.customerId);
      if (existing) {
        existing.netSpend -= r.amount;
      } else {
        byCustomer.set(r.customerId, {
          customerId: r.customerId,
          orders: 0,
          netSpend: -r.amount,
          lastDate: bdate,
          channels: new Set(),
        });
      }
    }

    const walkInSharePct = div(walkInOrders, totalClosedOrders) * 100;
    const list = [...byCustomer.values()].sort(
      (a, b) => b.netSpend - a.netSpend || b.orders - a.orders,
    );
    const repeatCount = list.filter((c) => c.orders >= 2).length;
    const totalLinkedSpend = list.reduce((s, c) => s + c.netSpend, 0);
    const totalLinkedOrders = list.reduce((s, c) => s + c.orders, 0);

    return {
      byCustomer,
      list,
      totalClosedOrders,
      walkInOrders,
      walkInSharePct,
      repeatCount,
      totalLinkedSpend,
      totalLinkedOrders,
    };
  };

  const cur = loadRange(ctx.range);
  const prev = ctx.prevRange ? loadRange(ctx.prevRange) : null;

  const customerIds = cur.list.map((c) => c.customerId);
  const customerMap = new Map<string, { name: string; phone: string; area: string }>();
  for (const chunk of chunkArray(customerIds)) {
    const cRows = db
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
        area: customers.area,
      })
      .from(customers)
      .where(inArray(customers.id, chunk))
      .all();
    for (const c of cRows) {
      customerMap.set(c.id, { name: c.name, phone: c.phone, area: c.area });
    }
  }

  const rows: Row[] = cur.list.slice(0, 150).map((c) => {
    const who = customerMap.get(c.customerId);
    const name = who?.name ?? "Customer";
    const phone = who ? formatPhone(who.phone, maskPhones) : "—";
    const subParts = [phone];
    if (who?.area) subParts.push(who.area);
    const since = daysBetween(c.lastDate, ctx.todayBusinessDate);
    const lastLabel =
      since <= 0 ? "Today" : since === 1 ? "Yesterday" : `${since} days ago`;
    const tier = c.orders >= 4 ? "Regular" : c.orders >= 2 ? "Repeat" : c.orders === 1 ? "New" : "Refund only";
    const tone: Tone =
      c.orders >= 4 ? "good" : c.orders >= 2 ? "info" : c.orders === 1 ? "warn" : "bad";

    return {
      id: c.customerId,
      label: name,
      sub: subParts.join(" · "),
      cells: {
        orders: c.orders,
        spend: c.netSpend,
        avg: c.orders > 0 ? Math.round(c.netSpend / c.orders) : 0,
        last: lastLabel,
        how: c.channels.size > 0 ? [...c.channels].join(", ") : "—",
        type: tier,
      },
      prev: prev ? { spend: prev.byCustomer.get(c.customerId)?.netSpend ?? 0 } : null,
      tones: { type: tone },
    };
  });

  const top = cur.list[0];
  const topWho = top ? customerMap.get(top.customerId) : undefined;
  const top10 = rows.slice(0, 10);

  return {
    live: true,
    kpis: [
      {
        id: "n",
        label: "Known customers",
        value: cur.list.length,
        prev: prev ? prev.list.length : null,
        fmt: "count",
        sub: `${rs(cur.totalLinkedSpend)} net spend`,
      },
      {
        id: "walkIn",
        label: "Walk-in share",
        value: cur.walkInSharePct,
        prev: prev && prev.totalClosedOrders > 0 ? prev.walkInSharePct : null,
        fmt: "pct",
        good: "none",
        sub: `${cur.walkInOrders} of ${cur.totalClosedOrders} closed orders`,
      },
      {
        id: "repeat",
        label: "Repeat rate",
        value: div(cur.repeatCount, cur.list.length) * 100,
        prev: prev ? div(prev.repeatCount, prev.list.length) * 100 : null,
        fmt: "pct",
        sub: `${cur.repeatCount} ordered 2+ times`,
      },
      {
        id: "avg",
        label: "Spend per customer",
        value: Math.round(div(cur.totalLinkedSpend, cur.list.length)),
        prev: prev ? Math.round(div(prev.totalLinkedSpend, prev.list.length)) : null,
        fmt: "money",
      },
      {
        id: "top",
        label: "Top customer",
        value: top?.netSpend ?? 0,
        fmt: "money",
        good: "none",
        sub: top ? `${topWho?.name ?? "Customer"} · ${top.orders} orders` : "—",
      },
    ],
    chart: top10.length
      ? {
          labels: top10.map((r) => r.label.split(" (")[0]),
          metrics: [
            { key: "spend", label: "Net spend", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
          ],
          cur: {
            spend: top10.map((r) => Number(r.cells.spend)),
            orders: top10.map((r) => Number(r.cells.orders)),
          },
          prev: prev
            ? {
                spend: top10.map((r) => r.prev?.spend ?? 0),
                orders: top10.map((r) => prev.byCustomer.get(r.id)?.orders ?? 0),
              }
            : null,
          best: 0,
        }
      : undefined,
    firstCol: "Customer",
    columns: [
      { key: "orders", label: "Orders", fmt: "count" },
      { key: "spend", label: "Net spend", fmt: "money", strong: true },
      { key: "avg", label: "Avg bill", fmt: "money", optional: true },
      { key: "last", label: "Last visit", fmt: "text", optional: true },
      { key: "how", label: "Channels", fmt: "text", left: true, optional: true },
      { key: "type", label: "Type", fmt: "text" },
      { key: "dSpend", label: "vs before", fmt: "pct", delta: "spend" },
    ],
    rows,
    total:
      cur.list.length > 0
        ? {
            id: "total",
            label: `${cur.list.length} customers`,
            cells: {
              orders: cur.totalLinkedOrders,
              spend: cur.totalLinkedSpend,
              avg: cur.totalLinkedOrders > 0 ? Math.round(cur.totalLinkedSpend / cur.totalLinkedOrders) : 0,
              last: "",
              how: "",
              type: "",
            },
            prev: prev ? { spend: prev.totalLinkedSpend } : null,
          }
        : undefined,
    note: filterSuffix([
      `Only real phone-keyed customers linked to closed orders are included; ${cur.walkInOrders} of ${cur.totalClosedOrders} closed orders (${cur.walkInSharePct.toFixed(1)}%) were walk-ins with no customer attached.`,
      `Net spend = subtotal − discounts − refunds (before tax), matching Sales summary.`,
      maskPhones ? "Phone numbers are masked per Settings → Security." : "Phone numbers are unmasked per Settings → Security.",
    ]).trim(),
  };
}

/* ------------------------------------------------------------ 6. customer-history */

export function buildCustomerHistoryReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const { maskPhones } = getBranchSecurityConfig(db, ctx.branchId);

  const loadClosed = (range: ReportDateRange) => {
    const conds = [
      eq(orders.branchId, ctx.branchId),
      eq(orders.status, "closed"),
      gte(orders.businessDate, range.from),
      lte(orders.businessDate, range.to),
    ];
    if (ctx.channels.length > 0) {
      conds.push(inArray(orders.serviceType, ctx.channels));
    }

    const allClosed = db
      .select({
        id: orders.id,
        billNo: orders.billNo,
        customerId: orders.customerId,
        serviceType: orders.serviceType,
        total: orders.total,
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
          matchesDaypart(o.closedAt ?? o.openedAt, ctx.dayparts),
      );

    const linked = allClosed
      .filter((o): o is typeof o & { customerId: string } => o.customerId !== null)
      .sort((a, b) => (b.closedAt ?? b.openedAt) - (a.closedAt ?? a.openedAt) || b.billNo - a.billNo);

    return {
      linked,
      totalClosed: allClosed.length,
      walkInCount: allClosed.length - linked.length,
    };
  };

  const cur = loadClosed(ctx.range);
  const prev = ctx.prevRange ? loadClosed(ctx.prevRange) : null;

  const customerMap = new Map<string, { name: string; phone: string }>();
  for (const chunk of chunkArray([...new Set(cur.linked.map((o) => o.customerId))])) {
    const cRows = db
      .select({ id: customers.id, name: customers.name, phone: customers.phone })
      .from(customers)
      .where(inArray(customers.id, chunk))
      .all();
    for (const c of cRows) customerMap.set(c.id, { name: c.name, phone: c.phone });
  }

  const paymentTotalsByOrder = new Map<string, Map<OrderPaymentMethod, number>>();
  for (const chunk of chunkArray(cur.linked.map((o) => o.id))) {
    const pRows = db
      .select({
        orderId: orderPayments.orderId,
        method: orderPayments.method,
        amount: orderPayments.amount,
      })
      .from(orderPayments)
      .where(and(eq(orderPayments.branchId, ctx.branchId), inArray(orderPayments.orderId, chunk)))
      .all();
    for (const p of pRows) {
      let byMethod = paymentTotalsByOrder.get(p.orderId);
      if (!byMethod) {
        byMethod = new Map();
        paymentTotalsByOrder.set(p.orderId, byMethod);
      }
      byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amount);
    }
  }

  let totalAmount = 0;
  const distinctCustomers = new Set<string>();

  const rows: Row[] = cur.linked.map((o) => {
    totalAmount += o.total;
    distinctCustomers.add(o.customerId);
    const who = customerMap.get(o.customerId);
    const w = formatWhen(o.closedAt ?? o.openedAt, ctx.dayClosesAt);

    const byMethod = paymentTotalsByOrder.get(o.id);
    let primaryMethod: OrderPaymentMethod | null = null;
    let maxAmt = -1;
    if (byMethod) {
      for (const [m, amt] of byMethod.entries()) {
        if (amt > maxAmt) {
          maxAmt = amt;
          primaryMethod = m;
        }
      }
    }
    const splitSuffix = byMethod && byMethod.size > 1 ? ` +${byMethod.size - 1}` : "";
    const methodText = primaryMethod ? `${METHOD_LABEL[primaryMethod]}${splitSuffix}` : "Credit / Deposit";

    return {
      id: o.id,
      label: w.label,
      sub: w.sub,
      cells: {
        bill: `#${o.billNo}`,
        customer: who?.name ?? "Customer",
        phone: who ? formatPhone(who.phone, maskPhones) : "—",
        channel: CHANNEL_LABEL[o.serviceType],
        method: methodText,
        total: o.total,
      },
      tones: {
        method: (primaryMethod === "Account" ? "warn" : "info") as Tone,
      },
    };
  });

  const walkInSharePct = div(cur.walkInCount, cur.totalClosed) * 100;

  return {
    live: true,
    kpis: [
      {
        id: "orders",
        label: "Linked orders",
        value: cur.linked.length,
        prev: prev ? prev.linked.length : null,
        fmt: "count",
        sub: `${cur.walkInCount} walk-ins excluded`,
      },
      {
        id: "customers",
        label: "Customers",
        value: distinctCustomers.size,
        fmt: "count",
        good: "none",
      },
      {
        id: "spend",
        label: "Bill total",
        value: totalAmount,
        prev: prev ? prev.linked.reduce((s, o) => s + o.total, 0) : null,
        fmt: "money",
        good: "none",
      },
      {
        id: "avg",
        label: "Avg bill",
        value: cur.linked.length > 0 ? Math.round(totalAmount / cur.linked.length) : 0,
        fmt: "money",
        good: "none",
      },
    ],
    firstCol: "Date",
    columns: [
      { key: "bill", label: "Bill", fmt: "text", left: true },
      { key: "customer", label: "Customer", fmt: "text", left: true },
      { key: "phone", label: "Phone", fmt: "text", left: true, optional: true },
      { key: "channel", label: "Channel", fmt: "text", left: true },
      { key: "method", label: "Paid by", fmt: "text", left: true, optional: true },
      { key: "total", label: "Total", fmt: "money", strong: true },
    ],
    rows,
    total:
      rows.length > 0
        ? {
            id: "total",
            label: `${rows.length} orders`,
            cells: {
              bill: "",
              customer: "",
              phone: "",
              channel: "",
              method: "",
              total: totalAmount,
            },
          }
        : undefined,
    note: `${cur.walkInCount} of ${cur.totalClosed} closed orders (${walkInSharePct.toFixed(1)}%) were walk-ins with no customer attached and are excluded from this list. ${maskPhones ? "Phone numbers are masked per Settings → Security." : "Phone numbers are unmasked per Settings → Security."}`,
  };
}

/* ------------------------------------------------------------ 7. loyalty-credit */

export function buildLoyaltyCreditReport(db: PosDb, ctx: LiveReportCtx): ReportResult {
  const { maskPhones } = getBranchSecurityConfig(db, ctx.branchId);
  const { loyaltyEnabled, loyaltyRate } = readBranchPrefs(db, ctx.branchId);

  const windowStart = parseUtcDate(ctx.range.from) - DAY_MS;
  const windowEnd = parseUtcDate(ctx.range.to) + 2 * DAY_MS;

  const ltxRows = db
    .select({
      customerId: loyaltyTransactions.customerId,
      kind: loyaltyTransactions.kind,
      pointsDelta: loyaltyTransactions.pointsDelta,
      rupeeValue: loyaltyTransactions.rupeeValue,
      actorId: loyaltyTransactions.actorId,
      createdAt: loyaltyTransactions.createdAt,
    })
    .from(loyaltyTransactions)
    .where(
      and(
        eq(loyaltyTransactions.branchId, ctx.branchId),
        gte(loyaltyTransactions.createdAt, windowStart),
        lte(loyaltyTransactions.createdAt, windowEnd),
      ),
    )
    .all()
    .filter((tx) => {
      const bdate = getBusinessDate(tx.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (bdate < ctx.range.from || bdate > ctx.range.to) return false;
      if (!matchesDaypart(tx.createdAt, ctx.dayparts)) return false;
      if (!matchesStaffId([tx.actorId], ctx.staffIds)) return false;
      return true;
    });

  const loyaltyByCustomer = new Map<
    string,
    { earned: number; redeemed: number; reversed: number; adjusted: number; redeemedRupees: number }
  >();
  for (const tx of ltxRows) {
    const bucket = loyaltyByCustomer.get(tx.customerId) ?? {
      earned: 0,
      redeemed: 0,
      reversed: 0,
      adjusted: 0,
      redeemedRupees: 0,
    };
    if (tx.kind === "earn") bucket.earned += Math.max(0, tx.pointsDelta);
    else if (tx.kind === "redeem") {
      bucket.redeemed += Math.abs(tx.pointsDelta);
      bucket.redeemedRupees += Math.max(0, tx.rupeeValue);
    } else if (tx.kind === "refund_reverse") {
      bucket.reversed += Math.abs(tx.pointsDelta);
    } else if (tx.kind === "adjust") {
      bucket.adjusted += tx.pointsDelta;
    }
    loyaltyByCustomer.set(tx.customerId, bucket);
  }

  const creditPayRows = db
    .select({
      customerId: customerCreditPayments.customerId,
      amount: customerCreditPayments.amount,
      actorId: customerCreditPayments.actorId,
      createdAt: customerCreditPayments.createdAt,
    })
    .from(customerCreditPayments)
    .where(
      and(
        eq(customerCreditPayments.branchId, ctx.branchId),
        gte(customerCreditPayments.createdAt, windowStart),
        lte(customerCreditPayments.createdAt, windowEnd),
      ),
    )
    .all()
    .filter((cp) => {
      const bdate = getBusinessDate(cp.createdAt, ctx.dayClosesAt, TIME_ZONE);
      if (bdate < ctx.range.from || bdate > ctx.range.to) return false;
      if (!matchesDaypart(cp.createdAt, ctx.dayparts)) return false;
      if (!matchesStaffId([cp.actorId], ctx.staffIds)) return false;
      return true;
    });

  const collectedByCustomer = new Map<string, number>();
  for (const cp of creditPayRows) {
    collectedByCustomer.set(
      cp.customerId,
      (collectedByCustomer.get(cp.customerId) ?? 0) + cp.amount,
    );
  }

  const branchCustomers = db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      creditLimit: customers.creditLimit,
      creditBalance: customers.creditBalance,
      loyaltyPoints: customers.loyaltyPoints,
      createdAt: customers.createdAt,
    })
    .from(customers)
    .where(eq(customers.homeBranchId, ctx.branchId))
    .all();

  const knownIds = new Set(branchCustomers.map((c) => c.id));
  const missingIds = [
    ...new Set([...loyaltyByCustomer.keys(), ...collectedByCustomer.keys()]),
  ].filter((id) => !knownIds.has(id));

  const extraCustomers: typeof branchCustomers = [];
  for (const chunk of chunkArray(missingIds)) {
    const found = db
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
        creditLimit: customers.creditLimit,
        creditBalance: customers.creditBalance,
        loyaltyPoints: customers.loyaltyPoints,
        createdAt: customers.createdAt,
      })
      .from(customers)
      .where(inArray(customers.id, chunk))
      .all();
    extraCustomers.push(...found);
  }

  const activeCustomers = [...branchCustomers, ...extraCustomers].filter(
    (c) =>
      c.creditBalance > 0 ||
      c.loyaltyPoints > 0 ||
      loyaltyByCustomer.has(c.id) ||
      collectedByCustomer.has(c.id),
  );

  let totalEarned = 0;
  let totalRedeemed = 0;
  let totalReversed = 0;
  let totalAdjusted = 0;
  let totalRedeemedRupees = 0;
  let totalPointsBal = 0;
  let totalCollected = 0;
  let totalLimit = 0;
  let totalOwed = 0;
  let nearOrOverCount = 0;

  const built = activeCustomers
    .map((c) => {
      const ltx = loyaltyByCustomer.get(c.id) ?? {
        earned: 0,
        redeemed: 0,
        reversed: 0,
        adjusted: 0,
        redeemedRupees: 0,
      };
      const collected = collectedByCustomer.get(c.id) ?? 0;
      const usedPct = c.creditLimit > 0 ? div(c.creditBalance, c.creditLimit) * 100 : 0;

      let status = "OK";
      let tone: Tone = "good";
      if (c.creditLimit <= 0 && c.creditBalance <= 0) {
        status = "No account";
        tone = "info";
      } else if (c.creditLimit <= 0 && c.creditBalance > 0) {
        status = "No limit";
        tone = "warn";
      } else if (c.creditBalance > c.creditLimit) {
        status = "Over limit";
        tone = "bad";
        nearOrOverCount += 1;
      } else if (usedPct >= 80) {
        status = "Near limit";
        tone = "warn";
        nearOrOverCount += 1;
      }

      totalEarned += ltx.earned;
      totalRedeemed += ltx.redeemed;
      totalReversed += ltx.reversed;
      totalAdjusted += ltx.adjusted;
      totalRedeemedRupees += ltx.redeemedRupees;
      totalPointsBal += c.loyaltyPoints;
      totalCollected += collected;
      totalLimit += c.creditLimit;
      totalOwed += c.creditBalance;

      const row: Row = {
        id: c.id,
        label: c.name,
        sub: formatPhone(c.phone, maskPhones),
        cells: {
          earned: ltx.earned,
          redeemed: ltx.redeemed,
          reversed: ltx.reversed,
          points: c.loyaltyPoints,
          collected,
          limit: c.creditLimit,
          owed: c.creditBalance,
          usedPct,
          status,
        },
        tones: { status: tone },
      };
      return { row, owed: c.creditBalance, collected, points: c.loyaltyPoints, name: c.name };
    })
    .sort(
      (a, b) =>
        b.owed - a.owed ||
        b.collected - a.collected ||
        b.points - a.points ||
        a.name.localeCompare(b.name),
    );

  const columns: Col[] = [
    { key: "earned", label: "Earned", fmt: "count", optional: true },
    { key: "redeemed", label: "Redeemed", fmt: "count", optional: true },
    { key: "reversed", label: "Reversed", fmt: "count", optional: true },
    { key: "points", label: "Points bal", fmt: "count" },
    { key: "collected", label: "Credit paid", fmt: "money", optional: true },
    { key: "limit", label: "Credit limit", fmt: "money", muted: true, optional: true },
    { key: "owed", label: "Credit owed", fmt: "money", strong: true },
    { key: "usedPct", label: "Of limit", fmt: "pct", optional: true },
    { key: "status", label: "Account", fmt: "text" },
  ];

  const noteParts: string[] = [];
  if (!loyaltyEnabled) {
    noteParts.push(
      "Loyalty program is currently OFF in Settings; existing point balances and historical loyalty transactions remain shown below.",
    );
  }
  if (totalAdjusted !== 0) {
    noteParts.push(
      `Manual point adjustments in period net ${totalAdjusted > 0 ? `+${totalAdjusted}` : totalAdjusted} pts.`,
    );
  }
  noteParts.push(
    "Earned/redeemed/reversed points and credit payments reflect the selected date range. Point balances and credit owed are live as-of-today snapshots.",
  );
  noteParts.push(
    maskPhones
      ? "Phone numbers are masked per Settings → Security."
      : "Phone numbers are unmasked per Settings → Security.",
  );

  return {
    live: true,
    kpis: [
      {
        id: "earned",
        label: "Points earned",
        value: totalEarned,
        fmt: "count",
        good: "none",
        sub: loyaltyEnabled ? `${loyaltyRate} pt per Rs 100` : "loyalty toggle is off",
      },
      {
        id: "redeemed",
        label: "Points redeemed",
        value: totalRedeemed,
        fmt: "count",
        good: "none",
        sub: `worth ${rs(totalRedeemedRupees)} · ${totalReversed} reversed`,
      },
      {
        id: "pointsBal",
        label: "Points balance",
        value: totalPointsBal,
        fmt: "count",
        good: "none",
        sub: `across ${built.length} customers`,
      },
      {
        id: "collected",
        label: "Credit collected",
        value: totalCollected,
        fmt: "money",
        good: "up",
        sub: `${creditPayRows.length} repayment${creditPayRows.length === 1 ? "" : "s"} in period`,
      },
      {
        id: "owed",
        label: "Credit owed",
        value: totalOwed,
        fmt: "money",
        good: "none",
        sub: `${nearOrOverCount} near or over limit`,
      },
    ],
    firstCol: "Customer",
    columns,
    rows: built.map((b) => b.row),
    total:
      built.length > 0
        ? {
            id: "total",
            label: `${built.length} customers`,
            cells: {
              earned: totalEarned,
              redeemed: totalRedeemed,
              reversed: totalReversed,
              points: totalPointsBal,
              collected: totalCollected,
              limit: totalLimit,
              owed: totalOwed,
              usedPct: div(totalOwed, totalLimit) * 100,
              status: "",
            },
          }
        : undefined,
    note: noteParts.join(" "),
  };
}
