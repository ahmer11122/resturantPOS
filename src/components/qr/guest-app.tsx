"use client";

/* What a guest sees after scanning a table's QR card: the live menu, their order, their table and waiter,
   and real-time order progress via table-scoped SSE (`/api/qr/events`) with "Call waiter" and "Ask for the bill".
   Runs on the guest's own phone, outside the POS login, and talks only to `/api/qr/*`. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bell, Check, ChevronDown, Minus, Plus, ReceiptText, Search, ShieldAlert, X } from "lucide-react";
import type { MenuItem } from "@/lib/menu-data";
import { DISH_PHOTO } from "@/lib/dish-media";
import { rs } from "@/lib/format";
import { newId } from "@/lib/id";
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
  token?: string;
  waiter?: string;
  name?: string;
  guests?: number;
  cart?: CartPick[];
}

interface PublicQrBillLine {
  id: string;
  name: string;
  detail: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
  roundNo: number;
}

interface PublicQrBill {
  billNo: number;
  status: "open" | "parked" | "closed" | "cancelled" | "voided";
  lines: PublicQrBillLine[];
  subtotal: number;
  discountAmount: number;
  serviceCharge: number;
  taxAmount: number;
  roundOff: number;
  total: number;
}

interface PublicQrPayload {
  config: QrConfig;
  branchOpen?: boolean;
  table: { no: string; area: string; seats: number } | null;
  tokenValid: boolean;
  orders: QrOrder[];
  requests: QrRequest[];
  bill?: PublicQrBill | null;
}

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

class GuestApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GuestApiError";
  }
}

const load = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved;
  } catch {
    return {};
  }
};

async function guestFetch<T>(
  url: string,
  opts: { method?: "GET" | "POST"; body?: unknown; idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "AbortError"));
  }, 10_000);

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      cache: "no-store",
      signal: controller.signal,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } finally {
    clearTimeout(timer);
  }

  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await res.json()) as ApiEnvelope<T>;
  } catch {
    payload = null;
  }

  if (!res.ok || !payload?.ok) {
    throw new GuestApiError(
      res.status,
      payload?.error?.code ?? "REQUEST_FAILED",
      payload?.error?.message ?? "Something went wrong. Please try again.",
    );
  }
  return payload.data as T;
}

const pickKey = (p: QrPick) => [p.itemId, p.variantId ?? "", [...p.modifierIds].sort().join("+"), p.note ?? ""].join("|");

function Photo({ item, photos, className }: { item: MenuItem; photos?: Record<string, string>; className?: string }) {
  const src = photos?.[item.id] || DISH_PHOTO[item.id];
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return src && failedSrc !== src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" onError={() => setFailedSrc(src)} className={cn("object-cover", className)} />
  ) : (
    <span className={cn("grid place-items-center bg-[#f4efe9] text-[30px]", className)} aria-hidden>
      {item.emoji}
    </span>
  );
}

const fromPrice = (m: MenuItem) => (m.variants?.length ? Math.min(...m.variants.map((v) => v.price)) : m.price);
const needsChoice = (m: MenuItem) => !!(m.variants?.length || m.modifiers?.length);

/* ------------------------------------------------------------------ dish sheet */

function DishSheet({
  item,
  photos,
  canOrder,
  viewOnlyReason,
  onClose,
  onAdd,
}: {
  item: MenuItem;
  photos?: Record<string, string>;
  canOrder: boolean;
  viewOnlyReason?: string;
  onClose: () => void;
  onAdd: (p: QrPick) => void;
}) {
  const [variantId, setVariant] = useState(item.variants?.[0]?.id);
  const [mods, setMods] = useState<string[]>(() => (item.modifiers ?? []).flatMap((g) => (g.type === "single" && g.required ? [g.options[0].id] : [])));
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const pick: QrPick = { itemId: item.id, variantId, modifierIds: mods, qty, note: note.trim() || undefined };
  const line = priceOf([item], pick);
  const toggle = (groupId: string, optId: string) => {
    if (!canOrder) return;
    const g = item.modifiers!.find((x) => x.id === groupId)!;
    setMods((m) =>
      g.type === "single" ? [...m.filter((x) => !g.options.some((o) => o.id === x)), optId] : m.includes(optId) ? m.filter((x) => x !== optId) : [...m, optId],
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={onClose}>
      <div className="flex max-h-[92svh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[22px] bg-white" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={item.name}>
        <div className="relative shrink-0">
          <Photo item={item} photos={photos} className="h-[220px] w-full text-[64px]" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-white text-[#231d19] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95]"
          >
            <X className="size-[18px]" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-4">
          <h2 className="text-[21px] font-semibold tracking-tight">{item.name}</h2>
          {item.description && <p className="mt-1 text-[13.5px] leading-[1.45] text-[#6f645b]">{item.description}</p>}

          {item.variants?.length ? (
            <section className="mt-5">
              <p className="text-[13px] font-semibold">
                Size {canOrder && <span className="font-normal text-[#a39a91]">· Required</span>}
              </p>
              {item.variants.map((v) =>
                canOrder ? (
                  <label key={v.id} className="flex cursor-pointer items-center justify-between border-b border-[#f3efea] py-3 text-[14.5px]">
                    <span className="flex items-center gap-3">
                      <input type="radio" name="size" className="peer sr-only" checked={variantId === v.id} onChange={() => setVariant(v.id)} />
                      <span className={cn("size-[19px] rounded-full", variantId === v.id ? "border-[6px] border-[#231d19]" : "border-2 border-[#d6cfc7]")} />
                      {v.label}
                    </span>
                    <span className="tabular-nums text-[#6f645b]">{rs(v.price)}</span>
                  </label>
                ) : (
                  <div key={v.id} className="flex items-center justify-between border-b border-[#f3efea] py-3 text-[14.5px]">
                    <span>{v.label}</span>
                    <span className="tabular-nums text-[#6f645b]">{rs(v.price)}</span>
                  </div>
                ),
              )}
            </section>
          ) : null}

          {(item.modifiers ?? []).map((g) => (
            <section key={g.id} className="mt-5">
              <p className="text-[13px] font-semibold">
                {g.label} {canOrder && <span className="font-normal text-[#a39a91]">· {g.required ? "Required" : g.type === "multi" ? "Optional, pick any" : "Optional"}</span>}
              </p>
              {g.options.map((o) => {
                const on = mods.includes(o.id);
                return canOrder ? (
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
                ) : (
                  <div key={o.id} className="flex items-center justify-between border-b border-[#f3efea] py-3 text-[14.5px]">
                    <span>{o.label}</span>
                    <span className="tabular-nums text-[#6f645b]">{o.price ? `+ ${rs(o.price)}` : "Included"}</span>
                  </div>
                );
              })}
            </section>
          ))}

          {canOrder && (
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
          )}
        </div>
        {canOrder ? (
          <div className="flex shrink-0 gap-2 border-t border-[#f0ebe5] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <div className="flex h-12 items-center rounded-[14px] border border-[#e7e1da]">
              <button type="button" aria-label="One less" onClick={() => setQty((q) => Math.max(1, q - 1))} className="grid h-full w-11 place-items-center transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95]">
                <Minus className="size-4" />
              </button>
              <span className="w-6 text-center text-[15px] font-medium tabular-nums">{qty}</span>
              <button type="button" aria-label="One more" onClick={() => setQty((q) => Math.min(50, q + 1))} className="grid h-full w-11 place-items-center transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95]">
                <Plus className="size-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => onAdd(pick)}
              className="flex h-12 flex-1 items-center justify-between rounded-[14px] bg-[#231d19] px-4 text-[15px] font-medium text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] active:bg-black"
            >
              <span>Add to order</span>
              <span className="tabular-nums">{line ? rs(line.unitPrice * line.qty) : ""}</span>
            </button>
          </div>
        ) : (
          <div className="shrink-0 border-t border-[#f0ebe5] bg-[#faf8f5] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5">
            <p className="text-[13.5px] leading-[1.45] text-[#6f645b]">
              {viewOnlyReason || "View-only menu. Scan the QR card on your table to order."}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 h-11 w-full rounded-[12px] border border-[#e7e1da] bg-white text-[14px] font-medium text-[#231d19] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ real bill breakdown */

function BillSummary({ bill }: { bill: PublicQrBill }) {
  return (
    <section className="mt-6 rounded-[16px] border border-[#e7e1da] bg-[#faf8f5] px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[14px] font-semibold">Current table bill #{bill.billNo}</p>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-[11.5px] font-medium capitalize text-[#6f645b] border border-[#e7e1da]">
          {bill.status}
        </span>
      </div>
      {bill.lines.length === 0 ? (
        <p className="mt-3 text-[13.5px] text-[#8a7f76]">No active items on this bill yet.</p>
      ) : (
        <div className="mt-3 divide-y divide-[#ece6df]">
          {bill.lines.map((l) => (
            <div key={l.id} className="flex justify-between gap-4 py-2 text-[14px]">
              <span className="min-w-0">
                <span className="tabular-nums font-medium">{l.qty} ×</span> {l.name}
                {l.detail && <span className="block text-[12.5px] text-[#8a7f76]">{l.detail}</span>}
              </span>
              <span className="shrink-0 tabular-nums text-[#6f645b]">{rs(l.lineTotal)}</span>
            </div>
          ))}
        </div>
      )}
      <dl className="mt-3 space-y-1.5 border-t border-[#e7e1da] pt-3 text-[13.5px]">
        <div className="flex justify-between text-[#6f645b]">
          <dt>Subtotal</dt>
          <dd className="tabular-nums">{rs(bill.subtotal)}</dd>
        </div>
        {bill.discountAmount > 0 && (
          <div className="flex justify-between text-[#15803d]">
            <dt>Discount</dt>
            <dd className="tabular-nums">− {rs(bill.discountAmount)}</dd>
          </div>
        )}
        {bill.serviceCharge > 0 && (
          <div className="flex justify-between text-[#6f645b]">
            <dt>Service charge</dt>
            <dd className="tabular-nums">{rs(bill.serviceCharge)}</dd>
          </div>
        )}
        {bill.taxAmount > 0 && (
          <div className="flex justify-between text-[#6f645b]">
            <dt>Tax</dt>
            <dd className="tabular-nums">{rs(bill.taxAmount)}</dd>
          </div>
        )}
        {bill.roundOff !== 0 && (
          <div className="flex justify-between text-[#6f645b]">
            <dt>Round off</dt>
            <dd className="tabular-nums">
              {bill.roundOff > 0 ? "+" : "−"} {rs(Math.abs(bill.roundOff))}
            </dd>
          </div>
        )}
        <div className="flex justify-between border-t border-[#e7e1da] pt-2.5 text-[15.5px] font-semibold text-[#231d19]">
          <dt>Total</dt>
          <dd className="tabular-nums">{rs(bill.total)}</dd>
        </div>
      </dl>
      <p className="mt-2.5 text-[12px] text-[#8a7f76]">Pay at counter or to your waiter.</p>
    </section>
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

function readInitialQuery(): {
  preview: boolean;
  urlTable?: string;
  urlToken?: string;
  hasTokenParam: boolean;
} {
  if (typeof window === "undefined") {
    return { preview: false, hasTokenParam: false };
  }
  const sp = new URLSearchParams(window.location.search);
  const rawTable = (sp.get("table") ?? sp.get("t"))?.trim();
  const hasTokenParam = sp.has("token");
  const rawToken = sp.get("token")?.trim();
  return {
    preview: sp.has("preview"),
    urlTable: rawTable ? rawTable.toUpperCase() : undefined,
    urlToken: rawToken || undefined,
    hasTokenParam,
  };
}

export function GuestApp() {
  const router = useRouter();
  const [urlInfo, setUrlInfo] = useState(readInitialQuery);
  const preview = urlInfo.preview;

  const [config, setConfig] = useState<QrConfig | null>(null);
  const [branchOpen, setBranchOpen] = useState(true);
  const [verifiedTable, setVerifiedTable] = useState<{ no: string; area: string; seats: number } | null>(null);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenRevoked, setTokenRevoked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  const [saved, setSaved] = useState<Saved>(() => {
    if (typeof window === "undefined") return {};
    const s = load();
    return {
      ...s,
      table: urlInfo.urlTable ?? s.table,
      token: urlInfo.hasTokenParam ? urlInfo.urlToken : s.token,
    };
  });

  const activeToken = urlInfo.hasTokenParam ? (urlInfo.urlToken ?? "") : (saved.token ?? "");
  const requestedTable = urlInfo.urlTable ?? saved.table ?? "";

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
  const [bill, setBill] = useState<PublicQrBill | null>(null);
  const [note, setNote] = useState("");
  const sectionRefs = useRef(new Map<string, HTMLElement>());
  const tabsRef = useRef<HTMLDivElement>(null);

  const save = useCallback((patch: Partial<Saved>) => {
    setSaved((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const buildPublicUrl = useCallback(() => {
    const params = new URLSearchParams();
    if (requestedTable) params.set("table", requestedTable);
    if (urlInfo.hasTokenParam || activeToken) {
      params.set("token", activeToken);
    }
    const qs = params.toString();
    return `/api/qr/public${qs ? `?${qs}` : ""}`;
  }, [requestedTable, activeToken, urlInfo.hasTokenParam]);

  const refreshPublic = useCallback(async () => {
    try {
      const data = await guestFetch<PublicQrPayload>(buildPublicUrl());
      setConfig(data.config);
      setBranchOpen(data.branchOpen !== false);
      setVerifiedTable(data.table);
      setTokenValid(data.tokenValid);
      setTokenRevoked(false);
      setFailed(false);
      if (data.tokenValid) {
        setOrders(data.orders);
        setRequests(data.requests);
        setBill(data.bill ?? null);
        if (data.table) {
          setSaved((prev) => {
            if (prev.table === data.table!.no && prev.token === activeToken) return prev;
            const next = { ...prev, table: data.table!.no, token: activeToken };
            try {
              localStorage.setItem(KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
        }
      } else {
        setOrders([]);
        setRequests([]);
        setBill(null);
      }
    } catch (err) {
      if (err instanceof GuestApiError && err.status === 403 && err.code === "INVALID_TABLE_TOKEN") {
        setTokenValid(false);
        setVerifiedTable(null);
        setOrders([]);
        setRequests([]);
        setBill(null);
        setTokenRevoked(true);
        if (!urlInfo.hasTokenParam) {
          save({ token: undefined });
        }
      } else {
        setFailed(true);
      }
    }
  }, [buildPublicUrl, activeToken, urlInfo.hasTokenParam, save]);

  // Initial load + 30s safety refresh for mobile wakeups
  useEffect(() => {
    let cancelled = false;
    const url = buildPublicUrl();
    const fetchNow = () => {
      void guestFetch<PublicQrPayload>(url)
        .then((data) => {
          if (cancelled) return;
          setConfig(data.config);
          setBranchOpen(data.branchOpen !== false);
          setVerifiedTable(data.table);
          setTokenValid(data.tokenValid);
          setTokenRevoked(false);
          setFailed(false);
          if (data.tokenValid) {
            setOrders(data.orders);
            setRequests(data.requests);
            setBill(data.bill ?? null);
            if (data.table) {
              setSaved((prev) => {
                if (prev.table === data.table!.no && prev.token === activeToken) return prev;
                const next = { ...prev, table: data.table!.no, token: activeToken };
                try {
                  localStorage.setItem(KEY, JSON.stringify(next));
                } catch {}
                return next;
              });
            }
          } else {
            setOrders([]);
            setRequests([]);
            setBill(null);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof GuestApiError && err.status === 403 && err.code === "INVALID_TABLE_TOKEN") {
            setTokenValid(false);
            setVerifiedTable(null);
            setOrders([]);
            setRequests([]);
            setBill(null);
            setTokenRevoked(true);
            if (!urlInfo.hasTokenParam) {
              save({ token: undefined });
            }
          } else {
            setFailed(true);
          }
        });
    };

    fetchNow();
    const id = setInterval(() => {
      if (!tokenRevoked) fetchNow();
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [buildPublicUrl, activeToken, urlInfo.hasTokenParam, tokenRevoked, save]);

  // Table-scoped Guest SSE (`/api/qr/events`) for real-time order acceptance & kitchen progress
  useEffect(() => {
    if (preview || !tokenValid || !activeToken || typeof EventSource === "undefined") {
      return;
    }

    const params = new URLSearchParams({ token: activeToken });
    if (verifiedTable?.no) params.set("table", verifiedTable.no);

    const es = new EventSource(`/api/qr/events?${params.toString()}`);
    const onRefresh = () => {
      void refreshPublic();
    };
    const onRevoked = () => {
      es.close();
      setTokenValid(false);
      setVerifiedTable(null);
      setOrders([]);
      setRequests([]);
      setBill(null);
      setTokenRevoked(true);
      save({ token: undefined });
    };

    es.addEventListener("qr.order.created", onRefresh);
    es.addEventListener("qr.order.updated", onRefresh);
    es.addEventListener("qr.request.created", onRefresh);
    es.addEventListener("qr.request.updated", onRefresh);
    es.addEventListener("kitchen.ticket.created", onRefresh);
    es.addEventListener("kitchen.ticket.updated", onRefresh);
    es.addEventListener("order.updated", onRefresh);
    es.addEventListener("order.paid", onRefresh);
    es.addEventListener("order.cancelled", onRefresh);
    es.addEventListener("table.updated", onRefresh);
    es.addEventListener("settings.updated", onRefresh);
    es.addEventListener("token.revoked", onRevoked);

    return () => {
      es.close();
    };
  }, [preview, tokenValid, activeToken, verifiedTable?.no, refreshPublic, save]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(""), 2200);
    return () => clearTimeout(id);
  }, [flash]);

  const menu = useMemo(() => config?.menu ?? [], [config]);
  const table = verifiedTable?.no ?? (preview && config?.tables.some((t) => t.no === requestedTable) ? requestedTable : "");
  const canPlaceOrders = Boolean(config?.open && (tokenValid || preview));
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
    if (!tokenValid || !activeToken || !table) {
      return setError("Scan the QR card on your table to place an order.");
    }
    if (unavailable.length) return setError("Some dishes are no longer available. Remove them first.");
    setSending(true);
    try {
      const { order } = await guestFetch<{ order: QrOrder }>("/api/qr/orders", {
        method: "POST",
        idempotencyKey: newId(),
        body: {
          tableToken: activeToken,
          table,
          guests: saved.guests ?? 2,
          waiter: saved.waiter ?? "",
          name: saved.name ?? "",
          note,
          items: cart.map((c) => ({
            itemId: c.itemId,
            variantId: c.variantId,
            modifierIds: c.modifierIds,
            qty: c.qty,
            note: c.note,
          })),
        },
      });
      save({ cart: [] });
      setOrders((o) => [order, ...o.filter((x) => x.id !== order.id)]);
      setNote("");
      setView("status");
      window.scrollTo({ top: 0 });
    } catch (e) {
      if (e instanceof GuestApiError && e.status === 403 && e.code === "INVALID_TABLE_TOKEN") {
        setTokenValid(false);
        setTokenRevoked(true);
      } else {
        setError((e as Error).message);
        void refreshPublic();
      }
    } finally {
      setSending(false);
    }
  };

  const ask = async (kind: "waiter" | "bill") => {
    if (preview) {
      setFlash("Preview mode — calls are not sent to waiters.");
      return;
    }
    if (!tokenValid || !activeToken || !table) {
      setFlash("Scan the QR card on your table first.");
      return;
    }
    try {
      const { request } = await guestFetch<{ request: QrRequest }>("/api/qr/requests", {
        method: "POST",
        body: {
          tableToken: activeToken,
          table,
          kind,
          waiter: orders[0]?.waiter ?? saved.waiter ?? "",
        },
      });
      setRequests((r) => [request, ...r.filter((x) => x.id !== request.id)]);
      setFlash(kind === "waiter" ? "A waiter is on the way" : "Your bill is on its way");
    } catch (e) {
      if (e instanceof GuestApiError && e.status === 403 && e.code === "INVALID_TABLE_TOKEN") {
        setTokenValid(false);
        setVerifiedTable(null);
        setOrders([]);
        setRequests([]);
        setBill(null);
        setTokenRevoked(true);
      } else {
        setFlash((e as Error).message);
        if (e instanceof GuestApiError && e.status === 409) {
          void refreshPublic();
        }
      }
    }
  };

  /* ---- revoked / invalid table QR token ---- */

  if (tokenRevoked) {
    return (
      <div className="mx-auto grid min-h-svh max-w-[480px] place-items-center bg-white px-8 text-center text-[#231d19]">
        <div className="max-w-xs">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c]">
            <ShieldAlert className="size-6" />
          </span>
          <p className="mt-4 text-[18px] font-semibold">This table QR code is no longer active</p>
          <p className="mt-1.5 text-[14px] leading-relaxed text-[#6f645b]">
            The restaurant has updated this table&apos;s code. Please scan the new card on your table or ask your waiter for help.
          </p>
          <button
            type="button"
            onClick={() => {
              save({ token: undefined, table: undefined });
              setUrlInfo({ preview: false, hasTokenParam: false });
              setTokenRevoked(false);
              router.replace("/m");
            }}
            className="mt-5 h-11 rounded-[12px] bg-[#231d19] px-5 text-[14px] font-medium text-white transition-transform duration-150 active:scale-[0.97]"
          >
            View menu only
          </button>
        </div>
      </div>
    );
  }

  /* ---- loading / error ---- */

  if (!config) {
    return (
      <div className="grid min-h-svh place-items-center bg-white px-8 text-center text-[#231d19]">
        {failed ? (
          <div>
            <p className="text-[17px] font-semibold">The menu could not load</p>
            <p className="mt-1 text-[14px] text-[#8a7f76]">Check your Wi-Fi connection and try again.</p>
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

  const tableInfo = verifiedTable ?? config.tables.find((t) => t.no === table) ?? null;
  const latest = orders[0];
  const stage = latest?.kitchen ?? "new";
  const idOf = (o: QrOrder) => orderId(o.no, config?.prefix);
  const openCall = (kind: "waiter" | "bill") => requests.find((r) => r.kind === kind && !r.done);
  const showCallWaiter = tokenValid;
  const hasActiveBill = Boolean(
    bill && bill.status !== "closed" && bill.status !== "cancelled" && bill.status !== "voided",
  );
  const showRequestBar = showCallWaiter || hasActiveBill;
  const viewOnlyReason = !branchOpen
    ? "The restaurant is currently paused for new orders. Please speak to a waiter."
    : !config.open
      ? "Ordering from phones is paused right now. Please order with your waiter."
      : "View-only menu. Scan the QR card on your table to place an order.";

  const renderRequestButtons = () => {
    const actions: Array<"waiter" | "bill"> = [];
    if (showCallWaiter) actions.push("waiter");
    if (hasActiveBill) actions.push("bill");
    if (actions.length === 0) return null;
    return (
      <div className={cn("grid gap-2 text-[14px] font-medium", actions.length === 2 ? "grid-cols-2" : "grid-cols-1")}>
        {actions.map((k) => {
          const call = openCall(k);
          const I = k === "waiter" ? Bell : ReceiptText;
          return (
            <button
              key={k}
              type="button"
              onClick={() => void ask(k)}
              disabled={!!call}
              className="flex h-12 flex-col items-center justify-center rounded-[14px] border border-[#e7e1da] bg-white leading-tight transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:bg-[#f7f5f2] disabled:active:scale-100"
            >
              <span className="flex items-center gap-1.5">
                <I className="size-4" /> {k === "waiter" ? "Call waiter" : "Ask for the bill"}
              </span>
              {call && <span className="text-[11.5px] font-normal text-[#8a7f76]">Asked {agoText(call.createdAt)}</span>}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="mx-auto min-h-svh max-w-[480px] bg-white font-sans text-[#231d19] antialiased">
      {/* ------------------------------------------------ menu */}
      {view === "menu" && (
        <>
          {preview && <p className="bg-[#231d19] px-4 py-2 text-center text-[12.5px] text-white">Preview · this is what guests see. Orders from here are not sent.</p>}
          {/* cover photo, then the restaurant card over its lower edge */}
          <div className="relative h-[200px] overflow-hidden bg-[#2b1d16]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {!coverFailed && <img src={COVER} alt="" onError={() => setCoverFailed(true)} className="size-full object-cover" />}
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
                <span className={canPlaceOrders ? "font-medium text-[#15803d]" : "font-medium text-[#b45309]"}>
                  {!config.open
                    ? "Menu only right now"
                    : tokenValid || preview
                      ? "Ordering from your table"
                      : "Scan table card to order"}
                </span>
                <span className="font-medium text-[#231d19]">
                  {tableInfo ? `Table ${tableInfo.no}${tableInfo.area ? ` · ${tableInfo.area}` : ""}` : "Browse menu"}
                </span>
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
                {!branchOpen
                  ? "The restaurant is currently paused for new orders. You can still browse the menu and speak to your waiter."
                  : "Ordering from the phone is paused right now. You can still look at the menu and order with your waiter."}
              </p>
            )}
            {config.open && !tokenValid && !preview && (
              <p className="mt-3 border-l-2 border-[#e2541b] pl-3 text-[13px] leading-[1.45] text-[#6f645b]">
                You are browsing the menu. Scan the QR sticker on your table to place an order or call a waiter.
              </p>
            )}
            {(latest || (hasActiveBill && bill)) && (
              <button
                type="button"
                onClick={() => setView("status")}
                className="mt-3 flex w-full items-center justify-between rounded-[12px] border border-[#e7e1da] px-3.5 py-2.5 text-left text-[13.5px] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98]"
              >
                {latest ? (
                  <span>
                    <span className="font-medium">Order {idOf(latest)}</span>{" "}
                    <span className="text-[#8a7f76]">
                      ·{" "}
                      {latest.status === "waiting"
                        ? "waiting for a waiter"
                        : latest.status === "accepted"
                          ? stage === "served"
                            ? "served"
                            : stage === "ready" || stage === "handed"
                              ? "ready"
                              : "in the kitchen"
                          : "not accepted"}
                    </span>
                    {hasActiveBill && bill ? <span className="tabular-nums text-[#6f645b]"> · Bill {rs(bill.total)}</span> : null}
                  </span>
                ) : (
                  <span>
                    <span className="font-medium">Bill #{bill!.billNo}</span>{" "}
                    <span className="tabular-nums text-[#6f645b]">· {rs(bill!.total)}</span>
                  </span>
                )}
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

          <main className={cn("px-5", showRequestBar && cartCount > 0 && canPlaceOrders ? "pb-44" : "pb-32")}>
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
                        onClick={() => (needsChoice(m) || !canPlaceOrders ? setOpen(m) : add({ itemId: m.id, modifierIds: [], qty: 1 }))}
                        className="w-[150px] shrink-0 snap-start text-left"
                      >
                        <span className="relative block">
                          <Photo item={m} photos={config.photos} className="h-[124px] w-full rounded-[16px]" />
                          {canPlaceOrders && (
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
                        onClick={() => (needsChoice(m) || !canPlaceOrders ? setOpen(m) : add({ itemId: m.id, modifierIds: [], qty: 1 }))}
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
                          <Photo item={m} photos={config.photos} className="size-[92px] rounded-[14px]" />
                          {!m.soldOut && canPlaceOrders && (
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
            <p className="pt-8 text-center text-[12px] leading-[1.5] text-[#a39a91]">Prices in rupees. Tax and service charge are added to the bill. Pay at counter or to your waiter.</p>
          </main>

          {(showRequestBar || (cartCount > 0 && canPlaceOrders)) && (
            <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-[#f0ebe5] bg-white/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-sm">
              {showRequestBar && <div className={cn(cartCount > 0 && canPlaceOrders && "mb-2")}>{renderRequestButtons()}</div>}
              {cartCount > 0 && canPlaceOrders && (
                <button
                  type="button"
                  onClick={() => {
                    setView("cart");
                    setError("");
                    window.scrollTo({ top: 0 });
                  }}
                  className="flex h-14 w-full items-center justify-between rounded-[16px] bg-[#231d19] px-5 text-[15px] font-medium text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] active:bg-black"
                >
                  <span>
                    View order · {cartCount} {cartCount === 1 ? "item" : "items"}
                  </span>
                  <span className="tabular-nums">{rs(cartTotal)}</span>
                </button>
              )}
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
                  <div className="flex items-center justify-between py-3.5">
                    <p className="text-[13px] font-semibold">Your table</p>
                    <p className="text-[14.5px] font-semibold text-[#231d19]">
                      {tableInfo ? `Table ${tableInfo.no}${tableInfo.area ? ` · ${tableInfo.area}` : ""}` : "Not scanned"}
                    </p>
                  </div>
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
                  <p className="mt-1 text-[12.5px] text-[#8a7f76]">Tax and service charge are added to the final bill. Pay at counter or to your waiter.</p>
                </div>
              </>
            )}
          </main>
          {(cart.length > 0 || showRequestBar) && (
            <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-[#f0ebe5] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
              {showRequestBar && <div className={cn(cart.length > 0 && "mb-2")}>{renderRequestButtons()}</div>}
              {cart.length > 0 && (
                <>
                  {error && (
                    <p role="alert" className="mb-2.5 text-[13.5px] leading-[1.4] text-[#b91c1c]">
                      {error}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => void send()}
                    disabled={sending || !canPlaceOrders}
                    className="flex h-14 w-full items-center justify-between rounded-[16px] bg-[#e2541b] px-5 text-[15px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] active:bg-[#c2410c] disabled:bg-[#d6cfc7] disabled:active:scale-100"
                  >
                    <span>
                      {!config.open
                        ? "Ordering is paused"
                        : !tokenValid && !preview
                          ? "Scan your table card to order"
                          : sending
                            ? "Sending…"
                            : preview
                              ? "Send order (preview)"
                              : "Send order"}
                    </span>
                    <span className="tabular-nums">{rs(cartTotal)}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* ------------------------------------------------ status */}
      {view === "status" && (latest || hasActiveBill) && (
        <>
          <header className="flex h-14 items-center gap-2 px-3">
            <button type="button" onClick={() => setView("menu")} aria-label="Back to the menu" className="flex h-10 items-center gap-1.5 px-2 text-[15px] font-medium">
              <ArrowLeft className="size-5" /> Menu
            </button>
          </header>
          <main className="px-6 pb-44">
            {latest && (
              <>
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
                    ? "This usually takes a minute. Keep this page open, it updates live."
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

                {!bill && (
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
                      <span>Order total (before tax)</span>
                      <span className="tabular-nums">{rs(latest.total)}</span>
                    </div>
                    <p className="mt-1.5 text-[12px] text-[#8a7f76]">Pay at counter or to your waiter.</p>
                  </div>
                )}
              </>
            )}

            {bill && (
              <>
                {!latest && (
                  <div className="mb-2">
                    <h1 className="text-[25px] font-semibold leading-[1.15] tracking-tight">Your table bill</h1>
                    <p className="mt-1 text-[14px] text-[#6f645b]">
                      {tableInfo ? `Table ${tableInfo.no}${tableInfo.area ? ` · ${tableInfo.area}` : ""}` : "Live bill"} · updates automatically as items are added.
                    </p>
                  </div>
                )}
                <BillSummary bill={bill} />
              </>
            )}

            {orders.length > 1 && (
              <div className="mt-6">
                <p className="text-[13px] font-semibold">Phone orders at this visit</p>
                {orders.map((o) => (
                  <div key={o.id} className="flex justify-between border-b border-[#f3efea] py-2.5 text-[13.5px]">
                    <span>
                      Order {idOf(o)} <span className="text-[#8a7f76]">· {qrItemCount(o.lines)} items · {o.status === "accepted" ? (o.kitchen === "served" ? "served" : "accepted") : o.status === "declined" ? "not accepted" : "waiting"}</span>
                    </span>
                    <span className="tabular-nums">{rs(o.total)}</span>
                  </div>
                ))}
              </div>
            )}
          </main>
          <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-[#f0ebe5] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            {showRequestBar && renderRequestButtons()}
            <button
              type="button"
              onClick={() => setView("menu")}
              className={cn(
                "h-12 w-full rounded-[14px] bg-[#231d19] text-[15px] font-medium text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] active:bg-black",
                showRequestBar && "mt-2",
              )}
            >
              {canPlaceOrders ? "Order more" : "Back to menu"}
            </button>
          </div>
        </>
      )}

      {open && (
        <DishSheet
          item={open}
          photos={config.photos}
          canOrder={canPlaceOrders}
          viewOnlyReason={viewOnlyReason}
          onClose={() => setOpen(null)}
          onAdd={add}
        />
      )}

      {flash && (
        <div role="status" className="fixed inset-x-0 top-4 z-[60] mx-auto w-fit max-w-[90vw] rounded-full bg-[#231d19] px-4 py-2.5 text-[13.5px] font-medium text-white shadow-lg">
          {flash}
        </div>
      )}
    </div>
  );
}
