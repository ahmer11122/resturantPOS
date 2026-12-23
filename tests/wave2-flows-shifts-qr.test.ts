import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as approvePost } from "@/app/api/auth/approve/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as billByIdGet } from "@/app/api/bills/[id]/route";
import { POST as billReprintPost } from "@/app/api/bills/[id]/reprint/route";
import { PATCH as branchPatch } from "@/app/api/branches/[id]/route";
import { POST as ticketClaimPost } from "@/app/api/kitchen/tickets/[id]/claim/route";
import { POST as menuItemsPost } from "@/app/api/menu/items/route";
import { DELETE as menuItemDelete } from "@/app/api/menu/items/[id]/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { PATCH as orderLinePatch } from "@/app/api/orders/[id]/lines/[lineId]/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { POST as orderSendRoundPost } from "@/app/api/orders/[id]/send-round/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as shiftClosePost } from "@/app/api/shifts/[id]/close/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { GET as stockGet, POST as stockPost } from "@/app/api/stock/route";
import { PATCH as stockItemPatch } from "@/app/api/stock/[id]/route";
import { POST as stockAdjustPost } from "@/app/api/stock/[id]/adjust/route";
import { POST as suppliersPost } from "@/app/api/suppliers/route";
import { GET as tablesGet } from "@/app/api/tables/route";
import { PATCH as tableStatusPatch } from "@/app/api/tables/[id]/status/route";
import { newId } from "@/lib/id";
import { safeMediaUrlSchema } from "@/lib/validators/menu";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  auditLogs,
  diningTables,
  dishRecipes,
  orders,
  stockItems,
  stockMovements,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { getBillById } from "@/server/services/bills";
import { buildShiftReport, type ShiftReportDto } from "@/server/services/shifts";
import { listStockBoard, type StockBoardDto } from "@/server/services/stock";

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
    approvalToken?: string;
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.idempotencyKey) headers.set("idempotency-key", init.idempotencyKey);
  if (init.approvalToken) headers.set("x-approval-token", init.approvalToken);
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
  if (!match) throw new Error(`Missing session cookie in Set-Cookie: "${setCookie}"`);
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

async function getManagerApproval(
  cookie: string,
  payload: {
    action: "void" | "refund" | "discount" | "drawer" | "reprint" | "cancel_order";
    entityId?: string;
    maxAmount?: number;
    params?: Record<string, unknown>;
  },
): Promise<string> {
  const res = await approvePost(
    lanReq("/api/auth/approve", {
      method: "POST",
      cookie,
      body: { pin: "1234", ...payload },
    }),
    {},
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: { approvalToken: string } }).data.approvalToken;
}

async function openBranchShift(
  cookie: string,
  openingFloat = 5000,
): Promise<{ id: string; report: ShiftReportDto }> {
  const res = await shiftOpenPost(
    lanReq("/api/shifts/open", {
      method: "POST",
      cookie,
      body: { shiftKind: "day", openingFloat },
    }),
    {},
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as {
    data: { shift: { id: string }; report: ShiftReportDto };
  };
  return { id: body.data.shift.id, report: body.data.report };
}

interface CreatedOrder {
  id: string;
  billNo: number;
  total: number;
  lines: Array<{ id: string; qty: number; sentQty: number; unitPrice: number }>;
  tickets: Array<{ id: string; station: string; claimedById: string | null }>;
}

async function createOrder(
  cookie: string,
  overrides: {
    serviceType?: "dine-in" | "takeaway" | "delivery" | "foodpanda";
    payWhen?: "before" | "after";
    tableNo?: string;
    park?: boolean;
    sendNow?: boolean;
    lines?: Array<{ menuItemId: string; variantId?: string; qty: number }>;
  } = {},
): Promise<CreatedOrder> {
  const res = await ordersPost(
    lanReq("/api/orders", {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body: {
        serviceType: overrides.serviceType ?? "dine-in",
        payWhen: overrides.payWhen,
        tableNo: overrides.tableNo,
        guests: 2,
        park: overrides.park ?? false,
        sendNow: overrides.sendNow ?? false,
        lines: overrides.lines ?? [
          { menuItemId: "chk-karahi", variantId: "half", qty: 1 },
        ],
      },
    }),
    {},
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as {
    data: { order: CreatedOrder; tickets: CreatedOrder["tickets"] };
  };
  return { ...body.data.order, tickets: body.data.tickets };
}

async function payOrderCash(cookie: string, orderId: string, tendered = 5000): Promise<void> {
  const res = await orderPayPost(
    lanReq(`/api/orders/${orderId}/pay`, {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body: { method: "Cash", tendered },
    }),
    { params: Promise.resolve({ id: orderId }) },
  );
  expect(res.status).toBe(200);
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wave2-"));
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

describe("Wave 2 — Shifts, Waiter Pickup, Tables & POS, Bill Audit History, Menu & Stock Safety", () => {
  it("1. Shifts: auto-attaches pre-shift open/parked orders, lists openOrders across all service types, blocks close on takeaway/delivery, and enforces variance reason", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();

    // Create pre-shift orders with shiftId IS NULL across dine-in (parked), takeaway (open), and delivery (open)
    const preDineIn = await createOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T1",
      park: true,
    });
    const preTakeaway = await createOrder(cashierCookie, {
      serviceType: "takeaway",
    });
    const preDelivery = await createOrder(cashierCookie, {
      serviceType: "delivery",
    });

    expect(db.select().from(orders).where(eq(orders.id, preDineIn.id)).get()?.shiftId).toBeNull();
    expect(db.select().from(orders).where(eq(orders.id, preTakeaway.id)).get()?.shiftId).toBeNull();
    expect(db.select().from(orders).where(eq(orders.id, preDelivery.id)).get()?.shiftId).toBeNull();

    // Open shift -> auto-attaches all 3 pre-shift open/parked orders & logs attachedPreShiftCount
    const { id: shiftId } = await openBranchShift(managerCookie, 5000);

    for (const id of [preDineIn.id, preTakeaway.id, preDelivery.id]) {
      expect(db.select().from(orders).where(eq(orders.id, id)).get()?.shiftId).toBe(shiftId);
    }

    const openAudit = db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, shiftId), eq(auditLogs.kind, "shift_opened")))
      .get();
    expect(openAudit).toBeTruthy();
    expect((JSON.parse(openAudit!.metaJson) as { attachedPreShiftCount: number }).attachedPreShiftCount).toBe(3);

    // buildShiftReport includes openOrders across ALL service types (dine-in, takeaway, delivery)
    const report = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    const openIds = report.openOrders.map((o) => o.id);
    expect(openIds).toContain(preDineIn.id);
    expect(openIds).toContain(preTakeaway.id);
    expect(openIds).toContain(preDelivery.id);
    expect(report.openOrders.map((o) => o.serviceType)).toEqual(
      expect.arrayContaining(["dine-in", "takeaway", "delivery"]),
    );

    // Settle dine-in so ONLY takeaway & delivery remain open
    await payOrderCash(cashierCookie, preDineIn.id);
    const afterDineInReport = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    expect(afterDineInReport.openOrders).toHaveLength(2);
    expect(afterDineInReport.openOrders.map((o) => o.serviceType).sort()).toEqual([
      "delivery",
      "takeaway",
    ]);

    // closeShift rejects 409 OPEN_ORDERS_EXIST for takeaway/delivery when !carryOpenOrders
    const blockedClose = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash: afterDineInReport.expectedCash },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(blockedClose.status).toBe(409);
    const blockedCloseBody = (await blockedClose.json()) as {
      error: { code: string; details?: { openOrderCount: number; openOrders: Array<{ id: string }> } };
    };
    expect(blockedCloseBody.error.code).toBe("OPEN_ORDERS_EXIST");
    expect(blockedCloseBody.error.details?.openOrderCount).toBe(2);

    // Settle remaining takeaway & delivery so open orders are cleared
    await payOrderCash(cashierCookie, preTakeaway.id);
    await payOrderCash(cashierCookie, preDelivery.id);
    const readyReport = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    expect(readyReport.openOrders).toHaveLength(0);

    // closeShift rejects 400 VARIANCE_REASON_REQUIRED when variance !== 0 and notes is missing or whitespace
    for (const notes of [undefined, "", "   "]) {
      const noReasonRes = await shiftClosePost(
        lanReq(`/api/shifts/${shiftId}/close`, {
          method: "POST",
          cookie: managerCookie,
          body: { countedCash: readyReport.expectedCash - 100, notes },
        }),
        { params: Promise.resolve({ id: shiftId }) },
      );
      expect(noReasonRes.status).toBe(400);
      expect(((await noReasonRes.json()) as { error: { code: string } }).error.code).toBe(
        "VARIANCE_REASON_REQUIRED",
      );
    }

    // closeShift succeeds when non-zero variance includes a reason note
    const okCloseRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: {
          countedCash: readyReport.expectedCash - 100,
          notes: "Rs 100 torn note set aside",
        },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(okCloseRes.status).toBe(200);
    const okCloseBody = (await okCloseRes.json()) as {
      data: { shift: { status: string; variance: number; notes: string } };
    };
    expect(okCloseBody.data.shift).toMatchObject({
      status: "closed",
      variance: -100,
      notes: "Rs 100 torn note set aside",
    });

    const closeAudit = db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, shiftId), eq(auditLogs.kind, "DayClose")))
      .get();
    expect(closeAudit?.reason).toBe("Rs 100 torn note set aside");

    // Verify carryOpenOrders: true allows closing with an open takeaway order and zero variance without notes
    const secondShift = await openBranchShift(managerCookie, 2000);
    await createOrder(cashierCookie, { serviceType: "takeaway" });
    const carriedClose = await shiftClosePost(
      lanReq(`/api/shifts/${secondShift.id}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash: 2000, carryOpenOrders: true },
      }),
      { params: Promise.resolve({ id: secondShift.id }) },
    );
    expect(carriedClose.status).toBe(200);
  });

  it("2. Waiter pickup: claim is atomic, blocks second waiter with 409 naming claimant, controls release permissions, and blocks riders (403)", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterAyesha = await loginAs("S-03", "3333");
    const waiterSaad = await loginAs("S-04", "3334");
    const riderKashif = await loginAs("S-09", "7777");

    const order = await createOrder(waiterAyesha, {
      serviceType: "dine-in",
      tableNo: "T2",
      sendNow: true,
    });
    expect(order.tickets.length).toBeGreaterThan(0);
    const ticketId = order.tickets[0]!.id;

    // Rider is blocked with 403 on claim and release
    const riderClaim = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: riderKashif,
        body: {},
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(riderClaim.status).toBe(403);

    // Waiter Ayesha claims atomically
    const firstClaim = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: waiterAyesha,
        body: {},
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(firstClaim.status).toBe(200);
    const firstBody = (await firstClaim.json()) as {
      data: { ticket: { claimedById: string; claimedByName: string; claimedAt: number | null } };
    };
    expect(firstBody.data.ticket).toMatchObject({
      claimedById: "S-03",
      claimedByName: "Ayesha Rauf",
    });
    expect(firstBody.data.ticket.claimedAt).toBeTypeOf("number");

    // Re-claiming by same waiter is idempotent (200)
    const idempotentClaim = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: waiterAyesha,
        body: {},
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(idempotentClaim.status).toBe(200);

    // Second waiter Saad is blocked with 409 ALREADY_CLAIMED naming Ayesha Rauf
    const secondClaim = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: waiterSaad,
        body: {},
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(secondClaim.status).toBe(409);
    const conflictBody = (await secondClaim.json()) as {
      error: {
        code: string;
        message: string;
        details?: { claimedById: string; claimedByName: string };
      };
    };
    expect(conflictBody.error.code).toBe("ALREADY_CLAIMED");
    expect(conflictBody.error.message).toContain("Ayesha Rauf");
    expect(conflictBody.error.details).toMatchObject({
      claimedById: "S-03",
      claimedByName: "Ayesha Rauf",
    });

    // Non-manager other waiter Saad cannot release Ayesha's claim -> 403 FORBIDDEN
    const badRelease = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: waiterSaad,
        body: { release: true },
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(badRelease.status).toBe(403);
    expect(((await badRelease.json()) as { error: { message: string } }).error.message).toContain(
      "Ayesha Rauf",
    );

    // Rider cannot release either -> 403
    const riderRelease = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: riderKashif,
        body: { release: true },
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(riderRelease.status).toBe(403);

    // Claimant (Ayesha) can release
    const selfRelease = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: waiterAyesha,
        body: { release: true },
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(selfRelease.status).toBe(200);
    expect(
      ((await selfRelease.json()) as { data: { ticket: { claimedById: string | null } } }).data
        .ticket.claimedById,
    ).toBeNull();

    // Saad can now claim, and Manager Faisal can release Saad's claim
    const saadClaim = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: waiterSaad,
        body: {},
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(saadClaim.status).toBe(200);

    const mgrRelease = await ticketClaimPost(
      lanReq(`/api/kitchen/tickets/${ticketId}/claim`, {
        method: "POST",
        cookie: managerCookie,
        body: { release: true },
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );
    expect(mgrRelease.status).toBe(200);
    expect(
      ((await mgrRelease.json()) as {
        data: { ticket: { claimedById: string | null; claimedByName: string | null; claimedAt: number | null } };
      }).data.ticket,
    ).toMatchObject({
      claimedById: null,
      claimedByName: null,
      claimedAt: null,
    });
  });

  it("3. Tables & POS: blocks clearing tables with open/parked orders, keeps prepaid dine-in activeOrderId until cleared, and enforces BRANCH_PAUSED", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();
    await openBranchShift(managerCookie, 5000);

    // Open order on T3 -> refuse cleaning & available with 409 UNPAID_ORDER_EXISTS
    const openOrder = await createOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T3",
    });
    for (const status of ["cleaning", "available"] as const) {
      const blocked = await tableStatusPatch(
        lanReq("/api/tables/T3/status", {
          method: "PATCH",
          cookie: cashierCookie,
          body: { status },
        }),
        { params: Promise.resolve({ id: "T3" }) },
      );
      expect(blocked.status).toBe(409);
      expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe(
        "UNPAID_ORDER_EXISTS",
      );
    }

    // Parked order on T4 -> also refuse cleaning & available with 409 UNPAID_ORDER_EXISTS
    await createOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T4",
      park: true,
    });
    for (const status of ["cleaning", "available"] as const) {
      const blocked = await tableStatusPatch(
        lanReq("/api/tables/T4/status", {
          method: "PATCH",
          cookie: cashierCookie,
          body: { status },
        }),
        { params: Promise.resolve({ id: "T4" }) },
      );
      expect(blocked.status).toBe(409);
      expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe(
        "UNPAID_ORDER_EXISTS",
      );
    }

    // payWhen: "before" dine-in keeps activeOrderId pointing to the closed paid order until table is cleared
    const prepaidOrder = await createOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T5",
      payWhen: "before",
    });
    await payOrderCash(cashierCookie, prepaidOrder.id);

    const t5AfterPay = db.select().from(diningTables).where(eq(diningTables.tableNo, "T5")).get();
    expect(t5AfterPay?.status).toBe("occupied");
    expect(t5AfterPay?.activeOrderId).toBe(prepaidOrder.id);

    const tablesRes = await tablesGet(lanReq("/api/tables", { cookie: cashierCookie }), {});
    expect(tablesRes.status).toBe(200);
    const tablesJson = (await tablesRes.json()) as {
      data: {
        tables: Array<{
          tableNo: string;
          activeOrderId: string | null;
          activeOrderStatus: string | null;
          activeOrderPrepaid: boolean;
        }>;
      };
    };
    const t5Dto = tablesJson.data.tables.find((t) => t.tableNo === "T5");
    expect(t5Dto).toMatchObject({
      activeOrderId: prepaidOrder.id,
      activeOrderStatus: "closed",
      activeOrderPrepaid: true,
    });

    // Clearing the table now succeeds because the activeOrder is closed/paid
    const clearPrepaid = await tableStatusPatch(
      lanReq("/api/tables/T5/status", {
        method: "PATCH",
        cookie: cashierCookie,
        body: { status: "cleaning" },
      }),
      { params: Promise.resolve({ id: "T5" }) },
    );
    expect(clearPrepaid.status).toBe(200);
    expect(
      db.select().from(diningTables).where(eq(diningTables.tableNo, "T5")).get()?.activeOrderId,
    ).toBeNull();

    // Pause branch (is_open = 0) -> rejects createOrderTx & sendOrderRoundTx with 409 BRANCH_PAUSED
    const pauseRes = await branchPatch(
      lanReq(`/api/branches/${DEFAULT_BRANCH_ID}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { isOpen: false },
      }),
      { params: Promise.resolve({ id: DEFAULT_BRANCH_ID }) },
    );
    expect(pauseRes.status).toBe(200);

    const pausedCreate = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      {},
    );
    expect(pausedCreate.status).toBe(409);
    expect(((await pausedCreate.json()) as { error: { code: string } }).error.code).toBe(
      "BRANCH_PAUSED",
    );

    const pausedSendRound = await orderSendRoundPost(
      lanReq(`/api/orders/${openOrder.id}/send-round`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(pausedSendRound.status).toBe(409);
    expect(((await pausedSendRound.json()) as { error: { code: string } }).error.code).toBe(
      "BRANCH_PAUSED",
    );

    // Reopening branch restores order creation & send-round
    const resumeRes = await branchPatch(
      lanReq(`/api/branches/${DEFAULT_BRANCH_ID}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { isOpen: true },
      }),
      { params: Promise.resolve({ id: DEFAULT_BRANCH_ID }) },
    );
    expect(resumeRes.status).toBe(200);

    const resumedSendRound = await orderSendRoundPost(
      lanReq(`/api/orders/${openOrder.id}/send-round`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(resumedSendRound.status).toBe(200);
  });

  it("4. Bills persisted audit history: getBillById hydrates changes[] from audit_logs with real staff names and keeps voidedQty/voidReason on lines", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();
    await openBranchShift(managerCookie, 5000);

    // 1) Created by Ayesha Rauf (S-03), unsent qty 2
    const order = await createOrder(waiterCookie, {
      serviceType: "dine-in",
      tableNo: "T6",
      sendNow: false,
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 2 }],
    });
    const lineId = order.lines[0]!.id;
    const lineUnitPrice = order.lines[0]!.unitPrice;

    // 2) Round sent by Ayesha Rauf (S-03)
    const sendRes = await orderSendRoundPost(
      lanReq(`/api/orders/${order.id}/send-round`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {},
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(sendRes.status).toBe(200);

    // 3) 1 unit voided by Ayesha Rauf with Manager Faisal Mirza approval
    const voidToken = await getManagerApproval(waiterCookie, {
      action: "void",
      entityId: order.id,
      maxAmount: lineUnitPrice,
      params: { lineId, voidQty: 1 },
    });
    const voidLineRes = await orderLinePatch(
      lanReq(`/api/orders/${order.id}/lines/${lineId}`, {
        method: "PATCH",
        cookie: waiterCookie,
        approvalToken: voidToken,
        body: { qty: 1, reason: "Guest reduced order" },
      }),
      { params: Promise.resolve({ id: order.id, lineId }) },
    );
    expect(voidLineRes.status).toBe(200);

    // 4) Paid by Usman Malik (S-05)
    await payOrderCash(cashierCookie, order.id);

    // 5) Reprinted by Usman Malik with Manager Faisal Mirza approval
    const reprintToken = await getManagerApproval(cashierCookie, {
      action: "reprint",
      entityId: order.id,
    });
    const reprintRes = await billReprintPost(
      lanReq(`/api/bills/${order.id}/reprint`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: reprintToken,
        body: { reason: "Duplicate slip requested" },
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(reprintRes.status).toBe(200);

    // Verify both direct service getBillById and HTTP GET /api/bills/[id]
    const bill = getBillById(db, DEFAULT_BRANCH_ID, order.id);
    const httpRes = await billByIdGet(
      lanReq(`/api/bills/${order.id}`, { cookie: cashierCookie }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(httpRes.status).toBe(200);
    const httpBill = ((await httpRes.json()) as { data: { bill: typeof bill } }).data.bill;

    expect(httpBill.changes).toEqual(bill.changes);
    expect(bill.changes.map((c) => c.kind)).toEqual([
      "order_created",
      "order_round_sent",
      "order_line_voided",
      "order_paid",
      "bill_reprinted",
    ]);

    const byKind = new Map(bill.changes.map((c) => [c.kind, c]));
    expect(byKind.get("order_created")?.actorName).toBe("Ayesha Rauf");
    expect(byKind.get("order_round_sent")?.actorName).toBe("Ayesha Rauf");
    expect(byKind.get("order_line_voided")).toMatchObject({
      actorName: "Ayesha Rauf",
      approvedByName: "Faisal Mirza",
      reason: "Guest reduced order",
    });
    expect(byKind.get("order_paid")?.actorName).toBe("Usman Malik");
    expect(byKind.get("bill_reprinted")).toMatchObject({
      actorName: "Usman Malik",
      approvedByName: "Faisal Mirza",
      reason: "Duplicate slip requested",
    });

    // Preserved void metadata on line DTO
    const updatedLine = bill.lines.find((l) => l.id === lineId);
    expect(updatedLine).toMatchObject({
      qty: 1,
      voidedQty: 1,
      voidReason: "Guest reduced order",
    });
  });

  it("5. Menu & Stock safety: safeMediaUrlSchema blocks unsafe URLs, menu revive preserves dish_recipes, stock analytics compute real 7-day usage/varPct/thresholds, and UNIT_SCALE_LOCKED protects movements & recipes", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // --- safeMediaUrlSchema ---
    for (const badUrl of [
      "blob:http://localhost:3000/1234-5678",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "/images/../secret.png",
      "/images/%2e%2e/secret.png",
      "/images\\evil.png",
      "/api/uploads/../escape.webp",
      "/api/uploads/foo.svg",
    ]) {
      expect(safeMediaUrlSchema.safeParse(badUrl).success, badUrl).toBe(false);
    }

    for (const goodUrl of [
      "",
      "/api/uploads/dish_photo-01.webp",
      "/images/karahi.jpg",
      "https://images.unsplash.com/photo-123?w=400",
    ]) {
      expect(safeMediaUrlSchema.safeParse(goodUrl).success, goodUrl).toBe(true);
    }

    // Menu route rejects unsafe imageUrl with 400
    const badMediaRes = await menuItemsPost(
      lanReq("/api/menu/items", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sectionId: "curries",
          name: "Unsafe Photo Dish",
          basePrice: 500,
          imageUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      }),
      {},
    );
    expect(badMediaRes.status).toBe(400);

    // --- Reviving soft-deleted menu item preserves dish_recipes ---
    const dishId = "wave2-revive-dish";
    const createdItemRes = await menuItemsPost(
      lanReq("/api/menu/items", {
        method: "POST",
        cookie: managerCookie,
        body: {
          id: dishId,
          sectionId: "curries",
          name: "Revive Karahi",
          basePrice: 900,
          recipes: [
            { stockSku: "SKU-REV-1", qtyBasePerUnit: 250 },
          ],
        },
      }),
      {},
    );
    expect(createdItemRes.status).toBe(201);

    const delRes = await menuItemDelete(
      lanReq(`/api/menu/items/${dishId}`, {
        method: "DELETE",
        cookie: managerCookie,
      }),
      { params: Promise.resolve({ id: dishId }) },
    );
    expect(delRes.status).toBe(200);

    // Revive with same ID and NO `recipes` field -> dish_recipes must remain intact
    const reviveRes = await menuItemsPost(
      lanReq("/api/menu/items", {
        method: "POST",
        cookie: managerCookie,
        body: {
          id: dishId,
          sectionId: "curries",
          name: "Revive Karahi Restored",
          basePrice: 950,
        },
      }),
      {},
    );
    expect(reviveRes.status).toBe(201);
    const revivedJson = (await reviveRes.json()) as {
      data: { id: string; name: string; recipes: Array<{ stockSku: string; qtyBasePerUnit: number }> };
    };
    expect(revivedJson.data.recipes).toEqual([
      expect.objectContaining({ stockSku: "SKU-REV-1", qtyBasePerUnit: 250 }),
    ]);
    expect(
      db.select().from(dishRecipes).where(eq(dishRecipes.menuItemId, dishId)).all(),
    ).toHaveLength(1);

    // --- Stock analytics: use7, dailyAvg, daysLeft, varPct, deliveryEveryDays, minLevelBase, lowStockPct ---
    const supRes = await suppliersPost(
      lanReq("/api/suppliers", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Wave2 Fresh Meats", phone: "0300-1112233", deliveryEveryDays: 4 },
      }),
      {},
    );
    expect(supRes.status).toBe(201);
    const supId = ((await supRes.json()) as { data: { supplier: { id: string } } }).data.supplier.id;

    // 1) Item with supplier, movements, sale_deduct history, and count_adjust variance
    const trackedRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sku: "SKU-W2-CHK",
          name: "Wave2 Chicken",
          unit: "kg",
          supplierId: supId,
          unitCost: 600,
          openingQty: 10,
          parLevel: 20,
          minLevel: 0,
        },
      }),
      {},
    );
    expect(trackedRes.status).toBe(201);
    const trackedId = ((await trackedRes.json()) as { data: { item: { id: string } } }).data.item.id;

    const initialBoard = listStockBoard(db, DEFAULT_BRANCH_ID);
    const initialTracked = initialBoard.items.find((i) => i.id === trackedId)!;
    expect(initialTracked.varPct).toBeNull();
    expect(initialTracked.dailyAvg).toBeNull();
    expect(initialTracked.daysLeft).toBeNull();
    expect(initialTracked.deliveryEveryDays).toBe(4);
    expect(initialTracked.use7).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(initialTracked.use7Dates).toHaveLength(7);

    // Seed 7-day sale_deduct movements across two past Asia/Karachi business dates + non-sale waste movement
    const d2Ms = Date.parse(`${initialTracked.use7Dates[2]}T12:00:00Z`);
    const d4Ms = Date.parse(`${initialTracked.use7Dates[4]}T12:00:00Z`);
    const d5Ms = Date.parse(`${initialTracked.use7Dates[5]}T12:00:00Z`);

    db.insert(stockMovements)
      .values([
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: trackedId,
          kind: "sale_deduct",
          qtyDeltaBase: -5000, // 5 kg
          unitCost: 600,
          refType: "order_line",
          refId: `w2-sale-${newId()}`,
          reason: "Day 2 sales",
          actorId: "S-02",
          createdAt: d2Ms,
        },
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: trackedId,
          kind: "waste",
          qtyDeltaBase: -1000, // must NOT count toward use7 / dailyAvg
          unitCost: 600,
          refType: null,
          refId: null,
          reason: "Spoiled trim",
          actorId: "S-02",
          createdAt: d4Ms,
        },
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          stockItemId: trackedId,
          kind: "sale_deduct",
          qtyDeltaBase: -2000, // 2 kg
          unitCost: 600,
          refType: "order_line",
          refId: `w2-sale-${newId()}`,
          reason: "Day 5 sales",
          actorId: "S-02",
          createdAt: d5Ms,
        },
      ])
      .run();
    // Sync cached onHandBase to ledger sum: 10000 - 5000 - 1000 - 2000 = 2000 g (2 kg)
    db.update(stockItems)
      .set({ onHandBase: 2000 })
      .where(eq(stockItems.id, trackedId))
      .run();

    // Verify real use7, dailyAvg, daysLeft, and varPct is still null before count_adjust
    const boardRes = await stockGet(lanReq("/api/stock", { cookie: managerCookie }), {});
    expect(boardRes.status).toBe(200);
    const board = ((await boardRes.json()) as { data: StockBoardDto }).data;
    const trackedMid = board.items.find((i) => i.id === trackedId)!;
    expect(trackedMid.use7).toEqual([0, 0, 5, 0, 0, 2, 0]);
    expect(trackedMid.dailyAvg).toBeCloseTo(1, 5); // 7 kg / 7 days = 1 kg/day
    expect(trackedMid.daysLeft).toBeCloseTo(2, 5); // 2 kg on hand / 1 kg/day = 2 days
    expect(trackedMid.varPct).toBeNull();

    // Perform count_adjust: expected ledger balance before count = 2000 g, counted = 1.8 kg (1800 g) -> -10%
    const countRes = await stockAdjustPost(
      lanReq(`/api/stock/${trackedId}/adjust`, {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "count_adjust", countedOnHand: 1.8, reason: "Evening count" },
      }),
      { params: Promise.resolve({ id: trackedId }) },
    );
    expect(countRes.status).toBe(200);

    const afterCount = listStockBoard(db, DEFAULT_BRANCH_ID).items.find((i) => i.id === trackedId)!;
    expect(afterCount.varPct).toBe(-10);

    // minLevelBase & lowStockPct thresholds
    const minItemRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sku: "SKU-W2-MIN",
          name: "Wave2 Min Threshold",
          unit: "kg",
          unitCost: 200,
          openingQty: 5,
          parLevel: 10,
          minLevel: 5, // onHandBase (5000) <= minLevelBase (5000) -> low even at lowStockPct=20
        },
      }),
      {},
    );
    expect(minItemRes.status).toBe(201);
    const minItemId = ((await minItemRes.json()) as { data: { item: { id: string } } }).data.item.id;

    const pctItemRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sku: "SKU-W2-PCT",
          name: "Wave2 Pct Threshold",
          unit: "kg",
          unitCost: 200,
          openingQty: 3, // 30% of par=10 -> "ok" at lowStockPct=20, "low" at lowStockPct=35
          parLevel: 10,
          minLevel: 0,
        },
      }),
      {},
    );
    expect(pctItemRes.status).toBe(201);
    const pctItemId = ((await pctItemRes.json()) as { data: { item: { id: string } } }).data.item.id;

    const boardLow20 = listStockBoard(db, DEFAULT_BRANCH_ID);
    expect(boardLow20.lowStockPct).toBe(20);
    expect(boardLow20.items.find((i) => i.id === minItemId)?.status).toBe("low");
    expect(boardLow20.items.find((i) => i.id === pctItemId)?.status).toBe("ok");

    const pctSettingsRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { prefs: { lowStockPct: 35 } },
      }),
      {},
    );
    expect(pctSettingsRes.status).toBe(200);

    const boardLow35 = listStockBoard(db, DEFAULT_BRANCH_ID);
    expect(boardLow35.lowStockPct).toBe(35);
    expect(boardLow35.items.find((i) => i.id === pctItemId)?.status).toBe("low");

    // --- UNIT_SCALE_LOCKED on both items with movements AND items with recipes only ---
    // (a) trackedId has stock_movements -> kg (1000) to pcs (1) must return 409 UNIT_SCALE_LOCKED
    const lockedMoveRes = await stockItemPatch(
      lanReq(`/api/stock/${trackedId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { unit: "pcs" },
      }),
      { params: Promise.resolve({ id: trackedId }) },
    );
    expect(lockedMoveRes.status).toBe(409);
    expect(((await lockedMoveRes.json()) as { error: { code: string } }).error.code).toBe(
      "UNIT_SCALE_LOCKED",
    );

    // (b) Stock item with zero movements but referenced by dish_recipes (SKU-REV-1) -> also locked
    const recipeOnlyRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sku: "SKU-REV-1",
          name: "Wave2 Recipe Locked",
          unit: "kg",
          unitCost: 500,
          openingQty: 0,
        },
      }),
      {},
    );
    expect(recipeOnlyRes.status).toBe(201);
    const recipeOnlyId = ((await recipeOnlyRes.json()) as { data: { item: { id: string } } }).data.item.id;
    expect(
      db.select({ cnt: sql<number>`COUNT(*)` }).from(stockMovements).where(eq(stockMovements.stockItemId, recipeOnlyId)).get()?.cnt,
    ).toBe(0);
    expect(listStockBoard(db, DEFAULT_BRANCH_ID).items.find((i) => i.id === recipeOnlyId)?.unitScaleLocked).toBe(true);

    const lockedRecipeRes = await stockItemPatch(
      lanReq(`/api/stock/${recipeOnlyId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { unit: "pcs" },
      }),
      { params: Promise.resolve({ id: recipeOnlyId }) },
    );
    expect(lockedRecipeRes.status).toBe(409);
    expect(((await lockedRecipeRes.json()) as { error: { code: string } }).error.code).toBe(
      "UNIT_SCALE_LOCKED",
    );

    // (c) Brand-new stock item with neither movements nor recipes can change baseScale freely
    const freeItemRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sku: "SKU-W2-FREE",
          name: "Wave2 Unlocked",
          unit: "kg",
          unitCost: 100,
          openingQty: 0,
        },
      }),
      {},
    );
    expect(freeItemRes.status).toBe(201);
    const freeItemId = ((await freeItemRes.json()) as { data: { item: { id: string } } }).data.item.id;
    const freePatchRes = await stockItemPatch(
      lanReq(`/api/stock/${freeItemId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { unit: "pcs" },
      }),
      { params: Promise.resolve({ id: freeItemId }) },
    );
    expect(freePatchRes.status).toBe(200);
    expect(
      ((await freePatchRes.json()) as { data: { item: { unit: string; baseScale: number } } }).data
        .item,
    ).toMatchObject({ unit: "pcs", baseScale: 1 });
  });
});
