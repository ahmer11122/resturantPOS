"use client";

import { useState } from "react";
import { Boxes, Check, CircleDollarSign, Lock, Pencil, Tag, Thermometer, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { OUTLINE, PRIMARY } from "@/components/expenses/expense-bits";
import type { LiveStockItem } from "@/hooks/use-stock-query";
import { CATEGORIES, LOCS, fmtQty, type CustomSupplier, type ItemEdit } from "@/lib/stock-data";
import { getBaseScale } from "@/lib/stock-units";
import { cn } from "@/lib/utils";
import { AddablePicker, BAD, type CustomUnit, ExpiryGroup, FIELD, Field, Group, Suffix, SupplierPicker, UnitPicker } from "./add-stock-dialog";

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

/** Edit an existing stock item. SKU stays locked; unit scale changes are blocked once movements/recipes exist. */
export function EditStockDialog({
  item,
  onClose,
  onSave,
  customCats,
  onAddCategory,
  customUnits,
  onAddUnit,
  customLocs,
  onAddLocation,
  suppliers,
  onAddSupplier,
}: {
  item: LiveStockItem;
  onClose: () => void;
  onSave: (id: string, e: ItemEdit) => Promise<void> | void;
  customCats: string[];
  onAddCategory: (name: string) => void;
  customUnits: CustomUnit[];
  onAddUnit: (u: CustomUnit) => void;
  customLocs: string[];
  onAddLocation: (name: string) => void;
  suppliers: CustomSupplier[];
  onAddSupplier: (n: { name: string; phone: string; every: number }) => CustomSupplier | Promise<CustomSupplier>;
}) {
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState(item.category ?? "");
  const [unit, setUnit] = useState(item.unit);
  const [loc, setLoc] = useState<string>(item.loc);
  const [par, setPar] = useState(String(item.par));
  const [min, setMin] = useState(String(item.minLevel));
  const [reorder, setReorder] = useState(String(item.reorderQty));
  const [supplierId, setSupplierId] = useState(item.supplierId);
  const [cost, setCost] = useState(String(item.cost));
  const [perishable, setPerishable] = useState(item.perishable);
  const [track, setTrack] = useState(item.perishable || item.exp !== undefined);
  const [shelf, setShelf] = useState(item.exp !== undefined ? String(item.exp) : item.shelfDays > 0 ? String(item.shelfDays) : "");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const scaleConflict = item.unitScaleLocked && getBaseScale(unit) !== getBaseScale(item.unit);
  const parNum = Number(par);
  const minNum = Number(min);
  const reorderNum = Number(reorder);
  const costNum = Number(cost);
  const shelfNum = Number(shelf);

  const err = {
    name: !name.trim() ? "Enter a name." : "",
    unit: scaleConflict ? `Unit scale is locked (${item.unit} cannot switch to ${unit}) once movements or recipes exist.` : "",
    cost: !(costNum >= 0 && cost.trim() !== "") ? "Enter the cost." : "",
    par: !(par.trim() !== "" && Number.isFinite(parNum) && parNum >= 0) ? "Enter 0 or higher." : "",
    min: !(min.trim() !== "" && Number.isFinite(minNum) && minNum >= 0) ? "Enter 0 or higher." : "",
    reorder: !(reorder.trim() !== "" && Number.isFinite(reorderNum) && reorderNum >= 0) ? "Enter 0 or higher." : "",
    shelf: track && !(shelf.trim() !== "" && Number.isFinite(shelfNum) && shelfNum >= 0) ? "Enter the days left (0 if already expired)." : "",
  };
  const bad = (k: keyof typeof err) => tried && !!err[k];
  const changed =
    name.trim() !== item.name ||
    category !== (item.category ?? "") ||
    unit !== item.unit ||
    loc !== item.loc ||
    parNum !== item.par ||
    minNum !== item.minLevel ||
    reorderNum !== item.reorderQty ||
    supplierId !== item.supplierId ||
    costNum !== item.cost ||
    perishable !== item.perishable ||
    track !== (item.perishable || item.exp !== undefined) ||
    (track && shelfNum !== (item.exp ?? item.shelfDays));

  const save = async () => {
    if (saving) return;
    setTried(true);
    if (Object.values(err).some(Boolean)) return;
    setSaving(true);
    try {
      await onSave(item.id, {
        name: name.trim(),
        unit,
        category,
        loc,
        supplierId,
        cost: costNum,
        par: parNum,
        min: minNum,
        reorder: reorderNum,
        perishable,
        track,
        shelfDays: track ? shelfNum : 0,
      });
      onClose();
    } catch {
      // Keep dialog open so the user sees the error toast and can correct the field
    } finally {
      setSaving(false);
    }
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
            <DialogDescription className="mt-0.5 text-[13px]">Update details, stock thresholds, and expiry settings for {item.name}. Only the SKU is fixed.</DialogDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1.5 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.97]">
            <X className="size-[18px]" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pt-1 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Group icon={Tag} title="Item details">
            <div className="sm:col-span-2">
              <Field label="Item name" error={bad("name") ? err.name : ""}>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Item name" className={cn(FIELD, bad("name") && BAD)} />
              </Field>
            </div>
            <Field label="SKU / item code" hint="fixed">
              <Locked mono title="Issued by the system and fixed for the life of the item">{item.sku}</Locked>
            </Field>
            <Field label="Category">
              <AddablePicker noun="category" placeholder="Select category" value={category} onChange={setCategory} builtin={CATEGORIES} custom={customCats} onCreate={onAddCategory} />
            </Field>
          </Group>

          <Group icon={Boxes} title="Unit & storage">
            <Field label="Unit of measurement" error={scaleConflict ? err.unit : ""}>
              <UnitPicker value={unit} onChange={setUnit} custom={customUnits} onCreate={onAddUnit} />
              {unit !== item.unit && !scaleConflict && (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  The {fmtQty(item.on, item.unit)} on hand will now be read as {fmtQty(item.on, unit)}. Check the cost below.
                </p>
              )}
              {item.unitScaleLocked && !scaleConflict && (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  Base scale is locked because ledger movements or recipes reference this item.
                </p>
              )}
            </Field>
            <Field label="Storage location">
              <AddablePicker noun="location" value={loc} onChange={setLoc} builtin={LOCS} custom={customLocs} onCreate={onAddLocation} />
            </Field>
          </Group>

          <Group icon={Thermometer} title="Stock levels">
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
              <Field label="Par level" error={bad("par") ? err.par : ""}>
                <Suffix unit={unit}>
                  <input type="number" min={0} step="any" value={par} onChange={(e) => setPar(e.target.value)} placeholder="0" className={cn(FIELD, "pr-12 tabular-nums", bad("par") && BAD)} />
                </Suffix>
              </Field>
              <Field label="Minimum level" error={bad("min") ? err.min : ""}>
                <Suffix unit={unit}>
                  <input type="number" min={0} step="any" value={min} onChange={(e) => setMin(e.target.value)} placeholder="0" className={cn(FIELD, "pr-12 tabular-nums", bad("min") && BAD)} />
                </Suffix>
              </Field>
              <Field label="Reorder level" error={bad("reorder") ? err.reorder : ""}>
                <Suffix unit={unit}>
                  <input type="number" min={0} step="any" value={reorder} onChange={(e) => setReorder(e.target.value)} placeholder="0" className={cn(FIELD, "pr-12 tabular-nums", bad("reorder") && BAD)} />
                </Suffix>
              </Field>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-[#f2eee9] pt-3 sm:col-span-2 dark:border-white/[0.05]">
              <div>
                <p className="text-[13.5px] font-semibold">Perishable item</p>
                <p className="text-[12px] text-muted-foreground">Marks stock that spoils quickly and needs closer rotation.</p>
              </div>
              <Switch checked={perishable} onCheckedChange={setPerishable} aria-label="Perishable item" />
            </div>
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
                  <p className="mt-1.5 text-[12px] text-muted-foreground tabular-nums">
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
            <button type="button" onClick={onClose} disabled={saving} className={cn(OUTLINE, "transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
              Cancel
            </button>
            <button type="button" onClick={() => void save()} disabled={!changed || saving || scaleConflict} className={cn(PRIMARY, "shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50")}>
              <Check className="size-4" strokeWidth={2.4} /> {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
