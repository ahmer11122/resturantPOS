"use client";

/* What a guest sees after scanning the QR code: the live menu, their order, their table and waiter, and then
   the order's progress with "Call waiter" and "Ask for the bill". Runs on the guest's own phone, outside the POS
   login, and talks only to /api/qr. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bell, Check, ChevronDown, Minus, Plus, ReceiptText, Search, X } from "lucide-react";
import type { MenuItem } from "@/lib/menu-data";
import { DISH_PHOTO } from "@/lib/dish-media";
import { rs } from "@/lib/format";
import { agoText, clockOf, orderId, priceOf, qrItemCount, type QrConfig, type QrOrder, type QrPick, type QrRequest } from "@/lib/qr-orders";
import { cn } from "@/lib/utils";

const KEY = "qr-guest";
const RANK_STAGE = { new: 0, preparing: 1, ready: 2, handed: 3, served: 4 } as const;
/** the dining room, same photo as the staff sign-in screen */
const COVER = "https://images.unsplash.com/photo-1776763255189-3c8237aec808?w=1200&q=75";

interface CartPick extends QrPick {
  key: string;
}

interface Saved {
  table?: string;
  waiter?: string;
  name?: string;
  guests?: number;
  cart?: CartPick[];
  orders?: string[];
}

const load = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved;
  } catch {
    return {};
  }
};

async function api<T>(body?: unknown, query = ""): Promise<T> {
  const res = await fetch(`/api/qr${query}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
  return data as T;
}

const pickKey = (p: QrPick) => [p.itemId, p.variantId ?? "", [...p.modifierIds].sort().join("+"), p.note ?? ""].join("|");

function Photo({ item, className }: { item: MenuItem; className?: string }) {
  const src = DISH_PHOTO[item.id];
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" className={cn("object-cover", className)} />
  ) : (
    <span className={cn("grid place-items-center bg-[#f4efe9] text-[30px]", className)} aria-hidden>
      {item.emoji}
    </span>
  );
}

const fromPrice = (m: MenuItem) => (m.variants?.length ? Math.min(...m.variants.map((v) => v.price)) : m.price);
const needsChoice = (m: MenuItem) => !!(m.variants?.length || m.modifiers?.length);

/* ------------------------------------------------------------------ dish sheet */

function DishSheet({ item, onClose, onAdd }: { item: MenuItem; onClose: () => void; onAdd: (p: QrPick) => void }) {
  const [variantId, setVariant] = useState(item.variants?.[0]?.id);
  const [mods, setMods] = useState<string[]>(() => (item.modifiers ?? []).flatMap((g) => (g.type === "single" && g.required ? [g.options[0].id] : [])));
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const pick: QrPick = { itemId: item.id, variantId, modifierIds: mods, qty, note: note.trim() || undefined };
  const line = priceOf([item], pick);
  const toggle = (groupId: string, optId: string) => {
    const g = item.modifiers!.find((x) => x.id === groupId)!;
    setMods((m) =>
      g.type === "single" ? [...m.filter((x) => !g.options.some((o) => o.id === x)), optId] : m.includes(optId) ? m.filter((x) => x !== optId) : [...m, optId],
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={onClose}>
      <div className="flex max-h-[92svh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[22px] bg-white" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={item.name}>
        <div className="relative shrink-0">
          <Photo item={item} className="h-[220px] w-full text-[64px]" />
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-white text-[#231d19]">
            <X className="size-[18px]" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-4">
          <h2 className="text-[21px] font-semibold tracking-tight">{item.name}</h2>
          {item.description && <p className="mt-1 text-[13.5px] leading-[1.45] text-[#6f645b]">{item.description}</p>}

          {item.variants?.length ? (
            <section className="mt-5">
              <p className="text-[13px] font-semibold">
                Size <span className="font-normal text-[#a39a91]">· Required</span>
              </p>
              {item.variants.map((v) => (
                <label key={v.id} className="flex cursor-pointer items-center justify-between border-b border-[#f3efea] py-3 text-[14.5px]">
                  <span className="flex items-center gap-3">
                    <input type="radio" name="size" className="peer sr-only" checked={variantId === v.id} onChange={() => setVariant(v.id)} />
                    <span className={cn("size-[19px] rounded-full", variantId === v.id ? "border-[6px] border-[#231d19]" : "border-2 border-[#d6cfc7]")} />
                    {v.label}
                  </span>
                  <span className="tabular-nums text-[#6f645b]">{rs(v.price)}</span>
                </label>
              ))}
            </section>
          ) : null}

          {(item.modifiers ?? []).map((g) => (
            <section key={g.id} className="mt-5">
              <p className="text-[13px] font-semibold">
                {g.label} <span className="font-normal text-[#a39a91]">· {g.required ? "Required" : g.type === "multi" ? "Optional, pick any" : "Optional"}</span>
              </p>
              {g.options.map((o) => {
                const on = mods.includes(o.id);
                return (
                  <label key={o.id} className="flex cursor-pointer items-center justify-between border-b border-[#f3efea] py-3 text-[14.5px]">
                    <span className="flex items-center gap-3">
                      <input type={g.type === "single" ? "radio" : "checkbox"} className="sr-only" checked={on} onChange={() => toggle(g.id, o.id)} />
                      {g.type === "single" ? (
                        <span className={cn("size-[19px] rounded-full", on ? "border-[6px] border-[#231d19]" : "border-2 border-[#d6cfc7]")} />
                      ) : (
                        <span className={cn("grid size-[19px] place-items-center rounded-[5px]", on ? "bg-[#231d19] text-white" : "border-2 border-[#d6cfc7]")}>{on && <Check className="size-3.5" strokeWidth={3} />}</span>
                      )}
                      {o.label}
                    </span>
                    <span className="tabular-nums text-[#6f645b]">{o.price ? `+ ${rs(o.price)}` : ""}</span>
                  </label>
                );
              })}
            </section>
          ))}

          <section className="mt-5">
            <label htmlFor="dish-note" className="text-[13px] font-semibold">
              Note for the kitchen <span className="font-normal text-[#a39a91]">· Optional</span>
            </label>
            <input
              id="dish-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={140}
              placeholder="Less oil, no coriander…"
              className="mt-2 h-11 w-full rounded-[12px] border border-[#e7e1da] px-3.5 text-[15px] outline-none placeholder:text-[#b5aca3] focus:border-[#231d19]"
            />
          </section>
        </div>
        <div className="flex shrink-0 gap-2 border-t border-[#f0ebe5] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <div className="flex h-12 items-center rounded-[14px] border border-[#e7e1da]">
            <button type="button" aria-label="One less" onClick={() => setQty((q) => Math.max(1, q - 1))} className="grid h-full w-11 place-items-center">
              <Minus className="size-4" />
            </button>
            <span className="w-6 text-center text-[15px] font-medium tabular-nums">{qty}</span>
            <button type="button" aria-label="One more" onClick={() => setQty((q) => Math.min(50, q + 1))} className="grid h-full w-11 place-items-center">
              <Plus className="size-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => onAdd(pick)}
            className="flex h-12 flex-1 items-center justify-between rounded-[14px] bg-[#231d19] px-4 text-[15px] font-medium text-white active:bg-black"
          >
            <span>Add to order</span>
            <span className="tabular-nums">{line ? rs(line.unitPrice * line.qty) : ""}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ small parts */

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="py-3.5">
      <p className="text-[13px] font-semibold">
        {label} {hint && <span className="font-normal text-[#a39a91]">· {hint}</span>}
      </p>
      <div className="mt-2">{children}</div>
    </div>
  );
}

const SELECT =
  "h-12 w-full appearance-none rounded-[12px] border border-[#e7e1da] bg-white pl-3.5 pr-10 text-[15px] text-[#231d19] outline-none focus:border-[#231d19]";

function TableSelect({ config, value, onChange, id }: { config: QrConfig; value: string; onChange: (v: string) => void; id?: string }) {
  const areas = [...new Set(config.tables.map((t) => t.area))];
  return (
    <div className="relative">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={SELECT}>
        <option value="">Choose your table</option>
        {areas.map((a) => (
          <optgroup key={a} label={a || "Tables"}>
            {config.tables
              .filter((t) => t.area === a)
              .map((t) => (
                <option key={t.no} value={t.no}>
                  {t.no} · {a}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-[#8a7f76]" />
    </div>
  );
}

function Stepper({ value, onChange, min = 1, max = 30, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="flex h-9 items-center rounded-[10px] border border-[#e7e1da]" role="group" aria-label={label}>
      <button type="button" aria-label="Fewer" onClick={() => onChange(Math.max(min, value - 1))} className="grid h-full w-9 place-items-center">
        <Minus className="size-3.5" />
      </button>
      <span className="w-6 text-center text-[14px] font-medium tabular-nums">{value}</span>
      <button type="button" aria-label="More" onClick={() => onChange(Math.min(max, value + 1))} className="grid h-full w-9 place-items-center">
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ the app */

type View = "menu" | "cart" | "status";

export function GuestApp() {
  const [config, setConfig] = useState<QrConfig | null>(null);
  const [failed, setFailed] = useState(false);
  // saved guest details, and the table from the card's link (the server render has neither; nothing shows until the menu loads)
  const [saved, setSaved] = useState<Saved>(() => {
    if (typeof window === "undefined") return {};
    const s = load();
    const t = new URLSearchParams(window.location.search).get("t");
    return t ? { ...s, table: t.toUpperCase() } : s;
  });
  // /m?preview=1 is the POS's phone preview: everything works except sending
  const [preview] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("preview"));
  const [view, setView] = useState<View>("menu");
  const [open, setOpen] = useState<MenuItem | null>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [orders, setOrders] = useState<QrOrder[]>([]);
  const [requests, setRequests] = useState<QrRequest[]>([]);
  const [note, setNote] = useState("");
  const sectionRefs = useRef(new Map<string, HTMLElement>());
  const tabsRef = useRef<HTMLDivElement>(null);

  // the live menu
  useEffect(() => {
    api<{ config: QrConfig }>()
      .then((d) => setConfig(d.config))
      .catch(() => setFailed(true));
  }, []);

  const save = useCallback((patch: Partial<Saved>) => {
    setSaved((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  // keep the menu fresh (sold-out dishes, prices) while the guest browses
  useEffect(() => {
    const id = setInterval(() => api<{ config: QrConfig }>().then((d) => setConfig(d.config)).catch(() => {}), 30_000);
    return () => clearInterval(id);
  }, []);

  // follow this visit's orders
  const orderIds = saved.orders ?? [];
  const idsKey = orderIds.join(",");
  useEffect(() => {
    if (!idsKey) return;
    let stop = false;
    const tick = async () => {
      const got = await Promise.all(idsKey.split(",").map((id) => api<{ order: QrOrder; requests: QrRequest[] }>(undefined, `?order=${id}`).catch(() => null)));
      if (stop) return;
      const live = got.filter((g) => g !== null);
      setOrders(live.map((g) => g.order).sort((a, b) => b.createdAt - a.createdAt));
      setRequests(live[0]?.requests ?? []);
    };
    void tick();
    const id = setInterval(tick, 4000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [idsKey]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(""), 2200);
    return () => clearTimeout(id);
  }, [flash]);

  const menu = useMemo(() => config?.menu ?? [], [config]);
  // a table from the link that this restaurant doesn't have counts as none
  const table = config?.tables.some((t) => t.no === saved.table) ? saved.table! : "";
  const cart = useMemo(() => saved.cart ?? [], [saved.cart]);
  const lines = useMemo(() => cart.map((p) => ({ pick: p, line: priceOf(menu, p) })), [cart, menu]);
  const cartTotal = lines.reduce((a, l) => a + (l.line ? l.line.unitPrice * l.line.qty : 0), 0);
  const cartCount = qrItemCount(cart);
  const unavailable = lines.filter((l) => !l.line);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = (m: MenuItem) => !q || m.name.toLowerCase().includes(q) || (m.description ?? "").toLowerCase().includes(q);
    const out: { id: string; label: string; items: MenuItem[] }[] = [];
    if (!q) {
      const pop = menu.filter((m) => m.popular && !m.soldOut);
      if (pop.length) out.push({ id: "popular", label: "Most ordered", items: pop });
    }
    for (const s of config?.sections ?? []) {
      const items = menu.filter((m) => m.category === s.id && hit(m));
      if (items.length) out.push({ id: s.id, label: s.label, items });
    }
    return out;
  }, [menu, config, query]);

  // highlight the tab of the section in view
  useEffect(() => {
    if (view !== "menu") return;
    const onScroll = () => {
      let cur = groups[0]?.id ?? "";
      for (const g of groups) {
        const el = sectionRefs.current.get(g.id);
        if (el && el.getBoundingClientRect().top < 140) cur = g.id;
      }
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [groups, view]);

  useEffect(() => {
    tabsRef.current?.querySelector(`[data-tab="${active}"]`)?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [active]);

  const jump = (id: string) => {
    const el = sectionRefs.current.get(id);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 118, behavior: "smooth" });
  };

  const add = (p: QrPick) => {
    const key = pickKey(p);
    const has = cart.find((c) => c.key === key);
    save({ cart: has ? cart.map((c) => (c.key === key ? { ...c, qty: Math.min(50, c.qty + p.qty) } : c)) : [...cart, { ...p, key }] });
    const item = menu.find((m) => m.id === p.itemId);
    setFlash(`${p.qty} × ${item?.name ?? "dish"} added`);
    setOpen(null);
  };
  const setQty = (key: string, qty: number) => save({ cart: qty <= 0 ? cart.filter((c) => c.key !== key) : cart.map((c) => (c.key === key ? { ...c, qty } : c)) });

  const send = async () => {
    if (!config || sending) return;
    setError("");
    if (preview) return setError("This is the POS preview, so the order was not sent. Guests send it from their own phone.");
    if (!table) return setError("Choose your table so we bring the food to the right place.");
    if (unavailable.length) return setError("Some dishes are no longer available. Remove them first.");
    setSending(true);
    try {
      const { order } = await api<{ order: QrOrder }>({
        action: "order",
        table,
        guests: saved.guests ?? 2,
        waiter: saved.waiter ?? "",
        name: saved.name ?? "",
        note,
        items: cart.map((c) => ({ itemId: c.itemId, variantId: c.variantId, modifierIds: c.modifierIds, qty: c.qty, note: c.note })),
      });
      save({ cart: [], orders: [order.id, ...orderIds].slice(0, 12) });
      setOrders((o) => [order, ...o]);
      setNote("");
      setView("status");
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError((e as Error).message);
      api<{ config: QrConfig }>().then((d) => setConfig(d.config)).catch(() => {});
    } finally {
      setSending(false);
    }
  };

  const ask = async (kind: "waiter" | "bill") => {
    const where = orders[0]?.table ?? table;
    if (!where) {
      setView("cart");
      return setError("Choose your table first.");
    }
    try {
      const { request } = await api<{ request: QrRequest }>({ action: "request", table: where, kind, waiter: orders[0]?.waiter ?? saved.waiter ?? "" });
      setRequests((r) => [request, ...r.filter((x) => x.id !== request.id)]);
      setFlash(kind === "waiter" ? "A waiter is on the way" : "Your bill is on its way");
    } catch (e) {
      setFlash((e as Error).message);
    }
  };

  /* ---- loading / error ---- */

  if (!config) {
    return (
      <div className="grid min-h-svh place-items-center bg-white px-8 text-center text-[#231d19]">
        {failed ? (
          <div>
            <p className="text-[17px] font-semibold">The menu could not load</p>
            <p className="mt-1 text-[14px] text-[#8a7f76]">Check your internet connection and try again.</p>
            <button type="button" onClick={() => location.reload()} className="mt-5 h-11 rounded-[12px] bg-[#231d19] px-5 text-[14px] font-medium text-white">
              Try again
            </button>
          </div>
        ) : (
          <p className="text-[14px] text-[#8a7f76]">Opening the menu…</p>
        )}
      </div>
    );
  }

  const tableInfo = config.tables.find((t) => t.no === table);
  const latest = orders[0];
  const stage = latest?.kitchen ?? "new";
  const idOf = (o: QrOrder) => orderId(o.no, config?.prefix);
  const openCall = (kind: "waiter" | "bill") => requests.find((r) => r.kind === kind && !r.done);

  return (
    <div className="mx-auto min-h-svh max-w-[480px] bg-white font-sans text-[#231d19] antialiased">
      {/* ------------------------------------------------ menu */}
      {view === "menu" && (
        <>
          {preview && <p className="bg-[#231d19] px-4 py-2 text-center text-[12.5px] text-white">Preview · this is what guests see. Orders from here are not sent.</p>}
          {/* cover photo, then the restaurant card over its lower edge */}
          <div className="relative h-[200px] overflow-hidden bg-[#2b1d16]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={COVER} alt="" className="size-full object-cover" />
            <div className="absolute inset-0 bg-[#1c1410]/30" />
            <button
              type="button"
              aria-label="Search the menu"
              onClick={() => setSearching((s) => !s)}
              className="absolute right-4 top-4 grid size-10 place-items-center rounded-full bg-white text-[#231d19] shadow-[0_2px_8px_rgba(0,0,0,0.18)]"
            >
              {searching ? <X className="size-[18px]" /> : <Search className="size-[18px]" />}
            </button>
          </div>
          <header className="px-4 pb-3">
            <div className="relative -mt-12 rounded-[20px] border border-[#efe9e2] bg-white px-4 pb-3 pt-4 shadow-[0_10px_28px_-16px_rgba(35,29,25,0.35)]">
              <div className="flex items-center gap-3">
                <span className="grid size-[52px] shrink-0 place-items-center rounded-[15px] bg-[#fff4ec]" aria-hidden>
                  <svg viewBox="0 0 32 32" className="size-8">
                    <path d="M3 9c5.5 0 9.4 2.3 12.2 7.2L19 6.5c.4-1 1.8-1.1 2.3-.2l1.2 2.1L29 7.6l-4.8 4.6-3.8 13.3c-.3 1-1.6 1.2-2.2.4l-3.6-4.6C9.3 20 5.2 15.6 3 9Z" fill="#e8571c" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-[21px] font-bold leading-tight tracking-tight">{config.name}</h1>
                  <p className="mt-0.5 truncate text-[13px] text-[#8a7f76]">
                    {config.sections
                      .slice(0, 3)
                      .map((s) => s.label.split(" & ")[0])
                      .join(" · ")}{" "}
                    · {config.branch}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-[#f3efea] pt-3 text-[13.5px]">
                <span className={config.open ? "font-medium text-[#15803d]" : "font-medium text-[#b45309]"}>{config.open ? "Ordering from your table" : "Menu only right now"}</span>
                <label className="relative flex items-center gap-1 font-medium">
                  {tableInfo ? `Table ${tableInfo.no} · ${tableInfo.area}` : "Choose your table"}
                  <ChevronDown className="size-4 text-[#8a7f76]" />
                  <select aria-label="Your table" value={table} onChange={(e) => save({ table: e.target.value })} className="absolute inset-0 cursor-pointer opacity-0">
                    <option value="">Choose your table</option>
                    {config.tables.map((t) => (
                      <option key={t.no} value={t.no}>
                        {t.no} · {t.area}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            {searching && (
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search dishes"
                className="mt-3 h-11 w-full rounded-[12px] border border-[#e7e1da] px-3.5 text-[15px] outline-none placeholder:text-[#b5aca3] focus:border-[#231d19]"
              />
            )}
            {!config.open && (
              <p className="mt-3 border-l-2 border-[#231d19] pl-3 text-[13px] leading-[1.45] text-[#6f645b]">
                Ordering from the phone is paused right now. You can still look at the menu and order with your waiter.
              </p>
            )}
            {latest && (
              <button type="button" onClick={() => setView("status")} className="mt-3 flex w-full items-center justify-between rounded-[12px] border border-[#e7e1da] px-3.5 py-2.5 text-left text-[13.5px]">
                <span>
                  <span className="font-medium">Order {idOf(latest)}</span>{" "}
                  <span className="text-[#8a7f76]">· {latest.status === "waiting" ? "waiting for a waiter" : latest.status === "accepted" ? "in the kitchen" : "not accepted"}</span>
                </span>
                <span className="font-medium">View</span>
              </button>
            )}
          </header>

          <nav ref={tabsRef} className="sticky top-0 z-20 flex gap-6 overflow-x-auto border-b border-[#f0ebe5] bg-white px-5 text-[14px] whitespace-nowrap [scrollbar-width:none]">
            {groups.map((g) => (
              <button
                key={g.id}
                data-tab={g.id}
                type="button"
                onClick={() => jump(g.id)}
                className={cn("shrink-0 border-b-2 py-3", active === g.id ? "border-[#231d19] font-semibold" : "border-transparent text-[#8a7f76]")}
              >
                {g.label}
              </button>
            ))}
          </nav>

          <main className="px-5 pb-32">
            {groups.length === 0 && <p className="py-16 text-center text-[14px] text-[#8a7f76]">No dishes match “{query}”.</p>}
            {groups.map((g) => (
              <section
                key={g.id}
                ref={(el) => {
                  if (el) sectionRefs.current.set(g.id, el);
                  else sectionRefs.current.delete(g.id);
                }}
              >
                <h2 className="pb-1 pt-6 text-[17px] font-semibold tracking-tight">{g.label}</h2>
                {g.id === "popular" ? (
                  <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-3 pt-2 [scrollbar-width:none]">
                    {g.items.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => (needsChoice(m) || !config.open ? setOpen(m) : add({ itemId: m.id, modifierIds: [], qty: 1 }))}
                        className="w-[150px] shrink-0 snap-start text-left"
                      >
                        <span className="relative block">
                          <Photo item={m} className="h-[124px] w-full rounded-[16px]" />
                          {config.open && (
                            <span className="absolute bottom-2 right-2 grid size-8 place-items-center rounded-full bg-white shadow-[0_2px_6px_rgba(35,29,25,0.18)]">
                              <Plus className="size-4" />
                            </span>
                          )}
                        </span>
                        <span className="mt-2 line-clamp-1 block text-[14px] font-medium">{m.name}</span>
                        <span className="block text-[13px] tabular-nums text-[#6f645b]">{m.variants?.length ? `from ${rs(fromPrice(m))}` : rs(m.price)}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  g.items.map((m) => {
                  const inCart = cart.filter((c) => c.itemId === m.id).reduce((a, c) => a + c.qty, 0);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={m.soldOut}
                      onClick={() => (needsChoice(m) || !config.open ? setOpen(m) : add({ itemId: m.id, modifierIds: [], qty: 1 }))}
                      className="flex w-full gap-4 border-b border-[#f3efea] py-4 text-left disabled:cursor-default"
                    >
                      <span className={cn("min-w-0 flex-1", m.soldOut && "opacity-50")}>
                        <span className="block text-[15px] font-medium">
                          {inCart > 0 && <span className="mr-1.5 font-semibold text-[#e2541b] tabular-nums">{inCart}×</span>}
                          {m.name}
                        </span>
                        {m.description && <span className="mt-1 line-clamp-2 block text-[13px] leading-[1.4] text-[#8a7f76]">{m.description}</span>}
                        <span className="mt-1.5 block text-[14px] tabular-nums">{m.soldOut ? "Sold out today" : m.variants?.length ? `from ${rs(fromPrice(m))}` : rs(m.price)}</span>
                      </span>
                      <span className={cn("relative shrink-0", m.soldOut && "opacity-50 grayscale")}>
                        <Photo item={m} className="size-[92px] rounded-[14px]" />
                        {!m.soldOut && config.open && (
                          <span className="absolute -bottom-2 right-2 grid size-8 place-items-center rounded-full border border-[#e7e1da] bg-white shadow-[0_2px_6px_rgba(35,29,25,0.12)]">
                            <Plus className="size-4" />
                          </span>
                        )}
                      </span>
                    </button>
                  );
                  })
                )}
              </section>
            ))}
            <p className="pt-8 text-center text-[12px] leading-[1.5] text-[#a39a91]">Prices in rupees. Tax and service charge are added to the bill.</p>
          </main>

          {cartCount > 0 && config.open && (
            <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] bg-gradient-to-t from-white via-white/95 to-white/0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
              <button
                type="button"
                onClick={() => {
                  setView("cart");
                  setError("");
                  window.scrollTo({ top: 0 });
                }}
                className="flex h-14 w-full items-center justify-between rounded-[16px] bg-[#231d19] px-5 text-[15px] font-medium text-white active:bg-black"
              >
                <span>
                  View order · {cartCount} {cartCount === 1 ? "item" : "items"}
                </span>
                <span className="tabular-nums">{rs(cartTotal)}</span>
              </button>
            </div>
          )}
        </>
      )}

      {/* ------------------------------------------------ cart */}
      {view === "cart" && (
        <>
          <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-[#f0ebe5] bg-white px-3">
            <button type="button" onClick={() => setView("menu")} aria-label="Back to the menu" className="grid size-10 place-items-center">
              <ArrowLeft className="size-5" />
            </button>
            <h1 className="text-[17px] font-semibold">Your order</h1>
          </header>
          <main className="px-5 pb-40">
            {cart.length === 0 ? (
              <div className="py-20 text-center">
                <p className="text-[16px] font-semibold">Nothing added yet</p>
                <button type="button" onClick={() => setView("menu")} className="mt-4 h-11 rounded-[12px] border border-[#e7e1da] px-5 text-[14px] font-medium">
                  See the menu
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[#f3efea]">
                  {lines.map(({ pick, line }) => {
                    const item = menu.find((m) => m.id === pick.itemId);
                    const extra = line ? [line.variant, ...line.modifiers].filter(Boolean).join(" · ") : "";
                    return (
                      <div key={pick.key} className="flex items-start gap-3 py-4">
                        <div className="min-w-0 flex-1">
                          <p className={cn("text-[15px] font-medium", !line && "text-[#a39a91] line-through")}>{line?.name ?? item?.name ?? "Dish"}</p>
                          {extra && <p className="mt-0.5 text-[13px] text-[#8a7f76]">{extra}</p>}
                          {pick.note && <p className="mt-0.5 text-[13px] text-[#8a7f76]">“{pick.note}”</p>}
                          {!line && <p className="mt-0.5 text-[13px] text-[#b91c1c]">Sold out now. Remove it to send your order.</p>}
                          {line && <p className="mt-1.5 text-[14px] tabular-nums">{rs(line.unitPrice * line.qty)}</p>}
                        </div>
                        {line ? (
                          <Stepper value={pick.qty} min={0} max={50} onChange={(v) => setQty(pick.key, v)} label={`How many ${line.name}`} />
                        ) : (
                          <button type="button" onClick={() => setQty(pick.key, 0)} className="h-9 rounded-[10px] border border-[#e7e1da] px-3 text-[13px] font-medium">
                            Remove
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button type="button" onClick={() => setView("menu")} className="mt-1 flex items-center gap-1.5 py-2 text-[14px] font-medium text-[#e2541b]">
                  <Plus className="size-4" /> Add more dishes
                </button>

                <div className="mt-4 divide-y divide-[#f3efea] border-t border-[#f0ebe5]">
                  <Field label="Your table" hint="Required">
                    <TableSelect id="guest-table" config={config} value={table} onChange={(v) => save({ table: v })} />
                  </Field>
                  <div className="flex items-center justify-between py-3.5">
                    <p className="text-[13px] font-semibold">People at the table</p>
                    <Stepper value={saved.guests ?? 2} onChange={(v) => save({ guests: v })} label="People at the table" />
                  </div>
                  {config.waiters.length > 0 && (
                    <Field label="Your waiter" hint="If you know them">
                      <div className="relative">
                        <select value={saved.waiter ?? ""} onChange={(e) => save({ waiter: e.target.value })} className={SELECT}>
                          <option value="">Any waiter</option>
                          {config.waiters.map((w) => (
                            <option key={w} value={w}>
                              {w}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-[#8a7f76]" />
                      </div>
                    </Field>
                  )}
                  <Field label="Your name" hint="Optional">
                    <input
                      value={saved.name ?? ""}
                      onChange={(e) => save({ name: e.target.value })}
                      maxLength={40}
                      autoComplete="given-name"
                      placeholder="So the waiter can find you"
                      className="h-12 w-full rounded-[12px] border border-[#e7e1da] px-3.5 text-[15px] outline-none placeholder:text-[#b5aca3] focus:border-[#231d19]"
                    />
                  </Field>
                  <Field label="Anything else?" hint="Optional">
                    <textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      maxLength={200}
                      rows={2}
                      placeholder="Allergies, a birthday, bring the drinks first…"
                      className="w-full resize-none rounded-[12px] border border-[#e7e1da] px-3.5 py-3 text-[15px] outline-none placeholder:text-[#b5aca3] focus:border-[#231d19]"
                    />
                  </Field>
                </div>

                <div className="mt-2 border-t border-[#f0ebe5] pt-4">
                  <div className="flex justify-between text-[16px] font-semibold">
                    <span>Total</span>
                    <span className="tabular-nums">{rs(cartTotal)}</span>
                  </div>
                  <p className="mt-1 text-[12.5px] text-[#8a7f76]">Tax and service charge are added to the final bill. You pay at the end of your meal.</p>
                </div>
              </>
            )}
          </main>
          {cart.length > 0 && (
            <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-[#f0ebe5] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
              {error && (
                <p role="alert" className="mb-2.5 text-[13.5px] leading-[1.4] text-[#b91c1c]">
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={send}
                disabled={sending || !config.open}
                className="flex h-14 w-full items-center justify-between rounded-[16px] bg-[#e2541b] px-5 text-[15px] font-semibold text-white active:bg-[#c2410c] disabled:bg-[#d6cfc7]"
              >
                <span>{!config.open ? "Ordering is paused" : sending ? "Sending…" : preview ? "Send order (preview)" : "Send order"}</span>
                <span className="tabular-nums">{rs(cartTotal)}</span>
              </button>
            </div>
          )}
        </>
      )}

      {/* ------------------------------------------------ status */}
      {view === "status" && latest && (
        <>
          <header className="flex h-14 items-center gap-2 px-3">
            <button type="button" onClick={() => setView("menu")} aria-label="Back to the menu" className="flex h-10 items-center gap-1.5 px-2 text-[15px] font-medium">
              <ArrowLeft className="size-5" /> Menu
            </button>
          </header>
          <main className="px-6 pb-40">
            <div className="rounded-[16px] border border-[#e7e1da] bg-[#faf8f5] px-4 py-3.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#8a7f76]">Your order ID</p>
              <p className="mt-0.5 text-[30px] font-bold leading-none tracking-tight tabular-nums">{idOf(latest)}</p>
              <p className="mt-2 text-[13px] text-[#6f645b]">
                Table {latest.table}
                {latest.waiter ? ` · ${latest.waiter.split(" ")[0]}` : ""} · {clockOf(latest.createdAt)}
              </p>
              <p className="mt-1 text-[12.5px] text-[#8a7f76]">Tell your waiter this ID if you need to ask about your order.</p>
            </div>
            <h1 className="mt-5 text-[25px] font-semibold leading-[1.15] tracking-tight">
              {latest.status === "waiting"
                ? "Sent. A waiter is checking your order."
                : latest.status === "accepted"
                  ? stage === "served"
                    ? "Served. Enjoy your meal"
                    : stage === "ready" || stage === "handed"
                      ? "Your food is ready and on its way"
                      : stage === "preparing"
                        ? "Your food is being cooked"
                        : "Your order is in the kitchen"
                  : "Your order was not accepted"}
            </h1>
            <p className="mt-1.5 text-[14px] leading-[1.45] text-[#6f645b]">
              {latest.status === "waiting"
                ? "This usually takes a minute. Keep this page open, it updates by itself."
                : latest.status === "accepted"
                  ? stage === "served"
                    ? "Your order has been served at your table. Ask your waiter if you need anything else."
                    : stage === "ready" || stage === "handed"
                      ? "Your waiter is bringing it to your table now."
                      : "Most dishes are ready in 15 to 25 minutes. We bring them to your table."
                  : latest.reason
                    ? `${latest.reason}. Please speak to your waiter.`
                    : "Please speak to your waiter."}
            </p>

            {latest.status !== "declined" && (
              <ol className="mt-7">
                {[
                  { t: "Sent to the restaurant", s: clockOf(latest.createdAt), done: true },
                  {
                    t: latest.status === "accepted" ? `Accepted${latest.by ? ` by ${latest.by.split(" ")[0]}` : ""}` : "Waiting for a waiter to accept",
                    s: latest.decidedAt ? clockOf(latest.decidedAt) : "",
                    done: latest.status === "accepted",
                    now: latest.status === "waiting",
                  },
                  {
                    t: "Being cooked",
                    s: latest.status === "accepted" && stage !== "served" && stage !== "ready" && stage !== "handed" ? (stage === "preparing" ? "On the fire now" : "In the kitchen") : "",
                    done: RANK_STAGE[stage] >= 2,
                    now: latest.status === "accepted" && RANK_STAGE[stage] < 2,
                  },
                  {
                    t: "Ready, on its way to you",
                    s: stage === "handed" ? "With your waiter" : stage === "ready" ? "Cooked, waiting at the pass" : "",
                    done: RANK_STAGE[stage] >= 4,
                    now: stage === "ready" || stage === "handed",
                  },
                  { t: "Served at your table", s: stage === "served" ? "Enjoy your meal" : "", done: stage === "served" },
                ].map((s, i, all) => (
                  <li key={s.t} className="flex gap-3.5">
                    <div className="flex flex-col items-center">
                      <span className={cn("mt-1 size-3 shrink-0 rounded-full", s.done ? "bg-[#231d19]" : s.now ? "border-2 border-[#e2541b] bg-white" : "border-2 border-[#ddd6ce] bg-white")} />
                      {i < all.length - 1 && <span className={cn("w-[2px] flex-1", s.done ? "bg-[#231d19]" : "bg-[#ece6df]")} />}
                    </div>
                    <div className="pb-5">
                      <p className={cn("text-[14.5px]", s.done || s.now ? "font-medium" : "text-[#a39a91]")}>{s.t}</p>
                      {s.s && <p className="text-[12.5px] text-[#8a7f76]">{s.s}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <div className="mt-2 border-t border-[#f0ebe5] pt-3">
              {latest.lines.map((l, i) => (
                <div key={i} className="flex justify-between gap-4 py-1.5 text-[14px]">
                  <span>
                    {l.qty} × {l.name}
                    {(l.variant || l.modifiers.length > 0) && <span className="text-[#8a7f76]">, {[l.variant, ...l.modifiers].filter(Boolean).join(", ")}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-[#6f645b]">{rs(l.unitPrice * l.qty)}</span>
                </div>
              ))}
              <div className="mt-2 flex justify-between border-t border-[#f0ebe5] pt-3 text-[15px] font-semibold">
                <span>Order total</span>
                <span className="tabular-nums">{rs(latest.total)}</span>
              </div>
            </div>

            {orders.length > 1 && (
              <div className="mt-6">
                <p className="text-[13px] font-semibold">Earlier at this visit</p>
                {orders.slice(1).map((o) => (
                  <div key={o.id} className="flex justify-between border-b border-[#f3efea] py-2.5 text-[13.5px]">
                    <span>
                      Order {idOf(o)} <span className="text-[#8a7f76]">· {qrItemCount(o.lines)} items · {o.status === "accepted" ? "accepted" : o.status === "declined" ? "not accepted" : "waiting"}</span>
                    </span>
                    <span className="tabular-nums">{rs(o.total)}</span>
                  </div>
                ))}
                <div className="flex justify-between pt-2.5 text-[14px] font-semibold">
                  <span>So far</span>
                  <span className="tabular-nums">{rs(orders.filter((o) => o.status !== "declined").reduce((a, o) => a + o.total, 0))}</span>
                </div>
              </div>
            )}
          </main>
          <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-[#f0ebe5] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <div className="grid grid-cols-2 gap-2 text-[14px] font-medium">
              {(["waiter", "bill"] as const).map((k) => {
                const call = openCall(k);
                const I = k === "waiter" ? Bell : ReceiptText;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => ask(k)}
                    disabled={!!call}
                    className="flex h-12 flex-col items-center justify-center rounded-[14px] border border-[#e7e1da] leading-tight disabled:bg-[#f7f5f2]"
                  >
                    <span className="flex items-center gap-1.5">
                      <I className="size-4" /> {k === "waiter" ? "Call waiter" : "Ask for the bill"}
                    </span>
                    {call && <span className="text-[11.5px] font-normal text-[#8a7f76]">Asked {agoText(call.createdAt)}</span>}
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={() => setView("menu")} className="mt-2 h-12 w-full rounded-[14px] bg-[#231d19] text-[15px] font-medium text-white active:bg-black">
              Order more
            </button>
          </div>
        </>
      )}

      {open && <DishSheet item={open} onClose={() => setOpen(null)} onAdd={add} />}

      {flash && (
        <div role="status" className="fixed inset-x-0 top-4 z-[60] mx-auto w-fit max-w-[90vw] rounded-full bg-[#231d19] px-4 py-2.5 text-[13.5px] font-medium text-white shadow-lg">
          {flash}
        </div>
      )}
    </div>
  );
}
