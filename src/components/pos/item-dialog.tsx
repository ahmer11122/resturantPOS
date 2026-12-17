"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { usePos } from "./pos-store";
import type { MenuItem } from "@/lib/menu-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Picks for one item: chosen variant, chosen modifier option ids per group, qty and note. */
function initialPicks(item: MenuItem) {
  const mods: Record<string, string[]> = {};
  for (const g of item.modifiers ?? []) mods[g.id] = g.type === "single" ? [g.options[g.id === "spice" ? 1 : 0].id] : [];
  return { variant: item.variants?.[0]?.id ?? null, mods };
}

function OptionButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "flex min-h-11 items-center justify-between gap-3 rounded-xl border px-3.5 py-2 text-left text-sm transition-colors",
        selected ? "border-brand bg-brand-soft text-foreground ring-1 ring-brand" : "hover:border-foreground/20 hover:bg-muted/50",
      )}
    >
      {children}
    </button>
  );
}

function ItemOptions({ item, onDone }: { item: MenuItem; onDone: () => void }) {
  const { dispatch } = usePos();
  const [picks, setPicks] = useState(() => initialPicks(item));
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");

  const variant = item.variants?.find((v) => v.id === picks.variant);
  const chosen = (item.modifiers ?? []).flatMap((g) => g.options.filter((o) => picks.mods[g.id]?.includes(o.id)));
  const unitPrice = (variant?.price ?? item.price) + chosen.reduce((a, o) => a + o.price, 0);

  const toggle = (groupId: string, optionId: string, single: boolean) =>
    setPicks((p) => {
      const cur = p.mods[groupId] ?? [];
      const next = single ? [optionId] : cur.includes(optionId) ? cur.filter((x) => x !== optionId) : [...cur, optionId];
      return { ...p, mods: { ...p.mods, [groupId]: next } };
    });

  const add = () => {
    const modLabels = chosen.map((o) => o.label);
    dispatch({
      type: "add",
      qty,
      line: {
        // a note makes the line unique, so a noted plate never merges with a plain one
        key: [item.id, picks.variant, ...chosen.map((o) => o.id), note.trim() && `note:${note.trim()}`].filter(Boolean).join("|"),
        itemId: item.id,
        name: item.name,
        emoji: item.emoji,
        station: item.station,
        variant: variant?.label,
        modifiers: modLabels,
        unitPrice,
        note: note.trim() || undefined,
      },
    });
    onDone();
  };

  return (
    <>
      <DialogHeader className="flex-row items-center gap-4 text-left">
        <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-muted text-4xl" aria-hidden>
          {item.emoji}
        </span>
        <div>
          <DialogTitle className="text-lg">{item.name}</DialogTitle>
          <DialogDescription>{item.description ?? `${item.station} · made to order`}</DialogDescription>
        </div>
      </DialogHeader>

      <div className="-mx-6 max-h-[55vh] space-y-5 overflow-y-auto px-6 py-1">
        {item.variants && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Size</legend>
            <div className="grid grid-cols-2 gap-2">
              {item.variants.map((v) => (
                <OptionButton key={v.id} selected={picks.variant === v.id} onClick={() => setPicks((p) => ({ ...p, variant: v.id }))}>
                  <span className="font-medium">{v.label}</span>
                  <span className="text-muted-foreground tabular-nums">{rs(v.price)}</span>
                </OptionButton>
              ))}
            </div>
          </fieldset>
        )}

        {item.modifiers?.map((g) => (
          <fieldset key={g.id} className="space-y-2">
            <legend className="mb-2 flex w-full items-center gap-2 text-sm font-medium">
              {g.label}
              <span className="text-xs font-normal text-muted-foreground">{g.type === "single" ? "Choose one" : "Optional · choose any"}</span>
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {g.options.map((o) => (
                <OptionButton key={o.id} selected={picks.mods[g.id]?.includes(o.id) ?? false} onClick={() => toggle(g.id, o.id, g.type === "single")}>
                  <span>{o.label}</span>
                  {o.price > 0 && <span className="text-xs text-muted-foreground tabular-nums">+{o.price}</span>}
                </OptionButton>
              ))}
            </div>
          </fieldset>
        ))}

        <div className="space-y-2">
          <Label htmlFor="item-note">Kitchen note</Label>
          <Textarea id="item-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. less oil, no onion" className="min-h-16 resize-none rounded-xl" />
        </div>
      </div>

      <DialogFooter className="flex-row items-center gap-3 sm:justify-between">
        <div className="flex items-center rounded-full border p-1">
          <Button variant="ghost" size="icon" className="size-8 rounded-full" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity">
            <Minus />
          </Button>
          <span className="w-8 text-center font-semibold tabular-nums">{qty}</span>
          <Button variant="ghost" size="icon" className="size-8 rounded-full" onClick={() => setQty((q) => q + 1)} aria-label="Increase quantity">
            <Plus />
          </Button>
        </div>
        <Button className="h-11 flex-1 rounded-full bg-brand text-brand-foreground hover:bg-brand/90" onClick={add}>
          Add to order · <span className="tabular-nums">{rs(unitPrice * qty)}</span>
        </Button>
      </DialogFooter>
    </>
  );
}

export function ItemDialog({ item, onClose }: { item: MenuItem | null; onClose: () => void }) {
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-5 rounded-3xl sm:max-w-lg">
        {/* keyed so every item opens with fresh picks */}
        {item && <ItemOptions key={item.id} item={item} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
