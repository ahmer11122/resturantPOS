import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as billRefundPost } from "@/app/api/bills/[id]/refund/route";
import { POST as customersPost } from "@/app/api/customers/route";
import { POST as deliveryDispatchPost } from "@/app/api/delivery/orders/[id]/dispatch/route";
import { POST as deliveryReconcilePost } from "@/app/api/delivery/reconciliation/route";
import { POST as expensesPost } from "@/app/api/expenses/route";
import { POST as expensePayPost } from "@/app/api/expenses/[id]/pay/route";
import { PUT as menuItemRecipePut } from "@/app/api/menu/items/[id]/recipe/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { GET as reportByIdGet } from "@/app/api/reports/[reportId]/route";
import { POST as reservationsPost } from "@/app/api/reservations/route";
import { PATCH as reservationPatch } from "@/app/api/reservations/[id]/route";
import { POST as reservationDepositPost } from "@/app/api/reservations/[id]/deposit/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as shiftClosePost } from "@/app/api/shifts/[id]/close/route";
import { POST as shiftNoSalePost } from "@/app/api/shifts/current/no-sale/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { POST as stockPost } from "@/app/api/stock/route";
import { newId } from "@/lib/id";
import type { ReportResult } from "@/lib/report-core";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  auditLogs,
  cashDrawerMoves,
  customers,
  loyaltyTransactions,
  menuItems,
  notifications,
  orders,
  reservations,
  riderSettlements,
  settings,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { buildShiftReport, type ShiftReportDto } from "@/server/services/shifts";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

let tmpDir: string;
let prevDbPath: string | undefined;

type ReportApiResponse = {
  ok: true;
  data: {
    reportId: string;
    range: { from: string; to: string };
    result: ReportResult;
  };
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

async function fetchReport(
  cookie: string,
  reportId: string,
  businessDate: string,
): Promise<ReportResult> {
  const qs = `from=${businessDate}&to=${businessDate}&compare=none&groupBy=day`;
  const res = await reportByIdGet(
    lanReq(`/api/reports/${reportId}?${qs}`, { cookie }),
    { params: Promise.resolve({ reportId }) },
  );
  expect(res.status, `report ${reportId} HTTP status`).toBe(200);
  return ((await res.json()) as ReportApiResponse).data.result;
}

function kpiVal(result: ReportResult, id: string): number | string | undefined {
  return result.kpis.find((k) => k.id === id)?.value;
}

function rowById(result: ReportResult, id: string) {
  const row = result.rows.find((r) => r.id === id);
  expect(row, `Expected row "${id}" in report`).toBeDefined();
  return row!;
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wave6-qa-"));
  prevDbPath = process.env.DB_PATH;
  process.env.DB_PATH = path.join(tmpDir, "pos.db");
  resetPinRateLimits();
  closeDb();
  const db = getDb();
  await seedAll(db);
});

afterEach(() => {
  closeDb();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("Wave 6 Final QA — Full restaurant day rupee-for-rupee reconciliation", () => {
  it("reconciles pre-shift attach, cash deposit, loyalty, split pay, auto-86, no-sale, drawer expense, COD shortage, partial refund, shift close guards, and all 5 reports", async () => {
    const db = getDb();
    const managerCookie = await loginAs("S-02", "1234");

    // -----------------------------------------------------------------------
    // 1. Enable loyalty/stock/auto86/sellWhenOut=false, create customer (200 pts),
    //    and create pre-shift takeaway order BEFORE opening the shift.
    // -----------------------------------------------------------------------
    const settingsRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: {
          prefs: {
            loyalty: true,
            loyaltyRate: 2,
            loyaltyMaxRedeemPct: 50,
            trackStock: true,
            auto86: true,
            sellWhenOut: false,
          },
        },
      }),
      {},
    );
    expect(settingsRes.status).toBe(200);

    const branchSettings = db
      .select()
      .from(settings)
      .where(eq(settings.branchId, DEFAULT_BRANCH_ID))
      .get()!;
    expect(branchSettings.deductOn).toBe("sent");
    expect(branchSettings.taxCashBps).toBe(1600);
    expect(branchSettings.taxCardBps).toBe(500);

    const custRes = await customersPost(
      lanReq("/api/customers", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Zainab Tariq", phone: "0300-5559900", area: "Gulberg III" },
      }),
      {},
    );
    expect(custRes.status).toBe(201);
    const customerId = ((await custRes.json()) as { data: { customer: { id: string } } }).data
      .customer.id;
    expect(customerId).toBeTruthy();
    db.update(customers)
      .set({ loyaltyPoints: 200 })
      .where(eq(customers.id, customerId))
      .run();

    const preShiftRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: "seekh", variantId: "beef", qty: 1 }],
        },
      }),
      {},
    );
    expect(preShiftRes.status).toBe(201);
    const preShiftOrder = (
      (await preShiftRes.json()) as {
        data: { order: { id: string; shiftId: string | null; subtotal: number; total: number } };
      }
    ).data.order;
    expect(preShiftOrder.shiftId).toBeNull();

    // -----------------------------------------------------------------------
    // 2. Open shift with openingFloat = 10_000 -> pre-shift order auto-attaches
    // -----------------------------------------------------------------------
    const openingFloat = 10_000;
    const openRes = await shiftOpenPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat },
      }),
      {},
    );
    expect(openRes.status).toBe(201);
    const openBody = (await openRes.json()) as {
      data: { shift: { id: string; businessDate: string }; report: ShiftReportDto };
    };
    const shiftId = openBody.data.shift.id;
    const businessDate = openBody.data.shift.businessDate;

    const preShiftAfterOpen = db
      .select({ shiftId: orders.shiftId })
      .from(orders)
      .where(eq(orders.id, preShiftOrder.id))
      .get();
    expect(preShiftAfterOpen?.shiftId).toBe(shiftId);

    const openAudit = db
      .select({ metaJson: auditLogs.metaJson })
      .from(auditLogs)
      .where(and(eq(auditLogs.kind, "shift_opened"), eq(auditLogs.entityId, shiftId)))
      .get();
    expect(openAudit).toBeDefined();
    expect(JSON.parse(openAudit!.metaJson).attachedPreShiftCount).toBe(1);

    // -----------------------------------------------------------------------
    // 3. Cash reservation deposit (Rs 500) -> seat booking -> recipe stock hitting 0
    //    on send triggers Auto-86 -> dine-in order linked to booking & customer.
    // -----------------------------------------------------------------------
    const startsAt = Date.now() + 30 * 60_000;
    const resvRes = await reservationsPost(
      lanReq("/api/reservations", {
        method: "POST",
        cookie: managerCookie,
        body: {
          tableNo: "T6",
          customerName: "Zainab Tariq",
          phone: "0300-5559900",
          guests: 4,
          startsAt,
          endsAt: startsAt + 2 * 3_600_000,
        },
      }),
      {},
    );
    expect(resvRes.status).toBe(201);
    const reservationId = ((await resvRes.json()) as { data: { id: string } }).data.id;

    const cashReservationDeposit = 500;
    const depRes = await reservationDepositPost(
      lanReq(`/api/reservations/${reservationId}/deposit`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: cashReservationDeposit, method: "Cash" },
      }),
      { params: Promise.resolve({ id: reservationId }) },
    );
    expect(depRes.status).toBe(200);
    const depData = (
      (await depRes.json()) as {
        data: { depositPaid: boolean; depositMethod: string; depositShiftId: string };
      }
    ).data;
    expect(depData.depositPaid).toBe(true);
    expect(depData.depositMethod).toBe("Cash");
    expect(depData.depositShiftId).toBe(shiftId);

    const seatRes = await reservationPatch(
      lanReq(`/api/reservations/${reservationId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "arrived" },
      }),
      { params: Promise.resolve({ id: reservationId }) },
    );
    expect(seatRes.status).toBe(200);

    // Dedicated stock item with openingQty = 1 so sending 1x chk-karahi hits 0 and triggers Auto-86
    const stockRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          sku: "QA-KARAHI-BASE",
          name: "Karahi Wok Base (QA)",
          unit: "pcs",
          unitCost: 400,
          openingQty: 1,
          track: true,
        },
      }),
      {},
    );
    expect(stockRes.status).toBe(201);

    // Clear variant-specific recipes and bind base recipe of chk-karahi to QA-KARAHI-BASE x1
    for (const variantId of ["half", "full", null] as const) {
      const recRes = await menuItemRecipePut(
        lanReq("/api/menu/items/chk-karahi/recipe", {
          method: "PUT",
          cookie: managerCookie,
          body: {
            variantId,
            lines: variantId === null ? [{ stockSku: "QA-KARAHI-BASE", qty: 1 }] : [],
          },
        }),
        { params: Promise.resolve({ id: "chk-karahi" }) },
      );
      expect(recRes.status).toBe(200);
    }

    const dineInRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T6",
          customerId,
          guests: 4,
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "full", qty: 1 }],
        },
      }),
      {},
    );
    expect(dineInRes.status).toBe(201);
    const dineInBody = (await dineInRes.json()) as {
      data: {
        order: { id: string; subtotal: number; total: number };
        auto86MenuItemIds: string[];
      };
    };
    const dineInOrder = dineInBody.data.order;
    expect(dineInBody.data.auto86MenuItemIds).toContain("chk-karahi");
    expect(
      db.select({ soldOut: menuItems.soldOut }).from(menuItems).where(eq(menuItems.id, "chk-karahi")).get()
        ?.soldOut,
    ).toBe(1);
    const auto86Notifs = db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.branchId, DEFAULT_BRANCH_ID),
          eq(notifications.kind, "menu_auto_86"),
          eq(notifications.entityId, "chk-karahi"),
        ),
      )
      .all();
    expect(auto86Notifs).toHaveLength(1);

    // -----------------------------------------------------------------------
    // 4. Pay dine-in order with loyalty (100 pts) + deposit credit (Rs 500)
    //    + multi-tender split pay (Cash + Card -> cash tax rule applies).
    // -----------------------------------------------------------------------
    const expectedDineInTax = Math.round((dineInOrder.subtotal * branchSettings.taxCashBps) / 10_000);
    const dineInRaw = dineInOrder.subtotal + expectedDineInTax;
    const roundStep = branchSettings.roundMode === "off" ? 0 : Number(branchSettings.roundMode);
    const expectedDineInTotal = roundStep ? Math.round(dineInRaw / roundStep) * roundStep : dineInRaw;

    const redeemPoints = 100;
    const expectedLoyaltyEarned = Math.floor(
      Math.floor((dineInOrder.subtotal - redeemPoints) / 100) * 2,
    );
    const dineInDue = expectedDineInTotal - redeemPoints - cashReservationDeposit;
    const dineInCashLeg = dineInDue - 1000;
    const dineInCardLeg = 1000;
    expect(dineInCashLeg).toBeGreaterThan(0);

    const dineInPayRes = await orderPayPost(
      lanReq(`/api/orders/${dineInOrder.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          customerId,
          redeemPoints,
          payments: [
            { method: "Cash", amount: dineInCashLeg, tendered: dineInCashLeg + 340 },
            { method: "Card", amount: dineInCardLeg, referenceNo: "POS-CARD-01" },
          ],
        },
      }),
      { params: Promise.resolve({ id: dineInOrder.id }) },
    );
    const dineInPayRaw = await dineInPayRes.json();
    expect(dineInPayRes.status, JSON.stringify(dineInPayRaw)).toBe(200);
    const dineInPaid = (
      dineInPayRaw as {
        data: {
          order: {
            id: string;
            subtotal: number;
            taxBps: number;
            taxAmount: number;
            roundOff: number;
            total: number;
            loyaltyPointsRedeemed: number;
            loyaltyDiscountAmount: number;
            loyaltyPointsEarned: number;
            depositCreditAmount: number;
          };
        };
      }
    ).data.order;
    expect(dineInPaid.taxBps).toBe(1600);
    expect(dineInPaid.taxAmount).toBe(expectedDineInTax);
    expect(dineInPaid.total).toBe(expectedDineInTotal);
    expect(dineInPaid.loyaltyPointsRedeemed).toBe(redeemPoints);
    expect(dineInPaid.loyaltyDiscountAmount).toBe(redeemPoints);
    expect(dineInPaid.depositCreditAmount).toBe(cashReservationDeposit);
    expect(dineInPaid.loyaltyPointsEarned).toBe(expectedLoyaltyEarned);

    expect(
      db
        .select({ depositAppliedOrderId: reservations.depositAppliedOrderId })
        .from(reservations)
        .where(eq(reservations.id, reservationId))
        .get()?.depositAppliedOrderId,
    ).toBe(dineInOrder.id);
    expect(
      db
        .select({ loyaltyPoints: customers.loyaltyPoints })
        .from(customers)
        .where(eq(customers.id, customerId))
        .get()?.loyaltyPoints,
    ).toBe(200 - redeemPoints + expectedLoyaltyEarned);
    expect(
      db.select({ soldOut: menuItems.soldOut }).from(menuItems).where(eq(menuItems.id, "chk-karahi")).get()
        ?.soldOut,
    ).toBe(1);

    // -----------------------------------------------------------------------
    // 5. Pay the attached pre-shift takeaway order in Cash
    // -----------------------------------------------------------------------
    const preShiftPayRes = await orderPayPost(
      lanReq(`/api/orders/${preShiftOrder.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", tendered: preShiftOrder.total },
      }),
      { params: Promise.resolve({ id: preShiftOrder.id }) },
    );
    expect(preShiftPayRes.status).toBe(200);
    const preShiftPaid = (
      (await preShiftPayRes.json()) as {
        data: { order: { subtotal: number; total: number; taxAmount: number; packagingFee: number } };
      }
    ).data.order;

    // -----------------------------------------------------------------------
    // 6. Audited no-sale cash drawer open
    // -----------------------------------------------------------------------
    const noSaleRes = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Change check for customer" },
      }),
      {},
    );
    expect(noSaleRes.status).toBe(201);
    const noSaleBody = (await noSaleRes.json()) as {
      data: {
        move: { id: string; kind: string; amount: number };
        report: ShiftReportDto;
        drawerKick: { attempted: boolean; ok: boolean; warning?: string };
      };
    };
    expect(noSaleBody.data.move.kind).toBe("no_sale");
    expect(noSaleBody.data.move.amount).toBe(0);
    expect(noSaleBody.data.report.drawerMoves.noSaleCount).toBe(1);
    expect(noSaleBody.data.drawerKick.attempted).toBe(false);
    expect(noSaleBody.data.drawerKick.ok).toBe(false);
    expect(noSaleBody.data.drawerKick.warning).toBeTruthy();

    // -----------------------------------------------------------------------
    // 7. Approved drawer expense (util, Rs 1,200 paid from drawer)
    // -----------------------------------------------------------------------
    const drawerExpensePayout = 1200;
    const expCreateRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Utility bill (QA)",
          vendor: "LESCO",
          category: "util",
          payMethod: "drawer",
          amount: drawerExpensePayout,
          paidAmount: 0,
          status: "approved",
        },
      }),
      {},
    );
    expect(expCreateRes.status).toBe(201);
    const expenseId = ((await expCreateRes.json()) as { data: { expense: { id: string } } }).data
      .expense.id;

    const expPayRes = await expensePayPost(
      lanReq(`/api/expenses/${expenseId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: drawerExpensePayout, payMethod: "drawer", note: "Paid from counter drawer" },
      }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(expPayRes.status).toBe(200);

    const expMove = db
      .select()
      .from(cashDrawerMoves)
      .where(and(eq(cashDrawerMoves.shiftId, shiftId), eq(cashDrawerMoves.expenseId, expenseId)))
      .get();
    expect(expMove?.kind).toBe("cash_out");
    expect(expMove?.amount).toBe(drawerExpensePayout);

    // -----------------------------------------------------------------------
    // 8. Delivery COD order -> assign active rider -> out_for_delivery -> delivered
    //    -> reconcile with Rs 150 shortage variance.
    // -----------------------------------------------------------------------
    const deliveryRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "delivery",
          payWhen: "after",
          customerName: "Bilal Ahmed",
          deliveryPhone: "0321-4445566",
          deliveryAddress: "Street 4, Gulberg II",
          sendNow: true,
          lines: [{ menuItemId: "seekh", variantId: "beef", qty: 2 }],
        },
      }),
      {},
    );
    expect(deliveryRes.status).toBe(201);
    const deliveryOrder = (
      (await deliveryRes.json()) as {
        data: {
          order: { id: string; subtotal: number; deliveryFee: number; taxAmount: number; total: number; codExpected: number };
        };
      }
    ).data.order;
    expect(deliveryOrder.codExpected).toBe(deliveryOrder.total);

    const riderId = "S-09"; // Kashif Javed (active seeded rider)
    for (const payload of [
      { status: "assigned", riderId },
      { status: "out_for_delivery" },
      { status: "delivered", codCollected: deliveryOrder.codExpected },
    ] as const) {
      const dRes = await deliveryDispatchPost(
        lanReq(`/api/delivery/orders/${deliveryOrder.id}/dispatch`, {
          method: "POST",
          cookie: managerCookie,
          body: payload,
        }),
        { params: Promise.resolve({ id: deliveryOrder.id }) },
      );
      expect(dRes.status, `dispatch -> ${payload.status}`).toBe(200);
    }

    const codShortageVariance = 150;
    const codSubmittedCash = deliveryOrder.codExpected - codShortageVariance;
    const reconRes = await deliveryReconcilePost(
      lanReq("/api/delivery/reconciliation", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          riderId,
          submittedCash: codSubmittedCash,
          note: "Rider short Rs 150 change",
        },
      }),
      {},
    );
    expect(reconRes.status).toBe(201);
    const settlement = db
      .select()
      .from(riderSettlements)
      .where(and(eq(riderSettlements.shiftId, shiftId), eq(riderSettlements.riderId, riderId)))
      .get();
    expect(settlement?.expectedCash).toBe(deliveryOrder.codExpected);
    expect(settlement?.submittedCash).toBe(codSubmittedCash);
    expect(settlement?.variance).toBe(-codShortageVariance);

    const codMove = db
      .select()
      .from(cashDrawerMoves)
      .where(eq(cashDrawerMoves.id, settlement!.cashDrawerMoveId!))
      .get();
    expect(codMove?.kind).toBe("cash_out");
    expect(codMove?.amount).toBe(codShortageVariance);

    // -----------------------------------------------------------------------
    // 9. Partial Cash refund (Rs 200) on the loyalty-earned dine-in order
    //    -> verify proportional loyalty reversal.
    // -----------------------------------------------------------------------
    const cashRefundAmount = 200;
    const refundRes = await billRefundPost(
      lanReq(`/api/bills/${dineInOrder.id}/refund`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: cashRefundAmount, method: "Cash", reason: "Goodwill partial refund" },
      }),
      { params: Promise.resolve({ id: dineInOrder.id }) },
    );
    expect(refundRes.status).toBe(200);

    const expectedPointsReversed = Math.floor(
      (expectedLoyaltyEarned * cashRefundAmount) / dineInPaid.total,
    );
    const reverseTx = db
      .select()
      .from(loyaltyTransactions)
      .where(
        and(
          eq(loyaltyTransactions.orderId, dineInOrder.id),
          eq(loyaltyTransactions.kind, "refund_reverse"),
        ),
      )
      .get();
    expect(reverseTx).toBeDefined();
    expect(reverseTx!.pointsDelta).toBe(-expectedPointsReversed);
    expect(
      db
        .select({ loyaltyPoints: customers.loyaltyPoints })
        .from(customers)
        .where(eq(customers.id, customerId))
        .get()?.loyaltyPoints,
    ).toBe(200 - redeemPoints + expectedLoyaltyEarned - expectedPointsReversed);

    // -----------------------------------------------------------------------
    // 10. Keep one unpaid takeaway order open -> verify closeShift guards & close
    // -----------------------------------------------------------------------
    const openTakeawayRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: false,
          lines: [{ menuItemId: "seekh", variantId: "chicken", qty: 1 }],
        },
      }),
      {},
    );
    expect(openTakeawayRes.status).toBe(201);

    const allCashOrderPayments = dineInCashLeg + preShiftPaid.total + deliveryOrder.codExpected;
    const expectedCash =
      openingFloat +
      allCashOrderPayments +
      cashReservationDeposit -
      cashRefundAmount -
      drawerExpensePayout -
      codShortageVariance;
    const countedCash = expectedCash - 50;

    const blockedOpenRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(blockedOpenRes.status).toBe(409);
    expect(((await blockedOpenRes.json()) as { error: { code: string } }).error.code).toBe(
      "OPEN_ORDERS_EXIST",
    );

    const blockedVarRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash, carryOpenOrders: true },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(blockedVarRes.status).toBe(400);
    expect(((await blockedVarRes.json()) as { error: { code: string } }).error.code).toBe(
      "VARIANCE_REASON_REQUIRED",
    );

    const closeRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: managerCookie,
        body: { countedCash, carryOpenOrders: true, notes: "Short Rs 50 count check" },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(closeRes.status).toBe(200);
    const closedReport = ((await closeRes.json()) as { data: { report: ShiftReportDto } }).data
      .report;

    // -----------------------------------------------------------------------
    // 11. Rupee-for-rupee cross-report reconciliation
    // -----------------------------------------------------------------------
    const shiftReport = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    expect(closedReport.expectedCash).toBe(expectedCash);
    expect(shiftReport.expectedCash).toBe(expectedCash);
    expect(shiftReport.countedCash).toBe(countedCash);
    expect(shiftReport.variance).toBe(-50);
    expect(shiftReport.drawerMoves.noSaleCount).toBe(1);
    expect(shiftReport.paymentsByMethod.Cash.total).toBe(allCashOrderPayments);
    expect(shiftReport.paymentsByMethod.Card.total).toBe(dineInCardLeg);
    expect(shiftReport.cashDeposits).toBe(cashReservationDeposit);
    expect(shiftReport.refundsByMethod.Cash.total).toBe(cashRefundAmount);
    expect(shiftReport.drawerMoves.cashOut).toBe(drawerExpensePayout + codShortageVariance);

    const expectedNetSales =
      dineInPaid.subtotal + preShiftPaid.subtotal + deliveryOrder.subtotal - cashRefundAmount;
    const expectedTotalCollected =
      dineInCashLeg + dineInCardLeg + preShiftPaid.total + deliveryOrder.codExpected;

    const [zReport, cashDrawer, salesSummary, pnl, delivery] = await Promise.all([
      fetchReport(managerCookie, "z-report", businessDate),
      fetchReport(managerCookie, "cash-drawer", businessDate),
      fetchReport(managerCookie, "sales-summary", businessDate),
      fetchReport(managerCookie, "pnl", businessDate),
      fetchReport(managerCookie, "delivery", businessDate),
    ]);

    // Check Z-report totals, variance & no-sale count
    expect(zReport.total?.cells.net).toBe(expectedNetSales);
    expect(zReport.total?.cells.collected).toBe(expectedTotalCollected);
    expect(zReport.total?.cells.expected).toBe(expectedCash);
    expect(zReport.total?.cells.counted).toBe(countedCash);
    expect(zReport.total?.cells.over).toBe(-50);
    expect(zReport.total?.cells.noSale).toBe(1);
    expect(kpiVal(zReport, "expected")).toBe(expectedCash);
    expect(kpiVal(zReport, "over")).toBe(-50);
    expect(kpiVal(zReport, "collected")).toBe(expectedTotalCollected);
    expect(kpiVal(zReport, "nosale")).toBe(1);

    // Check Cash Drawer matches Z-report & internal cash equation reconciles exactly
    expect(cashDrawer.total?.cells.float).toBe(openingFloat);
    expect(cashDrawer.total?.cells.cashSales).toBe(allCashOrderPayments);
    expect(cashDrawer.total?.cells.cashDeposits).toBe(cashReservationDeposit);
    expect(cashDrawer.total?.cells.cashOut).toBe(drawerExpensePayout + codShortageVariance);
    expect(cashDrawer.total?.cells.cashRefunds).toBe(cashRefundAmount);
    expect(cashDrawer.total?.cells.expected).toBe(zReport.total?.cells.expected);
    expect(cashDrawer.total?.cells.counted).toBe(zReport.total?.cells.counted);
    expect(cashDrawer.total?.cells.over).toBe(zReport.total?.cells.over);
    expect(cashDrawer.total?.cells.noSale).toBe(zReport.total?.cells.noSale);
    expect(kpiVal(cashDrawer, "nosale")).toBe(kpiVal(zReport, "nosale"));
    expect(kpiVal(cashDrawer, "out")).toBe(drawerExpensePayout + codShortageVariance);
    expect(kpiVal(cashDrawer, "refunds")).toBe(cashRefundAmount);
    expect(kpiVal(cashDrawer, "short")).toBe(-50);

    // Internal Cash Drawer arithmetic check (sum of visible columns MUST equal expected)
    const cdTotal = cashDrawer.total!.cells;
    const cdVisibleReconciled =
      Number(cdTotal.float ?? 0) +
      Number(cdTotal.cashSales ?? 0) +
      Number(cdTotal.creditCash ?? 0) +
      Number(cdTotal.cashDeposits ?? 0) +
      Number(cdTotal.cashIn ?? 0) -
      Number(cdTotal.cashOut ?? 0) -
      Number(cdTotal.cashRefunds ?? 0);
    expect(cdVisibleReconciled).toBe(Number(cdTotal.expected));

    // Check Sales Summary == PnL == Z-Report net sales
    expect(salesSummary.total?.cells.net).toBe(expectedNetSales);
    expect(kpiVal(salesSummary, "net")).toBe(expectedNetSales);
    expect(rowById(pnl, "net").cells.amount).toBe(expectedNetSales);
    expect(salesSummary.total?.cells.net).toBe(zReport.total?.cells.net);
    expect(rowById(pnl, "net").cells.amount).toBe(zReport.total?.cells.net);
    expect(rowById(pnl, "opex").cells.amount).toBe(-drawerExpensePayout);

    // Check Delivery report COD reconciliation
    const riderRow = rowById(delivery, `rider:${riderId}`);
    expect(riderRow.cells.codExpected).toBe(deliveryOrder.codExpected);
    expect(riderRow.cells.codSubmitted).toBe(codSubmittedCash);
    expect(riderRow.cells.variance).toBe(-codShortageVariance);
    expect(delivery.total?.cells.codExpected).toBe(deliveryOrder.codExpected);
    expect(delivery.total?.cells.codSubmitted).toBe(codSubmittedCash);
    expect(delivery.total?.cells.variance).toBe(-codShortageVariance);
    expect(kpiVal(delivery, "codVar")).toBe(-codShortageVariance);
  });
});
