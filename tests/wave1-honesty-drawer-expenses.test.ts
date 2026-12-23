import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as approvePost } from "@/app/api/auth/approve/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as billPrintPost } from "@/app/api/bills/[id]/print/route";
import { POST as billRefundPost } from "@/app/api/bills/[id]/refund/route";
import { POST as billVoidPost } from "@/app/api/bills/[id]/void/route";
import {
  PATCH as expensePatch,
  POST as expensesPost,
} from "@/app/api/expenses/route";
import { POST as expenseDecidePost } from "@/app/api/expenses/[id]/decide/route";
import { POST as expensePayPost } from "@/app/api/expenses/[id]/pay/route";
import { GET as expensesUpcomingGet } from "@/app/api/expenses/upcoming/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as shiftNoSalePost } from "@/app/api/shifts/current/no-sale/route";
import { GET as shiftCurrentGet } from "@/app/api/shifts/current/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { POST as uploadsPost } from "@/app/api/uploads/route";
import { newId } from "@/lib/id";
import { DEFAULT_ROLE_PERMS } from "@/lib/permissions";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  auditLogs,
  cashDrawerMoves,
  notifications,
  staffMembers,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { ApiError } from "@/server/http";
import {
  encodeDrawerKickEscPos,
  encodePreBillEscPos,
  encodeReceiptEscPos,
} from "@/server/print/escpos";
import { getBillById } from "@/server/services/bills";
import {
  createExpenseTx,
  decideExpenseTx,
  getUpcomingBranchBills,
  updateExpense,
} from "@/server/services/expenses";
import { resolveSession } from "@/server/auth/session";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

// Valid 1x1 transparent PNG bytes for receipt upload tests
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let tmpDir: string;
let uploadsDir: string;
let prevDbPath: string | undefined;
let prevUploadsDir: string | undefined;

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

function multipartReq(
  pathname: string,
  formData: FormData,
  cookie: string,
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  headers.set("cookie", cookie);

  return new NextRequest(`${LAN_ORIGIN}${pathname}`, {
    method: "POST",
    headers,
    body: formData,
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

async function createSampleOrder(
  cookie: string,
  overrides: {
    tableNo?: string;
    variantId?: string;
    qty?: number;
    sendNow?: boolean;
  } = {},
): Promise<{ id: string; billNo: number; total: number }> {
  const res = await ordersPost(
    lanReq("/api/orders", {
      method: "POST",
      cookie,
      idempotencyKey: newId(),
      body: {
        serviceType: "dine-in",
        tableNo: overrides.tableNo,
        guests: 2,
        sendNow: overrides.sendNow ?? false,
        lines: [
          {
            menuItemId: "chk-karahi",
            variantId: overrides.variantId ?? "half",
            qty: overrides.qty ?? 1,
          },
        ],
      },
    }),
    {},
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as {
    data: { order: { id: string; billNo: number; total: number } };
  }).data.order;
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

async function patchSettings(cookie: string, body: Record<string, unknown>): Promise<void> {
  const res = await settingsPatch(
    lanReq("/api/settings", { method: "PATCH", cookie, body }),
    {},
  );
  expect(res.status).toBe(200);
}

function makeAuthFromCookie(cookie: string) {
  const rawToken = cookie.slice(`${SESSION_COOKIE_NAME}=`.length);
  const auth = resolveSession(getDb(), rawToken);
  if (!auth) throw new Error("Failed to resolve auth session from cookie");
  return auth;
}

function hasEscDrawerPulse(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length - 1; i += 1) {
    if (bytes[i] === 0x1b && bytes[i + 1] === 0x70) return true;
  }
  return false;
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  prevUploadsDir = process.env.UPLOADS_DIR;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wave1-"));
  uploadsDir = path.join(tmpDir, "uploads");
  process.env.DB_PATH = path.join(tmpDir, "pos.db");
  process.env.UPLOADS_DIR = uploadsDir;
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (prevUploadsDir === undefined) delete process.env.UPLOADS_DIR;
  else process.env.UPLOADS_DIR = prevUploadsDir;
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("Wave 1 — Honesty, Cash Drawer, Print Safety, Security Policies & Expenses", () => {
  it("1. POST /api/shifts/current/no-sale enforces open shift, drawer/PIN approval, audit + shift count, and honest drawerKick outcome", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();

    // No open shift -> 409 SHIFT_REQUIRED
    const noShiftRes = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Making change" },
      }),
      {},
    );
    expect(noShiftRes.status).toBe(409);
    expect(((await noShiftRes.json()) as { error: { code: string } }).error.code).toBe(
      "SHIFT_REQUIRED",
    );

    const shiftId = await openBranchShift(managerCookie, 5000);

    // Non-drawer user (cashier lacks `drawer` by default) -> 403 APPROVAL_REQUIRED
    const blockedNoPerm = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Customer asked for change" },
      }),
      {},
    );
    expect(blockedNoPerm.status).toBe(403);
    expect(((await blockedNoPerm.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );
    expect(db.select().from(cashDrawerMoves).all()).toHaveLength(0);

    // Grant `drawer` to cashier while drawerNeedsPin remains true -> still 403 APPROVAL_REQUIRED
    await patchSettings(managerCookie, {
      securityConfig: {
        drawerNeedsPin: true,
        rolePerms: {
          cashier: [...DEFAULT_ROLE_PERMS.cashier, "drawer"],
        },
      },
    });
    const blockedNeedsPin = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Need coins" },
      }),
      {},
    );
    expect(blockedNeedsPin.status).toBe(403);
    expect(((await blockedNeedsPin.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    // Valid scoped `drawer` approval token -> 201, writes move + audit, increments noSaleCount, honest drawerKick
    const drawerToken = await getManagerApproval(cashierCookie, {
      action: "drawer",
      entityId: shiftId,
      params: { kind: "no_sale" },
    });
    const approvedRes = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: drawerToken,
        body: { reason: "Approved coin change" },
      }),
      {},
    );
    expect(approvedRes.status).toBe(201);
    const approvedJson = (await approvedRes.json()) as {
      data: {
        move: { id: string; kind: string; amount: number; approvedById: string | null };
        report: { drawerMoves: { noSaleCount: number } };
        drawerKick: { attempted: boolean; ok: boolean; warning?: string };
      };
    };
    expect(approvedJson.data.move).toMatchObject({
      kind: "no_sale",
      amount: 0,
      approvedById: "S-02",
    });
    expect(approvedJson.data.report.drawerMoves.noSaleCount).toBe(1);
    expect(approvedJson.data.drawerKick.attempted).toBe(false);
    expect(approvedJson.data.drawerKick.ok).toBe(false);
    expect(approvedJson.data.drawerKick.warning).toBeTruthy();

    // Manager succeeds directly -> noSaleCount increments to 2
    const managerRes = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Manager check" },
      }),
      {},
    );
    expect(managerRes.status).toBe(201);
    const managerJson = (await managerRes.json()) as {
      data: {
        report: { drawerMoves: { noSaleCount: number } };
        drawerKick: { attempted: boolean; ok: boolean };
      };
    };
    expect(managerJson.data.report.drawerMoves.noSaleCount).toBe(2);
    expect(managerJson.data.drawerKick).toMatchObject({ attempted: false, ok: false });

    // Confirm DB rows: 2 no_sale moves + 2 cash_drawer_move audit logs + shift current report matches
    const moves = db
      .select()
      .from(cashDrawerMoves)
      .where(and(eq(cashDrawerMoves.shiftId, shiftId), eq(cashDrawerMoves.kind, "no_sale")))
      .all();
    expect(moves).toHaveLength(2);

    const audits = db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, shiftId), eq(auditLogs.kind, "cash_drawer_move")))
      .all();
    expect(audits).toHaveLength(2);
    expect(audits.some((a) => a.actorId === "S-05" && a.approvedById === "S-02")).toBe(true);

    const currentShift = await shiftCurrentGet(
      lanReq("/api/shifts/current", { cookie: managerCookie }),
      {},
    );
    expect(
      ((await currentShift.json()) as {
        data: { report: { drawerMoves: { noSaleCount: number } } };
      }).data.report.drawerMoves.noSaleCount,
    ).toBe(2);
  });

  it("2. encodePreBillEscPos marks pre-bills honestly and POST /api/bills/[id]/print guards reprint + drawer approvals", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();
    await openBranchShift(managerCookie, 5000);

    // Open bill -> encodePreBillEscPos must output PRE-BILL marker and never PRA REF / Paid - / drawer pulse
    const openOrder = await createSampleOrder(cashierCookie, { tableNo: "T1" });
    const openBill = getBillById(db, DEFAULT_BRANCH_ID, openOrder.id);

    const preBillBytes = encodePreBillEscPos(openBill, 80, {
      restaurantName: "Spice Route",
      ntn: "7341196-2",
      praNo: "PRA REF 999888",
      taxAuthority: "PRA",
      kickDrawer: true,
    });
    const preBillText = Buffer.from(preBillBytes).toString("latin1");
    expect(preBillText).toContain("PRE-BILL - NOT A TAX RECEIPT");
    expect(preBillText).not.toContain("PRA REF");
    expect(preBillText).not.toContain("Paid -");
    expect(hasEscDrawerPulse(preBillBytes)).toBe(false);

    // Sanity check: drawer pulse encoder and receipt encoder with kickDrawer: true emit ESC p
    expect(hasEscDrawerPulse(encodeDrawerKickEscPos())).toBe(true);
    expect(
      hasEscDrawerPulse(
        encodeReceiptEscPos(openBill, 80, { restaurantName: "Spice Route", kickDrawer: true }),
      ),
    ).toBe(true);

    // Open bill with kickDrawer: true -> cashier blocked with 403 APPROVAL_REQUIRED (no reprint needed)
    const openKickBlocked = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        body: { kickDrawer: true },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(openKickBlocked.status).toBe(403);
    expect(((await openKickBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    // Open bill with valid drawer approval token consumes token and logs bill_print_drawer_approved
    const openDrawerToken = await getManagerApproval(cashierCookie, {
      action: "drawer",
      entityId: openOrder.id,
      params: { kickDrawer: true },
    });
    const openKickOk = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: openDrawerToken,
        body: { kickDrawer: true },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(openKickOk.status).toBe(200);
    // Honest printer status when no receipt printer is configured
    const openKickJson = (await openKickOk.json()) as {
      data: { ok: boolean; error?: string; warnings: string[] };
    };
    expect(openKickJson.data.ok).toBe(false);
    expect(openKickJson.data.warnings.length).toBeGreaterThan(0);
    expect(
      db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityId, openOrder.id),
            eq(auditLogs.kind, "bill_print_drawer_approved"),
          ),
        )
        .all(),
    ).toHaveLength(1);

    // Closed bill: reprintNeedsPin=true enforced for cashier
    await payOrderCash(cashierCookie, openOrder.id);

    const reprintBlocked = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Guest copy" },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(reprintBlocked.status).toBe(403);
    expect(((await reprintBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    // Combined reprint + drawer approval on closed bill -> rejected with 403 FORBIDDEN
    const combinedBlocked = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        body: { kickDrawer: true, reason: "Reprint and open drawer" },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(combinedBlocked.status).toBe(403);
    const combinedErr = (await combinedBlocked.json()) as {
      error: { code: string; message: string };
    };
    expect(combinedErr.error.code).toBe("FORBIDDEN");
    expect(combinedErr.error.message).toMatch(/reprint and cash drawer/i);

    // Closed bill with reprint approval token succeeds (and records bill_reprinted audit)
    const reprintToken = await getManagerApproval(cashierCookie, {
      action: "reprint",
      entityId: openOrder.id,
    });
    const reprintOk = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: reprintToken,
        body: { reason: "Guest copy" },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(reprintOk.status).toBe(200);
    expect(
      db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, openOrder.id), eq(auditLogs.kind, "bill_reprinted")))
        .all(),
    ).toHaveLength(1);

    // When reprintNeedsPin=false, kickDrawer: true STILL requires drawer approval on closed bill
    await patchSettings(managerCookie, {
      securityConfig: { reprintNeedsPin: false },
    });
    const closedKickBlocked = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        body: { kickDrawer: true },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(closedKickBlocked.status).toBe(403);
    expect(((await closedKickBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    const closedDrawerToken = await getManagerApproval(cashierCookie, {
      action: "drawer",
      entityId: openOrder.id,
      params: { kickDrawer: true },
    });
    const closedKickOk = await billPrintPost(
      lanReq(`/api/bills/${openOrder.id}/print`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: closedDrawerToken,
        body: { kickDrawer: true, reason: "Late cash check" },
      }),
      { params: Promise.resolve({ id: openOrder.id }) },
    );
    expect(closedKickOk.status).toBe(200);
  });

  it("3. Server enforces pinVoids + voidLimit, refundsNeedManager, and drawerNeedsPin even when role holds the permission", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();
    await openBranchShift(managerCookie, 5000);

    // Grant `voids`, `refunds`, and `drawer` to cashier while keeping all PIN safeguards ON
    await patchSettings(managerCookie, {
      securityConfig: {
        pinVoids: true,
        voidLimit: 1500,
        refundsNeedManager: true,
        drawerNeedsPin: true,
        rolePerms: {
          cashier: [...DEFAULT_ROLE_PERMS.cashier, "voids", "refunds", "drawer"],
        },
      },
    });

    // --- pinVoids + voidLimit ---
    const smallOrder = await createSampleOrder(cashierCookie, { tableNo: "T2", variantId: "half" });
    expect(smallOrder.total).toBeLessThanOrEqual(1500);
    const smallVoidRes = await billVoidPost(
      lanReq(`/api/bills/${smallOrder.id}/void`, {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Guest changed mind" },
      }),
      { params: Promise.resolve({ id: smallOrder.id }) },
    );
    expect(smallVoidRes.status).toBe(200);
    expect(
      ((await smallVoidRes.json()) as { data: { bill: { status: string } } }).data.bill.status,
    ).toBe("voided");

    const bigOrder = await createSampleOrder(cashierCookie, { tableNo: "T3", variantId: "full" });
    expect(bigOrder.total).toBeGreaterThan(1500);
    const bigVoidBlocked = await billVoidPost(
      lanReq(`/api/bills/${bigOrder.id}/void`, {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Wrong table" },
      }),
      { params: Promise.resolve({ id: bigOrder.id }) },
    );
    expect(bigVoidBlocked.status).toBe(403);
    expect(((await bigVoidBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    const voidToken = await getManagerApproval(cashierCookie, {
      action: "void",
      entityId: bigOrder.id,
      maxAmount: bigOrder.total,
    });
    const bigVoidOk = await billVoidPost(
      lanReq(`/api/bills/${bigOrder.id}/void`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: voidToken,
        body: { reason: "Wrong table approved" },
      }),
      { params: Promise.resolve({ id: bigOrder.id }) },
    );
    expect(bigVoidOk.status).toBe(200);

    // --- refundsNeedManager ---
    const paidOrder = await createSampleOrder(cashierCookie, { tableNo: "T4", variantId: "half" });
    await payOrderCash(cashierCookie, paidOrder.id);

    const refundBlocked = await billRefundPost(
      lanReq(`/api/bills/${paidOrder.id}/refund`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { amount: 200, method: "Cash", reason: "Item cold" },
      }),
      { params: Promise.resolve({ id: paidOrder.id }) },
    );
    expect(refundBlocked.status).toBe(403);
    expect(((await refundBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    const refundToken = await getManagerApproval(cashierCookie, {
      action: "refund",
      entityId: paidOrder.id,
      maxAmount: 200,
    });
    const refundApproved = await billRefundPost(
      lanReq(`/api/bills/${paidOrder.id}/refund`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        approvalToken: refundToken,
        body: { amount: 200, method: "Cash", reason: "Item cold approved" },
      }),
      { params: Promise.resolve({ id: paidOrder.id }) },
    );
    expect(refundApproved.status).toBe(200);
    expect(
      ((await refundApproved.json()) as { data: { refund: { approvedById: string | null } } }).data
        .refund.approvedById,
    ).toBe("S-02");

    // --- drawerNeedsPin ---
    const noSaleBlocked = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Petty cash check" },
      }),
      {},
    );
    expect(noSaleBlocked.status).toBe(403);
    expect(((await noSaleBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "APPROVAL_REQUIRED",
    );

    // Turning the three safeguards off allows cashier with those perms to act directly
    await patchSettings(managerCookie, {
      securityConfig: {
        pinVoids: false,
        refundsNeedManager: false,
        drawerNeedsPin: false,
      },
    });
    const overLimitNoPin = await createSampleOrder(cashierCookie, {
      tableNo: "T5",
      variantId: "full",
    });
    expect(
      (
        await billVoidPost(
          lanReq(`/api/bills/${overLimitNoPin.id}/void`, {
            method: "POST",
            cookie: cashierCookie,
            body: { reason: "PIN voids disabled" },
          }),
          { params: Promise.resolve({ id: overLimitNoPin.id }) },
        )
      ).status,
    ).toBe(200);

    const directRefund = await billRefundPost(
      lanReq(`/api/bills/${paidOrder.id}/refund`, {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: { amount: 100, method: "Cash", reason: "Direct refund allowed" },
      }),
      { params: Promise.resolve({ id: paidOrder.id }) },
    );
    expect(directRefund.status).toBe(200);
    expect(
      ((await directRefund.json()) as { data: { refund: { approvedById: string | null } } }).data
        .refund.approvedById,
    ).toBeNull();

    const directNoSale = await shiftNoSalePost(
      lanReq("/api/shifts/current/no-sale", {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Drawer PIN disabled" },
      }),
      {},
    );
    expect(directNoSale.status).toBe(201);
    expect(
      ((await directNoSale.json()) as { data: { move: { approvedById: string | null } } }).data
        .move.approvedById,
    ).toBeNull();
    expect(db.select().from(staffMembers).where(eq(staffMembers.id, "S-05")).get()?.role).toBe(
      "cashier",
    );
  });

  it("4. Expenses: threshold notifications, rejectionReason, paidAmount edit guard, receipt upload RBAC, blob: rejection, and upcoming bills", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const db = getDb();
    const managerAuth = makeAuthFromCookie(managerCookie);

    // Upcoming bills start strictly empty
    expect(getUpcomingBranchBills(db, DEFAULT_BRANCH_ID)).toEqual({ bills: [] });
    const upEmptyRes = await expensesUpcomingGet(
      lanReq("/api/expenses/upcoming", { cookie: managerCookie }),
      {},
    );
    expect(upEmptyRes.status).toBe(200);
    expect(((await upEmptyRes.json()) as { data: { bills: unknown[] } }).data.bills).toEqual([]);

    // Configure expenseApprovalAbove = 5000
    await patchSettings(managerCookie, {
      prefs: { expenseApprovalAbove: 5000 },
    });

    // At threshold (5000) -> manager expense immediately approved, no pending notification
    const underRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Milk crates",
          vendor: "Gourmet Dairy",
          category: "ing",
          payMethod: "bank",
          amount: 5000,
        },
      }),
      {},
    );
    expect(underRes.status).toBe(201);
    const underExp = ((await underRes.json()) as {
      data: { expense: { id: string; status: string; paidAmount: number } };
    }).data.expense;
    expect(underExp.status).toBe("approved");
    expect(underExp.paidAmount).toBe(5000);
    expect(db.select().from(notifications).all()).toHaveLength(0);

    // Over threshold (5001) -> forced to pending, paidAmount=0, creates expense_pending notification
    const overRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Bulk spice shipment",
          vendor: "Akbari Mandi",
          category: "ing",
          payMethod: "bank",
          amount: 5001,
        },
      }),
      {},
    );
    expect(overRes.status).toBe(201);
    const overExp = ((await overRes.json()) as {
      data: { expense: { id: string; status: string; paidAmount: number } };
    }).data.expense;
    expect(overExp.status).toBe("pending");
    expect(overExp.paidAmount).toBe(0);

    const notifBefore = db
      .select()
      .from(notifications)
      .where(eq(notifications.dedupKey, `expense_pending:${overExp.id}`))
      .get();
    expect(notifBefore).toBeTruthy();
    expect(notifBefore?.kind).toBe("expense_pending");
    expect(notifBefore?.resolvedAt).toBeNull();

    // decideExpenseTx persists rejectionReason and resolves the pending notification
    const rejectOutcome = db.transaction((tx) =>
      decideExpenseTx(tx, {
        auth: managerAuth,
        expenseId: overExp.id,
        input: { decision: "rejected", rejectionReason: "Duplicate invoice from vendor" },
      }),
    );
    expect(rejectOutcome.expense.status).toBe("rejected");
    expect(rejectOutcome.expense.note).toContain("Rejected: Duplicate invoice from vendor");
    expect(rejectOutcome.notificationEvent).toBe("resolved");

    const notifAfterReject = db
      .select()
      .from(notifications)
      .where(eq(notifications.dedupKey, `expense_pending:${overExp.id}`))
      .get();
    expect(notifAfterReject?.resolvedAt).not.toBeNull();

    const rejectAudit = db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, overExp.id), eq(auditLogs.kind, "expense_decided")))
      .get();
    expect(rejectAudit?.reason).toBe("Duplicate invoice from vendor");
    expect(JSON.parse(rejectAudit?.metaJson ?? "{}").rejectionReason).toBe(
      "Duplicate invoice from vendor",
    );

    // Second over-threshold expense approved via route -> notification created then resolved
    const over2Res = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Generator maintenance",
          vendor: "PowerCare",
          category: "rep",
          payMethod: "bank",
          amount: 8000,
        },
      }),
      {},
    );
    expect(over2Res.status).toBe(201);
    const over2Id = ((await over2Res.json()) as { data: { expense: { id: string } } }).data.expense
      .id;
    expect(
      db
        .select()
        .from(notifications)
        .where(eq(notifications.dedupKey, `expense_pending:${over2Id}`))
        .get()?.resolvedAt,
    ).toBeNull();

    const approveExpRes = await expenseDecidePost(
      lanReq(`/api/expenses/${over2Id}/decide`, {
        method: "POST",
        cookie: managerCookie,
        body: { decision: "approved", payNow: 0 },
      }),
      { params: Promise.resolve({ id: over2Id }) },
    );
    expect(approveExpRes.status).toBe(200);
    expect(
      db
        .select()
        .from(notifications)
        .where(eq(notifications.dedupKey, `expense_pending:${over2Id}`))
        .get()?.resolvedAt,
    ).not.toBeNull();

    // updateExpense: allows editing amount/payMethod when paidAmount === 0
    const unpaidUpdated = updateExpense(db, {
      auth: managerAuth,
      input: { id: over2Id, amount: 9500, payMethod: "jazz" },
    });
    expect(unpaidUpdated.amount).toBe(9500);
    expect(unpaidUpdated.payMethod).toBe("jazz");

    // Once partially paid (paidAmount > 0), changing amount or payMethod rejects with 409 EXPENSE_ALREADY_PAID
    const partialPayRes = await expensePayPost(
      lanReq(`/api/expenses/${over2Id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 2000, payMethod: "jazz", note: "Advance" },
      }),
      { params: Promise.resolve({ id: over2Id }) },
    );
    expect(partialPayRes.status).toBe(200);

    const patchAmountBlocked = await expensePatch(
      lanReq("/api/expenses", {
        method: "PATCH",
        cookie: managerCookie,
        body: { id: over2Id, amount: 12000 },
      }),
      {},
    );
    expect(patchAmountBlocked.status).toBe(409);
    expect(((await patchAmountBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "EXPENSE_ALREADY_PAID",
    );

    const patchMethodBlocked = await expensePatch(
      lanReq("/api/expenses", {
        method: "PATCH",
        cookie: managerCookie,
        body: { id: over2Id, payMethod: "bank" },
      }),
      {},
    );
    expect(patchMethodBlocked.status).toBe(409);
    expect(((await patchMethodBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "EXPENSE_ALREADY_PAID",
    );

    // Non-financial metadata edit still allowed after payment
    const noteOk = await expensePatch(
      lanReq("/api/expenses", {
        method: "PATCH",
        cookie: managerCookie,
        body: { id: over2Id, note: "Verified invoice" },
      }),
      {},
    );
    expect(noteOk.status).toBe(200);

    // POST /api/uploads: waiter allowed ONLY with purpose=receipt; rejected with 403 otherwise
    const makePngForm = (purpose?: string) => {
      const fd = new FormData();
      if (purpose !== undefined) fd.append("purpose", purpose);
      fd.append("file", new File([TINY_PNG], "receipt.png", { type: "image/png" }));
      return fd;
    };

    const waiterNoPurpose = await uploadsPost(
      multipartReq("/api/uploads", makePngForm(), waiterCookie),
      {},
    );
    expect(waiterNoPurpose.status).toBe(403);

    const waiterWrongPurpose = await uploadsPost(
      multipartReq("/api/uploads?purpose=menu", makePngForm("menu"), waiterCookie),
      {},
    );
    expect(waiterWrongPurpose.status).toBe(403);

    const waiterMismatchPurpose = await uploadsPost(
      multipartReq("/api/uploads?purpose=receipt", makePngForm("menu"), waiterCookie),
      {},
    );
    expect(waiterMismatchPurpose.status).toBe(403);

    const waiterReceiptQuery = await uploadsPost(
      multipartReq("/api/uploads?purpose=receipt", makePngForm(), waiterCookie),
      {},
    );
    expect(waiterReceiptQuery.status).toBe(201);
    const uploaded1 = (await waiterReceiptQuery.json()) as {
      data: { url: string; filename: string };
    };
    expect(uploaded1.data.url).toMatch(/^\/api\/uploads\/.+\.png$/);
    expect(fs.existsSync(path.join(uploadsDir, uploaded1.data.filename))).toBe(true);

    const waiterReceiptForm = await uploadsPost(
      multipartReq("/api/uploads", makePngForm("receipt"), waiterCookie),
      {},
    );
    expect(waiterReceiptForm.status).toBe(201);

    // blob: receiptUrl rejected by both API validator and service layer
    const blobCreateRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Bad receipt expense",
          vendor: "Test Vendor",
          category: "oth",
          payMethod: "bank",
          amount: 1000,
          receiptUrl: "blob:http://localhost:3000/123456",
        },
      }),
      {},
    );
    expect(blobCreateRes.status).toBe(400);

    const blobPatchRes = await expensePatch(
      lanReq("/api/expenses", {
        method: "PATCH",
        cookie: managerCookie,
        body: { id: over2Id, receiptUrl: "blob:http://localhost:3000/abcdef" },
      }),
      {},
    );
    expect(blobPatchRes.status).toBe(400);

    expect(() =>
      db.transaction((tx) =>
        createExpenseTx(tx, {
          auth: managerAuth,
          input: {
            title: "Direct blob",
            vendor: "Test",
            category: "oth",
            payMethod: "bank",
            amount: 500,
            isRecurring: false,
            hasReceipt: true,
            receiptUrl: "blob:http://localhost:3000/direct",
            note: "",
          },
        }),
      ),
    ).toThrowError(ApiError);

    expect(() =>
      updateExpense(db, {
        auth: managerAuth,
        input: { id: over2Id, receiptUrl: "blob:http://localhost:3000/update-direct" },
      }),
    ).toThrowError(ApiError);

    // getUpcomingBranchBills returns real recurring dues once a prior-month approved recurring expense exists
    const lastMonth = new Date();
    lastMonth.setMonth(lastMonth.getMonth() - 1);
    const recRes = await expensesPost(
      lanReq("/api/expenses", {
        method: "POST",
        cookie: managerCookie,
        body: {
          title: "Rent · Gulberg",
          vendor: "Gulberg Properties",
          category: "rent",
          payMethod: "bank",
          amount: 4500,
          isRecurring: true,
          recurringKey: "rent-gul-wave1",
          spentAt: lastMonth.getTime(),
        },
      }),
      {},
    );
    expect(recRes.status).toBe(201);

    const upcoming = getUpcomingBranchBills(db, DEFAULT_BRANCH_ID);
    expect(upcoming.bills).toHaveLength(1);
    expect(upcoming.bills[0]).toMatchObject({
      what: "Rent · Gulberg",
      who: "Gulberg Properties",
      cat: "rent",
      amount: 4500,
    });
  });
});
