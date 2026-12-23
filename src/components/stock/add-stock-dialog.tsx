"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Boxes, CalendarClock, Check, ChevronDown, CircleDollarSign, Lock, PackagePlus, Plus, Search, Tag, Thermometer, X, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { PRIMARY, OUTLINE } from "@/components/expenses/expense-bits";
import type { LiveStockItem } from "@/hooks/use-stock-query";
import { rs } from "@/lib/format";
import { CATEGORIES, LOCS, type CustomSupplier, skuOf, fmtQty, type NewStockItem } from "@/lib/stock-data";
import { cn } from "@/lib/utils";
import { ParBar, StatusChip } from "./stock-bits";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";

export const FIELD =
  "h-11 w-full rounded-xl border border-[#e7e2dc] bg-white px-3.5 text-[14px] outline-none placeholder:text-[#c4bdb6] focus:border-[#f26b2a]/50 focus:ring-3 focus:ring-[#f26b2a]/15 dark:border-white/10 dark:bg-white/[0.04] dark:placeholder:text-white/25 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [&[type=number]]:[appearance:textfield]";
export const BAD = "border-[#f0b4ac] focus:border-[#d92d20]/50 focus:ring-[#d92d20]/10";
const LABEL = "mb-1.5 flex items-baseline justify-between gap-2 text-[12.5px] font-medium text-[#57534e] dark:text-white/65";
export const ERR = "mt-1.5 text-[12px] text-[#b91c1c] dark:text-[#f87171]";
export type CustomUnit = { name: string; symbol: string };
const UNITS: { id: string; name: string }[] = [
  { id: "kg", name: "Kilogram (kg)" },
  { id: "L", name: "Litre (L)" },
  { id: "pcs", name: "Pieces (pcs)" },
];

/** Add stock: create a new stock item, or book in a delivery of one that exists. */
export function AddStockDialog({
  stock,
  onClose,
  onCreate,
  onReceive,
  customCats,
  onAddCategory,
  customUnits,
  onAddUnit,
  customLocs,
  onAddLocation,
  suppliers,
  onAddSupplier,
  issued,
  receiveId,
  lowStockPct = 20,
}: {
  stock: LiveStockItem[];
  onClose: () => void;
  onCreate: (n: NewStockItem) => Promise<void> | void;
  onReceive: (id: string, qty: number, note?: string) => Promise<void> | void;
  /** categories the manager made, kept for the next item */
  customCats: string[];
  onAddCategory: (name: string) => void;
  customUnits: CustomUnit[];
  onAddUnit: (u: CustomUnit) => void;
  customLocs: string[];
  onAddLocation: (name: string) => void;
  suppliers: CustomSupplier[];
  onAddSupplier: (n: { name: string; phone: string; every: number }) => CustomSupplier | Promise<CustomSupplier>;
  /** how many SKUs have ever been issued, so a deleted item's code is never reused */
  issued: number;
  /** open straight on "Receive existing stock" with this item chosen */
  receiveId?: string;
  lowStockPct?: number;
}) {
  const mode = receiveId ? "receive" : "new";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex max-h-[min(860px,calc(100dvh-2rem))] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-[26px] p-0 shadow-[0_40px_90px_-30px_rgba(28,25,23,0.45)] ring-0",
          mode === "new" ? "sm:max-w-[760px]" : "sm:max-w-[560px]",
        )}
      >
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
            <PackagePlus className="size-5" strokeWidth={1.9} />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="font-sans text-[19px] leading-6 font-semibold tracking-[-0.02em]">Add stock</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px]">{mode === "new" ? "Set up a new item so it can be counted, ordered and used in recipes." : "Book in what just arrived. The shelf count updates straight away."}</DialogDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1.5 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <X className="size-[18px]" />
          </button>
        </div>
        {mode === "new" ? (
          <NewItemForm stock={stock} onClose={onClose} onCreate={onCreate} customCats={customCats} onAddCategory={onAddCategory} customUnits={customUnits} onAddUnit={onAddUnit} customLocs={customLocs} onAddLocation={onAddLocation} suppliers={suppliers} onAddSupplier={onAddSupplier} issued={issued} />
        ) : (
          <ReceiveForm stock={stock} onClose={onClose} onReceive={onReceive} initialId={receiveId} lowStockPct={lowStockPct} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ new item */

type Draft = {
  name: string;
  category: string;
  unit: string;
  loc: string;
  opening: string;
  min: string;
  reorder: string;
  packCost: string;
  supplierId: string;
  track: boolean;
  shelfDays: string;
};

const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

function NewItemForm({ stock, onClose, onCreate, customCats, onAddCategory, customUnits, onAddUnit, customLocs, onAddLocation, suppliers, onAddSupplier, issued }: { issued: number; stock: LiveStockItem[]; onClose: () => void; onCreate: (n: NewStockItem) => Promise<void> | void; customCats: string[]; onAddCategory: (name: string) => void; customUnits: CustomUnit[]; onAddUnit: (u: CustomUnit) => void; customLocs: string[]; onAddLocation: (name: string) => void; suppliers: CustomSupplier[]; onAddSupplier: (n: { name: string; phone: string; every: number }) => CustomSupplier | Promise<CustomSupplier> }) {
  const [d, setD] = useState<Draft>({
    name: "",
    category: "",
    unit: "kg",
    loc: "Dry store",
    opening: "",
    min: "",
    reorder: "",
    packCost: "",
    supplierId: "",
    track: false,
    shelfDays: "",
  });
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  // issued by the system: the next number after every item that exists, never typed in
  const autoSku = skuOf(issued + 1);
  const openingRaw = d.opening.trim();
  const openingVal = openingRaw === "" ? 0 : Number(openingRaw);
  const [min, reorder, packCost, shelf] = [num(d.min), num(d.reorder), num(d.packCost), num(d.shelfDays)];

  const dupe = d.name.trim() && stock.some((s) => s.name.toLowerCase() === d.name.trim().toLowerCase());
  const err = {
    name: !d.name.trim() ? "Give the item a name." : dupe ? "An item with this name already exists." : "",
    category: d.category ? "" : "Pick a category.",
    opening: openingRaw !== "" && (!Number.isFinite(openingVal) || openingVal < 0) ? "Enter 0 or higher." : "",
    min: !(min >= 0) ? "Enter 0 if none." : "",
    reorder: !(reorder >= 0) ? "Required." : reorder < min ? "Not below the minimum." : "",
    packCost: !(packCost > 0) ? "Enter the cost." : "",
    supplierId: d.supplierId ? "" : "Pick a supplier.",
    shelfDays: d.track && !(shelf > 0) ? "Enter the shelf life in days." : "",
  };
  const bad = (k: keyof typeof err) => tried && !!err[k];
  const ok = Object.values(err).every((e) => !e);

  const save = async () => {
    if (saving) return;
    setTried(true);
    if (!ok) return;
    setSaving(true);
    try {
      await onCreate({
        name: d.name.trim(),
        sku: autoSku,
        category: d.category,
        unit: d.unit,
        loc: d.loc,
        opening: openingVal,
        min,
        max: Math.max(reorder, min, openingVal) * 2 || 1,
        reorder,
        packCost,
        supplierId: d.supplierId,
        track: d.track,
        shelfDays: d.track ? shelf : 0,
      });
      onClose();
    } catch {
      // Keep dialog open so the user sees the error toast
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto [scrollbar-width:none] [overflow-y-auto::-webkit-scrollbar]:hidden px-6 pb-4">
        <Group icon={Tag} title="Item details">
          <div className="sm:col-span-2">
            <Field label="Item name" error={bad("name") ? err.name : ""}>
              <input id="n-name" autoFocus value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Basmati rice, sella" className={cn(FIELD, bad("name") && BAD)} />
            </Field>
          </div>
          <Field label="SKU / item code" hint="auto-generated">
            <div className="flex h-11 items-center gap-2.5 rounded-xl border border-[#e7e2dc] bg-[#f7f4f0] px-3.5 dark:border-white/10 dark:bg-white/[0.03]" title="Issued by the system and fixed for the life of the item">
              <Lock className="size-3.5 shrink-0 text-[#a8a29e]" />
              <span className="font-mono text-[13.5px] font-semibold tracking-wide">{autoSku}</span>
              <span className="ml-auto text-[11.5px] text-[#a8a29e]">Next free code</span>
            </div>
          </Field>
          <Field label="Category" error={bad("category") ? err.category : ""}>
            <AddablePicker noun="category" placeholder="Select category" value={d.category} onChange={(v) => set("category", v)} bad={bad("category")} builtin={CATEGORIES} custom={customCats} onCreate={onAddCategory} />
          </Field>
        </Group>

        <Group icon={Boxes} title="Unit & storage">
          <Field label="Unit of measurement" hint="how it is counted and used">
            <UnitPicker value={d.unit} onChange={(v) => set("unit", v)} custom={customUnits} onCreate={onAddUnit} />
          </Field>
          <Field label="Storage location">
            <AddablePicker noun="location" value={d.loc} onChange={(v) => set("loc", v)} builtin={LOCS} custom={customLocs} onCreate={onAddLocation} />
          </Field>
        </Group>

        <Group icon={Thermometer} title="Stock levels">
          <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
            <Field label="Opening stock" hint="optional" error={bad("opening") ? err.opening : ""}>
              <Suffix unit={d.unit}>
                <input type="number" min={0} step="any" value={d.opening} onChange={(e) => set("opening", e.target.value)} placeholder="0" className={cn(FIELD, "pr-12 tabular-nums", bad("opening") && BAD)} />
              </Suffix>
            </Field>
            <Field label="Minimum level" error={bad("min") ? err.min : ""}>
              <Suffix unit={d.unit}>
                <input type="number" min={0} step="any" value={d.min} onChange={(e) => set("min", e.target.value)} placeholder="0" className={cn(FIELD, "pr-12 tabular-nums", bad("min") && BAD)} />
              </Suffix>
            </Field>
            <Field label="Reorder level" error={bad("reorder") ? err.reorder : ""}>
              <Suffix unit={d.unit}>
                <input type="number" min={0} step="any" value={d.reorder} onChange={(e) => set("reorder", e.target.value)} placeholder="0" className={cn(FIELD, "pr-12 tabular-nums", bad("reorder") && BAD)} />
              </Suffix>
            </Field>
          </div>
          <p className="-mt-1 text-[12px] text-muted-foreground sm:col-span-2">Enter an opening balance if stock is already on the shelf (booked as an initial movement), or leave blank to add it via “Receive stock”.</p>
        </Group>

        <Group icon={CircleDollarSign} title="Cost & supplier">
          <Field label={`Unit purchase cost (per ${d.unit})`} error={bad("packCost") ? err.packCost : ""}>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[13px] font-medium text-[#a8a29e]">Rs</span>
              <input type="number" min={0} step="any" value={d.packCost} onChange={(e) => set("packCost", e.target.value)} placeholder="0" className={cn(FIELD, "pl-10 tabular-nums", bad("packCost") && BAD)} />
            </div>
          </Field>
          <Field label="Supplier" error={bad("supplierId") ? err.supplierId : ""}>
            <SupplierPicker value={d.supplierId} onChange={(v) => set("supplierId", v)} bad={bad("supplierId")} suppliers={suppliers} onCreate={onAddSupplier} />
            {(() => {
              const sel = suppliers.find((s) => s.id === d.supplierId);
              return sel && sel.every > 0 ? (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  Delivery cycle: every {sel.every} day{sel.every === 1 ? "" : "s"}
                </p>
              ) : null;
            })()}
          </Field>
        </Group>

        <ExpiryGroup track={d.track} onTrack={(v) => set("track", v)} days={d.shelfDays} onDays={(v) => set("shelfDays", v)} error={bad("shelfDays") ? err.shelfDays : ""} mode="shelf" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#efebe6] px-6 py-4 dark:border-white/[0.06]">
        <p className="text-[12.5px] text-muted-foreground tabular-nums">
          {openingVal > 0 ? `Starts with ${fmtQty(openingVal, d.unit)} opening stock.` : "Starts at zero until the first delivery is received."}
        </p>
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onClose} disabled={saving} className={cn(OUTLINE, "transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={() => void save()} className={cn(PRIMARY, "shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60")}>
            <Check className="size-4" strokeWidth={2.4} /> {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
      {tried && !ok && <span className="sr-only" role="alert">Some fields need attention</span>}
    </>
  );
}

const SHELF_PRESETS = [1, 3, 7, 14, 30, 90];

/**
 * Expiry section shared by Add and Edit. "shelf" = life a delivery has once received (new item);
 * "left" = days still left on what is on the shelf now (existing item, 0 = already expired).
 */
export function ExpiryGroup({ track, onTrack, days, onDays, error, mode }: { track: boolean; onTrack: (v: boolean) => void; days: string; onDays: (v: string) => void; error?: string; mode: "shelf" | "left" }) {
  const [today] = useState(() => Date.now());
  const n = days.trim() === "" ? NaN : Number(days);
  const valid = n >= 0;
  const useBy = valid ? new Date(today + Math.round(n) * 86_400_000).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }) : "";
  return (
    <Group icon={CalendarClock} title="Expiry">
      <div className="flex items-center gap-4 sm:col-span-2">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold">Track expiry</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">For perishables. The item gets a use-by warning before it goes off, and shows as Expired once the date passes.</p>
        </div>
        <Switch checked={track} onCheckedChange={onTrack} aria-label="Track expiry" />
      </div>
      {track && (
        <>
          <div className="sm:col-span-2 border-t border-[#f2eee9] dark:border-white/[0.05]" />
          <Field label={mode === "shelf" ? "Shelf life after receiving" : "Days left before use-by"} error={error}>
            <Suffix unit="days">
              <input type="number" min={mode === "shelf" ? 1 : 0} step={1} value={days} onChange={(e) => onDays(e.target.value)} placeholder="e.g. 5" className={cn(FIELD, "pr-14 tabular-nums", error && BAD)} />
            </Suffix>
          </Field>
          <div>
            <p className={LABEL}>
              <span>Quick pick</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SHELF_PRESETS.map((p) => (
                <button key={p} type="button" onClick={() => onDays(String(p))} aria-pressed={n === p} className={cn("h-9 rounded-full border px-3.5 text-[13px] font-medium tabular-nums transition-colors", n === p ? "border-[#f4c9ae] bg-[#fff1e8] text-[#c2410c] dark:border-[#f26b2a]/40 dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]" : "border-[#e7e2dc] text-[#57534e] hover:bg-[#faf8f6] dark:border-white/10 dark:text-white/70 dark:hover:bg-white/[0.05]")}>
                  {p >= 30 && p % 30 === 0 ? `${p / 30} mo` : p === 7 ? "1 wk" : p === 14 ? "2 wk" : `${p} d`}
                </button>
              ))}
            </div>
          </div>
          {valid && (
            <p className={cn("flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] sm:col-span-2", n === 0 ? "bg-[#f7ecf1] font-medium text-[#8a3a5c] dark:bg-[#d946ef]/12 dark:text-[#f0abfc]" : "bg-[#faf8f6] text-[#57534e] dark:bg-white/[0.04] dark:text-white/70")}>
              <CalendarClock className="size-4 shrink-0" />
              <span>{n === 0 ? "This stock counts as expired right now." : mode === "shelf" ? <>A delivery received today is good until <b className="font-semibold">{useBy}</b>.</> : <>Use by <b className="font-semibold">{useBy}</b>.</>}</span>
            </p>
          )}
        </>
      )}
    </Group>
  );
}

export function Group({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 flex items-center gap-2.5 px-1 text-[14px] font-semibold">
        <span className="grid size-7 place-items-center rounded-full bg-[#f5f2ee] text-[#57534e] dark:bg-white/[0.06] dark:text-white/70">
          <Icon className="size-3.5" strokeWidth={2} />
        </span>
        {title}
      </h3>
      <div className="grid gap-4 rounded-[20px] border border-[#ece7e1] p-4 sm:grid-cols-2 sm:p-5 dark:border-white/[0.07]">{children}</div>
    </section>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className={LABEL}>
        <span>
          {label}
        </span>
        {hint && <span className="text-[11.5px] font-normal text-[#a8a29e]">{hint}</span>}
      </p>
      {children}
      {error && <p className={ERR}>{error}</p>}
    </div>
  );
}

/** Unit dropdown: kg, L, pcs, the manager's own units, and "Add new unit" (a name and a short symbol). */
export function UnitPicker({ value, onChange, custom, onCreate }: { value: string; onChange: (v: string) => void; custom: CustomUnit[]; onCreate: (u: CustomUnit) => void }) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [problem, setProblem] = useState("");
  const all = [...UNITS, ...custom.map((u) => ({ id: u.symbol, name: `${u.name} (${u.symbol})` }))];

  const add = () => {
    const n = name.trim().replace(/\s+/g, " ");
    const sy = symbol.trim().replace(/\s+/g, "");
    if (!n || !sy) return setProblem("Give the unit a name and a short symbol.");
    if (all.some((u) => u.id.toLowerCase() === sy.toLowerCase() || u.name.toLowerCase().startsWith(`${n.toLowerCase()} (`))) return setProblem("That unit already exists.");
    onCreate({ name: n.charAt(0).toUpperCase() + n.slice(1), symbol: sy });
    onChange(sy);
    setMaking(false);
    setName("");
    setSymbol("");
    setProblem("");
  };

  if (making)
    return (
      <div>
        <div className="flex gap-2">
          <input autoFocus value={name} maxLength={20} onChange={(e) => (setName(e.target.value), setProblem(""))} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setMaking(false))} placeholder="Name, e.g. Dozen" className={cn(FIELD, "min-w-0 flex-1", problem && BAD)} />
          <input
            value={symbol}
            maxLength={6}
            onChange={(e) => (setSymbol(e.target.value), setProblem(""))}
            onKeyDown={(e) => (e.key === "Enter" ? (e.preventDefault(), add()) : e.key === "Escape" && (e.stopPropagation(), setMaking(false)))}
            placeholder="Symbol, e.g. doz"
            className={cn(FIELD, "w-[40%] min-w-0", problem && BAD)}
          />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <button type="button" onClick={add} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#2e2a27] px-4 text-[13.5px] font-semibold text-white hover:bg-[#44403c]">
            <Check className="size-4" /> Add unit
          </button>
          <button type="button" onClick={() => (setMaking(false), setProblem(""))} className="h-10 rounded-xl border border-[#e7e2dc] px-4 text-[13.5px] font-medium text-muted-foreground hover:bg-muted dark:border-white/10">
            Cancel
          </button>
        </div>
        {problem && <p className={ERR}>{problem}</p>}
      </div>
    );

  return (
    <SearchMenu
      noun="unit"
      triggerClass={cn(FIELD, "flex items-center justify-between text-left")}
      trigger={<span className="truncate">{all.find((u) => u.id === value)?.name ?? value}</span>}
      opts={all.map((u) => ({ id: u.id, label: u.name, keywords: u.id, custom: custom.some((c) => c.symbol === u.id) }))}
      value={value}
      onPick={onChange}
      onAdd={(q) => (setName(q), setMaking(true))}
    />
  );
}

/** Dropdown of a built-in list plus the manager's own entries, with "Add new <noun>" at the bottom. */
export function AddablePicker({ noun, value, onChange, builtin, custom, onCreate, bad, placeholder }: { noun: string; value: string; onChange: (v: string) => void; builtin: string[]; custom: string[]; onCreate: (name: string) => void; bad?: boolean; placeholder?: string }) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const all = [...builtin, ...custom];

  const add = () => {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) return setProblem(`Type a name for the ${noun}.`);
    if (all.some((c) => c.toLowerCase() === n.toLowerCase())) return setProblem(`That ${noun} already exists.`);
    onCreate(n);
    onChange(n);
    setMaking(false);
    setName("");
    setProblem("");
  };

  if (making)
    return (
      <div>
        <div className="flex gap-2">
          <input
            autoFocus
            value={name}
            maxLength={30}
            onChange={(e) => (setName(e.target.value), setProblem(""))}
            onKeyDown={(e) => (e.key === "Enter" ? (e.preventDefault(), add()) : e.key === "Escape" && (e.stopPropagation(), setMaking(false)))}
            placeholder={`New ${noun} name`}
            className={cn(FIELD, "min-w-0 flex-1", problem && BAD)}
          />
          <button type="button" onClick={add} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#2e2a27] px-4 text-[13.5px] font-semibold text-white hover:bg-[#44403c]">
            <Check className="size-4" /> Add
          </button>
          <button type="button" onClick={() => (setMaking(false), setProblem(""))} aria-label={`Cancel new ${noun}`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-[#e7e2dc] text-muted-foreground hover:bg-muted dark:border-white/10">
            <X className="size-4" />
          </button>
        </div>
        {problem && <p className={ERR}>{problem}</p>}
      </div>
    );

  return (
    <SearchMenu
      noun={noun}
      triggerClass={cn(FIELD, "flex items-center justify-between text-left", !value && "text-[#c4bdb6]", bad && BAD)}
      trigger={<span className="truncate">{value || placeholder}</span>}
      opts={all.map((c) => ({ id: c, label: c, custom: custom.includes(c) }))}
      value={value}
      onPick={onChange}
      onAdd={(q) => (setName(q), setMaking(true))}
    />
  );
}

/** Supplier dropdown with search, plus "Add new supplier" (server-backed list only). */
export function SupplierPicker({ value, onChange, bad, suppliers, onCreate }: { value: string; onChange: (id: string) => void; bad?: boolean; suppliers: CustomSupplier[]; onCreate: (n: { name: string; phone: string; every: number }) => CustomSupplier | Promise<CustomSupplier> }) {
  const [making, setMaking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const seen = new Set<string>();
  const all = suppliers
    .map((s) => ({ id: s.id, name: s.name, custom: false, phone: s.phone }))
    .filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });

  const add = async () => {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) return setProblem("Type the supplier's name.");
    if (all.some((s) => s.name.toLowerCase() === n.toLowerCase())) return setProblem("That supplier already exists.");
    setSaving(true);
    try {
      const s = await onCreate({ name: n, phone: "", every: 2 });
      onChange(s.id);
      setMaking(false);
      setName("");
      setProblem("");
    } catch {
      setProblem("Could not save supplier.");
    } finally {
      setSaving(false);
    }
  };

  if (making)
    return (
      <div>
        <div className="flex gap-2">
          <input
            autoFocus
            value={name}
            maxLength={40}
            onChange={(e) => (setName(e.target.value), setProblem(""))}
            onKeyDown={(e) => (e.key === "Enter" ? (e.preventDefault(), void add()) : e.key === "Escape" && (e.stopPropagation(), setMaking(false)))}
            placeholder="Supplier name"
            className={cn(FIELD, "min-w-0 flex-1", problem && BAD)}
          />
          <button type="button" disabled={saving} onClick={() => void add()} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#2e2a27] px-4 text-[13.5px] font-semibold text-white hover:bg-[#44403c] disabled:opacity-50">
            <Check className="size-4" /> Add
          </button>
          <button type="button" onClick={() => (setMaking(false), setProblem(""))} aria-label="Cancel new supplier" className="grid size-11 shrink-0 place-items-center rounded-xl border border-[#e7e2dc] text-muted-foreground hover:bg-muted dark:border-white/10">
            <X className="size-4" />
          </button>
        </div>
        {problem && <p className={ERR}>{problem}</p>}
      </div>
    );

  return (
    <SearchMenu
      noun="supplier"
      triggerClass={cn(FIELD, "flex items-center justify-between text-left", !value && "text-[#c4bdb6]", bad && BAD)}
      trigger={<span className="truncate">{all.find((s) => s.id === value)?.name ?? "Select supplier"}</span>}
      opts={all.map((s) => ({ id: s.id, label: s.name, keywords: "phone" in s ? String(s.phone) : "", custom: s.custom }))}
      value={value}
      onPick={onChange}
      onAdd={(q) => (setName(q), setMaking(true))}
    />
  );
}

/** Pulls the matching part of a label out in bold orange while the manager types in the search box. */
function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="bg-transparent font-semibold text-[#c2410c] dark:text-[#ff8a4c]">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

type Opt = { id: string; label: string; keywords?: string; custom?: boolean };

/**
 * A picker menu with its own search: type to narrow the list (matches anywhere in the name, best
 * matches first), Enter picks the top match, ↓ moves into the list, and when nothing matches the
 * footer offers to add what was typed as a new entry.
 */
function SearchMenu({ trigger, triggerClass, opts, value, onPick, onAdd, noun }: { trigger: ReactNode; triggerClass: string; opts: Opt[]; value: string; onPick: (id: string) => void; onAdd: (typed: string) => void; noun: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const t = q.trim().toLowerCase();
  const rank = (o: Opt) => (o.label.toLowerCase().startsWith(t) ? 0 : o.label.toLowerCase().split(/[\s(&/-]+/).some((w) => w.startsWith(t)) ? 1 : 2);
  const shown = t ? opts.filter((o) => `${o.label} ${o.keywords ?? ""}`.toLowerCase().includes(t)).sort((a, b) => rank(a) - rank(b)) : opts;
  const pick = (id: string) => (onPick(id), setOpen(false));
  // the menu focuses itself on open; hand the focus to the search box straight after
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => input.current?.focus(), 30);
    return () => clearTimeout(id);
  }, [open]);

  return (
    <DropdownMenu open={open} onOpenChange={(o) => (setOpen(o), !o && setQ(""))}>
      <DropdownMenuTrigger className={triggerClass}>
        {trigger}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-(--radix-dropdown-menu-trigger-width) min-w-64 overflow-hidden rounded-2xl p-0"
      >
        <div className="border-b border-[#efebe6] p-2 dark:border-white/[0.06]">
          <div className="relative">
            <Search className={`${SEARCH_FIELD_ICON}`} />
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${noun}…`}
              aria-label={`Search ${noun}`}
              autoComplete="off"
              onKeyDown={(e) => {
                // keep the menu's own type-ahead and arrow handling out of the way while typing
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (shown[0]) pick(shown[0].id);
                  else if (q.trim()) {
                    setOpen(false);
                    onAdd(q.trim());
                  }
                } else if (e.key === "Escape" && q) {
                  e.stopPropagation();
                  setQ("");
                } else if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
              }}
              className={`${SEARCH_FIELD} h-10 pr-9`}
            />
            {q && (
              <button type="button" aria-label="Clear search" onClick={() => (setQ(""), input.current?.focus())} className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>

        <div ref={list} className="max-h-[232px] overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {shown.map((o) => (
            <DropdownMenuItem key={o.id} onSelect={() => onPick(o.id)} className="rounded-xl px-2.5 py-2 text-[13.5px]">
              <span className="flex-1 truncate">
                <Highlight text={o.label} q={q.trim()} />
              </span>
              {o.custom && <span className="rounded-full bg-[#f5f2ee] px-1.5 text-[10.5px] font-medium text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">Custom</span>}
              {value === o.id && <Check className="size-4 text-[#ea580c]" />}
            </DropdownMenuItem>
          ))}
          {!shown.length && (
            <div className="px-3 py-6 text-center">
              <p className="text-[13.5px] font-medium">No {noun} matches “{q.trim()}”</p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">Press Enter to add it as a new {noun}.</p>
            </div>
          )}
        </div>

        <div className="border-t border-[#efebe6] p-1.5 dark:border-white/[0.06]">
          <DropdownMenuItem onSelect={() => onAdd(q.trim())} className="rounded-xl px-2.5 py-2 text-[13.5px] font-semibold text-[#c2410c] dark:text-[#ff8a4c]">
            <Plus className="size-4" />
            <span className="truncate">{q.trim() ? `Add “${q.trim()}” as new ${noun}` : `Add new ${noun}`}</span>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Suffix({ unit, children }: { unit: string; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[12.5px] font-medium text-muted-foreground">{unit}</span>
    </div>
  );
}

function Select({ value, onChange, options, placeholder, bad }: { value: string; onChange: (v: string) => void; options: [string, string][]; placeholder?: string; bad?: boolean }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(FIELD, "appearance-none pr-10", !value && "text-[#c4bdb6]", bad && BAD)}>
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map(([id, label]) => (
          <option key={id} value={id} className="text-foreground">
            {label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}

/* ------------------------------------------------------------------ receive */

function ReceiveForm({ stock, onClose, onReceive, initialId, lowStockPct = 20 }: { stock: LiveStockItem[]; onClose: () => void; onReceive: (id: string, qty: number, note?: string) => Promise<void> | void; initialId?: string; lowStockPct?: number }) {
  const sorted = [...stock].sort((a, b) => a.name.localeCompare(b.name));
  const [id, setId] = useState(initialId && stock.some((s) => s.id === initialId) ? initialId : (sorted[0]?.id ?? ""));
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const item = stock.find((s) => s.id === id) ?? sorted[0];
  if (!item) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[14px] text-muted-foreground">No stock items are available to receive yet.</p>
        <button type="button" onClick={onClose} className={cn(OUTLINE, "mt-4")}>
          Close
        </button>
      </div>
    );
  }
  const n = Number(qty);
  const valid = qty !== "" && Number.isFinite(n) && n > 0;
  const after = valid ? item.on + n : item.on;
  const quick = item.unit === "pcs" ? [50, 100, 500] : item.par >= 20 ? [5, 10, 25] : [1, 2, 5];
  const lowThreshold = item.par > 0 && lowStockPct > 0 ? item.par * (lowStockPct / 100) : 0;
  const afterStatus =
    after <= 0
      ? "out"
      : (item.minLevel > 0 && after <= item.minLevel) || (lowThreshold > 0 && after <= lowThreshold)
        ? "low"
        : item.par > 0 && after > item.par * 1.15
          ? "over"
          : "ok";

  const save = async () => {
    if (saving) return;
    setTried(true);
    if (!valid) return;
    setSaving(true);
    try {
      await onReceive(item.id, n, note.trim() || undefined);
      onClose();
    } catch {
      // Keep dialog open so the user sees the error toast
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [overflow-y-auto::-webkit-scrollbar]:hidden px-6 pb-2">
        <p className={LABEL}>Ingredient</p>
        <Select value={item.id} onChange={setId} options={sorted.map((s) => [s.id, s.name])} />
        <p className="mt-1.5 text-[12px] text-muted-foreground">
          <span className="font-mono font-semibold text-foreground">{item.sku}</span> · {item.loc}
          {item.supplier ? ` · ${item.supplier}` : ""}
          {item.deliveryEveryDays !== null ? ` · every ${item.deliveryEveryDays}d` : ""}
        </p>

        <p className={cn(LABEL, "mt-5")}>Quantity received</p>
        <Suffix unit={item.unit}>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            autoFocus
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
            placeholder="0"
            aria-invalid={tried && !valid}
            className={cn(FIELD, "pr-14 text-[16px] font-semibold tabular-nums", tried && !valid && BAD)}
          />
        </Suffix>
        {tried && !valid ? (
          <p className={ERR}>Enter how much came in.</p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {quick.map((q) => (
              <button key={q} type="button" onClick={() => setQty(String((Number(qty) || 0) + q))} className="rounded-full border border-[#e7e2dc] px-3 py-1 text-[12.5px] font-medium text-[#57534e] tabular-nums transition-colors hover:border-[#f4d3bf] hover:bg-[#fff8f3] hover:text-[#c2410c] dark:hover:border-[#f26b2a]/30 dark:hover:bg-[#f26b2a]/10 dark:hover:text-[#fdba74] dark:border-white/10 dark:text-white/65">
                + {q} {item.unit}
              </button>
            ))}
          </div>
        )}

        <p className={cn(LABEL, "mt-5")}>
          <span>Bill no. or note</span>
          <span className="text-[11.5px] font-normal text-[#a8a29e]">optional</span>
        </p>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={item.supplier ? `e.g. ${item.supplier} bill #4821` : "e.g. Delivery bill #4821"} className={FIELD} />

        <div className="mt-5 mb-2 rounded-[18px] bg-[#faf8f6] p-4 ring-1 ring-[#efebe6] dark:bg-white/[0.03] dark:ring-white/[0.06]">
          <div className="flex items-center justify-between">
            <p className="text-[12.5px] font-medium text-muted-foreground">On the shelf</p>
            <StatusChip status={valid ? afterStatus : item.status} />
          </div>
          <p className="mt-2 text-[22px] font-semibold tracking-[-0.02em] tabular-nums">
            {valid && <span className="mr-2 text-[15px] font-medium text-[#a8a29e] line-through">{fmtQty(item.on, item.unit)}</span>}
            {fmtQty(Math.round(after * 10) / 10, item.unit)}
            <span className="ml-1.5 text-[14px] font-medium text-[#a8a29e]">/ {item.par}</span>
          </p>
          <ParBar on={after} par={item.par} status={valid ? afterStatus : item.status} className="mt-3" />
          <div className="mt-3 flex items-center justify-between text-[12.5px] text-muted-foreground">
            <span>{item.daily !== null && item.daily > 0 ? `Est. ${(after / item.daily).toFixed(1)} days` : "No consumption data yet"}</span>
            <span className="tabular-nums">{valid ? `Worth ${rs(n * item.cost)}` : `${rs(item.cost)} per ${item.unit}`}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2.5 border-t border-[#efebe6] px-6 py-4 dark:border-white/[0.06]">
        <button type="button" onClick={onClose} disabled={saving} className={cn(OUTLINE, "transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
          Cancel
        </button>
        <button type="button" disabled={saving} onClick={() => void save()} className={cn(PRIMARY, "shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60")}>
          <Check className="size-4" strokeWidth={2.4} /> {saving ? "Saving…" : "Add to stock"}
        </button>
      </div>
    </>
  );
}
