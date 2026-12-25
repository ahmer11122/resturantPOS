"use client";

import { useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { ImagePlus, Plus, Star, Trash2, X } from "lucide-react";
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
import { useSections } from "@/lib/menu-sections";
import { DISH_EMOJIS, STATIONS, type CategoryId, type MenuItem, type ModifierGroup, type Variant } from "@/lib/menu-data";
import { cleanMoneyInput, fmt, parseMoney } from "@/lib/format";
import { uploadResizedImage } from "@/lib/image-resize";
import { cn } from "@/lib/utils";
import { RecipeEditor } from "./recipe-editor";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const uid = () => Math.random().toString(36).slice(2, 8);

export function blankItem(category: CategoryId = "curries"): MenuItem {
  return { id: "", name: "", category, emoji: "🍛", price: 0, cost: 0, station: "Kitchen" };
}

function MoneyInput({
  id,
  value,
  onChange,
  placeholder,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: number;
  onChange: (n: number) => void;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  return (
    <Input
      id={id}
      value={focused ? draft : value === 0 ? "" : value}
      placeholder={placeholder}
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
  const { save, remove, getImageUrl } = useMenu();
  const sections = useSections();
  const isNew = !item.id;
  const fileRef = useRef<HTMLInputElement>(null);

  const [d, setD] = useState<MenuItem>(item);
  const [variants, setVariants] = useState<Variant[]>(item.variants ?? []);
  const [modifiers, setModifiers] = useState<ModifierGroup[]>(() =>
    (item.modifiers ?? []).map((g) => ({
      ...g,
      options: g.options.map((o) => ({ ...o })),
    })),
  );
  const [cost, setCost] = useState<number>(item.cost ?? 0);
  const [imageUrl, setImageUrl] = useState<string>(() => (item.id ? getImageUrl(item.id) : ""));
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const set = <K extends keyof MenuItem>(k: K, v: MenuItem[K]) => setD((x) => ({ ...x, [k]: v }));
  const base = variants.length ? (variants[0]?.price ?? 0) : d.price;
  const activeSection = sections.find((s) => s.id === d.category);
  const costRatio = activeSection?.costRatio ?? 0.35;
  const suggestedCost = Math.round((base * costRatio) / 10) * 10;
  const margin = base ? (base - cost) / base : 0;

  const handlePhotoUpload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      toast.error("That photo is over 5 MB. Pick a smaller one.");
      return;
    }
    setUploadingPhoto(true);
    try {
      const url = await uploadResizedImage(file);
      setImageUrl(url);
      toast.success("Photo uploaded", { description: "Save changes to apply it to this dish." });
    } catch (err) {
      toast.error("Could not upload photo", {
        description: err instanceof Error ? err.message : "Try a JPG, PNG or WebP image up to 5 MB.",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const addModifierGroup = () => {
    setModifiers((prev) => [
      ...prev,
      {
        id: `mod-${uid()}`,
        label: "",
        type: "single",
        required: false,
        options: [{ id: `opt-${uid()}`, label: "", price: 0 }],
      },
    ]);
  };

  const updateGroup = (groupIdx: number, patch: Partial<ModifierGroup>) => {
    setModifiers((prev) => prev.map((g, i) => (i === groupIdx ? { ...g, ...patch } : g)));
  };

  const removeGroup = (groupIdx: number) => {
    setModifiers((prev) => prev.filter((_, i) => i !== groupIdx));
  };

  const addOption = (groupIdx: number) => {
    setModifiers((prev) =>
      prev.map((g, i) =>
        i === groupIdx
          ? { ...g, options: [...g.options, { id: `opt-${uid()}`, label: "", price: 0 }] }
          : g,
      ),
    );
  };

  const updateOption = (groupIdx: number, optIdx: number, patch: { label?: string; price?: number }) => {
    setModifiers((prev) =>
      prev.map((g, i) =>
        i === groupIdx
          ? { ...g, options: g.options.map((o, j) => (j === optIdx ? { ...o, ...patch } : o)) }
          : g,
      ),
    );
  };

  const removeOption = (groupIdx: number, optIdx: number) => {
    setModifiers((prev) =>
      prev.map((g, i) =>
        i === groupIdx ? { ...g, options: g.options.filter((_, j) => j !== optIdx) } : g,
      ),
    );
  };

  const submit = async () => {
    if (saving || uploadingPhoto) return;
    if (!d.name.trim()) return void toast.error("Give the dish a name.");
    const vs = variants.filter((v) => v.label.trim() || v.price);
    if (vs.length) {
      if (vs.some((v) => !v.label.trim() || v.price <= 0)) {
        return void toast.error("Every size needs a name and a price.");
      }
    } else if (d.price <= 0) {
      return void toast.error("Set a price.");
    }

    const cleanedModifiers: ModifierGroup[] = [];
    for (const g of modifiers) {
      const label = g.label.trim();
      const opts = g.options
        .map((o) => ({ ...o, label: o.label.trim(), price: Math.max(0, Math.round(o.price)) }))
        .filter((o) => o.label.length > 0);
      if (!label && opts.length === 0) continue;
      if (!label) return void toast.error("Every option group needs a name.");
      if (opts.length === 0) return void toast.error(`Option group "${label}" needs at least one option.`);
      cleanedModifiers.push({
        id: g.id || `mod-${uid()}`,
        label,
        type: g.type,
        required: g.required || undefined,
        options: opts,
      });
    }

    const id = d.id || `${d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const nextItem: MenuItem = {
      ...d,
      id,
      name: d.name.trim(),
      description: d.description?.trim() || undefined,
      variants: vs.length ? vs.map((v, i) => ({ ...v, id: v.id || `v${i}`, label: v.label.trim() })) : undefined,
      modifiers: cleanedModifiers.length ? cleanedModifiers : undefined,
      cost: Math.max(0, Math.round(cost)),
    };

    setSaving(true);
    try {
      const saved = await save(nextItem, { imageUrl });
      toast.success(isNew ? `${saved.name} added to the menu` : `${saved.name} saved`, {
        description: "The POS shows the change straight away.",
      });
      onDone(saved.id);
    } catch (err) {
      toast.error("Could not save menu item", {
        description: err instanceof Error ? err.message : "Check permissions and try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between border-b p-5">
        <div>
          <p className="text-xs text-muted-foreground">{isNew ? "New dish" : "Edit dish"}</p>
          <h2 className="text-xl font-semibold tracking-tight">{d.name.trim() || "Untitled dish"}</h2>
        </div>
        <Button variant="ghost" size="icon" className="rounded-full active:scale-[0.97]" onClick={onClose} aria-label="Close editor">
          <X />
        </Button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {/* photo upload + emoji */}
        <div className="space-y-2.5">
          <Label>Photo</Label>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              void handlePhotoUpload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div className="flex items-center gap-3 rounded-2xl border p-3">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- uploaded server photo or stock URL
              <img src={imageUrl} alt={d.name || "Dish photo"} className="size-16 shrink-0 rounded-xl object-cover" />
            ) : (
              <span className="grid size-16 shrink-0 place-items-center rounded-xl bg-muted text-3xl" aria-hidden>
                {d.emoji}
              </span>
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="truncate text-xs text-muted-foreground">
                {imageUrl ? "Saved photo linked to this dish" : "JPG, PNG or WebP · up to 5 MB"}
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploadingPhoto}
                  onClick={() => fileRef.current?.click()}
                  className="h-8 rounded-full px-3 text-xs transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                >
                  <ImagePlus className="size-3.5" />
                  {uploadingPhoto ? "Uploading…" : imageUrl ? "Change photo" : "Upload photo"}
                </Button>
                {imageUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={uploadingPhoto}
                    onClick={() => setImageUrl("")}
                    className="h-8 rounded-full px-3 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]"
                  >
                    Remove
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Emoji fallback</Label>
          <div className="flex flex-wrap gap-1">
            {DISH_EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => set("emoji", e)}
                aria-pressed={d.emoji === e}
                aria-label={`Use ${e}`}
                className={cn("grid size-9 place-items-center rounded-lg text-xl transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]", d.emoji === e && "bg-brand-soft ring-1 ring-brand")}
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
        <div className="space-y-1.5">
          <Label htmlFor="it-aliases">Search aliases <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input
            id="it-aliases"
            value={d.aliases ?? ""}
            onChange={(e) => set("aliases", e.target.value)}
            placeholder="e.g. chai, patti, green tea"
            className="h-10 rounded-xl"
          />
          <p className="text-[11.5px] text-muted-foreground">Extra Roman-Urdu or shorthand names so cashiers find it faster.</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={d.category} onValueChange={(v) => set("category", v as CategoryId)}>
              <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                {sections.map((c) => (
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
              <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => setVariants([{ id: "half", label: "Half", price: d.price }, { id: "full", label: "Full", price: 0 }])}>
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
                <div key={v.id || i} className="grid grid-cols-[1fr_120px_auto] gap-2">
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
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-10 rounded-xl text-muted-foreground active:scale-[0.97]"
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
              <Button type="button" variant="outline" size="sm" className="rounded-full active:scale-[0.97]" onClick={() => setVariants((l) => [...l, { id: "", label: "", price: 0 }])}>
                <Plus /> Add size
              </Button>
              <p className="text-xs text-muted-foreground">The first size is the default; the POS shows the lowest as the “from” price.</p>
            </div>
          )}
        </div>

        {/* explicit cost & margin */}
        <div className="grid grid-cols-2 gap-3 rounded-2xl bg-muted/50 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="it-cost">Food cost (PKR)</Label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">Rs</span>
              <MoneyInput
                id="it-cost"
                value={cost}
                placeholder="0"
                onChange={(n) => setCost(n)}
                className="h-10 rounded-xl bg-background pl-9 tabular-nums"
              />
            </div>
            {base > 0 && (
              <p className="text-[11px] text-muted-foreground tabular-nums">
                Est. {Math.round(costRatio * 100)}% of price: Rs {fmt(suggestedCost)}
                {cost !== suggestedCost && (
                  <button
                    type="button"
                    onClick={() => setCost(suggestedCost)}
                    className="ml-1.5 font-medium text-brand hover:underline"
                  >
                    Use
                  </button>
                )}
              </p>
            )}
          </div>
          <div>
            <p className="text-sm font-medium">Margin</p>
            <p className={cn("mt-1.5 text-2xl font-semibold tabular-nums", margin < 0.5 ? "text-destructive" : margin < 0.6 ? "text-warning-foreground" : "text-success")}>
              {base ? `${Math.round(margin * 100)}%` : "—"}
            </p>
            <p className="text-xs text-muted-foreground">Aim for 60% or more</p>
          </div>
        </div>

        {/* recipe editor & live COGS */}
        {!isNew ? (
          <RecipeEditor
            menuItemId={item.id}
            sellingPrice={base}
            currentCost={cost}
            variants={variants.filter((v) => v.id && v.label.trim())}
            onApplyCost={(nextCost) => setCost(nextCost)}
            compact
          />
        ) : (
          <p className="rounded-2xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
            Save this dish first to link recipe ingredients, calculate live COGS, and enable automatic stock deduction.
          </p>
        )}

        {/* modifier groups editor */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <Label>Option groups (modifiers)</Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-full px-3 text-xs transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
              onClick={addModifierGroup}
            >
              <Plus className="size-3.5" /> Add group
            </Button>
          </div>

          {modifiers.length === 0 ? (
            <p className="rounded-2xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
              No modifier groups yet. Add spice levels, toppings, or choices guests pick on the POS.
            </p>
          ) : (
            <div className="space-y-3">
              {modifiers.map((group, gIdx) => (
                <div key={group.id} className="space-y-3 rounded-2xl border p-3.5">
                  <div className="flex items-center gap-2">
                    <Input
                      value={group.label}
                      onChange={(e) => updateGroup(gIdx, { label: e.target.value })}
                      placeholder="Group name, e.g. Spice level"
                      aria-label={`Option group ${gIdx + 1} name`}
                      className="h-9 flex-1 rounded-xl text-sm"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeGroup(gIdx)}
                      aria-label={`Remove option group ${group.label || gIdx + 1}`}
                      className="size-9 shrink-0 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="inline-flex rounded-full bg-muted p-0.5">
                      {(["single", "multi"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateGroup(gIdx, { type: mode })}
                          className={cn(
                            "h-7 rounded-full px-2.5 font-medium transition-[background-color,color] duration-150 ease-[var(--ease-out)]",
                            group.type === mode ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {mode === "single" ? "Pick one" : "Pick many"}
                        </button>
                      ))}
                    </div>
                    <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                      <span>Required</span>
                      <Switch
                        checked={Boolean(group.required)}
                        onCheckedChange={(v) => updateGroup(gIdx, { required: v })}
                        aria-label={`Require selection for ${group.label || `group ${gIdx + 1}`}`}
                      />
                    </label>
                  </div>

                  <div className="space-y-2">
                    {group.options.map((opt, oIdx) => (
                      <div key={opt.id} className="grid grid-cols-[minmax(0,1fr)_96px_36px] items-center gap-2">
                        <Input
                          value={opt.label}
                          onChange={(e) => updateOption(gIdx, oIdx, { label: e.target.value })}
                          placeholder={`Option ${oIdx + 1}`}
                          aria-label={`Option ${oIdx + 1} label`}
                          className="h-9 rounded-xl text-sm"
                        />
                        <div className="relative">
                          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-muted-foreground">Rs</span>
                          <MoneyInput
                            value={opt.price}
                            placeholder="0"
                            onChange={(n) => updateOption(gIdx, oIdx, { price: n })}
                            aria-label={`Option ${oIdx + 1} price`}
                            className="h-9 rounded-xl pl-7 text-sm tabular-nums"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeOption(gIdx, oIdx)}
                          aria-label={`Remove option ${opt.label || oIdx + 1}`}
                          className="size-9 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]"
                        >
                          <X className="size-3.5" />
                        </Button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addOption(gIdx)}
                      className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-xs font-medium text-brand hover:bg-muted"
                    >
                      <Plus className="size-3.5" /> Add option
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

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
              <Button variant="outline" size="icon" disabled={deleting || saving} className="size-11 shrink-0 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]" aria-label="Delete dish">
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
                    setDeleting(true);
                    void remove(item.id)
                      .then((removed) => {
                        if (removed) {
                          toast.success(`${item.name} removed from the menu`);
                          onDone(null);
                        }
                      })
                      .finally(() => setDeleting(false));
                  }}
                >
                  Delete dish
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
        <Button variant="outline" className="h-11 flex-1 rounded-full active:scale-[0.97]" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          className="h-11 flex-1 rounded-full bg-brand text-brand-foreground transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.97] disabled:opacity-60"
          disabled={saving || uploadingPhoto}
          onClick={() => void submit()}
        >
          {saving ? "Saving…" : isNew ? "Add to menu" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
