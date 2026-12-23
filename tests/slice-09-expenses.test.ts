import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import {
  DELETE as expenseDelete,
  GET as expensesGet,
  PATCH as expensePatch,
  POST as expensesPost,
} from "@/app/api/expenses/route";
import { POST as expenseDecidePost } from "@/app/api/expenses/[id]/decide/route";
import { POST as expensePayPost } from "@/app/api/expenses/[id]/pay/route";
import { GET as expensesUpcomingGet } from "@/app/api/expenses/upcoming/route";
import { GET as shiftCurrentGet } from "@/app/api/shifts/current/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { newId } from "@/lib/id";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { cashDrawerMoves, expensePayments, expenses } from "@/server/db/schema";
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

describe("SLICE-09 Unified Expenses & Approvals, Vendor Dues & 1-to-1 Drawer Payout Link", () => {
  beforeEach(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice09-"));
    process.env.DB_PATH = path.join(tmpDir, "pos.db");
    closeDb();
    resetPinRateLimits();
    const db = getDb();
    await seedAll(db);
  });

  afterEach(() => {
    closeDb();
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("1. Drawer payout requires an active open shift (409 SHIFT_REQUIRED) and rolls back atomically", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // No shift open -> drawer expense fails 409 SHIFT_REQUIRED with zero DB rows left behind
    const failedDrawer = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Vegetables and herbs",
          vendor: "Sabzi Mandi",
          category: "ing",
          payMethod: "drawer",
          amount: 5000,
        },
      }),
      {},
    );
    expect(failedDrawer.status).toBe(409);
    const failedBody = (await failedDrawer.json()) as { error: { code: string } };
    expect(failedBody.error.code).toBe("SHIFT_REQUIRED");
    expect(db.select().from(expenses).all()).toHaveLength(0);
    expect(db.select().from(expensePayments).all()).toHaveLength(0);
    expect(db.select().from(cashDrawerMoves).all()).toHaveLength(0);

    // Non-drawer credit expense succeeds without an open shift
    const bankCredit = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Mutton & beef",
          vendor: "Butt Meat Shop",
          category: "ing",
          payMethod: "bank",
          amount: 10000,
          paidAmount: 2000,
        },
      }),
      {},
    );
    expect(bankCredit.status).toBe(201);
    const creditBody = (await bankCredit.json()) as {
      data: { expense: { id: string; paidAmount: number; owedAmount: number } };
    };
    expect(creditBody.data.expense.paidAmount).toBe(2000);
    expect(creditBody.data.expense.owedAmount).toBe(8000);

    // Settling that credit expense from drawer without an open shift fails 409 SHIFT_REQUIRED
    const failedPay = await expensePayPost(
      lanReq(`/api/expenses/${creditBody.data.expense.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 3000, payMethod: "drawer" },
      }),
      { params: Promise.resolve({ id: creditBody.data.expense.id }) },
    );
    expect(failedPay.status).toBe(409);
    const payErr = (await failedPay.json()) as { error: { code: string } };
    expect(payErr.error.code).toBe("SHIFT_REQUIRED");

    // paidAmount must remain unchanged at 2000
    const row = db
      .select()
      .from(expenses)
      .where(eq(expenses.id, creditBody.data.expense.id))
      .get()!;
    expect(row.paidAmount).toBe(2000);
    expect(db.select().from(cashDrawerMoves).all()).toHaveLength(0);
  });

  it("2. Writes 1-to-1 expense_payments.cash_drawer_move_id, reduces shift expected_cash, and dedupes idempotent replay", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // Open shift with Rs 20,000 float
    const openRes = await shiftOpenPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat: 20000 },
      }),
      {},
    );
    expect(openRes.status).toBe(201);
    const openBody = (await openRes.json()) as { data: { shift: { id: string } } };
    const shiftId = openBody.data.shift.id;

    // Record approved drawer expense of Rs 4,500
    const expRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "LPG cylinders",
          vendor: "Al-Noor Gas",
          category: "fuel",
          payMethod: "drawer",
          amount: 4500,
        },
      }),
      {},
    );
    expect(expRes.status).toBe(201);
    const expBody = (await expRes.json()) as {
      data: {
        expense: {
          id: string;
          payments: Array<{ id: string; cashDrawerMoveId: string | null; amount: number }>;
        };
      };
    };
    const expenseId = expBody.data.expense.id;
    const moveId = expBody.data.expense.payments[0]?.cashDrawerMoveId;
    expect(moveId).toBeTruthy();

    const moveRow = db
      .select()
      .from(cashDrawerMoves)
      .where(eq(cashDrawerMoves.id, moveId!))
      .get()!;
    expect(moveRow.kind).toBe("cash_out");
    expect(moveRow.amount).toBe(4500);
    expect(moveRow.shiftId).toBe(shiftId);
    expect(moveRow.expenseId).toBe(expenseId);

    // Shift expected_cash drops from 20,000 to 15,500
    const shift1 = await shiftCurrentGet(lanReq("/api/shifts/current", { cookie: managerCookie }), {});
    const shift1Body = (await shift1.json()) as {
      data: { report: { expectedCash: number; drawerMoves: { cashOut: number } } };
    };
    expect(shift1Body.data.report.expectedCash).toBe(15500);
    expect(shift1Body.data.report.drawerMoves.cashOut).toBe(4500);

    // Partial credit expense paid later from drawer with Idempotency-Key
    const creditRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Takeaway boxes",
          vendor: "Hafiz Packaging",
          category: "pack",
          payMethod: "bank",
          amount: 8000,
          paidAmount: 0,
        },
      }),
      {},
    );
    const creditId = ((await creditRes.json()) as { data: { expense: { id: string } } }).data
      .expense.id;

    const idemKey = newId();
    const settleRes = await expensePayPost(
      lanReq(`/api/expenses/${creditId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: idemKey,
        body: { amount: 2500, payMethod: "drawer", note: "Partial drawer cash" },
      }),
      { params: Promise.resolve({ id: creditId }) },
    );
    expect(settleRes.status).toBe(200);
    const settleBody = (await settleRes.json()) as {
      data: { payment: { cashDrawerMoveId: string | null }; expense: { paidAmount: number } };
    };
    expect(settleBody.data.payment.cashDrawerMoveId).toBeTruthy();
    expect(settleBody.data.expense.paidAmount).toBe(2500);

    // Replay same Idempotency-Key -> returns 200 without creating a second drawer move
    const replayRes = await expensePayPost(
      lanReq(`/api/expenses/${creditId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: idemKey,
        body: { amount: 2500, payMethod: "drawer", note: "Partial drawer cash" },
      }),
      { params: Promise.resolve({ id: creditId }) },
    );
    expect(replayRes.status).toBe(200);
    expect(replayRes.headers.get("x-idempotent-replay")).toBe("true");

    // Expected cash is 20,000 - 4,500 - 2,500 = 13,000 (no double-deduction)
    const shift2 = await shiftCurrentGet(lanReq("/api/shifts/current", { cookie: managerCookie }), {});
    const shift2Body = (await shift2.json()) as {
      data: { report: { expectedCash: number; drawerMoves: { cashOut: number } } };
    };
    expect(shift2Body.data.report.expectedCash).toBe(13000);
    expect(shift2Body.data.report.drawerMoves.cashOut).toBe(7000);
    expect(db.select().from(cashDrawerMoves).all()).toHaveLength(2);
  });

  it("3. Rejects partial overpayment (400 PAYMENT_EXCEEDS_OWED) and initial paidAmount > amount", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // Initial paidAmount > amount -> 400 VALIDATION_ERROR
    const badCreate = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Freezer repair",
          vendor: "Cool Tech",
          category: "rep",
          payMethod: "bank",
          amount: 10000,
          paidAmount: 10001,
        },
      }),
      {},
    );
    expect(badCreate.status).toBe(400);

    // Valid credit expense: amount 10,000, paid 4,500 (owed 5,500)
    const createRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Freezer repair",
          vendor: "Cool Tech",
          category: "rep",
          payMethod: "bank",
          amount: 10000,
          paidAmount: 4500,
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const id = ((await createRes.json()) as { data: { expense: { id: string } } }).data.expense.id;

    // Overpay by Rs 1 -> 400 PAYMENT_EXCEEDS_OWED
    const overpay = await expensePayPost(
      lanReq(`/api/expenses/${id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 5501, payMethod: "bank" },
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(overpay.status).toBe(400);
    const overErr = (await overpay.json()) as { error: { code: string } };
    expect(overErr.error.code).toBe("PAYMENT_EXCEEDS_OWED");
    expect(db.select().from(expenses).where(eq(expenses.id, id)).get()!.paidAmount).toBe(4500);

    // Exact remaining Rs 5,500 succeeds -> owedAmount === 0
    const exactPay = await expensePayPost(
      lanReq(`/api/expenses/${id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 5500, payMethod: "bank" },
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(exactPay.status).toBe(200);
    const exactBody = (await exactPay.json()) as {
      data: { expense: { paidAmount: number; owedAmount: number } };
    };
    expect(exactBody.data.expense.paidAmount).toBe(10000);
    expect(exactBody.data.expense.owedAmount).toBe(0);

    // Paying another Rs 1 once settled -> 400 PAYMENT_EXCEEDS_OWED
    const extraPay = await expensePayPost(
      lanReq(`/api/expenses/${id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 1, payMethod: "bank" },
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(extraPay.status).toBe(400);
  });

  it("4. Enforces unified approval workflow, RBAC, upcoming bill deduplication, and drawer-linked delete guard", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const db = getDb();

    // Waiter cannot read expenses list
    const waiterRead = await expensesGet(lanReq("/api/expenses", { cookie: waiterCookie }), {});
    expect(waiterRead.status).toBe(403);

    // Waiter submits a request trying to spoof status: "approved" -> server forces "pending", paidAmount: 0
    const reqRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          title: "Kitchen deep clean",
          vendor: "Imtiaz",
          category: "cln",
          payMethod: "drawer",
          amount: 3000,
          status: "approved",
        },
      }),
      {},
    );
    expect(reqRes.status).toBe(201);
    const reqBody = (await reqRes.json()) as {
      data: { expense: { id: string; status: string; paidAmount: number } };
    };
    expect(reqBody.data.expense.status).toBe("pending");
    expect(reqBody.data.expense.paidAmount).toBe(0);
    expect(db.select().from(cashDrawerMoves).all()).toHaveLength(0);
    const reqId = reqBody.data.expense.id;

    // Waiter cannot approve
    const waiterDecide = await expenseDecidePost(
      lanReq(`/api/expenses/${reqId}/decide`, {
        method: "POST",
        cookie: waiterCookie,
        body: { decision: "approved" },
      }),
      { params: Promise.resolve({ id: reqId }) },
    );
    expect(waiterDecide.status).toBe(403);

    // Manager rejects, restores to pending, opens shift, then approves -> creates 1-to-1 drawer move
    const rejRes = await expenseDecidePost(
      lanReq(`/api/expenses/${reqId}/decide`, {
        method: "POST",
        cookie: managerCookie,
        body: { decision: "rejected", note: "Wait till Friday" },
      }),
      { params: Promise.resolve({ id: reqId }) },
    );
    expect(rejRes.status).toBe(200);
    expect(((await rejRes.json()) as { data: { expense: { status: string } } }).data.expense.status).toBe(
      "rejected",
    );

    const restoreRes = await expenseDecidePost(
      lanReq(`/api/expenses/${reqId}/decide`, {
        method: "POST",
        cookie: managerCookie,
        body: { decision: "pending" },
      }),
      { params: Promise.resolve({ id: reqId }) },
    );
    expect(restoreRes.status).toBe(200);
    expect(
      ((await restoreRes.json()) as { data: { expense: { status: string } } }).data.expense.status,
    ).toBe("pending");

    await shiftOpenPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat: 10000 },
      }),
      {},
    );

    const appRes = await expenseDecidePost(
      lanReq(`/api/expenses/${reqId}/decide`, {
        method: "POST",
        cookie: managerCookie,
        body: { decision: "approved" },
      }),
      { params: Promise.resolve({ id: reqId }) },
    );
    expect(appRes.status).toBe(200);
    const appBody = (await appRes.json()) as {
      data: {
        expense: {
          status: string;
          paidAmount: number;
          payments: Array<{ cashDrawerMoveId: string | null }>;
        };
      };
    };
    expect(appBody.data.expense.status).toBe("approved");
    expect(appBody.data.expense.paidAmount).toBe(3000);
    expect(appBody.data.expense.payments[0]?.cashDrawerMoveId).toBeTruthy();

    const shiftRes = await shiftCurrentGet(lanReq("/api/shifts/current", { cookie: managerCookie }), {});
    expect(
      ((await shiftRes.json()) as { data: { report: { expectedCash: number } } }).data.report
        .expectedCash,
    ).toBe(7000);

    // Deleting an expense paid from the cash drawer is blocked (409)
    const blockDel = await expenseDelete(
      lanReq(`/api/expenses?id=${encodeURIComponent(reqId)}`, {
        method: "DELETE",
        cookie: managerCookie,
      }),
      {},
    );
    expect(blockDel.status).toBe(409);

    // Upcoming bills are derived strictly from real SQLite rows (recurring + unpaid credit with dueBy)
    const upEmpty = await expensesUpcomingGet(
      lanReq("/api/expenses/upcoming", { cookie: managerCookie }),
      {},
    );
    expect(upEmpty.status).toBe(200);
    expect(
      ((await upEmpty.json()) as { data: { bills: unknown[] } }).data.bills,
    ).toEqual([]);

    const now = Date.now();
    const lastMonth = new Date(now);
    lastMonth.setMonth(lastMonth.getMonth() - 1);
    const inThreeDays = now + 3 * 86_400_000;

    const prevRecurringRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Rent · Gulberg branch",
          vendor: "Gulberg Properties",
          category: "rent",
          payMethod: "bank",
          amount: 250000,
          isRecurring: true,
          recurringKey: "rent-gul-prev",
          spentAt: lastMonth.getTime(),
        },
      }),
      {},
    );
    expect(prevRecurringRes.status).toBe(201);

    const creditRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Mutton bulk delivery",
          vendor: "Butt Meat Shop",
          category: "ing",
          payMethod: "bank",
          amount: 40000,
          paidAmount: 0,
          dueBy: inThreeDays,
        },
      }),
      {},
    );
    expect(creditRes.status).toBe(201);
    const creditExpenseId = (
      (await creditRes.json()) as { data: { expense: { id: string } } }
    ).data.expense.id;

    // Upcoming bills return both the next recurring cycle and the unpaid credit bill
    const upBefore = await expensesUpcomingGet(
      lanReq("/api/expenses/upcoming", { cookie: managerCookie }),
      {},
    );
    expect(upBefore.status).toBe(200);
    const upcomingList = (
      (await upBefore.json()) as {
        data: { bills: Array<{ id: string; what: string; who: string; cat: string; amount: number }> };
      }
    ).data.bills;
    expect(upcomingList).toHaveLength(2);
    const dueBill = upcomingList.find((b) => b.id === `due-${creditExpenseId}`);
    const recurringBill = upcomingList.find((b) => b.id !== `due-${creditExpenseId}`);
    expect(dueBill?.amount).toBe(40000);
    expect(recurringBill?.what).toBe("Rent · Gulberg branch");

    // Paying the recurring bill with its cycle recurringKey removes it from upcoming
    const payBillRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: recurringBill!.what,
          vendor: recurringBill!.who,
          category: recurringBill!.cat,
          payMethod: "bank",
          amount: recurringBill!.amount,
          isRecurring: true,
          recurringKey: recurringBill!.id,
        },
      }),
      {},
    );
    expect(payBillRes.status).toBe(201);
    const paidBillId = ((await payBillRes.json()) as { data: { expense: { id: string } } }).data
      .expense.id;

    const upAfterRecurring = await expensesUpcomingGet(
      lanReq("/api/expenses/upcoming", { cookie: managerCookie }),
      {},
    );
    const afterRecurringIds = (
      (await upAfterRecurring.json()) as { data: { bills: Array<{ id: string }> } }
    ).data.bills.map((b) => b.id);
    expect(afterRecurringIds).not.toContain(recurringBill!.id);
    expect(afterRecurringIds).toContain(`due-${creditExpenseId}`);

    // Settling the credit expense removes its `due-<id>` entry from upcoming
    const settleCreditRes = await expensePayPost(
      lanReq(`/api/expenses/${creditExpenseId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 40000, payMethod: "bank" },
      }),
      { params: Promise.resolve({ id: creditExpenseId }) },
    );
    expect(settleCreditRes.status).toBe(200);

    const upAfterAll = await expensesUpcomingGet(
      lanReq("/api/expenses/upcoming", { cookie: managerCookie }),
      {},
    );
    const afterAllIds = (
      (await upAfterAll.json()) as { data: { bills: Array<{ id: string }> } }
    ).data.bills.map((b) => b.id);
    expect(afterAllIds).not.toContain(recurringBill!.id);
    expect(afterAllIds).not.toContain(`due-${creditExpenseId}`);

    // Patch metadata & soft-delete unlinked bank expense cleanly
    const patchRes = await expensePatch(
      lanReq("/api/expenses", {
        method: "PATCH",
        cookie: managerCookie,
        body: { id: paidBillId, hasReceipt: true, note: "Receipt filed" },
      }),
      {},
    );
    expect(patchRes.status).toBe(200);
    expect(
      ((await patchRes.json()) as { data: { expense: { hasReceipt: boolean } } }).data.expense
        .hasReceipt,
    ).toBe(true);

    const delBank = await expenseDelete(
      lanReq(`/api/expenses?id=${encodeURIComponent(paidBillId)}`, {
        method: "DELETE",
        cookie: managerCookie,
      }),
      {},
    );
    expect(delBank.status).toBe(200);
  });
});
