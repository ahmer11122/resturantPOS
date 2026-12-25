import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as billRefundPost } from "@/app/api/bills/[id]/refund/route";
import { POST as expensesPost } from "@/app/api/expenses/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as orderCancelPost } from "@/app/api/orders/[id]/cancel/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { GET as reportByIdGet } from "@/app/api/reports/[reportId]/route";
import { GET as reportExportGet } from "@/app/api/reports/export/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { ReportResult } from "@/lib/report-core";
import { ALL_REPORT_IDS, LIVE_REPORT_IDS, REPORTS } from "@/lib/report-defs";
import { formatStockQty } from "@/lib/stock-units";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  attendancePunches,
  auditLogs,
  customerCreditPayments,
  customers,
  diningTables,
  dishRecipes,
  kitchenTickets,
  loyaltyTransactions,
  menuItems,
  orderLines,
  orderPayments,
  orderRefunds,
  orders,
  purchaseOrders,
  riderSettlements,
  settings,
  staffLeaves,
  stockItems,
  stockMovements,
  suppliers,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { mondayOfBusinessDate } from "@/server/services/staff";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";
const MIN_MS = 60_000;

let tmpDir: string;
let prevDbPath: string | undefined;

type ReportApiPayload = {
  ok: true;
  data: {
    reportId: string;
    range: { from: string; to: string };
    prevRange: { from: string; to: string } | null;
    result: ReportResult;
  };
};

type PaidOrder = {
  id: string;
  billNo: number;
  subtotal: number;
  discountAmount: number;
  serviceCharge: number;
  packagingFee: number;
  deliveryFee: number;
  taxBps: number;
  taxAmount: number;
  roundOff: number;
  total: number;
  tipAmount: number;
};

type OrderLineSpec = {
  menuItemId: string;
  variantId?: string;
  addOnIds?: string[];
  qty: number;
};

function lanReq(
  pathname: string,
  init: {
    method?: string;
    body?: unknown;
    cookie?: string;
    idempotencyKey?: string;
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.idempotencyKey) headers.set("idempotency-key", init.idempotencyKey);
  if (init.body !== undefined) headers.set("content-type", "application/json");

  return new NextRequest(`${LAN_ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match) {
    throw new Error(`Missing session cookie in Set-Cookie: "${setCookie}"`);
  }
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

async function loginAs(memberId: string, pin: string): Promise<string> {
  const res = await loginPost(
    lanReq("/api/auth/login", { method: "POST", body: { memberId, pin } }),
    {},
  );
  expect(res.status).toBe(200);
  return extractSessionCookie(res);
}

async function openShift(cookie: string, openingFloat = 10_000): Promise<string> {
  const res = await shiftOpenPost(
    lanReq("/api/shifts/open", {
      method: "POST",
      cookie,
      body: { shiftKind: "day", openingFloat },
    }),
    {},
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as { data: { shift: { id: string } } }).data.shift.id;
}

async function createOrder(
  cookie: string,
  lines: OrderLineSpec[],
  opts: {
    serviceType?: "dine-in" | "takeaway" | "delivery" | "foodpanda";
    tableId?: string;
    customerId?: string;
    guests?: number;
    park?: boolean;
    sendNow?: boolean;
  } = {},
): Promise<{ id: string; billNo: number; subtotal: number }> {
  const res = await ordersPost(
    lanReq("/api/orders", {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body: {
        serviceType: opts.serviceType ?? "dine-in",
        tableId: opts.tableId,
        customerId: opts.customerId,
        guests: opts.guests ?? 2,
        park: opts.park ?? false,
        sendNow: opts.sendNow ?? true,
        lines,
      },
    }),
    {},
  );
  expect(res.status).toBe(201);
  return (
    (await res.json()) as {
      data: { order: { id: string; billNo: number; subtotal: number } };
    }
  ).data.order;
}

async function payOrder(
  cookie: string,
  orderId: string,
  body: {
    method: "Cash" | "Card" | "Foodpanda";
    discountPct?: number;
    tipAmount?: number;
  },
): Promise<PaidOrder> {
  const res = await orderPayPost(
    lanReq(`/api/orders/${orderId}/pay`, {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body,
    }),
    { params: Promise.resolve({ id: orderId }) },
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: { order: PaidOrder } }).data.order;
}

async function refundOrder(
  cookie: string,
  orderId: string,
  body: { amount: number; method: "Cash" | "Card" | "Foodpanda"; reason: string },
): Promise<void> {
  const res = await billRefundPost(
    lanReq(`/api/bills/${orderId}/refund`, {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body,
    }),
    { params: Promise.resolve({ id: orderId }) },
  );
  expect(res.status).toBe(200);
}

async function cancelOrder(cookie: string, orderId: string, reason: string): Promise<void> {
  const res = await orderCancelPost(
    lanReq(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      cookie,
      body: { reason },
    }),
    { params: Promise.resolve({ id: orderId }) },
  );
  expect(res.status).toBe(200);
}

async function fetchReport(
  cookie: string,
  reportId: string,
  qs: string,
): Promise<ReportApiPayload["data"]> {
  const res = await reportByIdGet(
    lanReq(`/api/reports/${reportId}?${qs}`, { cookie }),
    { params: Promise.resolve({ reportId }) },
  );
  expect(res.status, `GET /api/reports/${reportId}?${qs}`).toBe(200);
  const json = (await res.json()) as ReportApiPayload;
  expect(json.ok).toBe(true);
  expect(json.data.reportId).toBe(reportId);
  expect(json.data.result.live).toBe(true);
  return json.data;
}

function todayBusinessDate(): string {
  return getBusinessDate(Date.now(), "04:00", "Asia/Karachi");
}

function shiftDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

/** UTC epoch ms inside `businessDate` (dayClosesAt = "04:00", Asia/Karachi). */
function karachiTs(businessDate: string, karachiHour: number, minute = 0): number {
  const [y, m, d] = businessDate.split("-").map(Number);
  const dayOffset = karachiHour < 4 ? 1 : 0;
  return Date.UTC(y, m - 1, d + dayOffset, karachiHour - 5, minute, 0, 0);
}

function rowById(result: ReportResult, id: string) {
  const row = result.rows.find((r) => r.id === id);
  expect(row, `Missing row "${id}"`).toBeDefined();
  return row!;
}

function kpiById(result: ReportResult, id: string) {
  const kpi = result.kpis.find((k) => k.id === id);
  expect(kpi, `Missing KPI "${id}"`).toBeDefined();
  return kpi!;
}

function assertNoBadNumbers(value: unknown, trail = "result"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `Non-finite number at ${trail}: ${String(value)}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoBadNumbers(v, `${trail}[${i}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      assertNoBadNumbers(v, `${trail}.${k}`);
    }
  }
}

function assertReportClean(reportId: string, result: ReportResult): void {
  expect(result.live, `${reportId} must be live`).toBe(true);
  expect(result.firstCol.length, `${reportId} firstCol`).toBeGreaterThan(0);
  expect(result.columns.length, `${reportId} columns`).toBeGreaterThan(0);
  expect(result.kpis.length, `${reportId} kpis`).toBeGreaterThan(0);
  assertNoBadNumbers(result.kpis, `${reportId}.kpis`);
  assertNoBadNumbers(result.rows, `${reportId}.rows`);
  assertNoBadNumbers(result.total, `${reportId}.total`);
  assertNoBadNumbers(result.chart, `${reportId}.chart`);
  assertNoBadNumbers(result.channels, `${reportId}.channels`);
}

function setOrderDateAndTime(orderId: string, businessDate: string, openedAt: number, closedAt: number): void {
  getDb()
    .update(orders)
    .set({ businessDate, openedAt, closedAt, updatedAt: closedAt })
    .where(eq(orders.id, orderId))
    .run();
}

let billSeq = 9000;
function nextSyntheticBillNo(): number {
  billSeq += 1;
  return billSeq;
}

function insertClosedSyntheticOrder(opts: {
  id?: string;
  shiftId: string;
  businessDate: string;
  openedAt: number;
  closedAt: number;
  serviceType?: "dine-in" | "takeaway" | "delivery" | "foodpanda";
  tableId?: string | null;
  tableNo?: string | null;
  customerId?: string | null;
  guests?: number;
  serverId?: string | null;
  cashierId?: string | null;
  riderId?: string | null;
  dispatchStatus?: "pending" | "assigned" | "out_for_delivery" | "delivered" | "failed" | null;
  deliveredAt?: number | null;
  codExpected?: number;
  riderSettlementId?: string | null;
  subtotal: number;
  discountPct?: number;
  discountAmount?: number;
  serviceCharge?: number;
  packagingFee?: number;
  deliveryFee?: number;
  taxBps?: number;
  taxAmount?: number;
  roundOff?: number;
  total: number;
  tipAmount?: number;
  loyaltyDiscountAmount?: number;
  depositCreditAmount?: number;
  paymentAmount?: number;
  paymentMethod?: "Cash" | "Card" | "Account" | "Foodpanda";
}): string {
  const db = getDb();
  const id = opts.id ?? newId();
  const billNo = nextSyntheticBillNo();
  db.insert(orders)
    .values({
      id,
      branchId: DEFAULT_BRANCH_ID,
      shiftId: opts.shiftId,
      billNo,
      serviceType: opts.serviceType ?? "dine-in",
      payWhen: "after",
      status: "closed",
      tableId: opts.tableId ?? null,
      tableNo: opts.tableNo ?? null,
      customerId: opts.customerId ?? null,
      guests: opts.guests ?? 2,
      serverId: opts.serverId ?? "S-03",
      cashierId: opts.cashierId ?? "S-02",
      riderId: opts.riderId ?? null,
      dispatchStatus: opts.dispatchStatus ?? null,
      deliveredAt: opts.deliveredAt ?? null,
      codExpected: opts.codExpected ?? 0,
      riderSettlementId: opts.riderSettlementId ?? null,
      subtotal: opts.subtotal,
      discountPct: opts.discountPct ?? 0,
      discountAmount: opts.discountAmount ?? 0,
      serviceCharge: opts.serviceCharge ?? 0,
      packagingFee: opts.packagingFee ?? 0,
      deliveryFee: opts.deliveryFee ?? 0,
      taxBps: opts.taxBps ?? 1600,
      taxAmount: opts.taxAmount ?? 0,
      roundOff: opts.roundOff ?? 0,
      total: opts.total,
      tipAmount: opts.tipAmount ?? 0,
      loyaltyDiscountAmount: opts.loyaltyDiscountAmount ?? 0,
      depositCreditAmount: opts.depositCreditAmount ?? 0,
      businessDate: opts.businessDate,
      openedAt: opts.openedAt,
      closedAt: opts.closedAt,
      updatedAt: opts.closedAt,
    })
    .run();

  const payAmt = opts.paymentAmount ?? opts.total + (opts.tipAmount ?? 0);
  if (payAmt > 0) {
    db.insert(orderPayments)
      .values({
        id: newId(),
        orderId: id,
        branchId: DEFAULT_BRANCH_ID,
        shiftId: opts.shiftId,
        method: opts.paymentMethod ?? "Cash",
        amount: payAmt,
        createdAt: opts.closedAt,
      })
      .run();
  }
  return id;
}

function insertOrderLineRow(opts: {
  orderId: string;
  menuItemId: string | null;
  name: string;
  unitPrice: number;
  unitCost: number;
  qty: number;
  voidedQty?: number;
  addOnsJson?: string;
  station?: "Kitchen" | "BBQ" | "Tandoor" | "Bar";
  createdAt: number;
}): void {
  getDb()
    .insert(orderLines)
    .values({
      id: newId(),
      orderId: opts.orderId,
      menuItemId: opts.menuItemId,
      variantId: null,
      name: opts.name,
      detail: "",
      addOnsJson: opts.addOnsJson ?? "[]",
      station: opts.station ?? "Kitchen",
      unitPrice: opts.unitPrice,
      unitCost: opts.unitCost,
      qty: opts.qty,
      sentQty: opts.qty + (opts.voidedQty ?? 0),
      voidedQty: opts.voidedQty ?? 0,
      roundNo: 1,
      note: "",
      createdAt: opts.createdAt,
    })
    .run();
}

function setMaskPhones(maskPhones: boolean): void {
  const db = getDb();
  const row = db
    .select({ securityConfigJson: settings.securityConfigJson })
    .from(settings)
    .where(eq(settings.branchId, DEFAULT_BRANCH_ID))
    .get();
  const cfg = JSON.parse(row?.securityConfigJson || "{}") as Record<string, unknown>;
  cfg.maskPhones = maskPhones;
  db.update(settings)
    .set({ securityConfigJson: JSON.stringify(cfg) })
    .where(eq(settings.branchId, DEFAULT_BRANCH_ID))
    .run();
}

beforeEach(async () => {
  resetPinRateLimits();
  billSeq = 9000;
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wave5-all40-"));
  process.env.DB_PATH = path.join(tmpDir, "pos.db");
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("Wave 5 All-40 Live SQLite Reports Verification", () => {
  it("1. All-40 Sweep: all 40 reports return 200 live non-NaN JSON plus valid BOM CSV & PK XLSX exports", async () => {
    expect(REPORTS.length).toBe(40);
    expect(ALL_REPORT_IDS.size).toBe(40);
    expect(LIVE_REPORT_IDS.size).toBe(40);
    for (const def of REPORTS) {
      expect(LIVE_REPORT_IDS.has(def.id), `Missing live ID: ${def.id}`).toBe(true);
      expect(def.live, `${def.id} def.live`).toBe(true);
    }

    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const yesterday = shiftDate(today, -1);
    const qs = `from=${today}&to=${today}&compare=previous`;
    const shiftId = await openShift(managerCookie, 10_000);

    // Populate realistic sales, refund, void, expense, stock count, waste, ticket & audit data
    const o1 = await createOrder(managerCookie, [
      { menuItemId: "chk-karahi", variantId: "half", addOnIds: ["extra-gravy"], qty: 2 },
      { menuItemId: "naan", qty: 4 },
    ]);
    await payOrder(managerCookie, o1.id, { method: "Cash", discountPct: 10, tipAmount: 100 });
    await refundOrder(managerCookie, o1.id, { amount: 150, method: "Cash", reason: "Spill" });

    const oPrev = await createOrder(managerCookie, [{ menuItemId: "chk-biryani", variantId: "single", qty: 1 }]);
    await payOrder(managerCookie, oPrev.id, { method: "Card" });
    setOrderDateAndTime(oPrev.id, yesterday, karachiTs(yesterday, 19, 0), karachiTs(yesterday, 19, 30));

    const oVoid = await createOrder(managerCookie, [{ menuItemId: "tikka", qty: 1 }]);
    await cancelOrder(managerCookie, oVoid.id, "Guest left");

    const expRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: { title: "Ice", vendor: "Metro", category: "ing", payMethod: "bank", amount: 500 },
      }),
      {},
    );
    expect(expRes.status).toBe(201);

    const db = getDb();
    const firstStock = db
      .select()
      .from(stockItems)
      .where(eq(stockItems.branchId, DEFAULT_BRANCH_ID))
      .all()[0]!;
    db.insert(stockMovements)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        stockItemId: firstStock.id,
        kind: "waste",
        qtyDeltaBase: -firstStock.baseScale,
        unitCost: firstStock.unitCost,
        reason: "Spoiled",
        actorId: "S-06",
        createdAt: karachiTs(today, 15, 0),
      })
      .run();
    db.insert(stockMovements)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        stockItemId: firstStock.id,
        kind: "count_adjust",
        qtyDeltaBase: -firstStock.baseScale,
        unitCost: firstStock.unitCost,
        reason: "Weekly count",
        actorId: "S-02",
        createdAt: karachiTs(today, 16, 0),
      })
      .run();
    db.insert(kitchenTickets)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        orderId: o1.id,
        ticketNo: "K-901",
        kind: "kot",
        station: "Kitchen",
        sourceLabel: "Takeaway",
        serviceType: "dine-in",
        roundNo: 1,
        status: "ready",
        itemsJson: "[]",
        startedAt: karachiTs(today, 13, 0),
        readyAt: karachiTs(today, 13, 12),
      })
      .run();
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 18, 0),
      closedAt: karachiTs(today, 18, 25),
      serviceType: "delivery",
      riderId: "S-09",
      dispatchStatus: "delivered",
      deliveredAt: karachiTs(today, 18, 25),
      subtotal: 1200,
      taxAmount: 192,
      total: 1392,
    });

    for (const def of REPORTS) {
      const data = await fetchReport(managerCookie, def.id, qs);
      assertReportClean(def.id, data.result);

      // CSV export: UTF-8 BOM + non-empty + no NaN/Infinity tokens
      const csvRes = await reportExportGet(
        lanReq(`/api/reports/export?reportId=${def.id}&${qs}&format=csv`, { cookie: managerCookie }),
        {},
      );
      expect(csvRes.status, `CSV export ${def.id}`).toBe(200);
      expect(csvRes.headers.get("content-type")).toContain("text/csv");
      const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
      expect(csvBytes[0], `${def.id} CSV BOM[0]`).toBe(0xef);
      expect(csvBytes[1], `${def.id} CSV BOM[1]`).toBe(0xbb);
      expect(csvBytes[2], `${def.id} CSV BOM[2]`).toBe(0xbf);
      const csvText = new TextDecoder("utf-8", { ignoreBOM: false }).decode(csvBytes);
      expect(csvText.trim().length, `${def.id} CSV non-empty`).toBeGreaterThan(0);
      expect(/\bNaN\b/.test(csvText), `${def.id} CSV has NaN`).toBe(false);
      expect(/\bInfinity\b/.test(csvText), `${def.id} CSV has Infinity`).toBe(false);

      // XLSX export: PK\x03\x04 ZIP header + worksheet XML
      const xlsxRes = await reportExportGet(
        lanReq(`/api/reports/export?reportId=${def.id}&${qs}&format=xlsx`, { cookie: managerCookie }),
        {},
      );
      expect(xlsxRes.status, `XLSX export ${def.id}`).toBe(200);
      expect(xlsxRes.headers.get("content-type")).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
      expect(xlsxBytes[0], `${def.id} XLSX magic[0]`).toBe(0x50);
      expect(xlsxBytes[1], `${def.id} XLSX magic[1]`).toBe(0x4b);
      expect(xlsxBytes[2], `${def.id} XLSX magic[2]`).toBe(0x03);
      expect(xlsxBytes[3], `${def.id} XLSX magic[3]`).toBe(0x04);
      expect(Buffer.from(xlsxBytes).toString("latin1")).toContain("xl/worksheets/sheet1.xml");
    }
  });

  it("2. kpi-dashboard & gross-to-net: exact waterfall, food cost %, prev-period deltas, and hourly buckets", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const yesterday = shiftDate(today, -1);
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    // Previous period order (yesterday) for exact delta checks
    const prevOrderId = insertClosedSyntheticOrder({
      shiftId,
      businessDate: yesterday,
      openedAt: karachiTs(yesterday, 20, 0),
      closedAt: karachiTs(yesterday, 20, 30),
      serviceType: "dine-in",
      guests: 2,
      subtotal: 2000,
      discountAmount: 0,
      taxAmount: 320,
      total: 2320,
    });
    insertOrderLineRow({
      orderId: prevOrderId,
      menuItemId: "chk-karahi",
      name: "Chicken Karahi",
      unitPrice: 2000,
      unitCost: 700,
      qty: 1,
      createdAt: karachiTs(yesterday, 20, 0),
    });

    // Current Order 1 (hour 13): regular discount + partial line void + refund
    const o1Id = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 13, 0),
      closedAt: karachiTs(today, 13, 20),
      serviceType: "dine-in",
      guests: 4,
      subtotal: 3000,
      discountPct: 10,
      discountAmount: 300,
      serviceCharge: 135,
      packagingFee: 0,
      deliveryFee: 0,
      taxAmount: 454,
      roundOff: 1,
      total: 3290,
      tipAmount: 100,
      depositCreditAmount: 300,
      paymentAmount: 3090, // 3290 - 300 deposit + 100 tip
    });
    insertOrderLineRow({
      orderId: o1Id,
      menuItemId: "chk-karahi",
      name: "Chicken Karahi",
      unitPrice: 1500,
      unitCost: 500,
      qty: 2,
      voidedQty: 1, // memo partial void = 1500
      createdAt: karachiTs(today, 13, 0),
    });
    db.insert(orderRefunds)
      .values({
        id: newId(),
        orderId: o1Id,
        branchId: DEFAULT_BRANCH_ID,
        shiftId,
        amount: 200,
        method: "Cash",
        reason: "Cold starter",
        actorId: "S-02",
        approvedById: "S-02",
        createdAt: karachiTs(today, 13, 45),
      })
      .run();

    // Current Order 2 (hour 20): 100% comp order
    const o2Id = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 20, 0),
      closedAt: karachiTs(today, 20, 10),
      serviceType: "takeaway",
      guests: 1,
      subtotal: 1000,
      discountPct: 100,
      discountAmount: 1000,
      total: 0,
      paymentAmount: 0,
    });
    insertOrderLineRow({
      orderId: o2Id,
      menuItemId: "naan",
      name: "Naan",
      unitPrice: 100,
      unitCost: 30,
      qty: 10,
      createdAt: karachiTs(today, 20, 0),
    });

    // Current Order 3 (hour 20): loyalty discount + delivery fee + packaging fee
    const o3Id = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 20, 15),
      closedAt: karachiTs(today, 20, 40),
      serviceType: "delivery",
      guests: 3,
      subtotal: 2000,
      discountAmount: 0,
      packagingFee: 50,
      deliveryFee: 150,
      taxAmount: 320,
      roundOff: 0,
      total: 2520,
      loyaltyDiscountAmount: 150,
      paymentAmount: 2370, // 2520 - 150 loyalty
    });
    insertOrderLineRow({
      orderId: o3Id,
      menuItemId: null, // custom item -> no recipe
      name: "Family Box Custom",
      unitPrice: 2000,
      unitCost: 600,
      qty: 1,
      createdAt: karachiTs(today, 20, 15),
    });

    // Cancelled/voided order memo (must not enter gross/net)
    const oCancel = await createOrder(managerCookie, [{ menuItemId: "tikka", qty: 1 }]);
    const cancelRow = db.select().from(orders).where(eq(orders.id, oCancel.id)).get()!;
    const cancelMemoVal = cancelRow.total > 0 ? cancelRow.total : cancelRow.subtotal;
    await cancelOrder(managerCookie, oCancel.id, "Duplicate");
    db.update(orders)
      .set({ businessDate: today, openedAt: karachiTs(today, 14, 0), updatedAt: karachiTs(today, 14, 5) })
      .where(eq(orders.id, oCancel.id))
      .run();

    // kpi-dashboard (hourly buckets with compare=previous)
    const kpiData = await fetchReport(
      managerCookie,
      "kpi-dashboard",
      `from=${today}&to=${today}&groupBy=hour&compare=previous`,
    );
    const kpi = kpiData.result;
    // Gross = 3000 + 1000 + 2000 = 6000; discounts = 300 + 1000 = 1300; refunds = 200 -> net = 4500
    // COGS = 2*500 + 10*30 + 1*600 = 1000 + 300 + 600 = 1900; gross profit = 4500 - 1900 = 2600
    expect(kpiById(kpi, "net").value).toBe(4500);
    expect(kpiById(kpi, "net").prev).toBe(2000);
    expect(kpiById(kpi, "profit").value).toBe(2600);
    expect(kpiById(kpi, "profit").prev).toBe(1300);
    expect(kpiById(kpi, "orders").value).toBe(3);
    expect(kpiById(kpi, "orders").prev).toBe(1);
    expect(kpiById(kpi, "guests").value).toBe(8);
    expect(kpiById(kpi, "guests").prev).toBe(2);
    expect(kpiById(kpi, "foodCost").value).toBeCloseTo((1900 / 4500) * 100, 4);
    expect(kpiById(kpi, "foodCost").prev).toBeCloseTo((700 / 2000) * 100, 4);
    expect(kpiById(kpi, "discounts").value).toBe(1300);
    expect(kpiById(kpi, "refunds").value).toBe(200);
    expect(kpi.chart?.labels.length).toBe(kpi.rows.length);
    expect(kpi.rows.length).toBe(24);
    const h13 = rowById(kpi, "13");
    expect(h13.cells.orders).toBe(1);
    expect(h13.cells.guests).toBe(4);
    expect(h13.cells.net).toBe(2500); // 3000 - 300 - 200
    const h20 = rowById(kpi, "20");
    expect(h20.cells.orders).toBe(2);
    expect(h20.cells.guests).toBe(4);
    expect(h20.cells.net).toBe(2000); // (1000 - 1000) + 2000

    // gross-to-net waterfall
    const gtnData = await fetchReport(
      managerCookie,
      "gross-to-net",
      `from=${today}&to=${today}&compare=none`,
    );
    const gtn = gtnData.result;
    expect(rowById(gtn, "gross").cells.amount).toBe(6000);
    expect(rowById(gtn, "discounts").cells.amount).toBe(-300);
    expect(rowById(gtn, "comps").cells.amount).toBe(-1000);
    expect(rowById(gtn, "void-lines").cells.amount).toBe(-1500);
    expect(rowById(gtn, "void-lines").cells.count).toBe(1);
    expect(rowById(gtn, "void-orders").cells.amount).toBe(-cancelMemoVal);
    expect(rowById(gtn, "void-orders").cells.count).toBe(1);
    expect(rowById(gtn, "refunds").cells.amount).toBe(-200);
    expect(rowById(gtn, "loyalty").cells.amount).toBe(-150);
    // Net ex-tax = 6000 - 300 - 1000 - 200 - 150 = 4350
    expect(rowById(gtn, "net").cells.amount).toBe(4350);
    expect(rowById(gtn, "tax").cells.amount).toBe(774); // 454 + 320
    expect(rowById(gtn, "service").cells.amount).toBe(135);
    expect(rowById(gtn, "packaging").cells.amount).toBe(50);
    expect(rowById(gtn, "delivery").cells.amount).toBe(150);
    expect(rowById(gtn, "round-off").cells.amount).toBe(1);
    expect(rowById(gtn, "grand-total").cells.amount).toBe(5810); // 3290 + 0 + 2520
    expect(rowById(gtn, "tips").cells.amount).toBe(100);
    expect(rowById(gtn, "deposit-credit").cells.amount).toBe(-300);
    expect(rowById(gtn, "collected").cells.amount).toBe(5460); // 3090 + 2370
    expect(rowById(gtn, "net-collected").cells.amount).toBe(5260); // 5460 - 200
  });

  it("3. item-margin, modifiers & deal-sales: 4-box matrix, recipe note, add-on attach rate, and deal savings", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    // Remove recipe for `naan` if present so we deterministically verify recipe-estimate note
    db.delete(dishRecipes).where(eq(dishRecipes.menuItemId, "naan")).run();

    // Engineer 4 items to occupy ALL 4 boxes of menu engineering matrix:
    // popLine = (1/4)*0.7 = 17.5% of total qty. Total qty = 40 -> threshold = 7 plates.
    // Avg CM = (10*600 + 2*800 + 25*100 + 3*100) / 40 = (6000 + 1600 + 2500 + 300) / 40 = 10400 / 40 = 260
    const orderId = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 13, 0),
      closedAt: karachiTs(today, 13, 30),
      subtotal: 10 * 1000 + 2 * 1200 + 25 * 200 + 3 * 250,
      total: 10 * 1000 + 2 * 1200 + 25 * 200 + 3 * 250,
    });
    // Protect (Star): qty=10 (25% >= 17.5%), CM=600 (>= 260)
    insertOrderLineRow({
      orderId,
      menuItemId: "chk-karahi",
      name: "Chicken Karahi",
      unitPrice: 1000,
      unitCost: 400,
      qty: 10,
      addOnsJson: JSON.stringify([
        { id: "extra-gravy", label: "Extra gravy", price: 150 },
        { id: "butter-tarka", label: "Butter tarka", price: 120 },
      ]),
      createdAt: karachiTs(today, 13, 0),
    });
    // Promote (Puzzle): qty=2 (5% < 17.5%), CM=800 (>= 260)
    insertOrderLineRow({
      orderId,
      menuItemId: "mtn-karahi",
      name: "Mutton Karahi",
      unitPrice: 1200,
      unitCost: 400,
      qty: 2,
      createdAt: karachiTs(today, 13, 0),
    });
    // Reprice (Plowhorse): qty=25 (62.5% >= 17.5%), CM=100 (< 260)
    insertOrderLineRow({
      orderId,
      menuItemId: "naan",
      name: "Naan",
      unitPrice: 200,
      unitCost: 100,
      qty: 25,
      createdAt: karachiTs(today, 13, 0),
    });
    // Remove (Dog): qty=3 (7.5% < 17.5%), CM=100 (< 260)
    insertOrderLineRow({
      orderId,
      menuItemId: "tikka",
      name: "Chicken Tikka",
      unitPrice: 250,
      unitCost: 150,
      qty: 3,
      addOnsJson: JSON.stringify([{ id: "lemon-onion", label: "Lemon & onion", price: 0 }]),
      createdAt: karachiTs(today, 13, 0),
    });

    const margin = (await fetchReport(managerCookie, "item-margin", qs)).result;
    expect(rowById(margin, "chk-karahi").cells.cls).toBe("Protect");
    expect(rowById(margin, "chk-karahi").cells.bucket).toBe("Star");
    expect(rowById(margin, "mtn-karahi").cells.cls).toBe("Promote");
    expect(rowById(margin, "mtn-karahi").cells.bucket).toBe("Puzzle");
    expect(rowById(margin, "naan").cells.cls).toBe("Reprice");
    expect(rowById(margin, "naan").cells.bucket).toBe("Plowhorse");
    expect(rowById(margin, "tikka").cells.cls).toBe("Remove");
    expect(rowById(margin, "tikka").cells.bucket).toBe("Dog");
    expect(margin.total?.cells.profit).toBe(10_400);
    expect(margin.note).toContain("Recipe-based estimate");
    expect(margin.note).toContain("no recipe");

    // modifiers: curries sold qty = 10 + 2 = 12; bbq sold qty = 3
    const mods = (await fetchReport(managerCookie, "modifiers", qs)).result;
    const gravyRow = rowById(mods, "curries|extra-gravy");
    expect(gravyRow.cells.qty).toBe(10);
    expect(gravyRow.cells.net).toBe(1500);
    expect(Number(gravyRow.cells.attach)).toBeCloseTo((10 / 12) * 100, 4);
    const tarkaRow = rowById(mods, "curries|butter-tarka");
    expect(tarkaRow.cells.qty).toBe(10);
    expect(tarkaRow.cells.net).toBe(1200);
    const freeRow = rowById(mods, "bbq|lemon-onion");
    expect(freeRow.cells.qty).toBe(3);
    expect(freeRow.cells.net).toBe(0);
    expect(Number(freeRow.cells.attach)).toBeCloseTo(100, 4);
    expect(kpiById(mods, "qty").value).toBe(23);
    expect(kpiById(mods, "net").value).toBe(2700);
    // All sections with CATEGORY_ADD_ONS sold plates: curries (12) + breads (25) + bbq (3) = 40
    expect(kpiById(mods, "attach").value).toBeCloseTo((23 / 40) * 100, 4);

    // deal-sales: insert real deal referencing chk-karahi (half) + naan x2
    const chk = db.select().from(menuItems).where(eq(menuItems.id, "chk-karahi")).get()!;
    const naan = db.select().from(menuItems).where(eq(menuItems.id, "naan")).get()!;
    const chkVariants = JSON.parse(chk.variantsJson) as Array<{ id: string; price: number }>;
    const halfVar = chkVariants.find((v) => v.id === "half") ?? chkVariants[0]!;
    const worthPerUnit = halfVar.price + 2 * naan.basePrice;
    const dealPrice = worthPerUnit - 300;
    const now = Date.now();
    db.insert(menuItems)
      .values({
        id: "deal-family-1",
        sectionId: "curries",
        name: "Karahi Family Deal",
        emoji: "🍲",
        basePrice: dealPrice,
        costPrice: 500,
        station: "Kitchen",
        isDeal: 1,
        dealPartsJson: JSON.stringify([
          { itemId: "chk-karahi", variantId: halfVar.id, qty: 1 },
          { itemId: "naan", qty: 2 },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const oDeal = await createOrder(managerCookie, [{ menuItemId: "deal-family-1", qty: 3 }]);
    await payOrder(managerCookie, oDeal.id, { method: "Cash" });

    const deals = (await fetchReport(managerCookie, "deal-sales", qs)).result;
    const dealRow = rowById(deals, "deal-family-1");
    expect(dealRow.cells.qty).toBe(3);
    expect(dealRow.cells.worth).toBe(worthPerUnit);
    expect(dealRow.cells.net).toBe(3 * dealPrice);
    expect(dealRow.cells.saved).toBe(900); // 3 * 300
    expect(Number(dealRow.cells.off)).toBeCloseTo((900 / (3 * worthPerUnit)) * 100, 4);
    expect(kpiById(deals, "qty").value).toBe(3);
    expect(kpiById(deals, "saved").value).toBe(900);
    expect(deals.total?.cells.net).toBe(3 * dealPrice);
  });

  it("4. pending-payments, purchases, wastage & stock-variance: open/parked + Khata, partial PO, waste % of COGS, and count_adjust variance", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    // Baseline seeded Khata total
    const seededKhataSum = db
      .select({ bal: sql<number>`COALESCE(SUM(${customers.creditBalance}), 0)` })
      .from(customers)
      .where(and(eq(customers.homeBranchId, DEFAULT_BRANCH_ID), sql`${customers.creditBalance} > 0`))
      .get()!.bal;

    // Add a fresh Khata customer with an Account order from 10 days ago
    const tenDaysAgo = shiftDate(today, -10);
    const khataCustId = "cust-w5-khata";
    db.insert(customers)
      .values({
        id: khataCustId,
        homeBranchId: DEFAULT_BRANCH_ID,
        name: "Tariq Khata",
        phone: "03005559999",
        creditLimit: 20_000,
        creditBalance: 2_500,
        loyaltyPoints: 0,
        createdAt: karachiTs(tenDaysAgo, 15, 0),
        updatedAt: karachiTs(tenDaysAgo, 15, 0),
      })
      .run();
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: tenDaysAgo,
      openedAt: karachiTs(tenDaysAgo, 15, 0),
      closedAt: karachiTs(tenDaysAgo, 15, 30),
      customerId: khataCustId,
      subtotal: 2_500,
      total: 2_500,
      paymentAmount: 2_500,
      paymentMethod: "Account",
    });

    // Open unpaid order + parked partially paid order
    const oOpen = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }]);
    const openRow = db.select().from(orders).where(eq(orders.id, oOpen.id)).get()!;
    const oParked = await createOrder(
      managerCookie,
      [{ menuItemId: "chk-biryani", variantId: "single", qty: 2 }],
      { serviceType: "takeaway", park: true },
    );
    const parkedRow = db.select().from(orders).where(eq(orders.id, oParked.id)).get()!;
    db.insert(orderPayments)
      .values({
        id: newId(),
        orderId: oParked.id,
        branchId: DEFAULT_BRANCH_ID,
        shiftId,
        method: "Cash",
        amount: 200,
        createdAt: karachiTs(today, 14, 0),
      })
      .run();

    const pending = (await fetchReport(managerCookie, "pending-payments", qs)).result;
    const expectedOpenBal = openRow.total + (parkedRow.total - 200);
    const expectedKhataBal = seededKhataSum + 2_500;
    expect(kpiById(pending, "open").value).toBe(expectedOpenBal);
    expect(kpiById(pending, "khata").value).toBe(expectedKhataBal);
    expect(kpiById(pending, "owed").value).toBe(expectedOpenBal + expectedKhataBal);
    expect(rowById(pending, `order:${oOpen.id}`).cells.status).toBe("Open");
    expect(rowById(pending, `order:${oParked.id}`).cells.status).toBe("Partly paid");
    expect(rowById(pending, `order:${oParked.id}`).cells.balance).toBe(parkedRow.total - 200);
    expect(rowById(pending, `khata:${khataCustId}`).cells.balance).toBe(2_500);
    expect(rowById(pending, `khata:${khataCustId}`).cells.status).toBe("Aging");
    expect(rowById(pending, `khata:${khataCustId}`).cells.age).toBe(10);

    // purchases: partial + received + draft (excl.) + cancelled (excl.)
    const supplier = db
      .select()
      .from(suppliers)
      .where(eq(suppliers.branchId, DEFAULT_BRANCH_ID))
      .all()[0]!;
    const poTs = karachiTs(today, 13, 0);
    db.insert(purchaseOrders)
      .values([
        {
          id: "po-partial",
          branchId: DEFAULT_BRANCH_ID,
          poNo: "PO-W5-1",
          supplierId: supplier.id,
          status: "partial",
          linesJson: JSON.stringify([{ qty: 10, receivedQty: 4, unitCost: 500 }]),
          totalAmount: 5000,
          createdAt: poTs,
        },
        {
          id: "po-received",
          branchId: DEFAULT_BRANCH_ID,
          poNo: "PO-W5-2",
          supplierId: supplier.id,
          status: "received",
          linesJson: JSON.stringify([{ qty: 6, receivedQty: 6, unitCost: 500 }]),
          totalAmount: 3000,
          paidAt: poTs,
          createdAt: poTs,
          receivedAt: poTs,
        },
        {
          id: "po-draft",
          branchId: DEFAULT_BRANCH_ID,
          poNo: "PO-W5-3",
          supplierId: supplier.id,
          status: "draft",
          linesJson: JSON.stringify([{ qty: 20, unitCost: 500 }]),
          totalAmount: 10_000,
          createdAt: poTs,
        },
        {
          id: "po-cancelled",
          branchId: DEFAULT_BRANCH_ID,
          poNo: "PO-W5-4",
          supplierId: supplier.id,
          status: "cancelled",
          linesJson: JSON.stringify([{ qty: 5, unitCost: 500 }]),
          totalAmount: 2500,
          createdAt: poTs,
        },
      ])
      .run();

    const purchases = (await fetchReport(managerCookie, "purchases", qs)).result;
    const supRow = rowById(purchases, supplier.id);
    expect(supRow.cells.pos).toBe(2);
    expect(supRow.cells.ordered).toBe(8000);
    expect(supRow.cells.received).toBe(5000);
    expect(supRow.cells.pending).toBe(3000);
    expect(Number(supRow.cells.recvPct)).toBeCloseTo((5000 / 8000) * 100, 4);
    expect(purchases.note).toContain("1 draft");
    expect(purchases.note).toContain("1 cancelled");

    // wastage & stock-variance: pin opening timestamps so order is deterministic
    const kgItems = db
      .select()
      .from(stockItems)
      .where(and(eq(stockItems.branchId, DEFAULT_BRANCH_ID), eq(stockItems.baseScale, 1000)))
      .all();
    const itemA = kgItems[0]!;
    const itemB = kgItems[1]!;
    db.update(stockMovements)
      .set({ createdAt: karachiTs(today, 12, 0) })
      .where(eq(stockMovements.stockItemId, itemA.id))
      .run();
    db.update(stockMovements)
      .set({ createdAt: karachiTs(today, 12, 0) })
      .where(eq(stockMovements.stockItemId, itemB.id))
      .run();

    // Clear any seeded sale_deduct for exact COGS math, then add exact movements
    const cogsMoveId = newId();
    db.insert(stockMovements)
      .values({
        id: cogsMoveId,
        branchId: DEFAULT_BRANCH_ID,
        stockItemId: itemA.id,
        kind: "sale_deduct",
        qtyDeltaBase: -10_000, // 10 kg * 1000 = 10,000 COGS
        unitCost: 1000,
        reason: "Sales",
        createdAt: karachiTs(today, 13, 0),
      })
      .run();
    db.insert(stockMovements)
      .values([
        {
          id: "waste-1",
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: itemA.id,
          kind: "waste",
          qtyDeltaBase: -1_500, // 1.5 kg * 800 = 1200
          unitCost: 800,
          reason: "Spoiled batch",
          actorId: "S-06",
          createdAt: karachiTs(today, 14, 0),
        },
        {
          id: "waste-2",
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: itemB.id,
          kind: "waste",
          qtyDeltaBase: -500, // 0.5 kg * 600 = 300
          unitCost: 600,
          reason: "Kitchen spill",
          actorId: "S-01",
          createdAt: karachiTs(today, 14, 30),
        },
      ])
      .run();

    const expectedCogs = Math.round(
      db
        .select({
          qtyDeltaBase: stockMovements.qtyDeltaBase,
          moveUnitCost: stockMovements.unitCost,
          baseScale: stockItems.baseScale,
          itemUnitCost: stockItems.unitCost,
        })
        .from(stockMovements)
        .innerJoin(stockItems, eq(stockMovements.stockItemId, stockItems.id))
        .where(
          and(
            eq(stockMovements.branchId, DEFAULT_BRANCH_ID),
            eq(stockMovements.kind, "sale_deduct"),
          ),
        )
        .all()
        .reduce((sum, m) => {
          const unitCost = m.moveUnitCost > 0 ? m.moveUnitCost : m.itemUnitCost;
          const scale = m.baseScale > 0 ? m.baseScale : 1;
          return sum + (Math.abs(m.qtyDeltaBase) / scale) * unitCost;
        }, 0),
    );
    expect(expectedCogs).toBeGreaterThanOrEqual(10_000);

    const wastage = (await fetchReport(managerCookie, "wastage", qs)).result;
    expect(kpiById(wastage, "cost").value).toBe(1500);
    expect(kpiById(wastage, "count").value).toBe(2);
    expect(kpiById(wastage, "pct").value).toBeCloseTo((1500 / expectedCogs) * 100, 4);
    expect(rowById(wastage, "waste-1").cells.cost).toBe(1200);
    expect(rowById(wastage, "waste-1").cells.qty).toBe(formatStockQty(1500, itemA.unit));
    expect(rowById(wastage, "waste-2").cells.cost).toBe(300);

    // stock-variance: compute exact ledger balance prior to count_adjust
    const sysABefore = db
      .select({ sum: sql<number>`COALESCE(SUM(${stockMovements.qtyDeltaBase}), 0)` })
      .from(stockMovements)
      .where(eq(stockMovements.stockItemId, itemA.id))
      .get()!.sum;
    const sysBBefore = db
      .select({ sum: sql<number>`COALESCE(SUM(${stockMovements.qtyDeltaBase}), 0)` })
      .from(stockMovements)
      .where(eq(stockMovements.stockItemId, itemB.id))
      .get()!.sum;

    db.insert(stockMovements)
      .values([
        {
          id: "cnt-a",
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: itemA.id,
          kind: "count_adjust",
          qtyDeltaBase: -2_000, // short 2 kg * 500 = -1000
          unitCost: 500,
          reason: "Physical count short",
          actorId: "S-02",
          createdAt: karachiTs(today, 16, 0),
        },
        {
          id: "cnt-b",
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: itemB.id,
          kind: "count_adjust",
          qtyDeltaBase: 1_000, // over 1 kg * 400 = +400
          unitCost: 400,
          reason: "Found extra bag",
          actorId: "S-02",
          createdAt: karachiTs(today, 16, 5),
        },
      ])
      .run();

    const variance = (await fetchReport(managerCookie, "stock-variance", qs)).result;
    expect(kpiById(variance, "net").value).toBe(-600);
    expect(kpiById(variance, "short").value).toBe(1);
    expect(kpiById(variance, "counts").value).toBe(2);
    const cntARow = rowById(variance, "cnt-a");
    expect(cntARow.cells.value).toBe(-1000);
    expect(cntARow.cells.system).toBe(formatStockQty(sysABefore, itemA.unit));
    expect(cntARow.cells.phys).toBe(formatStockQty(sysABefore - 2_000, itemA.unit));
    expect(Number(cntARow.cells.pct)).toBeCloseTo((-2_000 / sysABefore) * 100, 4);
    const cntBRow = rowById(variance, "cnt-b");
    expect(cntBRow.cells.value).toBe(400);
    expect(cntBRow.cells.system).toBe(formatStockQty(sysBBefore, itemB.unit));
    expect(cntBRow.cells.phys).toBe(formatStockQty(sysBBefore + 1_000, itemB.unit));
  });

  it("5. attendance: hours, late, absent, approved leave, OT, labor cost % of sales, and sales per labor hour", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const weekMon = shiftDate(mondayOfBusinessDate(today), -14); // 2 full weeks ago -> strictly past
    const weekSun = shiftDate(weekMon, 6);
    const qs = `from=${weekMon}&to=${weekSun}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    // S-06 (hourlyRate=1000): 6 days x 9h = 54h -> 48h regular + 6h OT
    // Regular = 48 * 1000 = 48,000; OT = 6 * 1000 * 1.5 = 9,000; Total = 57,000. Day 0 is 15m late.
    for (let i = 0; i < 6; i += 1) {
      const bdate = shiftDate(weekMon, i);
      const schedStart = karachiTs(bdate, 12, 0);
      const clockIn = i === 0 ? schedStart + 15 * MIN_MS : schedStart;
      const clockOut = clockIn + 9 * 60 * MIN_MS;
      db.insert(attendancePunches)
        .values({
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          memberId: "S-06",
          businessDate: bdate,
          scheduledStart: schedStart,
          scheduledEnd: schedStart + 9 * 60 * MIN_MS,
          clockIn,
          clockOut,
          breakMins: 0,
          status: "clocked_out",
          createdAt: schedStart,
          updatedAt: clockOut,
        })
        .run();
    }

    // S-03 (hourlyRate=400): 1 closed punch of 6h (=2,400), 1 scheduled absent day, 2 approved leave days
    const s3Day0 = shiftDate(weekMon, 0);
    const s3Start = karachiTs(s3Day0, 12, 0);
    db.insert(attendancePunches)
      .values([
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          memberId: "S-03",
          businessDate: s3Day0,
          scheduledStart: s3Start,
          scheduledEnd: s3Start + 6 * 60 * MIN_MS,
          clockIn: s3Start,
          clockOut: s3Start + 6 * 60 * MIN_MS,
          breakMins: 0,
          status: "clocked_out",
          createdAt: s3Start,
          updatedAt: s3Start + 6 * 60 * MIN_MS,
        },
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          memberId: "S-03",
          businessDate: shiftDate(weekMon, 1),
          scheduledStart: karachiTs(shiftDate(weekMon, 1), 12, 0),
          scheduledEnd: karachiTs(shiftDate(weekMon, 1), 20, 0),
          clockIn: null,
          clockOut: null,
          breakMins: 0,
          status: "scheduled",
          createdAt: karachiTs(shiftDate(weekMon, 1), 12, 0),
          updatedAt: karachiTs(shiftDate(weekMon, 1), 12, 0),
        },
      ])
      .run();
    db.insert(staffLeaves)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        memberId: "S-03",
        kind: "annual",
        isPaid: 1,
        fromDate: shiftDate(weekMon, 2),
        toDate: shiftDate(weekMon, 3),
        days: 2,
        reason: "Family event",
        status: "approved",
        createdById: "S-02",
        createdAt: s3Start,
        updatedAt: s3Start,
      })
      .run();

    // Exact net sales = 200,000 -> labor cost % = 59400 / 200000 * 100 = 29.7%, SPLH = round(200000 / 60) = 3333
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: shiftDate(weekMon, 2),
      openedAt: karachiTs(shiftDate(weekMon, 2), 19, 0),
      closedAt: karachiTs(shiftDate(weekMon, 2), 19, 30),
      subtotal: 200_000,
      discountAmount: 0,
      total: 200_000,
    });

    const att = (await fetchReport(managerCookie, "attendance", qs)).result;
    const s6 = rowById(att, "S-06");
    expect(s6.cells.hours).toBe(54);
    expect(s6.cells.overtimeHours).toBe(6);
    expect(s6.cells.overtimePay).toBe(9000);
    expect(s6.cells.laborCost).toBe(57_000);
    expect(s6.cells.late).toBe(1);
    expect(s6.cells.absent).toBe(0);

    const s3 = rowById(att, "S-03");
    expect(s3.cells.hours).toBe(6);
    expect(s3.cells.overtimeHours).toBe(0);
    expect(s3.cells.laborCost).toBe(2400);
    expect(s3.cells.absent).toBe(1);
    expect(s3.cells.leaveDays).toBe(2);

    expect(kpiById(att, "hours").value).toBe(60);
    expect(kpiById(att, "labor").value).toBe(59_400);
    expect(kpiById(att, "laborPct").value).toBeCloseTo((59_400 / 200_000) * 100, 4);
    expect(kpiById(att, "splh").value).toBe(Math.round(200_000 / 60));
  });

  it("6. tips-service, table-turnover, ticket-times & delivery: exact operational math", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    const tables = db
      .select()
      .from(diningTables)
      .where(eq(diningTables.branchId, DEFAULT_BRANCH_ID))
      .all();
    expect(tables.length).toBeGreaterThanOrEqual(2);
    const t1 = tables[0]!;
    const t2 = tables[1]!;

    // 2 dine-in orders (seated 40m and 60m -> avg 50m; covers 4 + 2 = 6; tips 250 + 150 = 400; svc 100 + 200 = 300)
    const d1 = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 13, 0),
      closedAt: karachiTs(today, 13, 40),
      serviceType: "dine-in",
      tableId: t1.id,
      tableNo: t1.tableNo,
      guests: 4,
      serverId: "S-03",
      subtotal: 2000,
      serviceCharge: 100,
      tipAmount: 250,
      total: 2100,
    });
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 19, 0),
      closedAt: karachiTs(today, 20, 0),
      serviceType: "dine-in",
      tableId: t2.id,
      tableNo: t2.tableNo,
      guests: 2,
      serverId: "S-04",
      subtotal: 4000,
      serviceCharge: 200,
      tipAmount: 150,
      total: 4200,
    });

    const tips = (await fetchReport(managerCookie, "tips-service", qs)).result;
    expect(kpiById(tips, "tips").value).toBe(400);
    expect(kpiById(tips, "service").value).toBe(300);
    expect(kpiById(tips, "both").value).toBe(700);
    expect(tips.note).toContain("Ayesha Rauf");

    const turnover = (await fetchReport(managerCookie, "table-turnover", qs)).result;
    expect(kpiById(turnover, "covers").value).toBe(6);
    expect(kpiById(turnover, "mins").value).toBeCloseTo(50, 4);
    expect(kpiById(turnover, "turns").value).toBeCloseTo(2 / tables.length, 4);
    expect(kpiById(turnover, "sales").value).toBe(6000);
    expect(rowById(turnover, t1.id).cells.mins).toBeCloseTo(40, 4);
    expect(rowById(turnover, t2.id).cells.mins).toBeCloseTo(60, 4);

    // ticket-times (kdsTarget seeded = 15): 10m, 20m, 35m + 1 void_kot of 99m (excl.)
    const tBase = karachiTs(today, 13, 0);
    db.insert(kitchenTickets)
      .values([
        {
          id: "kt-1",
          branchId: DEFAULT_BRANCH_ID,
          orderId: d1,
          ticketNo: "K-1",
          kind: "kot",
          station: "Kitchen",
          sourceLabel: t1.tableNo,
          serviceType: "dine-in",
          status: "ready",
          itemsJson: "[]",
          startedAt: tBase,
          preparingAt: tBase + 2 * MIN_MS,
          readyAt: tBase + 10 * MIN_MS,
        },
        {
          id: "kt-2",
          branchId: DEFAULT_BRANCH_ID,
          orderId: d1,
          ticketNo: "K-2",
          kind: "kot",
          station: "BBQ",
          sourceLabel: t1.tableNo,
          serviceType: "dine-in",
          status: "ready",
          itemsJson: "[]",
          startedAt: tBase,
          readyAt: tBase + 20 * MIN_MS,
        },
        {
          id: "kt-3",
          branchId: DEFAULT_BRANCH_ID,
          orderId: d1,
          ticketNo: "K-3",
          kind: "kot",
          station: "Kitchen",
          sourceLabel: t1.tableNo,
          serviceType: "dine-in",
          status: "ready",
          itemsJson: "[]",
          startedAt: tBase,
          readyAt: tBase + 35 * MIN_MS,
        },
        {
          id: "kt-void",
          branchId: DEFAULT_BRANCH_ID,
          orderId: d1,
          ticketNo: "VK-1",
          kind: "void_kot",
          station: "Kitchen",
          sourceLabel: t1.tableNo,
          serviceType: "dine-in",
          status: "ready",
          itemsJson: "[]",
          startedAt: tBase,
          readyAt: tBase + 99 * MIN_MS,
        },
      ])
      .run();

    const tickets = (await fetchReport(managerCookie, "ticket-times", qs)).result;
    expect(kpiById(tickets, "tickets").value).toBe(3);
    expect(kpiById(tickets, "avg").value).toBeCloseTo((10 + 20 + 35) / 3, 4);
    expect(rowById(tickets, "Kitchen").cells.avg).toBeCloseTo(22.5, 4);
    expect(tickets.total?.cells.median).toBe(20);
    expect(kpiById(tickets, "slowest").value).toBe(35);
    expect(kpiById(tickets, "latePct").value).toBeCloseTo((2 / 3) * 100, 4);
    expect(tickets.note).toContain("excluding void_kot");

    // delivery: Own (rider S-09 settled short -200, rider S-13 failed + unsettled COD 1500) + Foodpanda
    const settleId = "settle-w5-1";
    db.insert(riderSettlements)
      .values({
        id: settleId,
        branchId: DEFAULT_BRANCH_ID,
        shiftId,
        riderId: "S-09",
        businessDate: today,
        orderCount: 2,
        expectedCash: 3000,
        submittedCash: 2800,
        variance: -200,
        settledById: "S-02",
        settledAt: karachiTs(today, 21, 0),
        createdAt: karachiTs(today, 21, 0),
      })
      .run();
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 18, 0),
      closedAt: karachiTs(today, 18, 30),
      serviceType: "delivery",
      riderId: "S-09",
      dispatchStatus: "delivered",
      deliveredAt: karachiTs(today, 18, 30), // 30m
      codExpected: 1500,
      riderSettlementId: settleId,
      subtotal: 1500,
      total: 1500,
    });
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 19, 0),
      closedAt: karachiTs(today, 19, 40),
      serviceType: "delivery",
      riderId: "S-09",
      dispatchStatus: "delivered",
      deliveredAt: karachiTs(today, 19, 40), // 40m
      codExpected: 1500,
      riderSettlementId: settleId,
      subtotal: 1500,
      total: 1500,
    });
    // Failed delivery (rider S-13)
    db.insert(orders)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        billNo: nextSyntheticBillNo(),
        serviceType: "delivery",
        status: "cancelled",
        dispatchStatus: "failed",
        riderId: "S-13",
        subtotal: 800,
        total: 800,
        businessDate: today,
        openedAt: karachiTs(today, 18, 10),
        updatedAt: karachiTs(today, 18, 40),
      })
      .run();
    // Unsettled delivered COD order (rider S-13)
    db.insert(orders)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        billNo: nextSyntheticBillNo(),
        serviceType: "delivery",
        status: "open",
        dispatchStatus: "delivered",
        riderId: "S-13",
        codExpected: 1500,
        riderSettlementId: null,
        subtotal: 1500,
        total: 1500,
        businessDate: today,
        openedAt: karachiTs(today, 20, 0),
        deliveredAt: karachiTs(today, 20, 50), // 50m
        updatedAt: karachiTs(today, 20, 50),
      })
      .run();
    // Foodpanda delivered (20m)
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 17, 0),
      closedAt: karachiTs(today, 17, 20),
      serviceType: "foodpanda",
      dispatchStatus: "delivered",
      deliveredAt: karachiTs(today, 17, 20), // 20m
      subtotal: 1200,
      total: 1200,
      paymentMethod: "Foodpanda",
    });

    const del = (await fetchReport(managerCookie, "delivery", qs)).result;
    expect(kpiById(del, "delivered").value).toBe(4); // 2 + 1 unsettled + 1 foodpanda
    expect(kpiById(del, "failed").value).toBe(1);
    expect(kpiById(del, "mins").value).toBeCloseTo((30 + 40 + 50 + 20) / 4, 4);
    expect(kpiById(del, "codVar").value).toBe(-200);
    expect(del.channels?.map((c) => c.id)).toEqual(["delivery", "foodpanda"]);
    const s9Row = rowById(del, "rider:S-09");
    expect(s9Row.cells.codExpected).toBe(3000);
    expect(s9Row.cells.codSubmitted).toBe(2800);
    expect(s9Row.cells.variance).toBe(-200);
    expect(s9Row.cells.status).toBe("Short");
    const s13Row = rowById(del, "rider:S-13");
    expect(s13Row.cells.failed).toBe(1);
    expect(s13Row.cells.codExpected).toBe(1500);
    expect(s13Row.cells.status).toBe("Unsettled (1)");
    expect(rowById(del, "foodpanda").cells.orders).toBe(1);
  });

  it("7. reprint-price, kot-changes & user-activity: audit filtering, no double counting, and sensitive actions", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    const orderId = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 13, 0),
      closedAt: karachiTs(today, 13, 30),
      subtotal: 2000,
      total: 2000,
    });
    const ts = karachiTs(today, 14, 0);

    // Clear prior audit logs from login/openShift so counts are exact
    db.delete(auditLogs).run();

    db.insert(auditLogs)
      .values([
        {
          id: "aud-reprint",
          branchId: DEFAULT_BRANCH_ID,
          actorId: "S-05",
          approvedById: "S-02",
          kind: "bill_reprinted",
          entityType: "order",
          entityId: orderId,
          summary: "Reprinted bill",
          reason: "Customer lost slip",
          amount: 2000,
          createdAt: ts,
        },
        {
          id: "aud-bulk",
          branchId: DEFAULT_BRANCH_ID,
          actorId: "S-02",
          kind: "menu_bulk_price",
          entityType: "menu_section",
          summary: "Curries +5%",
          createdAt: ts + 1000,
        },
        {
          id: "aud-price",
          branchId: DEFAULT_BRANCH_ID,
          actorId: "S-02",
          kind: "menu_item_updated",
          entityType: "menu_item",
          entityId: "chk-karahi",
          summary: "Updated Chicken Karahi",
          metaJson: JSON.stringify({ oldPrice: 1500, newPrice: 1600 }),
          createdAt: ts + 2000,
        },
        {
          id: "aud-nonprice",
          branchId: DEFAULT_BRANCH_ID,
          actorId: "S-02",
          kind: "menu_item_updated",
          entityType: "menu_item",
          entityId: "naan",
          summary: "Updated Naan text",
          metaJson: JSON.stringify({ changedFields: ["description"] }),
          createdAt: ts + 3000,
        },
        {
          id: "aud-linevoid",
          branchId: DEFAULT_BRANCH_ID,
          actorId: "S-03",
          approvedById: "S-02",
          kind: "order_line_voided",
          entityType: "order_line",
          summary: "Voided 1x Tikka on #9001",
          reason: "Wrong table",
          amount: 450,
          metaJson: JSON.stringify({ orderId }),
          createdAt: ts + 4000,
        },
      ])
      .run();

    db.insert(kitchenTickets)
      .values([
        {
          id: "kc-1",
          branchId: DEFAULT_BRANCH_ID,
          orderId,
          ticketNo: "K-10",
          kind: "kot",
          station: "Kitchen",
          sourceLabel: "T-01",
          serviceType: "dine-in",
          status: "ready",
          itemsJson: JSON.stringify([{ qty: 1, name: "Karahi" }]),
          startedAt: ts,
        },
        {
          id: "kc-2",
          branchId: DEFAULT_BRANCH_ID,
          orderId,
          ticketNo: "K-11",
          kind: "kot",
          station: "BBQ",
          sourceLabel: "T-01",
          serviceType: "dine-in",
          status: "ready",
          itemsJson: JSON.stringify([{ qty: 1, name: "Tikka" }]),
          startedAt: ts + 1000,
        },
        {
          id: "kc-void",
          branchId: DEFAULT_BRANCH_ID,
          orderId,
          ticketNo: "VK-11",
          kind: "void_kot",
          station: "BBQ",
          sourceLabel: "T-01",
          serviceType: "dine-in",
          status: "new",
          itemsJson: JSON.stringify([{ qty: 1, name: "Tikka", note: "CANCEL: Wrong table" }]),
          startedAt: ts + 4000,
        },
      ])
      .run();

    const rp = (await fetchReport(managerCookie, "reprint-price", qs)).result;
    expect(kpiById(rp, "reprints").value).toBe(1);
    expect(kpiById(rp, "bulk").value).toBe(1);
    expect(kpiById(rp, "itemEdits").value).toBe(1); // non-price excluded
    expect(rp.rows.find((r) => r.id === "aud-nonprice")).toBeUndefined();
    expect(rp.total?.cells.amount).toBe(2000);
    expect(rp.note).toContain("1 non-price menu item update(s) excluded");

    const kc = (await fetchReport(managerCookie, "kot-changes", qs)).result;
    expect(kpiById(kc, "voidKots").value).toBe(1);
    expect(kpiById(kc, "lineVoids").value).toBe(1);
    expect(kpiById(kc, "rate").value).toBeCloseTo(50, 4); // 1 void_kot / 2 kot
    expect(kc.total?.cells.amount).toBe(450); // no double count!
    expect(kpiById(kc, "top").sub).toBe("Wrong table");

    const ua = (await fetchReport(managerCookie, "user-activity", qs)).result;
    expect(kpiById(ua, "n").value).toBe(5);
    expect(kpiById(ua, "users").value).toBe(3); // S-02, S-03, S-05
    expect(kpiById(ua, "sens").value).toBe(5); // all 5 kinds are sensitive
    expect(kpiById(ua, "top").sub).toBe("Faisal Mirza");
  });

  it("8. top-customers, customer-history & loyalty-credit: walk-in share, maskPhones toggle, loyalty tx & credit payments", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);
    const db = getDb();

    const phoneA = "03001234567";
    const phoneB = "03219876543";
    db.insert(customers)
      .values([
        {
          id: "cust-w5-a",
          homeBranchId: DEFAULT_BRANCH_ID,
          name: "Zain Customer",
          phone: phoneA,
          area: "Gulberg",
          creditLimit: 5000,
          creditBalance: 4500, // 90% -> Near limit
          loyaltyPoints: 100,
          createdAt: karachiTs(today, 12, 0),
          updatedAt: karachiTs(today, 12, 0),
        },
        {
          id: "cust-w5-b",
          homeBranchId: DEFAULT_BRANCH_ID,
          name: "Hina Customer",
          phone: phoneB,
          area: "DHA",
          creditLimit: 1000,
          creditBalance: 0,
          loyaltyPoints: 50,
          createdAt: karachiTs(today, 12, 0),
          updatedAt: karachiTs(today, 12, 0),
        },
      ])
      .run();

    // 4 closed orders: 2 for A (one refunded Rs 300), 1 for B, 1 walk-in -> walk-in share = 25%
    const a1 = insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 13, 0),
      closedAt: karachiTs(today, 13, 20),
      customerId: "cust-w5-a",
      subtotal: 2000,
      discountAmount: 200,
      total: 2088,
    });
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 18, 0),
      closedAt: karachiTs(today, 18, 25),
      customerId: "cust-w5-a",
      serviceType: "delivery",
      subtotal: 1500,
      total: 1740,
    });
    db.insert(orderRefunds)
      .values({
        id: newId(),
        orderId: a1,
        branchId: DEFAULT_BRANCH_ID,
        shiftId,
        amount: 300,
        method: "Cash",
        reason: "Late item",
        actorId: "S-02",
        createdAt: karachiTs(today, 14, 0),
      })
      .run();
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 19, 0),
      closedAt: karachiTs(today, 19, 20),
      customerId: "cust-w5-b",
      subtotal: 1000,
      total: 1160,
    });
    insertClosedSyntheticOrder({
      shiftId,
      businessDate: today,
      openedAt: karachiTs(today, 20, 0),
      closedAt: karachiTs(today, 20, 15),
      customerId: null, // walk-in
      subtotal: 800,
      total: 928,
    });

    // Masked phones (default seeded = true)
    const tcMasked = (await fetchReport(managerCookie, "top-customers", qs)).result;
    expect(kpiById(tcMasked, "n").value).toBe(2);
    expect(kpiById(tcMasked, "walkIn").value).toBeCloseTo(25, 4);
    expect(rowById(tcMasked, "cust-w5-a").cells.orders).toBe(2);
    expect(rowById(tcMasked, "cust-w5-a").cells.spend).toBe(3000); // (2000-200) + 1500 - 300
    expect(rowById(tcMasked, "cust-w5-a").sub).toContain("•••");
    expect(rowById(tcMasked, "cust-w5-a").sub).not.toContain(phoneA);

    const chMasked = (await fetchReport(managerCookie, "customer-history", qs)).result;
    expect(kpiById(chMasked, "orders").value).toBe(3); // walk-in excluded
    expect(kpiById(chMasked, "customers").value).toBe(2);
    expect(chMasked.rows.every((r) => String(r.cells.phone).includes("•••"))).toBe(true);
    expect(chMasked.rows.some((r) => String(r.cells.phone).includes(phoneA))).toBe(false);

    // Unmasked phones (maskPhones = false)
    setMaskPhones(false);
    const tcOpen = (await fetchReport(managerCookie, "top-customers", qs)).result;
    expect(rowById(tcOpen, "cust-w5-a").sub).toContain(phoneA);
    const chOpen = (await fetchReport(managerCookie, "customer-history", qs)).result;
    expect(chOpen.rows.some((r) => r.cells.phone === phoneA)).toBe(true);

    // Loyalty transactions + customer credit payment
    db.insert(loyaltyTransactions)
      .values([
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          customerId: "cust-w5-a",
          orderId: a1,
          kind: "earn",
          pointsDelta: 120,
          balanceAfter: 120,
          rupeeValue: 0,
          actorId: "S-02",
          createdAt: karachiTs(today, 13, 20),
        },
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          customerId: "cust-w5-a",
          orderId: a1,
          kind: "redeem",
          pointsDelta: -50,
          balanceAfter: 70,
          rupeeValue: 50,
          actorId: "S-02",
          createdAt: karachiTs(today, 18, 25),
        },
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          customerId: "cust-w5-a",
          orderId: a1,
          kind: "refund_reverse",
          pointsDelta: -20,
          balanceAfter: 50,
          rupeeValue: 0,
          actorId: "S-02",
          createdAt: karachiTs(today, 14, 0),
        },
      ])
      .run();
    db.insert(customerCreditPayments)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        shiftId,
        customerId: "cust-w5-a",
        amount: 1500,
        method: "Cash",
        actorId: "S-02",
        createdAt: karachiTs(today, 16, 0),
      })
      .run();

    const lc = (await fetchReport(managerCookie, "loyalty-credit", qs)).result;
    expect(kpiById(lc, "earned").value).toBe(120);
    expect(kpiById(lc, "redeemed").value).toBe(50);
    expect(kpiById(lc, "collected").value).toBe(1500);
    const lcA = rowById(lc, "cust-w5-a");
    expect(lcA.cells.earned).toBe(120);
    expect(lcA.cells.redeemed).toBe(50);
    expect(lcA.cells.reversed).toBe(20);
    expect(lcA.cells.collected).toBe(1500);
    expect(lcA.cells.owed).toBe(4500);
    expect(lcA.cells.status).toBe("Near limit");
  });

  it("9. Honest Empty-State Check: fresh DB returns 200 with 0 rows, honest note, and zero NaN", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;

    const emptyTargets = [
      "stock-variance",
      "wastage",
      "ticket-times",
      "modifiers",
      "deal-sales",
      "top-customers",
    ] as const;

    // Sanity: verify DB really has no deals, counts, waste, tickets, or orders
    const db = getDb();
    expect(db.select().from(orders).all().length).toBe(0);
    expect(db.select().from(kitchenTickets).all().length).toBe(0);
    expect(db.select().from(menuItems).where(and(eq(menuItems.isDeal, 1), isNull(menuItems.deletedAt))).all().length).toBe(0);

    for (const reportId of emptyTargets) {
      const data = await fetchReport(managerCookie, reportId, qs);
      const res = data.result;
      assertReportClean(reportId, res);
      expect(res.rows.length, `${reportId} should have 0 rows on fresh DB`).toBe(0);
      expect(res.total, `${reportId} should have no fake total row`).toBeUndefined();
      expect(res.note && res.note.trim().length > 0, `${reportId} honest note`).toBe(true);
    }
  });
});
