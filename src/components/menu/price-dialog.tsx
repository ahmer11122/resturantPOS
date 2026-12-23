"use client";

import { useState } from "react";
import { toast } from "@/lib/toast";
import { ArrowRight, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { adjustedPrice, useMenu } from "./menu-store";
import { type CategoryId } from "@/lib/menu-data";
import { useSections } from "@/lib/menu-sections";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";

const QUICK = [5, 10, 15, -5];

export function PriceDialog() {
  const { items, adjustPrices } = useMenu();
  const sections = useSections();
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState<CategoryId | "all">("all");
  const [pct, setPct] = useState(10);
  const [saving, setSaving] = useState(false);

  const hit = items.filter((i) => cat === "all" || i.category === cat);
  const preview = hit.slice(0, 5);
  const valid = pct !== 0 && pct > -50 && pct <= 100;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-10 rounded-full px-4">
          <TrendingUp /> Adjust prices
        </Button>
      </DialogTrigger>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust prices</DialogTitle>
          <DialogDescription>Change every price in a category by a percentage. New prices are rounded to the nearest Rs 5 (under Rs 100) or Rs 10.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={cat} onValueChange={(v) => setCat(v as CategoryId | "all")}>
              <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="all">🍽️ Whole menu</SelectItem>
                {sections.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.emoji} {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pct">Change by</Label>
            <div className="flex gap-2">
              <div className="relative w-28">
                <Input
                  id="pct"
                  value={pct}
                  onChange={(e) => setPct(Number(e.target.value.replace(/[^\d-]/g, "")) || 0)}
                  inputMode="numeric"
                  className="h-10 rounded-xl pr-8 tabular-nums"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">%</span>
              </div>
              {QUICK.map((q) => (
                <Button key={q} variant="outline" className={cn("h-10 flex-1 rounded-xl tabular-nums", pct === q && "border-foreground")} onClick={() => setPct(q)}>
                  {q > 0 ? "+" : ""}
                  {q}%
                </Button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-muted/50 p-3 text-sm">
            <p className="mb-2 text-xs text-muted-foreground">
              Preview · {hit.length} dishes{hit.length > preview.length ? ` (first ${preview.length} shown)` : ""}
            </p>
            <ul className="space-y-1.5">
              {preview.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3">
                  <span className="truncate">
                    {i.emoji} {i.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                    <span className="text-muted-foreground line-through">{fmt(i.variants?.[0]?.price ?? i.price)}</span>
                    <ArrowRight className="size-3 text-muted-foreground" />
                    <b className="font-semibold">{fmt(adjustedPrice(i.variants?.[0]?.price ?? i.price, pct))}</b>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            className="rounded-full bg-brand text-brand-foreground transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.97] disabled:opacity-60"
            disabled={!valid || !hit.length || saving}
            onClick={() => {
              setSaving(true);
              void adjustPrices(cat, pct)
                .then((n) => {
                  toast.success(`${n} prices ${pct > 0 ? "raised" : "lowered"} by ${Math.abs(pct)}%`, { description: "New orders on the POS use them right away." });
                  setOpen(false);
                })
                .catch((err) => {
                  toast.error("Could not adjust prices", { description: err instanceof Error ? err.message : undefined });
                })
                .finally(() => setSaving(false));
            }}
          >
            {saving ? "Applying…" : `Apply to ${hit.length} dishes`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
