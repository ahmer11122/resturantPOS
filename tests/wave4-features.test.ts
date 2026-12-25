import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as billRefundPost } from "@/app/api/bills/[id]/refund/route";
import { POST as customersPost } from "@/app/api/customers/route";
import {
  GET as customerDetailGet,
  PATCH as customerPatch,
} from "@/app/api/customers/[id]/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as deliveryDispatchPost } from "@/app/api/delivery/orders/[id]/dispatch/route";
import {
  GET as deliveryReconcileGet,
  POST as deliveryReconcilePost,
} from "@/app/api/delivery/reconciliation/route";
import {
  GET as deliveryZonesGet,
  POST as deliveryZonesPost,
} from "@/app/api/delivery/zones/route";
import {
  DELETE as deliveryZoneDelete,
  PATCH as deliveryZonePatch,
} from "@/app/api/delivery/zones/[id]/route";
import { GET as kitchenTicketsGet } from "@/app/api/kitchen/tickets/route";
import { PATCH as kitchenTicketPatch } from "@/app/api/kitchen/tickets/[id]/route";
import {
  GET as menuItemRecipeGet,
  PUT as menuItemRecipePut,
} from "@/app/api/menu/items/[id]/recipe/route";
import { GET as notificationsGet } from "@/app/api/notifications/route";
import { POST as notificationReadPost } from "@/app/api/notifications/[id]/read/route";
import { POST as notificationsClearReadPost } from "@/app/api/notifications/clear-read/route";
import { POST as notificationsReadAllPost } from "@/app/api/notifications/read-all/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { PATCH as orderPatch } from "@/app/api/orders/[id]/route";
import { PATCH as orderParkPatch } from "@/app/api/orders/[id]/park/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { POST as purchaseOrdersPost } from "@/app/api/purchase-orders/route";
import { POST as purchaseOrderCancelPost } from "@/app/api/purchase-orders/[id]/cancel/route";
import { POST as purchaseOrderReceivePost } from "@/app/api/purchase-orders/[id]/receive/route";
import { POST as reservationsPost } from "@/app/api/reservations/route";
import { POST as reservationDepositPost } from "@/app/api/reservations/[id]/deposit/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { POST as staffAdvancesPost } from "@/app/api/staff/advances/route";
import { POST as staffLeavesPost } from "@/app/api/staff/leaves/route";
import { DELETE as staffLeaveByIdDelete } from "@/app/api/staff/leaves/[id]/route";
import { POST as staffPayRunsPost } from "@/app/api/staff/pay-runs/route";
import { POST as staffPayRunPayPost } from "@/app/api/staff/pay-runs/[id]/pay/route";
import { POST as staffPunchPost } from "@/app/api/staff/[id]/punches/route";
import {
  GET as staffRosterGet,
  PUT as staffRosterPut,
} from "@/app/api/staff/roster/route";
import { POST as staffRosterCopyWeekPost } from "@/app/api/staff/roster/copy-week/route";
import { POST as stockAdjustPost } from "@/app/api/stock/[id]/adjust/route";
import { GET as stockAdjustmentsGet } from "@/app/api/stock/adjustments/route";
import { POST as systemRestorePost } from "@/app/api/system/restore/route";
import { POST as tableMergePost } from "@/app/api/tables/[id]/merge/route";
import { PATCH as tableStatusPatch } from "@/app/api/tables/[id]/status/route";
import { POST as tableTransferPost } from "@/app/api/tables/[id]/transfer/route";
import { POST as tableUnmergePost } from "@/app/api/tables/[id]/unmerge/route";
import { newId } from "@/lib/id";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb, getSqlite } from "@/server/db";
import { createVerifiedBackup, listBackupFiles } from "@/server/db/backup";
import {
  attendancePunches,
  attendancePunchEdits,
  cashDrawerMoves,
  customers,
  diningTables,
  expenses,
  kitchenTickets,
  loyaltyTransactions,
  menuItems,
  notificationReads,
  notifications,
  orders,
  qrOrders,
  qrRequests,
  reservations,
  riderSettlements,
  staffAdvances,
  stockItems,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { resolveDeliveryFeeForZone } from "@/server/services/delivery";
import { buildShiftReport } from "@/server/services/shifts";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

let tmpDir: string;
let dbDir: string;
let backupDir: string;
let prevDbPath: string | undefined;
let prevBackupDir: string | undefined;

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

function multipartReq(pathname: string, formData: FormData, cookie: string): NextRequest {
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

async function patchSettings(cookie: string, body: Record<string, unknown>): Promise<void> {
  const res = await settingsPatch(lanReq("/api/settings", { method: "PATCH", cookie, body }), {});
  expect(res.status).toBe(200);
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  prevBackupDir = process.env.BACKUP_DIR;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-wave4-"));
  dbDir = path.join(tmpDir, "db");
  backupDir = path.join(tmpDir, "backups");
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  process.env.DB_PATH = path.join(dbDir, "pos.db");
  process.env.BACKUP_DIR = backupDir;
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (prevBackupDir === undefined) delete process.env.BACKUP_DIR;
  else process.env.BACKUP_DIR = prevBackupDir;
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("Wave 4 — Full Feature & Integration Coverage", () => {
  it("1. Kitchen / KDS / Waiter: persists preparingAt/handedAt, ticks items to auto-ready, computes honest avgPrepSec (>=3 excl. void_kot), recalls from handed & served, and manages ticket_ready notifications", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const db = getDb();

    // Create dine-in order with 2 lines on the same station (Kitchen) so ticket has >=2 items
    const createRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: waiterCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T1",
          guests: 2,
          sendNow: true,
          lines: [
            { menuItemId: "daal", qty: 1 },
            { menuItemId: "raita", qty: 1 },
          ],
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { order: { id: string }; tickets: Array<{ id: string; station: string }> };
    };
    const t1Id = created.data.tickets[0]!.id;

    // Move to preparing and verify preparingAt persists in SQLite across fresh DB read
    const prepRes = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "preparing" },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(prepRes.status).toBe(200);
    const dbAfterPrep = db.select().from(kitchenTickets).where(eq(kitchenTickets.id, t1Id)).get()!;
    expect(dbAfterPrep.status).toBe("preparing");
    expect(dbAfterPrep.preparingAt).toBeTypeOf("number");

    // Tick item 0 -> stays preparing; tick item 1 -> auto-transitions kot to ready + creates ticket_ready notification
    const tick0 = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { toggleItemIndex: 0 },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(tick0.status).toBe(200);
    const tick0Body = (await tick0.json()) as {
      data: { ticket: { status: string; items: Array<{ done?: boolean }> } };
    };
    expect(tick0Body.data.ticket.status).toBe("preparing");
    expect(tick0Body.data.ticket.items[0]?.done).toBe(true);
    expect(tick0Body.data.ticket.items[1]?.done).toBeFalsy();

    const tick1 = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { toggleItemIndex: 1 },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(tick1.status).toBe(200);
    const tick1Body = (await tick1.json()) as {
      data: { ticket: { status: string; readyAt: number | null } };
    };
    expect(tick1Body.data.ticket.status).toBe("ready");
    expect(tick1Body.data.ticket.readyAt).toBeTypeOf("number");

    const readyNotif = db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.branchId, DEFAULT_BRANCH_ID),
          eq(notifications.dedupKey, `ticket_ready:${t1Id}`),
        ),
      )
      .get();
    expect(readyNotif).toBeTruthy();
    expect(readyNotif!.resolvedAt).toBeNull();

    // Advance to handed -> handedAt persists (ticket_ready remains open until served)
    const handedRes = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: waiterCookie,
        body: { status: "handed" },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(handedRes.status).toBe(200);
    const dbAfterHand = db.select().from(kitchenTickets).where(eq(kitchenTickets.id, t1Id)).get()!;
    expect(dbAfterHand.handedAt).toBeTypeOf("number");
    expect(
      db
        .select()
        .from(notifications)
        .where(eq(notifications.id, readyNotif!.id))
        .get()?.resolvedAt,
    ).toBeNull();

    // Recall from handed back to ready clears handedAt
    const recallHanded = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "ready", recall: true },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(recallHanded.status).toBe(200);
    const dbAfterRecallHanded = db
      .select()
      .from(kitchenTickets)
      .where(eq(kitchenTickets.id, t1Id))
      .get()!;
    expect(dbAfterRecallHanded.status).toBe("ready");
    expect(dbAfterRecallHanded.handedAt).toBeNull();

    // Move to served -> resolves ticket_ready notification; recall from served back to ready re-opens it
    await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: waiterCookie,
        body: { status: "served" },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(
      db
        .select()
        .from(notifications)
        .where(eq(notifications.id, readyNotif!.id))
        .get()?.resolvedAt,
    ).toBeTypeOf("number");

    const recallServed = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${t1Id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "ready", recall: true },
      }),
      { params: Promise.resolve({ id: t1Id }) },
    );
    expect(recallServed.status).toBe(200);
    const dbAfterRecallServed = db
      .select()
      .from(kitchenTickets)
      .where(eq(kitchenTickets.id, t1Id))
      .get()!;
    expect(dbAfterRecallServed.status).toBe("ready");
    expect(dbAfterRecallServed.servedAt).toBeNull();
    expect(
      db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.dedupKey, `ticket_ready:${t1Id}`),
            eq(notifications.branchId, DEFAULT_BRANCH_ID),
          ),
        )
        .all()
        .some((n) => n.resolvedAt === null),
    ).toBe(true);

    // Fresh DB reopen confirms preparingAt/handedAt columns survive restart
    closeDb();
    const reopened = getDb();
    const persisted = reopened
      .select()
      .from(kitchenTickets)
      .where(eq(kitchenTickets.id, t1Id))
      .get()!;
    expect(persisted.preparingAt).toBe(dbAfterPrep.preparingAt);

    // Real avgPrepSec: null with < 3 valid kot samples (even when a void_kot is completed)
    const now = Date.now();
    const seedTicket = (id: string, kind: "kot" | "void_kot", prepSec: number) => {
      reopened
        .insert(kitchenTickets)
        .values({
          id,
          branchId: DEFAULT_BRANCH_ID,
          orderId: created.data.order.id,
          ticketNo: `K-${id}`,
          roundNo: 1,
          kind,
          station: "Kitchen",
          serviceType: "dine-in",
          sourceLabel: "T1",
          itemsJson: JSON.stringify([{ name: "Test", qty: 1 }]),
          status: "served",
          startedAt: now - prepSec * 1000,
          readyAt: now,
          servedAt: now,
        })
        .run();
    };
    reopened
      .update(kitchenTickets)
      .set({ startedAt: now - 120_000, readyAt: now })
      .where(eq(kitchenTickets.id, t1Id))
      .run();
    seedTicket("tk-stat-2", "kot", 180);
    seedTicket("tk-void-ignored", "void_kot", 999);

    const boardUnder3 = await kitchenTicketsGet(
      lanReq("/api/kitchen/tickets?station=Kitchen", { cookie: managerCookie }),
      {},
    );
    expect(boardUnder3.status).toBe(200);
    const under3Data = (await boardUnder3.json()) as {
      data: { avgPrepSec: number | null; completedPrepCount: number };
    };
    expect(under3Data.data.completedPrepCount).toBe(2);
    expect(under3Data.data.avgPrepSec).toBeNull();

    // Adding 3rd valid kot -> avgPrepSec = Math.round((120 + 180 + 240) / 3) = 180
    seedTicket("tk-stat-3", "kot", 240);
    const boardAt3 = await kitchenTicketsGet(
      lanReq("/api/kitchen/tickets?station=Kitchen", { cookie: managerCookie }),
      {},
    );
    const at3Data = (await boardAt3.json()) as {
      data: { avgPrepSec: number | null; completedPrepCount: number };
    };
    expect(at3Data.data.completedPrepCount).toBe(3);
    expect(at3Data.data.avgPrepSec).toBe(180);
  });

  it("2. Tables: enforces mergeTables=false (409 MERGE_DISABLED), unmerges child tables, transfers active qrOrders/qrRequests, and manages table_bill notifications", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // Disable merging in settings -> 409 MERGE_DISABLED
    await patchSettings(managerCookie, { prefs: { mergeTables: false } });
    const blockedMerge = await tableMergePost(
      lanReq("/api/tables/T1/merge", {
        method: "POST",
        cookie: managerCookie,
        body: { secondaryTableIds: ["T2"] },
      }),
      { params: Promise.resolve({ id: "T1" }) },
    );
    expect(blockedMerge.status).toBe(409);
    expect(((await blockedMerge.json()) as { error: { code: string } }).error.code).toBe(
      "MERGE_DISABLED",
    );

    // Re-enable merge, merge T2 & T3 into T1, then unmerge via POST /api/tables/T1/unmerge
    await patchSettings(managerCookie, { prefs: { mergeTables: true } });
    const mergeRes = await tableMergePost(
      lanReq("/api/tables/T1/merge", {
        method: "POST",
        cookie: managerCookie,
        body: { secondaryTableIds: ["T2", "T3"] },
      }),
      { params: Promise.resolve({ id: "T1" }) },
    );
    expect(mergeRes.status).toBe(200);
    const t2Merged = db.select().from(diningTables).where(eq(diningTables.tableNo, "T2")).get()!;
    expect(t2Merged.mergedIntoTableId).toBeTruthy();

    const unmergeRes = await tableUnmergePost(
      lanReq("/api/tables/T1/unmerge", { method: "POST", cookie: managerCookie }),
      { params: Promise.resolve({ id: "T1" }) },
    );
    expect(unmergeRes.status).toBe(200);
    const unmergeBody = (await unmergeRes.json()) as {
      data: { releasedTables: Array<{ tableNo: string }> };
    };
    expect(unmergeBody.data.releasedTables.map((t) => t.tableNo).sort()).toEqual(["T2", "T3"]);
    for (const tableNo of ["T2", "T3"]) {
      const row = db.select().from(diningTables).where(eq(diningTables.tableNo, tableNo)).get()!;
      expect(row.mergedIntoTableId).toBeNull();
      expect(row.status).toBe("available");
    }

    // Create active order on T4, attach waiting QR order + open QR request, mark billing -> alert created
    const ordRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T4",
          guests: 2,
          lines: [{ menuItemId: "chk-karahi", variantId: "full", qty: 1 }],
        },
      }),
      {},
    );
    expect(ordRes.status).toBe(201);
    const orderId = ((await ordRes.json()) as { data: { order: { id: string } } }).data.order.id;

    const qrOrderId = newId();
    const qrReqId = newId();
    db.insert(qrOrders)
      .values({
        id: qrOrderId,
        branchId: DEFAULT_BRANCH_ID,
        orderNo: 901,
        tableNo: "T4",
        guests: 2,
        guestName: "Zain",
        linesJson: "[]",
        total: 500,
        status: "waiting",
        createdAt: Date.now(),
      })
      .run();
    db.insert(qrRequests)
      .values({
        id: qrReqId,
        branchId: DEFAULT_BRANCH_ID,
        tableNo: "T4",
        kind: "bill",
        done: 0,
        createdAt: Date.now(),
      })
      .run();

    const t4Row = db.select().from(diningTables).where(eq(diningTables.tableNo, "T4")).get()!;
    const t5Row = db.select().from(diningTables).where(eq(diningTables.tableNo, "T5")).get()!;

    const billingRes = await tableStatusPatch(
      lanReq("/api/tables/T4/status", {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "billing" },
      }),
      { params: Promise.resolve({ id: "T4" }) },
    );
    expect(billingRes.status).toBe(200);
    const t4BillNotif = db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.branchId, DEFAULT_BRANCH_ID),
          eq(notifications.dedupKey, `table_bill:${t4Row.id}`),
        ),
      )
      .get();
    expect(t4BillNotif).toBeTruthy();
    expect(t4BillNotif!.resolvedAt).toBeNull();

    // Transfer T4 -> T5 migrates active qrOrders & qrRequests and moves table_bill notification
    const transferRes = await tableTransferPost(
      lanReq("/api/tables/T4/transfer", {
        method: "POST",
        cookie: managerCookie,
        body: { toTableId: "T5" },
      }),
      { params: Promise.resolve({ id: "T4" }) },
    );
    expect(transferRes.status).toBe(200);
    expect(db.select().from(qrOrders).where(eq(qrOrders.id, qrOrderId)).get()?.tableNo).toBe("T5");
    expect(db.select().from(qrRequests).where(eq(qrRequests.id, qrReqId)).get()?.tableNo).toBe("T5");
    expect(db.select().from(orders).where(eq(orders.id, orderId)).get()?.tableNo).toBe("T5");

    expect(
      db.select().from(notifications).where(eq(notifications.id, t4BillNotif!.id)).get()
        ?.resolvedAt,
    ).toBeTypeOf("number");
    const t5BillNotif = db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.branchId, DEFAULT_BRANCH_ID),
          eq(notifications.dedupKey, `table_bill:${t5Row.id}`),
        ),
      )
      .get();
    expect(t5BillNotif).toBeTruthy();
    expect(t5BillNotif!.resolvedAt).toBeNull();

    // Moving T5 back to occupied resolves its table_bill notification
    const occupyRes = await tableStatusPatch(
      lanReq("/api/tables/T5/status", {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "occupied" },
      }),
      { params: Promise.resolve({ id: "T5" }) },
    );
    expect(occupyRes.status).toBe(200);
    expect(
      db.select().from(notifications).where(eq(notifications.id, t5BillNotif!.id)).get()
        ?.resolvedAt,
    ).toBeTypeOf("number");
  });

  it("3. POS / Orders / Money: PATCH syncs metadata/sourceLabel/notes, park/unpark works, multi-tender split pay matches exact total, and delivery zone fee/freeAbove/minOrder apply", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();
    await openBranchShift(managerCookie, 5000);

    // Create delivery zone (fee 200, minOrder 500, freeAbove 2000)
    const zoneRes = await deliveryZonesPost(
      lanReq("/api/delivery/zones", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "DHA Phase 5", fee: 200, minOrder: 500, freeAbove: 2000, etaMins: 30 },
      }),
      {},
    );
    expect(zoneRes.status).toBe(201);
    const zoneId = ((await zoneRes.json()) as { data: { zone: { id: string } } }).data.zone.id;

    // Direct helper check for fee / freeAbove / minOrder
    expect(resolveDeliveryFeeForZone(db, DEFAULT_BRANCH_ID, zoneId, 1200)).toEqual({
      fee: 200,
      minOrder: 500,
      zoneName: "DHA Phase 5",
    });
    expect(resolveDeliveryFeeForZone(db, DEFAULT_BRANCH_ID, zoneId, 2000)).toEqual({
      fee: 0,
      minOrder: 500,
      zoneName: "DHA Phase 5",
    });

    // Order below zone minOrder blocked with 400 DELIVERY_MIN_ORDER
    const belowMin = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "delivery",
          deliveryZoneId: zoneId,
          deliveryPhone: "03001112233",
          deliveryAddress: "Street 1",
          lines: [{ menuItemId: "chai", qty: 1 }],
        },
      }),
      {},
    );
    expect(belowMin.status).toBe(400);
    expect(((await belowMin.json()) as { error: { code: string } }).error.code).toBe(
      "DELIVERY_MIN_ORDER",
    );

    // Dine-in order sent to kitchen -> PATCH syncs tableNo, customerName, ticket sourceLabel & line notes
    const ordRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T1",
          guests: 2,
          sendNow: true,
          lines: [{ menuItemId: "chk-biryani", variantId: "single", qty: 1, note: "mild" }],
        },
      }),
      {},
    );
    expect(ordRes.status).toBe(201);
    const createdOrd = (await ordRes.json()) as {
      data: {
        order: { id: string; lines: Array<{ id: string }> };
        tickets: Array<{ id: string }>;
      };
    };
    const orderId = createdOrd.data.order.id;
    const lineId = createdOrd.data.order.lines[0]!.id;
    const ticketId = createdOrd.data.tickets[0]!.id;

    const patchRes = await orderPatch(
      lanReq(`/api/orders/${orderId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: {
          serviceType: "takeaway",
          tableNo: null,
          customerName: "Bilal Ahmed",
          guests: 3,
          lineNotes: [{ lineId, note: "extra spicy" }],
        },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(patchRes.status).toBe(200);
    const patched = ((await patchRes.json()) as {
      data: {
        order: { serviceType: string; tableNo: string | null; customerName: string; guests: number; lines: Array<{ note: string }> };
      };
    }).data.order;
    expect(patched.serviceType).toBe("takeaway");
    expect(patched.tableNo).toBeNull();
    expect(patched.customerName).toBe("Bilal Ahmed");
    expect(patched.guests).toBe(3);
    expect(patched.lines[0]?.note).toBe("extra spicy");

    const updatedTicket = db
      .select()
      .from(kitchenTickets)
      .where(eq(kitchenTickets.id, ticketId))
      .get()!;
    expect(updatedTicket.serviceType).toBe("takeaway");
    expect(updatedTicket.sourceLabel).toContain("Bilal Ahmed");

    // Park & unpark
    const parkRes = await orderParkPatch(
      lanReq(`/api/orders/${orderId}/park`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { parked: true },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(parkRes.status).toBe(200);
    expect(((await parkRes.json()) as { data: { order: { status: string } } }).data.order.status).toBe(
      "parked",
    );

    const unparkRes = await orderParkPatch(
      lanReq(`/api/orders/${orderId}/park`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { parked: false },
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(unparkRes.status).toBe(200);
    expect(((await unparkRes.json()) as { data: { order: { status: string } } }).data.order.status).toBe(
      "open",
    );

    // Zone fee applied on delivery order (subtotal 1000 < freeAbove 2000 -> fee 200)
    const delOrderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "delivery",
          deliveryZoneId: zoneId,
          deliveryPhone: "03001112233",
          deliveryAddress: "Block A",
          lines: [{ menuItemId: "pulao", qty: 1 }],
        },
      }),
      {},
    );
    expect(delOrderRes.status).toBe(201);
    const delOrder = ((await delOrderRes.json()) as {
      data: { order: { id: string; deliveryFee: number; total: number } };
    }).data.order;
    expect(delOrder.deliveryFee).toBe(200);

    // Free delivery above threshold (subtotal 2200 >= 2000 -> fee 0)
    const freeDelRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "delivery",
          deliveryZoneId: zoneId,
          deliveryPhone: "03001112233",
          deliveryAddress: "Block B",
          lines: [
            { menuItemId: "chk-karahi", variantId: "full", qty: 1 },
            { menuItemId: "daal", qty: 1 },
          ],
        },
      }),
      {},
    );
    expect(freeDelRes.status).toBe(201);
    expect(
      ((await freeDelRes.json()) as { data: { order: { deliveryFee: number } } }).data.order
        .deliveryFee,
    ).toBe(0);

    // Multi-tender split pay (Cash + Card) matching exact due
    const cashPart = Math.floor(delOrder.total / 2);
    const cardPart = delOrder.total - cashPart;
    const splitPayRes = await orderPayPost(
      lanReq(`/api/orders/${delOrder.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          payments: [
            { method: "Cash", amount: cashPart, tendered: cashPart },
            { method: "Card", amount: cardPart },
          ],
        },
      }),
      { params: Promise.resolve({ id: delOrder.id }) },
    );
    expect(splitPayRes.status).toBe(200);
    const splitPayBody = (await splitPayRes.json()) as {
      data: {
        order: { status: string; total: number };
        payments: Array<{ method: string; amount: number }>;
      };
    };
    expect(splitPayBody.data.order.status).toBe("closed");
    expect(splitPayBody.data.payments.map((p) => ({ method: p.method, amount: p.amount }))).toEqual([
      { method: "Cash", amount: cashPart },
      { method: "Card", amount: cardPart },
    ]);
  });

  it("4. Delivery & Rider COD: zones CRUD, dispatch transitions + failed reason, rider scope guard, COD settlement variance into cashDrawerMoves matching expectedCash rupee-for-rupee, and idempotent replay", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const riderCookie = await loginAs("S-09", "7777");
    const db = getDb();
    const shiftId = await openBranchShift(managerCookie, 5000);

    // Zones CRUD
    const createZone = await deliveryZonesPost(
      lanReq("/api/delivery/zones", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Gulberg", fee: 150, minOrder: 400, etaMins: 25 },
      }),
      {},
    );
    expect(createZone.status).toBe(201);
    const zoneId = ((await createZone.json()) as { data: { zone: { id: string } } }).data.zone.id;

    const listZones = await deliveryZonesGet(
      lanReq("/api/delivery/zones", { cookie: managerCookie }),
      {},
    );
    expect(
      ((await listZones.json()) as { data: { zones: Array<{ id: string }> } }).data.zones.some(
        (z) => z.id === zoneId,
      ),
    ).toBe(true);

    const patchZone = await deliveryZonePatch(
      lanReq(`/api/delivery/zones/${zoneId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { fee: 180 },
      }),
      { params: Promise.resolve({ id: zoneId }) },
    );
    expect(patchZone.status).toBe(200);
    expect(((await patchZone.json()) as { data: { zone: { fee: number } } }).data.zone.fee).toBe(180);

    const delZoneRes = await deliveryZoneDelete(
      lanReq(`/api/delivery/zones/${zoneId}`, { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: zoneId }) },
    );
    expect(delZoneRes.status).toBe(200);

    // Create two COD delivery orders
    const mkDelivery = async (menuItemId: string, variantId?: string) => {
      const r = await ordersPost(
        lanReq("/api/orders", {
          method: "POST",
          cookie: managerCookie,
          idempotencyKey: newId(),
          body: {
            serviceType: "delivery",
            payWhen: "after",
            deliveryPhone: "03005556677",
            deliveryAddress: "Model Town",
            lines: [{ menuItemId, variantId, qty: 1 }],
          },
        }),
        {},
      );
      expect(r.status).toBe(201);
      return ((await r.json()) as { data: { order: { id: string; total: number } } }).data.order;
    };
    const codOrder1 = await mkDelivery("pulao");
    const codOrder2 = await mkDelivery("daal");

    // Rider cannot self-assign orders (rider-only scope guard)
    const riderAssignBlocked = await deliveryDispatchPost(
      lanReq(`/api/delivery/orders/${codOrder1.id}/dispatch`, {
        method: "POST",
        cookie: riderCookie,
        body: { status: "assigned", riderId: "S-09" },
      }),
      { params: Promise.resolve({ id: codOrder1.id }) },
    );
    expect(riderAssignBlocked.status).toBe(403);

    // Failed requires reason
    const failNoReason = await deliveryDispatchPost(
      lanReq(`/api/delivery/orders/${codOrder2.id}/dispatch`, {
        method: "POST",
        cookie: managerCookie,
        body: { status: "failed" },
      }),
      { params: Promise.resolve({ id: codOrder2.id }) },
    );
    expect(failNoReason.status).toBe(400);

    // Manager assigns codOrder1 to rider S-09; rider advances out_for_delivery -> delivered
    expect(
      (
        await deliveryDispatchPost(
          lanReq(`/api/delivery/orders/${codOrder1.id}/dispatch`, {
            method: "POST",
            cookie: managerCookie,
            body: { status: "assigned", riderId: "S-09" },
          }),
          { params: Promise.resolve({ id: codOrder1.id }) },
        )
      ).status,
    ).toBe(200);

    // Rider blocked from mutating unassigned codOrder2
    const riderOtherBlocked = await deliveryDispatchPost(
      lanReq(`/api/delivery/orders/${codOrder2.id}/dispatch`, {
        method: "POST",
        cookie: riderCookie,
        body: { status: "out_for_delivery" },
      }),
      { params: Promise.resolve({ id: codOrder2.id }) },
    );
    expect(riderOtherBlocked.status).toBe(403);

    expect(
      (
        await deliveryDispatchPost(
          lanReq(`/api/delivery/orders/${codOrder1.id}/dispatch`, {
            method: "POST",
            cookie: riderCookie,
            body: { status: "out_for_delivery" },
          }),
          { params: Promise.resolve({ id: codOrder1.id }) },
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await deliveryDispatchPost(
          lanReq(`/api/delivery/orders/${codOrder1.id}/dispatch`, {
            method: "POST",
            cookie: riderCookie,
            body: { status: "delivered", codCollected: codOrder1.total },
          }),
          { params: Promise.resolve({ id: codOrder1.id }) },
        )
      ).status,
    ).toBe(200);

    // Failed with reason works on codOrder2
    expect(
      (
        await deliveryDispatchPost(
          lanReq(`/api/delivery/orders/${codOrder2.id}/dispatch`, {
            method: "POST",
            cookie: managerCookie,
            body: { status: "failed", reason: "Customer phone switched off" },
          }),
          { params: Promise.resolve({ id: codOrder2.id }) },
        )
      ).status,
    ).toBe(200);

    // Check reconciliation summary before settle
    const summaryBefore = await deliveryReconcileGet(
      lanReq("/api/delivery/reconciliation", { cookie: managerCookie }),
      {},
    );
    expect(summaryBefore.status).toBe(200);

    // Shortage settlement: rider submits Rs 150 short -> cash_out move created so expectedCash matches actual cash submitted
    const shortage = 150;
    const submittedShort = codOrder1.total - shortage;
    const idemKey1 = newId();
    const settle1 = await deliveryReconcilePost(
      lanReq("/api/delivery/reconciliation", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: idemKey1,
        body: { riderId: "S-09", submittedCash: submittedShort, note: "Short Rs 150" },
      }),
      {},
    );
    expect(settle1.status).toBe(201);
    const settle1Body = (await settle1.json()) as {
      data: {
        settlement: { id: string; expectedCash: number; submittedCash: number; variance: number; cashDrawerMoveId: string | null };
      };
    };
    expect(settle1Body.data.settlement.variance).toBe(-shortage);
    expect(settle1Body.data.settlement.cashDrawerMoveId).toBeTruthy();

    const shortMove = db
      .select()
      .from(cashDrawerMoves)
      .where(eq(cashDrawerMoves.id, settle1Body.data.settlement.cashDrawerMoveId!))
      .get()!;
    expect(shortMove.kind).toBe("cash_out");
    expect(shortMove.amount).toBe(shortage);

    // Idempotent replay with same key returns same settlement without duplicate rows
    const replay1 = await deliveryReconcilePost(
      lanReq("/api/delivery/reconciliation", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: idemKey1,
        body: { riderId: "S-09", submittedCash: submittedShort, note: "Short Rs 150" },
      }),
      {},
    );
    expect(replay1.headers.get("X-Idempotent-Replay")).toBe("true");
    expect(db.select().from(riderSettlements).all()).toHaveLength(1);

    const reportAfterShort = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    expect(reportAfterShort.expectedCash).toBe(5000 + submittedShort);

    // Excess settlement on a third delivered COD order -> cash_in move matches rupee-for-rupee
    const codOrder3 = await mkDelivery("chk-biryani", "single");
    await deliveryDispatchPost(
      lanReq(`/api/delivery/orders/${codOrder3.id}/dispatch`, {
        method: "POST",
        cookie: managerCookie,
        body: { status: "assigned", riderId: "S-09" },
      }),
      { params: Promise.resolve({ id: codOrder3.id }) },
    );
    await deliveryDispatchPost(
      lanReq(`/api/delivery/orders/${codOrder3.id}/dispatch`, {
        method: "POST",
        cookie: managerCookie,
        body: { status: "delivered", codCollected: codOrder3.total },
      }),
      { params: Promise.resolve({ id: codOrder3.id }) },
    );

    const excess = 50;
    const submittedExcess = codOrder3.total + excess;
    const settle2 = await deliveryReconcilePost(
      lanReq("/api/delivery/reconciliation", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { riderId: "S-09", submittedCash: submittedExcess, note: "Excess Rs 50" },
      }),
      {},
    );
    expect(settle2.status).toBe(201);
    const settle2Body = (await settle2.json()) as {
      data: { settlement: { variance: number; cashDrawerMoveId: string | null } };
    };
    expect(settle2Body.data.settlement.variance).toBe(excess);
    const excessMove = db
      .select()
      .from(cashDrawerMoves)
      .where(eq(cashDrawerMoves.id, settle2Body.data.settlement.cashDrawerMoveId!))
      .get()!;
    expect(excessMove.kind).toBe("cash_in");
    expect(excessMove.amount).toBe(excess);

    const reportAfterExcess = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    expect(reportAfterExcess.expectedCash).toBe(5000 + submittedShort + submittedExcess);
  });

  it("5. Staff Ops: weekly roster upsert + copy-week skips clocked/leave rows, leave create/cancel, manager-only audited punch correction, advance cash_out, and pay run create + mark paid (sal expense + repaid advances)", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const db = getDb();
    const shiftId = await openBranchShift(managerCookie, 10_000);

    // Week 1 & Week 2 Mondays
    const w1Mon = "2026-11-02";
    const w1Tue = "2026-11-03";
    const w2Mon = "2026-11-09";
    const w2Tue = "2026-11-10";

    // Upsert Week 1 roster for S-03 (Mon 09:00-17:00, Tue 09:00-17:00)
    expect(
      (
        await staffRosterPut(
          lanReq("/api/staff/roster", {
            method: "PUT",
            cookie: managerCookie,
            body: { memberId: "S-03", businessDate: w1Mon, startTime: "09:00", endTime: "17:00" },
          }),
          {},
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await staffRosterPut(
          lanReq("/api/staff/roster", {
            method: "PUT",
            cookie: managerCookie,
            body: { memberId: "S-03", businessDate: w1Tue, startTime: "09:00", endTime: "17:00" },
          }),
          {},
        )
      ).status,
    ).toBe(200);

    // Leave on w2Mon (sets status='leave')
    const leaveRes = await staffLeavesPost(
      lanReq("/api/staff/leaves", {
        method: "POST",
        cookie: managerCookie,
        body: { memberId: "S-03", kind: "casual", fromDate: w2Mon, toDate: w2Mon, reason: "Family event" },
      }),
      {},
    );
    expect(leaveRes.status).toBe(201);
    const leaveId = ((await leaveRes.json()) as { data: { leave: { id: string } } }).data.leave.id;
    expect(
      db
        .select()
        .from(attendancePunches)
        .where(and(eq(attendancePunches.memberId, "S-03"), eq(attendancePunches.businessDate, w2Mon)))
        .get()?.status,
    ).toBe("leave");

    // Manager-only audited punch correction on w2Tue (waiter blocked 403)
    const clockInMs = Date.parse(`${w2Tue}T09:00:00+05:00`);
    const clockOutMs = Date.parse(`${w2Tue}T19:00:00+05:00`); // 10 hours => regular + OT
    const waiterPunchBlocked = await staffPunchPost(
      lanReq("/api/staff/S-03/punches", {
        method: "POST",
        cookie: waiterCookie,
        body: { businessDate: w2Tue, clockIn: clockInMs, clockOut: clockOutMs, breakMins: 0, reason: "Self edit" },
      }),
      { params: Promise.resolve({ id: "S-03" }) },
    );
    expect(waiterPunchBlocked.status).toBe(403);

    const punchEditRes = await staffPunchPost(
      lanReq("/api/staff/S-03/punches", {
        method: "POST",
        cookie: managerCookie,
        body: { businessDate: w2Tue, clockIn: clockInMs, clockOut: clockOutMs, breakMins: 0, reason: "Biometric missed punch" },
      }),
      { params: Promise.resolve({ id: "S-03" }) },
    );
    expect(punchEditRes.status).toBe(200);
    const punchEdits = db
      .select()
      .from(attendancePunchEdits)
      .where(eq(attendancePunchEdits.memberId, "S-03"))
      .all();
    expect(punchEdits).toHaveLength(1);
    expect(punchEdits[0]?.reason).toBe("Biometric missed punch");

    // Copy week w1 -> w2 preserves leave row (w2Mon) and clocked row (w2Tue)
    const copyRes = await staffRosterCopyWeekPost(
      lanReq("/api/staff/roster/copy-week", {
        method: "POST",
        cookie: managerCookie,
        body: { targetWeekStart: w2Mon },
      }),
      {},
    );
    expect(copyRes.status).toBe(200);
    const copyData = (await copyRes.json()) as { data: { skipped: number } };
    expect(copyData.data.skipped).toBeGreaterThanOrEqual(2);
    expect(
      db
        .select()
        .from(attendancePunches)
        .where(and(eq(attendancePunches.memberId, "S-03"), eq(attendancePunches.businessDate, w2Mon)))
        .get()?.status,
    ).toBe("leave");
    expect(
      db
        .select()
        .from(attendancePunches)
        .where(and(eq(attendancePunches.memberId, "S-03"), eq(attendancePunches.businessDate, w2Tue)))
        .get()?.clockIn,
    ).toBe(clockInMs);

    // Cancel leave restores/removes leave status
    const cancelLeaveRes = await staffLeaveByIdDelete(
      lanReq(`/api/staff/leaves/${leaveId}`, { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: leaveId }) },
    );
    expect(cancelLeaveRes.status).toBe(200);
    const w2MonAfterCancel = db
      .select()
      .from(attendancePunches)
      .where(and(eq(attendancePunches.memberId, "S-03"), eq(attendancePunches.businessDate, w2Mon)))
      .get();
    expect(w2MonAfterCancel?.status ?? null).not.toBe("leave");

    // Roster GET returns week schedule
    const rosterRes = await staffRosterGet(
      lanReq(`/api/staff/roster?weekStart=${w1Mon}`, { cookie: managerCookie }),
      {},
    );
    expect(rosterRes.status).toBe(200);

    // Issue drawer advance -> creates cash_out drawer move
    const advRes = await staffAdvancesPost(
      lanReq("/api/staff/advances", {
        method: "POST",
        cookie: managerCookie,
        body: { memberId: "S-03", amount: 500, payMethod: "drawer", reason: "Mid-month need" },
      }),
      {},
    );
    expect(advRes.status).toBe(201);
    const advBody = (await advRes.json()) as {
      data: { advance: { id: string; status: string }; cashDrawerMoveId: string | null };
    };
    expect(advBody.data.cashDrawerMoveId).toBeTruthy();
    const advMove = db
      .select()
      .from(cashDrawerMoves)
      .where(and(eq(cashDrawerMoves.id, advBody.data.cashDrawerMoveId!), eq(cashDrawerMoves.shiftId, shiftId)))
      .get()!;
    expect(advMove.kind).toBe("cash_out");
    expect(advMove.amount).toBe(500);

    // Create pay run covering w2Tue (hours + OT - advance)
    const runRes = await staffPayRunsPost(
      lanReq("/api/staff/pay-runs", {
        method: "POST",
        cookie: managerCookie,
        body: { fromDate: w2Mon, toDate: w2Tue, notes: "Test payroll" },
      }),
      {},
    );
    expect(runRes.status).toBe(201);
    const run = ((await runRes.json()) as {
      data: {
        run: {
          id: string;
          status: string;
          advancesTotal: number;
          grossTotal: number;
          netTotal: number;
          items: Array<{ memberId: string; regularMins: number; overtimeMins: number; advanceDeduction: number; grossPay: number; netPay: number }>;
        };
      };
    }).data.run;
    const s03Item = run.items.find((i) => i.memberId === "S-03")!;
    expect(s03Item.regularMins + s03Item.overtimeMins).toBe(600);
    expect(s03Item.advanceDeduction).toBe(Math.min(s03Item.grossPay, 500));
    expect(s03Item.netPay).toBe(s03Item.grossPay - s03Item.advanceDeduction);

    // Mark pay run paid -> creates 'sal' expense & marks advance repaid
    const payRunRes = await staffPayRunPayPost(
      lanReq(`/api/staff/pay-runs/${run.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        body: { payMethod: "bank" },
      }),
      { params: Promise.resolve({ id: run.id }) },
    );
    expect(payRunRes.status).toBe(200);
    const payRunBody = (await payRunRes.json()) as {
      data: { run: { status: string }; expenseId: string };
    };
    expect(payRunBody.data.run.status).toBe("paid");
    const salExpense = db.select().from(expenses).where(eq(expenses.id, payRunBody.data.expenseId)).get()!;
    expect(salExpense.category).toBe("sal");
    expect(salExpense.amount).toBe(run.netTotal);

    const updatedAdv = db
      .select()
      .from(staffAdvances)
      .where(eq(staffAdvances.id, advBody.data.advance.id))
      .get()!;
    if (s03Item.advanceDeduction === 500) {
      expect(updatedAdv.status).toBe("repaid");
      expect(updatedAdv.repaidAmount).toBe(500);
    } else {
      expect(updatedAdv.repaidAmount).toBe(s03Item.advanceDeduction);
    }
  });

  it("6. Recipes, Auto-86, Sell-When-Zero, Multi-line PO Partial/Cancel, and Adjustments Totals", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // Pick a seeded menu item with recipe & two stock items
    const anyStock = db
      .select()
      .from(stockItems)
      .where(eq(stockItems.branchId, DEFAULT_BRANCH_ID))
      .all();
    expect(anyStock.length).toBeGreaterThanOrEqual(2);
    const stockA = anyStock[0]!;
    const stockB = anyStock[1]!;

    // PUT /api/menu/items/chk-karahi/recipe with applyCostToDish=true & verify GET
    const putRecipeRes = await menuItemRecipePut(
      lanReq("/api/menu/items/chk-karahi/recipe", {
        method: "PUT",
        cookie: managerCookie,
        body: {
          variantId: null,
          applyCostToDish: true,
          lines: [{ stockSku: stockA.sku, qtyBasePerUnit: stockA.baseScale }],
        },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );
    expect(putRecipeRes.status).toBe(200);
    const putRecipeData = (await putRecipeRes.json()) as {
      data: { costApplied: boolean; totalRecipeCost: number; lines: Array<{ stockSku: string }> };
    };
    expect(putRecipeData.data.costApplied).toBe(true);
    expect(db.select().from(menuItems).where(eq(menuItems.id, "chk-karahi")).get()?.costPrice).toBe(
      stockA.unitCost,
    );

    const getRecipeRes = await menuItemRecipeGet(
      lanReq("/api/menu/items/chk-karahi/recipe", { cookie: managerCookie }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );
    expect(getRecipeRes.status).toBe(200);
    expect(
      ((await getRecipeRes.json()) as { data: { lines: Array<{ stockSku: string }> } }).data.lines.some(
        (l) => l.stockSku === stockA.sku,
      ),
    ).toBe(true);

    // Clear variant-specific recipes on chk-karahi so base recipe drives stock check cleanly
    await menuItemRecipePut(
      lanReq("/api/menu/items/chk-karahi/recipe", {
        method: "PUT",
        cookie: managerCookie,
        body: { variantId: "half", lines: [] },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );
    await menuItemRecipePut(
      lanReq("/api/menu/items/chk-karahi/recipe", {
        method: "PUT",
        cookie: managerCookie,
        body: { variantId: "full", lines: [] },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );

    // Enable auto86 + sellWhenOut=false, drop stockA to 0 via count_adjust -> marks chk-karahi soldOut=1 + notification
    await patchSettings(managerCookie, {
      prefs: { trackStock: true, auto86: true, sellWhenOut: false },
    });
    const zeroRes = await stockAdjustPost(
      lanReq(`/api/stock/${stockA.id}/adjust`, {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "count_adjust", countedOnHandBase: 0, reason: "Out of stock" },
      }),
      { params: Promise.resolve({ id: stockA.id }) },
    );
    expect(zeroRes.status).toBe(200);
    expect(db.select().from(menuItems).where(eq(menuItems.id, "chk-karahi")).get()?.soldOut).toBe(1);
    const auto86Notif = db
      .select()
      .from(notifications)
      .where(and(eq(notifications.branchId, DEFAULT_BRANCH_ID), eq(notifications.kind, "menu_auto_86")))
      .all();
    expect(auto86Notif.length).toBeGreaterThanOrEqual(1);

    // Auto-86 also blocks via soldOut=1 (ITEM_SOLD_OUT); clear soldOut while stockA stays 0 so sellWhenOut=false blocks with 409 INSUFFICIENT_STOCK
    const auto86Order = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      {},
    );
    expect(auto86Order.status).toBe(409);
    expect(((await auto86Order.json()) as { error: { code: string } }).error.code).toBe(
      "ITEM_SOLD_OUT",
    );
    db.update(menuItems).set({ soldOut: 0 }).where(eq(menuItems.id, "chk-karahi")).run();
    const blockedOrder = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      {},
    );
    expect(blockedOrder.status).toBe(409);
    expect(((await blockedOrder.json()) as { error: { code: string } }).error.code).toBe(
      "INSUFFICIENT_STOCK",
    );

    // Multi-line PO: ordered -> partial -> received; cancel blocked once partial (409)
    const supplierId = stockA.supplierId!;
    const poRes = await purchaseOrdersPost(
      lanReq("/api/purchase-orders", {
        method: "POST",
        cookie: managerCookie,
        body: {
          supplierId,
          status: "ordered",
          lines: [
            { stockItemId: stockA.id, qtyBase: stockA.baseScale * 2, unitCost: stockA.unitCost },
            { stockItemId: stockB.id, qtyBase: stockB.baseScale * 2, unitCost: stockB.unitCost },
          ],
        },
      }),
      {},
    );
    expect(poRes.status).toBe(201);
    const poId = ((await poRes.json()) as { data: { purchaseOrder: { id: string } } }).data
      .purchaseOrder.id;

    // Receive stockA fully, stockB 0 -> status='partial'
    const partialRes = await purchaseOrderReceivePost(
      lanReq(`/api/purchase-orders/${poId}/receive`, {
        method: "POST",
        cookie: managerCookie,
        body: {
          lines: [
            { stockItemId: stockA.id, receivedQtyBase: stockA.baseScale * 2 },
            { stockItemId: stockB.id, receivedQtyBase: 0 },
          ],
        },
      }),
      { params: Promise.resolve({ id: poId }) },
    );
    expect(partialRes.status).toBe(200);
    expect(
      ((await partialRes.json()) as { data: { purchaseOrder: { status: string } } }).data
        .purchaseOrder.status,
    ).toBe("partial");

    // Cancel rejected with 409 PO_CANNOT_CANCEL once partial
    const cancelBlocked = await purchaseOrderCancelPost(
      lanReq(`/api/purchase-orders/${poId}/cancel`, {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Too late" },
      }),
      { params: Promise.resolve({ id: poId }) },
    );
    expect(cancelBlocked.status).toBe(409);
    expect(((await cancelBlocked.json()) as { error: { code: string } }).error.code).toBe(
      "PO_CANNOT_CANCEL",
    );

    // Receive remaining stockB -> status='received'
    const finalReceive = await purchaseOrderReceivePost(
      lanReq(`/api/purchase-orders/${poId}/receive`, {
        method: "POST",
        cookie: managerCookie,
        body: {
          lines: [{ stockItemId: stockB.id, receivedQtyBase: stockB.baseScale * 2 }],
        },
      }),
      { params: Promise.resolve({ id: poId }) },
    );
    expect(finalReceive.status).toBe(200);
    expect(
      ((await finalReceive.json()) as { data: { purchaseOrder: { status: string } } }).data
        .purchaseOrder.status,
    ).toBe("received");

    // Fresh ordered PO can be cancelled cleanly
    const po2Res = await purchaseOrdersPost(
      lanReq("/api/purchase-orders", {
        method: "POST",
        cookie: managerCookie,
        body: {
          supplierId,
          status: "ordered",
          lines: [{ stockItemId: stockA.id, qtyBase: stockA.baseScale }],
        },
      }),
      {},
    );
    const po2Id = ((await po2Res.json()) as { data: { purchaseOrder: { id: string } } }).data
      .purchaseOrder.id;
    const cancelOk = await purchaseOrderCancelPost(
      lanReq(`/api/purchase-orders/${po2Id}/cancel`, {
        method: "POST",
        cookie: managerCookie,
        body: { reason: "Ordered by mistake" },
      }),
      { params: Promise.resolve({ id: po2Id }) },
    );
    expect(cancelOk.status).toBe(200);
    expect(
      ((await cancelOk.json()) as { data: { purchaseOrder: { status: string } } }).data
        .purchaseOrder.status,
    ).toBe("cancelled");

    // Waste adjustment + GET /api/stock/adjustments totals check
    await stockAdjustPost(
      lanReq(`/api/stock/${stockA.id}/adjust`, {
        method: "POST",
        cookie: managerCookie,
        body: { kind: "waste", qtyBase: stockA.baseScale, reason: "Spoiled" },
      }),
      { params: Promise.resolve({ id: stockA.id }) },
    );
    const adjRes = await stockAdjustmentsGet(
      lanReq("/api/stock/adjustments", { cookie: managerCookie }),
      {},
    );
    expect(adjRes.status).toBe(200);
    const adjData = (await adjRes.json()) as {
      data: {
        summary: {
          wasteCount: number;
          totalWasteValue: number;
          purchaseCount: number;
          countAdjustCount: number;
        };
      };
    };
    expect(adjData.data.summary.wasteCount).toBeGreaterThanOrEqual(1);
    expect(adjData.data.summary.totalWasteValue).toBeGreaterThanOrEqual(stockA.unitCost);
    expect(adjData.data.summary.purchaseCount).toBeGreaterThanOrEqual(2);
    expect(adjData.data.summary.countAdjustCount).toBeGreaterThanOrEqual(1);
  });

  it("7. Customers/Loyalty & Reservation Deposits: GET/PATCH customer, loyalty min 50/cap %/earn/refund reversal, and Cash reservation deposit entering expectedCash & auto-applying depositCreditAmount", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();
    const shiftId = await openBranchShift(managerCookie, 5000);

    // Enable loyalty (rate: 1 pt per Rs 10, maxRedeemPct: 20%)
    await patchSettings(managerCookie, {
      prefs: { loyalty: true, loyaltyRate: 10, loyaltyMaxRedeemPct: 20 },
    });

    // Create customer, PATCH metadata, seed 200 loyalty points
    const custRes = await customersPost(
      lanReq("/api/customers", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Hina Tariq", phone: "03009998877", area: "DHA" },
      }),
      {},
    );
    expect(custRes.status).toBe(201);
    const custId = ((await custRes.json()) as { data: { customer: { id: string } } }).data.customer
      .id;

    const patchCust = await customerPatch(
      lanReq(`/api/customers/${custId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { address: "House 12-B", notes: "VIP" },
      }),
      { params: Promise.resolve({ id: custId }) },
    );
    expect(patchCust.status).toBe(200);
    expect(
      ((await patchCust.json()) as { data: { customer: { address: string; notes: string } } }).data
        .customer,
    ).toMatchObject({ address: "House 12-B", notes: "VIP" });

    db.update(customers).set({ loyaltyPoints: 300 }).where(eq(customers.id, custId)).run();

    // Order subtotal = 1100 => max redeemable = 220 pts (20%)
    const ordRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          customerId: custId,
          lines: [{ menuItemId: "pulao", qty: 1 }],
        },
      }),
      {},
    );
    expect(ordRes.status).toBe(201);
    const ord = ((await ordRes.json()) as { data: { order: { id: string; total: number } } }).data
      .order;

    // Below min 50 -> 400 LOYALTY_MIN_REDEEM
    const belowMinRedeem = await orderPayPost(
      lanReq(`/api/orders/${ord.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", tendered: 2000, redeemPoints: 40 },
      }),
      { params: Promise.resolve({ id: ord.id }) },
    );
    expect(belowMinRedeem.status).toBe(400);
    expect(((await belowMinRedeem.json()) as { error: { code: string } }).error.code).toBe(
      "LOYALTY_MIN_REDEEM",
    );

    // Above cap (20% of 1000 = 200) -> 400 LOYALTY_REDEEM_CAP_EXCEEDED
    const overCapRedeem = await orderPayPost(
      lanReq(`/api/orders/${ord.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { method: "Cash", tendered: 2000, redeemPoints: 250 },
      }),
      { params: Promise.resolve({ id: ord.id }) },
    );
    expect(overCapRedeem.status).toBe(400);
    expect(((await overCapRedeem.json()) as { error: { code: string } }).error.code).toBe(
      "LOYALTY_REDEEM_CAP_EXCEEDED",
    );

    // Valid redeem 100 pts -> earns 100 pts (floor(1000/10)=100) or rate-based; verify balance delta matches ledger
    const payOk = await orderPayPost(
      lanReq(`/api/orders/${ord.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { method: "Card", redeemPoints: 100 },
      }),
      { params: Promise.resolve({ id: ord.id }) },
    );
    expect(payOk.status).toBe(200);
    const payOkBody = (await payOk.json()) as {
      data: { order: { total: number }; payments: Array<{ amount: number }> };
    };
    const cardPaid = payOkBody.data.payments[0]!.amount;
    // Card recalculates tax at card rate (lower than cash), so charged = card-tax total - 100 pts redeemed
    expect(cardPaid).toBe(payOkBody.data.order.total - 100);

    const txRowsAfterPay = db
      .select()
      .from(loyaltyTransactions)
      .where(and(eq(loyaltyTransactions.customerId, custId), eq(loyaltyTransactions.orderId, ord.id)))
      .all();
    const earnRow = txRowsAfterPay.find((t) => t.kind === "earn")!;
    const redeemRow = txRowsAfterPay.find((t) => t.kind === "redeem")!;
    expect(redeemRow.pointsDelta).toBe(-100);
    expect(earnRow.pointsDelta).toBeGreaterThan(0);

    const balAfterPay = db.select().from(customers).where(eq(customers.id, custId)).get()!
      .loyaltyPoints;
    expect(balAfterPay).toBe(300 - 100 + earnRow.pointsDelta);

    // Partial refund (50%) proportionally reverses earned loyalty points
    const refundAmt = Math.floor(cardPaid / 2);
    const refundRes = await billRefundPost(
      lanReq(`/api/bills/${ord.id}/refund`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { amount: refundAmt, method: "Card", reason: "Half order issue" },
      }),
      { params: Promise.resolve({ id: ord.id }) },
    );
    expect(refundRes.status).toBe(200);

    const revRow = db
      .select()
      .from(loyaltyTransactions)
      .where(
        and(
          eq(loyaltyTransactions.customerId, custId),
          eq(loyaltyTransactions.orderId, ord.id),
          eq(loyaltyTransactions.kind, "refund_reverse"),
        ),
      )
      .get()!;
    expect(revRow.pointsDelta).toBeLessThan(0);
    expect(
      db.select().from(customers).where(eq(customers.id, custId)).get()?.loyaltyPoints,
    ).toBe(balAfterPay + revRow.pointsDelta);

    // GET /api/customers/[id] exposes loyaltyTransactions
    const custDetail = await customerDetailGet(
      lanReq(`/api/customers/${custId}`, { cookie: managerCookie }),
      { params: Promise.resolve({ id: custId }) },
    );
    expect(custDetail.status).toBe(200);
    expect(
      ((await custDetail.json()) as { data: { loyaltyTransactions: unknown[] } }).data
        .loyaltyTransactions.length,
    ).toBeGreaterThanOrEqual(3);

    // Reservation Cash deposit enters buildShiftReport.expectedCash & auto-applies depositCreditAmount on bill pay
    const startsAt = Date.now() + 3_600_000;
    const resvCreate = await reservationsPost(
      lanReq("/api/reservations", {
        method: "POST",
        cookie: managerCookie,
        body: {
          tableNo: "T6",
          customerName: "Tariq Mehmood",
          phone: "03001231234",
          guests: 4,
          startsAt,
          endsAt: startsAt + 7_200_000,
        },
      }),
      {},
    );
    expect(resvCreate.status).toBe(201);
    const resvId = ((await resvCreate.json()) as { data: { id: string } }).data.id;

    const depRes = await reservationDepositPost(
      lanReq(`/api/reservations/${resvId}/deposit`, {
        method: "POST",
        cookie: managerCookie,
        body: { amount: 400, method: "Cash" },
      }),
      { params: Promise.resolve({ id: resvId }) },
    );
    expect(depRes.status).toBe(200);

    const shiftAfterDep = buildShiftReport(db, DEFAULT_BRANCH_ID, shiftId);
    expect(shiftAfterDep.cashDeposits).toBe(400);
    expect(shiftAfterDep.expectedCash).toBe(5400);

    // Create dine-in order on T6 & mark reservation arrived -> deposit auto-applies on pay
    const t6OrdRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T6",
          guests: 4,
          lines: [{ menuItemId: "chk-karahi", variantId: "full", qty: 1 }],
        },
      }),
      {},
    );
    expect(t6OrdRes.status).toBe(201);
    const t6Ord = ((await t6OrdRes.json()) as { data: { order: { id: string; total: number } } })
      .data.order;
    db.update(reservations).set({ status: "arrived" }).where(eq(reservations.id, resvId)).run();

    const payT6 = await orderPayPost(
      lanReq(`/api/orders/${t6Ord.id}/pay`, {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: { method: "Card" },
      }),
      { params: Promise.resolve({ id: t6Ord.id }) },
    );
    expect(payT6.status).toBe(200);
    const payT6Body = (await payT6.json()) as {
      data: { order: { total: number; depositCreditAmount: number }; payments: Array<{ amount: number }> };
    };
    expect(payT6Body.data.order.depositCreditAmount).toBe(400);
    expect(payT6Body.data.payments[0]!.amount).toBe(payT6Body.data.order.total - 400);
    expect(
      db.select().from(reservations).where(eq(reservations.id, resvId)).get()?.depositAppliedOrderId,
    ).toBe(t6Ord.id);
  });

  it("8. Backup Restore & Per-User Notifications: restore rejects wrong PIN / wrong confirmText / corrupt .db, succeeds on valid snapshot creating pre-restore backup, and notifications persist per-user read/dismiss for non-managers", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const cashierCookie = await loginAs("S-05", "2222");
    const db = getDb();

    // Seed a marker customer before snapshot, then mutate after snapshot
    const markerBefore = await customersPost(
      lanReq("/api/customers", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Snapshot Customer", phone: "03110001122" },
      }),
      {},
    );
    expect(markerBefore.status).toBe(201);

    const snapshot = await createVerifiedBackup(getSqlite(), {
      backupDir,
      reason: "test-baseline",
    });

    // Wrong confirmText -> 400 CONFIRM_TEXT_INVALID
    const badConfirm = await systemRestorePost(
      lanReq("/api/system/restore", {
        method: "POST",
        cookie: managerCookie,
        body: { filename: snapshot.filename, managerPin: "1234", confirmText: "NOPE" },
      }),
      {},
    );
    expect(badConfirm.status).toBe(400);
    expect(((await badConfirm.json()) as { error: { code: string } }).error.code).toBe(
      "CONFIRM_TEXT_INVALID",
    );

    // Wrong PIN -> 403 MANAGER_PIN_INVALID
    const badPin = await systemRestorePost(
      lanReq("/api/system/restore", {
        method: "POST",
        cookie: managerCookie,
        body: { filename: snapshot.filename, managerPin: "9999", confirmText: "RESTORE" },
      }),
      {},
    );
    expect(badPin.status).toBe(403);
    expect(((await badPin.json()) as { error: { code: string } }).error.code).toBe(
      "MANAGER_PIN_INVALID",
    );

    // Corrupt uploaded .db -> 400 INVALID_BACKUP
    const corruptFd = new FormData();
    corruptFd.append("managerPin", "1234");
    corruptFd.append("confirmText", "RESTORE");
    corruptFd.append(
      "file",
      new File([Buffer.from("not a sqlite file")], "corrupt.db", {
        type: "application/octet-stream",
      }),
    );
    const badFile = await systemRestorePost(
      multipartReq("/api/system/restore", corruptFd, managerCookie),
      {},
    );
    expect(badFile.status).toBe(400);
    expect(((await badFile.json()) as { error: { code: string } }).error.code).toBe(
      "INVALID_BACKUP",
    );

    // Mutate DB after snapshot by inserting an extra customer
    const extraRes = await customersPost(
      lanReq("/api/customers", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "After Snapshot Only", phone: "03110009999" },
      }),
      {},
    );
    expect(extraRes.status).toBe(201);
    expect(
      db.select().from(customers).where(eq(customers.name, "After Snapshot Only")).get(),
    ).toBeTruthy();

    // Valid restore succeeds, creates pre-restore backup, and restores snapshot state intact
    const restoreOk = await systemRestorePost(
      lanReq("/api/system/restore", {
        method: "POST",
        cookie: managerCookie,
        body: { filename: snapshot.filename, managerPin: "1234", confirmText: "RESTORE" },
      }),
      {},
    );
    expect(restoreOk.status).toBe(200);
    const restoreBody = (await restoreOk.json()) as {
      data: { preRestoreBackup: string; integrity: string };
    };
    expect(restoreBody.data.integrity).toBe("ok");
    expect(restoreBody.data.preRestoreBackup).toContain("pre-restore");
    expect(
      listBackupFiles(backupDir).some((f) => f.name === restoreBody.data.preRestoreBackup),
    ).toBe(true);

    const restoredDb = getDb();
    expect(
      restoredDb.select().from(customers).where(eq(customers.name, "Snapshot Customer")).get(),
    ).toBeTruthy();
    expect(
      restoredDb.select().from(customers).where(eq(customers.name, "After Snapshot Only")).get(),
    ).toBeUndefined();

    // Confirm restored snapshot file opens cleanly read-only
    const check = new Database(snapshot.path, { readonly: true });
    expect((check.pragma("integrity_check") as Array<{ integrity_check: string }>)[0]?.integrity_check).toBe("ok");
    check.close();

    // Per-user notifications for non-manager roles (waiter S-03 & cashier S-05)
    const notifId1 = newId();
    const notifId2 = newId();
    restoredDb
      .insert(notifications)
      .values([
        {
          id: notifId1,
          branchId: DEFAULT_BRANCH_ID,
          kind: "system_notice",
          severity: "info",
          title: "Shift briefing",
          body: "Check specials board",
          href: "/orders",
          entityType: "branch",
          entityId: DEFAULT_BRANCH_ID,
          dedupKey: `test:${notifId1}`,
          targetRolesJson: JSON.stringify(["waiter", "cashier"]),
          createdAt: Date.now() - 1000,
        },
        {
          id: notifId2,
          branchId: DEFAULT_BRANCH_ID,
          kind: "system_notice",
          severity: "warn",
          title: "Low ice",
          body: "Refill bar bin",
          href: "/kitchen",
          entityType: "branch",
          entityId: DEFAULT_BRANCH_ID,
          dedupKey: `test:${notifId2}`,
          targetRolesJson: JSON.stringify(["waiter", "cashier"]),
          createdAt: Date.now(),
        },
      ])
      .run();

    // Waiter marks notifId1 read -> waiter unreadCount drops, cashier still sees notifId1 unread
    const waiterListBefore = await notificationsGet(
      lanReq("/api/notifications", { cookie: waiterCookie }),
      {},
    );
    expect(waiterListBefore.status).toBe(200);
    const waiterBeforeData = (await waiterListBefore.json()) as {
      data: { notifications: Array<{ id: string; read: boolean }>; unreadCount: number };
    };
    expect(waiterBeforeData.data.notifications.some((n) => n.id === notifId1)).toBe(true);
    expect(waiterBeforeData.data.notifications.some((n) => n.id === notifId2)).toBe(true);

    expect(
      (
        await notificationReadPost(
          lanReq(`/api/notifications/${notifId1}/read`, { method: "POST", cookie: waiterCookie }),
          { params: Promise.resolve({ id: notifId1 }) },
        )
      ).status,
    ).toBe(200);

    const readRow = restoredDb
      .select()
      .from(notificationReads)
      .where(
        and(eq(notificationReads.notificationId, notifId1), eq(notificationReads.memberId, "S-03")),
      )
      .get();
    expect(readRow?.readAt).toBeTypeOf("number");
    expect(readRow?.dismissedAt).toBeNull();

    // Waiter clears read -> notifId1 dismissed for waiter only; cashier still sees both unread
    expect(
      (
        await notificationsClearReadPost(
          lanReq("/api/notifications/clear-read", { method: "POST", cookie: waiterCookie }),
          {},
        )
      ).status,
    ).toBe(200);

    const waiterAfterClear = (await (
      await notificationsGet(lanReq("/api/notifications", { cookie: waiterCookie }), {})
    ).json()) as { data: { notifications: Array<{ id: string; read: boolean }> } };
    expect(waiterAfterClear.data.notifications.some((n) => n.id === notifId1)).toBe(false);
    expect(waiterAfterClear.data.notifications.some((n) => n.id === notifId2)).toBe(true);

    const cashierList = (await (
      await notificationsGet(lanReq("/api/notifications", { cookie: cashierCookie }), {})
    ).json()) as { data: { notifications: Array<{ id: string; read: boolean }> } };
    expect(cashierList.data.notifications.find((n) => n.id === notifId1)?.read).toBe(false);
    expect(cashierList.data.notifications.find((n) => n.id === notifId2)?.read).toBe(false);

    // Waiter read-all marks notifId2 read too
    expect(
      (
        await notificationsReadAllPost(
          lanReq("/api/notifications/read-all", { method: "POST", cookie: waiterCookie }),
          {},
        )
      ).status,
    ).toBe(200);
    const waiterAfterAll = (await (
      await notificationsGet(lanReq("/api/notifications", { cookie: waiterCookie }), {})
    ).json()) as { data: { unreadCount: number } };
    expect(waiterAfterAll.data.unreadCount).toBe(0);
  });
});
