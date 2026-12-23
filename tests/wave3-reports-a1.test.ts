import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, inArray, isNull } from "drizzle-orm";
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
import { POST as shiftCashMovePost } from "@/app/api/shifts/[id]/cash-move/route";
import { POST as shiftClosePost } from "@/app/api/shifts/[id]/close/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { ReportResult } from "@/lib/report-core";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  dishRecipes,
  expenses,
  menuItems,
  orderLines,
  orderRefunds,
  orders,
  qrOrders,
  stockItems,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";
const A1_REPORT_IDS = [
  "item-sales",
  "category-sales",
  "top-slow",
  "sales-by-hour",
  "sales-by-type",
  "cash-drawer",
  "staff-sales",
  "pnl",
] as const;

let tmpDir: string;
let prevDbPath: string | undefined;

type ReportApiPayload = {
  data: {
    reportId: string;
    range: { from: string; to: string };
    prevRange: { from: string; to: string } | null;
    result: ReportResult;
  };
};

type PaidOrder = {
  id: string;
  subtotal: number;
  discountAmount: number;
  serviceCharge: number;
  packagingFee: number;
  taxBps: number;
  taxAmount: number;
  total: number;
  tipAmount: number;
};

type OrderLineSpec = {
  menuItemId: string;
  variantId?: string;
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
  serviceType: "dine-in" | "takeaway" | "delivery" | "foodpanda" = "dine-in",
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
  const order = (
    (await res.json()) as {
      data: { order: Omit<PaidOrder, "id"> & { id: string } };
    }
  ).data.order;
  return order;
}

async function refundOrder(
  cookie: string,
  orderId: string,
  body: { amount: number; method: "Cash" | "Card" | "Foodpanda"; reason: string },
): Promise<string> {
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
  const json = (await res.json()) as { data: { refund?: { id: string } } };
  return json.data.refund?.id ?? "";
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

async function fetchReport(cookie: string, reportId: string, qs: string): Promise<ReportResult> {
  const res = await reportByIdGet(
    lanReq(`/api/reports/${reportId}?${qs}`, { cookie }),
    { params: Promise.resolve({ reportId }) },
  );
  expect(res.status).toBe(200);
  const json = (await res.json()) as ReportApiPayload;
  expect(json.data.result.live).toBe(true);
  return json.data.result;
}

function todayBusinessDate(): string {
  return getBusinessDate(Date.now(), "04:00", "Asia/Karachi");
}

/**
 * Returns a UTC epoch ms inside `businessDate` (dayClosesAt = "04:00", Asia/Karachi).
 * Hours 00:00-03:59 PKT belong to the previous businessDate.
 */
function karachiTs(businessDate: string, karachiHour: number, minute = 15): number {
  const [y, m, d] = businessDate.split("-").map(Number);
  const dayOffset = karachiHour < 4 ? 1 : 0;
  return Date.UTC(y, m - 1, d + dayOffset, karachiHour - 5, minute, 0, 0);
}

function firstVariantId(variantsJson: string): string | undefined {
  try {
    const parsed = JSON.parse(variantsJson) as Array<{ id?: unknown }>;
    if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0]?.id === "string") {
      return parsed[0].id;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function highestVariantId(variantsJson: string): string | undefined {
  try {
    const parsed = JSON.parse(variantsJson) as Array<{ id?: unknown; price?: unknown }>;
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    let best: { id: string; price: number } | undefined;
    for (const v of parsed) {
      if (typeof v?.id === "string" && typeof v?.price === "number") {
        if (!best || v.price > best.price) best = { id: v.id, price: v.price };
      }
    }
    return best?.id;
  } catch {
    return undefined;
  }
}

function insertCustomLine(
  orderId: string,
  name: string,
  unitPrice: number,
  unitCost: number,
  qty: number,
): void {
  const db = getDb();
  const extraGross = unitPrice * qty;
  db.insert(orderLines)
    .values({
      id: newId(),
      orderId,
      menuItemId: null,
      variantId: null,
      name,
      detail: "Open item",
      addOnsJson: "[]",
      station: "Kitchen",
      unitPrice,
      unitCost,
      qty,
      sentQty: qty,
      voidedQty: 0,
      roundNo: 1,
      note: "",
      createdAt: Date.now(),
    })
    .run();

  const existing = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!existing) throw new Error(`Order ${orderId} not found`);
  db.update(orders)
    .set({
      subtotal: existing.subtotal + extraGross,
      total: existing.total + extraGross,
    })
    .where(eq(orders.id, orderId))
    .run();
}

function setOrderTimestamps(orderId: string, tsMs: number): void {
  getDb()
    .update(orders)
    .set({ openedAt: tsMs, closedAt: tsMs, updatedAt: tsMs })
    .where(eq(orders.id, orderId))
    .run();
}

function setRefundTimestamp(orderId: string, tsMs: number): void {
  getDb()
    .update(orderRefunds)
    .set({ createdAt: tsMs })
    .where(eq(orderRefunds.orderId, orderId))
    .run();
}

function rowById(result: ReportResult, id: string) {
  const row = result.rows.find((r) => r.id === id);
  expect(row, `Missing row "${id}" in report`).toBeDefined();
  return row!;
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wave3-a1-"));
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

describe("Wave 3 A1 Weekly Reports, Filters & Exports", () => {
  it("1. item-sales & category-sales: computes qty, gross, proportional discount share, net, % share, cost, margin %, and Custom / Open bucket", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 10_000);

    // Order 1: multi-item order with 10% discount to test integer PKR largest-remainder allocation
    const o1 = await createOrder(managerCookie, [
      { menuItemId: "chk-karahi", variantId: "half", qty: 1 },
      { menuItemId: "mtn-karahi", variantId: "half", qty: 1 },
      { menuItemId: "naan", qty: 3 },
    ]);
    const paid1 = await payOrder(managerCookie, o1.id, { method: "Cash", discountPct: 10 });

    // Order 2: biryani + unlinked open-price custom line
    const o2 = await createOrder(managerCookie, [
      { menuItemId: "chk-biryani", variantId: "single", qty: 2 },
    ]);
    insertCustomLine(o2.id, "Chef Special Platter", 1200, 400, 1);
    const paid2 = await payOrder(managerCookie, o2.id, { method: "Card" });

    const o1Lines = getDb()
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, o1.id))
      .all();
    const o2Lines = getDb()
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, o2.id))
      .all();

    const itemResult = await fetchReport(managerCookie, "item-sales", qs);
    const totalGross = paid1.subtotal + paid2.subtotal;
    const totalDiscount = paid1.discountAmount + paid2.discountAmount;
    const totalNet = totalGross - totalDiscount;

    // Verify proportional discount share sums exactly to order discount and matches each line
    const o1ItemIds = ["chk-karahi", "mtn-karahi", "naan"];
    let sumDiscO1 = 0;
    for (const id of o1ItemIds) {
      const line = o1Lines.find((l) => l.menuItemId === id)!;
      const row = rowById(itemResult, id);
      const gross = line.unitPrice * line.qty;
      const disc = Number(row.cells.disc);
      const net = Number(row.cells.net);
      const cost = Number(row.cells.cost);
      const expectedCost = line.unitCost * line.qty;
      const expectedMargin = ((net - expectedCost) / net) * 100;
      sumDiscO1 += disc;

      expect(row.cells.qty).toBe(line.qty);
      expect(row.cells.gross).toBe(gross);
      expect(disc).toBeGreaterThanOrEqual(Math.floor((paid1.discountAmount * gross) / paid1.subtotal));
      expect(disc).toBeLessThanOrEqual(Math.ceil((paid1.discountAmount * gross) / paid1.subtotal));
      expect(net).toBe(gross - disc);
      expect(cost).toBe(expectedCost);
      expect(Number(row.cells.margin)).toBeCloseTo(expectedMargin, 4);
    }
    expect(sumDiscO1).toBe(paid1.discountAmount);

    // Verify custom/open item row
    const customRow = rowById(itemResult, "custom:Chef Special Platter");
    expect(customRow.sub).toBe("Custom / Open");
    expect(customRow.cells.qty).toBe(1);
    expect(customRow.cells.gross).toBe(1200);
    expect(customRow.cells.disc).toBe(0);
    expect(customRow.cells.net).toBe(1200);
    expect(customRow.cells.cost).toBe(400);
    expect(Number(customRow.cells.margin)).toBeCloseTo(((1200 - 400) / 1200) * 100, 4);

    // Verify totals on item-sales
    expect(itemResult.total?.cells.gross).toBe(totalGross);
    expect(itemResult.total?.cells.disc).toBe(totalDiscount);
    expect(itemResult.total?.cells.net).toBe(totalNet);
    const totalExpectedCost =
      [...o1Lines, ...o2Lines].reduce((s, l) => s + l.unitCost * l.qty, 0);
    expect(itemResult.total?.cells.cost).toBe(totalExpectedCost);
    expect(Number(itemResult.total?.cells.margin)).toBeCloseTo(
      ((totalNet - totalExpectedCost) / totalNet) * 100,
      4,
    );

    // Verify share % appears accurately in item-sales CSV export
    const itemCsvRes = await reportExportGet(
      lanReq(`/api/reports/export?reportId=item-sales&${qs}&format=csv`, { cookie: managerCookie }),
      {},
    );
    expect(itemCsvRes.status).toBe(200);
    const itemCsv = await itemCsvRes.text();
    const customSharePct = ((1200 / totalNet) * 100).toFixed(1);
    expect(itemCsv).toContain(`${customSharePct}%`);

    // Verify category-sales rollup + Custom / Open bucket + share %
    const catResult = await fetchReport(managerCookie, "category-sales", qs);
    const curriesRow = rowById(catResult, "curries");
    const chkRow = rowById(itemResult, "chk-karahi");
    const mtnRow = rowById(itemResult, "mtn-karahi");
    expect(curriesRow.cells.qty).toBe(Number(chkRow.cells.qty) + Number(mtnRow.cells.qty));
    expect(curriesRow.cells.gross).toBe(Number(chkRow.cells.gross) + Number(mtnRow.cells.gross));
    expect(curriesRow.cells.disc).toBe(Number(chkRow.cells.disc) + Number(mtnRow.cells.disc));
    expect(curriesRow.cells.net).toBe(Number(chkRow.cells.net) + Number(mtnRow.cells.net));
    expect(curriesRow.cells.cost).toBe(Number(chkRow.cells.cost) + Number(mtnRow.cells.cost));

    const customCat = rowById(catResult, "custom");
    expect(customCat.label).toBe("Custom / Open");
    expect(customCat.cells.qty).toBe(1);
    expect(customCat.cells.net).toBe(1200);
    expect(customCat.cells.cost).toBe(400);

    expect(catResult.total?.cells.net).toBe(totalNet);
    const topCat = catResult.rows[0]!;
    const topShareRounded = Math.round((Number(topCat.cells.net) / totalNet) * 100);
    expect(catResult.kpis.find((k) => k.id === "top")?.sub).toBe(
      `${topCat.label} · ${topShareRounded}% share`,
    );

    const catCsvRes = await reportExportGet(
      lanReq(`/api/reports/export?reportId=category-sales&${qs}&format=csv`, { cookie: managerCookie }),
      {},
    );
    expect(catCsvRes.status).toBe(200);
    const catCsv = await catCsvRes.text();
    const curriesSharePct = ((Number(curriesRow.cells.net) / totalNet) * 100).toFixed(1);
    expect(catCsv).toContain(`${curriesSharePct}%`);
  });

  it("2. top-slow: returns Top 10 / Bottom 10 union by qty & net plus active zero-sales items flagged 'Zero sales' (excluding soft-deleted items)", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 10_000);

    const db = getDb();
    const allActive = db
      .select({
        id: menuItems.id,
        name: menuItems.name,
        basePrice: menuItems.basePrice,
        soldOut: menuItems.soldOut,
        variantsJson: menuItems.variantsJson,
      })
      .from(menuItems)
      .where(isNull(menuItems.deletedAt))
      .all();
    expect(allActive.length).toBeGreaterThan(24);

    // Soft-delete one unused menu item to ensure deleted items are excluded from zero-sales dead weight
    const deletedCandidate = allActive[allActive.length - 1]!;
    db.update(menuItems)
      .set({ deletedAt: Date.now() })
      .where(eq(menuItems.id, deletedCandidate.id))
      .run();

    const activePool = allActive.slice(0, allActive.length - 1);
    const orderablePool = activePool.filter((m) => m.soldOut === 0);
    const sortedByPrice = [...orderablePool].sort((a, b) => a.basePrice - b.basePrice);
    const cheapest = sortedByPrice[0]!;
    const priciest = sortedByPrice[sortedByPrice.length - 1]!;

    // Sell 22 distinct orderable items: cheapest at qty=30 (high qty, low net) and priciest at qty=1 (low qty, high net)
    const middlePool = sortedByPrice.slice(1, 21);
    const specs: Array<{ id: string; variantId?: string; qty: number }> = [
      { id: cheapest.id, variantId: firstVariantId(cheapest.variantsJson), qty: 30 },
      { id: priciest.id, variantId: highestVariantId(priciest.variantsJson), qty: 1 },
      ...middlePool.map((item, idx) => ({
        id: item.id,
        variantId: firstVariantId(item.variantsJson),
        qty: (idx % 3) + 2,
      })),
    ];

    let expectedTotalQty = 0;
    let expectedTotalNet = 0;
    for (let i = 0; i < specs.length; i += 8) {
      const chunk = specs.slice(i, i + 8);
      const order = await createOrder(
        managerCookie,
        chunk.map((s) => ({ menuItemId: s.id, variantId: s.variantId, qty: s.qty })),
      );
      const paid = await payOrder(managerCookie, order.id, { method: "Cash" });
      expectedTotalQty += chunk.reduce((s, x) => s + x.qty, 0);
      expectedTotalNet += paid.subtotal - paid.discountAmount;
    }

    const soldIds = new Set(specs.map((s) => s.id));
    const expectedZeroIds = activePool.filter((m) => !soldIds.has(m.id)).map((m) => m.id);
    expect(expectedZeroIds.length).toBeGreaterThan(0);

    const res = await fetchReport(managerCookie, "top-slow", qs);

    // Best seller by qty must be the high-qty cheapest item
    expect(res.kpis.find((k) => k.id === "top")?.value).toBe(30);
    expect(res.kpis.find((k) => k.id === "top")?.sub).toContain(cheapest.name);

    // Slowest sold includes qty=1 items; priciest must still be flagged as a Top 10 earner by net if ranked top 10
    const cheapestRow = rowById(res, cheapest.id);
    expect(cheapestRow.cells.status).toBe("Top seller");
    expect(cheapestRow.cells.qtyRank).toBe(1);

    const priciestRow = rowById(res, priciest.id);
    expect(priciestRow.cells.qty).toBe(1);
    expect(Number(priciestRow.cells.netRank)).toBeLessThanOrEqual(10);
    expect(priciestRow.cells.status).toBe("Top seller");
    expect(String(priciestRow.cells.list)).toContain("Top 10");

    // Zero-sales active dead-weight flagged strictly as "Zero sales" with bad tone
    const zeroRows = res.rows.filter((r) => r.cells.status === "Zero sales");
    expect(zeroRows.map((r) => r.id).sort()).toEqual([...expectedZeroIds].sort());
    for (const zr of zeroRows) {
      expect(zr.cells.qty).toBe(0);
      expect(zr.cells.net).toBe(0);
      expect(zr.tones?.status).toBe("bad");
    }
    expect(res.kpis.find((k) => k.id === "zero")?.value).toBe(expectedZeroIds.length);

    // Soft-deleted item must not appear anywhere in top-slow
    expect(res.rows.find((r) => r.id === deletedCandidate.id)).toBeUndefined();

    // Totals cover ALL 22 sold items (including any middle-ranked omitted rows)
    expect(res.total?.cells.qty).toBe(expectedTotalQty);
    expect(res.total?.cells.net).toBe(expectedTotalNet);
    expect(res.total?.label).toBe(`All sold items (${specs.length})`);
  });

  it("3. sales-by-hour: groups sales in Asia/Karachi hours, handles late-night rollover, busiest hour KPI, and avg bill", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 5_000);

    const oLunch = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }]);
    const pLunch = await payOrder(managerCookie, oLunch.id, { method: "Cash" });
    setOrderTimestamps(oLunch.id, karachiTs(today, 13, 15));

    const oAfternoon = await createOrder(managerCookie, [{ menuItemId: "naan", qty: 4 }]);
    const pAfternoon = await payOrder(managerCookie, oAfternoon.id, { method: "Cash" });
    setOrderTimestamps(oAfternoon.id, karachiTs(today, 16, 15));

    const oDinner1 = await createOrder(managerCookie, [{ menuItemId: "mtn-karahi", variantId: "full", qty: 1 }]);
    const pDinner1 = await payOrder(managerCookie, oDinner1.id, { method: "Card" });
    setOrderTimestamps(oDinner1.id, karachiTs(today, 20, 10));

    const oDinner2 = await createOrder(managerCookie, [{ menuItemId: "chk-biryani", variantId: "full", qty: 1 }]);
    const pDinner2 = await payOrder(managerCookie, oDinner2.id, { method: "Cash" });
    setOrderTimestamps(oDinner2.id, karachiTs(today, 20, 45));

    const oLate1 = await createOrder(managerCookie, [{ menuItemId: "tikka", qty: 1 }]);
    const pLate1 = await payOrder(managerCookie, oLate1.id, { method: "Cash" });
    setOrderTimestamps(oLate1.id, karachiTs(today, 23, 20));

    // 01:15 PKT belongs to the same businessDate when dayClosesAt = "04:00"
    const oLate2 = await createOrder(managerCookie, [{ menuItemId: "chai", qty: 2 }]);
    const pLate2 = await payOrder(managerCookie, oLate2.id, { method: "Cash" });
    setOrderTimestamps(oLate2.id, karachiTs(today, 1, 15));

    const netOf = (p: PaidOrder) => p.subtotal - p.discountAmount;
    const dinnerNet = netOf(pDinner1) + netOf(pDinner2);
    const lateNet = netOf(pLate1) + netOf(pLate2);
    const totalNet =
      netOf(pLunch) + netOf(pAfternoon) + dinnerNet + lateNet;

    const res = await fetchReport(managerCookie, "sales-by-hour", qs);
    expect(res.rows.map((r) => r.id)).toEqual(["01", "13", "16", "20", "23"]);

    const h20 = rowById(res, "20");
    expect(h20.cells.orders).toBe(2);
    expect(h20.cells.net).toBe(dinnerNet);
    expect(h20.cells.avg).toBe(Math.round(dinnerNet / 2));
    expect(h20.best).toBe(true);

    const h01 = rowById(res, "01");
    expect(h01.cells.orders).toBe(1);
    expect(h01.cells.net).toBe(netOf(pLate2));
    expect(h01.cells.avg).toBe(netOf(pLate2));

    expect(res.kpis.find((k) => k.id === "peak")?.value).toBe(dinnerNet);
    expect(res.kpis.find((k) => k.id === "peak")?.sub).toBe("8 PM – 9 PM · 2 orders");
    expect(res.kpis.find((k) => k.id === "lunch")?.value).toBe(netOf(pLunch));
    expect(res.kpis.find((k) => k.id === "dinner")?.value).toBe(dinnerNet);
    expect(res.kpis.find((k) => k.id === "dinner")?.sub).toContain(
      `Rs ${lateNet.toLocaleString("en-PK")}`,
    );

    expect(res.total?.cells.orders).toBe(6);
    expect(res.total?.cells.net).toBe(totalNet);
    expect(res.total?.cells.avg).toBe(Math.round(totalNet / 6));
  });

  it("4. sales-by-type: splits Dine-in POS vs Dine-in QR (accepted qr_orders.linkedOrderId only), Takeaway, Delivery, Foodpanda with channel-scoped refunds", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 10_000);

    const oPos = await createOrder(
      managerCookie,
      [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
      "dine-in",
    );
    const pPos = await payOrder(managerCookie, oPos.id, { method: "Cash" });

    const oQr = await createOrder(
      managerCookie,
      [{ menuItemId: "mtn-karahi", variantId: "half", qty: 1 }],
      "dine-in",
    );
    const pQr = await payOrder(managerCookie, oQr.id, { method: "Card" });

    const oTake = await createOrder(
      managerCookie,
      [{ menuItemId: "chk-biryani", variantId: "single", qty: 1 }],
      "takeaway",
    );
    const pTake = await payOrder(managerCookie, oTake.id, { method: "Cash" });

    const oDel = await createOrder(
      managerCookie,
      [{ menuItemId: "tikka", qty: 2 }],
      "delivery",
    );
    const pDel = await payOrder(managerCookie, oDel.id, { method: "Cash" });

    const oFp = await createOrder(
      managerCookie,
      [{ menuItemId: "zinger", qty: 2 }],
      "foodpanda",
    );
    const pFp = await payOrder(managerCookie, oFp.id, { method: "Foodpanda" });

    const now = Date.now();
    const db = getDb();
    // Accepted QR order links oQr -> dine-in-qr
    db.insert(qrOrders)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        orderNo: 1,
        tableNo: "T-01",
        guests: 2,
        guestName: "Ali",
        linesJson: "[]",
        total: pQr.total,
        status: "accepted",
        linkedOrderId: oQr.id,
        createdAt: now,
        decidedAt: now,
      })
      .run();
    // Declined QR order linked to oPos must NOT move oPos into dine-in-qr
    db.insert(qrOrders)
      .values({
        id: newId(),
        branchId: DEFAULT_BRANCH_ID,
        orderNo: 2,
        tableNo: "T-02",
        guests: 2,
        guestName: "Sara",
        linesJson: "[]",
        total: pPos.total,
        status: "declined",
        declineReason: "Sold out",
        linkedOrderId: oPos.id,
        createdAt: now,
        decidedAt: now,
      })
      .run();

    await refundOrder(managerCookie, oQr.id, { amount: 120, method: "Card", reason: "Slow dish" });
    await refundOrder(managerCookie, oDel.id, { amount: 80, method: "Cash", reason: "Missing drink" });
    await refundOrder(managerCookie, oFp.id, { amount: 50, method: "Foodpanda", reason: "Promo adj" });

    const netPos = pPos.subtotal - pPos.discountAmount;
    const netQr = pQr.subtotal - pQr.discountAmount - 120;
    const netTake = pTake.subtotal - pTake.discountAmount;
    const netDel = pDel.subtotal - pDel.discountAmount - 80;
    const netFp = pFp.subtotal - pFp.discountAmount - 50;

    const res = await fetchReport(managerCookie, "sales-by-type", qs);
    expect(rowById(res, "dine-in-pos").cells.net).toBe(netPos);
    expect(rowById(res, "dine-in-qr").cells.net).toBe(netQr);
    expect(rowById(res, "takeaway").cells.net).toBe(netTake);
    expect(rowById(res, "delivery").cells.net).toBe(netDel);
    expect(rowById(res, "foodpanda").cells.net).toBe(netFp);
    expect(res.total?.cells.orders).toBe(5);
    expect(res.total?.cells.net).toBe(netPos + netQr + netTake + netDel + netFp);

    // Channel filter keeps only Dine-in POS + Dine-in QR with QR refund scoped
    const dineInOnly = await fetchReport(managerCookie, "sales-by-type", `${qs}&channels=dine-in`);
    expect(dineInOnly.rows.map((r) => r.id)).toEqual(["dine-in-pos", "dine-in-qr"]);
    expect(dineInOnly.total?.cells.orders).toBe(2);
    expect(dineInOnly.total?.cells.net).toBe(netPos + netQr);
  });

  it("5. cash-drawer: reconciles float, cash sales, cash-in, cash-out, cash refunds (excluding card), expected vs counted, variance, and no-sale count", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 10_000);

    const oCash = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }]);
    const pCash = await payOrder(managerCookie, oCash.id, { method: "Cash" });

    const oCard = await createOrder(managerCookie, [{ menuItemId: "mtn-karahi", variantId: "half", qty: 1 }]);
    await payOrder(managerCookie, oCard.id, { method: "Card" });

    // Cash-in, cash-out, and 2 no-sale drawer openings
    expect(
      (
        await shiftCashMovePost(
          lanReq(`/api/shifts/${shiftId}/cash-move`, {
            method: "POST",
            cookie: managerCookie,
            body: { kind: "cash_in", amount: 1_200, reason: "Change float" },
          }),
          { params: Promise.resolve({ id: shiftId }) },
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await shiftCashMovePost(
          lanReq(`/api/shifts/${shiftId}/cash-move`, {
            method: "POST",
            cookie: managerCookie,
            body: { kind: "cash_out", amount: 700, reason: "Ice & lemons" },
          }),
          { params: Promise.resolve({ id: shiftId }) },
        )
      ).status,
    ).toBe(201);
    for (const reason of ["Check drawer", "Customer change"]) {
      expect(
        (
          await shiftCashMovePost(
            lanReq(`/api/shifts/${shiftId}/cash-move`, {
              method: "POST",
              cookie: managerCookie,
              body: { kind: "no_sale", amount: 0, reason },
            }),
            { params: Promise.resolve({ id: shiftId }) },
          )
        ).status,
      ).toBe(201);
    }

    // Partial Cash refund reduces expected cash; Card refund must NOT reduce cash drawer
    await refundOrder(managerCookie, oCash.id, { amount: 300, method: "Cash", reason: "Spill" });
    await refundOrder(managerCookie, oCard.id, { amount: 200, method: "Card", reason: "Card adj" });

    const expectedCash = 10_000 + pCash.total + 1_200 - 700 - 300;
    const countedCash = expectedCash - 150;
    const closeRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash, carryOpenOrders: true, notes: "Short Rs 150" },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(closeRes.status).toBe(200);

    const res = await fetchReport(managerCookie, "cash-drawer", qs);
    const shiftRow = rowById(res, `shift:${shiftId}`);
    expect(shiftRow.cells.status).toBe("Short");
    expect(shiftRow.cells.float).toBe(10_000);
    expect(shiftRow.cells.cashSales).toBe(pCash.total);
    expect(shiftRow.cells.cashIn).toBe(1_200);
    expect(shiftRow.cells.cashOut).toBe(700);
    expect(shiftRow.cells.cashRefunds).toBe(300);
    expect(shiftRow.cells.expected).toBe(expectedCash);
    expect(shiftRow.cells.counted).toBe(countedCash);
    expect(shiftRow.cells.over).toBe(-150);
    expect(shiftRow.cells.noSale).toBe(2);

    // Move detail rows are listed separately and excluded from shift totals to prevent double-counting
    const moveRows = res.rows.filter((r) => r.id.startsWith("move:"));
    expect(moveRows.length).toBe(4);
    for (const mr of moveRows) expect(mr.subtotal).toBe(true);

    expect(res.total?.label).toBe("1 shift");
    expect(res.total?.cells.expected).toBe(expectedCash);
    expect(res.total?.cells.counted).toBe(countedCash);
    expect(res.total?.cells.over).toBe(-150);
    expect(res.total?.cells.cashIn).toBe(1_200);
    expect(res.total?.cells.cashOut).toBe(700);
    expect(res.total?.cells.cashRefunds).toBe(300);
    expect(res.total?.cells.noSale).toBe(2);

    expect(res.kpis.find((k) => k.id === "in")?.value).toBe(1_200);
    expect(res.kpis.find((k) => k.id === "out")?.value).toBe(700);
    expect(res.kpis.find((k) => k.id === "refunds")?.value).toBe(300);
    expect(res.kpis.find((k) => k.id === "short")?.value).toBe(-150);
    expect(res.kpis.find((k) => k.id === "nosale")?.value).toBe(2);
  });

  it("6. staff-sales: attributes dine-in to waiter, takeaway to cashier, and places voids & refunds beside performance", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const cashierCookie = await loginAs("S-05", "2222");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 5_000);

    // Waiter creates dine-in order, cashier settles it -> attributed to waiter (S-03)
    const oWaiter = await createOrder(
      waiterCookie,
      [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
      "dine-in",
    );
    const pWaiter = await payOrder(cashierCookie, oWaiter.id, { method: "Cash" });

    // Cashier creates and pays takeaway order with discount -> attributed to cashier (S-05)
    const oCashier = await createOrder(
      cashierCookie,
      [{ menuItemId: "mtn-karahi", variantId: "half", qty: 1 }],
      "takeaway",
    );
    const pCashier = await payOrder(cashierCookie, oCashier.id, {
      method: "Cash",
      discountPct: 10,
    });

    // Manager cancels/voids an order and issues a refund on oCashier -> sits beside S-02
    const oVoid = await createOrder(
      waiterCookie,
      [{ menuItemId: "tikka", qty: 1 }],
      "dine-in",
    );
    const voidRowBefore = getDb().select().from(orders).where(eq(orders.id, oVoid.id)).get()!;
    await cancelOrder(managerCookie, oVoid.id, "Guest changed mind");
    await refundOrder(managerCookie, oCashier.id, {
      amount: 150,
      method: "Cash",
      reason: "Delay",
    });

    const res = await fetchReport(managerCookie, "staff-sales", qs);

    const waiterRow = rowById(res, "S-03");
    expect(waiterRow.cells.orders).toBe(1);
    expect(waiterRow.cells.net).toBe(pWaiter.subtotal - pWaiter.discountAmount);
    expect(waiterRow.cells.discounts).toBe(0);
    expect(waiterRow.cells.voidCount).toBe(0);
    expect(waiterRow.cells.refundCount).toBe(0);

    const cashierRow = rowById(res, "S-05");
    expect(cashierRow.cells.orders).toBe(1);
    expect(cashierRow.cells.net).toBe(pCashier.subtotal - pCashier.discountAmount);
    expect(cashierRow.cells.discounts).toBe(pCashier.discountAmount);
    expect(cashierRow.cells.voidCount).toBe(0);
    expect(cashierRow.cells.refundCount).toBe(0);

    const managerRow = rowById(res, "S-02");
    expect(managerRow.cells.orders).toBe(0);
    expect(managerRow.cells.voidCount).toBe(1);
    expect(managerRow.cells.voidValue).toBe(
      voidRowBefore.total > 0 ? voidRowBefore.total : voidRowBefore.subtotal,
    );
    expect(managerRow.cells.refundCount).toBe(1);
    expect(managerRow.cells.refundAmount).toBe(150);
    expect(managerRow.tones?.voidCount).toBe("warn");
    expect(managerRow.tones?.refundCount).toBe("warn");

    // staffIds slices staff-sales accurately
    const waiterOnly = await fetchReport(managerCookie, "staff-sales", `${qs}&staffIds=S-03`);
    expect(waiterOnly.rows.map((r) => r.id)).toEqual(["S-03"]);
  });

  it("7. pnl: computes Net Sales + Service Charge − recipe COGS − OpEx (excluding ing/bev/pack double-count) with exact missing-recipe estimate note", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 10_000);

    const db = getDb();
    // Remove dish_recipes for 2 sold dishes so P&L must emit exact plural missing-recipe note
    db.delete(dishRecipes)
      .where(inArray(dishRecipes.menuItemId, ["mtn-karahi", "naan"]))
      .run();

    // Order 1: recipe-backed dish + serviceCharge + tip (tip & tax excluded from revenue)
    const o1 = await createOrder(
      managerCookie,
      [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
      "dine-in",
    );
    const p1 = await payOrder(managerCookie, o1.id, { method: "Cash", tipAmount: 100 });
    const serviceCharge = 250;
    db.update(orders)
      .set({ serviceCharge, total: p1.total + serviceCharge })
      .where(eq(orders.id, o1.id))
      .run();

    // Order 2: 2 dishes without recipes -> fallback unitCost / costPrice
    const o2 = await createOrder(
      managerCookie,
      [
        { menuItemId: "mtn-karahi", variantId: "half", qty: 1 },
        { menuItemId: "naan", qty: 2 },
      ],
      "takeaway",
    );
    const p2 = await payOrder(managerCookie, o2.id, { method: "Card", discountPct: 10 });

    await refundOrder(managerCookie, o1.id, { amount: 100, method: "Cash", reason: "Cold" });

    // Compute expected COGS straight from dish_recipes * stock_items for chk-karahi + fallback for mtn-karahi & naan
    const karahiLine = db
      .select()
      .from(orderLines)
      .where(and(eq(orderLines.orderId, o1.id), eq(orderLines.menuItemId, "chk-karahi")))
      .get()!;
    const karahiRecipes = db
      .select()
      .from(dishRecipes)
      .where(eq(dishRecipes.menuItemId, "chk-karahi"))
      .all();
    expect(karahiRecipes.length).toBeGreaterThan(0);

    const variantRecs = karahiLine.variantId
      ? karahiRecipes.filter((r) => r.variantId === karahiLine.variantId)
      : [];
    const activeRecs =
      variantRecs.length > 0 ? variantRecs : karahiRecipes.filter((r) => r.variantId === null);

    let recipeCostFloat = 0;
    for (const r of activeRecs) {
      const stock = db
        .select()
        .from(stockItems)
        .where(and(eq(stockItems.branchId, DEFAULT_BRANCH_ID), eq(stockItems.sku, r.stockSku)))
        .get();
      if (stock && stock.baseScale > 0) {
        recipeCostFloat += (r.qtyBasePerUnit / stock.baseScale) * stock.unitCost * karahiLine.qty;
      }
    }

    const o2Lines = db.select().from(orderLines).where(eq(orderLines.orderId, o2.id)).all();
    let fallbackCostFloat = 0;
    for (const l of o2Lines) {
      const item = db.select().from(menuItems).where(eq(menuItems.id, l.menuItemId!)).get()!;
      fallbackCostFloat += l.qty * (l.unitCost > 0 ? l.unitCost : item.costPrice);
    }
    const expectedCogs = Math.round(recipeCostFloat + fallbackCostFloat);

    // Seed approved OpEx, approved stock purchases (ing/bev/pack), and a pending OpEx (excluded)
    const expInputs: Array<{ title: string; category: string; amount: number; status?: "pending" }> = [
      { title: "Monthly rent", category: "rent", amount: 5_000 },
      { title: "Electricity bill", category: "util", amount: 1_500 },
      { title: "Chicken bulk", category: "ing", amount: 3_000 },
      { title: "Soft drink crates", category: "bev", amount: 1_000 },
      { title: "Takeaway boxes", category: "pack", amount: 500 },
      { title: "AC repair quote", category: "rep", amount: 900, status: "pending" },
    ];
    for (const e of expInputs) {
      const expRes = await expensesPost(
        lanReq("/api/expenses", {
          method: "POST",
          cookie: managerCookie,
          body: {
            title: e.title,
            vendor: "Vendor",
            category: e.category,
            payMethod: "bank",
            amount: e.amount,
          },
        }),
        {},
      );
      expect(expRes.status).toBe(201);
      if (e.status === "pending") {
        const expId = ((await expRes.json()) as { data: { expense: { id: string } } }).data.expense.id;
        db.update(expenses).set({ status: "pending" }).where(eq(expenses.id, expId)).run();
      }
    }

    const expectedNetSales = p1.subtotal + p2.subtotal - p1.discountAmount - p2.discountAmount - 100;
    const expectedRevenue = expectedNetSales + serviceCharge;
    const expectedGrossProfit = expectedRevenue - expectedCogs;
    const expectedOpex = 6_500;
    const expectedNetProfit = expectedGrossProfit - expectedOpex;
    const expectedMissingNote = "Recipe-based estimate · 2 sold dishes have no recipe";

    const res = await fetchReport(managerCookie, "pnl", qs);
    expect(rowById(res, "net").cells.amount).toBe(expectedNetSales);
    expect(rowById(res, "service").cells.amount).toBe(serviceCharge);
    expect(rowById(res, "revenue").cells.amount).toBe(expectedRevenue);
    expect(rowById(res, "cogs").cells.amount).toBe(-expectedCogs);
    expect(rowById(res, "cogs").sub).toBe(expectedMissingNote);
    expect(res.kpis.find((k) => k.id === "cogs")?.sub).toBe(expectedMissingNote);
    expect(rowById(res, "gross").cells.amount).toBe(expectedGrossProfit);
    expect(rowById(res, "opex").cells.amount).toBe(-expectedOpex);
    expect(rowById(res, "profit").cells.amount).toBe(expectedNetProfit);

    // Stock purchases (ing/bev/pack) appear ONLY in memo-purchases and never in opex rows
    expect(res.rows.find((r) => r.id === "opex:ing")).toBeUndefined();
    expect(res.rows.find((r) => r.id === "opex:bev")).toBeUndefined();
    expect(res.rows.find((r) => r.id === "opex:pack")).toBeUndefined();
    expect(res.rows.find((r) => r.id === "opex:rep")).toBeUndefined();
    expect(rowById(res, "memo-purchases").cells.amount).toBe(4_500);
  });

  it("8. server filters: staffIds, categories, and dayparts slice sales-summary, item-sales, and refunds (plus channel-filtered refunds fix)", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiter1Cookie = await loginAs("S-03", "3333");
    const waiter2Cookie = await loginAs("S-04", "3334");
    const cashierCookie = await loginAs("S-05", "2222");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    await openShift(managerCookie, 10_000);

    // Order A: dine-in, waiter S-03, curries (chk-karahi), lunch (13:15 PKT) + refund Rs 100 at 13:30 PKT
    const oA = await createOrder(
      waiter1Cookie,
      [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
      "dine-in",
    );
    const pA = await payOrder(managerCookie, oA.id, { method: "Cash" });
    setOrderTimestamps(oA.id, karachiTs(today, 13, 15));
    await refundOrder(managerCookie, oA.id, { amount: 100, method: "Cash", reason: "Lunch refund" });
    setRefundTimestamp(oA.id, karachiTs(today, 13, 30));

    // Order B: takeaway, cashier S-05, breads (naan), afternoon (16:15 PKT) + refund Rs 50 at 16:30 PKT
    const oB = await createOrder(cashierCookie, [{ menuItemId: "naan", qty: 4 }], "takeaway");
    const pB = await payOrder(cashierCookie, oB.id, { method: "Cash" });
    setOrderTimestamps(oB.id, karachiTs(today, 16, 15));
    await refundOrder(managerCookie, oB.id, { amount: 50, method: "Cash", reason: "Afternoon refund" });
    setRefundTimestamp(oB.id, karachiTs(today, 16, 30));

    // Order C: dine-in, waiter S-04, mixed curries + breads, dinner (20:15 PKT) with 10% discount
    const oC = await createOrder(
      waiter2Cookie,
      [
        { menuItemId: "mtn-karahi", variantId: "half", qty: 1 },
        { menuItemId: "roti", qty: 5 },
      ],
      "dine-in",
    );
    const pC = await payOrder(managerCookie, oC.id, { method: "Card", discountPct: 10 });
    setOrderTimestamps(oC.id, karachiTs(today, 20, 15));

    // Order D: delivery, cashier S-05, rice (chk-biryani), late (01:15 PKT) + refund Rs 75 at 01:30 PKT
    const oD = await createOrder(
      cashierCookie,
      [{ menuItemId: "chk-biryani", variantId: "single", qty: 2 }],
      "delivery",
    );
    const pD = await payOrder(cashierCookie, oD.id, { method: "Cash" });
    setOrderTimestamps(oD.id, karachiTs(today, 1, 15));
    await refundOrder(managerCookie, oD.id, { amount: 75, method: "Cash", reason: "Late refund" });
    setRefundTimestamp(oD.id, karachiTs(today, 1, 30));

    // Order E: cancelled delivery order at dinner (20:30 PKT)
    const oE = await createOrder(cashierCookie, [{ menuItemId: "tikka", qty: 1 }], "delivery");
    await cancelOrder(managerCookie, oE.id, "No answer");
    setOrderTimestamps(oE.id, karachiTs(today, 20, 30));

    const rotiLine = getDb()
      .select()
      .from(orderLines)
      .where(and(eq(orderLines.orderId, oC.id), eq(orderLines.menuItemId, "roti")))
      .get()!;
    const rotiGross = rotiLine.unitPrice * rotiLine.qty;

    // 8a. staffIds filter
    const salesS03 = await fetchReport(managerCookie, "sales-summary", `${qs}&staffIds=S-03`);
    expect(salesS03.total?.cells.orders).toBe(1);
    expect(salesS03.total?.cells.gross).toBe(pA.subtotal);
    expect(salesS03.total?.cells.refunds).toBe(100);
    expect(salesS03.total?.cells.net).toBe(pA.subtotal - 100);

    const itemsS05 = await fetchReport(managerCookie, "item-sales", `${qs}&staffIds=S-05`);
    expect(itemsS05.rows.map((r) => r.id).sort()).toEqual(["chk-biryani", "naan"]);
    expect(itemsS05.total?.cells.gross).toBe(pB.subtotal + pD.subtotal);

    const refundsS03 = await fetchReport(managerCookie, "refunds", `${qs}&staffIds=S-03`);
    expect(refundsS03.total?.cells.refunds).toBe(100);
    expect(refundsS03.total?.cells.refundCount).toBe(1);
    expect(refundsS03.total?.cells.voidCount).toBe(0);

    // 8b. categories filter (breads -> naan from oB + proportional roti share from oC; refunds excluded on sales-summary)
    const salesBreads = await fetchReport(managerCookie, "sales-summary", `${qs}&categories=breads`);
    expect(salesBreads.total?.cells.orders).toBe(2);
    expect(salesBreads.total?.cells.gross).toBe(pB.subtotal + rotiGross);
    const expectedRotiDisc = Math.min(
      rotiGross,
      Math.min(pC.discountAmount, Math.round(pC.discountAmount * (rotiGross / pC.subtotal))),
    );
    expect(salesBreads.total?.cells.discounts).toBe(expectedRotiDisc);
    expect(salesBreads.total?.cells.refunds).toBe(0);
    expect(salesBreads.total?.cells.net).toBe(pB.subtotal + rotiGross - expectedRotiDisc);

    const itemsBreads = await fetchReport(managerCookie, "item-sales", `${qs}&categories=breads`);
    expect(itemsBreads.rows.map((r) => r.id).sort()).toEqual(["naan", "roti"]);

    // 8c. dayparts filter across all 4 dayparts on sales-summary, item-sales, and refunds
    const expectedByDaypart: Array<{
      dp: string;
      orders: number;
      items: string[];
      refunds: number;
      refundCount: number;
      voidCount: number;
    }> = [
      { dp: "lunch", orders: 1, items: ["chk-karahi"], refunds: 100, refundCount: 1, voidCount: 0 },
      { dp: "afternoon", orders: 1, items: ["naan"], refunds: 50, refundCount: 1, voidCount: 0 },
      { dp: "dinner", orders: 1, items: ["mtn-karahi", "roti"], refunds: 0, refundCount: 0, voidCount: 1 },
      { dp: "late", orders: 1, items: ["chk-biryani"], refunds: 75, refundCount: 1, voidCount: 0 },
    ];
    for (const exp of expectedByDaypart) {
      const s = await fetchReport(managerCookie, "sales-summary", `${qs}&dayparts=${exp.dp}`);
      expect(s.total?.cells.orders, `sales-summary daypart=${exp.dp}`).toBe(exp.orders);
      expect(s.total?.cells.refunds, `sales-summary refunds daypart=${exp.dp}`).toBe(exp.refunds);

      const itRep = await fetchReport(managerCookie, "item-sales", `${qs}&dayparts=${exp.dp}`);
      expect(itRep.rows.map((r) => r.id).sort(), `item-sales daypart=${exp.dp}`).toEqual(exp.items);

      const rf = await fetchReport(managerCookie, "refunds", `${qs}&dayparts=${exp.dp}`);
      expect(rf.total?.cells.refunds, `refunds amount daypart=${exp.dp}`).toBe(exp.refunds);
      expect(rf.total?.cells.refundCount, `refunds count daypart=${exp.dp}`).toBe(exp.refundCount);
      expect(rf.total?.cells.voidCount, `refunds voids daypart=${exp.dp}`).toBe(exp.voidCount);
    }

    // 8d. channel-filtered refunds bug fix verification
    const refDineIn = await fetchReport(managerCookie, "refunds", `${qs}&channels=dine-in`);
    expect(refDineIn.total?.cells.refunds).toBe(100);
    expect(refDineIn.total?.cells.refundCount).toBe(1);
    expect(refDineIn.total?.cells.voidCount).toBe(0);

    const refTakeaway = await fetchReport(managerCookie, "refunds", `${qs}&channels=takeaway`);
    expect(refTakeaway.total?.cells.refunds).toBe(50);
    expect(refTakeaway.total?.cells.refundCount).toBe(1);
    expect(refTakeaway.total?.cells.voidCount).toBe(0);

    const refDelivery = await fetchReport(managerCookie, "refunds", `${qs}&channels=delivery`);
    expect(refDelivery.total?.cells.refunds).toBe(75);
    expect(refDelivery.total?.cells.refundCount).toBe(1);
    expect(refDelivery.total?.cells.voidCount).toBe(1);

    const refFoodpanda = await fetchReport(managerCookie, "refunds", `${qs}&channels=foodpanda`);
    expect(refFoodpanda.total?.cells.refunds).toBe(0);
    expect(refFoodpanda.total?.cells.refundCount).toBe(0);
    expect(refFoodpanda.total?.cells.voidCount).toBe(0);
  });

  it("9. CSV and XLSX export routes return 200 with valid headers and content for all 8 A1 reports", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const today = todayBusinessDate();
    const qs = `from=${today}&to=${today}&compare=none`;
    const shiftId = await openShift(managerCookie, 5_000);

    const o1 = await createOrder(managerCookie, [{ menuItemId: "chk-karahi", variantId: "half", qty: 2 }]);
    await payOrder(managerCookie, o1.id, { method: "Cash" });
    await shiftCashMovePost(
      lanReq(`/api/shifts/${shiftId}/cash-move`, {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "cash_out", amount: 200, reason: "Ice" },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Utility bill",
          vendor: "K-Electric",
          category: "util",
          payMethod: "bank",
          amount: 1_000,
        },
      }),
      {},
    );

    for (const reportId of A1_REPORT_IDS) {
      const csvRes = await reportExportGet(
        lanReq(`/api/reports/export?reportId=${reportId}&${qs}&format=csv`, {
          cookie: managerCookie,
        }),
        {},
      );
      expect(csvRes.status, `CSV status for ${reportId}`).toBe(200);
      expect(csvRes.headers.get("content-type")).toContain("text/csv");
      expect(csvRes.headers.get("content-disposition")).toContain(`${reportId}-${today}.csv`);
      const csvText = await csvRes.text();
      expect(csvText.length, `CSV non-empty for ${reportId}`).toBeGreaterThan(20);
      expect(csvText.split("\n").length, `CSV rows for ${reportId}`).toBeGreaterThanOrEqual(2);

      const xlsxRes = await reportExportGet(
        lanReq(`/api/reports/export?reportId=${reportId}&${qs}&format=xlsx`, {
          cookie: managerCookie,
        }),
        {},
      );
      expect(xlsxRes.status, `XLSX status for ${reportId}`).toBe(200);
      expect(xlsxRes.headers.get("content-type")).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      expect(xlsxRes.headers.get("content-disposition")).toContain(`${reportId}-${today}.xlsx`);
      const bytes = new Uint8Array(await xlsxRes.arrayBuffer());
      expect(bytes[0]).toBe(0x50);
      expect(bytes[1]).toBe(0x4b);
      expect(bytes[2]).toBe(0x03);
      expect(bytes[3]).toBe(0x04);
      expect(Buffer.from(bytes).toString("latin1")).toContain("xl/worksheets/sheet1.xml");
    }
  });
});
