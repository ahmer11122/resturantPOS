"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "@/lib/toast";
import { Award, Banknote, BookUser, CreditCard, Info, Landmark, Plus, Printer, Smartphone, Split, Ticket, TicketPercent, Trash2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { computeTotals, payWhenOf, usePos, type Order, type Totals } from "@/components/pos/pos-store";
import { orderLabel, toApiLinePayload, useOrderActions, type PayMethod } from "@/components/pos/use-order-actions";
import { askManagerToken } from "@/components/manager-approval";
import { useMenu } from "@/components/menu/menu-store";
import { apiGet, apiPost, ApiClientError, clearStableIdemKey, getStableIdemKey } from "@/lib/api-client";
import { flushOutbox, isLikelyNetworkError, listOutboxItems } from "@/lib/offline/queue";
import { GIFT_VOUCHERS, PROMO_CODES } from "@/lib/dish-media";
import { cleanMoneyInput, fmt, parseMoney } from "@/lib/format";
import { newId } from "@/lib/id";
import { payKindForMethod, type PayKind } from "@/lib/pricing";
import { useSession } from "@/lib/session";
import type { Settings } from "@/lib/settings";
import { billCode, dateText, formatPrintOutcome, orderCode, timeText, useServerSettings, useSettings, type PrintOutcomeEntry } from "@/lib/use-settings";
import { cn } from "@/lib/utils";

const rs = (n: number) => `Rs ${fmt(n)}`;

/** The ways to pay, each switched on or off in Settings › Payments. */
type Method = "cash" | "card" | "wallet" | "bank" | "account" | "coupon";
const CARD_BRANDS = ["Visa", "Mastercard", "UnionPay", "PayPak"] as const;
type CardBrand = (typeof CARD_BRANDS)[number];
type Wallet = "JazzCash" | "Easypaisa";

const METHODS: { id: Method; label: string; sub: string; icon: typeof Banknote }[] = [
  { id: "cash", label: "Cash", sub: "Notes & coins", icon: Banknote },
  { id: "card", label: "Bank card", sub: "Debit / credit", icon: CreditCard },
  { id: "wallet", label: "Wallet", sub: "Manual record", icon: Smartphone },
  { id: "bank", label: "Bank transfer", sub: "IBFT / Raast", icon: Landmark },
  { id: "account", label: "On account", sub: "Pay later", icon: BookUser },
  { id: "coupon", label: "Coupon", sub: "Code or voucher", icon: Ticket },
];

/** Short names for the “Paying by” buttons. */
const SHORT: Record<Method, string> = { cash: "Cash", card: "Card", wallet: "Wallet", bank: "Bank transfer", account: "On account", coupon: "Coupon" };

const methodOn = (m: Method, s: Settings) =>
  m === "cash" ? s.methods.cash : m === "card" ? s.methods.card : m === "wallet" ? s.methods.jazzcash || s.methods.easypaisa : m === "bank" ? s.methods.bank : m === "account" ? s.methods.credit : s.promoCodes;

/** Tax follows how the money is paid: card and wallets can carry the lower rate (Settings › Taxes). */
const kindOf = (m: Method | null): PayKind => (m === "card" ? "card" : m === "wallet" ? "wallet" : "cash");

/** Exact, then the round notes a customer is likely to hand over. */
function quickCash(due: number) {
  const ups = [500, 1000, 5000].map((step) => Math.ceil(due / step) * step);
  return [...new Set([due, ...ups])].filter((v) => v >= due).slice(0, 4);
}

interface Paid {
  order: Order;
  totals: Totals;
  voucher: { code: string; value: number } | null;
  loyaltyDiscount: number;
  loyaltyPointsRedeemed: number;
  depositCredit: number;
  promo: string | null;
  rest: { label: string; amount: number; tendered: number } | null;
  tip: number;
  time: string;
  cashierName: string;
}

interface CreditCustomerOption {
  id: string;
  name: string;
  phone: string;
  creditLimit: number;
  creditBalance: number;
  availableCredit: number;
}

type SplitApiMethod = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank" | "Account";

interface SplitTenderLeg {
  id: string;
  method: SplitApiMethod;
  amount: string;
  tendered: string;
  referenceNo: string;
}

interface ReservationDepositItem {
  id: string;
  tableNo: string | null;
  linkedOrderId: string | null;
  status: string;
  customerName: string;
  depositAmount: number;
  depositPaid: boolean;
  depositAppliedOrderId: string | null;
  depositRefundedAt: number | null;
}

/* ---------------------------------------------------------------- summary */

function SumRow({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", strong ? "text-[15px] font-semibold text-foreground" : "text-[13px] text-muted-foreground")}>
      <span>{label}</span>
      <span className={cn("tabular-nums", accent && "text-green-600")}>{value}</span>
    </div>
  );
}

/* Shared looks for the payment sheet: plain white cards on a warm grey, ink for what is chosen, orange only on the pay button. */
const CARD = "rounded-2xl border border-[#e7e1da] bg-white dark:border-white/10 dark:bg-white/[0.04]";
const CHOICE = "grid h-10 place-items-center rounded-lg border text-[13px] transition-colors";
const CHOICE_ON = "border-[#231d19] bg-[#231d19] font-semibold text-white dark:border-white dark:bg-white dark:text-[#231d19]";
const CHOICE_OFF = "border-[#e7e1da] text-[#3b332d] hover:border-[#cfc6bc] dark:border-white/10 dark:text-white/80 dark:hover:border-white/25";
const FIELD =
  "h-11 w-full rounded-lg border border-[#e7e1da] bg-white px-3.5 text-[13px] outline-none placeholder:text-[#a89c92] focus:border-[#231d19] dark:border-white/10 dark:bg-transparent dark:focus:border-white/40";

/** Every charge line the settings put on a bill, shared by the summary and the receipt. */
function chargeLines(t: Totals, order: Order, s: Settings, short = false) {
  const out: { label: string; value: string; accent?: boolean }[] = [];
  if (t.discount > 0) out.push({ label: `Discount (${order.discountPct}%)`, value: `−${fmt(t.discount)}`, accent: true });
  if (t.service > 0) out.push({ label: `Service (${t.servicePct}%)`, value: fmt(t.service) });
  if (t.packaging > 0) out.push({ label: "Packaging", value: fmt(t.packaging) });
  if (t.delivery > 0) out.push({ label: "Delivery fee", value: fmt(t.delivery) });
  if (t.freeDelivery) out.push({ label: "Delivery", value: "Free", accent: true });
  if (s.showTaxBreak || !short) out.push({ label: `${t.inclusive ? "Incl. sales tax" : "Sales tax"} (${t.taxPct}%)`, value: fmt(t.tax) });
  if (t.roundOff) out.push({ label: "Round off", value: `${t.roundOff > 0 ? "+" : "−"}${fmt(Math.abs(t.roundOff))}` });
  return out;
}

/** The left card: the order written out like a printed slip. */
function OrderSlip({
  order,
  totals,
  voucher,
  loyaltyDiscount = 0,
  loyaltyPoints = 0,
  depositCredit = 0,
  tip,
  tipPct,
}: {
  order: Order;
  totals: Totals;
  voucher: number;
  loyaltyDiscount?: number;
  loyaltyPoints?: number;
  depositCredit?: number;
  tip: number;
  tipPct: number;
}) {
  const s = useSettings();
  const now = new Date();
  const badge = order.type === "dine-in" ? (order.table ? `Table ${order.table}` : "Dine-in") : order.type === "takeaway" ? "Takeaway" : "Delivery";
  const who = order.type === "dine-in" ? `${order.guests} guest${order.guests === 1 ? "" : "s"}` : order.customer.name.trim() || (order.type === "takeaway" ? "Walk-in" : "Customer");
  const afterLoyalty = Math.max(0, totals.total - loyaltyDiscount);
  const appliedDeposit = Math.min(depositCredit, afterLoyalty);
  const afterDeposit = Math.max(0, afterLoyalty - appliedDeposit);
  return (
    <div className={cn(CARD, "flex min-h-0 flex-1 flex-col px-6 py-5")}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[17px] font-semibold">Order {orderCode(order.number, s)}</p>
        <span className="shrink-0 rounded-md border border-[#e7e1da] px-2 py-0.5 text-[12.5px] font-medium text-[#3b332d] dark:border-white/15 dark:text-white/80">{badge}</span>
      </div>
      <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
        {who}, {dateText(now, s)}, {timeText(now, s)}. {totals.items} item{totals.items === 1 ? "" : "s"}.
      </p>

      <ul className="mt-4 min-h-0 flex-1 space-y-3.5 overflow-y-auto border-t border-dashed border-[#dcd3c9] pt-4 [scrollbar-width:thin] dark:border-white/15">
        {order.lines.map((l) => (
          <li key={l.key} className="flex gap-3 text-[13.5px]">
            <span className="grid h-6 min-w-7 shrink-0 place-items-center rounded-md bg-[#f4f0ec] px-1 text-[12px] font-medium text-[#3b332d] tabular-nums dark:bg-white/10 dark:text-white/80">{l.qty}×</span>
            <span className="min-w-0 flex-1 leading-snug">
              <span className="block truncate font-medium">{l.name}</span>
              {(l.variant || l.modifiers.length > 0) && <span className="block truncate text-[12px] text-muted-foreground">{[l.variant, ...l.modifiers].filter(Boolean).join(" · ")}</span>}
            </span>
            <span className="tabular-nums">{fmt(l.qty * l.unitPrice)}</span>
          </li>
        ))}
      </ul>

      <div className="space-y-1.5 border-t border-dashed border-[#dcd3c9] pt-4 dark:border-white/15">
        <SumRow label="Subtotal" value={fmt(totals.subtotal)} />
        {chargeLines(totals, order, s).map((r) => (
          <SumRow key={r.label} label={r.label} value={r.value} accent={r.accent} />
        ))}
        {tip > 0 && <SumRow label={`Tip, ${tipPct}%`} value={fmt(tip)} />}
        <div className="pt-1.5">
          <SumRow label="Total" value={rs(totals.total + tip)} strong />
        </div>
        {loyaltyDiscount > 0 && <SumRow label={`Loyalty (${loyaltyPoints} pts)`} value={`−${fmt(loyaltyDiscount)}`} accent />}
        {appliedDeposit > 0 && <SumRow label="Reservation deposit" value={`−${fmt(appliedDeposit)}`} accent />}
        {voucher > 0 && <SumRow label="Gift voucher" value={`−${fmt(Math.min(voucher, afterDeposit))}`} accent />}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- browser pre-bill */

interface ActiveBranchInfo {
  name: string;
  address: string;
  phone: string;
  isOpen: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function openBrowserPreBill(order: Order, totals: Totals, s: Settings, branch: ActiveBranchInfo): boolean {
  if (typeof document === "undefined") return false;
  const now = new Date();
  const title = s.receiptName || s.name || "Restaurant";
  const where = order.type === "dine-in" ? (order.table ? `Table ${order.table}` : "Dine-in") : orderLabel(order);
  const rowsHtml = order.lines
    .map((l) => {
      const detail = [l.variant, ...l.modifiers].filter(Boolean).join(" · ");
      return `<tr><td style="padding:2px 0;vertical-align:top;">${l.qty}× ${escapeHtml(l.name)}${detail ? `<div style="font-size:10px;color:#555;">${escapeHtml(detail)}</div>` : ""}${l.note ? `<div style="font-size:10px;color:#555;">Note: ${escapeHtml(l.note)}</div>` : ""}</td><td style="padding:2px 0;text-align:right;vertical-align:top;white-space:nowrap;">${escapeHtml(fmt(l.qty * l.unitPrice))}</td></tr>`;
    })
    .join("");
  const chargesHtml = chargeLines(totals, order, s)
    .map((r) => `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>${escapeHtml(r.label)}</span><span>${escapeHtml(r.value)}</span></div>`)
    .join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Pre-bill ${escapeHtml(billCode(order.number, s))}</title><style>@page{margin:6mm}body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#111;margin:0;padding:8px;width:${s.paper === "58" ? "58mm" : "76mm"}}hr{border:0;border-top:1px dashed #666;margin:6px 0}.banner{text-align:center;font-weight:700;font-size:11px;border:1px solid #111;padding:4px 6px;margin:6px 0;letter-spacing:.04em}</style></head><body><div class="banner">PRE-BILL · NOT A TAX RECEIPT</div><div style="text-align:center;font-size:13px;font-weight:700;">${escapeHtml(title.toUpperCase())}</div>${branch.name ? `<div style="text-align:center;font-size:11px;">${escapeHtml(branch.name)}</div>` : ""}${s.showAddress && branch.address ? `<div style="text-align:center;font-size:10px;color:#555;">${escapeHtml(branch.address)}${branch.phone ? ` · Tel ${escapeHtml(branch.phone)}` : ""}</div>` : ""}<hr/><div style="font-size:11px;"><div>Check: <strong>${escapeHtml(billCode(order.number, s))}</strong></div><div>Order: ${escapeHtml(where)}</div><div>Date: ${escapeHtml(`${dateText(now, s)} ${timeText(now, s)}`)}</div></div><hr/><table style="width:100%;border-collapse:collapse;font-size:11px;"><tbody>${rowsHtml}</tbody></table><hr/><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700;"><span>Subtotal</span><span>${escapeHtml(fmt(totals.subtotal))}</span></div>${chargesHtml}<div style="display:flex;justify-content:space-between;font-size:14px;font-weight:700;border-top:2px double #111;border-bottom:2px double #111;padding:4px 0;margin-top:6px;"><span>EST. TOTAL</span><span>${escapeHtml(rs(totals.total))}</span></div><div class="banner" style="margin-top:10px;">PRE-BILL · NOT A TAX RECEIPT</div></body></html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return false;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(() => iframe.remove(), 1000);
    }
  }, 50);
  return true;
}

/* ---------------------------------------------------------------- receipt */

const URDU_THANKS = "تشریف آوری کا شکریہ! دوبارہ ضرور آئیں";

/** The receipt as Settings › Billing & receipt lays it out: name, address, tax numbers, lines and footer — drawn as the printed paper slip. */
function Receipt({ paid, branch }: { paid: Paid; branch: ActiveBranchInfo }) {
  const s = useSettings();
  const { order, totals } = paid;
  const voucherUsed = paid.voucher ? Math.min(paid.voucher.value, totals.total) : 0;
  const rule = "border-t border-dashed border-[#bdb5ad]";
  return (
    <div className="[filter:drop-shadow(0_1px_1px_rgba(35,29,25,0.08))_drop-shadow(0_6px_14px_rgba(35,29,25,0.08))] print:[filter:none]">
      <div className={cn("receipt bg-white px-5 pt-6 pb-4 font-mono text-[11.5px] leading-[1.55] text-[#231d19]", s.paper === "58" ? "w-[236px]" : "w-[300px]")}>
        <div className="text-center">
          <p className="text-[14px] font-bold tracking-wide uppercase">{s.receiptName || s.name}</p>
          {branch.name && <p>{branch.name}</p>}
          {s.showAddress && (branch.address || branch.phone) && (
            <p className="text-[#5e554d]">
              {branch.address}
              {branch.address && branch.phone && <br />}
              {branch.phone ? `Tel ${branch.phone}` : ""}
            </p>
          )}
          {s.showNtn && (
            <p className="text-[#5e554d]">
              NTN {s.ntn} · {s.authority} {s.praNo}
            </p>
          )}
        </div>

        <div className={cn(rule, "mt-3 space-y-0.5 pt-2")}>
          <Line label="Invoice" value={billCode(order.number, s)} />
          <Line label="Date" value={`${dateText(new Date(), s)} ${paid.time}`} />
          <Line label="Order" value={orderLabel(order)} />
          {s.showWaiter && <Line label="Cashier" value={`${paid.cashierName}${order.type === "dine-in" && order.guests ? ` · ${order.guests} guests` : ""}`} />}
        </div>

        <div className={cn(rule, "mt-2 pt-2")}>
          <div className="flex justify-between border-b border-dashed border-[#bdb5ad] pb-1 text-[11.5px] font-bold tracking-wider uppercase">
            <span>Item</span>
            <span>Amount</span>
          </div>
          <div className="mt-1.5 space-y-1">
            {order.lines.map((l) => (
              <div key={l.key}>
                <div className="flex justify-between gap-3">
                  <span className="min-w-0">
                    {l.qty} × {l.name}
                    {l.variant ? ` (${l.variant})` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums">{fmt(l.qty * l.unitPrice)}</span>
                </div>
                {l.qty > 1 && <p className="pl-4 text-[#5e554d]">@ {fmt(l.unitPrice)} each</p>}
                {s.showNotes && l.note && <p className="pl-4 text-[#5e554d]">↳ {l.note}</p>}
              </div>
            ))}
          </div>
        </div>

        <div className={cn(rule, "mt-2 space-y-0.5 pt-2")}>
          <Line label="Subtotal" value={fmt(totals.subtotal)} strong />
          {chargeLines(totals, order, s, true).map((r) => (
            <Line key={r.label} label={r.label === `Discount (${order.discountPct}%)` && paid.promo ? `Discount ${paid.promo} (${order.discountPct}%)` : r.label} value={r.value} />
          ))}
        </div>
        <div className="mt-2 flex justify-between border-y-2 border-double border-[#231d19] py-1.5 text-[14px] font-bold">
          <span>TOTAL</span>
          <span className="tabular-nums">{rs(totals.total)}</span>
        </div>
        <div className="mt-2 space-y-0.5">
          {!s.showTaxBreak && <p className="text-right text-[#5e554d]">incl. {fmt(totals.tax)} sales tax</p>}
          {paid.loyaltyDiscount > 0 && <Line label={`Loyalty (${paid.loyaltyPointsRedeemed} pts)`} value={`−${fmt(paid.loyaltyDiscount)}`} />}
          {paid.depositCredit > 0 && <Line label="Reservation deposit" value={`−${fmt(paid.depositCredit)}`} />}
          {paid.voucher && <Line label={`Voucher ${paid.voucher.code}`} value={fmt(voucherUsed)} />}
          {paid.tip > 0 && <Line label="Tip" value={fmt(paid.tip)} />}
          {paid.rest && <Line label={paid.rest.label} value={fmt(paid.rest.tendered)} />}
          {paid.rest && paid.rest.tendered > paid.rest.amount + paid.tip && <Line label="Change" value={fmt(paid.rest.tendered - paid.rest.amount - paid.tip)} />}
        </div>

        {s.showQr && (
          <div className={cn(rule, "mt-3 pt-3 text-center")}>
            <p className="text-[10.5px] text-[#5e554d]">
              Local receipt · {s.authority} e-invoicing not connected
            </p>
          </div>
        )}
        <div className={cn(rule, "mt-3 space-y-1 pt-3 text-center text-[#5e554d]")}>
          {s.footerLang !== "ur" && s.footer && <p>{s.footer}</p>}
          {s.footerLang !== "en" && (
            <p dir="rtl" lang="ur" className="font-sans">
              {URDU_THANKS}
            </p>
          )}
        </div>
      </div>
      {/* the torn edge where the printer cut the paper */}
      <div aria-hidden className="h-2 w-full bg-[linear-gradient(135deg,#fff_50%,transparent_50%),linear-gradient(-135deg,#fff_50%,transparent_50%)] bg-[length:10px_10px] bg-repeat-x print:hidden" />
    </div>
  );
}

/** Shows the whole slip at once: when the window is too short it shrinks the slip to fit, the way a print preview does. */
function FitSlip({ children, reserve }: { children: React.ReactNode; reserve: number }) {
  const slip = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ scale: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = slip.current;
    if (!el) return;
    const fit = () => {
      const room = Math.min(window.innerHeight * 0.92, 900) - reserve;
      const scale = Math.min(1, room / el.offsetHeight);
      setSize({ scale, w: el.offsetWidth * scale, h: el.offsetHeight * scale });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [reserve]);
  return (
    <div className="relative mx-auto overflow-hidden print:overflow-visible" style={size ? { width: size.w, height: size.h } : undefined}>
      <div ref={slip} style={{ transform: `scale(${size?.scale ?? 1})`, transformOrigin: "top left" }} className="w-max print:!transform-none">
        {children}
      </div>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "text-[12.5px] font-bold")}>
      <span className="truncate">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/* ---------------------------------------------------------------- method panels */

function CashPanel({ due, tendered, setTendered, onEnter, quick }: { due: number; tendered: string; setTendered: (v: string) => void; onEnter: () => void; quick: boolean }) {
  const cash = parseMoney(tendered);
  const short = cash > 0 && cash < due;
  return (
    <div className="space-y-3">
      <label className="block space-y-1.5">
        <span className="text-[13px] font-medium">Cash received</span>
        <div className="flex h-12 items-center gap-2 rounded-lg border border-[#e7e1da] px-4 focus-within:border-[#231d19] dark:border-white/10 dark:focus-within:border-white/40">
          <span className="text-[13px] text-muted-foreground">Rs</span>
          <input
            autoFocus
            inputMode="decimal"
            value={tendered}
            onChange={(e) => setTendered(cleanMoneyInput(e.target.value))}
            onKeyDown={(e) => e.key === "Enter" && onEnter()}
            placeholder={fmt(due)}
            className="h-full min-w-0 flex-1 bg-transparent text-[18px] font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-[#c9bfb5]"
          />
        </div>
      </label>
      {/* Settings › Payments › quick cash buttons */}
      {quick && (
        <div className="grid grid-cols-4 gap-1.5">
          {quickCash(due).map((v, i) => (
            <button key={v} type="button" onClick={() => setTendered(String(v))} className={cn(CHOICE, "tabular-nums", cash === v ? CHOICE_ON : CHOICE_OFF)}>
              {i === 0 ? "Exact" : fmt(v)}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-baseline justify-between border-t border-dashed border-[#dcd3c9] pt-3 dark:border-white/15">
        <span className="text-[13px] text-muted-foreground">{short ? "Still short" : "Change to give"}</span>
        <span className={cn("text-[20px] font-semibold tabular-nums", short && "text-red-600")}>{short ? rs(due - cash) : rs(Math.max(0, cash - due))}</span>
      </div>
    </div>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((b) => (
        <button key={b} type="button" role="radio" aria-checked={value === b} onClick={() => onChange(b)} className={cn(CHOICE, "h-9 truncate px-1 text-[12px]", value === b ? CHOICE_ON : CHOICE_OFF)}>
          {b}
        </button>
      ))}
    </div>
  );
}

/** The dashed “what to do now” box from the chosen design: one icon, one line, one hint. */
function Prompt({ icon: Icon, title, children, grow }: { icon: typeof Banknote; title: string; children?: React.ReactNode; grow?: boolean }) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-xl border border-dashed border-[#d6ccc1] px-6 py-5 text-center dark:border-white/15", grow && "min-h-[140px] flex-1")}>
      <Icon className="size-6 text-[#3b332d] dark:text-white/80" strokeWidth={1.6} />
      <p className="mt-2 text-[14.5px] font-semibold">{title}</p>
      {children && <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{children}</div>}
    </div>
  );
}

function CardPanel({ due, brand, setBrand, approval, setApproval }: { due: number; brand: CardBrand; setBrand: (b: CardBrand) => void; approval: string; setApproval: (v: string) => void }) {
  return (
    <div className="flex flex-1 flex-col gap-3">
      <Prompt icon={CreditCard} title="Tap, insert or swipe the card" grow>
        Charge <span className="tabular-nums">{rs(due)}</span> on the card machine, then confirm here
      </Prompt>
      <div className="grid gap-2">
        <Seg value={brand} options={CARD_BRANDS} onChange={setBrand} />
        <input
          value={approval}
          onChange={(e) => setApproval(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
          placeholder="Approval code"
          aria-label="Approval code from the card slip (optional)"
          className={cn(FIELD, "h-9 tracking-wider uppercase placeholder:tracking-normal placeholder:normal-case")}
        />
      </div>
    </div>
  );
}

function InfoPanel({ icon: Icon, children }: { icon: typeof Banknote; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 rounded-xl border border-dashed border-[#d6ccc1] p-3.5 text-[12.5px] leading-relaxed text-muted-foreground dark:border-white/15">
      <Icon className="mt-0.5 size-4 shrink-0 text-foreground" />
      <div>{children}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- modal body */

function PaymentBody({ onClose, onPaid }: { onClose: () => void; onPaid: () => void }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const isAuthed = Boolean(session && !session.locked);
  const { items: menu } = useMenu();
  const { dispatch, awaitSync } = usePos();
  const { order, completePayment } = useOrderActions();
  const s = useSettings();
  const serverSettings = useServerSettings();
  const activeBranchCfg = session?.branchId ? s.branches[session.branchId] : undefined;
  const branch: ActiveBranchInfo = {
    name: serverSettings.data?.branch?.name ?? "",
    address: serverSettings.data?.branch?.address ?? activeBranchCfg?.address ?? "",
    phone: serverSettings.data?.branch?.phone ?? activeBranchCfg?.phone ?? s.phone ?? "",
    isOpen: serverSettings.data?.branch?.isOpen ?? activeBranchCfg?.open ?? true,
  };
  const branchPaused = isAuthed && branch.isOpen === false && !order.serverId;
  const shiftQuery = useQuery({
    queryKey: ["shift", "current"],
    queryFn: () => apiGet<{ shift: { id: string; status: string } | null }>("/api/shifts/current"),
    enabled: isAuthed,
    staleTime: 10_000,
  });
  const creditCustomersQuery = useQuery({
    queryKey: ["customers", "credit"],
    queryFn: () => apiGet<{ customers: CreditCustomerOption[] }>("/api/customers?creditOnly=1"),
    enabled: isAuthed && s.methods.credit,
    staleTime: 30_000,
  });
  const creditCustomers = creditCustomersQuery.data?.customers ?? [];
  const shiftOpen = !isAuthed || !shiftQuery.isSuccess || Boolean(shiftQuery.data?.shift);
  const methods = METHODS.filter((m) => methodOn(m.id, s));
  const wallets = (["JazzCash", "Easypaisa"] as const).filter((w) => (w === "JazzCash" ? s.methods.jazzcash : s.methods.easypaisa));
  const restOptions = methods.filter((m) => m.id === "cash" || m.id === "card");
  const [picked, setMethod] = useState<Method | null>(null);
  const method: Method | null = picked && methods.some((m) => m.id === picked) ? picked : (methods[0]?.id ?? null);
  // what pays whatever a gift voucher leaves over
  const [restPicked, setRestMethod] = useState<"cash" | "card">("cash");
  const restMethod = restOptions.some((m) => m.id === restPicked) ? restPicked : ((restOptions[0]?.id as "cash" | "card" | undefined) ?? "cash");
  const [tendered, setTendered] = useState("");
  const [brand, setBrand] = useState<CardBrand>("Visa");
  const [wallet, setWallet] = useState<Wallet>("JazzCash");
  const [approval, setApproval] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [code, setCode] = useState("");
  const [promo, setPromo] = useState<string | null>(null);
  const [voucher, setVoucher] = useState<{ code: string; value: number } | null>(null);
  const [tipPct, setTipPct] = useState(0);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitLegs, setSplitLegs] = useState<SplitTenderLeg[]>([]);
  const [redeemInput, setRedeemInput] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [validatingCode, setValidatingCode] = useState(false);
  const [paid, setPaid] = useState<Paid | null>(null);

  const enabledSplitMethods: SplitApiMethod[] = (
    [
      s.methods.cash ? "Cash" : null,
      s.methods.card ? "Card" : null,
      s.methods.jazzcash ? "JazzCash" : null,
      s.methods.easypaisa ? "Easypaisa" : null,
      s.methods.bank ? "Bank" : null,
      s.methods.credit ? "Account" : null,
    ].filter((m): m is SplitApiMethod => m !== null)
  );

  // Lookup unapplied paid reservation deposit for this dine-in order / table
  const reservationsQuery = useQuery({
    queryKey: ["reservations", "deposit-check", order.serverId ?? order.table],
    queryFn: () => apiGet<{ reservations: ReservationDepositItem[] }>("/api/reservations"),
    enabled: Boolean(isAuthed && order.type === "dine-in" && (order.serverId || order.table)),
    staleTime: 10_000,
  });
  const matchingDeposit = (() => {
    const list = reservationsQuery.data?.reservations ?? [];
    const usable = list.filter(
      (r) =>
        r.depositPaid &&
        r.depositAmount > 0 &&
        !r.depositAppliedOrderId &&
        !r.depositRefundedAt,
    );
    if (order.serverId) {
      const direct = usable.find((r) => r.linkedOrderId === order.serverId);
      if (direct) return direct;
    }
    if (order.table) {
      return (
        usable.find((r) => r.tableNo === order.table && r.status === "arrived") ?? null
      );
    }
    return null;
  })();

  const matchedCustomer =
    creditCustomers.find((c) => c.id === selectedCustomerId) ??
    (order.customer.id ? creditCustomers.find((c) => c.id === order.customer.id) : undefined) ??
    creditCustomers.find(
      (c) =>
        order.customer.name.trim().length > 0 &&
        c.name.toLowerCase() === order.customer.name.trim().toLowerCase(),
    ) ??
    null;

  const linkedCustomerId = selectedCustomerId || order.customer.id || matchedCustomer?.id || "";
  const loyaltyQuery = useQuery({
    queryKey: ["customers", "detail", linkedCustomerId],
    queryFn: () =>
      apiGet<{ customer: { id: string; name: string; loyaltyPoints: number } }>(
        `/api/customers/${encodeURIComponent(linkedCustomerId)}`,
      ),
    enabled: Boolean(isAuthed && s.loyalty && linkedCustomerId),
    staleTime: 10_000,
  });
  const availableLoyaltyPts =
    loyaltyQuery.data?.customer?.loyaltyPoints ?? order.customer.loyaltyPoints ?? 0;

  const voucherValue = voucher?.value ?? 0;
  // Exact tax rate rule: split pay uses non-cash rate only when EVERY leg is non-cash card/wallet
  const payingBy: Method | null = method === "coupon" ? restMethod : method;
  const effectivePayKind: PayKind =
    splitOpen && splitLegs.length > 0
      ? splitLegs.every((l) => payKindForMethod(l.method) !== "cash")
        ? payKindForMethod(splitLegs[0].method)
        : "cash"
      : kindOf(payingBy);
  const totals = computeTotals(order, { s, pay: effectivePayKind });

  const maxRedeemPts = Math.min(
    availableLoyaltyPts,
    Math.floor((totals.subtotal * s.loyaltyMaxRedeemPct) / 100),
  );
  const showLoyaltyControl = Boolean(
    isAuthed && s.loyalty && linkedCustomerId && availableLoyaltyPts >= 50 && maxRedeemPts >= 50,
  );
  const parsedRedeem = parseMoney(redeemInput);
  const redeemError =
    showLoyaltyControl && parsedRedeem > 0 && parsedRedeem < 50
      ? "Minimum 50 points to redeem"
      : showLoyaltyControl && parsedRedeem > maxRedeemPts
        ? `Max ${maxRedeemPts} pts (${s.loyaltyMaxRedeemPct}% of subtotal)`
        : null;
  const validRedeemPoints = showLoyaltyControl && !redeemError ? parsedRedeem : 0;

  const afterLoyalty = Math.max(0, totals.total - validRedeemPoints);
  const depositCreditAmount = matchingDeposit
    ? Math.min(matchingDeposit.depositAmount, afterLoyalty)
    : 0;
  const afterDeposit = Math.max(0, afterLoyalty - depositCreditAmount);
  const appliedVoucherValue = Math.min(voucherValue, afterDeposit);
  const due = Math.max(0, afterDeposit - appliedVoucherValue);

  // which way the money (if any is left) is collected
  const via: Method | null = due === 0 ? null : payingBy;
  const tip =
    s.tips &&
    ((splitOpen && splitLegs.some((l) => payKindForMethod(l.method) !== "cash")) ||
      (!splitOpen && (via === "card" || via === "wallet")))
      ? Math.round((due * tipPct) / 100)
      : 0;
  const cash = parseMoney(tendered);
  const charge = due + tip;

  const splitSum = splitLegs.reduce((acc, l) => acc + parseMoney(l.amount), 0);
  const splitRemaining = charge - splitSum;
  const splitHasAccount = splitLegs.some((l) => l.method === "Account");
  const splitAccountAmount = splitLegs
    .filter((l) => l.method === "Account")
    .reduce((acc, l) => acc + parseMoney(l.amount), 0);
  const splitCashOk = splitLegs.every((l) => {
    if (l.method !== "Cash" || !l.tendered.trim()) return true;
    return parseMoney(l.tendered) >= parseMoney(l.amount);
  });
  const accountAmountToCheck = splitOpen ? splitAccountAmount : due;
  const accountOk =
    (splitOpen ? !splitHasAccount : via !== "account") ||
    (creditCustomers.length > 0
      ? Boolean(matchedCustomer && accountAmountToCheck <= matchedCustomer.availableCredit)
      : Boolean(order.customer.name.trim()) && accountAmountToCheck <= s.creditLimit);

  const splitValid =
    splitLegs.length >= 1 &&
    splitLegs.every((l) => parseMoney(l.amount) > 0) &&
    splitRemaining === 0 &&
    splitCashOk &&
    accountOk;

  const ready =
    !submitting &&
    !redeemError &&
    shiftOpen &&
    !branchPaused &&
    method !== null &&
    (splitOpen && due > 0 ? splitValid : (via !== "cash" || cash >= due) && accountOk);
  const walletName: Wallet = wallets.includes(wallet as never) ? wallet : (wallets[0] ?? "JazzCash");

  const initSplitLegs = (targetCharge: number): SplitTenderLeg[] => {
    const firstMethod = enabledSplitMethods[0] ?? "Cash";
    const secondMethod =
      enabledSplitMethods.find((m) => m !== firstMethod) ?? firstMethod;
    const half = Math.floor(targetCharge / 2);
    return [
      { id: newId(), method: firstMethod, amount: String(half), tendered: "", referenceNo: "" },
      {
        id: newId(),
        method: secondMethod,
        amount: String(targetCharge - half),
        tendered: "",
        referenceNo: "",
      },
    ];
  };

  const toggleSplitMode = () => {
    if (splitOpen) {
      setSplitOpen(false);
      return;
    }
    setSplitOpen(true);
    setSplitLegs(initSplitLegs(charge));
  };

  const equalizeSplitLegs = () => {
    if (splitLegs.length === 0) return;
    const base = Math.floor(charge / splitLegs.length);
    setSplitLegs((prev) =>
      prev.map((l, idx) => ({
        ...l,
        amount: String(idx === prev.length - 1 ? charge - base * (prev.length - 1) : base),
      })),
    );
  };

  const updateSplitLeg = (id: string, patch: Partial<SplitTenderLeg>) => {
    setSplitLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const addSplitLeg = () => {
    const nextMethod =
      enabledSplitMethods.find((m) => !splitLegs.some((l) => l.method === m)) ??
      enabledSplitMethods[0] ??
      "Cash";
    const rem = Math.max(0, charge - splitSum);
    setSplitLegs((prev) => [
      ...prev,
      { id: newId(), method: nextMethod, amount: rem > 0 ? String(rem) : "", tendered: "", referenceNo: "" },
    ]);
  };

  const removeSplitLeg = (id: string) => {
    setSplitLegs((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));
  };

  const applyCode = async () => {
    const key = code.trim().toUpperCase();
    if (!key || validatingCode) return;

    if (!isAuthed) {
      if (PROMO_CODES[key]) {
        dispatch({ type: "discount", value: PROMO_CODES[key].pct });
        setPromo(key);
        toast.success(`${key} applied`, { description: PROMO_CODES[key].label });
      } else if (GIFT_VOUCHERS[key]) {
        if (voucher) return toast.error("One gift voucher per bill");
        setVoucher({ code: key, value: GIFT_VOUCHERS[key].value });
        toast.success(`${key} applied`, { description: GIFT_VOUCHERS[key].label });
      } else {
        return toast.error("Coupon not valid", { description: "Check the code and try again." });
      }
      setCode("");
      return;
    }

    setValidatingCode(true);
    try {
      try {
        const res = await apiPost<{
          promo: { code: string; discountPct: number; minOrder: number };
        }>("/api/promos/validate", { code: key, subtotal: totals.subtotal });
        dispatch({ type: "discount", value: res.promo.discountPct });
        setPromo(res.promo.code);
        toast.success(`${res.promo.code} applied`, {
          description: `${res.promo.discountPct}% off the bill`,
        });
        setCode("");
        return;
      } catch (err) {
        if (err instanceof ApiClientError && err.code === "PROMO_MIN_ORDER") {
          toast.error(err.message);
          return;
        }
      }

      try {
        if (voucher) {
          toast.error("One gift voucher per bill");
          return;
        }
        const res = await apiPost<{
          voucher: { code: string; remainingValue: number };
        }>("/api/vouchers/validate", { code: key });
        setVoucher({ code: res.voucher.code, value: res.voucher.remainingValue });
        toast.success(`${res.voucher.code} applied`, {
          description: `Gift voucher balance ${rs(res.voucher.remainingValue)}`,
        });
        setCode("");
      } catch (err) {
        const msg = err instanceof ApiClientError ? err.message : "Coupon not valid";
        toast.error(msg);
      }
    } finally {
      setValidatingCode(false);
    }
  };

  const removePromo = () => {
    dispatch({ type: "discount", value: 0 });
    setPromo(null);
  };

  const printBill = async () => {
    const serverId = order.serverId;
    if (!serverId) {
      const opened = openBrowserPreBill(order, totals, s, branch);
      if (opened) {
        toast("Order not sent yet — opened browser pre-bill", {
          description: "Marked PRE-BILL · NOT A TAX RECEIPT.",
        });
      } else {
        toast.error("Could not open browser pre-bill");
      }
      return;
    }

    try {
      const res = await apiPost<{
        ok: boolean;
        error?: string;
        results?: PrintOutcomeEntry[];
        warnings?: string[];
      }>(`/api/bills/${encodeURIComponent(serverId)}/print`, {});
      const results = res.results ?? [];
      const noConfiguredPrinter =
        results.length === 0 ||
        results.every(
          (r) =>
            !r.ok &&
            /no enabled receipt printer/i.test(r.error ?? ""),
        );
      if (noConfiguredPrinter) {
        const opened = openBrowserPreBill(order, totals, s, branch);
        if (opened) {
          toast("No receipt printer configured — opened browser pre-bill", {
            description: "Marked PRE-BILL · NOT A TAX RECEIPT.",
          });
        } else {
          toast.error("No receipt printer configured");
        }
        return;
      }

      const outcome = formatPrintOutcome(results);
      if (!res.ok) {
        toast.error("Pre-bill print failed", {
          description: outcome.summary || res.error || res.warnings?.[0],
          action: {
            label: "Retry",
            onClick: () => {
              void printBill();
            },
          },
        });
        return;
      }
      toast.success(`Pre-bill ${billCode(order.number, s)} sent`, {
        description: outcome.summary,
      });
    } catch (err) {
      toast.error("Pre-bill print failed", {
        description: err instanceof ApiClientError ? err.message : "Check the counter printer.",
        action: {
          label: "Retry",
          onClick: () => {
            void printBill();
          },
        },
      });
    }
  };

  const pay = async () => {
    if (!ready) return;
    if (!shiftOpen) {
      toast.error("Open a shift before taking payment");
      return;
    }
    if (branchPaused) {
      toast.error("Branch is paused — reopen it in Settings before creating new orders");
      return;
    }

    const primaryApiMethod =
      via === "card"
        ? "Card"
        : via === "wallet"
          ? walletName
          : via === "bank"
            ? "Bank"
            : via === "account"
              ? "Account"
              : "Cash";

    let syncedToServer = false;
    let finalOrder = order;
    let finalTotals = totals;
    let payPrintWarnings: string[] = [];
    let payPrintResults: PrintOutcomeEntry[] | undefined;
    let paidServerOrderId: string | undefined = order.serverId;

    if (isAuthed) {
      setSubmitting(true);
      let activeIdem: { scope: string; payload: unknown } | null = null;
      try {
        if (order.pendingSync && order.serverId) {
          await flushOutbox({ force: true });
          const remaining = await listOutboxItems();
          if (remaining.some((i) => i.orderId === order.serverId)) {
            toast.error("Order is still pending sync", {
              description: "Wait for it to finish syncing before taking payment.",
            });
            setSubmitting(false);
            return;
          }
        }
        const syncedId = await awaitSync(order.number);
        let serverOrderId = order.serverId ?? syncedId ?? undefined;
        if (!serverOrderId) {
          const createPayload = {
            id: order.draftId ?? newId(),
            serviceType: order.type,
            payWhen: payWhenOf(order),
            tableNo: order.type === "dine-in" ? (order.table ?? undefined) : undefined,
            customerId: linkedCustomerId || undefined,
            customerName: matchedCustomer?.name ?? order.customer.name,
            guests: order.guests,
            deliveryPhone: order.customer.phone,
            deliveryAddress: order.customer.address,
            deliveryZoneId: order.type === "delivery" ? (order.deliveryZoneId ?? undefined) : undefined,
            sendNow: true,
            lines: order.lines.map((l) => toApiLinePayload(l, l.qty, menu)),
          };
          const createKey = getStableIdemKey("create_order", createPayload);
          activeIdem = { scope: "create_order", payload: createPayload };
          const created = await apiPost<{
            order: {
              id: string;
              billNo: number;
              lines?: Array<{ id: string; unitPrice?: number; detail?: string }>;
            };
          }>("/api/orders", createPayload, { idempotencyKey: createKey });
          clearStableIdemKey("create_order", createPayload);
          activeIdem = null;
          serverOrderId = created.order.id;
          paidServerOrderId = serverOrderId;
          finalOrder = { ...order, serverId: serverOrderId, number: created.order.billNo };
          dispatch({ type: "markSent" });
          dispatch({
            type: "bindServer",
            localNumber: order.number,
            serverId: created.order.id,
            billNo: created.order.billNo,
            pendingSync: false,
            serverDiscountPct: 0,
            lineIds: order.lines
              .map((l, idx) => ({
                key: l.key,
                serverLineId: created.order.lines?.[idx]?.id ?? "",
                unitPrice: created.order.lines?.[idx]?.unitPrice,
                detail: created.order.lines?.[idx]?.detail,
              }))
              .filter((x) => x.serverLineId),
          });
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
        } else {
          const unsentLines = order.lines.filter((l) => l.qty > l.sentQty);
          if (unsentLines.length > 0) {
            const lineIncrements = unsentLines
              .filter((l) => l.serverLineId)
              .map((l) => ({ lineId: l.serverLineId!, addQty: l.qty - l.sentQty }));
            const newUnsentLines = unsentLines.filter((l) => !l.serverLineId);
            const newLines = newUnsentLines.map((l) => toApiLinePayload(l, l.qty - l.sentQty, menu));
            const roundPayload = { lines: newLines, lineIncrements };
            const roundScope = `send_round:${serverOrderId}`;
            const roundKey = getStableIdemKey(roundScope, roundPayload);
            activeIdem = { scope: roundScope, payload: roundPayload };
            const roundRes = await apiPost<{
              order?: {
                id: string;
                billNo: number;
                lines: Array<{ id: string; unitPrice?: number; detail?: string }>;
              };
            }>(`/api/orders/${encodeURIComponent(serverOrderId)}/send-round`, roundPayload, {
              idempotencyKey: roundKey,
            });
            clearStableIdemKey(roundScope, roundPayload);
            activeIdem = null;
            dispatch({ type: "markSent" });
            if (roundRes.order?.lines && newUnsentLines.length > 0) {
              const tail = roundRes.order.lines.slice(-newUnsentLines.length);
              dispatch({
                type: "bindServer",
                localNumber: order.number,
                serverId: roundRes.order.id,
                billNo: roundRes.order.billNo,
                pendingSync: false,
                lineIds: newUnsentLines
                  .map((l, idx) => ({
                    key: l.key,
                    serverLineId: tail[idx]?.id ?? "",
                    unitPrice: tail[idx]?.unitPrice,
                    detail: tail[idx]?.detail,
                  }))
                  .filter((x) => x.serverLineId),
              });
            }
            void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
            void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
          }
          paidServerOrderId = serverOrderId;
        }

        const effectiveDiscountPct = promo ? undefined : order.discountPct;
        const needsDiscountToken =
          effectiveDiscountPct !== undefined &&
          effectiveDiscountPct > 0 &&
          order.serverDiscountPct !== effectiveDiscountPct &&
          session?.member?.role !== "manager" &&
          (!session?.perms?.includes("discounts") || effectiveDiscountPct > s.discountMax);

        let payApprovalToken: string | undefined;
        if (needsDiscountToken) {
          if (
            order.discountApproval &&
            order.discountApproval.pct === effectiveDiscountPct &&
            order.discountApproval.expiresAt > Date.now() + 2_000
          ) {
            payApprovalToken = order.discountApproval.token;
            dispatch({ type: "discount", value: order.discountPct, approval: undefined });
          } else {
            const approved = await askManagerToken({
              title: `Approve ${effectiveDiscountPct}% discount`,
              detail: orderLabel(order),
              action: "discount",
              entityId: serverOrderId,
              params: { discountPct: effectiveDiscountPct },
            });
            if (!approved) {
              setSubmitting(false);
              return;
            }
            payApprovalToken = approved.approvalToken;
          }
        }

        const apiSplitPayments =
          splitOpen && due > 0
            ? splitLegs.map((leg) => ({
                method: leg.method,
                amount: parseMoney(leg.amount),
                ...(leg.method === "Cash" && leg.tendered.trim()
                  ? { tendered: parseMoney(leg.tendered) }
                  : {}),
                referenceNo: leg.referenceNo.trim(),
              }))
            : undefined;

        const payPayload = {
          ...(apiSplitPayments
            ? { payments: apiSplitPayments }
            : {
                method: primaryApiMethod,
                tendered: via === "cash" ? cash : undefined,
                referenceNo: via === "card" ? [brand, approval].filter(Boolean).join(" ") : "",
              }),
          voucherCode: voucher?.code,
          promoCode: promo ?? undefined,
          discountPct: effectiveDiscountPct,
          tipAmount: tip,
          redeemPoints: validRedeemPoints,
          customerId: linkedCustomerId || undefined,
        };
        const payScope = `pay_order:${serverOrderId}`;
        const payKey = getStableIdemKey(payScope, payPayload);
        activeIdem = { scope: payScope, payload: payPayload };

        const payRes = await apiPost<{
          order: {
            id: string;
            billNo: number;
            subtotal: number;
            discountAmount: number;
            serviceCharge: number;
            packagingFee: number;
            deliveryFee: number;
            taxBps: number;
            taxAmount: number;
            roundOff: number;
            total: number;
            loyaltyPointsRedeemed?: number;
            loyaltyDiscountAmount?: number;
            depositCreditAmount?: number;
          };
          printWarnings?: string[];
          printResults?: PrintOutcomeEntry[];
        }>(`/api/orders/${encodeURIComponent(serverOrderId)}/pay`, payPayload, {
          idempotencyKey: payKey,
          approvalToken: payApprovalToken,
        });
        clearStableIdemKey(payScope, payPayload);
        activeIdem = null;

        payPrintWarnings = payRes.printWarnings ?? [];
        payPrintResults = payRes.printResults;
        paidServerOrderId = payRes.order.id;

        finalTotals = {
          ...totals,
          subtotal: payRes.order.subtotal,
          discount: payRes.order.discountAmount,
          service: payRes.order.serviceCharge,
          packaging: payRes.order.packagingFee,
          delivery: payRes.order.deliveryFee,
          tax: payRes.order.taxAmount,
          taxPct: payRes.order.taxBps / 100,
          roundOff: payRes.order.roundOff,
          total: payRes.order.total,
        };
        syncedToServer = true;

        void queryClient.invalidateQueries({ queryKey: ["bills"] });
        void queryClient.invalidateQueries({ queryKey: ["tables"] });
        void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
        void queryClient.invalidateQueries({ queryKey: ["shift", "current"] });
        void queryClient.invalidateQueries({ queryKey: ["reports", "overview"] });
        void queryClient.invalidateQueries({ queryKey: ["customers"] });
        void queryClient.invalidateQueries({ queryKey: ["reservations"] });
      } catch (err) {
        if (activeIdem && !isLikelyNetworkError(err)) {
          clearStableIdemKey(activeIdem.scope, activeIdem.payload);
        }
        if (err instanceof ApiClientError && err.code === "ORDER_ALREADY_EXISTS") {
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["bills"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
          void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
          toast.info("Order was already saved on the server", {
            description: "Refreshing open orders so you can continue.",
          });
          setSubmitting(false);
          return;
        }
        if (err instanceof ApiClientError && err.code === "ORDER_NOT_OPEN") {
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["bills"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
        }
        const msg = err instanceof ApiClientError ? err.message : "Could not complete payment";
        toast.error(msg);
        setSubmitting(false);
        return;
      } finally {
        setSubmitting(false);
      }
    }

    const effectiveSplitMethod = splitOpen && splitLegs.length > 0 ? splitLegs[0].method : null;
    const recordAs: PayMethod = effectiveSplitMethod
      ? effectiveSplitMethod
      : via === "card"
        ? "Card"
        : via === "wallet"
          ? walletName
          : via === "bank"
            ? "Bank"
            : via === "account"
              ? "Account"
              : via === "cash"
                ? voucher
                  ? "Coupon"
                  : "Cash"
                : "Coupon";
    completePayment(recordAs, finalTotals.total + tip, { skipServerSync: syncedToServer });
    onPaid();
    const accountHolder = matchedCustomer?.name ?? order.customer.name.trim();
    const label = splitOpen && splitLegs.length > 0
      ? splitLegs.map((l) => `${l.method} ${rs(parseMoney(l.amount))}`).join(" + ")
      : via === "card" ? `Card · ${brand}${approval ? ` · ${approval}` : ""}` : via === "wallet" ? walletName : via === "bank" ? "Bank transfer" : via === "account" ? `On account · ${accountHolder}` : "Cash received";
    const netAfterCredits = Math.max(0, finalTotals.total - validRedeemPoints - depositCreditAmount - appliedVoucherValue);
    setPaid({
      order: finalOrder,
      totals: finalTotals,
      voucher,
      loyaltyDiscount: validRedeemPoints,
      loyaltyPointsRedeemed: validRedeemPoints,
      depositCredit: depositCreditAmount,
      promo,
      tip,
      rest: splitOpen || via ? { label, amount: netAfterCredits, tendered: !splitOpen && via === "cash" ? cash : netAfterCredits + tip } : null,
      time: timeText(new Date(), s),
      cashierName: session?.member?.name ?? "Staff",
    });
    // Report only confirmed server print outcomes; never fake drawer-open or receipt-printed toasts.
    const requestReprint = async (billIdForRetry: string, approvalToken?: string): Promise<void> => {
      try {
        const r = await apiPost<{
          printOk: boolean;
          printError?: string;
          printWarnings?: string[];
          printResults?: PrintOutcomeEntry[];
        }>(
          `/api/bills/${encodeURIComponent(billIdForRetry)}/reprint`,
          { reason: "Retry print after payment" },
          { approvalToken },
        );
        const outcome = r.printResults?.length ? formatPrintOutcome(r.printResults) : null;
        if (!r.printOk) {
          toast.error("Receipt print failed", {
            description: outcome?.summary ?? r.printError ?? r.printWarnings?.[0] ?? "Check the counter printer.",
            action: { label: "Retry", onClick: () => void requestReprint(billIdForRetry) },
          });
        } else {
          toast.success("Receipt sent to printer", outcome ? { description: outcome.summary } : undefined);
        }
      } catch (err) {
        if (err instanceof ApiClientError && err.code === "APPROVAL_REQUIRED" && !approvalToken) {
          const approved = await askManagerToken({
            title: "Approve receipt reprint",
            detail: billCode(finalOrder.number, s),
            action: "reprint",
            entityId: billIdForRetry,
          });
          if (approved) await requestReprint(billIdForRetry, approved.approvalToken);
          return;
        }
        toast.error("Receipt print failed", {
          description: err instanceof ApiClientError ? err.message : "Check the counter printer.",
          action: { label: "Retry", onClick: () => void requestReprint(billIdForRetry) },
        });
      }
    };
    if (payPrintWarnings.length > 0 && paidServerOrderId) {
      const billIdForRetry = paidServerOrderId;
      toast.error("Receipt print failed (payment saved)", {
        description: payPrintWarnings.join(" · "),
        action: {
          label: "Retry",
          onClick: () => {
            void requestReprint(billIdForRetry);
          },
        },
      });
    } else if (payPrintResults && payPrintResults.length > 0) {
      const outcome = formatPrintOutcome(payPrintResults);
      if (outcome.failed.length > 0) {
        toast.error("Receipt print failed (payment saved)", {
          description: outcome.summary,
          action: paidServerOrderId
            ? { label: "Retry", onClick: () => void requestReprint(paidServerOrderId!) }
            : undefined,
        });
      } else {
        toast.success("Receipt sent to printer", { description: outcome.summary });
      }
    }
  };

  if (paid) {
    const change = paid.rest && paid.rest.tendered > paid.rest.amount + paid.tip ? paid.rest.tendered - paid.rest.amount - paid.tip : 0;
    const handleManualReprint = async (approvalToken?: string): Promise<void> => {
      const serverId = paid.order.serverId;
      if (!serverId) {
        window.print();
        return;
      }
      try {
        const res = await apiPost<{
          printOk: boolean;
          printError?: string;
          printWarnings?: string[];
          printResults?: PrintOutcomeEntry[];
        }>(
          `/api/bills/${encodeURIComponent(serverId)}/reprint`,
          { reason: "Receipt reprint from POS" },
          { approvalToken },
        );
        const outcome = res.printResults?.length ? formatPrintOutcome(res.printResults) : null;
        if (!res.printOk) {
          toast.error("Receipt print failed", {
            description: outcome?.summary ?? res.printError ?? res.printWarnings?.[0] ?? "Check the counter printer.",
            action: {
              label: "Retry",
              onClick: () => {
                void handleManualReprint();
              },
            },
          });
          return;
        }
        toast.success("Receipt sent to printer", outcome ? { description: outcome.summary } : undefined);
      } catch (err) {
        if (err instanceof ApiClientError && err.code === "APPROVAL_REQUIRED" && !approvalToken) {
          const approved = await askManagerToken({
            title: "Approve receipt reprint",
            detail: billCode(paid.order.number, s),
            action: "reprint",
            entityId: serverId,
          });
          if (approved) await handleManualReprint(approved.approvalToken);
          return;
        }
        toast.error("Receipt print failed", {
          description: err instanceof ApiClientError ? err.message : "Check the counter printer.",
          action: {
            label: "Retry",
            onClick: () => {
              void handleManualReprint();
            },
          },
        });
      }
    };
    return (
      <div className="bg-[#f1eeea] px-7 pt-12 pb-6 dark:bg-[#161312]">
        <DialogTitle className="sr-only">Payment received</DialogTitle>
        <DialogDescription className="sr-only">
          {rs(paid.totals.total + paid.tip)} paid{change > 0 ? `, give ${rs(change)} change` : ""}
        </DialogDescription>
        <FitSlip reserve={140}>
          <Receipt paid={paid} branch={branch} />
        </FitSlip>
        <div className={cn("mx-auto mt-5 grid grid-cols-2 gap-2", s.paper === "58" ? "w-[236px]" : "w-[300px]")}>
          <button type="button" onClick={() => void handleManualReprint()} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-[#ddd5cc] bg-white text-[13.5px] font-medium transition-[border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-[#c9bfb5] active:scale-[0.97] dark:border-white/10 dark:bg-white/5">
            <Printer className="size-4" /> {s.autoPrint ? "Print again" : "Print"}
            {s.copies > 1 ? ` × ${s.copies}` : ""}
          </button>
          <button type="button" autoFocus onClick={onClose} className="h-11 rounded-xl bg-[#ea580c] text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#dc520b] active:scale-[0.97]">
            New order
          </button>
        </div>
      </div>
    );
  }

  // "Paying by": cash, card and each wallet on its own; the rest sit behind More
  type Choice = { key: string; label: string; method: Method; wallet: Wallet | null };
  const choices: Choice[] = methods.flatMap((m): Choice[] => (m.id === "wallet" ? wallets.map((w) => ({ key: w, label: w, method: "wallet", wallet: w })) : [{ key: m.id, label: SHORT[m.id], method: m.id, wallet: null }]));
  const choiceKey = method === "wallet" ? walletName : method;
  const fits = choices.length <= 5;
  const first = fits ? choices : choices.slice(0, 4);
  const extra = fits ? [] : choices.slice(4);
  const extraOn = extra.some((c) => c.key === choiceKey);
  const pick = (c: Choice) => {
    setMethod(c.method);
    if (c.wallet) setWallet(c.wallet);
  };
  const cardLike = !splitOpen && via === "card";

  const cta = !shiftOpen
    ? "Open a shift first"
    : branchPaused
      ? "Branch is paused"
      : submitting
        ? "Recording payment…"
        : method === null
          ? "No payment method is switched on"
          : splitOpen && due > 0
            ? splitRemaining === 0
              ? `Complete split payment · ${rs(charge)}`
              : splitRemaining > 0
                ? `${rs(splitRemaining)} remaining to allocate`
                : `${rs(Math.abs(splitRemaining))} over total`
            : via === null
              ? "Complete with credits"
              : cardLike
                ? `Card approved · ${rs(charge)}`
                : via === "wallet"
                  ? `${walletName} received · ${rs(charge)}`
                  : via === "bank"
                    ? `Transfer received · ${rs(due)}`
                    : via === "account"
                      ? `Put ${rs(due)} on account`
                      : `Complete payment · ${rs(charge)}`;
  const canSplit = s.splitBill && due > 0;

  return (
    <div className="flex h-[min(88svh,680px)] flex-col bg-[#f4f1ee] dark:bg-[#161312]">
      <header className="flex h-12 shrink-0 items-center px-6 pt-1 pr-12">
        <DialogTitle className="text-[15px] font-semibold">Payment</DialogTitle>
        <DialogDescription className="sr-only">
          Order {orderCode(order.number, s)} · {orderLabel(order)}
        </DialogDescription>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 px-5 pb-5 md:grid-cols-[372px_minmax(0,1fr)]">
        <div className="hidden min-h-0 md:flex md:flex-col">
          <OrderSlip
            order={order}
            totals={totals}
            voucher={voucherValue}
            loyaltyDiscount={validRedeemPoints}
            loyaltyPoints={validRedeemPoints}
            depositCredit={depositCreditAmount}
            tip={tip}
            tipPct={tipPct}
          />
        </div>

        {/* the payment */}
        <div className={cn(CARD, "flex min-h-0 flex-col")}>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-7 pt-5 [scrollbar-width:thin]">
            <p className="text-center text-[13px] text-muted-foreground">
              {voucherValue || validRedeemPoints || depositCreditAmount ? "Left to pay" : "Ready to pay"}
            </p>
            <p className="mt-0.5 text-center text-[40px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">{rs(charge)}</p>
            {splitOpen && splitLegs.length > 0 && (
              <p className="text-center text-[12.5px] text-muted-foreground tabular-nums">
                {splitLegs.length} tender leg{splitLegs.length === 1 ? "" : "s"} · {totals.taxPct}% tax applied
              </p>
            )}

            {depositCreditAmount > 0 && matchingDeposit && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-[12.5px] text-emerald-900 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-200">
                <span>Reservation deposit ({matchingDeposit.customerName})</span>
                <span className="font-semibold tabular-nums">−{rs(depositCreditAmount)}</span>
              </div>
            )}

            {showLoyaltyControl && (
              <div className="mt-3 rounded-xl border border-amber-200/80 bg-amber-50/75 p-3 dark:border-amber-500/25 dark:bg-amber-500/10">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                    <Award className="size-3.5" />
                    Redeem loyalty points
                  </span>
                  <span className="text-amber-800/80 tabular-nums dark:text-amber-200/80">
                    {availableLoyaltyPts} pts available
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Loyalty points to redeem"
                    placeholder="0 (min 50)"
                    value={redeemInput}
                    onChange={(e) => setRedeemInput(cleanMoneyInput(e.target.value, 6))}
                    className="h-10 min-w-0 flex-1 rounded-lg border border-amber-300/70 bg-white px-3 text-[13px] font-semibold tabular-nums outline-none focus:border-amber-600 dark:border-amber-400/30 dark:bg-background"
                  />
                  <button
                    type="button"
                    onClick={() => setRedeemInput(String(maxRedeemPts))}
                    className="h-10 rounded-lg border border-amber-300/80 bg-white px-3 text-[12px] font-semibold text-amber-900 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-amber-100 active:scale-[0.97] dark:border-amber-400/30 dark:bg-transparent dark:text-amber-200"
                  >
                    Max
                  </button>
                  {redeemInput && (
                    <button
                      type="button"
                      onClick={() => setRedeemInput("")}
                      className="h-10 rounded-lg px-2.5 text-[12px] font-medium text-amber-900/80 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-amber-100 active:scale-[0.97] dark:text-amber-200/80"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <p className={cn("mt-1.5 text-[11.5px] tabular-nums", redeemError ? "text-destructive" : "text-amber-900/75 dark:text-amber-200/75")}>
                  {redeemError ?? `Min 50 pts · max ${s.loyaltyMaxRedeemPct}% of subtotal (${rs(maxRedeemPts)})`}
                </p>
              </div>
            )}

            {splitOpen && due > 0 ? (
              <div className="mt-4 space-y-2.5 pb-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium">Split tenders</p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={equalizeSplitLegs}
                      className="h-8 rounded-lg border border-[#e7e1da] px-2.5 text-[12px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f4f1ee] active:scale-[0.97] dark:border-white/10"
                    >
                      Equal
                    </button>
                    <button
                      type="button"
                      onClick={addSplitLeg}
                      disabled={splitLegs.length >= 12}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#e7e1da] px-2.5 text-[12px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f4f1ee] active:scale-[0.97] disabled:opacity-40 dark:border-white/10"
                    >
                      <Plus className="size-3.5" /> Add tender
                    </button>
                  </div>
                </div>

                <ul className="space-y-2">
                  {splitLegs.map((leg, idx) => (
                    <li
                      key={leg.id}
                      className="space-y-2 rounded-xl border border-[#e7e1da] p-2.5 dark:border-white/10"
                    >
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Tender ${idx + 1} method`}
                          value={leg.method}
                          onChange={(e) =>
                            updateSplitLeg(leg.id, {
                              method: e.target.value as SplitApiMethod,
                              tendered: "",
                              referenceNo: "",
                            })
                          }
                          className="h-10 w-32 shrink-0 rounded-lg border border-[#e7e1da] bg-white px-2.5 text-[13px] font-medium outline-none dark:border-white/10 dark:bg-transparent"
                        >
                          {enabledSplitMethods.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <div className="flex h-10 min-w-0 flex-1 items-center gap-1 rounded-lg border border-[#e7e1da] px-2.5 dark:border-white/10">
                          <span className="text-[12px] text-muted-foreground">Rs</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Tender ${idx + 1} amount`}
                            value={leg.amount}
                            onChange={(e) =>
                              updateSplitLeg(leg.id, { amount: cleanMoneyInput(e.target.value, 7) })
                            }
                            placeholder="0"
                            className="h-full min-w-0 flex-1 bg-transparent text-right text-[14px] font-semibold tabular-nums outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove tender ${idx + 1}`}
                          disabled={splitLegs.length <= 1}
                          onClick={() => removeSplitLeg(leg.id)}
                          className="grid size-10 shrink-0 place-items-center rounded-lg border border-[#e7e1da] text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.95] disabled:opacity-35 dark:border-white/10"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                      {leg.method === "Cash" && (
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`Tender ${idx + 1} cash received`}
                          placeholder={`Cash received (optional, min ${rs(parseMoney(leg.amount))})`}
                          value={leg.tendered}
                          onChange={(e) =>
                            updateSplitLeg(leg.id, { tendered: cleanMoneyInput(e.target.value, 7) })
                          }
                          className="h-9 w-full rounded-lg border border-[#e7e1da] bg-transparent px-2.5 text-[12.5px] tabular-nums outline-none dark:border-white/10"
                        />
                      )}
                      {leg.method === "Card" && (
                        <input
                          type="text"
                          aria-label={`Tender ${idx + 1} card approval code`}
                          placeholder="Approval / ref code (optional)"
                          value={leg.referenceNo}
                          onChange={(e) =>
                            updateSplitLeg(leg.id, { referenceNo: e.target.value.slice(0, 40) })
                          }
                          className="h-9 w-full rounded-lg border border-[#e7e1da] bg-transparent px-2.5 text-[12.5px] outline-none dark:border-white/10"
                        />
                      )}
                    </li>
                  ))}
                </ul>

                {splitHasAccount && creditCustomers.length > 0 && (
                  <label className="block space-y-1">
                    <span className="text-[12px] font-medium text-muted-foreground">Khata account</span>
                    <select
                      value={matchedCustomer?.id ?? ""}
                      onChange={(e) => setSelectedCustomerId(e.target.value)}
                      className={cn(FIELD, "h-10")}
                    >
                      <option value="">Select credit customer…</option>
                      {creditCustomers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · Available {rs(c.availableCredit)} / {rs(c.creditLimit)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="flex items-center justify-between rounded-xl border border-dashed border-[#d6ccc1] px-3.5 py-2.5 text-[13px] dark:border-white/15">
                  <span className="text-muted-foreground">
                    Allocated <span className="font-semibold text-foreground tabular-nums">{rs(splitSum)}</span> / {rs(charge)}
                  </span>
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      splitRemaining === 0 ? "text-emerald-700 dark:text-emerald-400" : "text-destructive",
                    )}
                  >
                    {splitRemaining === 0
                      ? "Balanced"
                      : splitRemaining > 0
                        ? `${rs(splitRemaining)} left`
                        : `${rs(Math.abs(splitRemaining))} over`}
                  </span>
                </div>
              </div>
            ) : (
            <>
            {methods.length ? (
              <>
                <p className="mt-4 text-[13px] font-medium">Paying by</p>
                <div role="radiogroup" aria-label="Payment method" className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${first.length + (extra.length ? 1 : 0)}, minmax(0,1fr))` }}>
                  {first.map((c) => (
                    <button key={c.key} type="button" role="radio" aria-checked={choiceKey === c.key} onClick={() => pick(c)} className={cn(CHOICE, "truncate px-1", choiceKey === c.key ? CHOICE_ON : CHOICE_OFF)}>
                      {c.label}
                    </button>
                  ))}
                  {extra.length > 0 && (
                    <button type="button" aria-expanded={moreOpen || extraOn} onClick={() => setMoreOpen((o) => !o)} className={cn(CHOICE, "truncate px-1", extraOn ? CHOICE_ON : CHOICE_OFF)}>
                      {extraOn ? choices.find((c) => c.key === choiceKey)?.label : "More"}
                    </button>
                  )}
                </div>
                {extra.length > 0 && (moreOpen || extraOn) && (
                  <div role="radiogroup" aria-label="More payment methods" className="mt-1.5 grid grid-cols-3 gap-1.5">
                    {extra.map((c) => (
                      <button key={c.key} type="button" role="radio" aria-checked={choiceKey === c.key} onClick={() => pick(c)} className={cn(CHOICE, "truncate px-1", choiceKey === c.key ? CHOICE_ON : CHOICE_OFF)}>
                        {c.label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="mt-4">
                <InfoPanel icon={Info}>Every payment method is switched off. Turn one on in Settings › Payments.</InfoPanel>
              </div>
            )}

            {/* Settings › Payments › tips, on card and wallet payments */}
            {s.tips && (via === "card" || via === "wallet") && (
              <>
                <p className="mt-4 text-[13px] font-medium">Add a tip for the team</p>
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {[0, 5, 10, 15].map((p) => (
                    <button key={p} type="button" onClick={() => setTipPct(p)} className={cn(CHOICE, "rounded-full tabular-nums", tipPct === p ? CHOICE_ON : CHOICE_OFF)}>
                      {p ? `${p}%` : "No tip"}
                    </button>
                  ))}
                </div>
              </>
            )}

            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={`${method}-${walletName}`} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className="mt-4 flex flex-1 flex-col gap-3 pb-4">
                {method === "coupon" && (
                  <>
                    <form
                      className="space-y-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        applyCode();
                      }}
                    >
                      <span className="text-[13px] font-medium">Coupon or gift voucher</span>
                      <div className="flex gap-2">
                        <input autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter code" className={cn(FIELD, "min-w-0 flex-1 tracking-wide uppercase placeholder:tracking-normal placeholder:normal-case")} />
                        <button type="submit" disabled={!code.trim() || validatingCode} className="h-11 rounded-lg bg-[#231d19] px-5 text-[13px] font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-[#231d19]">
                          {validatingCode ? "Checking…" : "Apply"}
                        </button>
                      </div>
                      <p className="text-[12px] text-muted-foreground">Discount codes take a % off the bill; gift vouchers pay a fixed amount.</p>
                    </form>

                    {promo && (
                      <div className="flex h-11 items-center gap-2.5 rounded-lg border border-[#e7e1da] px-3 text-[13px] dark:border-white/10">
                        <TicketPercent className="size-4 text-green-600" />
                        <span className="font-semibold">{promo}</span>
                        <span className="truncate text-muted-foreground">{order.discountPct}% off the bill</span>
                        <button type="button" onClick={removePromo} aria-label={`Remove ${promo}`} className="ml-auto grid size-7 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10">
                          <X className="size-3.5" />
                        </button>
                      </div>
                    )}
                    {voucher && (
                      <div className="flex h-11 items-center gap-2.5 rounded-lg border border-[#e7e1da] px-3 text-[13px] dark:border-white/10">
                        <Ticket className="size-4 text-green-600" />
                        <span className="font-semibold">{voucher.code}</span>
                        <span className="truncate text-muted-foreground">pays {rs(appliedVoucherValue)}</span>
                        <button type="button" onClick={() => setVoucher(null)} aria-label={`Remove ${voucher.code}`} className="ml-auto grid size-7 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10">
                          <X className="size-3.5" />
                        </button>
                      </div>
                    )}

                    {due > 0 && restOptions.length > 0 && (
                      <div className="space-y-3 pt-1">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[13px] font-medium">Pay the remaining {rs(due)} by</span>
                          {restOptions.length > 1 && (
                            <div className="grid w-40 grid-cols-2 gap-1.5">
                              {(["cash", "card"] as const).map((r) => (
                                <button key={r} type="button" onClick={() => setRestMethod(r)} className={cn(CHOICE, "h-9 capitalize", restMethod === r ? CHOICE_ON : CHOICE_OFF)}>
                                  {r}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        {restMethod === "cash" ? <CashPanel due={due} tendered={tendered} setTendered={setTendered} onEnter={pay} quick={s.quickCash} /> : <CardPanel due={charge} brand={brand} setBrand={setBrand} approval={approval} setApproval={setApproval} />}
                      </div>
                    )}
                  </>
                )}
                {method === "cash" && <CashPanel due={due} tendered={tendered} setTendered={setTendered} onEnter={pay} quick={s.quickCash} />}
                {method === "card" && <CardPanel due={charge} brand={brand} setBrand={setBrand} approval={approval} setApproval={setApproval} />}
                {method === "wallet" && (
                  <Prompt icon={Smartphone} title={`Ask for ${rs(charge)} on ${walletName}`} grow>
                    <span className="mb-1.5 inline-flex items-center rounded-full border border-[#d6ccc1] bg-[#f8f5f1] px-2 py-0.5 text-[11px] font-semibold tracking-wide text-[#5e554d] uppercase dark:border-white/15 dark:bg-white/10 dark:text-white/80">
                      Manual record
                    </span>
                    <span className="block">
                      The guest sends it to the restaurant&apos;s {walletName} account or scans the till QR. Confirm the transfer in your {walletName} app before completing.
                    </span>
                  </Prompt>
                )}
                {method === "bank" && (
                  <Prompt icon={Landmark} title={`Bank transfer of ${rs(due)}`} grow>
                    Share the restaurant&apos;s account for an IBFT or Raast transfer. Confirm once the money shows in the bank app.
                  </Prompt>
                )}
                {method === "account" && (
                  <div className="flex flex-1 flex-col gap-3">
                    {creditCustomers.length > 0 && (
                      <label className="block space-y-1.5">
                        <span className="text-[13px] font-medium">Khata account</span>
                        <select
                          value={matchedCustomer?.id ?? ""}
                          onChange={(e) => setSelectedCustomerId(e.target.value)}
                          className={FIELD}
                        >
                          <option value="">Select credit customer…</option>
                          {creditCustomers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} · Available {rs(c.availableCredit)} / {rs(c.creditLimit)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <Prompt
                      icon={BookUser}
                      title={
                        matchedCustomer
                          ? `${matchedCustomer.name} pays later`
                          : order.customer.name.trim()
                            ? `${order.customer.name.trim()} pays later`
                            : "Choose a credit account first"
                      }
                      grow
                    >
                      {matchedCustomer ? (
                        <>
                          {rs(due)} goes on their Khata. Current balance: {rs(matchedCustomer.creditBalance)} / limit {rs(matchedCustomer.creditLimit)}.
                          {due > matchedCustomer.availableCredit && (
                            <span className="mt-1 block font-medium text-red-600">
                              Exceeds available credit ({rs(matchedCustomer.availableCredit)}).
                            </span>
                          )}
                        </>
                      ) : order.customer.name.trim() && creditCustomers.length === 0 ? (
                        <>
                          {rs(due)} goes on their account. Limit per customer: {rs(s.creditLimit)}.
                          {due > s.creditLimit && (
                            <span className="mt-1 block font-medium text-red-600">
                              Over the {rs(s.creditLimit)} on-account limit set in Settings › Payments.
                            </span>
                          )}
                        </>
                      ) : (
                        "Pick a Khata customer above to put this bill on account."
                      )}
                    </Prompt>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
            </>
            )}
          </div>

          <div className="shrink-0 space-y-2 px-7 pt-1 pb-5">
            {(canSplit || s.printBeforePay) && (
              <div className={cn("grid gap-2", canSplit && s.printBeforePay && "grid-cols-2")}>
                {canSplit && (
                  <button type="button" aria-expanded={splitOpen} onClick={toggleSplitMode} className={cn("flex h-11 items-center justify-center gap-2 rounded-xl border text-[13.5px] font-medium transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]", splitOpen ? "border-[#231d19] bg-[#231d19] text-white dark:border-white/60 dark:bg-white dark:text-[#231d19]" : "border-[#e7e1da] hover:border-[#cfc6bc] dark:border-white/10")}>
                    <Split className="size-4" /> {splitOpen ? "Single payment" : "Split payment"}
                  </button>
                )}
                {/* Settings › Billing › print the bill before payment */}
                {s.printBeforePay && (
                  <button type="button" onClick={() => void printBill()} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-[#e7e1da] text-[13.5px] font-medium transition-[border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-[#cfc6bc] active:scale-[0.97] dark:border-white/10">
                    <Printer className="size-4" /> Print bill
                  </button>
                )}
              </div>
            )}
            {branchPaused && (
              <div className="rounded-lg border border-red-300/70 bg-red-50 px-3 py-2 text-[12.5px] text-red-900 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-200">
                Branch is paused. Reopen it in Settings before creating new orders.
              </div>
            )}
            {!shiftOpen && (
              <div className="rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
                No active shift is open. Open a shift from the terminal before taking payment.
              </div>
            )}
            <motion.button
              type="button"
              whileTap={{ scale: 0.99 }}
              disabled={!ready}
              onClick={() => void pay()}
              className="flex h-12 w-full items-center justify-center rounded-xl bg-[#ea580c] text-[14.5px] font-semibold text-white transition-colors hover:bg-[#dc520b] disabled:opacity-45"
            >
              {cta}
            </motion.button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Payment for the terminal's current order, with the methods, rates and receipt from Settings. */
export function PaymentModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { dispatch } = usePos();
  const paid = useRef(false);
  const [done, setDone] = useState(false);

  // however the modal closes after a payment (New order, X, Esc), start a fresh order
  const change = (next: boolean) => {
    if (!next && paid.current) {
      paid.current = false;
      setDone(false);
      dispatch({ type: "reset" });
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className={cn("gap-0 overflow-hidden rounded-[20px] p-0", done ? "w-auto sm:max-w-fit" : "sm:max-w-[880px]")} onInteractOutside={(e) => e.preventDefault()}>
        {open && <PaymentBody onClose={() => change(false)} onPaid={() => {
              paid.current = true;
              setDone(true);
            }} />}
      </DialogContent>
    </Dialog>
  );
}
