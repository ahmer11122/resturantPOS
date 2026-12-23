"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Award, Ban, Check, ChevronDown, Ellipsis, Hash, Minus, Pencil, Percent, Plus, Printer, ReceiptText, RotateCcw, Split, Timer, UserRound, Users, Wallet, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PRIMARY } from "@/components/tables/layout-editor";
import { billTotals, paidAmount, refundedAmount, type BillMethod } from "@/lib/bills-data";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { apiGet, apiPost, ApiClientError, clearStableIdemKey, getStableIdemKey } from "@/lib/api-client";
import { isLikelyNetworkError } from "@/lib/offline/queue";
import { useSession } from "@/lib/session";
import { timeAgo, useBillActions, useBills, type BillView } from "./bills-store";
import { billTitle, METHOD_ICON, quickCash, settleMethods } from "./bill-dialogs";
import { askManagerToken } from "@/components/manager-approval";
import { billCode, formatPrintOutcome, useSettings, type PrintOutcomeEntry } from "@/lib/use-settings";
import { BillTile, shortDuration, StateChip, timeTone, titleOf } from "./bill-bits";

export const duration = (mins: number) => (mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`);

const CARD = "rounded-[20px] bg-white ring-1 ring-[#ece7e2] dark:bg-card dark:ring-white/[0.07]";
const Rule = () => <div className="my-4 border-t border-dashed border-[#e7e1db] dark:border-white/10" />;

const openedAt = (b: BillView) => b.opened || (b.minutesOpen ? timeAgo(b.minutesOpen) : "");
const today = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toUpperCase();

function Line({ label, value, tone, strong }: { label: React.ReactNode; value: string; tone?: "muted" | "save" | "minus"; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 tabular-nums",
        strong ? "mt-2 text-[22px] font-bold tracking-[-0.03em]" : "py-[3px] text-[13.5px]",
        tone === "muted" && "text-muted-foreground",
        tone === "save" && "text-[#16a34a] dark:text-[#4ade80]",
        tone === "minus" && "text-[#7c3aed] dark:text-[#c4b5fd]",
      )}
    >
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/* ------------------------------------------------------------ receipt */

/** The bill's lines grouped by the kitchen round they went out in, each with a heading. */
function rounds(bill: BillView) {
  const by = bill.server ? `by ${bill.server}` : bill.cashier ? `by ${bill.cashier}` : "";
  const nos = [...new Set(bill.lines.map((l) => l.round ?? 1))].sort((a, b) => a - b);
  if (nos.length <= 1 && (nos[0] ?? 1) === 1) return [{ title: "Items", meta: by, lines: bill.lines }];
  return nos.map((n) => {
    const change = bill.changes?.find((c) => c.round === n);
    return {
      title: `Round ${n}`,
      meta: n === 1 ? by : change ? `added ${change.at}` : "",
      lines: bill.lines.filter((l) => (l.round ?? 1) === n),
    };
  });
}

function removedItemsOf(bill: BillView): Array<{ name: string; detail?: string; qty: number; reason?: string }> {
  if (bill.removedLines?.length) return bill.removedLines;
  return (bill.changes ?? []).flatMap((c) => c.removed.map((r) => ({ ...r, reason: c.reason })));
}

function Receipt({ bill, onEdit }: { bill: BillView; onEdit?: () => void }) {
  const t = bill.totals;
  const empty = !bill.lines.length;
  const at = openedAt(bill);
  const removedNow = removedItemsOf(bill);
  const showEmptyState = empty && removedNow.length === 0;

  return (
    <div
      className="relative bg-white px-6 pt-5 pb-9 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_18px_40px_-30px_rgba(28,25,23,0.45)] dark:bg-white/[0.05] dark:shadow-none"
      style={{
        borderRadius: "20px 20px 0 0",
        WebkitMaskImage: "radial-gradient(circle at 10px 100%, transparent 7px, black 7.5px)",
        maskImage: "radial-gradient(circle at 10px 100%, transparent 7px, black 7.5px)",
        WebkitMaskSize: "20px 100%",
        maskSize: "20px 100%",
      }}
    >
      <div className="flex justify-between gap-3 font-mono text-[11.5px] tracking-[0.04em] text-muted-foreground uppercase">
        <span>{billTitle(bill)}</span>
        <span>
          {today()}
          {at && ` · ${at}`}
        </span>
      </div>
      <Rule />

      {bill.voided && (
        <span className="pointer-events-none absolute top-24 right-8 rotate-[-12deg] rounded-lg border-2 border-[#dc2626]/60 px-3 py-0.5 text-[20px] font-bold tracking-[0.2em] text-[#dc2626]/70 dark:text-[#f87171]">VOID</span>
      )}

      {showEmptyState ? (
        <div className="py-8 text-center">
          <p className="text-sm font-medium">Nothing ordered yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Add the first items straight to this bill.</p>
          {onEdit ? (
            <Button variant="outline" size="sm" className="mt-3 rounded-full" onClick={onEdit}>
              <Plus /> Add items
            </Button>
          ) : (
            <Button asChild variant="outline" size="sm" className="mt-3 rounded-full">
              <Link href="/pos">Open Order</Link>
            </Button>
          )}
        </div>
      ) : (
        <>
          {rounds(bill).map((r, ri) => (
            empty ? null : (
            <div key={r.title} className={cn(ri > 0 && "mt-3")}>
              <p className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                <span className="inline-flex items-center gap-2">
                  {r.title}
                  {ri > 0 && <span className="rounded-full bg-[#fff1e8] px-1.5 py-px text-[10px] tracking-normal text-[#c2410c] normal-case dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">Added</span>}
                </span>
                <span className="flex items-center gap-2 font-medium tracking-normal normal-case">
                  {r.meta}
                  {ri === 0 && onEdit && (
                    <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fff1e8] active:scale-[0.97] dark:text-[#fdba74] dark:hover:bg-[#f26b2a]/15">
                      <Pencil className="size-3" /> Edit
                    </button>
                  )}
                </span>
              </p>
              <ul className={cn(bill.voided && "opacity-60")}>
                {r.lines.map((l, i) => (
                  <li key={i} className="grid grid-cols-[34px_minmax(0,1fr)_auto] gap-x-1 py-[7px] text-[14px]">
                    <span className="font-medium text-muted-foreground tabular-nums">{l.qty}×</span>
                    <span className="min-w-0">
                      <span className="block truncate">{l.name}</span>
                      {l.detail && <span className="mt-px block truncate text-[12px] text-muted-foreground">{l.detail}</span>}
                    </span>
                    <span className="font-medium tabular-nums">{rs(l.unit * l.qty)}</span>
                  </li>
                ))}
              </ul>
            </div>
            )
          ))}
          {removedNow.length > 0 && (
            <div className="mt-3 rounded-[12px] bg-[#fef2f2] px-3 py-2 dark:bg-[#dc2626]/10">
              <p className="text-[11px] font-semibold tracking-[0.06em] text-[#b91c1c] uppercase dark:text-[#fca5a5]">Taken off</p>
              {removedNow.map((r, i) => (
                <p key={i} className="mt-0.5 flex justify-between gap-3 text-[12.5px] text-[#7f1d1d] dark:text-[#fecaca]">
                  <span className="truncate line-through decoration-1">
                    {r.qty}× {r.name}
                    {r.detail ? ` (${r.detail})` : ""}
                  </span>
                  {r.reason && <span className="shrink-0 text-[#b91c1c]/80 dark:text-[#fca5a5]/80">{r.reason}</span>}
                </p>
              ))}
            </div>
          )}
          <Rule />
          <Line label={`Subtotal · ${t.items} item${t.items === 1 ? "" : "s"}`} value={rs(t.subtotal)} tone="muted" />
          {t.discount > 0 && <Line label={`Discount ${bill.discountPct}%`} value={`− ${rs(t.discount)}`} tone="save" />}
          {t.service > 0 && <Line label={`Service charge ${t.servicePct}%`} value={rs(t.service)} tone="muted" />}
          {t.packaging > 0 && <Line label="Packaging" value={rs(t.packaging)} tone="muted" />}
          {t.delivery > 0 && <Line label="Delivery" value={rs(t.delivery)} tone="muted" />}
          <Line label={`Sales tax ${t.taxPct}%`} value={rs(t.tax)} tone="muted" />
          {t.roundOff !== 0 && <Line label="Round off" value={`${t.roundOff > 0 ? "+" : "−"} ${rs(Math.abs(t.roundOff))}`} tone="muted" />}
          <Line label="Total" value={rs(t.total)} strong />
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ take payment, right here */

const PAY_LABEL: Record<string, (v: string) => string> = {
  Cash: (v) => `Pay ${v} cash`,
  Card: (v) => `Charge ${v} to card`,
  JazzCash: (v) => `Paid ${v} by JazzCash`,
  Easypaisa: (v) => `Paid ${v} by Easypaisa`,
  Bank: (v) => `Paid ${v} by bank transfer`,
};

const METHOD_TINT: Partial<Record<BillMethod, string>> = { JazzCash: "text-[#d6336c]", Easypaisa: "text-[#16a34a]" };

function PayPanel({ bill, onPaid, onSplit, onDiscount }: { bill: BillView; onPaid: (no: number) => void; onSplit: () => void; onDiscount: () => void }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const isAuthed = Boolean(session && !session.locked);
  const { settle } = useBillActions();
  const s = useSettings();
  const options = settleMethods(s);
  const empty = !bill.lines.length;
  const [picked, setMethod] = useState<BillMethod>("Cash");
  const method = options.includes(picked) ? picked : options[0];
  const payKind = method === "Card" ? "card" : method === "JazzCash" || method === "Easypaisa" ? "wallet" : "cash";
  const priced = billTotals(bill.lines, bill.type, bill.discountPct, payKind);

  // Fetch linked customerId + loyalty balance when loyalty program is enabled
  const billMetaQuery = useQuery({
    queryKey: ["bills", "detail", bill.serverId],
    queryFn: () =>
      apiGet<{ bill: { customerId: string | null; customerName: string; loyaltyPointsRedeemed?: number; loyaltyDiscountAmount?: number; depositCreditAmount?: number } }>(
        `/api/bills/${encodeURIComponent(bill.serverId!)}`,
      ),
    enabled: Boolean(isAuthed && s.loyalty && bill.serverId),
    staleTime: 15_000,
  });
  const linkedCustomerId = billMetaQuery.data?.bill?.customerId ?? null;
  const customerQuery = useQuery({
    queryKey: ["customers", "detail", linkedCustomerId],
    queryFn: () =>
      apiGet<{ customer: { id: string; name: string; loyaltyPoints: number } }>(
        `/api/customers/${encodeURIComponent(linkedCustomerId!)}`,
      ),
    enabled: Boolean(isAuthed && s.loyalty && linkedCustomerId),
    staleTime: 10_000,
  });
  const loyaltyCustomer = customerQuery.data?.customer ?? null;
  const maxRedeem = loyaltyCustomer
    ? Math.min(loyaltyCustomer.loyaltyPoints, Math.floor((priced.subtotal * s.loyaltyMaxRedeemPct) / 100))
    : 0;
  const showLoyaltyControl = Boolean(s.loyalty && loyaltyCustomer && loyaltyCustomer.loyaltyPoints >= 50 && maxRedeem >= 50);

  const [redeemInput, setRedeemInput] = useState("");
  const parsedRedeem = parseMoney(redeemInput);
  const redeemError =
    parsedRedeem > 0 && parsedRedeem < 50
      ? "Minimum 50 points to redeem"
      : parsedRedeem > maxRedeem
        ? `Max ${maxRedeem} pts on this bill`
        : null;
  const validRedeemPoints = showLoyaltyControl && !redeemError ? parsedRedeem : 0;

  const due = Math.max(0, priced.total - validRedeemPoints);
  const [cash, setCash] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const given = cash.trim() ? parseMoney(cash) : due;
  const short = method === "Cash" && due > 0 && given < due;
  const change = method === "Cash" && due > 0 ? given - due : 0;

  const pay = async () => {
    if (empty || short || redeemError || submitting) return;
    setSubmitting(true);
    try {
      if (validRedeemPoints > 0 && bill.serverId && isAuthed) {
        const payBody = {
          method,
          ...(method === "Cash" && change > 0 ? { tendered: given } : {}),
          discountPct: bill.discountPct,
          redeemPoints: validRedeemPoints,
          customerId: linkedCustomerId ?? undefined,
        };
        const payScope = `bills_pay:${bill.serverId}`;
        const idemKey = getStableIdemKey(payScope, payBody);
        try {
          const res = await apiPost<{
            order: { billNo: number };
            printWarnings?: string[];
            printResults?: PrintOutcomeEntry[];
          }>(`/api/orders/${encodeURIComponent(bill.serverId)}/pay`, payBody, {
            idempotencyKey: idemKey,
          });
          clearStableIdemKey(payScope, payBody);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["bills"] }),
            queryClient.invalidateQueries({ queryKey: ["tables"] }),
            queryClient.invalidateQueries({ queryKey: ["orders", "open"] }),
            queryClient.invalidateQueries({ queryKey: ["shift", "current"] }),
            queryClient.invalidateQueries({ queryKey: ["reports", "overview"] }),
            queryClient.invalidateQueries({ queryKey: ["customers"] }),
          ]);
          toast.success(`${billTitle({ no: res.order.billNo })} paid`, {
            description: `${rs(due)} by ${method} · ${validRedeemPoints} pts redeemed${change > 0 ? ` · give back ${rs(change)}` : ""}`,
          });
          if (res.printResults && res.printResults.length > 0) {
            const out = formatPrintOutcome(res.printResults);
            if (out.failed.length > 0) toast.error("Receipt print issue", { description: out.summary });
            else if (out.sentNames.length > 0) toast.success("Receipt sent", { description: out.summary });
          } else if (res.printWarnings && res.printWarnings.length > 0) {
            toast.error("Receipt print issue", { description: res.printWarnings[0] });
          }
          onPaid(res.order.billNo);
        } catch (err) {
          if (!isLikelyNetworkError(err)) clearStableIdemKey(payScope, payBody);
          toast.error(err instanceof ApiClientError ? err.message : "Server payment failed");
        }
        return;
      }

      const settled = await settle(bill, [{ method, amount: due, tendered: change > 0 ? given : undefined }]);
      if (!settled) return;
      toast.success(`${billTitle({ no: settled.no })} paid`, {
        description: `${rs(due)} by ${method}${change > 0 ? ` · give back ${rs(change)}` : ""}`,
      });
      if (settled.printResults && settled.printResults.length > 0) {
        const out = formatPrintOutcome(settled.printResults);
        if (out.failed.length > 0) toast.error("Receipt print issue", { description: out.summary });
        else if (out.sentNames.length > 0) toast.success("Receipt sent", { description: out.summary });
      } else if (settled.printWarnings && settled.printWarnings.length > 0) {
        toast.error("Receipt print issue", { description: settled.printWarnings[0] });
      }
      onPaid(settled.no);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={cn(CARD, "p-5")}>
      <p className="text-[12.5px] text-muted-foreground">Amount due</p>
      <p className="mt-0.5 text-[32px] leading-none font-bold tracking-[-0.04em] tabular-nums">{rs(due)}</p>
      {bill.discountPct > 0 && <p className="mt-1.5 text-[12px] text-[#16a34a] dark:text-[#4ade80]">{bill.discountPct}% discount included</p>}
      {validRedeemPoints > 0 && <p className="mt-1 text-[12px] text-[#16a34a] tabular-nums dark:text-[#4ade80]">−{rs(validRedeemPoints)} from {validRedeemPoints} loyalty pts</p>}
      {priced.taxPct !== bill.totals.taxPct && <p className="mt-1 text-[12px] text-[#16a34a] dark:text-[#4ade80]">{method} tax rate ({priced.taxPct}%) applied</p>}

      {showLoyaltyControl && loyaltyCustomer && (
        <div className="mt-4 rounded-[14px] border border-amber-200/80 bg-amber-50/70 p-3 dark:border-amber-500/25 dark:bg-amber-500/10">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
              <Award className="size-3.5" />
              Redeem loyalty points
            </span>
            <span className="text-amber-800/80 tabular-nums dark:text-amber-200/80">
              {loyaltyCustomer.loyaltyPoints} pts avail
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
              className="h-10 min-w-0 flex-1 rounded-[10px] border border-amber-300/70 bg-white px-3 text-[13px] font-semibold tabular-nums outline-none focus:border-amber-600 dark:border-amber-400/30 dark:bg-background"
            />
            <button
              type="button"
              onClick={() => setRedeemInput(String(maxRedeem))}
              className="h-10 rounded-[10px] border border-amber-300/80 bg-white px-3 text-[12px] font-semibold text-amber-900 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-amber-100 active:scale-[0.97] dark:border-amber-400/30 dark:bg-transparent dark:text-amber-200"
            >
              Max
            </button>
            {redeemInput && (
              <button
                type="button"
                onClick={() => setRedeemInput("")}
                className="h-10 rounded-[10px] px-2.5 text-[12px] font-medium text-amber-900/80 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-amber-100 active:scale-[0.97] dark:text-amber-200/80"
              >
                Clear
              </button>
            )}
          </div>
          <p className={cn("mt-1.5 text-[11.5px] tabular-nums", redeemError ? "text-destructive" : "text-amber-900/75 dark:text-amber-200/75")}>
            {redeemError ?? `Up to ${maxRedeem} pts (${s.loyaltyMaxRedeemPct}% of subtotal) · 1 pt = Rs 1`}
          </p>
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Paid by">
        {options.map((m) => {
          const Icon = METHOD_ICON[m];
          const on = method === m;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={empty}
              onClick={() => setMethod(m)}
              className={cn(
                "flex h-[62px] flex-col justify-between rounded-[14px] border px-3 py-2.5 text-left text-[13px] font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
                on ? "border-foreground shadow-[0_0_0_3px_rgba(28,25,23,0.06)] dark:shadow-[0_0_0_3px_rgba(255,255,255,0.08)]" : "hover:bg-muted/60",
              )}
            >
              <Icon className={cn("size-[18px]", METHOD_TINT[m])} strokeWidth={1.8} />
              {m}
            </button>
          );
        })}
      </div>

      {method === "Cash" && !empty && (
        <div className="mt-3 space-y-2">
          <div className={cn("grid grid-cols-3 gap-1.5", !s.quickCash && "hidden")}>
            {quickCash(due)
              .slice(0, 3)
              .map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setCash(v === due ? "" : String(v))}
                  className={cn(
                    "h-9 rounded-[10px] text-[12.5px] font-medium tabular-nums transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                    given === v ? "bg-foreground text-background" : "bg-muted text-foreground/80 hover:bg-muted/70",
                  )}
                >
                  {v === due ? "Exact" : rs(v)}
                </button>
              ))}
          </div>
          <label className="flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] focus-within:ring-2 focus-within:ring-ring/40">
            <span className="text-muted-foreground">Cash received</span>
            <input
              inputMode="decimal"
              value={cash}
              onChange={(e) => setCash(cleanMoneyInput(e.target.value))}
              placeholder={String(due)}
              aria-invalid={short}
              className="h-full min-w-0 flex-1 bg-transparent text-right font-semibold tabular-nums outline-none placeholder:text-foreground/40"
            />
          </label>
          <p className={cn("text-[12.5px] tabular-nums", short ? "text-destructive" : "text-muted-foreground")}>
            {short ? `${rs(due - given)} short` : change > 0 ? <>Give back <span className="font-semibold text-foreground">{rs(change)}</span></> : "No change due"}
          </p>
        </div>
      )}

      <Button className={cn(PRIMARY, "mt-4 h-12 w-full rounded-[14px] text-[15px]")} disabled={empty || short || Boolean(redeemError) || submitting} onClick={() => void pay()}>
        <Check /> {submitting ? "Recording payment…" : PAY_LABEL[method](rs(due))}
      </Button>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-10 rounded-[12px]" disabled={empty || due < 2 || !s.splitBill} title={s.splitBill ? undefined : "Splitting is switched off in Settings › Billing"} onClick={onSplit}>
          <Split /> Split bill
        </Button>
        <Button variant="outline" className="h-10 rounded-[12px]" disabled={empty} onClick={onDiscount}>
          <Percent /> {bill.discountPct ? `${bill.discountPct}% off` : "Discount"}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ how a closed bill was paid */

function PaidPanel({ bill, onRefund, onPrint, actions = true }: { bill: BillView; onRefund: () => void; onPrint: () => void; actions?: boolean }) {
  const paid = paidAmount(bill);
  const refunded = refundedAmount(bill);

  if (bill.voided) {
    return (
      <div className={cn(CARD, "p-5")}>
        <span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
          <Ban className="size-[18px]" />
        </span>
        <p className="mt-3 text-[15px] font-semibold">Voided, no money taken</p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {bill.voided.reason} · by {bill.voided.by}
        </p>
      </div>
    );
  }

  return (
    <div className={cn(CARD, "p-5")}>
      <p className="text-[12.5px] text-muted-foreground">{refunded ? "Kept after refund" : "Paid in full"}</p>
      <p className="mt-0.5 text-[32px] leading-none font-bold tracking-[-0.04em] tabular-nums">{rs(paid - refunded)}</p>
      <ul className="mt-4 space-y-2">
        {bill.payments.map((p, i) => {
          const Icon = METHOD_ICON[p.method];
          return (
            <li key={i} className="flex items-center gap-3 rounded-[14px] bg-muted/60 px-3 py-2.5">
              <span className="grid size-8 place-items-center rounded-[10px] bg-white dark:bg-white/10">
                <Icon className={cn("size-4", METHOD_TINT[p.method])} strokeWidth={1.9} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold">{p.method}</span>
                {p.tendered && p.tendered > p.amount && (
                  <span className="block text-[11.5px] text-muted-foreground tabular-nums">
                    Given {rs(p.tendered)} · change {rs(p.tendered - p.amount)}
                  </span>
                )}
              </span>
              <span className="text-[13.5px] font-semibold tabular-nums">{rs(p.amount)}</span>
            </li>
          );
        })}
        {bill.refunds.map((r, i) => (
          <li key={`r${i}`} className="flex items-center gap-3 rounded-[14px] bg-[#f5f1ff] px-3 py-2.5 dark:bg-[#7c3aed]/10">
            <span className="grid size-8 place-items-center rounded-[10px] bg-white text-[#7c3aed] dark:bg-white/10 dark:text-[#c4b5fd]">
              <RotateCcw className="size-4" strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold">Refunded</span>
              <span className="block truncate text-[11.5px] text-muted-foreground">{r.reason}</span>
            </span>
            <span className="text-[13.5px] font-semibold text-[#6d28d9] tabular-nums dark:text-[#c4b5fd]">− {rs(r.amount)}</span>
          </li>
        ))}
      </ul>
      {actions && (
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-10 rounded-[12px]" onClick={onPrint}>
          <Printer /> Print
        </Button>
        <Button variant="outline" className="h-10 rounded-[12px]" disabled={bill.state === "refunded"} onClick={onRefund}>
          <RotateCcw /> Refund
        </Button>
      </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ activity */

const AUDIT_COLOR: Record<string, string> = {
  order_created: "#16a34a",
  order_round_sent: "#ea580c",
  order_line_voided: "#dc2626",
  order_discount: "#16a34a",
  order_discount_applied: "#16a34a",
  order_updated: "#2563eb",
  order_paid: "#16a34a",
  bill_voided: "#a1a1aa",
  bill_refunded: "#7c3aed",
  bill_reprinted: "#2563eb",
  cancel_order: "#a1a1aa",
  order_cancelled: "#a1a1aa",
};

function fmtAuditTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function Activity({ bill }: { bill: BillView }) {
  const ev: { color: string; title: string; sub: string }[] = [];

  if (bill.auditChanges && bill.auditChanges.length > 0) {
    for (const c of bill.auditChanges) {
      const subParts = [
        fmtAuditTime(c.createdAt),
        c.actorName,
        c.approvedByName ? `approved by ${c.approvedByName}` : null,
        c.reason,
        c.amount !== null && c.amount > 0 ? rs(c.amount) : null,
      ].filter(Boolean);
      ev.push({
        color: AUDIT_COLOR[c.kind] ?? "#64748b",
        title: c.summary,
        sub: subParts.join(" · "),
      });
    }
  } else {
    const at = openedAt(bill);
    ev.push({
      color: "#16a34a",
      title: bill.type === "dine-in" ? "Table seated" : "Order placed",
      sub: [at || "Just now", bill.guests ? `${bill.guests} guests` : bill.customer, bill.server].filter(Boolean).join(" · "),
    });
    const first = bill.lines.filter((l) => (l.round ?? 1) === 1).reduce((a, l) => a + l.qty, 0);
    const firstOut = first + removedItemsOf(bill).reduce((a, r) => a + r.qty, 0);
    if (firstOut) ev.push({ color: "#2563eb", title: "Sent to kitchen", sub: `${firstOut} item${firstOut === 1 ? "" : "s"}` });
    for (const c of bill.changes ?? []) {
      const n = c.added.reduce((a, x) => a + x.qty, 0);
      if (n) ev.push({ color: "#ea580c", title: `Round ${c.round} sent to kitchen`, sub: `${c.at} · ${c.added.map((x) => `${x.qty}× ${x.name}`).join(", ")}` });
      if (c.removed.length) ev.push({ color: "#dc2626", title: `Took off ${c.removed.map((x) => `${x.qty}× ${x.name}`).join(", ")}`, sub: [c.at, c.by, c.reason].filter(Boolean).join(" · ") });
    }
    if (bill.discountPct) ev.push({ color: "#16a34a", title: `${bill.discountPct}% discount given`, sub: `− ${rs(bill.totals.discount)}` });
    if (bill.state === "open" && bill.billRequested) ev.push({ color: "#d97706", title: "Guest asked for the bill", sub: "Waiting to pay" });
    if (bill.voided) ev.push({ color: "#a1a1aa", title: "Bill voided", sub: [bill.closed, bill.voided.by].filter(Boolean).join(" · ") });
    else if (bill.state !== "open") {
      const methods = bill.payments.map((p) => p.method).filter((m, i, a) => a.indexOf(m) === i).join(" + ");
      ev.push({ color: "#16a34a", title: `Paid by ${methods}`, sub: [bill.closed, bill.cashier].filter(Boolean).join(" · ") });
    }
    for (const r of bill.refunds) ev.push({ color: "#7c3aed", title: `${rs(r.amount)} refunded`, sub: [r.at, r.by, r.reason].filter(Boolean).join(" · ") });
  }

  return (
    <div className={cn(CARD, "px-5 py-4")}>
      <p className="mb-3 text-[13px] font-semibold">Activity</p>
      <ol>
        {ev.map((e, i) => (
          <li key={i} className="relative flex gap-3 pb-3 last:pb-0">
            {i < ev.length - 1 && <span className="absolute top-4 bottom-0 left-[5px] w-[1.5px] bg-[#ece7e2] dark:bg-white/10" />}
            <span className="mt-[3px] size-3 shrink-0 rounded-full border-[2.5px] border-white dark:border-card" style={{ background: e.color, boxShadow: `0 0 0 1.5px ${e.color}` }} />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">{e.title}</span>
              <span className="block text-[12px] text-muted-foreground tabular-nums">{e.sub}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PrintablePreBill({ bill }: { bill: BillView }) {
  const t = bill.totals;
  return (
    <div className="receipt hidden font-mono text-[11px] leading-snug text-black print:block">
      <p className="text-center text-[11px] font-bold tracking-[0.08em]">
        PRE-BILL · NOT A TAX RECEIPT
      </p>
      <p className="mt-1 text-center font-bold">{billTitle(bill)}</p>
      <p className="text-center text-[10px]">
        {bill.type === "dine-in" && bill.table ? `Table ${bill.table}` : titleOf(bill)} · {today()}
      </p>
      <div className="my-2 border-t border-dashed border-black" />
      <ul className="space-y-1">
        {bill.lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-2">
            <span>
              {l.qty}x {l.name}
              {l.detail ? ` (${l.detail})` : ""}
            </span>
            <span className="shrink-0 tabular-nums">{rs(l.unit * l.qty)}</span>
          </li>
        ))}
      </ul>
      <div className="my-2 border-t border-dashed border-black" />
      <div className="space-y-0.5 tabular-nums">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{rs(t.subtotal)}</span>
        </div>
        {t.discount > 0 && (
          <div className="flex justify-between">
            <span>Discount ({bill.discountPct}%)</span>
            <span>-{rs(t.discount)}</span>
          </div>
        )}
        {t.service > 0 && (
          <div className="flex justify-between">
            <span>Service</span>
            <span>{rs(t.service)}</span>
          </div>
        )}
        {t.packaging > 0 && (
          <div className="flex justify-between">
            <span>Packaging</span>
            <span>{rs(t.packaging)}</span>
          </div>
        )}
        {t.delivery > 0 && (
          <div className="flex justify-between">
            <span>Delivery</span>
            <span>{rs(t.delivery)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Est. tax ({t.taxPct}%)</span>
          <span>{rs(t.tax)}</span>
        </div>
        {t.roundOff !== 0 && (
          <div className="flex justify-between">
            <span>Rounding</span>
            <span>{rs(t.roundOff)}</span>
          </div>
        )}
        <div className="mt-1 flex justify-between border-t border-black pt-1 text-[13px] font-bold">
          <span>TOTAL DUE</span>
          <span>{rs(t.total)}</span>
        </div>
      </div>
      <p className="mt-3 text-center text-[10px]">PRE-BILL · NOT A TAX RECEIPT</p>
    </div>
  );
}

/* ------------------------------------------------------------ the whole pane */

/**
 * The opened bill, in two steps. First just the receipt, with the two things a cashier does next:
 * edit the order or take payment. Taking payment swaps the receipt for the payment panel (with a
 * way back); closed bills show the receipt with how it was paid, and print / refund.
 */
export function BillDetail({
  bill,
  area,
  onClose,
  onPaid,
  onSplit,
  onDiscount,
  onEdit,
  onTakeOff,
  onRefund,
  onVoid,
}: {
  bill: BillView;
  area?: string;
  onClose?: () => void;
  onPaid: (no: number) => void;
  onSplit: () => void;
  onDiscount: () => void;
  /** add more to an open bill: opens it on the order terminal */
  onEdit: () => void;
  /** take items that were already ordered off the bill, with a reason */
  onTakeOff: () => void;
  onRefund: () => void;
  onVoid: () => void;
}) {
  const open = bill.state === "open";
  const empty = !bill.lines.length;
  const [step, setStep] = useState<"receipt" | "pay">("receipt");
  const paying = open && step === "pay";
  const s = useSettings();
  const session = useSession();
  const { serverIdByBillNo } = useBills();
  const serverId = bill.serverId ?? (bill.no ? serverIdByBillNo[bill.no] : undefined);

  // Settings › Billing: reprinting a paid bill can need a manager's PIN; uses real server print outcomes
  // and offers a browser pre-bill print fallback when no ESC/POS receipt printer is configured.
  const print = async () => {
    if (!serverId) {
      if (open && typeof window !== "undefined") {
        toast("No ESC/POS printer linked", {
          description: "Opening browser print for this PRE-BILL · NOT A TAX RECEIPT.",
          action: {
            label: "Print pre-bill",
            onClick: () => window.print(),
          },
        });
        return;
      }
      toast.error("Cannot reprint an unsaved bill");
      return;
    }

    try {
      let approvalToken: string | undefined;
      if (!open && s.reprintNeedsPin && session?.member?.role !== "manager") {
        const approved = await askManagerToken({
          title: `Approve reprinting ${billTitle(bill)}`,
          detail: "Reprints are logged against the manager.",
          action: "reprint",
          entityId: serverId,
        });
        if (!approved) return;
        approvalToken = approved.approvalToken;
      }

      // Never combine `kickDrawer: true` with reprint approval on `/print`
      const res = await apiPost<{
        ok: boolean;
        error?: string;
        results?: PrintOutcomeEntry[];
        warnings?: string[];
      }>(
        `/api/bills/${encodeURIComponent(serverId)}/print`,
        open ? {} : { reason: "Manual reprint from Bills" },
        { approvalToken },
      );

      const results = res.results ?? [];
      const outcome = formatPrintOutcome(results);

      if (!res.ok) {
        const noPrinterConfigured =
          open &&
          (results.every((r) => !("printerId" in r) || !(r as { printerId?: string }).printerId) ||
            /no enabled receipt printer/i.test(res.error ?? res.warnings?.[0] ?? ""));
        if (noPrinterConfigured && typeof window !== "undefined") {
          toast("No ESC/POS receipt printer configured", {
            description: "Print a browser pre-bill marked PRE-BILL · NOT A TAX RECEIPT.",
            action: {
              label: "Print pre-bill",
              onClick: () => window.print(),
            },
          });
          return;
        }
        toast.error(open ? "Pre-bill print failed" : "Receipt reprint failed", {
          description:
            results.length > 0
              ? outcome.summary
              : (res.error ?? res.warnings?.[0] ?? "Check the counter printer."),
          action: {
            label: "Retry",
            onClick: () => {
              void print();
            },
          },
        });
        return;
      }

      toast.success(open ? "Pre-bill sent" : "Receipt reprinted", {
        description:
          results.length > 0
            ? `${billTitle(bill)} · ${outcome.summary}`
            : `${billCode(bill.no ?? "")} sent`,
      });
    } catch (err) {
      toast.error("Print failed", {
        description: err instanceof ApiClientError ? err.message : "Check the counter printer.",
        action: {
          label: "Retry",
          onClick: () => {
            void print();
          },
        },
      });
    }
  };

  return (
    <div className="@container flex h-full flex-col">
      {/* who and how long */}
      <div className="flex items-start gap-3.5 border-b border-[#ece8e4] px-5 pt-5 pb-4 dark:border-white/[0.07]">
        {paying ? (
          <Button variant="outline" size="icon" className="size-12 shrink-0 rounded-[14px] bg-white dark:bg-white/[0.03]" onClick={() => setStep("receipt")} aria-label="Back to the bill">
            <ArrowLeft />
          </Button>
        ) : (
          <BillTile bill={bill} inverted className="size-12 rounded-[14px] text-[17px]" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="truncate text-[19px] leading-6 font-bold tracking-[-0.02em]">{paying ? "Take payment" : titleOf(bill)}</h2>
            {!paying && <StateChip bill={bill} />}
          </div>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-muted-foreground tabular-nums [&_svg]:size-3.5">
            {paying ? (
              <span>
                {titleOf(bill)} · {billTitle(bill)}
              </span>
            ) : (
              <>
                {bill.no && (
                  <span className="inline-flex items-center gap-1">
                    <Hash /> {bill.no}
                  </span>
                )}
                {(bill.guests || area) && (
                  <span className="inline-flex items-center gap-1">
                    <Users /> {[bill.guests && `${bill.guests} guests`, area].filter(Boolean).join(" · ")}
                  </span>
                )}
                {(bill.server || bill.cashier) && (
                  <span className="inline-flex items-center gap-1">
                    <UserRound /> {bill.server ?? bill.cashier}
                  </span>
                )}
                {open && bill.minutesOpen ? (
                  <span className={cn("inline-flex items-center gap-1 font-medium", timeTone(bill.minutesOpen))}>
                    <Timer /> {shortDuration(bill.minutesOpen)}
                  </span>
                ) : (
                  !open && <span>Closed {bill.closed}</span>
                )}
              </>
            )}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {open && !paying && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-9 rounded-full" aria-label="More actions">
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 rounded-xl">
                <DropdownMenuItem onSelect={print} disabled={empty}>
                  <Printer /> Print bill
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onTakeOff} disabled={empty}>
                  <Minus /> Take items off
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onDiscount} disabled={empty}>
                  <Percent /> Discount
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onSplit} disabled={empty || !s.splitBill}>
                  <Split /> Split bill
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={onVoid}>
                  <Ban /> Void bill
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {onClose && (
            <Button variant="ghost" size="icon" className="size-9 rounded-full" onClick={onClose} aria-label="Close bill">
              <X />
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {paying ? (
          <div className="space-y-4">
            {/* what is being paid for, in one line, so the cashier can check it at a glance */}
            <button
              type="button"
              onClick={() => setStep("receipt")}
              className="flex w-full items-center gap-3 rounded-[16px] bg-white px-4 py-3 text-left ring-1 ring-[#ece8e4] transition-colors hover:bg-[#fbfaf8] dark:bg-card dark:ring-white/[0.07]"
            >
              <ReceiptText className="size-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold">
                  {bill.totals.items} item{bill.totals.items === 1 ? "" : "s"} · {billTitle(bill)}
                </span>
                <span className="block truncate text-[12px] text-muted-foreground">{[...new Set(bill.lines.map((l) => l.name))].join(", ")}</span>
              </span>
              <span className="text-[12.5px] font-medium text-[#c2410c] dark:text-[#fdba74]">View bill</span>
            </button>
            <PayPanel key={`${bill.key}-${bill.totals.total}`} bill={bill} onPaid={onPaid} onSplit={onSplit} onDiscount={onDiscount} />
          </div>
        ) : (
          <div className="space-y-4">
            <Receipt bill={bill} onEdit={open ? onEdit : undefined} />
            {!open && <PaidPanel bill={bill} onRefund={onRefund} onPrint={print} actions={false} />}
            <details className="group rounded-[16px] bg-white ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07] [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-[13px] font-semibold">
                Bill history
                <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <div className="-mt-1 [&>div]:rounded-none [&>div]:bg-transparent [&>div]:pt-0 [&>div]:ring-0 [&>div>p:first-child]:hidden">
                <Activity bill={bill} />
              </div>
            </details>
          </div>
        )}
      </div>

      {/* the two next steps, always in reach */}
      {!paying && bill.state !== "voided" && (
        <div className="border-t border-[#ece8e4] bg-white/80 px-5 py-4 backdrop-blur dark:border-white/[0.07] dark:bg-card/80">
          {open ? (
            <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)] gap-2.5">
              <Button variant="outline" className="h-12 rounded-[14px] text-[14.5px]" onClick={onEdit}>
                <Plus /> Add to order
              </Button>
              <Button className={cn(PRIMARY, "h-12 rounded-[14px] text-[14.5px]")} disabled={empty} onClick={() => setStep("pay")}>
                <Wallet /> Pay {rs(bill.totals.total)}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="outline" className="h-12 rounded-[14px] text-[14.5px]" disabled={bill.state === "refunded"} onClick={onRefund}>
                <RotateCcw /> Refund
              </Button>
              <Button className="h-12 rounded-[14px] bg-foreground text-[14.5px] text-background hover:bg-foreground/90" onClick={print}>
                <Printer /> Print receipt
              </Button>
            </div>
          )}
        </div>
      )}
      {open && <PrintablePreBill bill={bill} />}
    </div>
  );
}
