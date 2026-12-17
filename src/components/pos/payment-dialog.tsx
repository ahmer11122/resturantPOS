"use client";

import { useRef, useState } from "react";
import { motion } from "motion/react";
import { Banknote, Check, CreditCard, Printer, Smartphone } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePos, type Order, type Totals } from "./pos-store";
import { orderLabel, useOrderActions, type PayMethod } from "./use-order-actions";
import { fmt, rs } from "@/lib/format";
import { cn } from "@/lib/utils";

const METHODS: { id: PayMethod; label: string; icon: typeof Banknote }[] = [
  { id: "Cash", label: "Cash", icon: Banknote },
  { id: "Card", label: "Card", icon: CreditCard },
  { id: "JazzCash", label: "JazzCash / Easypaisa", icon: Smartphone },
];

/** Exact, then the next round amounts a customer is likely to hand over. */
function quickCash(total: number) {
  const ups = [100, 500, 1000, 5000].map((step) => Math.ceil(total / step) * step);
  return [...new Set([total, ...ups])].filter((v) => v >= total).slice(0, 4);
}

interface Paid {
  order: Order;
  totals: Totals;
  method: PayMethod;
  tendered: number;
  time: string;
}

function Receipt({ paid }: { paid: Paid }) {
  const { order, totals } = paid;
  return (
    <div className="receipt space-y-3 rounded-2xl border border-dashed bg-muted/40 p-4 font-mono text-xs">
      <div className="text-center">
        <p className="font-sans text-sm font-semibold">Spice Route · Gulberg</p>
        <p className="text-muted-foreground">
          Order #{order.number} · {orderLabel(order)} · {paid.time}
        </p>
      </div>
      <div className="space-y-1 border-y border-dashed py-2">
        {order.lines.map((l) => (
          <div key={l.key} className="flex justify-between gap-3">
            <span className="truncate">
              {l.qty}× {l.name}
              {l.variant ? ` (${l.variant})` : ""}
            </span>
            <span className="tabular-nums">{fmt(l.qty * l.unitPrice)}</span>
          </div>
        ))}
      </div>
      <div className="space-y-0.5">
        <Row label="Subtotal" value={totals.subtotal} />
        {totals.discount > 0 && <Row label={`Discount (${order.discountPct}%)`} value={-totals.discount} />}
        {totals.service > 0 && <Row label={`Service (${totals.servicePct}%)`} value={totals.service} />}
        {totals.delivery > 0 && <Row label="Delivery" value={totals.delivery} />}
        <Row label={`Sales tax (${totals.taxPct}%)`} value={totals.tax} />
        <div className="flex justify-between pt-1 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{rs(totals.total)}</span>
        </div>
        <Row label={`Paid · ${paid.method}`} value={paid.tendered} />
        {paid.tendered > totals.total && <Row label="Change" value={paid.tendered - totals.total} />}
      </div>
      <p className="text-center text-muted-foreground">Thank you — see you again!</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span className="tabular-nums">{value < 0 ? `−${fmt(-value)}` : fmt(value)}</span>
    </div>
  );
}

function PaymentBody({ onClose, onPaid }: { onClose: () => void; onPaid: () => void }) {
  const { order, totals, completePayment } = useOrderActions();
  const [method, setMethod] = useState<PayMethod>("Cash");
  const [tendered, setTendered] = useState<string>("");
  const [reference, setReference] = useState("");
  const [paid, setPaid] = useState<Paid | null>(null);

  const cash = Number(tendered.replace(/[^\d]/g, "")) || 0;
  const enough = method !== "Cash" || cash >= totals.total;
  const change = method === "Cash" ? Math.max(0, cash - totals.total) : 0;

  const pay = () => {
    if (!enough) return;
    completePayment(method);
    onPaid();
    setPaid({
      order,
      totals,
      method,
      tendered: method === "Cash" ? cash : totals.total,
      time: new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    });
  };

  if (paid) {
    return (
      <div className="space-y-5">
        <div className="flex flex-col items-center gap-3 pt-2 text-center">
          <motion.span
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 380, damping: 18 }}
            className="grid size-16 place-items-center rounded-full bg-success/12 text-success"
          >
            <Check className="size-8" strokeWidth={2.5} />
          </motion.span>
          <DialogHeader className="items-center">
            <DialogTitle className="text-xl">Payment received</DialogTitle>
            <DialogDescription>
              {rs(paid.totals.total)} by {paid.method}
              {paid.tendered > paid.totals.total && (
                <>
                  {" "}
                  · give <b className="text-foreground">{rs(paid.tendered - paid.totals.total)}</b> change
                </>
              )}
            </DialogDescription>
          </DialogHeader>
        </div>
        <Receipt paid={paid} />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11 rounded-full" onClick={() => window.print()}>
            <Printer /> Print receipt
          </Button>
          <Button className="h-11 rounded-full" onClick={onClose} autoFocus>
            New order
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle>Charge order #{order.number}</DialogTitle>
        <DialogDescription>
          {orderLabel(order)} · {totals.items} items
        </DialogDescription>
      </DialogHeader>

      <div className="rounded-2xl bg-muted/60 p-4 text-center">
        <p className="text-sm text-muted-foreground">Amount due</p>
        <p className="text-4xl font-semibold tracking-tight tabular-nums">
          <span className="mr-1 text-lg font-medium text-muted-foreground">Rs</span>
          {fmt(totals.total)}
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Payment method">
        {METHODS.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={method === m.id}
            onClick={() => setMethod(m.id)}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-xs font-medium transition-colors",
              method === m.id ? "border-brand bg-brand-soft ring-1 ring-brand" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            <m.icon className="size-5" />
            {m.label}
          </button>
        ))}
      </div>

      {method === "Cash" ? (
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="tendered">Cash received</Label>
            <Input
              id="tendered"
              inputMode="numeric"
              autoFocus
              value={tendered}
              onChange={(e) => setTendered(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && pay()}
              placeholder={fmt(totals.total)}
              className="h-12 rounded-xl text-lg tabular-nums"
            />
          </div>
          <div className="grid grid-cols-4 gap-2">
            {quickCash(totals.total).map((v, i) => (
              <Button key={v} variant="outline" className="h-10 rounded-xl text-xs tabular-nums" onClick={() => setTendered(String(v))}>
                {i === 0 ? "Exact" : fmt(v)}
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-xl border px-4 py-3 text-sm">
            <span className="text-muted-foreground">Change to give</span>
            <span className={cn("text-lg font-semibold tabular-nums", cash > 0 && !enough && "text-destructive")}>
              {cash > 0 && !enough ? `${rs(totals.total - cash)} short` : rs(change)}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="reference">{method === "Card" ? "Card slip / last 4 digits" : "Transaction ID"} (optional)</Label>
          <Input id="reference" value={reference} onChange={(e) => setReference(e.target.value)} className="h-11 rounded-xl" />
        </div>
      )}

      <Button className="h-12 w-full rounded-full bg-brand text-base text-brand-foreground hover:bg-brand/90" disabled={!enough} onClick={pay}>
        Complete payment
      </Button>
    </div>
  );
}

export function PaymentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { dispatch } = usePos();
  const paid = useRef(false);

  // however the dialog closes after a payment (New order, X, Esc), start a fresh order
  const change = (next: boolean) => {
    if (!next && paid.current) {
      paid.current = false;
      dispatch({ type: "reset" });
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="rounded-3xl sm:max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        {open && <PaymentBody onClose={() => change(false)} onPaid={() => (paid.current = true)} />}
      </DialogContent>
    </Dialog>
  );
}
