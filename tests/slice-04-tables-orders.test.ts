import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as approvePost } from "@/app/api/auth/approve/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as menuItemPost } from "@/app/api/menu/items/route";
import { POST as orderCancelPost } from "@/app/api/orders/[id]/cancel/route";
import { PATCH as orderDiscountPatch } from "@/app/api/orders/[id]/discount/route";
import { PATCH as orderLinePatch } from "@/app/api/orders/[id]/lines/[lineId]/route";
import { PATCH as orderParkPatch } from "@/app/api/orders/[id]/park/route";
import { POST as orderSendRoundPost } from "@/app/api/orders/[id]/send-round/route";
import { GET as openOrdersGet } from "@/app/api/orders/open/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { PATCH as reservationPatch } from "@/app/api/reservations/[id]/route";
import { GET as reservationsGet, POST as reservationsPost } from "@/app/api/reservations/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as tableMergePost } from "@/app/api/tables/[id]/merge/route";
import { PATCH as tableStatusPatch } from "@/app/api/tables/[id]/status/route";
import { POST as tableTransferPost } from "@/app/api/tables/[id]/transfer/route";
import { PUT as tablesLayoutPut } from "@/app/api/tables/layout/route";
import { GET as tablesGet } from "@/app/api/tables/route";
import { newId } from "@/lib/id";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { auditLogs, diningTables, kitchenTickets, orders } from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

let tmpRoot: string;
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

async function loginAs(memberId: string, pin: string): Promise<string> {
  const res = await loginPost(
    lanReq("/api/auth/login", { method: "POST", body: { memberId, pin } }),
    {},
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match) throw new Error("Missing session cookie");
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

async function getManagerApproval(
  requesterCookie: string,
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
      cookie: requesterCookie,
      body: { pin: "1234", ...payload },
    }),
    {},
  );
  expect(res.status).toBe(200);
  const json = (await res.json()) as { ok: true; data: { approvalToken: string } };
  return json.data.approvalToken;
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice04-"));
  process.env.DB_PATH = path.join(tmpRoot, "pos.db");
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (tmpRoot && fs.existsSync(tmpRoot)) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

describe("SLICE-04 Tables, Atomic Reservations & Core Orders", () => {
  it("1. Atomic reservation overlap check returns 409; table status, merge, transfer, and layout guards work", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Seeded floor has 3 areas and 19 tables with unique qrTokens
    const floorRes = await tablesGet(lanReq("/api/tables", { cookie: waiterCookie }), {});
    expect(floorRes.status).toBe(200);
    const floor = (await floorRes.json()) as {
      ok: true;
      data: {
        areas: Array<{ id: string }>;
        tables: Array<{ id: string; tableNo: string; qrToken: string }>;
      };
    };
    expect(floor.data.areas).toHaveLength(3);
    expect(floor.data.tables).toHaveLength(19);
    expect(new Set(floor.data.tables.map((t) => t.qrToken)).size).toBe(19);

    // Reservation on T5: 20:00 - 21:30
    const start1 = Date.now() + 3 * 3_600_000;
    const end1 = start1 + 90 * 60_000;
    const r1 = await reservationsPost(
      lanReq("/api/reservations", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          tableNo: "T5",
          customerName: "Farah Siddiqui",
          phone: "03005566778",
          guests: 2,
          startsAt: start1,
          endsAt: end1,
        },
      }),
      {},
    );
    expect(r1.status).toBe(201);
    const r1Id = ((await r1.json()) as { data: { id: string } }).data.id;

    // Overlapping reservation on T5 (20:45 - 22:00) -> 409 RESERVATION_OVERLAP
    const overlap = await reservationsPost(
      lanReq("/api/reservations", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          tableNo: "T5",
          customerName: "Clash Guest",
          guests: 2,
          startsAt: start1 + 45 * 60_000,
          endsAt: end1 + 30 * 60_000,
        },
      }),
      {},
    );
    expect(overlap.status).toBe(409);
    expect(((await overlap.json()) as { error: { code: string } }).error.code).toBe("RESERVATION_OVERLAP");

    // Non-overlapping reservation right after (21:30 - 22:30) succeeds
    const r2 = await reservationsPost(
      lanReq("/api/reservations", {
        method: "POST",
        cookie: waiterCookie,
        body: {
          tableNo: "T5",
          customerName: "Later Party",
          guests: 2,
          startsAt: end1,
          endsAt: end1 + 60 * 60_000,
        },
      }),
      {},
    );
    expect(r2.status).toBe(201);

    // Cancel first booking -> original slot becomes available again
    const cancelR1 = await reservationPatch(
      lanReq(`/api/reservations/${r1Id}`, {
        method: "PATCH",
        cookie: waiterCookie,
        body: { status: "cancelled" },
      }),
      { params: Promise.resolve({ id: r1Id }) },
    );
    expect(cancelR1.status).toBe(200);

    const listRes = await reservationsGet(lanReq("/api/reservations", { cookie: waiterCookie }), {});
    expect(((await listRes.json()) as { data: { reservations: unknown[] } }).data.reservations).toHaveLength(2);

    // Open an order on T2, merge T9 into T2, then transfer T2 -> T4
    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T2",
          guests: 4,
          sendNow: true,
          lines: [{ menuItemId: "naan", qty: 2 }],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const orderId = ((await orderRes.json()) as { data: { order: { id: string } } }).data.order.id;

    const mergeRes = await tableMergePost(
      lanReq("/api/tables/T2/merge", {
        method: "POST",
        cookie: waiterCookie,
        body: { secondaryTableIds: ["T9"] },
      }),
      { params: Promise.resolve({ id: "T2" }) },
    );
    expect(mergeRes.status).toBe(200);

    const transferRes = await tableTransferPost(
      lanReq("/api/tables/T2/transfer", {
        method: "POST",
        cookie: waiterCookie,
        body: { toTableId: "T4" },
      }),
      { params: Promise.resolve({ id: "T2" }) },
    );
    expect(transferRes.status).toBe(200);

    const db = getDb();
    const movedOrder = db.select().from(orders).where(eq(orders.id, orderId)).get();
    expect(movedOrder?.tableNo).toBe("T4");
    const movedTickets = db.select().from(kitchenTickets).where(eq(kitchenTickets.orderId, orderId)).all();
    expect(movedTickets[0]?.sourceLabel).toBe("Dine-in · T4");
    const mergedChild = db.select().from(diningTables).where(eq(diningTables.tableNo, "T9")).get();
    const t4 = db.select().from(diningTables).where(eq(diningTables.tableNo, "T4")).get();
    expect(mergedChild?.mergedIntoTableId).toBe(t4?.id);

    // Layout save refuses removing occupied T4 (409 TABLE_OCCUPIED)
    const badLayout = await tablesLayoutPut(
      lanReq("/api/tables/layout", {
        method: "PUT",
        cookie: managerCookie,
        body: {
          areas: [{ id: "main", name: "Main hall", prefix: "T", decor: [] }],
          tables: [{ areaId: "main", tableNo: "T1", seats: 2, cx: 140, cy: 110 }],
        },
      }),
      {},
    );
    expect(badLayout.status).toBe(409);

    // Table status update works
    const stRes = await tableStatusPatch(
      lanReq("/api/tables/T4/status", {
        method: "PATCH",
        cookie: waiterCookie,
        body: { status: "billing" },
      }),
      { params: Promise.resolve({ id: "T4" }) },
    );
    expect(stRes.status).toBe(200);
  });

  it("2. Server pricing computes variants + modifiers + section add-ons, rejects sold-out & gated open-price, and fans out deals by station", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");

    // Sold-out item (`chops` is seeded soldOut=1) rejected with 409 ITEM_SOLD_OUT
    const soldOutRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          lines: [{ menuItemId: "chops", qty: 1 }],
        },
      }),
      {},
    );
    expect(soldOutRes.status).toBe(409);
    expect(((await soldOutRes.json()) as { error: { code: string } }).error.code).toBe("ITEM_SOLD_OUT");

    // Custom open-price line rejected while prefs.openPrice=false -> 403 OPEN_PRICE_DISABLED
    const customBlocked = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          lines: [{ customName: "Special Platter", customPrice: 1200, station: "BBQ", qty: 1 }],
        },
      }),
      {},
    );
    expect(customBlocked.status).toBe(403);
    expect(((await customBlocked.json()) as { error: { code: string } }).error.code).toBe("OPEN_PRICE_DISABLED");

    // Enable openPrice in settings & create a multi-station Deal
    const openOn = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { prefs: { openPrice: true } },
      }),
      {},
    );
    expect(openOn.status).toBe(200);

    const dealCreate = await menuItemPost(
      lanReq("/api/menu/items", {
        method: "POST",
        cookie: managerCookie,
        body: {
          id: "family-feast",
          sectionId: "curries",
          name: "Family Feast Deal",
          basePrice: 2800,
          station: "Kitchen",
          isDeal: true,
          dealParts: [
            { itemId: "chk-karahi", variantId: "half", qty: 1 }, // Kitchen
            { itemId: "tikka", variantId: "leg", qty: 2 },       // BBQ
            { itemId: "naan", qty: 4 },                          // Tandoor
            { itemId: "pepsi", variantId: "1.5l", qty: 1 },      // Bar
          ],
        },
      }),
      {},
    );
    expect(dealCreate.status).toBe(201);

    // Create order with:
    // 1) chk-karahi Full (1950) + Extra butter (150) + Extra gravy add-on (150) = 2250 x 1
    // 2) Family Feast Deal (2800) x 2 = 5600
    // 3) Custom open-price line (350) x 1
    // Expected subtotal = 2250 + 5600 + 350 = 8200
    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T1",
          guests: 6,
          sendNow: true,
          lines: [
            {
              menuItemId: "chk-karahi",
              variantId: "full",
              modifierIds: ["hot", "butter"],
              addOnIds: ["extra-gravy"],
              qty: 1,
            },
            { menuItemId: "family-feast", qty: 2 },
            { customName: "Extra Salad Bowl", customPrice: 350, station: "Kitchen", qty: 1 },
          ],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const created = (await orderRes.json()) as {
      ok: true;
      data: {
        order: {
          subtotal: number;
          lines: Array<{ name: string; unitPrice: number; addOns: Array<{ id: string }> }>;
        };
        tickets: Array<{
          station: string;
          items: Array<{ name: string; qty: number }>;
        }>;
      };
    };

    expect(created.data.order.lines[0]?.unitPrice).toBe(2250);
    expect(created.data.order.lines[0]?.addOns.map((a) => a.id)).toEqual(["extra-gravy"]);
    expect(created.data.order.subtotal).toBe(8200);

    // Deal fanned out across all 4 stations with dealQty (2) * part.qty
    const stations = created.data.tickets.map((t) => t.station).sort();
    expect(stations).toEqual(["BBQ", "Bar", "Kitchen", "Tandoor"]);

    const bbqTicket = created.data.tickets.find((t) => t.station === "BBQ");
    expect(bbqTicket?.items).toEqual([
      expect.objectContaining({ name: "Chicken Tikka", qty: 4 }),
    ]);
    const tandoorTicket = created.data.tickets.find((t) => t.station === "Tandoor");
    expect(tandoorTicket?.items).toEqual([
      expect.objectContaining({ name: "Plain Naan", qty: 8 }),
    ]);
    const barTicket = created.data.tickets.find((t) => t.station === "Bar");
    expect(barTicket?.items).toEqual([
      expect.objectContaining({ name: "Pepsi", qty: 2 }),
    ]);
  });

  it("3. Incremental send-round only dispatches qty - sent_qty and Idempotency-Key replays 200 without duplicating", async () => {
    const waiterCookie = await loginAs("S-03", "3333");
    const createKey = newId();
    const createBody = {
      serviceType: "dine-in" as const,
      tableNo: "T6",
      guests: 3,
      sendNow: false,
      lines: [{ menuItemId: "chk-biryani", variantId: "single", qty: 2 }],
    };

    // First create -> 201, sentQty = 0, tickets = []
    const first = await ordersPost(
      lanReq("/api/orders", { method: "POST", cookie: waiterCookie, idempotencyKey: createKey, body: createBody }),
      {},
    );
    expect(first.status).toBe(201);
    const firstData = (await first.json()) as {
      data: { order: { id: string; billNo: number; lines: Array<{ id: string; qty: number; sentQty: number }> }; tickets: unknown[] };
    };
    expect(firstData.data.tickets).toHaveLength(0);
    expect(firstData.data.order.lines[0]?.sentQty).toBe(0);

    // Duplicate Idempotency-Key + identical payload -> 200 replay with exact same order id & billNo
    const replay = await ordersPost(
      lanReq("/api/orders", { method: "POST", cookie: waiterCookie, idempotencyKey: createKey, body: createBody }),
      {},
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    const replayData = (await replay.json()) as { data: { order: { id: string; billNo: number } } };
    expect(replayData.data.order.id).toBe(firstData.data.order.id);
    expect(replayData.data.order.billNo).toBe(firstData.data.order.billNo);

    // Same Idempotency-Key + different payload -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH
    const mismatch = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: createKey,
        body: { ...createBody, guests: 5 },
      }),
      {},
    );
    expect(mismatch.status).toBe(409);

    const orderId = firstData.data.order.id;
    const biryaniLineId = firstData.data.order.lines[0]!.id;

    // Round 1 send-round -> dispatches 2x Chicken Biryani
    const round1 = await orderSendRoundPost(
      lanReq(`/api/orders/${orderId}/send-round`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {},
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(round1.status).toBe(200);
    const r1Data = (await round1.json()) as {
      data: {
        order: { lines: Array<{ qty: number; sentQty: number }> };
        tickets: Array<{ roundNo: number; items: Array<{ qty: number }> }>;
      };
    };
    expect(r1Data.data.tickets).toHaveLength(1);
    expect(r1Data.data.tickets[0]?.items[0]?.qty).toBe(2);
    expect(r1Data.data.order.lines[0]?.sentQty).toBe(2);

    // Calling send-round again with nothing new -> emits ZERO tickets (never duplicates!)
    const noopRound = await orderSendRoundPost(
      lanReq(`/api/orders/${orderId}/send-round`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {},
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(noopRound.status).toBe(200);
    expect(((await noopRound.json()) as { data: { tickets: unknown[] } }).data.tickets).toHaveLength(0);

    // Round 2: increment existing biryani by +1 AND add 3x Plain Naan -> ONLY sends delta (+1 Biryani, +3 Naan)
    const round2 = await orderSendRoundPost(
      lanReq(`/api/orders/${orderId}/send-round`, {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          lineIncrements: [{ lineId: biryaniLineId, addQty: 1 }],
          lines: [{ menuItemId: "naan", qty: 3 }],
        },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(round2.status).toBe(200);
    const r2Data = (await round2.json()) as {
      data: {
        order: { lines: Array<{ qty: number; sentQty: number }> };
        tickets: Array<{ station: string; roundNo: number; items: Array<{ name: string; qty: number }> }>;
      };
    };
    expect(r2Data.data.tickets).toHaveLength(2);
    const kitchenR2 = r2Data.data.tickets.find((t) => t.station === "Kitchen");
    const tandoorR2 = r2Data.data.tickets.find((t) => t.station === "Tandoor");
    expect(kitchenR2?.roundNo).toBe(2);
    expect(kitchenR2?.items).toEqual([expect.objectContaining({ name: "Chicken Biryani", qty: 1 })]);
    expect(tandoorR2?.items).toEqual([expect.objectContaining({ name: "Plain Naan", qty: 3 })]);
    expect(r2Data.data.order.lines[0]?.qty).toBe(3);
    expect(r2Data.data.order.lines[0]?.sentQty).toBe(3);
  });

  it("4. Discount cap, open-line Void KOT, and whole-order Cancel enforce scoped approval + audit logs", async () => {
    const cashierCookie = await loginAs("S-05", "2222");

    // Create dine-in order on T7 and send to kitchen
    const createdRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: cashierCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T7",
          guests: 4,
          sendNow: true,
          lines: [
            { menuItemId: "tikka", variantId: "leg", qty: 3 }, // 3 x 650 = 1950
            { menuItemId: "naan", qty: 4 },                    // 4 x 60  = 240
          ],
        },
      }),
      {},
    );
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as {
      data: { order: { id: string; total: number; lines: Array<{ id: string; name: string }> } };
    };
    const orderId = created.data.order.id;
    const tikkaLineId = created.data.order.lines.find((l) => l.name === "Chicken Tikka")!.id;

    // Cashier can park and resume order & list via GET /api/orders/open
    const parkRes = await orderParkPatch(
      lanReq(`/api/orders/${orderId}/park`, {
        method: "PATCH",
        cookie: cashierCookie,
        body: { parked: true },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(parkRes.status).toBe(200);
    expect(((await parkRes.json()) as { data: { order: { status: string } } }).data.order.status).toBe("parked");

    const openRes = await openOrdersGet(lanReq("/api/orders/open", { cookie: cashierCookie }), {});
    expect(((await openRes.json()) as { data: { orders: Array<{ id: string }> } }).data.orders.some((o) => o.id === orderId)).toBe(true);

    // Discount within cap (15% <= 20%) succeeds directly; above cap (30%) needs scoped approval token
    const discOk = await orderDiscountPatch(
      lanReq(`/api/orders/${orderId}/discount`, {
        method: "PATCH",
        cookie: cashierCookie,
        body: { discountPct: 15 },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(discOk.status).toBe(200);

    const discBlocked = await orderDiscountPatch(
      lanReq(`/api/orders/${orderId}/discount`, {
        method: "PATCH",
        cookie: cashierCookie,
        body: { discountPct: 30 },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(discBlocked.status).toBe(403);

    const discToken = await getManagerApproval(cashierCookie, {
      action: "discount",
      entityId: orderId,
      params: { discountPct: 30 },
    });
    const discApproved = await orderDiscountPatch(
      lanReq(`/api/orders/${orderId}/discount`, {
        method: "PATCH",
        cookie: cashierCookie,
        approvalToken: discToken,
        body: { discountPct: 30, reason: "VIP guest" },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(discApproved.status).toBe(200);

    // Open-line void of already-sent tikka (3 -> 2, voidQty = 1, amount = 650):
    // Cashier lacks `voids` perm -> 403 without approval token
    const voidDenied = await orderLinePatch(
      lanReq(`/api/orders/${orderId}/lines/${tikkaLineId}`, {
        method: "PATCH",
        cookie: cashierCookie,
        body: { qty: 2, reason: "Guest changed mind" },
      }),
      { params: Promise.resolve({ id: orderId, lineId: tikkaLineId }) },
    );
    expect(voidDenied.status).toBe(403);

    const voidToken = await getManagerApproval(cashierCookie, {
      action: "void",
      entityId: orderId,
      maxAmount: 650,
      params: { lineId: tikkaLineId, voidQty: 1 },
    });
    const voidOk = await orderLinePatch(
      lanReq(`/api/orders/${orderId}/lines/${tikkaLineId}`, {
        method: "PATCH",
        cookie: cashierCookie,
        approvalToken: voidToken,
        body: { qty: 2, reason: "Guest changed mind" },
      }),
      { params: Promise.resolve({ id: orderId, lineId: tikkaLineId }) },
    );
    expect(voidOk.status).toBe(200);
    const voidData = (await voidOk.json()) as {
      data: {
        order: { total: number; lines: Array<{ id: string; qty: number; sentQty: number; voidedQty: number }> };
        voidTickets: Array<{ kind: string; station: string; items: Array<{ qty: number }> }>;
      };
    };
    expect(voidData.data.voidTickets).toHaveLength(1);
    expect(voidData.data.voidTickets[0]?.kind).toBe("void_kot");
    expect(voidData.data.voidTickets[0]?.station).toBe("BBQ");
    expect(voidData.data.voidTickets[0]?.items[0]?.qty).toBe(1);
    const updatedLine = voidData.data.order.lines.find((l) => l.id === tikkaLineId);
    expect(updatedLine?.qty).toBe(2);
    expect(updatedLine?.sentQty).toBe(2);
    expect(updatedLine?.voidedQty).toBe(1);

    // Whole-order cancel on order with sent_qty > 0:
    // Cashier blocked without approval token -> 403
    const cancelDenied = await orderCancelPost(
      lanReq(`/api/orders/${orderId}/cancel`, {
        method: "POST",
        cookie: cashierCookie,
        body: { reason: "Customer emergency" },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(cancelDenied.status).toBe(403);

    const cancelToken = await getManagerApproval(cashierCookie, {
      action: "cancel_order",
      entityId: orderId,
      maxAmount: voidData.data.order.total,
      params: { reason: "Customer emergency" },
    });
    const cancelOk = await orderCancelPost(
      lanReq(`/api/orders/${orderId}/cancel`, {
        method: "POST",
        cookie: cashierCookie,
        approvalToken: cancelToken,
        body: { reason: "Customer emergency" },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(cancelOk.status).toBe(200);
    const cancelData = (await cancelOk.json()) as {
      data: { order: { status: string; voidReason: string }; voidTickets: Array<{ kind: string }> };
    };
    expect(cancelData.data.order.status).toBe("cancelled");
    expect(cancelData.data.order.voidReason).toBe("Customer emergency");
    expect(cancelData.data.voidTickets.length).toBeGreaterThanOrEqual(2);
    expect(cancelData.data.voidTickets.every((t) => t.kind === "void_kot")).toBe(true);

    // Table T7 moved to cleaning with no activeOrderId, and audit logs recorded both void and cancel
    const db = getDb();
    const t7 = db.select().from(diningTables).where(eq(diningTables.tableNo, "T7")).get();
    expect(t7?.status).toBe("cleaning");
    expect(t7?.activeOrderId).toBeNull();

    const logs = db.select().from(auditLogs).all();
    expect(logs.some((l) => l.kind === "order_line_voided" && l.approvedById === "S-02")).toBe(true);
    expect(logs.some((l) => l.kind === "order_cancelled" && l.approvedById === "S-02")).toBe(true);
  });
});
