import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as approvePost } from "@/app/api/auth/approve/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { PATCH as orderDiscountPatch } from "@/app/api/orders/[id]/discount/route";
import { PATCH as orderLinePatch } from "@/app/api/orders/[id]/lines/[lineId]/route";
import { POST as payOrderPost } from "@/app/api/orders/[id]/pay/route";
import { POST as sendRoundPost } from "@/app/api/orders/[id]/send-round/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as openShiftPost } from "@/app/api/shifts/open/route";
import { POST as staffPost } from "@/app/api/staff/route";
import { GET as staffPayrollGet } from "@/app/api/staff/payroll/route";
import { POST as staffResetPinPost } from "@/app/api/staff/[id]/reset-pin/route";
import { GET as healthGet } from "@/app/api/system/health/route";
import { DISH_DEAL } from "@/lib/dish-media";
import { cleanMoneyInput, parseMoney } from "@/lib/format";
import { newId } from "@/lib/id";
import { isHappyHourActive } from "@/lib/settings";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { attendancePunches, menuItems, settings } from "@/server/db/schema";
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
    ip?: string;
    idempotencyKey?: string;
    approvalToken?: string;
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.ip) headers.set("x-forwarded-for", init.ip);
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
  if (!match) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in Set-Cookie: "${setCookie}"`);
  }
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

async function loginAs(memberId: string, pin: string, ip = "192.168.1.101"): Promise<string> {
  const res = await loginPost(
    lanReq("/api/auth/login", { method: "POST", body: { memberId, pin }, ip }),
    {},
  );
  expect(res.status).toBe(200);
  return extractSessionCookie(res);
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-audit-fixes-"));
  process.env.DB_PATH = path.join(tmpDir, "pos.db");
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  vi.useRealTimers();
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("Audit Regression Fixes", () => {
  it("1. parseMoney and cleanMoneyInput round decimals accurately and reject invalid text", () => {
    expect(parseMoney("499.50")).toBe(500);
    expect(parseMoney("499.49")).toBe(499);
    expect(parseMoney("1,250.00")).toBe(1250);
    expect(parseMoney("abc")).toBe(0);
    expect(parseMoney("")).toBe(0);
    expect(cleanMoneyInput("Rs 1,234.567")).toBe("1234.56");
    expect(cleanMoneyInput("12.34.56")).toBe("12.34");
  });

  it("2. Rejects duplicate PINs with 409 PIN_IN_USE on create, manager reset, and self-change", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Create with existing manager PIN 1234
    const createRes = await staffPost(
      lanReq("/api/staff", {
        method: "POST",
        cookie: managerCookie,
        body: {
          name: "Duplicate Pin User",
          title: "Waiter",
          role: "waiter",
          hourlyRate: 400,
          pin: "1234",
        },
      }),
      {},
    );
    expect(createRes.status).toBe(409);
    const createJson = (await createRes.json()) as { error: { code: string } };
    expect(createJson.error.code).toBe("PIN_IN_USE");

    // Manager resetting waiter S-03 to manager's PIN 1234
    const mgrResetRes = await staffResetPinPost(
      lanReq("/api/staff/S-03/reset-pin", {
        method: "POST",
        cookie: managerCookie,
        body: { pin: "1234" },
      }),
      { params: Promise.resolve({ id: "S-03" }) },
    );
    expect(mgrResetRes.status).toBe(409);
    const mgrResetJson = (await mgrResetRes.json()) as { error: { code: string } };
    expect(mgrResetJson.error.code).toBe("PIN_IN_USE");

    // Self-service PIN change by waiter S-03 to manager's PIN 1234
    const selfResetRes = await staffResetPinPost(
      lanReq("/api/staff/S-03/reset-pin", {
        method: "POST",
        cookie: waiterCookie,
        body: { currentPin: "3333", pin: "1234" },
      }),
      { params: Promise.resolve({ id: "S-03" }) },
    );
    expect(selfResetRes.status).toBe(409);
    const selfResetJson = (await selfResetRes.json()) as { error: { code: string } };
    expect(selfResetJson.error.code).toBe("PIN_IN_USE");
  });

  it("3. Global PIN-only rate limit blocks rapid brute force across rotating IPs without locking memberId login", async () => {
    for (let i = 0; i < 15; i += 1) {
      const res = await loginPost(
        lanReq("/api/auth/login", {
          method: "POST",
          body: { pin: "9999" },
          ip: `10.0.0.${i + 1}`,
        }),
        {},
      );
      expect(res.status).toBe(401);
    }

    const blockedRes = await loginPost(
      lanReq("/api/auth/login", {
        method: "POST",
        body: { pin: "9999" },
        ip: "10.0.0.200",
      }),
      {},
    );
    expect(blockedRes.status).toBe(429);
    const blockedJson = (await blockedRes.json()) as { error: { code: string } };
    expect(blockedJson.error.code).toBe("RATE_LIMITED");

    // Explicit memberId login from another user is still allowed
    const okRes = await loginPost(
      lanReq("/api/auth/login", {
        method: "POST",
        body: { memberId: "S-02", pin: "1234" },
        ip: "10.0.0.201",
      }),
      {},
    );
    expect(okRes.status).toBe(200);
  }, 30_000);

  it("4. PATCH /api/settings validates email, restaurantName, and securityConfig manager gate", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    const badEmailRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { email: "not-an-email" },
      }),
      {},
    );
    expect(badEmailRes.status).toBe(400);

    const emptyNameRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { restaurantName: "   " },
      }),
      {},
    );
    expect(emptyNameRes.status).toBe(400);

    // Grant waiter "staff" perm (not manager) and verify securityConfig is still 403
    const db = getDb();
    const { staffMembers } = await import("@/server/db/schema");
    db.update(staffMembers)
      .set({ extraPermsJson: JSON.stringify(["staff"]) })
      .where(eq(staffMembers.id, "S-03"))
      .run();

    const nonMgrSecRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: waiterCookie,
        body: { securityConfig: { autoLockMinutes: 99 } },
      }),
      {},
    );
    expect(nonMgrSecRes.status).toBe(403);
  });

  it("5. GET /api/system/health omits sensitive paths and lanUrl when unauthenticated", async () => {
    const anonRes = await healthGet(lanReq("/api/system/health"), {});
    expect(anonRes.status).toBe(200);
    const anonJson = (await anonRes.json()) as {
      data: {
        lanUrl?: string;
        backup: { latestFile?: string; lastRun: { filename?: string } | null };
      };
    };
    expect("lanUrl" in anonJson.data).toBe(false);
    expect("latestFile" in anonJson.data.backup).toBe(false);
    if (anonJson.data.backup.lastRun) {
      expect("filename" in anonJson.data.backup.lastRun).toBe(false);
    }

    const managerCookie = await loginAs("S-02", "1234");
    const authRes = await healthGet(lanReq("/api/system/health", { cookie: managerCookie }), {});
    expect(authRes.status).toBe(200);
    const authJson = (await authRes.json()) as {
      data: {
        lanUrl?: string;
        backup: { latestFile?: string | null };
      };
    };
    expect(typeof authJson.data.lanUrl).toBe("string");
    expect("latestFile" in authJson.data.backup).toBe(true);
  });

  it("6. POST /api/auth/logout with { all: true } revokes other branch sessions for manager and rejects non-manager", async () => {
    const managerCookieA = await loginAs("S-02", "1234", "192.168.1.10");
    const waiterCookie = await loginAs("S-03", "3333", "192.168.1.11");

    const forbiddenRes = await logoutPost(
      lanReq("/api/auth/logout", {
        method: "POST",
        cookie: waiterCookie,
        body: { all: true },
      }),
      {},
    );
    expect(forbiddenRes.status).toBe(403);

    const revokeRes = await logoutPost(
      lanReq("/api/auth/logout", {
        method: "POST",
        cookie: managerCookieA,
        body: { all: true },
      }),
      {},
    );
    expect(revokeRes.status).toBe(200);
    const revokeJson = (await revokeRes.json()) as {
      data: { loggedOut: boolean; revokedCount: number };
    };
    expect(revokeJson.data.loggedOut).toBe(false);
    expect(revokeJson.data.revokedCount).toBeGreaterThanOrEqual(1);

    // Caller session stays valid
    const meMgrRes = await meGet(lanReq("/api/auth/me", { cookie: managerCookieA }), {});
    expect(meMgrRes.status).toBe(200);

    // Other session was revoked
    const meWaiterRes = await meGet(lanReq("/api/auth/me", { cookie: waiterCookie }), {});
    expect(meWaiterRes.status).toBe(401);
  });

  it("7. DISH_DEAL is empty and server applies Happy Hour discount deterministically", async () => {
    expect(Object.keys(DISH_DEAL)).toHaveLength(0);

    // 2026-12-22T11:00:00Z = 16:00 PKT (Asia/Karachi, UTC+5)
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T11:00:00Z"));

    const happyCfg = { happyHour: true, happyFrom: "15:00", happyTo: "18:00", happyPct: 20, happyOn: "all" };
    expect(isHappyHourActive(happyCfg, Date.now())).toBe(true);
    expect(isHappyHourActive({ ...happyCfg, happyFrom: "19:00", happyTo: "21:00" }, Date.now())).toBe(false);

    const db = getDb();
    const row = db.select().from(settings).where(eq(settings.branchId, DEFAULT_BRANCH_ID)).get()!;
    const prefs = JSON.parse(row.prefsJson) as Record<string, unknown>;
    db.update(settings)
      .set({ prefsJson: JSON.stringify({ ...prefs, ...happyCfg }) })
      .where(eq(settings.branchId, DEFAULT_BRANCH_ID))
      .run();

    const item = db
      .select()
      .from(menuItems)
      .where(eq(menuItems.soldOut, 0))
      .all()
      .find((m) => m.isDeal === 0 && m.deletedAt === null && m.basePrice >= 200)!;
    expect(item).toBeDefined();

    const managerCookie = await loginAs("S-02", "1234");
    const createRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: item.id, qty: 1 }],
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { order: { lines: Array<{ unitPrice: number; detail: string }> } };
    };
    const expectedUnit = Math.round(item.basePrice * 0.8);
    expect(created.data.order.lines[0]!.unitPrice).toBe(expectedUnit);
    expect(created.data.order.lines[0]!.detail).toContain("Happy hour");
  });

  it("8. Multi-tender split payment records both legs atomically and rejects mismatched totals", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const shiftRes = await openShiftPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat: 5000 },
      }),
      {},
    );
    expect(shiftRes.status).toBe(201);

    const db = getDb();
    const item = db
      .select()
      .from(menuItems)
      .where(eq(menuItems.soldOut, 0))
      .all()
      .find((m) => m.isDeal === 0 && m.deletedAt === null && m.basePrice >= 200)!;

    const createRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: item.id, qty: 1 }],
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { order: { id: string; total: number } };
    };
    const orderId = created.data.order.id;
    const total = created.data.order.total;

    // Mismatched total rejected cleanly
    const badPayRes = await payOrderPost(
      lanReq(`/api/orders/${orderId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          payments: [
            { method: "Cash", amount: 1 },
            { method: "Card", amount: 1 },
          ],
        },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(badPayRes.status).toBe(400);
    const badPayJson = (await badPayRes.json()) as { error: { code: string } };
    expect(badPayJson.error.code).toBe("PAYMENT_TOTAL_MISMATCH");

    // Exact split total across Cash + Card writes both rows
    const cashPart = Math.floor(total / 2);
    const cardPart = total - cashPart;
    const goodPayRes = await payOrderPost(
      lanReq(`/api/orders/${orderId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          payments: [
            { method: "Cash", amount: cashPart, tendered: cashPart + 100 },
            { method: "Card", amount: cardPart },
          ],
        },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(goodPayRes.status).toBe(200);
    const paid = (await goodPayRes.json()) as {
      data: {
        order: { status: string };
        payments: Array<{ method: string; amount: number; tendered: number | null }>;
      };
    };
    expect(paid.data.order.status).toBe("closed");
    expect(paid.data.payments).toHaveLength(2);
    expect(paid.data.payments.map((p) => [p.method, p.amount])).toEqual([
      ["Cash", cashPart],
      ["Card", cardPart],
    ]);
    expect(paid.data.payments[0]!.tendered).toBe(cashPart + 100);
  });

  it("9. Payroll excludes open unclosed punches and counts distinct business dates for daysWorked", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // Clear existing punches for S-03 then insert:
    // - One closed 4-hour punch on 2026-12-20
    // - One open unclosed punch on 2026-12-21
    db.delete(attendancePunches).where(eq(attendancePunches.memberId, "S-03")).run();
    const base = new Date("2026-12-20T05:00:00Z").getTime();
    db.insert(attendancePunches)
      .values([
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          memberId: "S-03",
          businessDate: "2026-12-20",
          clockIn: base,
          clockOut: base + 4 * 3_600_000,
          breakMins: 0,
          status: "clocked_out",
          createdAt: base,
          updatedAt: base,
        },
        {
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          memberId: "S-03",
          businessDate: "2026-12-21",
          clockIn: base + 24 * 3_600_000,
          clockOut: null,
          breakMins: 0,
          status: "clocked_in",
          createdAt: base,
          updatedAt: base,
        },
      ])
      .run();

    const res = await staffPayrollGet(
      lanReq("/api/staff/payroll?from=2026-12-20&to=2026-12-22", { cookie: managerCookie }),
      {},
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { rows: Array<{ memberId: string; daysWorked: number; totalMins: number }> };
    };
    const row = json.data.rows.find((r) => r.memberId === "S-03")!;
    expect(row).toBeDefined();
    expect(row.daysWorked).toBe(1);
    expect(row.totalMins).toBe(240);
  });

  it("10. Cashier >20% discount succeeds end-to-end with manager approval token via PATCH /discount and via direct /pay", async () => {
    const managerCookie = await loginAs("S-02", "1234", "192.168.1.20");
    const waiterCookie = await loginAs("S-03", "3333", "192.168.1.21");

    const shiftRes = await openShiftPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat: 5000 },
      }),
      {},
    );
    expect(shiftRes.status).toBe(201);

    const db = getDb();
    const item = db
      .select()
      .from(menuItems)
      .where(eq(menuItems.soldOut, 0))
      .all()
      .find((m) => m.isDeal === 0 && m.deletedAt === null && m.basePrice >= 200)!;

    // (a) Already-created order discounted via PATCH /discount then settled by non-manager without second token
    const createResA = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: item.id, qty: 1 }],
        },
      }),
      {},
    );
    expect(createResA.status).toBe(201);
    const orderA = ((await createResA.json()) as { data: { order: { id: string } } }).data.order;

    const deniedRes = await orderDiscountPatch(
      lanReq(`/api/orders/${orderA.id}/discount`, {
        method: "PATCH",
        cookie: waiterCookie,
        body: { discountPct: 25 },
      }),
      { params: Promise.resolve({ id: orderA.id }) },
    );
    expect(deniedRes.status).toBe(403);
    expect(((await deniedRes.json()) as { error: { code: string } }).error.code).toBe("APPROVAL_REQUIRED");

    const approveResA = await approvePost(
      lanReq("/api/auth/approve", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          pin: "1234",
          action: "discount",
          entityId: orderA.id,
          params: { discountPct: 25 },
        },
      }),
      {},
    );
    expect(approveResA.status).toBe(200);
    const tokenA = ((await approveResA.json()) as { data: { approvalToken: string } }).data
      .approvalToken;

    const patchDiscRes = await orderDiscountPatch(
      lanReq(`/api/orders/${orderA.id}/discount`, {
        method: "PATCH",
        cookie: waiterCookie,
        approvalToken: tokenA,
        body: { discountPct: 25 },
      }),
      { params: Promise.resolve({ id: orderA.id }) },
    );
    expect(patchDiscRes.status).toBe(200);

    const payResA = await payOrderPost(
      lanReq(`/api/orders/${orderA.id}/pay`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", discountPct: 25 },
      }),
      { params: Promise.resolve({ id: orderA.id }) },
    );
    expect(payResA.status).toBe(200);
    const paidA = ((await payResA.json()) as { data: { order: { discountPct: number } } }).data
      .order;
    expect(paidA.discountPct).toBe(25);

    // (b) Pre-assigned clientOrderId direct-pay flow using token bound to draftId
    const draftId = newId();
    const approveResB = await approvePost(
      lanReq("/api/auth/approve", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          pin: "1234",
          action: "discount",
          entityId: draftId,
          params: { discountPct: 25 },
        },
      }),
      {},
    );
    expect(approveResB.status).toBe(200);
    const tokenB = ((await approveResB.json()) as { data: { approvalToken: string } }).data
      .approvalToken;

    const createResB = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          id: draftId,
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: item.id, qty: 1 }],
        },
      }),
      {},
    );
    expect(createResB.status).toBe(201);

    const payResB = await payOrderPost(
      lanReq(`/api/orders/${draftId}/pay`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        approvalToken: tokenB,
        body: { method: "Cash", discountPct: 25 },
      }),
      { params: Promise.resolve({ id: draftId }) },
    );
    expect(payResB.status).toBe(200);
    const paidB = ((await payResB.json()) as { data: { order: { discountPct: number } } }).data
      .order;
    expect(paidB.discountPct).toBe(25);
  });

  it("11. Editing an open bill via line reduction + send-round updates server total and settles cleanly via multi-tender split pay", async () => {
    const managerCookie = await loginAs("S-02", "1234", "192.168.1.30");
    const waiterCookie = await loginAs("S-03", "3333", "192.168.1.31");

    const shiftRes = await openShiftPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat: 5000 },
      }),
      {},
    );
    expect(shiftRes.status).toBe(201);

    const db = getDb();
    const candidates = db
      .select()
      .from(menuItems)
      .where(eq(menuItems.soldOut, 0))
      .all()
      .filter((m) => m.isDeal === 0 && m.deletedAt === null && m.basePrice >= 200);
    const item1 = candidates[0]!;
    const item2 = candidates[1]!;

    const createRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: item1.id, qty: 2 }],
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const created = (
      await createRes.json()
    ).data.order as {
      id: string;
      lines: Array<{ id: string; unitPrice: number }>;
    };
    const firstLine = created.lines[0]!;

    const approveVoidRes = await approvePost(
      lanReq("/api/auth/approve", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          pin: "1234",
          action: "void",
          entityId: created.id,
          maxAmount: firstLine.unitPrice,
          params: { lineId: firstLine.id, voidQty: 1 },
        },
      }),
      {},
    );
    expect(approveVoidRes.status).toBe(200);
    const voidToken = ((await approveVoidRes.json()) as { data: { approvalToken: string } }).data
      .approvalToken;

    const reduceRes = await orderLinePatch(
      lanReq(`/api/orders/${created.id}/lines/${firstLine.id}`, {
        method: "PATCH",
        cookie: waiterCookie,
        approvalToken: voidToken,
        body: { qty: 1, reason: "Guest changed mind" },
      }),
      { params: Promise.resolve({ id: created.id, lineId: firstLine.id }) },
    );
    expect(reduceRes.status).toBe(200);
    const reducedData = (
      await reduceRes.json()
    ).data as { voidTickets: Array<{ kind: string }> };
    expect(reducedData.voidTickets.some((t) => t.kind === "void_kot")).toBe(true);

    const roundRes = await sendRoundPost(
      lanReq(`/api/orders/${created.id}/send-round`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          lines: [{ menuItemId: item2.id, qty: 1 }],
          lineIncrements: [],
        },
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(roundRes.status).toBe(200);
    const updatedTotal = (
      await roundRes.json()
    ).data.order.total as number;

    const cashPart = Math.floor(updatedTotal / 2);
    const cardPart = updatedTotal - cashPart;
    const payRes = await payOrderPost(
      lanReq(`/api/orders/${created.id}/pay`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          payments: [
            { method: "Cash", amount: cashPart },
            { method: "Card", amount: cardPart },
          ],
        },
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(payRes.status).toBe(200);
    const paid = (
      await payRes.json()
    ).data as {
      order: { status: string; total: number };
      payments: Array<{ method: string; amount: number }>;
    };
    expect(paid.order.status).toBe("closed");
    expect(paid.order.total).toBe(updatedTotal);
    expect(paid.payments).toHaveLength(2);
    expect(paid.payments.map((p) => [p.method, p.amount])).toEqual([
      ["Cash", cashPart],
      ["Card", cardPart],
    ]);
  });
});
