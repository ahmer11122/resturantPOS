"use client";

/* Guest orders and table calls from the QR menu, shown on the Waiter screen. A waiter checks each order and
   accepts it (it becomes a kitchen ticket on the table's bill) or declines it with a reason. */

import { useState, useSyncExternalStore } from "react";
import { Bell, Check, ReceiptText } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { rs } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { agoText, orderId, type QrOrder, type QrRequest } from "@/lib/qr-orders";
import { cn } from "@/lib/utils";
import { useQr } from "./qr-store";

const DECLINE_REASONS = ["A dish has run out", "The kitchen is closing", "This is not your table", "Please order with your waiter"];

/* the clock for "4 min ago": read on the client only (the prerender has no "now") and ticked every 20 s */
let nowCache = 0;
const subscribeNow = (cb: () => void) => {
  const id = setInterval(() => {
    nowCache = Date.now();
    cb();
  }, 20_000);
  return () => clearInterval(id);
};
const readNow = () => (nowCache ||= Date.now());

export function useNow() {
  return useSyncExternalStore(subscribeNow, readNow, () => 0);
}

const extraOf = (l: QrOrder["lines"][number]) => [l.variant, ...l.modifiers].filter(Boolean).join(" · ");

/* ------------------------------------------------------------------ order card */

export function OrderCard({ o, now }: { o: QrOrder; now: number }) {
  const { accept, decline } = useQr();
  const [busy, setBusy] = useState(false);
  const mins = Math.floor((now - o.createdAt) / 60_000);
  return (
    <article className="rounded-2xl border bg-card">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-5 py-3.5">
        <p className="text-[15px]">
          <span className="font-semibold">Table {o.table}</span>
          <span className="ml-2 text-[13px] text-muted-foreground">
            {o.guests} {o.guests === 1 ? "guest" : "guests"}
            {o.waiter ? ` · for ${o.waiter.split(" ")[0]}` : " · any waiter"}
            {o.name ? ` · ${o.name}` : ""}
          </span>
        </p>
        <p className="text-[13px] text-muted-foreground tabular-nums">
          Order {orderId(o.no, getSettings().orderPrefix)} · <span className={cn(mins >= 3 && "font-medium text-[#b45309] dark:text-amber-400")}>{agoText(o.createdAt, now)}</span>
        </p>
      </header>
      <ul className="px-5 py-2.5">
        {o.lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-4 py-1.5 text-[14px]">
            <span className="min-w-0">
              <span className="font-medium tabular-nums">{l.qty} ×</span> {l.name}
              {extraOf(l) && <span className="ml-2 text-[13px] text-muted-foreground">{extraOf(l)}</span>}
              {l.note && <span className="block text-[13px] text-muted-foreground">“{l.note}”</span>}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{rs(l.unitPrice * l.qty)}</span>
          </li>
        ))}
      </ul>
      {o.note && (
        <p className="mx-5 mb-3 border-l-2 border-foreground/70 pl-3 text-[13px] leading-5 text-[#57534e] dark:text-white/70">
          <span className="font-medium text-foreground">Guest note:</span> {o.note}
        </p>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
        <p className="text-[14px]">
          <span className="text-muted-foreground">Total </span>
          <span className="font-semibold tabular-nums">{rs(o.total)}</span>
          <span className="ml-1 text-[12.5px] text-muted-foreground">before tax</span>
        </p>
        <div className="flex gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" disabled={busy} className="h-10 rounded-xl border px-4 text-[13.5px] font-medium transition-colors hover:bg-muted">
                Decline
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 rounded-xl">
              <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">Tell table {o.table} why</DropdownMenuLabel>
              {DECLINE_REASONS.map((r) => (
                <DropdownMenuItem
                  key={r}
                  className="rounded-lg"
                  onSelect={async () => {
                    setBusy(true);
                    await decline(o, r);
                    setBusy(false);
                  }}
                >
                  {r}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await accept(o);
              setBusy(false);
            }}
            className="h-10 rounded-xl bg-brand px-4 text-[13.5px] font-semibold text-brand-foreground transition-colors hover:bg-[#c2410c] disabled:opacity-60"
          >
            Accept and send to kitchen
          </button>
        </div>
      </footer>
    </article>
  );
}

/* ------------------------------------------------------------------ calls from tables */

export function Calls({ list, now }: { list: QrRequest[]; now: number }) {
  const { done } = useQr();
  if (!list.length) return null;
  return (
    <section>
      <h2 className="text-[15px] font-semibold">
        Tables asking <span className="font-normal text-muted-foreground">· {list.length}</span>
      </h2>
      <ul className="mt-3 divide-y rounded-2xl border bg-card">
        {list.map((r) => {
          const I = r.kind === "waiter" ? Bell : ReceiptText;
          return (
            <li key={r.id} className="flex items-center gap-3.5 px-5 py-3">
              <I className="size-[18px] shrink-0 text-muted-foreground" />
              <p className="min-w-0 flex-1 text-[14px]">
                <span className="font-semibold">Table {r.table}</span> {r.kind === "waiter" ? "is calling a waiter" : "wants the bill"}
                <span className="ml-2 text-[13px] text-muted-foreground">
                  {agoText(r.createdAt, now)}
                  {r.waiter ? ` · ${r.waiter.split(" ")[0]}'s table` : ""}
                </span>
              </p>
              <button type="button" onClick={() => done(r)} className="flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-medium transition-colors hover:bg-muted">
                <Check className="size-4" /> Done
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
