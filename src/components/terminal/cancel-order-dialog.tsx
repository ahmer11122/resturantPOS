"use client";

import { useMemo, useState } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { orderIdOf, useKitchen, type LiveTicket } from "@/components/dashboard/kitchen-store";
import { useAllBills, useBillActions, useBills, type BillView } from "@/components/bills/bills-store";
import { Chips, Foot, Head } from "@/components/bills/bill-dialogs";
import { useTables } from "@/components/tables/tables-store";
import { approveIf, askManagerToken } from "@/components/manager-approval";
import { apiPost } from "@/lib/api-client";
import { paidAmount, refundedAmount, type ClosedBill } from "@/lib/bills-data";
import { orderCode, useSettings } from "@/lib/use-settings";
import { usePos, type Order } from "@/components/pos/pos-store";
import { orderLabel } from "@/components/pos/use-order-actions";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Why a guest calls an order off after it was placed. */
export const CANCEL_REASONS = ["Customer emergency", "Customer left", "Waited too long", "Ordered by mistake", "Duplicate order"];

export const TYPE_LABEL = { "dine-in": "Dine in", takeaway: "Takeaway", delivery: "Delivery" } as const;
export const KITCHEN_STATE = { new: "Not started", preparing: "Cooking", ready: "Ready at the pass", sent: "In kitchen", unsent: "Not sent yet" } as const;

/** One dish on the order, with how far it has got. */
interface CancelItem {
  qty: number;
  name: string;
  detail?: string;
  state: keyof typeof KITCHEN_STATE;
}

/** "Dine-in · T7" → "T7"; "Takeaway · Hamza" → "Hamza" */
const whoOf = (t: LiveTicket) => t.source.split("·").pop()?.trim() ?? t.source;

/** One order the kitchen is working on, with the bill behind it. */
export interface ActiveOrder {
  /** "#1054" */
  id: string;
  type: LiveTicket["type"];
  /** "Table T7", "Takeaway · Hamza" */
  where: string;
  table?: string;
  /** its kitchen tickets (more than one when food was added later) */
  tickets: LiveTicket[];
  /** how far the kitchen has got with the order as a whole */
  status: LiveTicket["status"];
  /** seconds since the first ticket arrived */
  elapsed: number;
  /** not paid yet: this bill is voided on cancel */
  open?: BillView;
  /** paid already: the money can go back */
  paid?: ClosedBill;
  refundable: number;
  /** from the order panel: the dishes as the cart has them (sent and not yet sent), and whether cooking has begun */
  items?: CancelItem[];
  started?: boolean;
  /** the terminal order behind it, so the panel clears even when there is no bill to void */
  posNumber?: number;
  /** DB `orders.id` when backed by SQLite */
  serverOrderId?: string;
  /** "SR-1039", as the order panel shows it */
  code?: string;
}

/**
 * Every order the kitchen has on its screen, grouped by order (#1054, #1054-2 are one order), oldest first, each with
 * its bill: open (nothing paid yet) or already paid. An order from another till may have no bill here at all.
 */
export function useActiveOrders(): ActiveOrder[] {
  const { tickets } = useKitchen();
  const bills = useAllBills();
  const { closed } = useBills();

  return useMemo(() => {
    const ids = [...new Set(tickets.map((t) => orderIdOf(t.id)))];
    return ids
      .map((id): ActiveOrder => {
        const all = tickets.filter((t) => orderIdOf(t.id) === id);
        // a cancel ticket (#1054-x1) only takes food off; it is not food still to make
        const food = all.filter((t) => !/-x\d+$/.test(t.id));
        const list = food.length ? food : all;
        const first = list[0];
        const no = Number(id.replace(/\D/g, "")) || undefined;
        const table = first.type === "dine-in" ? whoOf(first) : undefined;
        const open = bills.find((b) => b.state === "open" && ((no && (b.no === no || b.posNumber === no)) || (table && b.table === table)));
        const paid = !open ? closed.find((b) => b.no === no && !b.voided) : undefined;
        const status = list.some((t) => t.status === "preparing") ? "preparing" : list.every((t) => t.status === "ready") ? "ready" : list.some((t) => t.status === "ready") ? "preparing" : "new";
        return {
          id,
          type: first.type,
          where: first.type === "dine-in" ? `Table ${table}` : `${TYPE_LABEL[first.type]} · ${whoOf(first)}`,
          table,
          tickets: list,
          status,
          elapsed: Math.max(...list.map((t) => t.elapsed)),
          open,
          paid,
          refundable: paid ? paidAmount(paid) - refundedAmount(paid) : 0,
        };
      })
      .sort((a, b) => b.elapsed - a.elapsed);
  }, [tickets, bills, closed]);
}

/**
 * The order open in the order panel, ready to cancel: its kitchen tickets and bill when there are any, and the dishes
 * as the cart has them, so food not yet sent is listed too.
 */
export function useCancelTarget(o: Order): ActiveOrder {
  const active = useActiveOrders();
  const bills = useAllBills();
  return useMemo(() => {
    const id = `#${o.number}`;
    const found = active.find((a) => a.id === id);
    const open = found?.open ?? bills.find((b) => b.state === "open" && b.posNumber === o.number);
    const sentState: CancelItem["state"] = found ? found.status : "sent";
    const items: CancelItem[] = o.lines.flatMap((l) => {
      const detail = [l.variant, ...l.modifiers].filter(Boolean).join(" · ") || undefined;
      const out: CancelItem[] = [];
      if (l.sentQty) out.push({ qty: l.sentQty, name: l.name, detail, state: sentState });
      if (l.qty > l.sentQty) out.push({ qty: l.qty - l.sentQty, name: l.name, detail, state: "unsent" });
      return out;
    });
    const sent = o.lines.some((l) => l.sentQty > 0);
    return {
      id,
      code: orderCode(o.number),
      type: o.type,
      where: orderLabel(o),
      table: o.type === "dine-in" ? (o.table ?? undefined) : undefined,
      tickets: found?.tickets ?? [],
      status: found?.status ?? "new",
      elapsed: found?.elapsed ?? 0,
      open,
      paid: found?.paid,
      refundable: found?.refundable ?? 0,
      items,
      started: found ? found.status !== "new" : sent,
      posNumber: o.number,
      serverOrderId: o.serverId,
    };
  }, [o, active, bills]);
}

/**
 * Cancel an order that is already with the kitchen (the guest had an emergency, left, waited too long): the kitchen
 * is told to stop, the bill is voided if nothing was paid, or the money goes back if it was, and it all stays on record.
 */
export function CancelOrderDialog({ order: file, onClose }: { order: ActiveOrder; onClose: () => void }) {
  const s = useSettings();
  const { cancelOrder } = useKitchen();
  const { voidOpen, refund } = useBillActions();
  const tables = useTables();
  const { dispatch } = usePos();

  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [giveBack, setGiveBack] = useState(true);
  const [tried, setTried] = useState(false);
  const why = reason === "Other" ? other.trim() : reason;

  const started = file.started ?? file.tickets.some((t) => t.status !== "new");
  const items: CancelItem[] = file.items ?? file.tickets.flatMap((t) => t.items.map((i) => ({ ...i, state: t.status })));
  const sentCount = items.filter((i) => i.state !== "unsent").reduce((a, i) => a + i.qty, 0);
  const count = items.reduce((a, i) => a + i.qty, 0);
  const value = file.open?.totals.total ?? (file.paid ? paidAmount(file.paid) : 0);
  const refunding = Boolean(file.paid && giveBack && file.refundable > 0);
  const paidBy = file.paid?.payments.map((p) => p.method).filter((m, i, a) => a.indexOf(m) === i).join(" and ");
  const where = file.where;

  // Settings › Security: voids above the limit, and any order the kitchen has started, need a manager; so do refunds when that rule is on
  const needsManager = (s.pinVoids && (value > s.voidLimit || started)) || (refunding && s.refundsNeedManager);

  const money = file.open
    ? `No money has been taken. The ${rs(file.open.totals.total)} bill is voided and kept on record${file.table ? `, and Table ${file.table} is freed` : ""}.`
    : file.paid
      ? `The guest paid ${rs(paidAmount(file.paid))} by ${paidBy}.`
      : file.posNumber
        ? `Nothing has been paid. The order is cancelled${file.table ? ` and Table ${file.table} is freed` : ""}.`
        : "There is no bill for this order on this till, so only the kitchen is told.";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!why) return;
    const detail = `${where} · ${why}`;
    let approvalToken: string | undefined;

    if (file.serverOrderId && needsManager) {
      const approval = await askManagerToken({
        title: `Approve cancelling order ${file.code ?? file.id}`,
        detail: value ? `${rs(value)} · ${detail}` : detail,
        action: "cancel_order",
        entityId: file.serverOrderId,
        maxAmount: Math.max(0, Math.round(value)),
        params: { reason: why },
      });
      if (!approval) return;
      approvalToken = approval.approvalToken;
    } else {
      if (!(await approveIf(needsManager, `Approve cancelling order ${file.code ?? file.id}`, value ? `${rs(value)} · ${detail}` : detail, "cancel_order"))) return;
    }

    if (file.serverOrderId) {
      try {
        await apiPost(
          `/api/orders/${encodeURIComponent(file.serverOrderId)}/cancel`,
          { reason: why },
          { approvalToken },
        );
      } catch (err) {
        toast.error("Could not cancel order", {
          description: err instanceof Error ? err.message : undefined,
        });
        return;
      }
    }

    cancelOrder(file.id);
    if (file.open) {
      await voidOpen(file.open, `Order cancelled: ${why}`, { skipServer: Boolean(file.serverOrderId) });
    } else if (file.posNumber) {
      // no bill to void (nothing seated or sent yet): clear the order off the terminal
      dispatch({ type: "close", number: file.posNumber });
      if (file.table && sentCount) tables.settle(file.table);
    }
    if (file.paid) {
      if (refunding) {
        const ok = await refund(file.paid.no, file.refundable, `Order cancelled: ${why}`);
        if (!ok) return;
      }
      if (file.table) tables.settle(file.table);
    }
    toast.success(`Order ${file.code ?? file.id} cancelled`, {
      description: [where, !sentCount ? null : started ? "Kitchen told to stop" : "Taken off the kitchen screen", refunding ? `${rs(file.refundable)} back by ${paidBy}` : file.open ? "Bill voided" : null].filter(Boolean).join(" · "),
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[480px]">
        <form onSubmit={submit}>
          <Head eyebrow={`Order ${file.code ?? file.id} · ${where}`} title="Cancel this order?" sub={money} />

          <div className="max-h-[min(60vh,520px)] space-y-5 overflow-y-auto p-6">
            {/* what the kitchen has, and how far it has got */}
            <div>
              <div className="flex items-baseline justify-between">
                <Label>{sentCount ? "In the kitchen" : "On the order"}</Label>
                <span className="text-xs text-muted-foreground tabular-nums">{count} items</span>
              </div>
              <ul className="mt-2 divide-y rounded-2xl border">
                {items.map((i, n) => (
                  <li key={n} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                    <span className="w-6 shrink-0 font-semibold tabular-nums">{i.qty}×</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{i.name}</span>
                      {i.detail && <span className="block truncate text-xs text-muted-foreground">{i.detail}</span>}
                    </span>
                    <span className={cn("shrink-0 text-xs", i.state === "new" || i.state === "unsent" ? "text-muted-foreground" : "font-medium text-foreground")}>{KITCHEN_STATE[i.state]}</span>
                  </li>
                ))}
              </ul>
              {started && <p className="mt-2 text-[12.5px] text-muted-foreground">The kitchen has already started. Food that was cooked is written off as waste.</p>}
            </div>

            {/* paid already: give it back, or keep it (food was made, guest agreed) */}
            {file.paid && file.refundable > 0 && (
              <div className="grid gap-2">
                <Label>Payment</Label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    [true, "Refund in full", `${rs(file.refundable)} by ${paidBy}`],
                    [false, "No refund", "Keep what was paid"],
                  ].map(([on, title, hint]) => (
                    <button
                      key={String(on)}
                      type="button"
                      aria-pressed={giveBack === on}
                      onClick={() => setGiveBack(on as boolean)}
                      className={cn("rounded-2xl border px-4 py-3 text-left transition-colors", giveBack === on ? "border-[#f26b2a] bg-[#fff6f0] dark:bg-[#f26b2a]/10" : "hover:bg-muted/60")}
                    >
                      <span className="block text-sm font-semibold">{title as string}</span>
                      <span className="block truncate text-xs text-muted-foreground tabular-nums">{hint as string}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-2">
              <Label>Reason</Label>
              <Chips options={[...CANCEL_REASONS, "Other"]} value={reason} onChange={setReason} />
              {reason === "Other" && <Input autoFocus placeholder="Guest got a call from home" value={other} onChange={(e) => setOther(e.target.value)} className="mt-1 h-10 rounded-2xl" />}
              {tried && !why && <p className="pt-1 text-sm text-destructive">{reason === "Other" ? "Write the reason" : "Choose a reason"}</p>}
            </div>

            {needsManager && (
              <p className="text-[12.5px] text-muted-foreground">
                A manager&apos;s PIN is needed{" "}
                {s.pinVoids && started ? "because the kitchen has started" : s.pinVoids && value > s.voidLimit ? `for orders above ${rs(s.voidLimit)}` : "to give money back"}.
              </p>
            )}
          </div>

          <Foot>
            <Button type="button" variant="outline" className="h-10 rounded-full px-5" onClick={onClose}>
              Keep order
            </Button>
            <Button type="submit" className="h-10 rounded-full bg-[#dc2626] px-5 text-white hover:bg-[#c81e1e]">
              Cancel order{refunding ? ` and refund ${rs(file.refundable)}` : ""}
            </Button>
          </Foot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
