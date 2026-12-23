"use client";

import { useState } from "react";
import { Banknote, Bike, BookUser, CreditCard, Landmark, Minus, Plus, Smartphone, Ticket, type LucideIcon } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PRIMARY } from "@/components/tables/layout-editor";
import { billTotals, paidAmount, refundedAmount, REFUND_REASONS, VOID_REASONS, type BillMethod } from "@/lib/bills-data";
import type { Settings } from "@/lib/settings";
import { billCode, formatPrintOutcome, useSettings } from "@/lib/use-settings";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useBillActions, type BillView } from "./bills-store";

export const METHOD_ICON: Record<BillMethod, LucideIcon> = {
  Cash: Banknote,
  Card: CreditCard,
  JazzCash: Smartphone,
  Easypaisa: Smartphone,
  Bank: Landmark,
  Account: BookUser,
  Foodpanda: Bike,
  Coupon: Ticket,
};

export const billTitle = (b: Pick<BillView, "no">) => (b.no ? `Bill ${billCode(b.no)}` : "New bill");

/** Shared header for the three bill dialogs: a small eyebrow, the question, one line of context. */
export function Head({ eyebrow, title, sub }: { eyebrow: string; title: string; sub: string }) {
  return (
    <div className="border-b px-6 pt-6 pb-5">
      <p className="text-xs font-medium text-muted-foreground">{eyebrow}</p>
      <DialogTitle className="mt-1 text-xl font-semibold tracking-tight">{title}</DialogTitle>
      <DialogDescription className="mt-1">{sub}</DialogDescription>
    </div>
  );
}

export function Foot({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:justify-end">{children}</div>;
}

export function Chips({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={cn(
            "h-8 rounded-full border px-3 text-[12.5px] font-medium transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
            value === o ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ take payment */

export const SETTLE_METHODS: BillMethod[] = ["Cash", "Card", "JazzCash", "Easypaisa", "Bank"];

/** The settle buttons Settings › Payments has switched on (cash stays as the fallback). */
export function settleMethods(s: Settings): BillMethod[] {
  const on: Record<string, boolean> = { Cash: s.methods.cash, Card: s.methods.card, JazzCash: s.methods.jazzcash, Easypaisa: s.methods.easypaisa, Bank: s.methods.bank };
  const list = SETTLE_METHODS.filter((m) => on[m]);
  return list.length ? list : ["Cash"];
}

/** Cash amounts a cashier is actually handed: the exact sum, then the next round notes above it. */
export function quickCash(due: number) {
  const ups = [500, 1000, 5000].map((step) => Math.ceil(due / step) * step);
  return [...new Set([due, ...ups])].filter((v) => v >= due).slice(0, 4);
}

/** Equal shares of a bill; the last share takes the rupees left over by rounding. */
function shares(total: number, n: number) {
  const each = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? total - each * (n - 1) : each));
}

export function SplitDialog({ bill, onClose, onDone }: { bill: BillView; onClose: () => void; onDone: (no: number) => void }) {
  const { settle } = useBillActions();
  const s = useSettings();
  const options = settleMethods(s);
  const [n, setN] = useState(Math.min(Math.max(bill.guests ?? 2, 2), 8));
  const [methods, setMethods] = useState<BillMethod[]>(() => Array<BillMethod>(12).fill(options[0]));
  const [submitting, setSubmitting] = useState(false);
  const activeMethods = methods.slice(0, n);
  const allReduced = activeMethods.every((m) => m === "Card" || m === "JazzCash" || m === "Easypaisa");
  const payKind = allReduced ? (activeMethods[0] === "Card" ? "card" : "wallet") : "cash";
  const due = billTotals(bill.lines, bill.type, bill.discountPct, payKind).total;
  const parts = shares(due, n);
  const setMethod = (i: number, m: BillMethod) => setMethods((l) => l.map((x, j) => (j === i ? m : x)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const settled = await settle(bill, parts.map((amount, i) => ({ method: methods[i], amount })));
      if (!settled) return;
      const used = methods.slice(0, n).filter((m, i, a) => a.indexOf(m) === i).join(" + ");
      toast.success(`${billTitle({ no: settled.no })} paid`, { description: `${rs(due)} split ${n} ways · ${used}` });
      if (settled.printResults && settled.printResults.length > 0) {
        const out = formatPrintOutcome(settled.printResults);
        if (out.failed.length > 0) toast.error("Receipt print issue", { description: out.summary });
        else if (out.sentNames.length > 0) toast.success("Receipt sent", { description: out.summary });
      } else if (settled.printWarnings && settled.printWarnings.length > 0) {
        toast.error("Receipt print issue", { description: settled.printWarnings[0] });
      }
      onDone(settled.no);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[480px]">
        <form onSubmit={submit}>
          <Head eyebrow={billTitle(bill)} title="Split the bill" sub={`${rs(due)} shared equally. Each share can be paid a different way.`} />
          <div className="space-y-5 p-6">
            <div className="flex items-center justify-between rounded-2xl bg-muted/60 px-4 py-3">
              <span className="text-sm text-muted-foreground">Split between</span>
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="icon" className="size-9 rounded-full" disabled={n <= 2} onClick={() => setN(n - 1)} aria-label="One fewer share">
                  <Minus />
                </Button>
                <span className="w-16 text-center text-[17px] font-semibold tabular-nums">{n} ways</span>
                <Button type="button" variant="outline" size="icon" className="size-9 rounded-full" disabled={n >= 12} onClick={() => setN(n + 1)} aria-label="One more share">
                  <Plus />
                </Button>
              </div>
            </div>
            <ul className="max-h-[320px] space-y-2 overflow-y-auto">
              {parts.map((amount, i) => (
                <li key={i} className="flex items-center gap-3 rounded-2xl border px-3.5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] text-muted-foreground">Share {i + 1}</span>
                    <span className="block text-[15px] font-semibold tabular-nums">{rs(amount)}</span>
                  </span>
                  <span className="flex gap-1">
                    {options.map((m) => {
                      const Icon = METHOD_ICON[m];
                      const on = methods[i] === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          title={m}
                          aria-label={`Share ${i + 1} by ${m}`}
                          aria-pressed={on}
                          onClick={() => setMethod(i, m)}
                          className={cn("grid size-9 place-items-center rounded-xl border transition-colors", on ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                        >
                          <Icon className="size-4" strokeWidth={1.9} />
                        </button>
                      );
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <Foot>
            <Button type="button" variant="outline" className="h-10 rounded-full px-5" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} className={cn(PRIMARY, "h-10 px-5")}>
              {submitting ? "Recording…" : `Take ${n} payments · ${rs(due)}`}
            </Button>
          </Foot>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ discount */

export function DiscountDialog({ bill, onClose }: { bill: BillView; onClose: () => void }) {
  const { applyDiscount } = useBillActions();
  const s = useSettings();
  const presets = s.discountPresets.filter((p) => p > 0).slice(0, 8);
  const [pct, setPct] = useState(bill.discountPct ? String(bill.discountPct) : "");
  const [submitting, setSubmitting] = useState(false);
  const value = Math.min(parseMoney(pct), 100);
  // Settings › Discounts: above this a manager has to approve with their PIN
  const needsManager = value > s.discountMax;
  const after = billTotals(bill.lines, bill.type, value);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const ok = await applyDiscount(bill, value);
      if (!ok) return;
      toast.success(value ? `${value}% discount applied` : "Discount removed", { description: `${billTitle(bill)} · now ${rs(after.total)}` });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[440px]">
        <form onSubmit={submit}>
          <Head eyebrow={billTitle(bill)} title="Give a discount" sub="Taken off the food, before service charge and tax." />
          <div className="space-y-4 p-6">
            <div className="grid grid-cols-4 gap-2">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={value === p}
                  onClick={() => setPct(String(p))}
                  className={cn("h-12 rounded-2xl border text-[15px] font-semibold tabular-nums transition-colors", value === p ? "border-[#f26b2a] bg-[#fff6f0] dark:bg-[#f26b2a]/10" : "hover:bg-muted/60")}
                >
                  {p}%
                </button>
              ))}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="discount-pct">Or another amount</Label>
              <div className="flex h-11 items-center rounded-2xl border px-4 focus-within:ring-2 focus-within:ring-ring/40">
                <input id="discount-pct" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="0" className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold tabular-nums outline-none" />
                <span className="text-muted-foreground">%</span>
              </div>
              {needsManager && <p className="text-sm text-[#b45309] dark:text-[#fbbf24]">Above {s.discountMax}% needs a manager&apos;s PIN.</p>}
            </div>
            <div className="flex items-baseline justify-between rounded-2xl bg-muted/60 px-4 py-3 tabular-nums">
              <span className="text-sm text-muted-foreground">
                New total{after.total < bill.totals.total && <span className="text-[#16a34a] dark:text-[#4ade80]"> · saves {rs(bill.totals.total - after.total)}</span>}
              </span>
              <span className="text-xl font-semibold tracking-tight">{rs(after.total)}</span>
            </div>
          </div>
          <Foot>
            {bill.discountPct > 0 && (
              <Button type="button" variant="ghost" className="h-10 rounded-full px-5 sm:mr-auto" onClick={() => setPct("0")}>
                Remove discount
              </Button>
            )}
            <Button type="button" variant="outline" className="h-10 rounded-full px-5" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} className={cn(PRIMARY, "h-10 px-5")}>
              {submitting ? "Applying…" : value ? `Apply ${value}%` : "Save"}
            </Button>
          </Foot>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ refund */

export function RefundDialog({ bill, onClose }: { bill: BillView; onClose: () => void }) {
  const { refund } = useBillActions();
  const left = paidAmount(bill) - refundedAmount(bill);
  const [whole, setWhole] = useState(true);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [tried, setTried] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const value = whole ? left : parseMoney(amount);
  const why = reason === "Other" ? other.trim() : reason;
  const error = !value ? "Enter an amount" : value > left ? `You can refund up to ${rs(left)}` : !why ? "Choose a reason" : null;
  const back = bill.payments.map((p) => p.method).filter((m, i, a) => a.indexOf(m) === i).join(" and ");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (error || !bill.no || submitting) return;
    setSubmitting(true);
    try {
      const ok = await refund(bill.no, value, why);
      if (!ok) return;
      toast.success(`${rs(value)} refunded`, { description: `${billTitle(bill)} · ${why}` });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[460px]">
        <form onSubmit={submit}>
          <Head eyebrow={billTitle(bill)} title="Refund this bill" sub={`${rs(left)} can still be refunded. It goes back by ${back || "the original method"}.`} />
          <div className="space-y-5 p-6">
            <div className="grid grid-cols-2 gap-2">
              {[
                [true, "Full refund", rs(left)],
                [false, "Part of it", "Enter an amount"],
              ].map(([on, title, hint]) => (
                <button
                  key={String(on)}
                  type="button"
                  aria-pressed={whole === on}
                  onClick={() => setWhole(on as boolean)}
                  className={cn("rounded-2xl border px-4 py-3 text-left transition-colors", whole === on ? "border-[#f26b2a] bg-[#fff6f0] dark:bg-[#f26b2a]/10" : "hover:bg-muted/60")}
                >
                  <span className="block text-sm font-semibold">{title as string}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums">{hint as string}</span>
                </button>
              ))}
            </div>
            {!whole && (
              <div className="grid gap-2">
                <Label htmlFor="refund-amount">Amount</Label>
                <Input id="refund-amount" inputMode="decimal" autoFocus placeholder={String(Math.min(left, 500))} value={amount} onChange={(e) => setAmount(cleanMoneyInput(e.target.value))} className="h-11 rounded-2xl text-base font-semibold tabular-nums" />
              </div>
            )}
            <div className="grid gap-2">
              <Label>Reason</Label>
              <Chips options={[...REFUND_REASONS, "Other"]} value={reason} onChange={setReason} />
              {reason === "Other" && <Input autoFocus placeholder="Dish was too salty" value={other} onChange={(e) => setOther(e.target.value)} className="mt-1 h-10 rounded-2xl" />}
            </div>
            {tried && error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <Foot>
            <Button type="button" variant="outline" className="h-10 rounded-full px-5" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} className="h-10 rounded-full bg-[#dc2626] px-5 text-white hover:bg-[#c81e1e]">
              {submitting ? "Refunding…" : `Refund ${value && value <= left ? rs(value) : ""}`}
            </Button>
          </Foot>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ void */

export function VoidDialog({ bill, onClose, onDone }: { bill: BillView; onClose: () => void; onDone: (no: number) => void }) {
  const { voidOpen } = useBillActions();
  const s = useSettings();
  // Settings › Security › voids above the limit need a manager PIN
  const needsManager = s.pinVoids && bill.totals.total > s.voidLimit;
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!reason || submitting) return;
    setSubmitting(true);
    try {
      const no = await voidOpen(bill, reason);
      if (no === null) return;
      toast.success(`${billTitle({ no })} voided`, { description: reason });
      onDone(no);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[440px]">
        <form onSubmit={submit}>
          <Head eyebrow={billTitle(bill)} title="Void this bill?" sub={`No money has been taken. The ${rs(bill.totals.total)} bill is cancelled and kept on record${bill.table ? `, and Table ${bill.table} is freed` : ""}.`} />
          <div className="space-y-2 p-6">
            <Label>Reason</Label>
            <Chips options={VOID_REASONS} value={reason} onChange={setReason} />
            {tried && !reason && <p className="pt-1 text-sm text-destructive">Choose a reason</p>}
            {needsManager && <p className="pt-1 text-[12.5px] text-muted-foreground">Bills above {rs(s.voidLimit)} need a manager&apos;s PIN to void.</p>}
          </div>
          <Foot>
            <Button type="button" variant="outline" className="h-10 rounded-full px-5" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} className="h-10 rounded-full bg-[#dc2626] px-5 text-white hover:bg-[#c81e1e]">
              {submitting ? "Voiding…" : "Void bill"}
            </Button>
          </Foot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
