import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as payOrderPost } from "@/app/api/orders/[id]/pay/route";
import { POST as openShiftPost } from "@/app/api/shifts/open/route";
import { customerOf } from "@/components/overview/order-pipeline";
import { emptyOrder, posReducer, type HeldOrder, type PosState } from "@/components/pos/pos-store";
import { newId } from "@/lib/id";
import { DEFAULT_SETTINGS, toServerSettingsPatch } from "@/lib/settings";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import type { BackupRunStatus } from "@/server/db/backup";
import { shouldRunAutoBackup } from "@/server/db/scheduler";
import { menuItems } from "@/server/db/schema";
import { canRunSeedCli, DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { createStaffMember, resetStaffPin, updateStaffMember } from "@/server/services/staff";
import { resolveSession } from "@/server/auth/session";
import { hashToken } from "@/server/auth/password";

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
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.ip) headers.set("x-forwarded-for", init.ip);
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

function authFromCookie(cookie: string) {
  const token = cookie.split("=")[1] ?? "";
  const auth = resolveSession(getDb(), token);
  if (!auth) throw new Error("Expected valid session");
  return { ...auth, tokenHash: hashToken(token) };
}

function makeHeld(overrides: Partial<HeldOrder> = {}): HeldOrder {
  return {
    ...emptyOrder(1080),
    serverId: "srv-1080",
    type: "dine-in",
    table: "T5",
    guests: 2,
    customer: { name: "", phone: "", address: "" },
    lines: [
      {
        key: "biryani",
        itemId: "biryani",
        name: "Chicken Biryani",
        emoji: "🍛",
        station: "Kitchen",
        modifiers: [],
        unitPrice: 650,
        qty: 1,
        sentQty: 1,
        serverLineId: "line-1",
      },
    ],
    discountPct: 0,
    serverDiscountPct: 0,
    kots: 1,
    payWhen: "after",
    heldAt: "12:00 PM",
    ...overrides,
  };
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-audit-recheck-"));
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

describe("Audit Recheck Fixes", () => {
  it("1. posReducer preserves offline-queued current & held orders across hydrateOpen and reconciles on sync", () => {
    const start: PosState = {
      order: {
        ...emptyOrder(1055),
        type: "dine-in",
        table: "T5",
        lines: [
          {
            key: "biryani",
            itemId: "biryani",
            name: "Chicken Biryani",
            emoji: "🍛",
            station: "Kitchen",
            modifiers: [],
            unitPrice: 650,
            qty: 1,
            sentQty: 1,
          },
        ],
        kots: 1,
      },
      held: [],
      nextNumber: 1056,
    };

    // Queued offline create binds clientOrderId with pendingSync=true
    const queuedCurrent = posReducer(start, {
      type: "bindServer",
      localNumber: 1055,
      serverId: "offline-1055",
      billNo: 1055,
      pendingSync: true,
      lineIds: [],
    });
    expect(queuedCurrent.order.pendingSync).toBe(true);
    expect(queuedCurrent.order.serverId).toBe("offline-1055");

    // Refetch before server has the order must NOT clear current order
    const afterEmptyHydrate = posReducer(queuedCurrent, {
      type: "hydrateOpen",
      orders: [],
      outboxOrderIds: ["offline-1055"],
    });
    expect(afterEmptyHydrate.order.serverId).toBe("offline-1055");
    expect(afterEmptyHydrate.order.lines).toHaveLength(1);

    // Holding a queued order must also keep it protected across hydrateOpen
    const withHeldQueued = posReducer(afterEmptyHydrate, { type: "hold", at: "12:05 PM" });
    const afterHeldHydrate = posReducer(withHeldQueued, {
      type: "hydrateOpen",
      orders: [],
      outboxOrderIds: ["offline-1055"],
    });
    expect(afterHeldHydrate.held.some((h) => h.serverId === "offline-1055")).toBe(true);

    // Pending send-round in outbox protects current synced order from server overwrite
    const serverOrder = makeHeld({
      serverId: "offline-1055",
      number: 1099,
      lines: [
        {
          key: "biryani",
          itemId: "biryani",
          name: "Chicken Biryani",
          emoji: "🍛",
          station: "Kitchen",
          modifiers: [],
          unitPrice: 520,
          qty: 1,
          sentQty: 1,
          serverLineId: "srv-line-99",
        },
      ],
    });
    const roundProtected = posReducer(queuedCurrent, {
      type: "hydrateOpen",
      orders: [serverOrder],
      outboxOrderIds: ["offline-1055"],
    });
    expect(roundProtected.order.pendingSync).toBe(true);
    expect(roundProtected.order.number).toBe(1055);

    // Once outbox is drained, bindServer reconciles billNo, lineId, unitPrice, and Happy hour modifier
    const synced = posReducer(queuedCurrent, {
      type: "bindServer",
      localNumber: 1055,
      serverId: "offline-1055",
      billNo: 1099,
      pendingSync: false,
      lineIds: [
        {
          key: "biryani",
          serverLineId: "srv-line-99",
          unitPrice: 520,
          detail: "Regular · Happy hour −20%",
        },
      ],
    });
    expect(synced.order.pendingSync).toBe(false);
    expect(synced.order.number).toBe(1099);
    expect(synced.order.lines[0]!.serverLineId).toBe("srv-line-99");
    expect(synced.order.lines[0]!.unitPrice).toBe(520);
    expect(synced.order.lines[0]!.modifiers).toEqual(["Happy hour −20%"]);

    // Subsequent hydrateOpen with empty outbox clears pendingSync cleanly
    const finalHydrate = posReducer(roundProtected, {
      type: "hydrateOpen",
      orders: [serverOrder],
      outboxOrderIds: [],
    });
    expect(finalHydrate.order.pendingSync).toBe(false);
    expect(finalHydrate.order.number).toBe(1099);
    expect(finalHydrate.order.lines[0]!.serverLineId).toBe("srv-line-99");
  });

  it("2. posReducer preserves unpersisted localEdits on hydrateOpen and clears each flag once server matches", () => {
    const serverInitial = makeHeld();
    let state: PosState = {
      order: { ...serverInitial },
      held: [],
      nextNumber: 1081,
    };

    state = posReducer(state, { type: "customer", value: { name: "Ali", phone: "03001234567" } });
    state = posReducer(state, { type: "guests", value: 6 });
    state = posReducer(state, { type: "table", value: "T9" });
    state = posReducer(state, { type: "payWhen", value: "before" });
    state = posReducer(state, { type: "discount", value: 10 });
    state = posReducer(state, { type: "orderType", value: "takeaway" });

    // Stale server refetch must NOT revert any dirty local metadata edit
    const afterStale = posReducer(state, {
      type: "hydrateOpen",
      orders: [serverInitial],
    });
    expect(afterStale.order.type).toBe("takeaway");
    expect(afterStale.order.table).toBeNull();
    expect(afterStale.order.guests).toBe(6);
    expect(afterStale.order.customer.name).toBe("Ali");
    expect(afterStale.order.customer.phone).toBe("03001234567");
    expect(afterStale.order.payWhen).toBe("before");
    expect(afterStale.order.discountPct).toBe(10);
    expect(afterStale.order.localEdits).toBeDefined();

    // Once server reflects all matching values, every dirty flag clears automatically
    const serverMatched = makeHeld({
      type: "takeaway",
      table: null,
      guests: 6,
      customer: { name: "Ali", phone: "03001234567", address: "" },
      payWhen: "before",
      discountPct: 10,
      serverDiscountPct: 10,
    });
    const afterMatch = posReducer(afterStale, {
      type: "hydrateOpen",
      orders: [serverMatched],
    });
    expect(afterMatch.order.localEdits).toBeUndefined();
  });

  it("3. Duplicate order id returns 409 ORDER_ALREADY_EXISTS and matching idempotency retries replay 200", async () => {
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

    const orderId = newId();
    const createKey = newId();
    const body = {
      id: orderId,
      serviceType: "takeaway",
      sendNow: true,
      lines: [{ menuItemId: item.id, qty: 1 }],
    };

    const firstCreate = await ordersPost(
      lanReq("/api/orders", { method: "POST", cookie: managerCookie, idempotencyKey: createKey, body }),
      {},
    );
    expect(firstCreate.status).toBe(201);

    // Same idempotency key replays 200
    const replayCreate = await ordersPost(
      lanReq("/api/orders", { method: "POST", cookie: managerCookie, idempotencyKey: createKey, body }),
      {},
    );
    expect(replayCreate.status).toBe(200);
    expect(replayCreate.headers.get("x-idempotent-replay")).toBe("true");

    // Fresh idempotency key with same order id returns 409 ORDER_ALREADY_EXISTS (never 500)
    const dupCreate = await ordersPost(
      lanReq("/api/orders", { method: "POST", cookie: managerCookie, idempotencyKey: newId(), body }),
      {},
    );
    expect(dupCreate.status).toBe(409);
    const dupJson = (await dupCreate.json()) as { error: { code: string } };
    expect(dupJson.error.code).toBe("ORDER_ALREADY_EXISTS");

    // Payment retry with same idempotency key replays 200 after order closed (never 409)
    const payKey = newId();
    const payBody = { method: "Cash" as const };
    const firstPay = await payOrderPost(
      lanReq(`/api/orders/${orderId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: payKey,
        body: payBody,
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(firstPay.status).toBe(200);

    const replayPay = await payOrderPost(
      lanReq(`/api/orders/${orderId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: payKey,
        body: payBody,
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(replayPay.status).toBe(200);
    expect(replayPay.headers.get("x-idempotent-replay")).toBe("true");
    const replayJson = (await replayPay.json()) as {
      data: { order: { status: string }; payments: Array<{ method: string }> };
    };
    expect(replayJson.data.order.status).toBe("closed");
    expect(replayJson.data.payments).toHaveLength(1);
  });

  it("4. PIN-only failures with preferredMemberId do NOT lock member-select login", async () => {
    for (let i = 0; i < 6; i += 1) {
      const res = await loginPost(
        lanReq("/api/auth/login", {
          method: "POST",
          body: { pin: "9999", preferredMemberId: "S-02" },
          ip: `10.1.0.${i + 1}`,
        }),
        {},
      );
      expect(res.status).toBe(401);
    }

    // Explicit memberId login for S-02 must still succeed immediately
    const okRes = await loginPost(
      lanReq("/api/auth/login", {
        method: "POST",
        body: { memberId: "S-02", pin: "1234" },
        ip: "10.1.0.99",
      }),
      {},
    );
    expect(okRes.status).toBe(200);
  }, 30_000);

  it("5. Concurrent staff PIN creation serializes and deactivated members retain reserved PINs", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const auth = authFromCookie(managerCookie);
    const db = getDb();

    // Concurrent creates with identical PIN: exactly one succeeds, one fails with 409 PIN_IN_USE
    const results = await Promise.allSettled([
      createStaffMember(db, {
        auth,
        input: {
          name: "Concurrent A",
          phone: "",
          title: "Waiter",
          role: "waiter",
          workplaceStation: "Floor",
          hourlyRate: 400,
          photoUrl: "",
          extraPerms: [],
          revokedPerms: [],
          pin: "7890",
        },
      }),
      createStaffMember(db, {
        auth,
        input: {
          name: "Concurrent B",
          phone: "",
          title: "Waiter",
          role: "waiter",
          workplaceStation: "Floor",
          hourlyRate: 400,
          photoUrl: "",
          extraPerms: [],
          revokedPerms: [],
          pin: "7890",
        },
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.code).toBe("PIN_IN_USE");

    // Deactivate the winner; another member still cannot claim 7890 (reactivation cannot collide)
    const winnerId = (fulfilled[0] as PromiseFulfilledResult<{ member: { id: string } }>).value.member.id;
    updateStaffMember(db, { auth, memberId: winnerId, input: { active: false } });

    await expect(
      resetStaffPin(db, {
        auth,
        memberId: "S-03",
        input: { pin: "7890" },
        clientIp: "192.168.1.101",
      }),
    ).rejects.toMatchObject({ status: 409, code: "PIN_IN_USE" });
  });

  it("6. toServerSettingsPatch emits sparse diffs and omits unchanged sections", () => {
    const base = DEFAULT_SETTINGS;
    expect(toServerSettingsPatch(base, base)).toEqual({});

    const next = {
      ...base,
      deliveryFee: base.deliveryFee + 50,
      happyPct: 25,
    };
    const patch = toServerSettingsPatch(next, base);
    expect(patch).toEqual({
      deliveryFee: base.deliveryFee + 50,
      prefs: { happyPct: 25 },
    });
    expect("securityConfig" in patch).toBe(false);
    expect("receiptConfig" in patch).toBe(false);
    expect("restaurantName" in patch).toBe(false);
  });

  it("7. shouldRunAutoBackup respects enable flag, Asia/Karachi window, midnight wrap, and same-day dedupe", () => {
    // 2026-12-22T21:15:00Z = 2026-12-23 02:15 PKT
    const at0215 = Date.parse("2026-12-22T21:15:00Z");
    const at0159 = Date.parse("2026-12-22T20:59:00Z");
    const at0301 = Date.parse("2026-12-22T22:01:00Z");
    const prefs = { autoBackup: true, backupTime: "02:00" };

    expect(shouldRunAutoBackup({ ...prefs, autoBackup: false }, null, at0215)).toBe(false);
    expect(shouldRunAutoBackup(prefs, null, at0159)).toBe(false);
    expect(shouldRunAutoBackup(prefs, null, at0215)).toBe(true);
    expect(shouldRunAutoBackup(prefs, null, at0301)).toBe(false);

    // Midnight wrap: backupTime 23:30 PKT -> 00:10 PKT is inside 60m window
    const at0010 = Date.parse("2026-12-22T19:10:00Z");
    expect(shouldRunAutoBackup({ autoBackup: true, backupTime: "23:30" }, null, at0010)).toBe(true);

    // Already ran scheduled backup today -> skip
    const ranToday: BackupRunStatus = {
      ok: true,
      source: "scheduled",
      at: Date.parse("2026-12-22T21:01:00Z"),
      filename: "pos-backup-test.db",
      sizeBytes: 1024,
      integrity: "ok",
      durationMs: 10,
      prunedCount: 0,
    };
    expect(shouldRunAutoBackup(prefs, ranToday, at0215)).toBe(false);

    // Previous day's backup does not suppress today's run
    const ranYesterday: BackupRunStatus = {
      ...ranToday,
      at: Date.parse("2026-12-21T21:01:00Z"),
    };
    expect(shouldRunAutoBackup(prefs, ranYesterday, at0215)).toBe(true);

    // Failed scheduled backup backs off for 15 minutes before retrying
    const failedRecent: BackupRunStatus = {
      ok: false,
      source: "scheduled",
      at: Date.parse("2026-12-22T21:10:00Z"),
      filename: null,
      sizeBytes: null,
      integrity: "failed",
      durationMs: 12,
      prunedCount: 0,
      error: "permission denied",
    };
    expect(shouldRunAutoBackup(prefs, failedRecent, at0215)).toBe(false);
    expect(shouldRunAutoBackup(prefs, failedRecent, Date.parse("2026-12-22T21:26:00Z"))).toBe(true);
  });

  it("10. canRunSeedCli blocks accidental production seeding unless explicitly allowed", () => {
    expect(canRunSeedCli({ NODE_ENV: "development" }, [])).toBe(true);
    expect(canRunSeedCli({ NODE_ENV: "production" }, [])).toBe(false);
    expect(canRunSeedCli({ NODE_ENV: "production" }, ["--allow-production-seed"])).toBe(true);
    expect(canRunSeedCli({ NODE_ENV: "production", ALLOW_PRODUCTION_SEED: "true" }, [])).toBe(true);
  });

  it("8. customerOf never fabricates DEMO_CUSTOMERS names", () => {
    expect(customerOf("#1054", "Dine-in · T5")).toBe("Table T5");
    expect(customerOf("#1055", "Delivery · Foodpanda")).toBe("Foodpanda");
    expect(customerOf("#1056", "Takeaway · Walk-in")).toBe("Walk-in");
    expect(customerOf("#1057", "Takeaway · Hamza")).toBe("Hamza");
    expect(customerOf("#1058", "Counter")).toBe("Counter");
  });

  it("9. Seeded branch settings remain intact for scheduler integration check", () => {
    const db = getDb();
    expect(DEFAULT_BRANCH_ID).toBe("gulberg");
    expect(db.select().from(menuItems).all().length).toBeGreaterThan(0);
  });
});
