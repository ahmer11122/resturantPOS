"use client";

import { useState } from "react";
import { toast } from "@/lib/toast";
import { Plus, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useMenu } from "./menu-store";
import { costRatioOf, getSections } from "@/lib/menu-sections";
import { DISH_EMOJIS, STATIONS, type CategoryId, type MenuItem, type Variant } from "@/lib/menu-data";
import { cleanMoneyInput, parseMoney } from "@/lib/format";
import { cn } from "@/lib/utils";


export function blankItem(category: CategoryId = "curries"): MenuItem {
  return { id: "", name: "", category, emoji: "🍛", price: 0, station: "Kitchen" };
}

function MoneyInput({
  id,
  value,
  onChange,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: number;
  onChange: (n: number) => void;
  className?: string;
  "aria-label"?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  return (
    <Input
      id={id}
      value={focused ? draft : value || ""}
      onFocus={() => {
        setFocused(true);
        setDraft(value ? String(value) : "");
      }}
      onChange={(e) => {
        const cleaned = cleanMoneyInput(e.target.value);
        setDraft(cleaned);
        onChange(parseMoney(cleaned));
      }}
      onBlur={() => {
        onChange(parseMoney(draft));
        setFocused(false);
      }}
      inputMode="decimal"
      className={className}
      aria-label={ariaLabel}
    />
  );
}

export function ItemEditor({ item, onDone, onClose }: { item: MenuItem; onDone: (id: string | null) => void; onClose: () => void }) {
  const { save, remove } = useMenu();
  const isNew = !item.id;
  const [d, setD] = useState<MenuItem>(item);
  const [variants, setVariants] = useState<Variant[]>(item.variants ?? []);
  const [costTouched, setCostTouched] = useState(!isNew);

  const set = <K extends keyof MenuItem>(k: K, v: MenuItem[K]) => setD((x) => ({ ...x, [k]: v }));
  const base = variants.length ? (variants[0]?.price ?? 0) : d.price;
  // until the cost is typed in, suggest one from the category's usual food-cost share
  const cost = costTouched ? (d.cost ?? 0) : Math.round((base * costRatioOf(d.category)) / 10) * 10;
  const margin = base ? (base - cost) / base : 0;

  const submit = () => {
    if (!d.name.trim()) return toast.error("Give the dish a name.");
    const vs = variants.filter((v) => v.label.trim() || v.price);
    if (vs.length) {
      if (vs.some((v) => !v.label.trim() || v.price <= 0)) return toast.error("Every size needs a name and a price.");
    } else if (d.price <= 0) return toast.error("Set a price.");
    const id = d.id || `${d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    save({
      ...d,
      id,
      name: d.name.trim(),
      description: d.description?.trim() || undefined,
      variants: vs.length ? vs.map((v, i) => ({ ...v, id: v.id || `v${i}`, label: v.label.trim() })) : undefined,
      cost,
    });
    toast.success(isNew ? `${d.name.trim()} added to the menu` : `${d.name.trim()} saved`, { description: "The POS shows the change straight away." });
    onDone(id);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between border-b p-5">
        <div>
          <p className="text-xs text-muted-foreground">{isNew ? "New dish" : "Edit dish"}</p>
          <h2 className="text-xl font-semibold tracking-tight">{d.name.trim() || "Untitled dish"}</h2>
        </div>
        <Button variant="ghost" size="icon" className="rounded-full" onClick={onClose} aria-label="Close editor">
          <X />
        </Button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {/* emoji + name */}
        <div className="space-y-2">
          <Label>Picture</Label>
          <div className="flex flex-wrap gap-1">
            {DISH_EMOJIS.map((e) => (
              <button
                key={e}
                onClick={() => set("emoji", e)}
                aria-pressed={d.emoji === e}
                aria-label={`Use ${e}`}
                className={cn("grid size-9 place-items-center rounded-lg text-xl transition-colors hover:bg-muted", d.emoji === e && "bg-brand-soft ring-1 ring-brand")}
              >
                {e}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="it-name">Name</Label>
          <Input id="it-name" value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Chicken Handi" className="h-10 rounded-xl" autoFocus={isNew} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="it-desc">Description</Label>
          <Textarea id="it-desc" value={d.description ?? ""} onChange={(e) => set("description", e.target.value)} placeholder="Short line shown on the POS" className="min-h-14 resize-none rounded-xl" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={d.category} onValueChange={(v) => set("category", v as CategoryId)}>
              <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                {getSections().map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.emoji} {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Kitchen station</Label>
            <Select value={d.station} onValueChange={(v) => set("station", v as MenuItem["station"])}>
              <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Kitchen station">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                {STATIONS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* pricing */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <Label>{variants.length ? "Sizes & prices" : "Price"}</Label>
            {!variants.length && (
              <button className="text-xs font-medium text-brand hover:underline" onClick={() => setVariants([{ id: "", label: "Half", price: d.price }, { id: "", label: "Full", price: 0 }])}>
                + Add sizes (Half / Full…)
              </button>
            )}
          </div>
          {variants.length === 0 ? (
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">Rs</span>
              <MoneyInput value={d.price} onChange={(v) => set("price", v)} className="h-10 rounded-xl pl-9 tabular-nums" aria-label="Price" />
            </div>
          ) : (
            <div className="space-y-2">
              {variants.map((v, i) => (
                <div key={i} className="grid grid-cols-[1fr_120px_auto] gap-2">
                  <Input
                    value={v.label}
                    onChange={(e) => setVariants((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                    placeholder="Size name"
                    className="h-10 rounded-xl"
                    aria-label={`Size ${i + 1} name`}
                  />
                  <div className="relative">
                    <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">Rs</span>
                    <MoneyInput
                      value={v.price}
                      onChange={(n) => setVariants((l) => l.map((x, j) => (j === i ? { ...x, price: n } : x)))}
                      className="h-10 rounded-xl pl-9 tabular-nums"
                      aria-label={`Size ${i + 1} price`}
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10 rounded-xl text-muted-foreground"
                    onClick={() => {
                      const next = variants.filter((_, j) => j !== i);
                      // dropping to one size turns it back into a single price
                      if (next.length === 1) {
                        set("price", next[0].price);
                        setVariants([]);
                      } else setVariants(next);
                    }}
                    aria-label={`Remove size ${i + 1}`}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <Button variant="outline" size="sm" className="rounded-full" onClick={() => setVariants((l) => [...l, { id: "", label: "", price: 0 }])}>
                <Plus /> Add size
              </Button>
              <p className="text-xs text-muted-foreground">The first size is the default; the POS shows the lowest as the “from” price.</p>
            </div>
          )}
        </div>

        {/* cost & margin */}
        <div className="grid grid-cols-2 gap-3 rounded-2xl bg-muted/50 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="it-cost">Food cost {variants.length ? `(${variants[0]?.label || "first size"})` : ""}</Label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">Rs</span>
              <MoneyInput
                id="it-cost"
                value={cost}
                onChange={(n) => {
                  setCostTouched(true);
                  set("cost", n);
                }}
                className="h-10 rounded-xl bg-background pl-9 tabular-nums"
              />
            </div>
          </div>
          <div>
            <p className="text-sm font-medium">Margin</p>
            <p className={cn("mt-1.5 text-2xl font-semibold tabular-nums", margin < 0.5 ? "text-destructive" : margin < 0.6 ? "text-warning-foreground" : "text-success")}>
              {base ? `${Math.round(margin * 100)}%` : "—"}
            </p>
            <p className="text-xs text-muted-foreground">Aim for 60% or more</p>
          </div>
        </div>

        {d.modifiers?.length ? (
          <div className="space-y-1.5">
            <Label>Options on the POS</Label>
            <div className="flex flex-wrap gap-1.5">
              {d.modifiers.map((m) => (
                <span key={m.id} className="rounded-full border px-2.5 py-1 text-xs">
                  {m.label} <span className="text-muted-foreground">· {m.options.length}</span>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {/* switches */}
        <div className="divide-y rounded-2xl border">
          <label className="flex cursor-pointer items-center justify-between gap-3 p-4">
            <span>
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <Star className="size-3.5 fill-brand text-brand" /> Popular
              </span>
              <span className="text-xs text-muted-foreground">Shown first on the POS, with a badge</span>
            </span>
            <Switch checked={!!d.popular} onCheckedChange={(v) => set("popular", v)} />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-3 p-4">
            <span>
              <span className="text-sm font-medium">Available today</span>
              <span className="block text-xs text-muted-foreground">Turn off when it runs out — cashiers can&apos;t sell it</span>
            </span>
            <Switch checked={!d.soldOut} onCheckedChange={(v) => set("soldOut", !v)} />
          </label>
        </div>
      </div>

      <div className="flex gap-2 border-t p-4">
        {!isNew && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="icon" className="size-11 shrink-0 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label="Delete dish">
                <Trash2 />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="rounded-3xl">
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {item.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  It will disappear from the POS for every cashier. If it is only out for today, turn off “Available today” instead.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="rounded-full">Keep it</AlertDialogCancel>
                <AlertDialogAction
                  className="rounded-full bg-destructive text-white hover:bg-destructive/90"
                  onClick={() => {
                    remove(item.id);
                    toast.success(`${item.name} removed from the menu`);
                    onDone(null);
                  }}
                >
                  Delete dish
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
        <Button variant="outline" className="h-11 flex-1 rounded-full" onClick={onClose}>
          Cancel
        </Button>
        <Button className="h-11 flex-1 rounded-full bg-brand text-brand-foreground hover:bg-brand/90" onClick={submit}>
          {isNew ? "Add to menu" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
