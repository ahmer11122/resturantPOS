import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as approvePost } from "@/app/api/auth/approve/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as billsGet } from "@/app/api/bills/route";
import { GET as billByIdGet } from "@/app/api/bills/[id]/route";
import { POST as billRefundPost } from "@/app/api/bills/[id]/refund/route";
import { POST as billReprintPost } from "@/app/api/bills/[id]/reprint/route";
import { POST as billVoidPost } from "@/app/api/bills/[id]/void/route";
import { GET as customersGet, POST as customersPost } from "@/app/api/customers/route";
import { POST as customerPayCreditPost } from "@/app/api/customers/[id]/pay-credit/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { POST as promoValidatePost } from "@/app/api/promos/validate/route";
import { POST as shiftCashMovePost } from "@/app/api/shifts/[id]/cash-move/route";
import { POST as shiftClosePost } from "@/app/api/shifts/[id]/close/route";
import { GET as shiftCurrentGet } from "@/app/api/shifts/current/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { GET as shiftReportGet } from "@/app/api/shifts/[id]/report/route";
import { POST as tableMergePost } from "@/app/api/tables/[id]/merge/route";
import { POST as voucherValidatePost } from "@/app/api/vouchers/validate/route";
import { newId } from "@/lib/id";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  auditLogs,
  customers,
  diningTables,
  giftVouchers,
  orderPayments,
  orderRefunds,
  orders,
} from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";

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

async function createSampleOrder(
  cookie: string,
  overrides: {
    serviceType?: "dine-in" | "takeaway" | "delivery" | "foodpanda";
    tableNo?: string;
    customerId?: string;
    lines?: Array<{ menuItemId: string; variantId?: string; qty: number }>;
    sendNow?: boolean;
  } = {},
): Promise<{ id: string; billNo: number; subtotal: number; total: number }> {
  const res = await ordersPost(
    lanReq("/api/orders", {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body: {
        serviceType: overrides.serviceType ?? "dine-in",
        tableNo: overrides.tableNo,
        customerId: overrides.customerId,
        guests: 2,
        sendNow: overrides.sendNow ?? true,
        lines: overrides.lines ?? [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
      },
    }),
    {},
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as {
    data: { order: { id: string; billNo: number; subtotal: number; total: number } };
  }).data.order;
}

async function openBranchShift(cookie: string, openingFloat = 5000): Promise<string> {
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

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice05-"));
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

describe("SLICE-05 Payments (UI Tax Freeze, Vouchers & Promos), Khata, Bills & Shifts/Z-Report", () => {
  it("1. Settlement fails without open shift (409 SHIFT_REQUIRED) and double shift open fails (409 SHIFT_ALREADY_OPEN)", async () => {
    const cashierCookie = await loginAs("S-05", "2222");
    const waiterCookie = await loginAs("S-03", "3333");

    // Current shift starts as null
    const curEmpty = await shiftCurrentGet(lanReq("/api/shifts/current", { cookie: cashierCookie }), {});
    expect(curEmpty.status).toBe(200);
    expect(((await curEmpty.json()) as { data: { shift: unknown } }).data.shift).toBeNull();

    // Order created without open shift -> payment blocked with 409 SHIFT_REQUIRED
    const order = await createSampleOrder(cashierCookie, { tableNo: "T1" });
    const blockedPay = await orderPayPost(
      lanReq(`/api/orders/${order.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", tendered: 5000 },
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(blockedPay.status).toBe(409);
    expect(((await blockedPay.json()) as { error: { code: string } }).error.code).toBe("SHIFT_REQUIRED");

    // Waiter without `dayClose` cannot open a shift
    const waiterOpen = await shiftOpenPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: waiterCookie,
        body: { shiftKind: "day", openingFloat: 5000 },
      }),
      {},
    );
    expect(waiterOpen.status).toBe(403);

    // Cashier (`dayClose`) opens shift -> 201
    const shiftId = await openBranchShift(cashierCookie, 5000);
    expect(shiftId).toBeTruthy();

    // Second concurrent open shift rejected by partial unique index `uq_shifts_open_branch` -> 409 SHIFT_ALREADY_OPEN
    const doubleOpen = await shiftOpenPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: cashierCookie,
        body: { shiftKind: "afternoon", openingFloat: 2000 },
      }),
      {},
    );
    expect(doubleOpen.status).toBe(409);
    expect(((await doubleOpen.json()) as { error: { code: string } }).error.code).toBe(
      "SHIFT_ALREADY_OPEN",
    );
  });

  it("2. Freezes exact UI tax rules (Card/Wallet = 5%, Cash/Bank/Account/Foodpanda = 16%), applies Promo as discount, and splits Gift Voucher + residual payment with shift_id", async () => {
    const cashierCookie = await loginAs("S-05", "2222");
    const shiftId = await openBranchShift(cashierCookie, 5000);

    // Validate seeded promo & gift voucher endpoints
    const promoRes = await promoValidatePost(
      lanReq("/api/promos/validate", {
        method: "POST",
        cookie: cashierCookie,
        body: { code: "welcome10", subtotal: 1050 },
      }),
      {},
    );
    expect(promoRes.status).toBe(200);
    const promoBody = (await promoRes.json()) as {
      data: { promo: { code: string; discountPct: number; estimatedDiscount: number } };
    };
    expect(promoBody.data.promo.code).toBe("WELCOME10");
    expect(promoBody.data.promo.discountPct).toBe(10);
    expect(promoBody.data.promo.estimatedDiscount).toBe(105);

    const voucherRes = await voucherValidatePost(
      lanReq("/api/vouchers/validate", {
        method: "POST",
        cookie: cashierCookie,
        body: { code: "gift500" },
      }),
      {},
    );
    expect(voucherRes.status).toBe(200);
    expect(
      ((await voucherRes.json()) as { data: { voucher: { remainingValue: number } } }).data.voucher
        .remainingValue,
    ).toBe(500);

    // Dine-in order on T2 merged with T3: Chicken Karahi Half (Rs 1050)
    const cardOrder = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T2",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    const mergeRes = await tableMergePost(
      lanReq("/api/tables/T2/merge", {
        method: "POST",
        cookie: cashierCookie,
        body: { secondaryTableIds: ["T3"] },
      }),
      { params: Promise.resolve({ id: "T2" }) },
    );
    expect(mergeRes.status).toBe(200);

    // Pay with Card + WELCOME10 (10% discount) + GIFT500 voucher + Rs 50 tip
    // Arithmetic: subtotal=1050, discount=105 -> afterDiscount=945, Card tax 5% = round(47.25)=47 -> raw=992 -> round(5)=990
    // Voucher uses 500, residual Card due = 990 - 500 + 50 tip = 540
    const payCardRes = await orderPayPost(
      lanReq(`/api/orders/${cardOrder.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          method: "Card",
          referenceNo: "VISA 4421",
          promoCode: "WELCOME10",
          voucherCode: "GIFT500",
          tipAmount: 50,
        },
      }),
      { params: Promise.resolve({ id: cardOrder.id }) },
    );
    expect(payCardRes.status).toBe(200);
    const cardData = (await payCardRes.json()) as {
      data: {
        order: {
          status: string;
          shiftId: string;
          promoCode: string;
          discountPct: number;
          discountAmount: number;
          taxBps: number;
          taxAmount: number;
          total: number;
          tipAmount: number;
        };
        payments: Array<{
          method: string;
          voucherCode: string | null;
          amount: number;
          shiftId: string;
        }>;
      };
    };
    expect(cardData.data.order.status).toBe("closed");
    expect(cardData.data.order.shiftId).toBe(shiftId);
    expect(cardData.data.order.promoCode).toBe("WELCOME10");
    expect(cardData.data.order.discountPct).toBe(10);
    expect(cardData.data.order.discountAmount).toBe(105);
    expect(cardData.data.order.taxBps).toBe(500);
    expect(cardData.data.order.taxAmount).toBe(47);
    expect(cardData.data.order.total).toBe(990);
    expect(cardData.data.order.tipAmount).toBe(50);

    // Two distinct order_payments rows, both carrying `shiftId`
    expect(cardData.data.payments).toHaveLength(2);
    expect(cardData.data.payments[0]).toMatchObject({
      method: "GiftVoucher",
      voucherCode: "GIFT500",
      amount: 500,
      shiftId,
    });
    expect(cardData.data.payments[1]).toMatchObject({
      method: "Card",
      voucherCode: null,
      amount: 540,
      shiftId,
    });

    // Gift voucher remaining_value decremented to 0 and depleted on reuse
    const db = getDb();
    const voucherRow = db.select().from(giftVouchers).where(eq(giftVouchers.code, "GIFT500")).get();
    expect(voucherRow?.remainingValue).toBe(0);
    const depletedRes = await voucherValidatePost(
      lanReq("/api/vouchers/validate", {
        method: "POST",
        cookie: cashierCookie,
        body: { code: "GIFT500" },
      }),
      {},
    );
    expect(depletedRes.status).toBe(409);

    // Table T2 and merged T3 both transitioned to cleaning & unlinked
    const t2 = db.select().from(diningTables).where(eq(diningTables.tableNo, "T2")).get();
    const t3 = db.select().from(diningTables).where(eq(diningTables.tableNo, "T3")).get();
    expect(t2?.status).toBe("cleaning");
    expect(t2?.activeOrderId).toBeNull();
    expect(t3?.status).toBe("cleaning");
    expect(t3?.mergedIntoTableId).toBeNull();

    // Verify Wallet (JazzCash) = 5% (500 bps) vs Cash / Bank / Foodpanda = 16% (1600 bps)
    const walletOrder = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T4",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    const payWallet = await orderPayPost(
      lanReq(`/api/orders/${walletOrder.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "JazzCash" },
      }),
      { params: Promise.resolve({ id: walletOrder.id }) },
    );
    expect(payWallet.status).toBe(200);
    const walletJson = (await payWallet.json()) as { data: { order: { taxBps: number; taxAmount: number } } };
    expect(walletJson.data.order.taxBps).toBe(500);
    expect(walletJson.data.order.taxAmount).toBe(53); // round(1050 * 0.05)

    for (const { method, serviceType, tableNo } of [
      { method: "Cash", serviceType: "dine-in" as const, tableNo: "T5" },
      { method: "Bank", serviceType: "dine-in" as const, tableNo: "T6" },
      { method: "Foodpanda", serviceType: "foodpanda" as const, tableNo: undefined },
    ]) {
      const o = await createSampleOrder(cashierCookie, {
        serviceType,
        tableNo,
        lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
      });
      const res = await orderPayPost(
        lanReq(`/api/orders/${o.id}/pay`, {
          method: "POST",
          cookie: cashierCookie,
          idempotencyKey: newId(),
          body: { method, tendered: method === "Cash" ? 2000 : undefined },
        }),
        { params: Promise.resolve({ id: o.id }) },
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { data: { order: { taxBps: number } } };
      expect(data.data.order.taxBps).toBe(1600);
    }
  });

  it("3. Duplicate payment Idempotency-Key returns 200 without double-charging or double-decrementing vouchers", async () => {
    const cashierCookie = await loginAs("S-05", "2222");
    await openBranchShift(cashierCookie, 3000);

    const order = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T7",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });

    const idemKey = newId();
    const body = { method: "Cash", tendered: 1000, voucherCode: "GIFT1000" };

    const first = await orderPayPost(
      lanReq(`/api/orders/${order.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: idemKey,
        body,
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(first.status).toBe(200);
    const firstJson = await first.json();

    // Exact replay returns 200 with X-Idempotent-Replay: true
    const replay = await orderPayPost(
      lanReq(`/api/orders/${order.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: idemKey,
        body,
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    expect(await replay.json()).toEqual(firstJson);

    // Same key with different payload -> 409 IDEMPOTENCY_CONFLICT
    const conflict = await orderPayPost(
      lanReq(`/api/orders/${order.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: idemKey,
        body: { method: "Card" },
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(conflict.status).toBe(409);

    // DB has exact non-duplicated payment rows and voucher remaining_value = 0 (not negative)
    const db = getDb();
    const payments = db.select().from(orderPayments).where(eq(orderPayments.orderId, order.id)).all();
    expect(payments).toHaveLength(2); // GiftVoucher 1000 + Cash 220
    const v = db.select().from(giftVouchers).where(eq(giftVouchers.code, "GIFT1000")).get();
    expect(v?.remainingValue).toBe(0);
  });

  it("4. Enforces customer read privacy, Khata credit limit & repayment, partial refund with scoped approval, and rejects over-refund (400)", async () => {
    const cashierCookie = await loginAs("S-05", "2222");
    const kitchenCookie = await loginAs("S-01", "5555");
    const riderCookie = await loginAs("S-09", "7777");
    const shiftId = await openBranchShift(cashierCookie, 2000);

    // Privacy: kitchen & rider cannot read /api/customers -> 403
    expect(
      (await customersGet(lanReq("/api/customers", { cookie: kitchenCookie }), {})).status,
    ).toBe(403);
    expect(
      (await customersGet(lanReq("/api/customers", { cookie: riderCookie }), {})).status,
    ).toBe(403);

    // Create Khata customer with Rs 1,500 limit
    const custRes = await customersPost(
      lanReq("/api/customers", {
        method: "POST",
        cookie: cashierCookie,
        body: { name: "Tariq Corporate", phone: "0300-9911223", area: "Gulberg III", creditLimit: 1500 },
      }),
      {},
    );
    expect(custRes.status).toBe(201);
    const customerId = ((await custRes.json()) as { data: { customer: { id: string } } }).data.customer.id;

    // Order totaling > Rs 1,500 (Full Chicken Karahi Rs 1950 + 16% tax = Rs 2260) rejected with 409 CREDIT_LIMIT_EXCEEDED
    const bigOrder = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T8",
      customerId,
      lines: [{ menuItemId: "chk-karahi", variantId: "full", qty: 1 }],
    });
    const overLimit = await orderPayPost(
      lanReq(`/api/orders/${bigOrder.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Account", customerId },
      }),
      { params: Promise.resolve({ id: bigOrder.id }) },
    );
    expect(overLimit.status).toBe(409);
    expect(((await overLimit.json()) as { error: { code: string } }).error.code).toBe(
      "CREDIT_LIMIT_EXCEEDED",
    );

    // Unpaid bigOrder can be voided with manager approval (since cashier lacks `voids`)
    const voidToken = await getManagerApproval(cashierCookie, {
      action: "void",
      entityId: bigOrder.id,
      maxAmount: bigOrder.total,
    });
    const voidRes = await billVoidPost(
      lanReq(`/api/bills/${bigOrder.id}/void`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: voidToken,
        body: { reason: "Customer exceeded credit limit" },
      }),
      { params: Promise.resolve({ id: bigOrder.id }) },
    );
    expect(voidRes.status).toBe(200);
    expect(((await voidRes.json()) as { data: { bill: { status: string } } }).data.bill.status).toBe("voided");

    // Order within Rs 1,500 credit limit (Half Karahi Rs 1050 + 16% = Rs 1220) succeeds on Account
    const creditOrder = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T9",
      customerId,
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    const payAccount = await orderPayPost(
      lanReq(`/api/orders/${creditOrder.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Account", customerId },
      }),
      { params: Promise.resolve({ id: creditOrder.id }) },
    );
    expect(payAccount.status).toBe(200);
    const payAccData = (await payAccount.json()) as {
      data: { order: { total: number; taxBps: number }; payments: Array<{ id: string }> };
    };
    expect(payAccData.data.order.taxBps).toBe(1600);
    expect(payAccData.data.order.total).toBe(1220);

    const db = getDb();
    expect(
      db.select().from(customers).where(eq(customers.id, customerId)).get()?.creditBalance,
    ).toBe(1220);

    // Credit repayment via Cash (idempotent) reduces creditBalance from 1220 -> 720
    const repayKey = newId();
    const repayRes = await customerPayCreditPost(
      lanReq(`/api/customers/${customerId}/pay-credit`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: repayKey,
        body: { amount: 500, method: "Cash", note: "Partial Khata settlement" },
      }),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(repayRes.status).toBe(200);
    expect(
      ((await repayRes.json()) as { data: { customer: { creditBalance: number } } }).data.customer
        .creditBalance,
    ).toBe(720);

    // Overpayment > remaining 720 rejected with 400 OVERPAYMENT
    const overPay = await customerPayCreditPost(
      lanReq(`/api/customers/${customerId}/pay-credit`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { amount: 800, method: "Cash" },
      }),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(overPay.status).toBe(400);

    // Partial refund on a Cash-paid bill: cashier needs manager scoped approval
    const cashOrder = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T10",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    const payCash = await orderPayPost(
      lanReq(`/api/orders/${cashOrder.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", tendered: 1500 },
      }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(payCash.status).toBe(200);
    const cashPaymentId = ((await payCash.json()) as { data: { payments: Array<{ id: string }> } })
      .data.payments[0]!.id;

    // Without approval -> 403 APPROVAL_REQUIRED
    const unapprovedRefund = await billRefundPost(
      lanReq(`/api/bills/${cashOrder.id}/refund`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { amount: 400, originalPaymentId: cashPaymentId, reason: "Item cold" },
      }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(unapprovedRefund.status).toBe(403);

    // With scoped manager approval -> 200, records `shift_id` and `original_payment_id`
    const refundToken = await getManagerApproval(cashierCookie, {
      action: "refund",
      entityId: cashOrder.id,
      maxAmount: 400,
    });
    const refundOk = await billRefundPost(
      lanReq(`/api/bills/${cashOrder.id}/refund`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        approvalToken: refundToken,
        body: { amount: 400, originalPaymentId: cashPaymentId, reason: "Item cold" },
      }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(refundOk.status).toBe(200);
    const refundRows = db.select().from(orderRefunds).where(eq(orderRefunds.orderId, cashOrder.id)).all();
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]?.shiftId).toBe(shiftId);
    expect(refundRows[0]?.originalPaymentId).toBe(cashPaymentId);
    expect(refundRows[0]?.amount).toBe(400);

    // Second refund pushing cumulative refunds > order.total (1220) -> 400 REFUND_EXCEEDS_TOTAL
    const managerCookie = await loginAs("S-02", "1234");
    const overRefund = await billRefundPost(
      lanReq(`/api/bills/${cashOrder.id}/refund`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: 900, reason: "Over refund attempt" },
      }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(overRefund.status).toBe(400);
    expect(((await overRefund.json()) as { error: { code: string } }).error.code).toBe(
      "REFUND_EXCEEDS_TOTAL",
    );

    // Reprint requires manager approval for cashier when reprintNeedsPin=true
    const unapprovedReprint = await billReprintPost(
      lanReq(`/api/bills/${cashOrder.id}/reprint`, {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Guest lost slip" },
      }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(unapprovedReprint.status).toBe(403);

    const reprintToken = await getManagerApproval(cashierCookie, {
      action: "reprint",
      entityId: cashOrder.id,
    });
    const reprintOk = await billReprintPost(
      lanReq(`/api/bills/${cashOrder.id}/reprint`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: reprintToken,
        body: { reason: "Guest lost slip" },
      }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(reprintOk.status).toBe(200);

    // Bills list & single bill endpoints reflect payments & refunds
    const listRes = await billsGet(lanReq("/api/bills", { cookie: cashierCookie }), {});
    expect(listRes.status).toBe(200);
    const detailRes = await billByIdGet(
      lanReq(`/api/bills/${cashOrder.id}`, { cookie: cashierCookie }),
      { params: Promise.resolve({ id: cashOrder.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      data: { bill: { paidAmount: number; refundedAmount: number } };
    };
    expect(detailJson.data.bill.paidAmount).toBe(1220);
    expect(detailJson.data.bill.refundedAmount).toBe(400);
  });

  it("5. Shift close blocks on open dine-in orders unless carried over, and Z-report reconciles ALL payment methods + refunds + drawer moves accurately", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");
    const shiftId = await openBranchShift(cashierCookie, 5000);

    // 1) Cash order: Half Karahi (1050 + 16% = 1220)
    const oCash = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T1",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    await orderPayPost(
      lanReq(`/api/orders/${oCash.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", tendered: 1500 },
      }),
      { params: Promise.resolve({ id: oCash.id }) },
    );

    // 2) Card + GiftVoucher order: Half Karahi (1050 + 5% = 1105; GIFT500 + Card 605)
    const oCard = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T2",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    await orderPayPost(
      lanReq(`/api/orders/${oCard.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Card", voucherCode: "GIFT500" },
      }),
      { params: Promise.resolve({ id: oCard.id }) },
    );

    // 3) Easypaisa wallet order: Half Karahi (1050 + 5% = 1105)
    const oWallet = await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T3",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    await orderPayPost(
      lanReq(`/api/orders/${oWallet.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Easypaisa" },
      }),
      { params: Promise.resolve({ id: oWallet.id }) },
    );

    // 4) Foodpanda order: Half Karahi (1050 + 50 packaging = 1100; + 16% tax 176 = 1276 -> round 5 = 1275)
    const oFp = await createSampleOrder(cashierCookie, {
      serviceType: "foodpanda",
      lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
    });
    await orderPayPost(
      lanReq(`/api/orders/${oFp.id}/pay`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { method: "Foodpanda" },
      }),
      { params: Promise.resolve({ id: oFp.id }) },
    );

    // 5) Cash refund of Rs 220 on oCash (manager has `refunds` perm directly)
    const refRes = await billRefundPost(
      lanReq(`/api/bills/${oCash.id}/refund`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: 220, method: "Cash", reason: "Overcharged item" },
      }),
      { params: Promise.resolve({ id: oCash.id }) },
    );
    expect(refRes.status).toBe(200);

    // 6) Cash drawer moves: cash_in 1000, cash_out 350, no_sale (manager has `drawer` perm)
    expect(
      (
        await shiftCashMovePost(
          lanReq(`/api/shifts/${shiftId}/cash-move`, {
            method: "POST",
            cookie: managerCookie,
            body: { kind: "cash_in", amount: 1000, reason: "Change float top-up" },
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
            body: { kind: "cash_out", amount: 350, reason: "Ice purchase" },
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
            body: { kind: "no_sale", amount: 0, reason: "Give change" },
          }),
          { params: Promise.resolve({ id: shiftId }) },
        )
      ).status,
    ).toBe(201);

    // 7) Leave one open dine-in order on T11 -> shift close without carryOpenOrders must fail 409 OPEN_ORDERS_EXIST
    await createSampleOrder(cashierCookie, {
      serviceType: "dine-in",
      tableNo: "T11",
      lines: [{ menuItemId: "naan", qty: 2 }],
    });

    const blockedClose = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: cashierCookie,
        body: { countedCash: 6600 },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(blockedClose.status).toBe(409);
    expect(((await blockedClose.json()) as { error: { code: string } }).error.code).toBe(
      "OPEN_ORDERS_EXIST",
    );

    // Expected cash: openingFloat(5000) + Cash payments(1220) + cashIn(1000) - cashOut(350) - Cash refund(220) = 6650
    // Counted cash = 6600 -> variance = -50
    const closeRes = await shiftClosePost(
      lanReq(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        cookie: cashierCookie,
        body: { countedCash: 6600, carryOpenOrders: true, notes: "Rs 50 short" },
      }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(closeRes.status).toBe(200);

    // Verify GET /api/shifts/[id]/report matches Z-report figures exactly
    const reportRes = await shiftReportGet(
      lanReq(`/api/shifts/${shiftId}/report`, { cookie: cashierCookie }),
      { params: Promise.resolve({ id: shiftId }) },
    );
    expect(reportRes.status).toBe(200);
    const { report } = ((await reportRes.json()) as {
      data: {
        report: {
          shift: { status: string; variance: number };
          orders: { closedCount: number; netSales: number };
          paymentsByMethod: Record<string, { count: number; total: number }>;
          refundsByMethod: Record<string, { count: number; total: number }>;
          totalRefunds: number;
          drawerMoves: { cashIn: number; cashOut: number; noSaleCount: number };
          expectedCash: number;
          countedCash: number;
          variance: number;
        };
      };
    }).data;

    expect(report.shift.status).toBe("closed");
    expect(report.orders.closedCount).toBe(4);
    expect(report.paymentsByMethod.Cash).toEqual({ count: 1, total: 1220 });
    expect(report.paymentsByMethod.GiftVoucher).toEqual({ count: 1, total: 500 });
    expect(report.paymentsByMethod.Card).toEqual({ count: 1, total: 605 });
    expect(report.paymentsByMethod.Easypaisa).toEqual({ count: 1, total: 1105 });
    expect(report.paymentsByMethod.Foodpanda).toEqual({ count: 1, total: 1275 });
    expect(report.refundsByMethod.Cash).toEqual({ count: 1, total: 220 });
    expect(report.totalRefunds).toBe(220);
    expect(report.drawerMoves.cashIn).toBe(1000);
    expect(report.drawerMoves.cashOut).toBe(350);
    expect(report.drawerMoves.noSaleCount).toBe(1);
    expect(report.expectedCash).toBe(6650);
    expect(report.countedCash).toBe(6600);
    expect(report.variance).toBe(-50);

    // DayClose audit log recorded
    const db = getDb();
    const dayCloseLog = db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.kind, "DayClose"))
      .all();
    expect(dayCloseLog).toHaveLength(1);
    expect(dayCloseLog[0]?.entityId).toBe(shiftId);

    // Closed shift allows opening the next shift cleanly
    const nextShiftId = await openBranchShift(cashierCookie, 5000);
    expect(nextShiftId).not.toBe(shiftId);
    const closedOrders = db.select().from(orders).where(eq(orders.shiftId, shiftId)).all();
    expect(closedOrders).toHaveLength(4);
  });
});
