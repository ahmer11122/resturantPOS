"use client";

import { useState } from "react";
import { Boxes, Check, CircleDollarSign, Lock, Pencil, Tag, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { OUTLINE, PRIMARY } from "@/components/expenses/expense-bits";
import type { LiveStockItem } from "@/hooks/use-stock-query";
import { LOCS, fmtQty, type CustomSupplier, type ItemEdit } from "@/lib/stock-data";
import { cn } from "@/lib/utils";
import { AddablePicker, BAD, type CustomUnit, ExpiryGroup, FIELD, Field, Group, SupplierPicker, UnitPicker } from "./add-stock-dialog";

/** A value the system fixed when the item was created: shown, not editable. */
function Locked({ children, mono, title }: { children: React.ReactNode; mono?: boolean; title: string }) {
  return (
    <div title={title} className="flex h-11 items-center gap-2.5 rounded-xl border border-[#e7e2dc] bg-[#f7f4f0] px-3.5 text-[14px] text-foreground/80 dark:border-white/10 dark:bg-white/[0.03]">
      <Lock className="size-3.5 shrink-0 text-[#a8a29e]" />
      <span className={cn("truncate", mono && "font-mono text-[13.5px] font-semibold tracking-wide text-foreground")}>{children}</span>
      <span className="ml-auto shrink-0 text-[11.5px] text-[#a8a29e]">Cannot change</span>
    </div>
  );
}

/** Edit an existing stock item on the same screen as Add stock, filled in. Name, SKU and category are fixed; the unit can be changed. */
export function EditStockDialog({
  item,
  onClose,
  onSave,
  customUnits,
  onAddUnit,
  customLocs,
  onAddLocation,
  suppliers,
  onAddSupplier,
}: {
  item: LiveStockItem;
  onClose: () => void;
  onSave: (id: string, e: ItemEdit) => void;
  customUnits: CustomUnit[];
  onAddUnit: (u: CustomUnit) => void;
  customLocs: string[];
  onAddLocation: (name: string) => void;
  suppliers: CustomSupplier[];
  onAddSupplier: (n: { name: string; phone: string; every: number }) => CustomSupplier | Promise<CustomSupplier>;
}) {
  const [unit, setUnit] = useState(item.unit);
  const [loc, setLoc] = useState<string>(item.loc);
  const [supplierId, setSupplierId] = useState(item.supplierId);
  const [cost, setCost] = useState(String(item.cost));
  const [track, setTrack] = useState(item.exp !== undefined);
  const [shelf, setShelf] = useState(item.exp !== undefined ? String(item.exp) : "");
  const [tried, setTried] = useState(false);

  const err = {
    cost: !(Number(cost) > 0) ? "Enter the cost." : "",
    shelf: track && !(shelf.trim() !== "" && Number(shelf) >= 0) ? "Enter the days left (0 if already expired)." : "",
  };
  const bad = (k: keyof typeof err) => tried && !!err[k];
  const changed =
    unit !== item.unit ||
    loc !== item.loc ||
    supplierId !== item.supplierId ||
    Number(cost) !== item.cost ||
    track !== (item.exp !== undefined) ||
    (track && Number(shelf) !== item.exp);

  const save = () => {
    setTried(true);
    if (Object.values(err).some(Boolean)) return;
    onSave(item.id, { name: item.name, unit, category: item.category, loc, supplierId, cost: Number(cost), par: item.par, track, shelfDays: track ? Number(shelf) : 0 });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="flex max-h-[min(860px,calc(100dvh-2rem))] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-[26px] p-0 shadow-[0_40px_90px_-30px_rgba(28,25,23,0.45)] ring-0 sm:max-w-[760px]">
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
            <Pencil className="size-5" strokeWidth={1.9} />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="font-sans text-[19px] leading-6 font-semibold tracking-[-0.02em]">Edit stock item</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px]">Change how {item.name} is set up. Its name, code and category are fixed.</DialogDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1.5 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <X className="size-[18px]" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pt-1 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Group icon={Tag} title="Item details">
            <div className="sm:col-span-2">
              <Field label="Item name" hint="fixed">
                <Locked title="The name is fixed once the item is created">{item.name}</Locked>
              </Field>
            </div>
            <Field label="SKU / item code" hint="fixed">
              <Locked mono title="Issued by the system and fixed for the life of the item">{item.sku}</Locked>
            </Field>
            <Field label="Category" hint="fixed">
              <Locked title="The category is fixed once the item is created">{item.category ?? "Not set"}</Locked>
            </Field>
          </Group>

          <Group icon={Boxes} title="Unit & storage">
            <Field label="Unit of measurement">
              <UnitPicker value={unit} onChange={setUnit} custom={customUnits} onCreate={onAddUnit} />
              {unit !== item.unit && <p className="mt-1.5 text-[12px] text-muted-foreground">The {fmtQty(item.on, item.unit)} on hand will now be read as {fmtQty(item.on, unit)}. Check the cost below.</p>}
            </Field>
            <Field label="Storage location">
              <AddablePicker noun="location" value={loc} onChange={setLoc} builtin={LOCS} custom={customLocs} onCreate={onAddLocation} />
            </Field>
          </Group>

          <Group icon={CircleDollarSign} title="Cost & supplier">
            <Field label={`Unit purchase cost (per ${unit})`} error={bad("cost") ? err.cost : ""}>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[13px] font-medium text-[#a8a29e]">Rs</span>
                <input type="number" min={0} step="any" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" className={cn(FIELD, "pl-10 tabular-nums", bad("cost") && BAD)} />
              </div>
            </Field>
            <Field label="Supplier">
              <SupplierPicker value={supplierId} onChange={setSupplierId} suppliers={suppliers} onCreate={onAddSupplier} />
              {(() => {
                const sel = suppliers.find((s) => s.id === supplierId);
                return sel && sel.every > 0 ? (
                  <p className="mt-1.5 text-[12px] text-muted-foreground">
                    Delivery cycle: every {sel.every} day{sel.every === 1 ? "" : "s"}
                  </p>
                ) : null;
              })()}
            </Field>
          </Group>

          <ExpiryGroup track={track} onTrack={setTrack} days={shelf} onDays={setShelf} error={bad("shelf") ? err.shelf : ""} mode="left" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#efebe6] px-6 py-4 dark:border-white/[0.06]">
          <p className="text-[12.5px] text-muted-foreground">{changed ? "You have unsaved changes." : "No changes yet."}</p>
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={onClose} className={OUTLINE}>
              Cancel
            </button>
            <button type="button" onClick={save} disabled={!changed} className={cn(PRIMARY, "shadow-none disabled:opacity-50")}>
              <Check className="size-4" strokeWidth={2.4} /> Save
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
