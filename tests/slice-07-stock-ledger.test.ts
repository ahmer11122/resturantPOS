import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as orderCancelPost } from "@/app/api/orders/[id]/cancel/route";
import { PATCH as orderLinePatch } from "@/app/api/orders/[id]/lines/[lineId]/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { POST as orderSendRoundPost } from "@/app/api/orders/[id]/send-round/route";
import { GET as poGet, POST as poPost } from "@/app/api/purchase-orders/route";
import { POST as poReceivePost } from "@/app/api/purchase-orders/[id]/receive/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { GET as stockGet, POST as stockPost } from "@/app/api/stock/route";
import {
  DELETE as stockDelete,
  GET as stockDetailGet,
  PATCH as stockPatch,
} from "@/app/api/stock/[id]/route";
import { POST as stockAdjustPost } from "@/app/api/stock/[id]/adjust/route";
import {
  GET as stockReconcileGet,
  POST as stockReconcilePost,
} from "@/app/api/stock/reconcile/route";
import { GET as suppliersGet, POST as suppliersPost } from "@/app/api/suppliers/route";
import { newId } from "@/lib/id";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { orderLines, stockItems, stockMovements } from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";
import { deductStockForEvent } from "@/server/services/stock";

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

function getChickenOnHandBase(): number {
  const db = getDb();
  const row = db.select().from(stockItems).where(eq(stockItems.id, "gulberg-chicken")).get();
  if (!row) throw new Error("Seeded chicken stock item missing");
  return row.onHandBase;
}

describe("SLICE-07 Scaled-Integer Stock Ledger, Atomic changes>0 Deduction, POs & Reconciliation", () => {
  beforeEach(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice07-"));
    process.env.DB_PATH = path.join(tmpDir, "pos.db");
    closeDb();
    resetPinRateLimits();
    await seedAll(getDb());
  });

  afterEach(() => {
    closeDb();
    resetPinRateLimits();
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("1. Repeated deduction call for same order line/round inserts 0 rows (changes === 0) and does NOT double-decrement on_hand_base", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const beforeChicken = getChickenOnHandBase(); // 18 kg = 18000 g

    // chk-karahi recipe uses 0.5 kg = 500 g chicken per unit -> 2 units = 1000 g
    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T1",
          guests: 2,
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 2 }],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const created = (await orderRes.json()) as {
      data: { order: { id: string; lines: Array<{ id: string }> } };
    };
    const lineId = created.data.order.lines[0]!.id;

    // Exact 1000 g deducted on sendNow (deduct_on === "sent")
    const afterFirstSend = getChickenOnHandBase();
    expect(afterFirstSend).toBe(beforeChicken - 1000);

    // Explicitly invoke deductStockForEvent again for the SAME (line, roundNo = 1) inside a tx
    const db = getDb();
    const lineRow = db.select().from(orderLines).where(eq(orderLines.id, lineId)).get()!;
    const replayResult = db.transaction((tx) =>
      deductStockForEvent(tx, {
        branchId: "gulberg",
        actorId: "S-02",
        trigger: "sent",
        items: [{ line: lineRow, qty: 2, roundNo: 1 }],
      }),
    );

    expect(replayResult.movementsInserted).toBe(0);
    expect(getChickenOnHandBase()).toBe(afterFirstSend);

    const chickenMoves = db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.stockItemId, "gulberg-chicken"),
          eq(stockMovements.kind, "sale_deduct"),
        ),
      )
      .all();
    expect(chickenMoves.length).toBe(1);
    expect(chickenMoves[0]!.qtyDeltaBase).toBe(-1000);
    expect(chickenMoves[0]!.refId).toBe(`order_line:${lineId}:r1:p0`);
  });

  it("2. Subsequent round (round_no = 2) uses a distinct ref_id deducting only the added delta, and honors settings.deduct_on = 'paid'", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const startChicken = getChickenOnHandBase();

    // Round 1: 2x Chicken Karahi -> -1000 g
    const createRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T2",
          guests: 4,
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 2 }],
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { order: { id: string; lines: Array<{ id: string }> } };
    };
    const orderId = created.data.order.id;
    const lineId = created.data.order.lines[0]!.id;
    expect(getChickenOnHandBase()).toBe(startChicken - 1000);

    // Round 2: increment existing line by +1 -> deducts ONLY the +1 delta (-500 g) with ref_id "...:r2:p0"
    const round2Res = await orderSendRoundPost(
      lanReq(`/api/orders/${orderId}/send-round`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { lineIncrements: [{ lineId, addQty: 1 }] },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(round2Res.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(startChicken - 1500);

    const db = getDb();
    const moves = db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.stockItemId, "gulberg-chicken"),
          eq(stockMovements.kind, "sale_deduct"),
        ),
      )
      .all();
    expect(moves.map((m) => m.refId).sort()).toEqual([
      `order_line:${lineId}:r1:p0`,
      `order_line:${lineId}:r2:p0`,
    ]);

    // Now switch settings.deduct_on to "paid"
    const patchSettings = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { deductOn: "paid" },
      }),
      {},
    );
    expect(patchSettings.status).toBe(200);

    // Open shift for payment
    const shiftRes = await shiftOpenPost(
      lanReq("/api/shifts/open", {
        method: "POST",
        cookie: managerCookie,
        body: { shiftKind: "day", openingFloat: 5000 },
      }),
      {},
    );
    expect(shiftRes.status).toBe(201);

    const beforePaidOrderChicken = getChickenOnHandBase();

    // Send an order while deduct_on === "paid" -> ZERO stock deducted on sendNow
    const paidModeOrderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          customerName: "Sana",
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      {},
    );
    expect(paidModeOrderRes.status).toBe(201);
    const paidOrderId = ((await paidModeOrderRes.json()) as { data: { order: { id: string } } })
      .data.order.id;
    expect(getChickenOnHandBase()).toBe(beforePaidOrderChicken);

    // Pay the order -> deducts 500 g on payment, and idempotent replay does not double-deduct
    const payKey = newId();
    const payRes = await orderPayPost(
      lanReq(`/api/orders/${paidOrderId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: payKey,
        body: { method: "Cash", tendered: 2000 },
      }),
      { params: Promise.resolve({ id: paidOrderId }) },
    );
    expect(payRes.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(beforePaidOrderChicken - 500);

    const replayPay = await orderPayPost(
      lanReq(`/api/orders/${paidOrderId}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: payKey,
        body: { method: "Cash", tendered: 2000 },
      }),
      { params: Promise.resolve({ id: paidOrderId }) },
    );
    expect(replayPay.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(beforePaidOrderChicken - 500);
  });

  it("3. Cancelling an already-sent item does NOT auto-restore stock; explicit waste, return_to_stock, and count_adjust work cleanly", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const beforeChicken = getChickenOnHandBase();

    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T3",
          guests: 2,
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 2 }],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const created = (await orderRes.json()) as {
      data: { order: { id: string; lines: Array<{ id: string }> } };
    };
    const orderId = created.data.order.id;
    const lineId = created.data.order.lines[0]!.id;
    const afterSend = getChickenOnHandBase();
    expect(afterSend).toBe(beforeChicken - 1000);

    // Reduce already-sent line from 2 -> 1 (emits Void KOT) -> MUST NOT auto-restore inventory!
    const lineVoidRes = await orderLinePatch(
      lanReq(`/api/orders/${orderId}/lines/${lineId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { qty: 1, reason: "Customer cancelled one" },
      }),
      { params: Promise.resolve({ id: orderId, lineId }) },
    );
    expect(lineVoidRes.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(afterSend);

    // Cancel whole order -> still MUST NOT auto-restore inventory!
    const cancelRes = await orderCancelPost(
      lanReq(`/api/orders/${orderId}/cancel`, {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Table walked out" },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(cancelRes.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(afterSend);

    // Explicit waste without reason rejected (400 REASON_REQUIRED)
    const badWaste = await stockAdjustPost(
      lanReq("/api/stock/gulberg-chicken/adjust", {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "waste", qty: 0.5, reason: "" },
      }),
      { params: Promise.resolve({ id: "gulberg-chicken" }) },
    );
    expect(badWaste.status).toBe(400);

    // Explicit waste with reason deducts 500 g
    const wasteOk = await stockAdjustPost(
      lanReq("/api/stock/gulberg-chicken/adjust", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { kind: "waste", qty: 0.5, reason: "Burnt in wok" },
      }),
      { params: Promise.resolve({ id: "gulberg-chicken" }) },
    );
    expect(wasteOk.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(afterSend - 500);

    // Explicit return_to_stock adds +500 g cleanly
    const returnOk = await stockAdjustPost(
      lanReq("/api/stock/gulberg-chicken/adjust", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { kind: "return_to_stock", qty: 0.5, reason: "Uncooked portion returned to cold room" },
      }),
      { params: Promise.resolve({ id: "gulberg-chicken" }) },
    );
    expect(returnOk.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(afterSend);

    // Explicit count_adjust to exact target shelf count (15.5 kg = 15500 g)
    const countOk = await stockAdjustPost(
      lanReq("/api/stock/gulberg-chicken/adjust", {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "count_adjust", countedOnHand: 15.5, reason: "Nightly audit count" },
      }),
      { params: Promise.resolve({ id: "gulberg-chicken" }) },
    );
    expect(countOk.status).toBe(200);
    expect(getChickenOnHandBase()).toBe(15500);
  });

  it("4. Suppliers, Stock CRUD, Purchase Orders (atomic receive), RBAC & Ledger Balance Reconciliation", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Waiter without menu/reports perm is blocked (403)
    const waiterStockGet = await stockGet(lanReq("/api/stock", { cookie: waiterCookie }), {});
    expect(waiterStockGet.status).toBe(403);
    const waiterSupplierPost = await suppliersPost(
      lanReq("/api/suppliers", { method: "POST", cookie: waiterCookie, body: { name: "Blocked" } }),
      {},
    );
    expect(waiterSupplierPost.status).toBe(403);

    // Create supplier + new stock item with opening stock
    const supRes = await suppliersPost(
      lanReq("/api/suppliers", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Kashmir Spice Traders", phone: "0300-5551212", deliveryEveryDays: 3, creditTermsDays: 15 },
      }),
      {},
    );
    expect(supRes.status).toBe(201);
    const supplierId = ((await supRes.json()) as { data: { supplier: { id: string } } }).data.supplier.id;

    const supListRes = await suppliersGet(lanReq("/api/suppliers", { cookie: managerCookie }), {});
    expect(supListRes.status).toBe(200);

    const itemRes = await stockPost(
      lanReq("/api/stock", {
        method: "POST",
        cookie: managerCookie,
        body: {
          name: "Saffron Strands",
          category: "Spices & oils",
          unit: "kg",
          location: "Dry store",
          supplierId,
          unitCost: 12000,
          openingQty: 0.25, // 250 g
          parLevel: 1,
          minLevel: 0.2,
          reorderQty: 0.5,
        },
      }),
      {},
    );
    expect(itemRes.status).toBe(201);
    const createdItem = ((await itemRes.json()) as {
      data: { item: { id: string; sku: string; onHandBase: number } };
    }).data.item;
    expect(createdItem.onHandBase).toBe(250);

    // Update metadata via PATCH & inspect movements via GET /api/stock/[id]
    const patchRes = await stockPatch(
      lanReq(`/api/stock/${createdItem.id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { unitCost: 12500, location: "Cold room" },
      }),
      { params: Promise.resolve({ id: createdItem.id }) },
    );
    expect(patchRes.status).toBe(200);

    const detailRes = await stockDetailGet(
      lanReq(`/api/stock/${createdItem.id}`, { cookie: managerCookie }),
      { params: Promise.resolve({ id: createdItem.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as { data: { movements: Array<{ qtyDeltaBase: number }> } };
    expect(detailJson.data.movements.length).toBe(1);
    expect(detailJson.data.movements[0]!.qtyDeltaBase).toBe(250);

    // Create & receive a Purchase Order (+0.75 kg = +750 g -> 1000 g total)
    const poRes = await poPost(
      lanReq("/api/purchase-orders", {
        method: "POST",
        cookie: managerCookie,
        body: {
          supplierId,
          lines: [{ stockItemId: createdItem.id, qty: 0.75 }],
        },
      }),
      {},
    );
    expect(poRes.status).toBe(201);
    const poId = ((await poRes.json()) as { data: { purchaseOrder: { id: string } } }).data.purchaseOrder.id;

    const poListRes = await poGet(lanReq("/api/purchase-orders", { cookie: managerCookie }), {});
    expect(poListRes.status).toBe(200);

    const recvRes = await poReceivePost(
      lanReq(`/api/purchase-orders/${poId}/receive`, { method: "POST", cookie: managerCookie }),
      { params: Promise.resolve({ id: poId }) },
    );
    expect(recvRes.status).toBe(200);
    const recvJson = (await recvRes.json()) as { data: { movementsInserted: number } };
    expect(recvJson.data.movementsInserted).toBe(1);

    // Second receive attempt returns 409 PO_ALREADY_RECEIVED and does NOT double-credit stock
    const recvAgain = await poReceivePost(
      lanReq(`/api/purchase-orders/${poId}/receive`, { method: "POST", cookie: managerCookie }),
      { params: Promise.resolve({ id: poId }) },
    );
    expect(recvAgain.status).toBe(409);

    const db = getDb();
    const refreshedItem = db.select().from(stockItems).where(eq(stockItems.id, createdItem.id)).get()!;
    expect(refreshedItem.onHandBase).toBe(1000);

    // Reconcile verifies on_hand_base === SUM(stock_movements.qty_delta_base) across EVERY item
    const reconcileClean = await stockReconcileGet(
      lanReq("/api/stock/reconcile", { cookie: managerCookie }),
      {},
    );
    expect(reconcileClean.status).toBe(200);
    const cleanJson = (await reconcileClean.json()) as {
      data: { ok: boolean; checkedCount: number; mismatches: unknown[] };
    };
    expect(cleanJson.data.ok).toBe(true);
    expect(cleanJson.data.checkedCount).toBeGreaterThanOrEqual(27);
    expect(cleanJson.data.mismatches).toEqual([]);

    // Deliberately introduce drift on 1 item -> reconcile detects exact drift, fix: true repairs it
    db.update(stockItems)
      .set({ onHandBase: 9999 })
      .where(eq(stockItems.id, createdItem.id))
      .run();

    const driftRes = await stockReconcileGet(
      lanReq("/api/stock/reconcile", { cookie: managerCookie }),
      {},
    );
    const driftJson = (await driftRes.json()) as {
      data: { ok: boolean; mismatches: Array<{ stockItemId: string; onHandBase: number; ledgerSumBase: number; driftBase: number }> };
    };
    expect(driftJson.data.ok).toBe(false);
    expect(driftJson.data.mismatches.length).toBe(1);
    expect(driftJson.data.mismatches[0]).toMatchObject({
      stockItemId: createdItem.id,
      onHandBase: 9999,
      ledgerSumBase: 1000,
      driftBase: 8999,
    });

    const repairRes = await stockReconcilePost(
      lanReq("/api/stock/reconcile", {
        method: "POST",
        cookie: managerCookie,
        body: { fix: true },
      }),
      {},
    );
    expect(repairRes.status).toBe(200);
    const repairJson = (await repairRes.json()) as { data: { ok: boolean; repairedCount: number } };
    expect(repairJson.data.ok).toBe(true);
    expect(repairJson.data.repairedCount).toBe(1);
    expect(db.select().from(stockItems).where(eq(stockItems.id, createdItem.id)).get()!.onHandBase).toBe(1000);

    // Delete item works cleanly
    const delRes = await stockDelete(
      lanReq(`/api/stock/${createdItem.id}`, { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: createdItem.id }) },
    );
    expect(delRes.status).toBe(200);
  });
});
