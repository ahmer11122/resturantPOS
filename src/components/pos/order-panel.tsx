"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChefHat, ChevronDown, Clock3, Minus, PauseCircle, Percent, Plus, ShoppingBag, StickyNote, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { usePos, computeTotals, type CartLine, type OrderType } from "./pos-store";
import { orderLabel, useOrderActions } from "./use-order-actions";
import { PaymentDialog } from "./payment-dialog";
import { useTables } from "@/components/tables/tables-store";
import { CHARGES } from "@/lib/menu-data";
import { fmt, rs } from "@/lib/format";
import { cn } from "@/lib/utils";

const TYPES: { id: OrderType; label: string }[] = [
  { id: "dine-in", label: "Dine-in" },
  { id: "takeaway", label: "Takeaway" },
  { id: "delivery", label: "Delivery" },
];

function HeldOrders() {
  const { state, dispatch } = usePos();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="relative rounded-full text-muted-foreground">
          <PauseCircle /> Held
          {state.held.length > 0 && (
            <span className="grid size-5 place-items-center rounded-full bg-brand text-[11px] font-semibold text-brand-foreground tabular-nums">{state.held.length}</span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-sm">
        <SheetHeader className="border-b">
          <SheetTitle>Held orders</SheetTitle>
          <SheetDescription>Tap an order to bring it back. The current order is held in its place.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {state.held.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">No orders on hold.</p>}
          {state.held.map((h) => {
            const t = computeTotals(h);
            return (
              <button
                key={h.number}
                onClick={() => {
                  dispatch({ type: "resume", number: h.number });
                  setOpen(false);
                }}
                className="w-full rounded-2xl border p-3.5 text-left transition-colors hover:border-foreground/20 hover:bg-muted/40"
              >
                <span className="flex items-center justify-between text-sm font-medium">
                  #{h.number} · {orderLabel(h)}
                  <span className="tabular-nums">{rs(t.total)}</span>
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock3 className="size-3" /> held at {h.heldAt} · {t.items} items
                </span>
              </button>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function OrderDetails() {
  const { state, dispatch } = usePos();
  const { tables } = useTables();
  const o = state.order;

  if (o.type === "dine-in") {
    return (
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Select value={o.table ?? ""} onValueChange={(v) => dispatch({ type: "table", value: v })}>
          <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Table">
            <SelectValue placeholder="Choose table" />
          </SelectTrigger>
          <SelectContent className="max-h-72 rounded-xl">
            {tables.map((t) => (
              <SelectItem key={t.no} value={t.no} disabled={t.status === "cleaning"}>
                <span className="font-medium">{t.no}</span>
                <span className="text-muted-foreground">
                  · {t.seats} seats · {t.status === "available" ? "free" : t.status}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex h-10 items-center rounded-xl border px-1" aria-label="Guests">
          <Button variant="ghost" size="icon" className="size-7 rounded-lg" onClick={() => dispatch({ type: "guests", value: o.guests - 1 })} aria-label="Fewer guests">
            <Minus />
          </Button>
          <span className="flex w-12 items-center justify-center gap-1 text-sm font-medium tabular-nums">
            <UserRound className="size-3.5 text-muted-foreground" />
            {o.guests}
          </span>
          <Button variant="ghost" size="icon" className="size-7 rounded-lg" onClick={() => dispatch({ type: "guests", value: o.guests + 1 })} aria-label="More guests">
            <Plus />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2">
      <Input
        value={o.customer.name}
        onChange={(e) => dispatch({ type: "customer", value: { name: e.target.value } })}
        placeholder={o.type === "delivery" ? "Customer name *" : "Customer name"}
        className="h-10 rounded-xl"
      />
      <Input
        value={o.customer.phone}
        inputMode="tel"
        onChange={(e) => dispatch({ type: "customer", value: { phone: e.target.value } })}
        placeholder={o.type === "delivery" ? "Phone *" : "Phone"}
        className="h-10 rounded-xl"
      />
      {o.type === "delivery" && (
        <Textarea
          value={o.customer.address}
          onChange={(e) => dispatch({ type: "customer", value: { address: e.target.value } })}
          placeholder="Delivery address *"
          className="col-span-2 min-h-14 resize-none rounded-xl"
        />
      )}
    </div>
  );
}

function LineRow({ line }: { line: CartLine }) {
  const { dispatch } = usePos();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(line.note ?? "");
  const detail = [line.variant, ...line.modifiers].filter(Boolean).join(" · ");
  const unsent = line.qty - line.sentQty;

  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -16, transition: { duration: 0.15 } }}
      transition={{ type: "spring", stiffness: 480, damping: 36 }}
      className="group rounded-2xl px-2 py-2.5 transition-colors hover:bg-muted/50"
    >
      <div className="flex gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-xl" aria-hidden>
          {line.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm leading-tight font-medium">{line.name}</p>
            <p className="text-sm font-semibold tabular-nums">{fmt(line.unitPrice * line.qty)}</p>
          </div>
          {detail && <p className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</p>}
          {line.note && !editing && <p className="mt-0.5 truncate text-xs text-brand italic">“{line.note}”</p>}
          <div className="mt-2 flex items-center gap-2">
            <div className="flex items-center rounded-full border">
              <button
                className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                onClick={() => dispatch({ type: "qty", key: line.key, delta: -1 })}
                disabled={line.qty <= line.sentQty}
                aria-label={`One less ${line.name}`}
              >
                <Minus className="size-3.5" />
              </button>
              <span className="w-6 text-center text-sm font-semibold tabular-nums">{line.qty}</span>
              <button
                className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => dispatch({ type: "qty", key: line.key, delta: 1 })}
                aria-label={`One more ${line.name}`}
              >
                <Plus className="size-3.5" />
              </button>
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">@ {fmt(line.unitPrice)}</span>
            {line.sentQty > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                <ChefHat className="size-3" /> {unsent > 0 ? `${line.sentQty} sent` : "In kitchen"}
              </span>
            )}
            <span className="ml-auto flex opacity-60 transition-opacity group-hover:opacity-100">
              <button className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setEditing((e) => !e)} aria-label="Add kitchen note">
                <StickyNote className="size-3.5" />
              </button>
              {unsent > 0 && (
                <button className="rounded-full p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => dispatch({ type: "remove", key: line.key })} aria-label={`Remove ${line.name}`}>
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </span>
          </div>
          {editing && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                dispatch({ type: "note", key: line.key, note });
                setEditing(false);
              }}
            >
              <Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the kitchen" className="h-8 rounded-lg text-xs" />
              <Button type="submit" size="sm" className="h-8 rounded-lg">
                Save
              </Button>
            </form>
          )}
        </div>
      </div>
    </motion.li>
  );
}

export function OrderPanel({ className }: { className?: string }) {
  const { state, dispatch } = usePos();
  const { order, totals, sendToKitchen, hold } = useOrderActions();
  const [paying, setPaying] = useState(false);
  const o = state.order;

  const charge = () => {
    if (sendToKitchen({ silent: true })) setPaying(true);
  };

  return (
    <aside className={cn("flex min-h-0 flex-col bg-card", className)}>
      {/* header */}
      <div className="space-y-3 border-b p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Current order</p>
            <p className="text-lg font-semibold tracking-tight">#{order.number}</p>
          </div>
          <div className="flex items-center gap-1">
            <HeldOrders />
            {o.lines.length > 0 && o.lines.every((l) => l.sentQty === 0) && (
              <Button variant="ghost" size="sm" className="rounded-full text-muted-foreground" onClick={() => dispatch({ type: "reset" })}>
                Clear
              </Button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-3 rounded-full bg-muted p-1" role="tablist" aria-label="Order type">
          {TYPES.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={o.type === t.id}
              onClick={() => dispatch({ type: "orderType", value: t.id })}
              className={cn("relative h-8 rounded-full text-sm font-medium text-muted-foreground transition-colors", o.type === t.id && "text-foreground")}
            >
              {o.type === t.id && (
                <motion.span layoutId="order-type" className="absolute inset-0 rounded-full bg-background shadow-sm" transition={{ type: "spring", stiffness: 500, damping: 38 }} />
              )}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>
        <OrderDetails />
      </div>

      {/* lines */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {o.lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <ShoppingBag className="size-6" />
            </span>
            <p className="text-sm font-medium">No items yet</p>
            <p className="text-xs text-muted-foreground">Tap a dish on the left to add it. Press / to search the menu.</p>
          </div>
        ) : (
          <ul>
            <AnimatePresence initial={false}>
              {o.lines.map((l) => (
                <LineRow key={l.key} line={l} />
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>

      {/* totals + actions */}
      <div className="space-y-3 border-t p-4">
        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between text-muted-foreground">
            <span>Subtotal · {totals.items} items</span>
            <span className="text-foreground tabular-nums">{rs(totals.subtotal)}</span>
          </div>
          <div className="flex items-center justify-between text-muted-foreground">
            <DropdownMenu>
              <DropdownMenuTrigger className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 hover:text-foreground">
                <Percent className="size-3.5" /> Discount{o.discountPct ? ` (${o.discountPct}%)` : ""}
                <ChevronDown className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="rounded-xl">
                <DropdownMenuLabel>Discount</DropdownMenuLabel>
                {CHARGES.discountPresets.map((d) => (
                  <DropdownMenuItem key={d} onSelect={() => dispatch({ type: "discount", value: d })}>
                    {d === 0 ? "No discount" : `${d}%`}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <span className={cn("tabular-nums", totals.discount > 0 && "text-success")}>{totals.discount ? `−${rs(totals.discount)}` : "—"}</span>
          </div>
          {o.type === "dine-in" && (
            <div className="flex justify-between text-muted-foreground">
              <span>Service ({totals.servicePct}%)</span>
              <span className="tabular-nums">{rs(totals.service)}</span>
            </div>
          )}
          {o.type === "delivery" && (
            <div className="flex justify-between text-muted-foreground">
              <span>Delivery fee</span>
              <span className="tabular-nums">{rs(totals.delivery)}</span>
            </div>
          )}
          <div className="flex justify-between text-muted-foreground">
            <span>Sales tax ({totals.taxPct}%)</span>
            <span className="tabular-nums">{rs(totals.tax)}</span>
          </div>
          <div className="flex items-baseline justify-between border-t border-dashed pt-2.5">
            <span className="font-medium">Total</span>
            <span className="text-2xl font-semibold tracking-tight">
              <span className="mr-1 text-sm font-medium text-muted-foreground">Rs</span>
              <AnimatedNumber value={totals.total} duration={0.5} />
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11 rounded-full" onClick={hold} disabled={!o.lines.length}>
            <PauseCircle /> Hold
          </Button>
          <Button variant="outline" className="h-11 rounded-full" onClick={() => sendToKitchen()} disabled={!totals.unsent}>
            <ChefHat /> Kitchen{totals.unsent > 0 && <span className="tabular-nums">({totals.unsent})</span>}
          </Button>
        </div>
        <Button
          className="h-13 w-full rounded-full bg-brand text-base font-semibold text-brand-foreground shadow-[0_10px_24px_-12px_var(--brand)] hover:bg-brand/90"
          disabled={!o.lines.length}
          onClick={charge}
        >
          Charge <span className="tabular-nums">{rs(totals.total)}</span>
        </Button>
      </div>

      <PaymentDialog open={paying} onOpenChange={setPaying} />
    </aside>
  );
}
