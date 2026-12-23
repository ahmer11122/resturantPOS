import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
import { GET as reportOverviewGet } from "@/app/api/reports/overview/route";
import { POST as shiftCashMovePost } from "@/app/api/shifts/[id]/cash-move/route";
import { POST as shiftClosePost } from "@/app/api/shifts/[id]/close/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import { LIVE_REPORT_IDS, REPORTS } from "@/lib/report-defs";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { stockMovements } from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

let tmpDir: string;
let prevDbPath: string | undefined;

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
  lines: Array<{ menuItemId: string; variantId?: string; qty: number }>,
  serviceType: "dine-in" | "takeaway" = "dine-in",
): Promise<{ id: string; billNo: number; subtotal: number }> {
  const res = await ordersPost(
    lanReq("/api/orders", {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body: { serviceType, guests: 2, sendNow: true, lines },
    }),
    {},
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as {
    data: { order: { id: string; billNo: number; subtotal: number } };
  }).data.order;
}

async function payOrder(
  cookie: string,
  orderId: string,
  body: { method: "Cash" | "Card"; discountPct?: number; tipAmount?: number },
): Promise<{
  subtotal: number;
  discountAmount: number;
  serviceCharge: number;
  packagingFee: number;
  taxBps: number;
  taxAmount: number;
  total: number;
  tipAmount: number;
}> {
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
  return ((await res.json()) as {
    data: {
      order: {
        subtotal: number;
        discountAmount: number;
        serviceCharge: number;
        packagingFee: number;
        taxBps: number;
        taxAmount: number;
        total: number;
        tipAmount: number;
      };
    };
  }).data.order;
}

async function queryReport(cookie: string, reportId: string, qs = "") {
  const res = await reportByIdGet(
    lanReq(`/api/reports/${reportId}${qs ? `?${qs}` : ""}`, { cookie }),
    { params: Promise.resolve({ reportId }) },
  );
  return res;
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice11-"));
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

describe("SLICE-11 Live SQL Reports (40 IDs preserved, 20 live), RBAC & Slim Overview", () => {
  it("1. Preserves all 40 report IDs and matches exact rupee totals on sales-summary, payment-methods, tax-summary, z-report, and shift-report", async () => {
    expect(REPORTS.length).toBe(40);
    expect(LIVE_REPORT_IDS.size).toBe(20);

    const managerCookie = await loginAs("S-02", "1234");
    const today = getBusinessDate(Date.now(), "04:00", "Asia/Karachi");
    const qs = `from=${today}&to=${today}&compare=none`;

    const shiftId = await openShift(managerCookie, 10_000);

    // Order 1: Dine-in, Cash (16% tax), 0% discount
    const o1 = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }]);
    const paid1 = await payOrder(managerCookie, o1.id, { method: "Cash" });
    expect(paid1.taxBps).toBe(1600);

    // Order 2: Dine-in, Card (5% tax), 10% discount, Rs 100 tip
    const o2 = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "full", qty: 1 }]);
    const paid2 = await payOrder(managerCookie, o2.id, {
      method: "Card",
      discountPct: 10,
      tipAmount: 100,
    });
    expect(paid2.taxBps).toBe(500);

    // Partial Cash refund of Rs 200 on Order 1
    const refundRes = await billRefundPost(
      lanReq(`/api/bills/${o1.id}/refund`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: 200, method: "Cash", reason: "Delayed serve" },
      }),
      { params: Promise.resolve({ id: o1.id }) },
    );
    expect(refundRes.status).toBe(200);

    // Drawer cash_out of Rs 500
    const cashMoveRes = await shiftCashMovePost(
      lanReq(`/api/shifts/${shiftId}/cash-move`, {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "cash_out", amount: 500, reason: "Ice delivery" },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(cashMoveRes.status).toBe(201);

    // Close shift with variance = -50
    const expectedCash = 10_000 + paid1.total - 500 - 200;
    const countedCash = expectedCash - 50;
    const closeRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash, carryOpenOrders: true, notes: "Short Rs 50 during drawer count" },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(closeRes.status).toBe(200);

    const expectedGross = paid1.subtotal + paid2.subtotal;
    const expectedDiscounts = paid1.discountAmount + paid2.discountAmount;
    const expectedRefunds = 200;
    const expectedNet = expectedGross - expectedDiscounts - expectedRefunds;
    const expectedTaxHigh = paid1.taxAmount;
    const expectedTaxLow = paid2.taxAmount;
    const expectedTaxTotal = expectedTaxHigh + expectedTaxLow;
    const expectedCollected = paid1.total + paid2.total + paid2.tipAmount;

    // 1a. sales-summary
    const salesRes = await queryReport(managerCookie, "sales-summary", qs);
    expect(salesRes.status).toBe(200);
    const sales = (await salesRes.json()) as {
      data: { result: { live: boolean; total: { cells: Record<string, number> } } };
    };
    expect(sales.data.result.live).toBe(true);
    expect(sales.data.result.total.cells.gross).toBe(expectedGross);
    expect(sales.data.result.total.cells.discounts).toBe(expectedDiscounts);
    expect(sales.data.result.total.cells.refunds).toBe(expectedRefunds);
    expect(sales.data.result.total.cells.net).toBe(expectedNet);
    expect(sales.data.result.total.cells.orders).toBe(2);

    // 1b. payment-methods
    const payRes = await queryReport(managerCookie, "payment-methods", qs);
    expect(payRes.status).toBe(200);
    const payData = (await payRes.json()) as {
      data: {
        result: {
          live: boolean;
          rows: Array<{ id: string; cells: { amount: number; count: number } }>;
          total: { cells: { amount: number; count: number } };
        };
      };
    };
    expect(payData.data.result.live).toBe(true);
    const cashRow = payData.data.result.rows.find((r) => r.id === "Cash")!;
    const cardRow = payData.data.result.rows.find((r) => r.id === "Card")!;
    expect(cashRow.cells.amount).toBe(paid1.total);
    expect(cardRow.cells.amount).toBe(paid2.total + paid2.tipAmount);
    expect(payData.data.result.total.cells.amount).toBe(expectedCollected);
    expect(payData.data.result.total.cells.count).toBe(2);

    // 1c. tax-summary
    const taxRes = await queryReport(managerCookie, "tax-summary", qs);
    expect(taxRes.status).toBe(200);
    const taxData = (await taxRes.json()) as {
      data: { result: { live: boolean; total: { cells: Record<string, number> } } };
    };
    expect(taxData.data.result.live).toBe(true);
    expect(taxData.data.result.total.cells.high).toBe(expectedTaxHigh);
    expect(taxData.data.result.total.cells.low).toBe(expectedTaxLow);
    expect(taxData.data.result.total.cells.tax).toBe(expectedTaxTotal);
    expect(taxData.data.result.total.cells.invoices).toBe(2);

    // 1d. z-report
    const zRes = await queryReport(managerCookie, "z-report", qs);
    expect(zRes.status).toBe(200);
    const zData = (await zRes.json()) as {
      data: { result: { live: boolean; total: { cells: Record<string, number> } } };
    };
    expect(zData.data.result.live).toBe(true);
    expect(zData.data.result.total.cells.collected).toBe(expectedCollected);
    expect(zData.data.result.total.cells.net).toBe(expectedNet);
    expect(zData.data.result.total.cells.tax).toBe(expectedTaxTotal);
    expect(zData.data.result.total.cells.tips).toBe(100);
    expect(zData.data.result.total.cells.expected).toBe(expectedCash);
    expect(zData.data.result.total.cells.counted).toBe(countedCash);
    expect(zData.data.result.total.cells.over).toBe(-50);

    // 1e. shift-report
    const shiftRepRes = await queryReport(managerCookie, "shift-report", qs);
    expect(shiftRepRes.status).toBe(200);
    const shiftRep = (await shiftRepRes.json()) as {
      data: { result: { live: boolean; rows: Array<{ cells: Record<string, number | string> }> } };
    };
    expect(shiftRep.data.result.live).toBe(true);
    expect(shiftRep.data.result.rows.length).toBe(1);
    expect(shiftRep.data.result.rows[0]!.cells.expected).toBe(expectedCash);
    expect(shiftRep.data.result.rows[0]!.cells.counted).toBe(countedCash);
    expect(shiftRep.data.result.rows[0]!.cells.over).toBe(-50);
  });

  it("2. Serves live SQL data for x-report, discounts-comps, void-orders, refunds, stock-levels, consumption, and expenses", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = getBusinessDate(Date.now(), "04:00", "Asia/Karachi");
    const qs = `from=${today}&to=${today}&compare=none`;

    await openShift(managerCookie, 8_000);

    // Discounted closed order (triggers sale_deduct stock movements too!)
    const o1 = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }]);
    const paid1 = await payOrder(managerCookie, o1.id, { method: "Cash", discountPct: 10 });

    // Cancelled order (appears in void-orders)
    const o2 = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }]);
    const cancelRes = await orderCancelPost(
      lanReq(`/api/orders/${o2.id}/cancel`, {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Guest left" },
      }),
      { params: Promise.resolve({ id: o2.id }) },
    );
    expect(cancelRes.status).toBe(200);

    // Refund on o1
    const refRes = await billRefundPost(
      lanReq(`/api/bills/${o1.id}/refund`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: 150, method: "Cash", reason: "Spill" },
      }),
      { params: Promise.resolve({ id: o1.id }) },
    );
    expect(refRes.status).toBe(200);

    // Approved bank expense
    const expRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Cooking oil drums",
          vendor: "Metro",
          category: "ing",
          payMethod: "bank",
          amount: 4500,
        },
      }),
      {},
    );
    expect(expRes.status).toBe(201);

    // x-report
    const xJson = (await (await queryReport(managerCookie, "x-report", qs)).json()) as {
      data: { result: { live: boolean; kpis: Array<{ id: string; value: number }> } };
    };
    expect(xJson.data.result.live).toBe(true);
    expect(xJson.data.result.kpis.find((k) => k.id === "drawer")?.value).toBe(
      8_000 + paid1.total - 150,
    );

    // discounts-comps
    const discJson = (await (await queryReport(managerCookie, "discounts-comps", qs)).json()) as {
      data: { result: { live: boolean; rows: unknown[]; total: { cells: { amount: number } } } };
    };
    expect(discJson.data.result.live).toBe(true);
    expect(discJson.data.result.rows.length).toBe(1);
    expect(discJson.data.result.total.cells.amount).toBe(paid1.discountAmount);

    // void-orders
    const voidJson = (await (await queryReport(managerCookie, "void-orders", qs)).json()) as {
      data: { result: { live: boolean; rows: unknown[]; kpis: Array<{ id: string; value: number }> } };
    };
    expect(voidJson.data.result.live).toBe(true);
    expect(voidJson.data.result.rows.length).toBe(1);
    expect(voidJson.data.result.kpis.find((k) => k.id === "count")?.value).toBe(1);

    // refunds
    const refJson = (await (await queryReport(managerCookie, "refunds", qs)).json()) as {
      data: { result: { live: boolean; total: { cells: { refunds: number; refundCount: number; voidCount: number } } } };
    };
    expect(refJson.data.result.live).toBe(true);
    expect(refJson.data.result.total.cells.refunds).toBe(150);
    expect(refJson.data.result.total.cells.refundCount).toBe(1);
    expect(refJson.data.result.total.cells.voidCount).toBe(1);

    // stock-levels
    const stockJson = (await (await queryReport(managerCookie, "stock-levels", qs)).json()) as {
      data: { result: { live: boolean; rows: unknown[]; kpis: Array<{ id: string; value: number }> } };
    };
    expect(stockJson.data.result.live).toBe(true);
    expect(stockJson.data.result.rows.length).toBeGreaterThan(0);
    expect(stockJson.data.result.kpis.find((k) => k.id === "value")?.value).toBeGreaterThan(0);

    // consumption
    const saleDeductCount = getDb()
      .select()
      .from(stockMovements)
      .all()
      .filter((m) => m.branchId === DEFAULT_BRANCH_ID && m.kind === "sale_deduct").length;
    const consJson = (await (await queryReport(managerCookie, "consumption", qs)).json()) as {
      data: { result: { live: boolean; rows: unknown[] } };
    };
    expect(consJson.data.result.live).toBe(true);
    if (saleDeductCount > 0) {
      expect(consJson.data.result.rows.length).toBeGreaterThan(0);
    }

    // expenses
    const expJson = (await (await queryReport(managerCookie, "expenses", qs)).json()) as {
      data: { result: { live: boolean; total: { cells: { amount: number } } } };
    };
    expect(expJson.data.result.live).toBe(true);
    expect(expJson.data.result.total.cells.amount).toBe(4500);
  });

  it("3. Enforces RBAC (403) across overview, full reports, cashier shift-only reports, and exports", async () => {
    const waiterCookie = await loginAs("S-03", "3333");
    const riderCookie = await loginAs("S-09", "7777");
    const cashierCookie = await loginAs("S-05", "2222");

    // Waiter & Rider blocked from overview, reports, and export
    expect((await reportOverviewGet(lanReq("/api/reports/overview", { cookie: waiterCookie }), {})).status).toBe(403);
    expect((await queryReport(waiterCookie, "sales-summary")).status).toBe(403);
    expect((await queryReport(waiterCookie, "z-report")).status).toBe(403);
    expect((await reportExportGet(lanReq("/api/reports/export?reportId=sales-summary&format=csv", { cookie: waiterCookie }), {})).status).toBe(403);

    expect((await reportOverviewGet(lanReq("/api/reports/overview", { cookie: riderCookie }), {})).status).toBe(403);
    expect((await queryReport(riderCookie, "shift-report")).status).toBe(403);

    // Cashier (dayClose, no reports perm) CAN read shift/x/z & overview, but NOT finance/sales/stock/audit
    expect((await reportOverviewGet(lanReq("/api/reports/overview", { cookie: cashierCookie }), {})).status).toBe(200);
    for (const id of ["shift-report", "x-report", "z-report"]) {
      expect((await queryReport(cashierCookie, id)).status).toBe(200);
    }
    for (const id of [
      "sales-summary",
      "payment-methods",
      "tax-summary",
      "expenses",
      "void-orders",
      "refunds",
      "discounts-comps",
      "stock-levels",
      "consumption",
      "pnl",
    ]) {
      expect((await queryReport(cashierCookie, id)).status).toBe(403);
    }
    expect(
      (await reportExportGet(lanReq("/api/reports/export?reportId=tax-summary&format=xlsx", { cookie: cashierCookie }), {})).status,
    ).toBe(403);
  });

  it("4. Returns 501 NOT_CONNECTED (never fake data) for unconnected report IDs and 404 for removed/unknown IDs", async () => {
    const managerCookie = await loginAs("S-02", "1234");

    for (const id of ["kpi-dashboard", "top-customers", "deal-sales", "modifiers", "attendance"]) {
      const res = await queryReport(managerCookie, id);
      expect(res.status).toBe(501);
      const json = (await res.json()) as { ok: false; error: { code: string } };
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe("NOT_CONNECTED");

      const expRes = await reportExportGet(
        lanReq(`/api/reports/export?reportId=${id}&format=xlsx`, { cookie: managerCookie }),
        {},
      );
      expect(expRes.status).toBe(501);
    }

    for (const id of ["branch-terminal", "does-not-exist"]) {
      const unknownRes = await queryReport(managerCookie, id);
      expect(unknownRes.status).toBe(404);
      expect(((await unknownRes.json()) as { error: { code: string } }).error.code).toBe(
        "REPORT_NOT_FOUND",
      );
    }
  });

  it("5. Returns live Overview SQL metrics and valid XLSX / CSV exports", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = getBusinessDate(Date.now(), "04:00", "Asia/Karachi");

    await openShift(managerCookie, 5_000);
    const o1 = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 2 }]);
    const paid1 = await payOrder(managerCookie, o1.id, { method: "Cash" });

    // Live Overview
    const ovRes = await reportOverviewGet(lanReq("/api/reports/overview", { cookie: managerCookie }), {});
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      data: {
        today: { netSales: number; orderCount: number; taxAmount: number };
        history30d: Array<{ date: string; sales: number; bills: number }>;
        series: { day: { points: unknown[] }; week: { points: unknown[] }; month: { points: unknown[] } };
        topDishes: { today: Array<{ id: string; sold: number }> };
      };
    };
    expect(ov.data.today.netSales).toBe(paid1.subtotal - paid1.discountAmount);
    expect(ov.data.today.orderCount).toBe(1);
    expect(ov.data.today.taxAmount).toBe(paid1.taxAmount);
    expect(ov.data.history30d.length).toBe(30);
    expect(ov.data.series.day.points.length).toBe(18);
    expect(ov.data.series.week.points.length).toBe(7);
    expect(ov.data.series.month.points.length).toBe(30);
    expect(ov.data.topDishes.today[0]?.id).toBe("chk-karahi");
    expect(ov.data.topDishes.today[0]?.sold).toBe(2);

    // XLSX export
    const xlsxRes = await reportExportGet(
      lanReq(`/api/reports/export?reportId=sales-summary&from=${today}&to=${today}&compare=none&format=xlsx`, {
        cookie: managerCookie,
      }),
      {},
    );
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(xlsxRes.headers.get("content-disposition")).toContain(`sales-summary-${today}.xlsx`);
    const bytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    expect(Buffer.from(bytes).toString("latin1")).toContain("xl/worksheets/sheet1.xml");

    // CSV export
    const csvRes = await reportExportGet(
      lanReq(`/api/reports/export?reportId=tax-summary&from=${today}&to=${today}&compare=none&format=csv`, {
        cookie: managerCookie,
      }),
      {},
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csv = await csvRes.text();
    expect(csv).toContain("Total");
    expect(csv).toContain(String(paid1.taxAmount));
  });
});
