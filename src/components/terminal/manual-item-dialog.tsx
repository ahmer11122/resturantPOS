"use client";

/* Open-price item dialog: the terminal shows its "Open item" button when Settings › Menu allows open prices. */

import { useState } from "react";
import { toast } from "@/lib/toast";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { usePos } from "@/components/pos/pos-store";
import { cleanMoneyInput, fmt, parseMoney } from "@/lib/format";
import { STATIONS, type MenuItem } from "@/lib/menu-data";
import { useSettings } from "@/lib/use-settings";
import { Stepper } from "./product-list";

export /** Open-price item for anything not on the menu (special request, corkage, extra packaging…). */
function ManualItemDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { dispatch } = usePos();
  const settings = useSettings();
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState(1);
  const [station, setStation] = useState<MenuItem["station"]>("Kitchen");
  const amount = parseMoney(price);
  const valid = settings.openPrice && name.trim().length > 1 && amount > 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings.openPrice) {
      toast.error("Open-price items are turned off in Settings › Menu.");
      return;
    }
    if (!valid) return;
    dispatch({
      type: "add",
      qty,
      line: {
        key: `custom|${station}|${name.trim().toLowerCase()}|${Math.round(amount)}`,
        itemId: "custom",
        name: name.trim(),
        emoji: "🍽️",
        station,
        modifiers: [],
        unitPrice: Math.round(amount),
        isCustom: true,
      },
    });
    toast.success(`${name.trim()} added`, { description: `${qty} × Rs ${fmt(amount)} · ${station}` });
    setName("");
    setPrice("");
    setQty(1);
    setStation("Kitchen");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Input item manually</DialogTitle>
            <DialogDescription>For anything not on the menu — a special request, extra packaging or an open-price dish.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="manual-name">Item name</Label>
            <Input id="manual-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Special platter" className="h-11 rounded-xl" autoFocus />
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <div className="grid gap-2">
              <Label htmlFor="manual-price">Price (Rs)</Label>
              <Input id="manual-price" inputMode="decimal" value={price} onChange={(e) => setPrice(cleanMoneyInput(e.target.value))} placeholder="0" className="h-11 rounded-xl tabular-nums" />
            </div>
            <div className="flex h-11 items-center rounded-xl border px-3">
              <Stepper value={qty} onChange={setQty} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Kitchen station</Label>
            <div className="grid grid-cols-4 gap-2">
              {STATIONS.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStation(st)}
                  aria-pressed={station === st}
                  className={`h-9 rounded-xl border text-xs font-medium transition-colors ${station === st ? "border-[#f26b2a] bg-[#fff6f0] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]" : "hover:bg-muted/60"}`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!valid} className="h-11 w-full rounded-full bg-[#f26b2a] text-white hover:bg-[#e2541b]">
              Add to cart{valid && ` · Rs ${fmt(amount * qty)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

