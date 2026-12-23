import "fake-indexeddb/auto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { PATCH as kitchenTicketPatch } from "@/app/api/kitchen/tickets/[id]/route";
import { PATCH as soldOutPatch } from "@/app/api/menu/items/[id]/sold-out/route";
import { POST as ordersPost } from "@/app/api/orders/route";
import { POST as sendRoundPost } from "@/app/api/orders/[id]/send-round/route";
import { GET as qrEventsGet } from "@/app/api/qr/events/route";
import { GET as qrOrdersGet, POST as qrOrdersPost } from "@/app/api/qr/orders/route";
import { POST as qrDecidePost } from "@/app/api/qr/orders/[id]/decide/route";
import { GET as qrPublicGet } from "@/app/api/qr/public/route";
import { POST as qrRequestsPost } from "@/app/api/qr/requests/route";
import { PATCH as qrRequestDonePatch } from "@/app/api/qr/requests/[id]/done/route";
import { PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as rotateQrPost } from "@/app/api/tables/[id]/rotate-qr/route";
import { newId } from "@/lib/id";
import {
  loadCachedMenuSnapshot,
  loadCachedTablesSnapshot,
  PosOfflineDb,
  saveCachedMenuSnapshot,
  saveCachedTablesSnapshot,
} from "@/lib/offline/db";
import {
  assertQueueableMutation,
  discardOutboxItem,
  enqueueOrderCreate,
  enqueueOrderMutation,
  enqueueOrderSendRound,
  flushOutbox,
  isAllowedOfflineMutation,
  listOutboxItems,
  OfflineQueueForbiddenError,
  retryOutboxItem,
  type OutboxFetcher,
} from "@/lib/offline/queue";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import {
  branches,
  diningTables,
  kitchenTickets,
  notifications,
  orders,
  qrOrders,
  stockMovements,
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

function getTableToken(tableNo: string): string {
  const db = getDb();
  const row = db
    .select({ qrToken: diningTables.qrToken })
    .from(diningTables)
    .where(eq(diningTables.tableNo, tableNo))
    .get();
  if (!row) throw new Error(`Table ${tableNo} not seeded`);
  return row.qrToken;
}

/** Connects our Dexie outbox fetcher directly to the real Next.js order route handlers. */
function createLiveOrderRouteFetcher(cookie: string): OutboxFetcher {
  return async (url, init) => {
    const req = lanReq(url, {
      method: init.method,
      cookie,
      idempotencyKey: init.headers["Idempotency-Key"],
      body: JSON.parse(init.body) as unknown,
    });
    if (url === "/api/orders") {
      return ordersPost(req, {});
    }
    const roundMatch = /^\/api\/orders\/([^/]+)\/send-round$/.exec(url);
    if (roundMatch) {
      return sendRoundPost(req, { params: Promise.resolve({ id: decodeURIComponent(roundMatch[1]!) }) });
    }
    throw new Error(`Unexpected outbox endpoint hit in test: ${url}`);
  };
}

describe("SLICE-08 QR Guest Menu (Stable Table Tokens, Auto-KOT, Guest SSE) & Dexie Order Outbox", () => {
  beforeEach(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice08-"));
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

  it("enforces stable revocable per-table QR tokens (403 on missing/invalid/mismatched/revoked) and supports table ?? t", async () => {
    const t1Token = getTableToken("T1");
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Supports both ?t= and ?table= query parameters and never leaks cost or qrToken publicly
    const pubShort = await qrPublicGet(lanReq(`/api/qr/public?t=T1&token=${encodeURIComponent(t1Token)}`), {});
    expect(pubShort.status).toBe(200);
    const pubShortBody = (await pubShort.json()) as {
      ok: boolean;
      data: {
        tokenValid: boolean;
        table: { no: string };
        config: { menu: Array<{ cost?: number }>; tables: Array<{ qrToken?: string }> };
      };
    };
    expect(pubShortBody.ok).toBe(true);
    expect(pubShortBody.data.tokenValid).toBe(true);
    expect(pubShortBody.data.table.no).toBe("T1");
    expect(pubShortBody.data.config.menu.every((m) => m.cost === undefined)).toBe(true);
    expect(pubShortBody.data.config.tables.every((t) => t.qrToken === undefined)).toBe(true);

    const pubLong = await qrPublicGet(lanReq(`/api/qr/public?table=t1&token=${encodeURIComponent(t1Token)}`), {});
    expect(pubLong.status).toBe(200);
    const pubLongBody = (await pubLong.json()) as { data: { table: { no: string } } };
    expect(pubLongBody.data.table.no).toBe("T1");

    // Invalid token -> 403 across public, orders, requests, and events
    const badPub = await qrPublicGet(lanReq("/api/qr/public?t=T1&token=bogus-token"), {});
    expect(badPub.status).toBe(403);

    const mismatchOrder = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t1Token,
          table: "T2",
          guests: 2,
          items: [{ itemId: "chk-karahi", qty: 1 }],
        },
      }),
      {},
    );
    expect(mismatchOrder.status).toBe(403);

    const missingTokenOrder = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          table: "T1",
          guests: 2,
          items: [{ itemId: "chk-karahi", qty: 1 }],
        },
      }),
      {},
    );
    expect(missingTokenOrder.status).toBe(403);

    const missingTokenReq = await qrRequestsPost(
      lanReq("/api/qr/requests", {
        method: "POST",
        body: { table: "T1", kind: "waiter" },
      }),
      {},
    );
    expect(missingTokenReq.status).toBe(403);

    const badSse = await qrEventsGet(lanReq("/api/qr/events?table=T1&token=bogus"));
    expect(badSse.status).toBe(403);

    // Waiter without staff/menu perm cannot rotate a table's QR token
    const waiterRotate = await rotateQrPost(
      lanReq("/api/tables/T1/rotate-qr", { method: "POST", cookie: waiterCookie, body: {} }),
      { params: Promise.resolve({ id: "T1" }) },
    );
    expect(waiterRotate.status).toBe(403);

    // Manager rotates T1's QR token -> old token immediately returns 403 everywhere, new token succeeds
    const rotateRes = await rotateQrPost(
      lanReq("/api/tables/T1/rotate-qr", { method: "POST", cookie: managerCookie, body: {} }),
      { params: Promise.resolve({ id: "T1" }) },
    );
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as { data: { tableNo: string; qrToken: string } };
    expect(rotated.data.tableNo).toBe("T1");
    expect(rotated.data.qrToken).not.toBe(t1Token);

    const revokedPub = await qrPublicGet(lanReq(`/api/qr/public?t=T1&token=${encodeURIComponent(t1Token)}`), {});
    expect(revokedPub.status).toBe(403);

    const revokedOrder = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t1Token,
          table: "T1",
          items: [{ itemId: "chk-karahi", qty: 1 }],
        },
      }),
      {},
    );
    expect(revokedOrder.status).toBe(403);

    const revokedSse = await qrEventsGet(lanReq(`/api/qr/events?t=T1&token=${encodeURIComponent(t1Token)}`));
    expect(revokedSse.status).toBe(403);

    const freshPub = await qrPublicGet(
      lanReq(`/api/qr/public?t=T1&token=${encodeURIComponent(rotated.data.qrToken)}`),
      {},
    );
    expect(freshPub.status).toBe(200);
  });

  it("rejects sold-out dishes with 409 ITEM_SOLD_OUT and enforces authoritative server pricing", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const t1Token = getTableToken("T1");

    // Mark m-karahi sold out
    const markRes = await soldOutPatch(
      lanReq("/api/menu/items/chk-karahi/sold-out", {
        method: "PATCH",
        cookie: managerCookie,
        body: { soldOut: true },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );
    expect(markRes.status).toBe(200);

    // Guest trying to order sold-out item gets 409 and nothing is persisted
    const soldOutOrder = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t1Token,
          table: "T1",
          items: [{ itemId: "chk-karahi", qty: 2 }],
        },
      }),
      {},
    );
    expect(soldOutOrder.status).toBe(409);
    const errBody = (await soldOutOrder.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe("ITEM_SOLD_OUT");

    const db = getDb();
    expect(db.select().from(qrOrders).all()).toHaveLength(0);
    expect(db.select().from(orders).all()).toHaveLength(0);

    // Restore availability and verify authoritative server pricing (ignores any bogus fields)
    await soldOutPatch(
      lanReq("/api/menu/items/chk-karahi/sold-out", {
        method: "PATCH",
        cookie: managerCookie,
        body: { soldOut: false },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );

    const validOrder = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t1Token,
          t: "T1",
          guests: 4,
          waiter: "Ayesha Rauf",
          items: [{ itemId: "chk-karahi", variantId: "full", qty: 2 }],
        },
      }),
      {},
    );
    expect(validOrder.status).toBe(201);
    const okBody = (await validOrder.json()) as {
      data: { order: { status: string; total: number; lines: Array<{ unitPrice: number }> } };
    };
    expect(okBody.data.order.status).toBe("waiting");
    expect(okBody.data.order.lines[0]?.unitPrice).toBeGreaterThan(0);
    expect(okBody.data.order.total).toBe(okBody.data.order.lines[0]!.unitPrice * 2);
  });

  it("supports qrMode 'check' (waiter accept/decline idempotency) and qrMode 'auto' (auto-firing KOTs + stock deduction)", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const t1Token = getTableToken("T1");
    const t2Token = getTableToken("T2");
    const db = getDb();

    // 1. Default qrMode = "check": waits until waiter decides
    const waitingRes = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t1Token,
          table: "T1",
          guests: 3,
          items: [
            { itemId: "chk-karahi", variantId: "half", qty: 1 },
            { itemId: "naan", qty: 2 },
          ],
        },
      }),
      {},
    );
    expect(waitingRes.status).toBe(201);
    const waitingBody = (await waitingRes.json()) as {
      data: { order: { id: string; status: string }; autoAccepted: boolean; tickets: unknown[] };
    };
    expect(waitingBody.data.autoAccepted).toBe(false);
    expect(waitingBody.data.order.status).toBe("waiting");
    expect(waitingBody.data.tickets).toHaveLength(0);
    expect(db.select().from(kitchenTickets).all()).toHaveLength(0);

    // Waiter accepts -> creates POS order + fires station KOTs (Kitchen + Tandoor) + deducts stock
    const acceptRes = await qrDecidePost(
      lanReq(`/api/qr/orders/${waitingBody.data.order.id}/decide`, {
        method: "POST",
        cookie: waiterCookie,
        body: { status: "accepted" },
      }),
      { params: Promise.resolve({ id: waitingBody.data.order.id }) },
    );
    expect(acceptRes.status).toBe(200);
    const acceptBody = (await acceptRes.json()) as {
      data: { already: boolean; order: { status: string; linkedOrderId: string }; tickets: Array<{ station: string }> };
    };
    expect(acceptBody.data.already).toBe(false);
    expect(acceptBody.data.order.status).toBe("accepted");
    expect(acceptBody.data.order.linkedOrderId).toBeTruthy();
    expect(acceptBody.data.tickets.length).toBeGreaterThanOrEqual(2);

    const ticketsAfterFirstAccept = db.select().from(kitchenTickets).all().length;
    const movesAfterFirstAccept = db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.kind, "sale_deduct"))
      .all().length;
    expect(movesAfterFirstAccept).toBeGreaterThan(0);

    // Duplicate concurrent accept returns already: true and never duplicates KOTs or stock deductions
    const dupAccept = await qrDecidePost(
      lanReq(`/api/qr/orders/${waitingBody.data.order.id}/decide`, {
        method: "POST",
        cookie: waiterCookie,
        body: { status: "accepted" },
      }),
      { params: Promise.resolve({ id: waitingBody.data.order.id }) },
    );
    expect(dupAccept.status).toBe(200);
    const dupBody = (await dupAccept.json()) as { data: { already: boolean } };
    expect(dupBody.data.already).toBe(true);
    expect(db.select().from(kitchenTickets).all()).toHaveLength(ticketsAfterFirstAccept);
    expect(
      db.select().from(stockMovements).where(eq(stockMovements.kind, "sale_deduct")).all(),
    ).toHaveLength(movesAfterFirstAccept);

    // 2. Switch branch to qrMode = "auto"
    const modePatch = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { prefs: { qrMode: "auto", qrOpen: true } },
      }),
      {},
    );
    expect(modePatch.status).toBe(200);

    // Guest submits on T2 -> immediately auto-accepted, creates POS order, fires KOTs, deducts stock
    const autoRes = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t2Token,
          table: "T2",
          guests: 2,
          items: [{ itemId: "tikka", qty: 2 }],
        },
      }),
      {},
    );
    expect(autoRes.status).toBe(201);
    const autoBody = (await autoRes.json()) as {
      data: {
        autoAccepted: boolean;
        order: { status: string; linkedOrderId: string; kitchen: string };
        posOrder: { id: string; billNo: number };
        tickets: Array<{ station: string; ticketNo: string }>;
      };
    };
    expect(autoBody.data.autoAccepted).toBe(true);
    expect(autoBody.data.order.status).toBe("accepted");
    expect(autoBody.data.order.kitchen).toBe("new");
    expect(autoBody.data.posOrder.id).toBe(autoBody.data.order.linkedOrderId);
    expect(autoBody.data.tickets.length).toBeGreaterThanOrEqual(1);
    expect(autoBody.data.tickets[0]!.station).toBe("BBQ");

    // Second QR order on the same occupied table T2 joins the same open bill as round 2
    const autoRound2 = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: {
          tableToken: t2Token,
          table: "T2",
          guests: 2,
          items: [{ itemId: "naan", qty: 3 }],
        },
      }),
      {},
    );
    expect(autoRound2.status).toBe(201);
    const round2Body = (await autoRound2.json()) as {
      data: {
        posOrder: { id: string };
        tickets: Array<{ station: string; roundNo: number; ticketNo: string }>;
      };
    };
    expect(round2Body.data.posOrder.id).toBe(autoBody.data.posOrder.id);
    expect(round2Body.data.tickets[0]!.roundNo).toBe(2);
    expect(round2Body.data.tickets[0]!.ticketNo).toBe(`#${autoBody.data.posOrder.billNo}-2`);

    // POS snapshot reflects all SQLite persisted orders & prefs
    const posSnap = await qrOrdersGet(lanReq("/api/qr/orders", { cookie: waiterCookie }), {});
    expect(posSnap.status).toBe(200);
    const snapBody = (await posSnap.json()) as {
      data: { orders: Array<{ id: string }>; prefs: { mode: string } };
    };
    expect(snapBody.data.prefs.mode).toBe("auto");
    expect(snapBody.data.orders.length).toBe(3);
  });

  it("isolates table-scoped Guest SSE (/api/qr/events) by table and revokes stream on token rotation", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const t1Token = getTableToken("T1");
    const t2Token = getTableToken("T2");

    // Put branch in auto mode so orders create kitchen tickets immediately
    await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { prefs: { qrMode: "auto", qrOpen: true } },
      }),
      {},
    );

    const ac = new AbortController();
    const sseRes = await qrEventsGet(
      lanReq(`/api/qr/events?table=T1&token=${encodeURIComponent(t1Token)}`, { signal: ac.signal }),
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const readFrame = async () => {
      const { value, done } = await reader.read();
      return { text: value ? decoder.decode(value) : "", done };
    };

    // First frame: connected for T1
    const first = await readFrame();
    expect(first.text).toContain("event: connected");
    expect(first.text).toContain('"tableNo":"T1"');

    // Activity on T2 must NOT be forwarded to T1's stream
    await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: { tableToken: t2Token, table: "T2", items: [{ itemId: "naan", qty: 1 }] },
      }),
      {},
    );
    await qrRequestsPost(
      lanReq("/api/qr/requests", {
        method: "POST",
        body: { tableToken: t2Token, table: "T2", kind: "waiter" },
      }),
      {},
    );

    // Requesting the bill without an active open order returns 409 NO_ACTIVE_BILL
    const noBillRes = await qrRequestsPost(
      lanReq("/api/qr/requests", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", kind: "bill" },
      }),
      {},
    );
    expect(noBillRes.status).toBe(409);
    const noBillBody = (await noBillRes.json()) as { error: { code: string } };
    expect(noBillBody.error.code).toBe("NO_ACTIVE_BILL");

    // Activity on T1 MUST arrive on T1's stream (and none of T2's events should appear before it)
    const t1ReqRes = await qrRequestsPost(
      lanReq("/api/qr/requests", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", kind: "waiter" },
      }),
      {},
    );
    expect(t1ReqRes.status).toBe(201);
    const t1ReqBody = (await t1ReqRes.json()) as { data: { request: { id: string } } };

    // Waiter marks T1's request done
    const doneRes = await qrRequestDonePatch(
      lanReq(`/api/qr/requests/${t1ReqBody.data.request.id}/done`, {
        method: "PATCH",
        cookie: waiterCookie,
        body: {},
      }),
      { params: Promise.resolve({ id: t1ReqBody.data.request.id }) },
    );
    expect(doneRes.status).toBe(200);

    // Place a T1 order and advance its kitchen ticket -> T1 receives kitchen.ticket.updated
    const t1OrderRes = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", items: [{ itemId: "naan", qty: 1 }] },
      }),
      {},
    );
    const t1OrderBody = (await t1OrderRes.json()) as {
      data: { tickets: Array<{ id: string }> };
    };
    const ticketId = t1OrderBody.data.tickets[0]!.id;
    await kitchenTicketPatch(
      lanReq(`/api/kitchen/tickets/${ticketId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { status: "preparing" },
      }),
      { params: Promise.resolve({ id: ticketId }) },
    );

    // Rotate T1's token -> pushes token.revoked and closes stream cleanly
    await rotateQrPost(
      lanReq("/api/tables/T1/rotate-qr", { method: "POST", cookie: managerCookie, body: {} }),
      { params: Promise.resolve({ id: "T1" }) },
    );

    let combined = "";
    while (true) {
      const chunk = await readFrame();
      combined += chunk.text;
      if (chunk.done) break;
    }

    expect(combined).not.toContain('"tableNo":"T2"');
    expect(combined).toContain("event: qr.request.created");
    expect(combined).toContain("event: qr.request.updated");
    expect(combined).toContain("event: qr.order.created");
    expect(combined).toContain("event: kitchen.ticket.updated");
    expect(combined).toContain("event: token.revoked");
    ac.abort();
  });

  it("enforces branch pause, isolates table sessions, keeps per-round kitchen stages, returns real bill, and handles bill requests", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const t1Token = getTableToken("T1");
    const db = getDb();

    await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { prefs: { qrMode: "auto", qrOpen: true } },
      }),
      {},
    );

    // 1. Paused branch rejects QR ordering with 409 BRANCH_PAUSED and marks public menu view-only
    db.update(branches).set({ isOpen: 0 }).run();
    const pausedPub = await qrPublicGet(
      lanReq(`/api/qr/public?t=T1&token=${encodeURIComponent(t1Token)}`),
      {},
    );
    expect(pausedPub.status).toBe(200);
    const pausedPubBody = (await pausedPub.json()) as {
      data: { branchOpen: boolean; config: { open: boolean } };
    };
    expect(pausedPubBody.data.branchOpen).toBe(false);
    expect(pausedPubBody.data.config.open).toBe(false);

    const pausedOrder = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", items: [{ itemId: "naan", qty: 1 }] },
      }),
      {},
    );
    expect(pausedOrder.status).toBe(409);
    const pausedOrderBody = (await pausedOrder.json()) as { error: { code: string } };
    expect(pausedOrderBody.error.code).toBe("BRANCH_PAUSED");

    // Reopen branch
    db.update(branches).set({ isOpen: 1 }).run();

    // 2. Round 1 order served -> Round 2 starts -> Round 1 must NOT regress
    const r1Res = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", items: [{ itemId: "tikka", qty: 1 }] },
      }),
      {},
    );
    expect(r1Res.status).toBe(201);
    const r1Body = (await r1Res.json()) as {
      data: {
        order: { id: string };
        posOrder: { id: string; billNo: number };
        tickets: Array<{ id: string }>;
      };
    };
    const r1TicketId = r1Body.data.tickets[0]!.id;
    for (const status of ["preparing", "ready", "handed", "served"] as const) {
      const patchRes = await kitchenTicketPatch(
        lanReq(`/api/kitchen/tickets/${r1TicketId}`, {
          method: "PATCH",
          cookie: managerCookie,
          body: { status },
        }),
        { params: Promise.resolve({ id: r1TicketId }) },
      );
      expect(patchRes.status).toBe(200);
    }

    const r2Res = await qrOrdersPost(
      lanReq("/api/qr/orders", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", items: [{ itemId: "naan", qty: 2 }] },
      }),
      {},
    );
    expect(r2Res.status).toBe(201);
    const r2Body = (await r2Res.json()) as { data: { order: { id: string } } };

    // 3. Request bill on active table -> 201, table status = billing, persistent notification row
    const billReqRes = await qrRequestsPost(
      lanReq("/api/qr/requests", {
        method: "POST",
        body: { tableToken: t1Token, table: "T1", kind: "bill" },
      }),
      {},
    );
    expect(billReqRes.status).toBe(201);
    const billReqBody = (await billReqRes.json()) as { data: { request: { id: string } } };

    const t1Row = db.select().from(diningTables).where(eq(diningTables.tableNo, "T1")).get()!;
    expect(t1Row.status).toBe("billing");

    const notifRow = db
      .select()
      .from(notifications)
      .where(eq(notifications.dedupKey, `qr_request:${billReqBody.data.request.id}`))
      .get();
    expect(notifRow).toBeTruthy();
    expect(notifRow!.resolvedAt).toBeNull();

    // Verify public menu returns scoped orders, non-regressed Round 1 stage, and real POS bill
    const livePub = await qrPublicGet(
      lanReq(`/api/qr/public?t=T1&token=${encodeURIComponent(t1Token)}`),
      {},
    );
    expect(livePub.status).toBe(200);
    const liveBody = (await livePub.json()) as {
      data: {
        orders: Array<{ id: string; kitchen?: string }>;
        bill: { billNo: number; status: string; lines: Array<{ name: string }>; subtotal: number; total: number } | null;
      };
    };
    expect(liveBody.data.orders.find((o) => o.id === r1Body.data.order.id)?.kitchen).toBe("served");
    expect(liveBody.data.orders.find((o) => o.id === r2Body.data.order.id)?.kitchen).toBe("new");
    expect(liveBody.data.bill).not.toBeNull();
    expect(liveBody.data.bill!.billNo).toBe(r1Body.data.posOrder.billNo);
    expect(liveBody.data.bill!.status).toBe("open");
    expect(liveBody.data.bill!.lines.length).toBeGreaterThanOrEqual(2);
    expect(liveBody.data.bill!.subtotal).toBeGreaterThan(0);
    expect(liveBody.data.bill!.total).toBeGreaterThanOrEqual(liveBody.data.bill!.subtotal);

    // Marking bill request done resolves the notification
    await qrRequestDonePatch(
      lanReq(`/api/qr/requests/${billReqBody.data.request.id}/done`, {
        method: "PATCH",
        cookie: waiterCookie,
        body: {},
      }),
      { params: Promise.resolve({ id: billReqBody.data.request.id }) },
    );
    const resolvedNotif = db
      .select()
      .from(notifications)
      .where(eq(notifications.dedupKey, `qr_request:${billReqBody.data.request.id}`))
      .get();
    expect(resolvedNotif!.resolvedAt).not.toBeNull();

    // 4. Close party 1's order and seat party 2 -> party 2 must NOT see party 1's orders or bill
    db.update(orders)
      .set({ status: "closed", closedAt: Date.now() })
      .where(eq(orders.id, r1Body.data.posOrder.id))
      .run();
    db.update(diningTables)
      .set({ status: "available", activeOrderId: null, seatedAt: null })
      .where(eq(diningTables.tableNo, "T1"))
      .run();

    const nextGuestPub = await qrPublicGet(
      lanReq(`/api/qr/public?t=T1&token=${encodeURIComponent(t1Token)}`),
      {},
    );
    expect(nextGuestPub.status).toBe(200);
    const nextGuestBody = (await nextGuestPub.json()) as {
      data: { orders: unknown[]; bill: unknown | null; requests: unknown[] };
    };
    expect(nextGuestBody.data.orders).toHaveLength(0);
    expect(nextGuestBody.data.bill).toBeNull();
    expect(nextGuestBody.data.requests).toHaveLength(0);
  });

  it("enforces narrow Dexie offline outbox rules: never queues payments, dedupes on 200, marks failed + pauses child lines on 409, and replays on retry", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");
    const fetcher = createLiveOrderRouteFetcher(waiterCookie);
    const offlineDb = new PosOfflineDb(`test-offline-${newId()}`);

    try {
      // 1. Strict allowlist: NEVER queues payments, refunds, voids, shifts, or cash moves
      expect(isAllowedOfflineMutation("POST", "/api/orders")).toBe(true);
      expect(isAllowedOfflineMutation("POST", "/api/orders/abc-123/send-round")).toBe(true);
      expect(isAllowedOfflineMutation("POST", "/api/orders/abc-123/pay")).toBe(false);
      expect(isAllowedOfflineMutation("POST", "/api/bills/abc-123/refund")).toBe(false);
      expect(isAllowedOfflineMutation("POST", "/api/bills/abc-123/void")).toBe(false);
      expect(isAllowedOfflineMutation("POST", "/api/shifts/shift-1/close")).toBe(false);
      expect(isAllowedOfflineMutation("POST", "/api/shifts/shift-1/cash-move")).toBe(false);

      expect(() => assertQueueableMutation("POST", "/api/orders/abc-123/pay")).toThrow(
        OfflineQueueForbiddenError,
      );
      await expect(
        enqueueOrderMutation(
          {
            kind: "create_order",
            orderId: newId(),
            endpoint: "/api/orders/abc-123/pay",
            payload: { method: "Cash" },
          },
          offlineDb,
        ),
      ).rejects.toBeInstanceOf(OfflineQueueForbiddenError);

      // 2. Dexie menu & tables cache persistence
      await saveCachedMenuSnapshot({ sections: [{ id: "curries" }], items: [{ id: "chk-karahi" }] }, offlineDb);
      await saveCachedTablesSnapshot({ areas: [{ id: "main" }], tables: [{ tableNo: "T1" }] }, offlineDb);
      expect(await loadCachedMenuSnapshot<{ items: Array<{ id: string }> }>(offlineDb)).toMatchObject({
        items: [{ id: "chk-karahi" }],
      });
      expect(await loadCachedTablesSnapshot<{ tables: Array<{ tableNo: string }> }>(offlineDb)).toMatchObject({
        tables: [{ tableNo: "T1" }],
      });

      // 3. Dedupe on 200 idempotent replay
      const dedupeOrderId = newId();
      const dedupeKey = newId();
      const dedupePayload = {
        id: dedupeOrderId,
        serviceType: "dine-in",
        tableNo: "T3",
        guests: 2,
        sendNow: true,
        lines: [{ menuItemId: "naan", qty: 2, modifierIds: [], addOnIds: [], note: "" }],
      };

      // Simulate server already accepted the request before tablet lost ACK
      const preRes = await ordersPost(
        lanReq("/api/orders", {
          method: "POST",
          cookie: waiterCookie,
          idempotencyKey: dedupeKey,
          body: dedupePayload,
        }),
        {},
      );
      expect(preRes.status).toBe(201);

      // Queue still holds the same mutation with the same Idempotency-Key
      await enqueueOrderCreate(
        {
          orderId: dedupeOrderId,
          idempotencyKey: dedupeKey,
          payload: dedupePayload,
          label: "Table T3 · 2 items",
        },
        offlineDb,
      );

      const dedupeFlush = await flushOutbox({ db: offlineDb, fetcher, force: true });
      expect(dedupeFlush.synced).toHaveLength(1);
      expect(dedupeFlush.synced[0]!.status).toBe(200);
      expect(dedupeFlush.synced[0]!.deduped).toBe(true);
      expect(dedupeFlush.remainingCount).toBe(0);

      const db = getDb();
      expect(db.select().from(orders).where(eq(orders.id, dedupeOrderId)).all()).toHaveLength(1);

      // 4. 409 marks parent `failed` + pauses dependent child `send-round` for same orderId,
      //    while letting an unrelated table's queued order sync cleanly!
      await soldOutPatch(
        lanReq("/api/menu/items/chk-karahi/sold-out", {
          method: "PATCH",
          cookie: managerCookie,
          body: { soldOut: true },
        }),
        { params: Promise.resolve({ id: "chk-karahi" }) },
      );

      const orderAId = newId();
      const parentA = await enqueueOrderCreate(
        {
          orderId: orderAId,
          payload: {
            serviceType: "dine-in",
            tableNo: "T4",
            guests: 3,
            sendNow: true,
            lines: [{ menuItemId: "chk-karahi", variantId: "half", qty: 1, modifierIds: [], addOnIds: [], note: "" }],
          },
          label: "Table T4 · Karahi",
        },
        offlineDb,
      );

      const childA = await enqueueOrderSendRound(
        {
          orderId: orderAId,
          payload: {
            lines: [{ menuItemId: "naan", qty: 2, modifierIds: [], addOnIds: [], note: "" }],
            lineIncrements: [],
          },
          label: "Add round · Table T4",
        },
        offlineDb,
      );

      const orderBId = newId();
      await enqueueOrderCreate(
        {
          orderId: orderBId,
          payload: {
            serviceType: "dine-in",
            tableNo: "T5",
            guests: 2,
            sendNow: true,
            lines: [{ menuItemId: "naan", qty: 4, modifierIds: [], addOnIds: [], note: "" }],
          },
          label: "Table T5 · Naan",
        },
        offlineDb,
      );

      const conflictFlush = await flushOutbox({ db: offlineDb, fetcher, force: true });
      // Order B succeeded (201), Order A parent failed (409), Order A child paused
      expect(conflictFlush.synced).toHaveLength(1);
      expect(conflictFlush.synced[0]!.orderId).toBe(orderBId);
      expect(conflictFlush.failedCount).toBe(1);
      expect(conflictFlush.pausedCount).toBe(1);
      expect(conflictFlush.remainingCount).toBe(2);

      const remainingAfterConflict = await listOutboxItems(offlineDb);
      const storedParentA = remainingAfterConflict.find((i) => i.id === parentA.id)!;
      const storedChildA = remainingAfterConflict.find((i) => i.id === childA.id)!;
      expect(storedParentA.status).toBe("failed");
      expect(storedParentA.lastStatusCode).toBe(409);
      expect(storedChildA.status).toBe("paused");
      expect(db.select().from(orders).where(eq(orders.id, orderAId)).all()).toHaveLength(0);
      expect(db.select().from(orders).where(eq(orders.id, orderBId)).all()).toHaveLength(1);

      // 5. Restoring dish availability and tapping Retry resumes parent AND paused child FIFO!
      await soldOutPatch(
        lanReq("/api/menu/items/chk-karahi/sold-out", {
          method: "PATCH",
          cookie: managerCookie,
          body: { soldOut: false },
        }),
        { params: Promise.resolve({ id: "chk-karahi" }) },
      );

      const retryRes = await retryOutboxItem(parentA.id, { db: offlineDb, fetcher });
      expect(retryRes.synced).toHaveLength(2);
      expect(retryRes.synced[0]!.kind).toBe("create_order");
      expect(retryRes.synced[1]!.kind).toBe("send_round");
      expect(retryRes.remainingCount).toBe(0);

      const orderATickets = db
        .select()
        .from(kitchenTickets)
        .where(eq(kitchenTickets.orderId, orderAId))
        .all();
      expect(orderATickets.some((t) => t.roundNo === 1)).toBe(true);
      expect(orderATickets.some((t) => t.roundNo === 2)).toBe(true);

      // 6. Discarding a failed parent also cleans up its paused child mutations
      const orphanOrderId = newId();
      const badParent = await enqueueOrderCreate(
        {
          orderId: orphanOrderId,
          payload: {
            serviceType: "dine-in",
            tableNo: "T5", // T5 is already occupied -> 409 TABLE_ALREADY_OCCUPIED
            guests: 2,
            sendNow: true,
            lines: [{ menuItemId: "naan", qty: 1, modifierIds: [], addOnIds: [], note: "" }],
          },
          label: "Table T5 duplicate",
        },
        offlineDb,
      );
      await enqueueOrderSendRound(
        {
          orderId: orphanOrderId,
          payload: { lines: [{ menuItemId: "naan", qty: 1, modifierIds: [], addOnIds: [], note: "" }], lineIncrements: [] },
          label: "Table T5 duplicate round 2",
        },
        offlineDb,
      );
      await flushOutbox({ db: offlineDb, fetcher, force: true });
      expect(await listOutboxItems(offlineDb)).toHaveLength(2);
      await discardOutboxItem(badParent.id, offlineDb);
      expect(await listOutboxItems(offlineDb)).toHaveLength(0);

      // 7. 5xx / network failure retries with exponential backoff and defers child send-round
      const retryOrderId = newId();
      await enqueueOrderCreate(
        {
          orderId: retryOrderId,
          payload: {
            serviceType: "dine-in",
            tableNo: "T6",
            guests: 2,
            sendNow: true,
            lines: [{ menuItemId: "naan", qty: 1, modifierIds: [], addOnIds: [], note: "" }],
          },
          label: "Table T6 · Naan",
        },
        offlineDb,
      );
      await enqueueOrderSendRound(
        {
          orderId: retryOrderId,
          payload: { lines: [{ menuItemId: "naan", qty: 1, modifierIds: [], addOnIds: [], note: "" }], lineIncrements: [] },
          label: "Add round · Table T6",
        },
        offlineDb,
      );

      let networkCalls = 0;
      const flakyFetcher: OutboxFetcher = async () => {
        networkCalls++;
        throw new TypeError("Failed to fetch");
      };
      const fixedNow = 1_700_000_000_000;
      const netRes = await flushOutbox({
        db: offlineDb,
        fetcher: flakyFetcher,
        now: () => fixedNow,
        force: true,
      });
      expect(networkCalls).toBe(1); // stopped early on unreachable server; child not sent
      expect(netRes.retriedCount).toBe(1);
      expect(netRes.remainingCount).toBe(2);
      const afterNet = await listOutboxItems(offlineDb);
      expect(afterNet[0]!.status).toBe("pending");
      expect(afterNet[0]!.attempts).toBe(1);
      expect(afterNet[0]!.nextRetryAt).toBeGreaterThan(fixedNow);

      // Before backoff elapses, non-forced flush does not hammer the server
      const earlyRes = await flushOutbox({
        db: offlineDb,
        fetcher,
        now: () => fixedNow + 500,
      });
      expect(earlyRes.synced).toHaveLength(0);

      // Once backoff elapses (or forced online reconnect), both parent + child sync cleanly
      const recoveredRes = await flushOutbox({
        db: offlineDb,
        fetcher,
        now: () => afterNet[0]!.nextRetryAt + 1,
      });
      expect(recoveredRes.synced).toHaveLength(2);
      expect(recoveredRes.remainingCount).toBe(0);
    } finally {
      await offlineDb.delete();
    }
  });
});
