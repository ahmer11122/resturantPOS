/* The QR menu's order server. Guests' phones post orders and calls here; the POS polls it, accepts or
   declines, and publishes its live menu, tables and waiters. Kept in memory on the server for now
   (one restaurant, today's service); a database replaces the `store` object later. */

import dgram from "node:dgram";
import os from "node:os";
import { NextResponse, type NextRequest } from "next/server";
import { categories, menu as seedMenu } from "@/lib/menu-data";
import { areas, tables as seedTables } from "@/lib/pos-data";
import { priceOf, qrItemCount, type QrConfig, type QrOrder, type QrPick, type QrRequest, type QrRequestKind } from "@/lib/qr-orders";

interface Store {
  orders: QrOrder[];
  requests: QrRequest[];
  config: QrConfig | null;
  nextNo: number;
}

// survives hot reloads in development
const g = globalThis as unknown as { __qrStore?: Store };
const store: Store = (g.__qrStore ??= { orders: [], requests: [], config: null, nextNo: 201 });

const KEEP_MS = 16 * 60 * 60 * 1000;
const prune = () => {
  const cut = Date.now() - KEEP_MS;
  store.orders = store.orders.filter((o) => o.createdAt > cut);
  store.requests = store.requests.filter((r) => r.createdAt > cut);
};

/** Until the POS has published, guests see the house menu. */
function fallbackConfig(): QrConfig {
  return {
    name: "Spice Route",
    branch: "Gulberg",
    open: true,
    mode: "check",
    sections: categories.filter((c) => c.id !== "popular" && c.id !== "all").map((c) => ({ id: c.id, label: c.label })),
    menu: seedMenu.filter((m) => !m.deal),
    tables: seedTables.map((t) => ({ no: t.no, area: areas.find((a) => a.id === t.area)?.name ?? "", seats: t.seats })),
    waiters: ["Ayesha Rauf", "Saad Hussain"],
    prefix: "SR-",
    updatedAt: 0,
  };
}
const config = () => store.config ?? fallbackConfig();

/* This computer's address on the restaurant Wi-Fi, so a phone on the same network can open the menu.
   The address the system would use to reach the internet is the real network card; Windows also has virtual
   adapters (the 192.168.137.x mobile hotspot, Hyper-V, VirtualBox, WSL, 169.254.x "no network") that phones
   can't reach, so those are only a last resort. */
const VIRTUAL = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|bluetooth|local area connection\*/i;

function routeAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const sock = dgram.createSocket("udp4");
    const done = (ip: string | null) => {
      try {
        sock.close();
      } catch {}
      resolve(ip);
    };
    sock.on("error", () => done(null));
    // connect() on UDP sends nothing; it only asks the OS which local address it would use for that route
    sock.connect(53, "8.8.8.8", () => {
      try {
        done(sock.address().address);
      } catch {
        done(null);
      }
    });
    setTimeout(() => done(null), 500);
  });
}

function interfaceAddress(): string | null {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter((n) => n.family === "IPv4" && !n.internal && !n.address.startsWith("169.254.")).map((n) => ({ name, ip: n.address })),
  );
  const real = all.filter((n) => !VIRTUAL.test(n.name) && !n.ip.startsWith("192.168.137."));
  const pick = real.find((n) => /wi-?fi|wlan|wireless/i.test(n.name)) ?? real.find((n) => /ethernet|eth|en\d/i.test(n.name)) ?? real[0] ?? all[0];
  return pick?.ip ?? null;
}

let lanCache: { ip: string | null; at: number } | null = null;
async function lanAddress(req: NextRequest) {
  const port = req.nextUrl.port || (req.headers.get("host")?.split(":")[1] ?? "");
  if (!lanCache || Date.now() - lanCache.at > 30_000) {
    const viaRoute = await routeAddress();
    const ip = viaRoute && !viaRoute.startsWith("169.254.") && viaRoute !== "0.0.0.0" ? viaRoute : interfaceAddress();
    lanCache = { ip, at: Date.now() };
  }
  return lanCache.ip ? `http://${lanCache.ip}${port ? `:${port}` : ""}` : null;
}

const id = () => Math.random().toString(36).slice(2, 10);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function GET(req: NextRequest) {
  prune();
  const sp = req.nextUrl.searchParams;
  const orderId = sp.get("order");
  if (orderId) {
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) return bad("Order not found", 404);
    const requests = store.requests.filter((r) => r.table === order.table && r.createdAt >= order.createdAt);
    return NextResponse.json({ order, requests }, { headers: { "Cache-Control": "no-store" } });
  }
  if (sp.get("view") === "pos") {
    return NextResponse.json({ orders: store.orders, requests: store.requests, lan: await lanAddress(req), config: store.config }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ config: config() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  prune();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return bad("Bad request");
  }
  const cfg = config();

  switch (body.action) {
    /* ---- from a guest's phone ---- */
    case "order": {
      if (!cfg.open) return bad("The kitchen is not taking orders from the menu right now. Please ask a waiter.", 409);
      const table = text(body.table, 12);
      if (!cfg.tables.some((t) => t.no === table)) return bad("Choose your table first.");
      const picks = Array.isArray(body.items) ? (body.items as QrPick[]).slice(0, 60) : [];
      const lines = picks.map((p) => priceOf(cfg.menu, { ...p, modifierIds: Array.isArray(p.modifierIds) ? p.modifierIds : [] }));
      const gone = lines.flatMap((l, i) => (l ? [] : [cfg.menu.find((m) => m.id === picks[i]?.itemId)?.name ?? "A dish"]));
      if (gone.length) return bad(`${gone.join(", ")} ${gone.length > 1 ? "are" : "is"} no longer available. Remove ${gone.length > 1 ? "them" : "it"} and send again.`, 409);
      const ok = lines.filter((l) => l !== null);
      if (!ok.length) return bad("Your order is empty.");
      const waiter = text(body.waiter, 60);
      // one running number for every order, never reused; it follows the till's own count when that is ahead
      const no = Math.max(store.nextNo, cfg.nextOrderNo ?? 0);
      store.nextNo = no + 1;
      const order: QrOrder = {
        id: id(),
        no,
        table,
        guests: Math.max(1, Math.min(30, Math.round(Number(body.guests) || 1))),
        waiter: cfg.waiters.includes(waiter) ? waiter : null,
        name: text(body.name, 40) || undefined,
        note: text(body.note, 200) || undefined,
        lines: ok,
        total: ok.reduce((a, l) => a + l.unitPrice * l.qty, 0),
        status: "waiting",
        createdAt: Date.now(),
      };
      store.orders.push(order);
      return NextResponse.json({ order, items: qrItemCount(ok) });
    }
    case "request": {
      const table = text(body.table, 12);
      const kind = body.kind as QrRequestKind;
      if (!cfg.tables.some((t) => t.no === table) || (kind !== "waiter" && kind !== "bill")) return bad("Choose your table first.");
      // one open call of each kind per table is enough
      const open = store.requests.find((r) => r.table === table && r.kind === kind && !r.done);
      if (open) return NextResponse.json({ request: open });
      const waiter = text(body.waiter, 60);
      const request: QrRequest = { id: id(), table, kind, waiter: cfg.waiters.includes(waiter) ? waiter : null, createdAt: Date.now(), done: false };
      store.requests.push(request);
      return NextResponse.json({ request });
    }

    /* ---- from the POS ---- */
    case "config": {
      const c = body.config as QrConfig;
      if (!c || !Array.isArray(c.menu) || !Array.isArray(c.tables)) return bad("Bad config");
      store.config = { ...c, updatedAt: Date.now() };
      return NextResponse.json({ ok: true });
    }
    case "decide": {
      const o = store.orders.find((x) => x.id === body.id);
      if (!o) return bad("Order not found", 404);
      if (o.status !== "waiting") return NextResponse.json({ order: o, already: true });
      o.status = body.status === "accepted" ? "accepted" : "declined";
      o.reason = text(body.reason, 140) || undefined;
      let ticket = text(body.ticket, 20) || undefined;
      // two tills can pick the same bill number; every kitchen ticket must stay distinct on the board
      if (ticket && store.orders.some((x) => x !== o && x.ticket === ticket)) ticket = `${ticket}-Q${o.no}`;
      o.ticket = ticket;
      if (o.status === "accepted") o.kitchen = "new";
      o.by = text(body.by, 40) || undefined;
      o.decidedAt = Date.now();
      return NextResponse.json({ order: o });
    }
    case "kitchen": {
      const o = store.orders.find((x) => x.id === body.id);
      const k = body.kitchen;
      if (!o || o.status !== "accepted" || (k !== "new" && k !== "preparing" && k !== "ready" && k !== "handed" && k !== "served")) return bad("Order not found", 404);
      const rank = { new: 0, preparing: 1, ready: 2, handed: 3, served: 4 } as const;
      // only ever moves forward, so a slow screen can't undo a faster one
      if (rank[k] > rank[o.kitchen ?? "new"]) o.kitchen = k;
      return NextResponse.json({ order: o });
    }
    case "done": {
      const r = store.requests.find((x) => x.id === body.id);
      if (r) r.done = true;
      return NextResponse.json({ ok: true });
    }
  }
  return bad("Unknown action");
}
