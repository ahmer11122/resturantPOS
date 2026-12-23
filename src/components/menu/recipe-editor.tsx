"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  ChefHat,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError, apiGet, apiPut } from "@/lib/api-client";
import { fmt, rs } from "@/lib/format";
import { useSession } from "@/lib/session";
import { fmtQty } from "@/lib/stock-data";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

interface RecipeVariant {
  id: string;
  label: string;
  price: number;
}

interface RecipeLineDto {
  id: string;
  menuItemId: string;
  variantId: string | null;
  stockSku: string;
  stockItemId: string | null;
  name: string;
  unit: string;
  baseScale: number;
  unitCost: number;
  onHandBase: number;
  onHand: number;
  qtyBasePerUnit: number;
  qty: number;
  lineCost: number;
}

interface RecipeDto {
  menuItemId: string;
  basePrice: number;
  costPrice: number;
  variants: RecipeVariant[];
  lines: RecipeLineDto[];
  totalRecipeCost: number;
  totalCostByVariant: Record<string, number>;
}

interface StockBoardItemLite {
  id: string;
  sku: string;
  name: string;
  unit: string;
  baseScale: number;
  unitCost: number;
  onHandBase: number;
  onHand: number;
}

interface StockBoardLite {
  items: StockBoardItemLite[];
}

interface DraftRow {
  stockSku: string;
  qtyText: string;
}

function draftFromServerLines(lines: RecipeLineDto[], variantKey: string): DraftRow[] {
  const targetVariant = variantKey === "base" ? null : variantKey;
  return lines
    .filter((l) => l.variantId === targetVariant)
    .map((l) => ({
      stockSku: l.stockSku,
      qtyText: String(l.qty),
    }));
}

function formatLineCost(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "Rs 0";
  if (n < 10) return `Rs ${n.toFixed(2).replace(/\.00$/, "")}`;
  return rs(Math.round(n));
}

export function RecipeEditor({
  menuItemId,
  sellingPrice,
  currentCost,
  variants,
  onApplyCost,
  compact = false,
}: {
  menuItemId: string;
  sellingPrice: number;
  currentCost?: number;
  variants?: RecipeVariant[];
  onApplyCost?: (cost: number) => void;
  compact?: boolean;
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const branchId = session?.branchId ?? "default";
  const canRead = Boolean(
    session &&
      !session.locked &&
      (session.perms?.includes("menu") || session.perms?.includes("reports")),
  );
  const canWrite = Boolean(session && !session.locked && session.perms?.includes("menu"));

  const [variantKey, setVariantKey] = useState<string>("base");
  const [draftRows, setDraftRows] = useState<DraftRow[] | null>(null);
  const [syncedSig, setSyncedSig] = useState<string>("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [savingMode, setSavingMode] = useState<"save" | "apply" | null>(null);

  const recipeQuery = useQuery({
    queryKey: ["menu-recipe", branchId, menuItemId],
    queryFn: () =>
      apiGet<RecipeDto>(`/api/menu/items/${encodeURIComponent(menuItemId)}/recipe`),
    enabled: canRead && Boolean(menuItemId),
    staleTime: 10_000,
    retry: (failureCount, err) =>
      !(
        err instanceof ApiClientError &&
        (err.status === 401 || err.status === 403 || err.status === 404)
      ) && failureCount < 2,
  });

  const stockQuery = useQuery({
    queryKey: ["stock", branchId],
    queryFn: () => apiGet<StockBoardLite>("/api/stock"),
    enabled: canRead,
    staleTime: 15_000,
    retry: (failureCount, err) =>
      !(err instanceof ApiClientError && (err.status === 401 || err.status === 403)) &&
      failureCount < 2,
  });

  const availableVariants = useMemo<RecipeVariant[]>(() => {
    const fromProp = (variants ?? []).filter((v) => v.id && v.label.trim());
    if (fromProp.length > 0) return fromProp;
    return recipeQuery.data?.variants ?? [];
  }, [variants, recipeQuery.data?.variants]);

  const effectiveVariantKey =
    variantKey !== "base" && !availableVariants.some((v) => v.id === variantKey)
      ? "base"
      : variantKey;

  // Hydrate draft rows cleanly when server data arrives or variant tab changes
  const serverSig = useMemo(() => {
    if (!recipeQuery.data) return "";
    return `${effectiveVariantKey}:${JSON.stringify(
      draftFromServerLines(recipeQuery.data.lines, effectiveVariantKey),
    )}`;
  }, [recipeQuery.data, effectiveVariantKey]);

  const activeRows = useMemo<DraftRow[]>(() => {
    if (draftRows !== null && syncedSig.startsWith(`${effectiveVariantKey}:`)) {
      return draftRows;
    }
    if (!recipeQuery.data) return [];
    return draftFromServerLines(recipeQuery.data.lines, effectiveVariantKey);
  }, [draftRows, syncedSig, effectiveVariantKey, recipeQuery.data]);

  const dirty = useMemo(() => {
    if (!recipeQuery.data) return false;
    const base = draftFromServerLines(recipeQuery.data.lines, effectiveVariantKey);
    return JSON.stringify(activeRows) !== JSON.stringify(base);
  }, [recipeQuery.data, effectiveVariantKey, activeRows]);

  const stockBySku = useMemo(() => {
    const map = new Map<string, StockBoardItemLite>();
    for (const s of stockQuery.data?.items ?? []) {
      map.set(s.sku, s);
    }
    for (const l of recipeQuery.data?.lines ?? []) {
      if (!map.has(l.stockSku)) {
        map.set(l.stockSku, {
          id: l.stockItemId ?? l.stockSku,
          sku: l.stockSku,
          name: l.name,
          unit: l.unit,
          baseScale: l.baseScale,
          unitCost: l.unitCost,
          onHandBase: l.onHandBase,
          onHand: l.onHand,
        });
      }
    }
    return map;
  }, [stockQuery.data?.items, recipeQuery.data?.lines]);

  const usedSkus = useMemo(() => new Set(activeRows.map((r) => r.stockSku)), [activeRows]);

  const pickerOptions = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return (stockQuery.data?.items ?? [])
      .filter((s) => !usedSkus.has(s.sku))
      .filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          s.sku.toLowerCase().includes(q) ||
          s.unit.toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [stockQuery.data?.items, usedSkus, pickerQuery]);

  const computedRows = useMemo(() => {
    return activeRows.map((row) => {
      const stock = stockBySku.get(row.stockSku);
      const qtyNum = Number(row.qtyText);
      const validQty = row.qtyText.trim() !== "" && Number.isFinite(qtyNum) && qtyNum > 0;
      const lineCost = validQty && stock ? qtyNum * stock.unitCost : 0;
      return {
        ...row,
        stock,
        qtyNum,
        validQty,
        lineCost,
      };
    });
  }, [activeRows, stockBySku]);

  const totalCostFloat = computedRows.reduce((acc, r) => acc + r.lineCost, 0);
  const totalCost = Math.round(totalCostFloat);
  const hasInvalidQty = computedRows.some((r) => !r.validQty);

  const effectivePrice = useMemo(() => {
    if (effectiveVariantKey !== "base") {
      const matched = availableVariants.find((v) => v.id === effectiveVariantKey);
      if (matched && matched.price > 0) return matched.price;
    }
    if (sellingPrice > 0) return sellingPrice;
    return recipeQuery.data?.basePrice ?? 0;
  }, [effectiveVariantKey, availableVariants, sellingPrice, recipeQuery.data?.basePrice]);

  const marginPct =
    effectivePrice > 0 ? ((effectivePrice - totalCost) / effectivePrice) * 100 : null;

  const ensureDraft = (): DraftRow[] => {
    if (draftRows !== null && syncedSig.startsWith(`${effectiveVariantKey}:`)) {
      return draftRows;
    }
    return recipeQuery.data
      ? draftFromServerLines(recipeQuery.data.lines, effectiveVariantKey)
      : [];
  };

  const addIngredient = (sku: string) => {
    const base = ensureDraft();
    setSyncedSig(serverSig || `${effectiveVariantKey}:`);
    setDraftRows([...base, { stockSku: sku, qtyText: "0.1" }]);
    setPickerQuery("");
    setPickerOpen(false);
  };

  const updateRowQty = (sku: string, qtyText: string) => {
    const base = ensureDraft();
    setSyncedSig(serverSig || `${effectiveVariantKey}:`);
    setDraftRows(base.map((r) => (r.stockSku === sku ? { ...r, qtyText } : r)));
  };

  const removeRow = (sku: string) => {
    const base = ensureDraft();
    setSyncedSig(serverSig || `${effectiveVariantKey}:`);
    setDraftRows(base.filter((r) => r.stockSku !== sku));
  };

  const saveRecipe = async (applyCostToDish: boolean) => {
    if (!canWrite || savingMode || hasInvalidQty) return;
    setSavingMode(applyCostToDish ? "apply" : "save");
    try {
      const result = await apiPut<RecipeDto & { costApplied: boolean }>(
        `/api/menu/items/${encodeURIComponent(menuItemId)}/recipe`,
        {
          variantId: effectiveVariantKey === "base" ? null : effectiveVariantKey,
          applyCostToDish,
          lines: computedRows.map((r) => ({
            stockSku: r.stockSku,
            qty: r.qtyNum,
          })),
        },
      );

      queryClient.setQueryData<RecipeDto>(["menu-recipe", branchId, menuItemId], result);
      void queryClient.invalidateQueries({ queryKey: ["menu-recipe", branchId, menuItemId] });
      void queryClient.invalidateQueries({ queryKey: ["stock", branchId] });
      if (applyCostToDish) {
        void queryClient.invalidateQueries({ queryKey: ["menu"] });
        onApplyCost?.(result.costPrice);
      }
      setDraftRows(null);
      setSyncedSig("");
      toast.success(
        applyCostToDish
          ? `Recipe saved · dish cost set to Rs ${fmt(result.costPrice)}`
          : "Recipe saved",
        {
          description: `${computedRows.length} ingredient${computedRows.length === 1 ? "" : "s"} linked.`,
        },
      );
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not save recipe");
    } finally {
      setSavingMode(null);
    }
  };

  if (!canRead) {
    return null;
  }

  if (recipeQuery.isLoading || stockQuery.isLoading) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#ece7e1] p-4 dark:border-white/10" aria-busy="true">
        <Skeleton className="h-5 w-40 rounded-md" />
        <Skeleton className="h-10 w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
      </div>
    );
  }

  if (recipeQuery.isError || stockQuery.isError) {
    const errMsg =
      (recipeQuery.error instanceof Error ? recipeQuery.error.message : null) ??
      (stockQuery.error instanceof Error ? stockQuery.error.message : null) ??
      "Could not load recipe ingredients.";
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-[13px]">
        <div className="flex items-start gap-2 text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p>{errMsg}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            void recipeQuery.refetch();
            void stockQuery.refetch();
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#e7e2dc] bg-white px-3 text-[12.5px] font-medium text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04]"
        >
          <RefreshCw className="size-3.5" /> Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 rounded-2xl border border-[#ece7e1] bg-white p-4 dark:border-white/10 dark:bg-white/[0.02]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
            <ChefHat className="size-4" />
          </span>
          <div>
            <p className="text-[13.5px] font-semibold leading-tight">Recipe & COGS</p>
            <p className="text-[11.5px] text-muted-foreground">
              Deducted automatically from stock on sale
            </p>
          </div>
        </div>
        {dirty && (
          <span className="rounded-full bg-[#fdf3e1] px-2.5 py-0.5 text-[11px] font-semibold text-[#a15c07] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]">
            Unsaved
          </span>
        )}
      </div>

      {/* Variant scope tabs when dish has sizes */}
      {availableVariants.length > 0 && (
        <div className="flex flex-wrap gap-1 rounded-xl bg-muted/80 p-1 text-[12px]">
          <button
            type="button"
            onClick={() => {
              setVariantKey("base");
              setDraftRows(null);
              setSyncedSig("");
              setPickerOpen(false);
            }}
            className={cn(
              "rounded-lg px-2.5 py-1.5 font-medium transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
              effectiveVariantKey === "base"
                ? "bg-background font-semibold text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Default
          </button>
          {availableVariants.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => {
                setVariantKey(v.id);
                setDraftRows(null);
                setSyncedSig("");
                setPickerOpen(false);
              }}
              className={cn(
                "rounded-lg px-2.5 py-1.5 font-medium transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                effectiveVariantKey === v.id
                  ? "bg-background font-semibold text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}

      {/* Ingredient rows */}
      {computedRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#ded8d1] px-4 py-5 text-center text-[12.5px] text-muted-foreground dark:border-white/15">
          No ingredients linked yet. Add stock items below to calculate live dish cost and enable auto-deduction.
        </div>
      ) : (
        <div className="divide-y divide-[#f0ebe6] rounded-xl border border-[#ece7e1] dark:divide-white/[0.06] dark:border-white/10">
          {computedRows.map((row) => {
            const isOut = row.stock ? row.stock.onHandBase <= 0 : false;
            return (
              <div
                key={row.stockSku}
                className={cn(
                  "grid items-center gap-2.5 px-3 py-2.5",
                  compact
                    ? "grid-cols-[minmax(0,1fr)_auto]"
                    : "sm:grid-cols-[minmax(0,1fr)_128px_88px_36px]",
                )}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-medium">
                      {row.stock?.name ?? row.stockSku}
                    </span>
                    <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                      {row.stockSku}
                    </span>
                    {isOut && (
                      <span className="rounded-full bg-[#fdeeec] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]">
                        Out
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
                    {row.stock
                      ? `${rs(row.stock.unitCost)} / ${row.stock.unit} · ${fmtQty(row.stock.onHand, row.stock.unit)} on hand`
                      : "Missing in branch stock"}
                  </p>
                </div>

                {compact ? (
                  <div className="flex items-center gap-2">
                    <div className="relative w-24">
                      <input
                        type="number"
                        min={0.001}
                        step="any"
                        disabled={!canWrite}
                        value={row.qtyText}
                        onChange={(e) => updateRowQty(row.stockSku, e.target.value)}
                        aria-label={`Quantity of ${row.stock?.name ?? row.stockSku}`}
                        className={cn(
                          "h-9 w-full rounded-lg border bg-background pr-8 pl-2.5 text-[13px] font-medium tabular-nums outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] focus:border-[#f26b2a]/50 focus:ring-2 focus:ring-[#f26b2a]/15 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                          !row.validQty ? "border-destructive" : "border-[#e7e2dc] dark:border-white/10",
                        )}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-muted-foreground">
                        {row.stock?.unit ?? ""}
                      </span>
                    </div>
                    <span className="w-16 text-right text-[12.5px] font-semibold tabular-nums">
                      {formatLineCost(row.lineCost)}
                    </span>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => removeRow(row.stockSku)}
                        aria-label={`Remove ${row.stock?.name ?? row.stockSku}`}
                        className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <input
                        type="number"
                        min={0.001}
                        step="any"
                        disabled={!canWrite}
                        value={row.qtyText}
                        onChange={(e) => updateRowQty(row.stockSku, e.target.value)}
                        aria-label={`Quantity of ${row.stock?.name ?? row.stockSku}`}
                        className={cn(
                          "h-9 w-full rounded-lg border bg-background pr-10 pl-3 text-[13.5px] font-medium tabular-nums outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] focus:border-[#f26b2a]/50 focus:ring-2 focus:ring-[#f26b2a]/15 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                          !row.validQty ? "border-destructive" : "border-[#e7e2dc] dark:border-white/10",
                        )}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11.5px] text-muted-foreground">
                        {row.stock?.unit ?? ""}
                      </span>
                    </div>
                    <span className="text-right text-[13px] font-semibold tabular-nums">
                      {formatLineCost(row.lineCost)}
                    </span>
                    {canWrite ? (
                      <button
                        type="button"
                        onClick={() => removeRow(row.stockSku)}
                        aria-label={`Remove ${row.stock?.name ?? row.stockSku}`}
                        className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : (
                      <span />
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add ingredient picker */}
      {canWrite && (
        <div className="space-y-2">
          {!pickerOpen ? (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e2dc] bg-white px-3.5 text-[12.5px] font-medium text-foreground transition-[transform,background-color,border-color] duration-150 ease-[var(--ease-out)] hover:border-[#d6cfc7] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04]"
            >
              <Plus className="size-3.5" /> Add ingredient
            </button>
          ) : (
            <div className="rounded-xl border border-[#e7e2dc] bg-[#faf8f6] p-2.5 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setPickerOpen(false);
                      setPickerQuery("");
                    }
                  }}
                  placeholder="Search stock item or SKU…"
                  aria-label="Search ingredients to add"
                  className="h-9 w-full rounded-lg border border-[#e7e2dc] bg-background pr-8 pl-8 text-[13px] outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] focus:border-[#f26b2a]/50 focus:ring-2 focus:ring-[#f26b2a]/15 dark:border-white/10"
                />
                <button
                  type="button"
                  onClick={() => {
                    setPickerOpen(false);
                    setPickerQuery("");
                  }}
                  aria-label="Close ingredient picker"
                  className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-[#ece7e1] bg-background dark:border-white/10">
                {pickerOptions.length === 0 ? (
                  <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">
                    {(stockQuery.data?.items ?? []).length === 0
                      ? "No stock items exist yet. Add items in Stock first."
                      : "No matching ingredients left to add."}
                  </p>
                ) : (
                  pickerOptions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => addIngredient(s.sku)}
                      className="flex w-full items-center justify-between gap-2 border-b border-[#f0ebe6] px-3 py-2 text-left text-[12.5px] transition-[background-color] duration-150 ease-[var(--ease-out)] last:border-b-0 hover:bg-muted/60 dark:border-white/[0.06]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{s.name}</span>
                        <span className="block font-mono text-[11px] text-muted-foreground">
                          {s.sku} · {fmtQty(s.onHand, s.unit)}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">
                        {rs(s.unitCost)} / {s.unit}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Totals & live margin */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/55 px-3.5 py-3">
        <div>
          <p className="text-[11.5px] font-medium text-muted-foreground">Total recipe COGS</p>
          <p className="text-[18px] font-semibold tracking-tight tabular-nums">{rs(totalCost)}</p>
          {currentCost !== undefined && currentCost !== totalCost && computedRows.length > 0 && (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              Dish cost is currently {rs(currentCost)}
            </p>
          )}
        </div>
        <div className="text-right">
          <p className="text-[11.5px] font-medium text-muted-foreground">Live margin</p>
          <p
            className={cn(
              "text-[18px] font-semibold tabular-nums",
              marginPct === null
                ? "text-muted-foreground"
                : marginPct < 50
                  ? "text-destructive"
                  : marginPct < 60
                    ? "text-warning-foreground"
                    : "text-success",
            )}
          >
            {marginPct === null ? "—" : `${Math.round(marginPct)}%`}
          </p>
          {effectivePrice > 0 && (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              on {rs(effectivePrice)}
            </p>
          )}
        </div>
      </div>

      {hasInvalidQty && (
        <p className="text-[12px] text-destructive">
          Every ingredient quantity must be greater than zero.
        </p>
      )}

      {canWrite && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={!dirty || hasInvalidQty || savingMode !== null}
            onClick={() => void saveRecipe(false)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e2dc] bg-white px-4 text-[12.5px] font-semibold text-foreground transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
          >
            <Check className="size-3.5" />
            {savingMode === "save" ? "Saving…" : "Save recipe"}
          </button>
          <button
            type="button"
            disabled={hasInvalidQty || savingMode !== null || computedRows.length === 0}
            onClick={() => void saveRecipe(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#ea580c] px-4 text-[12.5px] font-semibold text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
          >
            {savingMode === "apply" ? "Applying…" : "Apply to dish cost"}
          </button>
        </div>
      )}
    </div>
  );
}
