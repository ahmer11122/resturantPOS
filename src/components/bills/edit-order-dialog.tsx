"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChefHat, Minus, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PRIMARY } from "@/components/tables/layout-editor";
import { askManagerToken } from "@/components/manager-approval";
import { useMenu } from "@/components/menu/menu-store";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { apiPatch, apiPost, ApiClientError, clearStableIdemKey, getStableIdemKey } from "@/lib/api-client";
import { billTotals, REMOVE_REASONS, type BillChange, type BillLine } from "@/lib/bills-data";
import { type MenuItem } from "@/lib/menu-data";
import { useSections } from "@/lib/menu-sections";
import { isLikelyNetworkError } from "@/lib/offline/queue";
import type { KitchenItem, Station } from "@/lib/pos-data";
import { useSession } from "@/lib/session";
import { happyHourNow, useSettings } from "@/lib/use-settings";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { clockTime, useBills, type BillView } from "./bills-store";
import { billTitle } from "./bill-dialogs";
import { titleOf } from "./bill-bits";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";

/** One row in the editor: a line already on the bill (`was` > 0) or one being added now (`was` = 0). */
interface Draft {
  id: string;
  serverLineId?: string;
  menuItemId?: string;
  variantId?: string;
  modifierIds?: string[];
  name: string;
  detail?: string;
  unit: number;
  qty: number;
  /** quantity already on the bill when the editor opened */
  was: number;
  round?: number;
  station: Station;
}

const label = (d: Pick<Draft, "name" | "detail">) => (d.detail ? `${d.name} (${d.detail})` : d.name);

/* ------------------------------------------------------------ options for one menu item */

function ItemOptions({ item, onAdd, onBack }: { item: MenuItem; onAdd: (d: Omit<Draft, "id" | "was">) => void; onBack: () => void }) {
  const s = useSettings();
  const [variant, setVariant] = useState(item.variants?.[0]?.id);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const v = item.variants?.find((x) => x.id === variant);
  const groups = item.modifiers ?? [];
  const chosen = groups.flatMap((g) => g.options.filter((o) => picked[g.id]?.includes(o.id)));
  const rawUnit = (v?.price ?? item.price) + chosen.reduce((a, o) => a + o.price, 0);
  const hh = happyHourNow(s) && (s.happyOn === "all" || item.station === "Bar");
  const unit = hh ? Math.round(rawUnit * (1 - s.happyPct / 100)) : rawUnit;
  const missing = groups.find((g) => g.required && !picked[g.id]?.length);

  const toggle = (gid: string, oid: string, single: boolean) =>
    setPicked((p) => {
      const cur = p[gid] ?? [];
      return { ...p, [gid]: single ? [oid] : cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid] };
    });

  const add = () => {
    if (missing) return;
    onAdd({
      menuItemId: item.id,
      variantId: v?.id,
      modifierIds: chosen.map((o) => o.id),
      name: item.name,
      detail:
        [v?.label, ...chosen.map((o) => o.label), hh ? `Happy hour −${s.happyPct}%` : undefined]
          .filter(Boolean)
          .join(" · ") || undefined,
      unit,
      qty,
      station: item.station,
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b px-5 py-3">
        <Button variant="ghost" size="icon" className="size-9 rounded-full" onClick={onBack} aria-label="Back to the menu">
          <ArrowLeft />
        </Button>
        <span className="grid size-10 place-items-center rounded-xl bg-[#f4f1ee] text-xl dark:bg-white/10">{item.emoji}</span>
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">{item.name}</p>
          {item.description && <p className="truncate text-[12.5px] text-muted-foreground">{item.description}</p>}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {item.variants && (
          <div>
            <p className="mb-2 text-[12px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">Size</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {item.variants.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={variant === x.id}
                  onClick={() => setVariant(x.id)}
                  className={cn("rounded-[14px] border px-3 py-2.5 text-left transition-colors", variant === x.id ? "border-foreground shadow-[0_0_0_3px_rgba(28,25,23,0.06)]" : "hover:bg-muted/60")}
                >
                  <span className="block text-[13.5px] font-semibold">{x.label}</span>
                  <span className="block text-[12px] text-muted-foreground tabular-nums">{rs(x.price)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {groups.map((g) => (
          <div key={g.id}>
            <p className="mb-2 flex items-center gap-2 text-[12px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
              {g.label}
              {g.required && <span className="rounded-full bg-[#fef5e7] px-1.5 py-px text-[10.5px] tracking-normal text-[#b45309] normal-case dark:bg-[#d97706]/15 dark:text-[#fcd34d]">Required</span>}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {g.options.map((o) => {
                const on = picked[g.id]?.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(g.id, o.id, g.type === "single")}
                    className={cn("h-9 rounded-full border px-3.5 text-[13px] font-medium transition-colors", on ? "border-transparent bg-foreground text-background" : "text-foreground/80 hover:bg-muted")}
                  >
                    {o.label}
                    {o.price > 0 && <span className={cn("ml-1.5 tabular-nums", on ? "text-background/60" : "text-muted-foreground")}>+{rs(o.price)}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 border-t px-5 py-3">
        <div className="flex items-center gap-1 rounded-full bg-muted p-1">
          <Button variant="ghost" size="icon" className="size-8 rounded-full" disabled={qty <= 1} onClick={() => setQty(qty - 1)} aria-label="One fewer">
            <Minus />
          </Button>
          <span className="w-7 text-center text-[15px] font-semibold tabular-nums">{qty}</span>
          <Button variant="ghost" size="icon" className="size-8 rounded-full" onClick={() => setQty(qty + 1)} aria-label="One more">
            <Plus />
          </Button>
        </div>
        <Button className={cn(PRIMARY, "ml-auto h-11 px-5")} disabled={!!missing} onClick={add}>
          {missing ? `Choose ${missing.label.toLowerCase()}` : `Add to bill · ${rs(unit * qty)}`}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ the menu to pick from */

function MenuPicker({ onPick, onQuickAdd, counts }: { onPick: (i: MenuItem) => void; onQuickAdd: (i: MenuItem) => void; counts: Record<string, number> }) {
  const { items } = useMenu();
  const sections = useSections();
  const categoryTabs = useMemo(
    () => [
      { id: "popular", label: "Popular", emoji: "⭐" },
      { id: "all", label: "All", emoji: "🍽️" },
      ...sections.map((sec) => ({ id: sec.id, label: sec.label, emoji: sec.emoji })),
    ],
    [sections],
  );
  const [cat, setCat] = useState<string>("popular");
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    return items.filter((i) => {
      if (query) return i.name.toLowerCase().includes(query);
      if (cat === "popular") return i.popular;
      return cat === "all" || i.category === cat;
    });
  }, [items, cat, q]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 px-5 pt-4 pb-3">
        <label className={`${SEARCH_BOX} h-10`}>
          <Search className={`${SEARCH_ICON}`} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the menu" className={`${SEARCH_INPUT}`} />
          {q && (
            <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="text-muted-foreground hover:text-foreground">
              <X className="size-4" />
            </button>
          )}
        </label>
        {!q && (
          <div className="-mx-5 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]">
            {categoryTabs.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={cat === c.id}
                onClick={() => setCat(c.id)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                  cat === c.id ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <span>{c.emoji}</span>
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        {shown.length ? (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
            {shown.map((i) => {
              const n = counts[i.name] ?? 0;
              const price = i.variants ? Math.min(...i.variants.map((v) => v.price)) : i.price;
              const options = Boolean(i.variants?.length || i.modifiers?.length);
              return (
                <button
                  key={i.id}
                  type="button"
                  disabled={i.soldOut}
                  onClick={() => (options ? onPick(i) : onQuickAdd(i))}
                  className={cn(
                    "group relative flex items-center gap-2.5 rounded-[14px] border bg-background p-2.5 text-left transition-colors hover:border-foreground/30 hover:bg-muted/40 disabled:opacity-45",
                    n > 0 && "border-[#f26b2a]/50 bg-[#fff8f3] dark:bg-[#f26b2a]/10",
                  )}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-[11px] bg-[#f4f1ee] text-[20px] dark:bg-white/10">{i.emoji}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] leading-tight font-semibold">{i.name}</span>
                    <span className="mt-0.5 block text-[11.5px] text-muted-foreground tabular-nums">
                      {i.soldOut ? "Sold out" : `${options && i.variants ? "from " : ""}${rs(price)}`}
                    </span>
                  </span>
                  {n > 0 && <span className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-[#f26b2a] text-[11px] font-bold text-white tabular-nums">{n}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="py-12 text-center text-sm text-muted-foreground">Nothing on the menu matches “{q}”.</p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ the dialog */

/**
 * Change an open bill in place: add more items, change quantities or take items off. Additions go
 * to the kitchen as the next round on the same bill; anything taken off needs a reason and is kept
 * in the bill's history, so there is never a second receipt for the same table.
 */
export function EditOrderDialog({ bill, onClose }: { bill: BillView; onClose: () => void }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const s = useSettings();
  const { items } = useMenu();
  const { saveEdit, serverIdByBillNo } = useBills();
  const { addTicket } = useKitchen();
  const stationOf = (name: string): Station => items.find((i) => i.name === name)?.station ?? "Kitchen";

  const [drafts, setDrafts] = useState<Draft[]>(() =>
    bill.lines.map((l, i) => ({
      id: `l${i}`,
      serverLineId: l.serverLineId,
      name: l.name,
      detail: l.detail,
      unit: l.unit,
      qty: l.qty,
      was: l.qty,
      round: l.round,
      station: stationOf(l.name),
    })),
  );
  const [seq, setSeq] = useState(0);
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const [reason, setReason] = useState("");
  const [pane, setPane] = useState<"menu" | "bill">("menu");
  const [tried, setTried] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const nextRound = bill.lines.length ? Math.max(...bill.lines.map((l) => l.round ?? 1)) + 1 : 1;

  const addDraft = (d: Omit<Draft, "id" | "was">) => {
    setDrafts((list) => {
      // the same dish with the same options, added in this edit, just gets another one
      const same = list.find((x) => x.was === 0 && x.name === d.name && x.detail === d.detail);
      if (same) return list.map((x) => (x === same ? { ...x, qty: x.qty + d.qty } : x));
      return [...list, { ...d, id: `n${seq}`, was: 0 }];
    });
    setSeq((n) => n + 1);
    setPicking(null);
  };
  const setQty = (id: string, qty: number) =>
    setDrafts((list) => list.flatMap((x) => (x.id !== id ? [x] : qty <= 0 && x.was === 0 ? [] : [{ ...x, qty: Math.max(0, qty) }])));

  // what this edit does to the bill
  const added: { name: string; qty: number; station: Station; detail?: string; unit: number }[] = [];
  const removed: { name: string; qty: number; station: Station; detail?: string }[] = [];
  for (const d of drafts) {
    if (d.qty > d.was) added.push({ name: d.name, detail: d.detail, unit: d.unit, qty: d.qty - d.was, station: d.station });
    if (d.qty < d.was) removed.push({ name: d.name, detail: d.detail, qty: d.was - d.qty, station: d.station });
  }
  const addedCount = added.reduce((a, x) => a + x.qty, 0);
  const removedCount = removed.reduce((a, x) => a + x.qty, 0);
  const changed = addedCount > 0 || removedCount > 0;

  const nextLines: BillLine[] = [
    ...drafts.filter((d) => d.was > 0 && d.qty > 0).map((d) => ({ name: d.name, detail: d.detail, unit: d.unit, qty: Math.min(d.qty, d.was), round: d.round })),
    ...added.map((a) => ({ name: a.name, detail: a.detail, unit: a.unit, qty: a.qty, round: nextRound })),
  ];
  const before = bill.totals.total;
  const after = billTotals(nextLines, bill.type, bill.discountPct).total;
  const emptied = bill.lines.length > 0 && nextLines.length === 0;
  const needsReason = removedCount > 0 && !reason;
  const counts = drafts.reduce<Record<string, number>>((a, d) => ((a[d.name] = (a[d.name] ?? 0) + d.qty - d.was), a), {});

  const save = async () => {
    setTried(true);
    if (!changed || needsReason || emptied || submitting) return;
    const actorName = session?.member?.name ?? "";
    const at = clockTime();
    const change: BillChange = {
      at,
      by: actorName,
      round: addedCount ? nextRound : undefined,
      added: added.map((a) => ({ name: label(a), qty: a.qty })),
      removed: removed.map((r) => ({ name: label(r), qty: r.qty })),
      reason: removedCount ? reason : undefined,
    };

    const serverId = bill.serverId ?? (bill.no ? serverIdByBillNo[bill.no] : undefined);
    const isAuthed = Boolean(session && !session.locked);
    if (isAuthed && serverId) {
      setSubmitting(true);
      const applied = new Map<string, number>();
      let roundIdem: { scope: string; payload: unknown } | null = null;
      try {
        const reducedDrafts = drafts.filter((d) => d.was > 0 && d.qty < d.was && d.serverLineId);
        // Phase 1: collect all required manager approval tokens before mutating any line
        const tokenByLineId = new Map<string, string>();
        for (const d of reducedDrafts) {
          const voidQty = d.was - d.qty;
          const lineAmount = voidQty * d.unit;
          const needsToken =
            session?.member?.role !== "manager" &&
            (!session?.perms?.includes("voids") || (s.pinVoids && lineAmount > s.voidLimit));
          if (needsToken) {
            const approved = await askManagerToken({
              title: `Approve removing ${voidQty}× ${d.name}`,
              detail: `${billTitle(bill)} · ${reason}`,
              action: "void",
              entityId: serverId,
              maxAmount: lineAmount,
              params: { lineId: d.serverLineId!, voidQty },
            });
            if (!approved) return;
            tokenByLineId.set(d.serverLineId!, approved.approvalToken);
          }
        }

        // Phase 2: apply line reductions / voids
        for (const d of reducedDrafts) {
          await apiPatch(
            `/api/orders/${encodeURIComponent(serverId)}/lines/${encodeURIComponent(d.serverLineId!)}`,
            { qty: d.qty, reason },
            { approvalToken: tokenByLineId.get(d.serverLineId!) },
          );
          applied.set(d.id, d.qty);
        }

        // Phase 3: apply line increments + new lines in one round
        const lineIncrements = drafts
          .filter((d) => d.was > 0 && d.qty > d.was && d.serverLineId)
          .map((d) => ({ lineId: d.serverLineId!, addQty: d.qty - d.was }));
        const newApiLines = drafts
          .filter((d) => d.was === 0 && d.qty > 0 && d.menuItemId)
          .map((d) => ({
            menuItemId: d.menuItemId!,
            ...(d.variantId ? { variantId: d.variantId } : {}),
            ...(d.modifierIds?.length ? { modifierIds: d.modifierIds } : {}),
            qty: d.qty,
          }));
        if (lineIncrements.length > 0 || newApiLines.length > 0) {
          const roundPayload = { lines: newApiLines, lineIncrements };
          const roundScope = `edit_round:${serverId}`;
          const roundKey = getStableIdemKey(roundScope, roundPayload);
          roundIdem = { scope: roundScope, payload: roundPayload };
          await apiPost(
            `/api/orders/${encodeURIComponent(serverId)}/send-round`,
            roundPayload,
            { idempotencyKey: roundKey },
          );
          clearStableIdemKey(roundScope, roundPayload);
          roundIdem = null;
        }

        // Keep change history only; lines and totals come from SQLite
        saveEdit(bill.key, undefined, change);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["bills"] }),
          queryClient.invalidateQueries({ queryKey: ["orders", "open"] }),
          queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] }),
        ]);

        const parts = [addedCount && `${addedCount} item${addedCount === 1 ? "" : "s"} sent to the kitchen`, removedCount && `${removedCount} taken off`].filter(Boolean).join(" · ");
        toast.success(`${billTitle(bill)} updated`, { description: `${parts} · now ${rs(after)}` });
        onClose();
      } catch (err) {
        if (roundIdem && !isLikelyNetworkError(err)) {
          clearStableIdemKey(roundIdem.scope, roundIdem.payload);
        }
        const msg = err instanceof ApiClientError ? err.message : "Could not update bill";
        if (applied.size > 0) {
          setDrafts((list) =>
            list.map((d) => (applied.has(d.id) ? { ...d, was: applied.get(d.id)! } : d)),
          );
          void queryClient.invalidateQueries({ queryKey: ["bills"] });
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
          toast.error(
            `Partial update: ${applied.size} removal${applied.size === 1 ? "" : "s"} already saved, but the rest failed`,
            { description: msg },
          );
        } else {
          toast.error(msg);
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    saveEdit(bill.key, nextLines, change);

    // one kitchen ticket for the change: new items to cook, and anything to stop making
    const ticket: KitchenItem[] = [
      ...added.map((a) => ({ qty: a.qty, name: a.name, station: a.station, detail: a.detail })),
      ...removed.map((r) => ({ qty: r.qty, name: r.name, station: r.station, detail: r.detail, note: `Cancel · ${reason}` })),
    ];
    const no = bill.no ?? bill.posNumber;
    const id = `#${no ?? bill.table ?? "new"}-${addedCount ? nextRound : "x"}`;
    const source = bill.type === "dine-in" ? `Dine-in · ${bill.table}` : titleOf(bill);
    addTicket({ id, source, type: bill.type, items: ticket });

    const parts = [addedCount && `${addedCount} item${addedCount === 1 ? "" : "s"} sent to the kitchen`, removedCount && `${removedCount} taken off`].filter(Boolean).join(" · ");
    toast.success(`${billTitle(bill)} updated`, { description: `${parts} · now ${rs(after)}` });
    onClose();
  };

  const existing = drafts.filter((d) => d.was > 0);
  const fresh = drafts.filter((d) => d.was === 0);

  const row = (d: Draft) => {
    const cut = d.was > 0 && d.qty < d.was;
    const more = d.qty > d.was && d.was > 0;
    const gone = d.qty === 0;
    return (
      <li key={d.id} className={cn("flex items-center gap-3 rounded-[14px] px-3 py-2.5", d.was === 0 ? "bg-[#fff8f3] ring-1 ring-[#f26b2a]/25 dark:bg-[#f26b2a]/10" : "bg-background ring-1 ring-border")}>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-[13.5px] font-semibold", gone && "text-muted-foreground line-through decoration-1")}>{d.name}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted-foreground tabular-nums">
            {d.detail && <span className="truncate">{d.detail} ·</span>}
            <span>{rs(d.unit)}</span>
            {cut && <span className="font-semibold text-[#dc2626] dark:text-[#f87171]">−{d.was - d.qty} off</span>}
            {more && <span className="font-semibold text-[#c2410c] dark:text-[#fdba74]">+{d.qty - d.was} new</span>}
          </span>
        </span>
        {gone ? (
          <Button variant="ghost" size="sm" className="h-8 rounded-full text-[12.5px]" onClick={() => setQty(d.id, d.was)}>
            <RotateCcw /> Undo
          </Button>
        ) : (
          <>
            <div className="flex items-center rounded-full bg-muted p-0.5">
              <Button variant="ghost" size="icon" className="size-7 rounded-full" onClick={() => setQty(d.id, d.qty - 1)} aria-label={`One fewer ${d.name}`}>
                <Minus className="size-3.5" />
              </Button>
              <span className="w-7 text-center text-[13.5px] font-semibold tabular-nums">{d.qty}</span>
              <Button variant="ghost" size="icon" className="size-7 rounded-full" onClick={() => setQty(d.id, d.qty + 1)} aria-label={`One more ${d.name}`}>
                <Plus className="size-3.5" />
              </Button>
            </div>
            <span className="w-[68px] text-right text-[13px] font-semibold tabular-nums">{rs(d.unit * d.qty)}</span>
            <Button variant="ghost" size="icon" className="size-8 rounded-full text-muted-foreground hover:text-destructive" onClick={() => setQty(d.id, 0)} aria-label={`Take ${d.name} off`}>
              <Trash2 className="size-4" />
            </Button>
          </>
        )}
      </li>
    );
  };

  const diff = after - before;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="grid h-[min(720px,94svh)] max-w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[1040px]">
        {/* header */}
        <div className="border-b px-6 pt-5 pb-4">
          <p className="text-xs font-medium text-muted-foreground">
            {billTitle(bill)} · {titleOf(bill)}
          </p>
          <DialogTitle className="mt-1 text-xl font-semibold tracking-tight">Edit order</DialogTitle>
          <DialogDescription className="mt-1">Add items, change how many, or take something off. It all stays on this one bill.</DialogDescription>
        </div>

        {/* small screens: switch between the menu and the bill */}
        <div className="grid grid-cols-2 gap-1 border-b bg-muted/40 p-1.5 md:hidden" role="tablist">
          {(
            [
              ["menu", "Menu"],
              ["bill", `This bill · ${drafts.reduce((a, d) => a + d.qty, 0)}`],
            ] as const
          ).map(([id, text]) => (
            <button key={id} role="tab" aria-selected={pane === id} onClick={() => setPane(id)} className={cn("h-9 rounded-[10px] text-[13px] font-medium text-muted-foreground", pane === id && "bg-background text-foreground shadow-sm")}>
              {text}
            </button>
          ))}
        </div>
        <div className="hidden md:block" />

        {/* menu on the left, the bill on the right */}
        <div className="grid min-h-0 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_420px]">
          <div className={cn("min-h-0", pane !== "menu" && "max-md:hidden")}>
            {picking ? (
              <ItemOptions key={picking.id} item={picking} onAdd={addDraft} onBack={() => setPicking(null)} />
            ) : (
              <MenuPicker
                counts={counts}
                onPick={setPicking}
                onQuickAdd={(i) => {
                  const hh = happyHourNow(s) && (s.happyOn === "all" || i.station === "Bar");
                  const unit = hh ? Math.round(i.price * (1 - s.happyPct / 100)) : i.price;
                  addDraft({
                    menuItemId: i.id,
                    name: i.name,
                    detail: hh ? `Happy hour −${s.happyPct}%` : undefined,
                    unit,
                    qty: 1,
                    station: i.station,
                  });
                }}
              />
            )}
          </div>

          <div className={cn("flex min-h-0 flex-col border-l bg-[#faf8f5] dark:bg-white/[0.02]", pane !== "bill" && "max-md:hidden")}>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div>
                <p className="mb-2 flex justify-between text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                  Already ordered <span className="font-medium tracking-normal normal-case">{existing.length ? `${existing.reduce((a, d) => a + d.was, 0)} items` : ""}</span>
                </p>
                {existing.length ? <ul className="space-y-1.5">{existing.map(row)}</ul> : <p className="rounded-[14px] border border-dashed px-3 py-4 text-center text-[12.5px] text-muted-foreground">Nothing ordered yet.</p>}
              </div>
              <div>
                <p className="mb-2 flex items-center justify-between text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                  {nextRound > 1 ? `Adding now · round ${nextRound}` : "Adding now"}
                  {fresh.length > 0 && <span className="inline-flex items-center gap-1 font-medium tracking-normal text-[#c2410c] normal-case dark:text-[#fdba74]"><ChefHat className="size-3.5" /> goes to the kitchen</span>}
                </p>
                {fresh.length ? (
                  <ul className="space-y-1.5">{fresh.map(row)}</ul>
                ) : (
                  <p className="rounded-[14px] border border-dashed px-3 py-4 text-center text-[12.5px] text-muted-foreground">Pick items from the menu to add them to this bill.</p>
                )}
              </div>

              {removedCount > 0 && (
                <div className="rounded-[16px] bg-background p-3.5 ring-1 ring-border">
                  <p className="text-[13px] font-semibold">
                    Why is {removedCount === 1 ? "this item" : "this"} coming off? <span className="text-destructive">*</span>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {REMOVE_REASONS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={reason === r}
                        onClick={() => setReason(r)}
                        className={cn("h-8 rounded-full border px-3 text-[12.5px] font-medium transition-colors", reason === r ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  {tried && needsReason && <p className="mt-2 text-[12.5px] text-destructive">Choose a reason. The kitchen and the manager will see it.</p>}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* what changes, and save */}
        <div className="flex flex-col gap-3 border-t bg-muted/40 px-6 py-3.5 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-[13px] tabular-nums">
            {changed ? (
              <>
                <p className="font-medium">
                  {[addedCount && `+${addedCount} added`, removedCount && `−${removedCount} taken off`].filter(Boolean).join(" · ")}
                </p>
                <p className="text-muted-foreground">
                  Total {rs(before)} → <span className="font-semibold text-foreground">{rs(after)}</span>
                  {diff !== 0 && <span className={cn("ml-1.5 font-semibold", diff > 0 ? "text-[#c2410c] dark:text-[#fdba74]" : "text-[#16a34a] dark:text-[#4ade80]")}>({diff > 0 ? "+" : "−"}{rs(Math.abs(diff))})</span>}
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">No changes yet</p>
            )}
            {emptied && <p className="text-destructive">Every item is off. To cancel the whole bill, use Void bill instead.</p>}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-10 flex-1 rounded-full px-5 sm:flex-none" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" className={cn(PRIMARY, "h-10 flex-1 px-5 sm:flex-none")} disabled={!changed || emptied || submitting || (tried && needsReason)} onClick={() => void save()}>
              {addedCount && !submitting ? <ChefHat /> : null}
              {submitting ? "Updating…" : addedCount ? `Update bill & send ${addedCount} to kitchen` : "Update bill"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
