import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as billPrintPost } from "@/app/api/bills/[id]/print/route";
import { GET as eventsGet } from "@/app/api/events/route";
import { GET as kitchenTicketsGet } from "@/app/api/kitchen/tickets/route";
import { PATCH as kitchenTicketPatch } from "@/app/api/kitchen/tickets/[id]/route";
import { POST as kitchenTicketPrintPost } from "@/app/api/kitchen/tickets/[id]/print/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { PATCH as orderLinePatch } from "@/app/api/orders/[id]/lines/[lineId]/route";
import { POST as orderPayPost } from "@/app/api/orders/[id]/pay/route";
import { GET as printersGet, POST as printersPost } from "@/app/api/printers/route";
import { DELETE as printerDelete, PATCH as printerPatch } from "@/app/api/printers/[id]/route";
import { POST as printerTestPost } from "@/app/api/printers/[id]/test/route";
import { POST as shiftOpenPost } from "@/app/api/shifts/open/route";
import { newId } from "@/lib/id";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { kitchenTickets, orders } from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";
import { publishPosEvent } from "@/server/events/bus";
import {
  encodeKotEscPos,
  encodeReceiptEscPos,
  encodeTestPageEscPos,
  sendRawToPrinter,
} from "@/server/print/escpos";
import { getBillById } from "@/server/services/bills";
import type { KitchenTicketDto } from "@/server/services/orders";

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
    signal?: AbortSignal;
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
    signal: init.signal,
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

/** Spins up a real loopback TCP server (simulating a LAN ESC/POS :9100 printer) and records every received byte. */
async function startMockTcpPrinter(): Promise<{
  port: number;
  received: Buffer[];
  waitForConnections: (minCount: number, timeoutMs?: number) => Promise<void>;
  close: () => Promise<void>;
}> {
  const received: Buffer[] = [];
  const waiters: Array<() => void> = [];
  const server = net.createServer((socket) => {
    const chunks: Buffer[] = [];
    socket.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    socket.on("end", () => {
      received.push(Buffer.concat(chunks));
      socket.end();
      for (const fn of [...waiters]) fn();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Could not bind loopback TCP printer port");
  }

  return {
    port: addr.port,
    received,
    waitForConnections: (minCount: number, timeoutMs = 2000) =>
      new Promise<void>((resolve, reject) => {
        if (received.length >= minCount) return resolve();
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for ${minCount} TCP print payloads (got ${received.length})`));
        }, timeoutMs);
        const check = () => {
          if (received.length >= minCount) {
            clearTimeout(timer);
            resolve();
          }
        };
        waiters.push(check);
      }),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

/** Allocates and immediately frees an ephemeral port so connecting to it yields deterministic ECONNREFUSED. */
async function getClosedLoopbackPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 59999;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe("SLICE-06 LAN SSE, KDS Station Auth, All-Day, Undo Bump & 58mm/80mm ESC/POS Printing", () => {
  beforeEach(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice06-"));
    process.env.DB_PATH = path.join(tmpDir, "pos.db");
    closeDb();
    resetPinRateLimits();
    const db = getDb();
    await seedAll(db);
  });

  afterEach(() => {
    closeDb();
    resetPinRateLimits();
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("1. Enforces kds_station (distinct from workplace_station): Tandoor cook gets 403 on BBQ ticket and ?station=BBQ is ignored", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const tandoorCookCookie = await loginAs("S-07", "5556"); // role: kitchen, workplaceStation: Tandoor, kdsStation: Tandoor
    const karahiCookCookie = await loginAs("S-01", "5555"); // role: kitchen, workplaceStation: Karahi, kdsStation: Kitchen
    const headChefCookie = await loginAs("S-06", "4444"); // role: kitchen-lead (sees all stations)

    // Create a multi-station order producing Kitchen, BBQ, and Tandoor tickets
    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "dine-in",
          tableNo: "T1",
          guests: 3,
          sendNow: true,
          lines: [
            { menuItemId: "chk-karahi", variantId: "half", qty: 1 }, // Kitchen
            { menuItemId: "malai", qty: 2 }, // BBQ
            { menuItemId: "naan", qty: 4 }, // Tandoor
          ],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const created = (await orderRes.json()) as { data: { tickets: KitchenTicketDto[] } };
    const tandoorTicket = created.data.tickets.find((t) => t.station === "Tandoor")!;
    const bbqTicket = created.data.tickets.find((t) => t.station === "BBQ")!;
    const kitchenTicket = created.data.tickets.find((t) => t.station === "Kitchen")!;
    expect(tandoorTicket).toBeDefined();
    expect(bbqTicket).toBeDefined();
    expect(kitchenTicket).toBeDefined();

    // Tandoor cook attempts to bypass via ?station=BBQ -> server ignores query param and returns ONLY Tandoor
    const tandoorBoardRes = await kitchenTicketsGet(
      lanReq("/api/kitchen/tickets?station=BBQ", { cookie: tandoorCookCookie }),
      {},
    );
    expect(tandoorBoardRes.status).toBe(200);
    const tandoorBoard = (await tandoorBoardRes.json()) as {
      data: { tickets: KitchenTicketDto[]; lockedStation: string | null };
    };
    expect(tandoorBoard.data.lockedStation).toBe("Tandoor");
    expect(tandoorBoard.data.tickets.length).toBe(1);
    expect(tandoorBoard.data.tickets[0]!.station).toBe("Tandoor");

    // Tandoor cook PATCH on BBQ ticket -> 403 STATION_FORBIDDEN
    const forbiddenPatch = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${bbqTicket.id}`, {
        method: "PATCH",
        cookie: tandoorCookCookie,
        body: { status: "preparing" },
      }),
      { params: Promise.resolve({ id: bbqTicket.id }) },
    );
    expect(forbiddenPatch.status).toBe(403);
    const forbiddenPatchJson = (await forbiddenPatch.json()) as { error: { code: string } };
    expect(forbiddenPatchJson.error.code).toBe("STATION_FORBIDDEN");

    // Tandoor cook POST /print on BBQ ticket -> 403 STATION_FORBIDDEN
    const forbiddenPrint = await kitchenTicketPrintPost(
      lanReq(`/api/kitchen/tickets/${bbqTicket.id}/print`, {
        method: "POST",
        cookie: tandoorCookCookie,
        body: {},
      }),
      { params: Promise.resolve({ id: bbqTicket.id }) },
    );
    expect(forbiddenPrint.status).toBe(403);

    // Tandoor cook PATCH on their own Tandoor ticket -> 200 OK
    const ownPatch = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${tandoorTicket.id}`, {
        method: "PATCH",
        cookie: tandoorCookCookie,
        body: { status: "preparing" },
      }),
      { params: Promise.resolve({ id: tandoorTicket.id }) },
    );
    expect(ownPatch.status).toBe(200);

    // S-01 (workplaceStation: "Karahi", kdsStation: "Kitchen") is enforced on "Kitchen", NOT "Karahi"
    const karahiBoardRes = await kitchenTicketsGet(
      lanReq("/api/kitchen/tickets", { cookie: karahiCookCookie }),
      {},
    );
    const karahiBoard = (await karahiBoardRes.json()) as {
      data: { tickets: KitchenTicketDto[]; lockedStation: string | null };
    };
    expect(karahiBoard.data.lockedStation).toBe("Kitchen");
    expect(karahiBoard.data.tickets.map((t) => t.id)).toEqual([kitchenTicket.id]);

    // Head chef (kitchen-lead) sees all 3 stations and can update BBQ ticket
    const headBoardRes = await kitchenTicketsGet(
      lanReq("/api/kitchen/tickets", { cookie: headChefCookie }),
      {},
    );
    const headBoard = (await headBoardRes.json()) as {
      data: { tickets: KitchenTicketDto[]; lockedStation: string | null };
    };
    expect(headBoard.data.lockedStation).toBeNull();
    expect(headBoard.data.tickets.length).toBe(3);

    const headBbqPatch = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${bbqTicket.id}`, {
        method: "PATCH",
        cookie: headChefCookie,
        body: { status: "preparing" },
      }),
      { params: Promise.resolve({ id: bbqTicket.id }) },
    );
    expect(headBbqPatch.status).toBe(200);
  });

  it("2. allDayCounts excludes void_kot tickets, and 30s Undo Bump (undo: true) reverts within 30s and rejects after expiry", async () => {
    const managerCookie = await loginAs("S-02", "1234");

    // Create order with 2x Chicken Karahi and 3x Plain Naan
    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          customerName: "Hassan",
          sendNow: true,
          lines: [
            { menuItemId: "chk-karahi", variantId: "half", qty: 2 },
            { menuItemId: "naan", qty: 3 },
          ],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const orderData = (await orderRes.json()) as {
      data: {
        order: { id: string; lines: Array<{ id: string; name: string }> };
        tickets: KitchenTicketDto[];
      };
    };
    const naanLine = orderData.data.order.lines.find((l) => l.name === "Plain Naan")!;
    const karahiTicket = orderData.data.tickets.find((t) => t.station === "Kitchen")!;

    // Void 1x Plain Naan -> creates a kind: "void_kot" ticket with qty: 1 Plain Naan
    const voidRes = await orderLinePatch(
      lanReq(`/api/orders/${orderData.data.order.id}/lines/${naanLine.id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { qty: 2, reason: "Guest changed mind" },
      }),
      { params: Promise.resolve({ id: orderData.data.order.id, lineId: naanLine.id }) },
    );
    expect(voidRes.status).toBe(200);

    // Fetch KDS board: void_kot exists in active tickets, but allDayCounts MUST exclude void_kot!
    const boardRes = await kitchenTicketsGet(
      lanReq("/api/kitchen/tickets", { cookie: managerCookie }),
      {},
    );
    expect(boardRes.status).toBe(200);
    const board = (await boardRes.json()) as {
      data: {
        tickets: KitchenTicketDto[];
        allDayCounts: Array<{ name: string; station: string; qty: number }>;
      };
    };
    expect(board.data.tickets.some((t) => t.kind === "void_kot")).toBe(true);
    const naanCount = board.data.allDayCounts.find((c) => c.name === "Plain Naan");
    const karahiCount = board.data.allDayCounts.find((c) => c.name === "Chicken Karahi");
    // Original KOT had 3x Plain Naan; void_kot had 1x Plain Naan -> MUST stay 3 (NOT 4!)
    expect(naanCount?.qty).toBe(3);
    expect(karahiCount?.qty).toBe(2);

    // Advance Chicken Karahi ticket: new -> preparing -> ready -> served
    for (const status of ["preparing", "ready", "served"] as const) {
      const step = await kitchenTicketPatch(
        lanReq(`/api/kitchen/tickets/${karahiTicket.id}`, {
          method: "PATCH",
          cookie: managerCookie,
          body: { status },
        }),
        { params: Promise.resolve({ id: karahiTicket.id }) },
      );
      expect(step.status).toBe(200);
    }

    // Immediate undo: true (within 30s) -> reverts served -> ready and clears servedAt
    const undoOk = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${karahiTicket.id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { undo: true },
      }),
      { params: Promise.resolve({ id: karahiTicket.id }) },
    );
    expect(undoOk.status).toBe(200);
    const undone = (await undoOk.json()) as { data: { ticket: KitchenTicketDto } };
    expect(undone.data.ticket.status).toBe("ready");
    expect(undone.data.ticket.servedAt).toBeNull();

    // Mark served again, then backdate served_at by 35 seconds -> undo: true MUST return 409 UNDO_WINDOW_EXPIRED
    await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${karahiTicket.id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "served" },
      }),
      { params: Promise.resolve({ id: karahiTicket.id }) },
    );

    const db = getDb();
    db.update(kitchenTickets)
      .set({ servedAt: Date.now() - 35_000 })
      .where(eq(kitchenTickets.id, karahiTicket.id))
      .run();

    const expiredUndo = await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${karahiTicket.id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { undo: true },
      }),
      { params: Promise.resolve({ id: karahiTicket.id }) },
    );
    expect(expiredUndo.status).toBe(409);
    const expiredJson = (await expiredUndo.json()) as { error: { code: string } };
    expect(expiredJson.error.code).toBe("UNDO_WINDOW_EXPIRED");
  });

  it("3. Encodes 58mm & 80mm ESC/POS receipts, KOTs, Void KOTs & drawer kick and transmits over loopback TCP", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const mockPrinter = await startMockTcpPrinter();

    try {
      // Open shift so we can pay an order and test receipt printing
      const shiftRes = await shiftOpenPost(
        lanReq("/api/shifts/open", {
          method: "POST",
          cookie: managerCookie,
          body: { shiftKind: "day", openingFloat: 10000 },
        }),
        {},
      );
      expect(shiftRes.status).toBe(201);

      // Register both a 58mm Kitchen printer and an 80mm Receipt printer pointing at our loopback TCP listener
      const createKitchenRes = await printersPost(
        lanReq("/api/printers", {
          method: "POST",
          cookie: managerCookie,
          body: {
            name: "Test Kitchen 58mm",
            linkType: "LAN",
            address: `127.0.0.1:${mockPrinter.port}`,
            paperWidth: 58,
            prints: "Kitchen",
            kickDrawer: false,
            enabled: true,
          },
        }),
        {},
      );
      expect(createKitchenRes.status).toBe(201);
      const kitchenPrinter = ((await createKitchenRes.json()) as { data: { printer: { id: string } } }).data
        .printer;

      const createReceiptRes = await printersPost(
        lanReq("/api/printers", {
          method: "POST",
          cookie: managerCookie,
          body: {
            name: "Test Counter 80mm",
            linkType: "LAN",
            address: `127.0.0.1:${mockPrinter.port}`,
            paperWidth: 80,
            prints: "receipt",
            kickDrawer: true,
            enabled: true,
          },
        }),
        {},
      );
      expect(createReceiptRes.status).toBe(201);
      const receiptPrinter = ((await createReceiptRes.json()) as { data: { printer: { id: string } } }).data
        .printer;

      // Verify GET /api/printers lists them, PATCH updates, and Test Print delivers real ESC/POS bytes
      const listRes = await printersGet(lanReq("/api/printers", { cookie: managerCookie }), {});
      expect(listRes.status).toBe(200);

      const test58 = await printerTestPost(
        lanReq(`/api/printers/${kitchenPrinter.id}/test`, { method: "POST", cookie: managerCookie }),
        { params: Promise.resolve({ id: kitchenPrinter.id }) },
      );
      expect(test58.status).toBe(200);
      const test58Json = (await test58.json()) as {
        data: { ok: boolean; paperWidth: number; bytesSent: number };
      };
      expect(test58Json.data.ok).toBe(true);
      expect(test58Json.data.paperWidth).toBe(58);
      expect(test58Json.data.bytesSent).toBeGreaterThan(20);

      // Create & send order -> auto-prints KOT to our 58mm loopback TCP printer
      const orderRes = await ordersPost(
        lanReq("/api/orders", {
          method: "POST",
          cookie: managerCookie,
          idempotencyKey: newId(),
          body: {
            serviceType: "takeaway",
            customerName: "Zain",
            sendNow: true,
            lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
          },
        }),
        {},
      );
      expect(orderRes.status).toBe(201);
      const orderBody = (await orderRes.json()) as {
        data: { order: { id: string }; tickets: KitchenTicketDto[]; printWarnings: string[] };
      };
      expect(orderBody.data.printWarnings).toEqual([]);

      // Pay order -> auto-prints 80mm receipt + drawer kick
      const payRes = await orderPayPost(
        lanReq(`/api/orders/${orderBody.data.order.id}/pay`, {
          method: "POST",
          cookie: managerCookie,
          idempotencyKey: newId(),
          body: { method: "Cash", tendered: 2000 },
        }),
        { params: Promise.resolve({ id: orderBody.data.order.id }) },
      );
      expect(payRes.status).toBe(200);
      const payBody = (await payRes.json()) as { data: { printWarnings: string[] } };
      expect(payBody.data.printWarnings).toEqual([]);

      // Manual POST /api/kitchen/tickets/[id]/print and POST /api/bills/[id]/print
      const manualKot = await kitchenTicketPrintPost(
        lanReq(`/api/kitchen/tickets/${orderBody.data.tickets[0]!.id}/print`, {
          method: "POST",
          cookie: managerCookie,
          body: {},
        }),
        { params: Promise.resolve({ id: orderBody.data.tickets[0]!.id }) },
      );
      expect(manualKot.status).toBe(200);
      expect(((await manualKot.json()) as { data: { ok: boolean } }).data.ok).toBe(true);

      const manualBill = await billPrintPost(
        lanReq(`/api/bills/${orderBody.data.order.id}/print`, {
          method: "POST",
          cookie: managerCookie,
          body: { kickDrawer: true },
        }),
        { params: Promise.resolve({ id: orderBody.data.order.id }) },
      );
      expect(manualBill.status).toBe(200);
      expect(((await manualBill.json()) as { data: { ok: boolean } }).data.ok).toBe(true);

      // Pure encoder checks for BOTH 58mm and 80mm (receipt + KOT + Void KOT + test page)
      const db = getDb();
      const bill = getBillById(db, "gulberg", orderBody.data.order.id);
      const receipt58 = encodeReceiptEscPos(bill, 58, { restaurantName: "Spice Route", kickDrawer: true });
      const receipt80 = encodeReceiptEscPos(bill, 80, { restaurantName: "Spice Route", kickDrawer: true });
      expect(receipt58.length).toBeGreaterThan(50);
      expect(receipt80.length).toBeGreaterThan(50);
      expect(Buffer.from(receipt58).toString("latin1")).toContain("SPICE ROUTE");
      expect(Buffer.from(receipt80).toString("latin1")).toContain("TOTAL");
      // ESC p (0x1b 0x70) cash drawer kick command present
      expect(Buffer.from(receipt80).includes(Buffer.from([0x1b, 0x70]))).toBe(true);

      const kot58 = encodeKotEscPos(orderBody.data.tickets[0]!, 58);
      const voidKot80 = encodeKotEscPos(
        { ...orderBody.data.tickets[0]!, kind: "void_kot", ticketNo: "#1053-x1" },
        80,
      );
      expect(Buffer.from(kot58).toString("latin1")).toContain("CHICKEN KARAHI");
      expect(Buffer.from(voidKot80).toString("latin1")).toContain("VOID / CANCEL KOT");

      const testPage80 = encodeTestPageEscPos("Counter", 80, "Gulberg");
      expect(Buffer.from(testPage80).toString("latin1")).toContain("80mm (48 cols)");

      // Verify PATCH and DELETE printer endpoints
      const patchRes = await printerPatch(
        lanReq(`/api/printers/${receiptPrinter.id}`, {
          method: "PATCH",
          cookie: managerCookie,
          body: { paperWidth: 58 },
        }),
        { params: Promise.resolve({ id: receiptPrinter.id }) },
      );
      expect(patchRes.status).toBe(200);
      expect(((await patchRes.json()) as { data: { printer: { paperWidth: number } } }).data.printer.paperWidth).toBe(
        58,
      );

      const delRes = await printerDelete(
        lanReq(`/api/printers/${receiptPrinter.id}`, { method: "DELETE", cookie: managerCookie }),
        { params: Promise.resolve({ id: receiptPrinter.id }) },
      );
      expect(delRes.status).toBe(200);

      // Confirm all 5 TCP payloads (test + auto KOT + auto receipt + manual KOT + manual receipt) landed on our loopback server
      await mockPrinter.waitForConnections(5);
      expect(mockPrinter.received.length).toBeGreaterThanOrEqual(5);
    } finally {
      await mockPrinter.close();
    }
  });

  it("4. Unreachable printer returns { ok: false, error } cleanly without failing order save", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const closedPort = await getClosedLoopbackPort();

    // Register an enabled LAN Kitchen printer pointing at an unreachable loopback port
    const createRes = await printersPost(
      lanReq("/api/printers", {
        method: "POST",
        cookie: managerCookie,
        body: {
          name: "Offline Kitchen Printer",
          linkType: "LAN",
          address: `127.0.0.1:${closedPort}`,
          paperWidth: 80,
          prints: "Kitchen",
          enabled: true,
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const printer = ((await createRes.json()) as { data: { printer: { id: string } } }).data.printer;

    // Direct transport returns { ok: false, error } cleanly
    const rawResult = await sendRawToPrinter(
      { id: printer.id, name: "Offline Kitchen Printer", linkType: "LAN", address: `127.0.0.1:${closedPort}` },
      encodeTestPageEscPos("Offline Kitchen Printer", 80),
      { timeoutMs: 1000 },
    );
    expect(rawResult.ok).toBe(false);
    expect(rawResult.error).toBeTruthy();

    // POST /api/printers/[id]/test returns HTTP 200 with { ok: false, error }
    const testRes = await printerTestPost(
      lanReq(`/api/printers/${printer.id}/test`, { method: "POST", cookie: managerCookie }),
      { params: Promise.resolve({ id: printer.id }) },
    );
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as { data: { ok: boolean; error?: string } };
    expect(testJson.data.ok).toBe(false);
    expect(testJson.data.error).toBeTruthy();

    // POST /api/orders with sendNow: true MUST STILL succeed (201), persist in SQLite, and surface printWarnings!
    const orderRes = await ordersPost(
      lanReq("/api/orders", {
        method: "POST",
        cookie: managerCookie,
        idempotencyKey: newId(),
        body: {
          serviceType: "takeaway",
          customerName: "Amina",
          sendNow: true,
          lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1 }],
        },
      }),
      {},
    );
    expect(orderRes.status).toBe(201);
    const orderJson = (await orderRes.json()) as {
      data: { order: { id: string }; tickets: KitchenTicketDto[]; printWarnings: string[] };
    };
    expect(orderJson.data.tickets.length).toBe(1);
    expect(orderJson.data.printWarnings.length).toBe(1);
    expect(orderJson.data.printWarnings[0]).toContain("Offline Kitchen Printer");

    // Verify order is genuinely persisted in SQLite
    const db = getDb();
    const persisted = db.select().from(orders).where(eq(orders.id, orderJson.data.order.id)).get();
    expect(persisted).toBeDefined();
  });

  it("5. LAN SSE /api/events requires auth and enforces kds_station filtering for kitchen cooks", async () => {
    // Unauthenticated request rejected with 401
    const unauthRes = await eventsGet(lanReq("/api/events"));
    expect(unauthRes.status).toBe(401);

    const tandoorCookCookie = await loginAs("S-07", "5556");
    const controller = new AbortController();
    const res = await eventsGet(
      lanReq("/api/events", { cookie: tandoorCookCookie, signal: controller.signal }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    // First frame is the "connected" handshake with lockedStation: "Tandoor"
    const first = await reader.read();
    expect(first.done).toBe(false);
    const firstText = decoder.decode(first.value);
    expect(firstText).toContain("event: connected");
    expect(firstText).toContain('"lockedStation":"Tandoor"');

    // Publish a BBQ ticket event (MUST be filtered out) followed by a Tandoor ticket event (MUST arrive)
    publishPosEvent(
      "gulberg",
      "kitchen.ticket.created",
      { ticketId: "bbq-hidden", station: "BBQ" },
      { station: "BBQ" },
    );
    publishPosEvent(
      "gulberg",
      "kitchen.ticket.created",
      { ticketId: "tandoor-visible", station: "Tandoor" },
      { station: "Tandoor" },
    );

    const second = await reader.read();
    expect(second.done).toBe(false);
    const secondText = decoder.decode(second.value);
    expect(secondText).toContain("event: kitchen.ticket.created");
    expect(secondText).toContain("tandoor-visible");
    expect(secondText).not.toContain("bbq-hidden");

    controller.abort();
    await reader.cancel();
  });
});
