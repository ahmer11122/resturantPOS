"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Download,
  Lock,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { OUTLINE, PRIMARY } from "@/components/expenses/expense-bits";
import { ScreenHeading } from "@/components/screen-heading";
import {
  STAT_BODY,
  STAT_CARD,
  STAT_FOOT,
  STAT_GRID,
  STAT_LABEL,
  STAT_TONE,
  STAT_VALUE,
} from "@/components/stat-card-style";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError, apiGet, apiPost } from "@/lib/api-client";
import { rs } from "@/lib/format";
import { newId } from "@/lib/id";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { useSession } from "@/lib/session";
import { fmtQty } from "@/lib/stock-data";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { FIELD, Suffix } from "./add-stock-dialog";

type AdjKind = "waste" | "count_adjust" | "return_to_stock" | "purchase";

interface AdjustmentRow {
  id: string;
  stockItemId: string;
  sku: string;
  stockName: string;
  unit: string;
  baseScale: number;
  kind: AdjKind;
  qtyDeltaBase: number;
  qtyDelta: number;
  unitCost: number;
  valueImpact: number;
  refType: string | null;
  refId: string | null;
  reason: string;
  actorId: string | null;
  actorName: string | null;
  createdAt: number;
  businessDate: string;
}

interface AdjustmentsResponse {
  rows: AdjustmentRow[];
  summary: {
    totalWasteValue: number;
    totalCountVarianceValue: number;
    totalReturnValue: number;
    totalPurchaseValue: number;
    wasteCount: number;
    countAdjustCount: number;
    returnCount: number;
    purchaseCount: number;
  };
  wasteNeedsReason: boolean;
}

interface StockBoardItemLite {
  id: string;
  sku: string;
  name: string;
  unit: string;
  unitCost: number;
  onHand: number;
}

interface StockBoardLite {
  items: StockBoardItemLite[];
}

const KIND_META: Record<AdjKind, { label: string; chip: string }> = {
  waste: {
    label: "Waste",
    chip: "bg-[#fdeeec] text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]",
  },
  count_adjust: {
    label: "Count adjust",
    chip: "bg-[#fdf3e1] text-[#a15c07] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]",
  },
  return_to_stock: {
    label: "Return",
    chip: "bg-[#eef2f8] text-[#3f5f8f] dark:bg-[#60a5fa]/12 dark:text-[#93c5fd]",
  },
  purchase: {
    label: "Purchase",
    chip: "bg-[#ecf6ef] text-[#2f7a4b] dark:bg-[#22c55e]/12 dark:text-[#86efac]",
  },
};

function fmtDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function fmtSignedQty(delta: number, unit: string): string {
  const sign = delta > 0 ? "+" : delta < 0 ? "-" : "";
  return `${sign}${fmtQty(Math.abs(delta), unit)}`;
}

function fmtSignedRs(val: number): string {
  if (val === 0) return "Rs 0";
  return `${val > 0 ? "+" : "-"}${rs(Math.abs(val))}`;
}

export function AdjustmentsScreen() {
  const { branch } = useDashboard();
  return <AdjustmentsBody key={branch.id} />;
}

function AdjustmentsBody() {
  const { branch } = useDashboard();
  const session = useSession();
  const queryClient = useQueryClient();

  const canRead = Boolean(
    session &&
      !session.locked &&
      (session.perms?.includes("menu") || session.perms?.includes("reports")),
  );
  const canWrite = Boolean(session && !session.locked && session.perms?.includes("menu"));

  const [kind, setKind] = useState<AdjKind | "all">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);

  const searchParams = useMemo(() => {
    const sp = new URLSearchParams();
    if (from) sp.set("from", from);
    if (to) sp.set("to", to);
    if (kind !== "all") sp.set("kind", kind);
    if (query.trim()) sp.set("q", query.trim());
    return sp.toString();
  }, [from, to, kind, query]);

  const adjQuery = useQuery({
    queryKey: ["stock-adjustments", session?.branchId ?? "default", searchParams],
    queryFn: () =>
      apiGet<AdjustmentsResponse>(
        `/api/stock/adjustments${searchParams ? `?${searchParams}` : ""}`,
      ),
    enabled: canRead,
    staleTime: 10_000,
    retry: (failureCount, err) =>
      !(err instanceof ApiClientError && (err.status === 401 || err.status === 403)) &&
      failureCount < 2,
  });

  const stockQuery = useQuery({
    queryKey: ["stock", session?.branchId ?? "default"],
    queryFn: () => apiGet<StockBoardLite>("/api/stock"),
    enabled: canRead,
    staleTime: 15_000,
  });

  const isForbidden = Boolean(
    (session && !session.locked && !canRead) ||
      (adjQuery.error instanceof ApiClientError && adjQuery.error.status === 403),
  );

  const hasFilters = kind !== "all" || from !== "" || to !== "" || query.trim() !== "";
  const clearFilters = () => {
    setKind("all");
    setFrom("");
    setTo("");
    setQuery("");
  };

  const rows = adjQuery.data?.rows ?? [];
  const summary = adjQuery.data?.summary ?? {
    totalWasteValue: 0,
    totalCountVarianceValue: 0,
    totalReturnValue: 0,
    totalPurchaseValue: 0,
    wasteCount: 0,
    countAdjustCount: 0,
    returnCount: 0,
    purchaseCount: 0,
  };
  const wasteNeedsReason = adjQuery.data?.wasteNeedsReason ?? true;

  const exportCsv = () => {
    const head = [
      "Date & Time",
      "Business Date",
      "Type",
      "SKU",
      "Ingredient",
      "Qty Delta",
      "Unit",
      "Unit Cost (Rs)",
      "Value Impact (Rs)",
      "Reason",
      "Recorded By",
    ];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = rows.map((r) =>
      [
        fmtDateTime(r.createdAt),
        r.businessDate,
        KIND_META[r.kind].label,
        r.sku,
        r.stockName,
        String(r.qtyDelta),
        r.unit,
        String(r.unitCost),
        String(r.valueImpact),
        r.reason,
        r.actorName ?? "",
      ]
        .map(esc)
        .join(","),
    );
    const url = URL.createObjectURL(
      new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `stock-adjustments-${branch.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Adjustments CSV downloaded", {
      description: `${rows.length} movement${rows.length === 1 ? "" : "s"} exported.`,
    });
  };

  if (isForbidden) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            trail={[
              { label: "Inventory" },
              { label: "Stock", href: "/stock" },
              { label: "Adjustments" },
            ]}
            title="Stock adjustments"
            description={`${branch.name} · Waste, count variances, returns & receipts`}
          />
          <div className="mt-6 grid place-items-center gap-3 rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Lock className="size-5" />
            </span>
            <h2 className="text-[16px] font-semibold">
              You don&apos;t have permission to view stock adjustments
            </h2>
            <p className="max-w-sm text-[13.5px] text-muted-foreground">
              Ask a manager if you need access to inventory and waste records.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={[
              { label: "Inventory" },
              { label: "Stock", href: "/stock" },
              { label: "Adjustments" },
            ]}
            title="Stock adjustments"
            description={`${branch.name} · Waste, count variances, returns & receipts`}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/stock"
              className={cn(
                OUTLINE,
                "transition-[transform,background-color,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
              )}
            >
              <ArrowLeft className="size-4" /> Stock
            </Link>
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={exportCsv}
              className={cn(
                OUTLINE,
                "transition-[transform,background-color,border-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
              )}
            >
              <Download className="size-4" /> Export CSV
            </button>
            <button
              type="button"
              disabled={!canWrite || (stockQuery.data?.items ?? []).length === 0}
              onClick={() => setDialogOpen(true)}
              className={cn(
                PRIMARY,
                "shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
              )}
            >
              <Plus className="size-4" /> Record adjustment
            </button>
          </div>
        </div>

        {adjQuery.isError ? (
          <div className="mt-6 grid place-items-center gap-3 rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-12 place-items-center rounded-2xl bg-destructive/10 text-destructive">
              <AlertCircle className="size-6" />
            </span>
            <div className="space-y-1">
              <h2 className="text-[16px] font-semibold">Unable to load stock adjustments</h2>
              <p className="max-w-sm text-[13.5px] text-muted-foreground">
                {adjQuery.error instanceof Error
                  ? adjQuery.error.message
                  : "Check the POS server connection and try again."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void adjQuery.refetch()}
              className={cn(
                OUTLINE,
                "mt-1 transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
              )}
            >
              <RefreshCw className="size-4" /> Retry
            </button>
          </div>
        ) : adjQuery.isLoading ? (
          <div className="mt-4 space-y-6" aria-busy="true" aria-label="Loading stock adjustments">
            <div className={STAT_GRID}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[140px] rounded-[23px]" />
              ))}
            </div>
            <Skeleton className="h-11 w-full rounded-full" />
            <Skeleton className="h-[400px] w-full rounded-[22px]" />
          </div>
        ) : (
          <>
            {/* Summary cards */}
            <div className={cn(STAT_GRID, "mt-4")}>
              <div className={STAT_CARD}>
                <div className={STAT_BODY}>
                  <p className={cn(STAT_VALUE, "text-[30px] leading-[34px]")}>
                    {rs(summary.totalWasteValue)}
                  </p>
                  <p className={STAT_LABEL}>Total waste value</p>
                  <p className={cn(STAT_FOOT, summary.wasteCount > 0 ? STAT_TONE.bad : "text-muted-foreground")}>
                    {summary.wasteCount} entr{summary.wasteCount === 1 ? "y" : "ies"}
                  </p>
                </div>
              </div>
              <div className={STAT_CARD}>
                <div className={STAT_BODY}>
                  <p className={cn(STAT_VALUE, "text-[30px] leading-[34px]")}>
                    {fmtSignedRs(summary.totalCountVarianceValue)}
                  </p>
                  <p className={STAT_LABEL}>Count variance value</p>
                  <p
                    className={cn(
                      STAT_FOOT,
                      summary.totalCountVarianceValue < 0
                        ? STAT_TONE.warn
                        : summary.totalCountVarianceValue > 0
                          ? STAT_TONE.good
                          : "text-muted-foreground",
                    )}
                  >
                    {summary.countAdjustCount} stock count{summary.countAdjustCount === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
              <div className={STAT_CARD}>
                <div className={STAT_BODY}>
                  <p className={cn(STAT_VALUE, "text-[30px] leading-[34px]")}>
                    {rs(summary.totalReturnValue)}
                  </p>
                  <p className={STAT_LABEL}>Returns to stock</p>
                  <p className={cn(STAT_FOOT, "text-muted-foreground")}>
                    {summary.returnCount} return{summary.returnCount === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
              <div className={STAT_CARD}>
                <div className={STAT_BODY}>
                  <p className={cn(STAT_VALUE, "text-[30px] leading-[34px]")}>
                    {rs(summary.totalPurchaseValue)}
                  </p>
                  <p className={STAT_LABEL}>Receipts & purchases</p>
                  <p className={cn(STAT_FOOT, STAT_TONE.good)}>
                    {summary.purchaseCount} receipt{summary.purchaseCount === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
            </div>

            {/* Filter bar */}
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <label className="relative block w-full sm:min-w-[240px] sm:flex-1">
                <Search className={SEARCH_FIELD_ICON} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search ingredient, SKU, reason or staff"
                  aria-label="Search stock adjustments"
                  className={`${SEARCH_FIELD} h-11 pr-10`}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                    className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </label>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as AdjKind | "all")}
                aria-label="Filter by movement type"
                className="h-11 rounded-full border border-[#ece8e4] bg-white px-4 text-[13.5px] font-medium outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] focus:border-[#f26b2a]/45 focus:ring-3 focus:ring-[#f26b2a]/15 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <option value="all">All types</option>
                <option value="waste">Waste</option>
                <option value="count_adjust">Count adjust</option>
                <option value="return_to_stock">Return to stock</option>
                <option value="purchase">Purchase / Receipt</option>
              </select>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  aria-label="From date"
                  className="h-11 rounded-full border border-[#ece8e4] bg-white px-3.5 text-[13px] tabular-nums outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] focus:border-[#f26b2a]/45 focus:ring-3 focus:ring-[#f26b2a]/15 dark:border-white/10 dark:bg-white/[0.04]"
                />
                <span className="text-[12.5px] text-muted-foreground">to</span>
                <input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  aria-label="To date"
                  className="h-11 rounded-full border border-[#ece8e4] bg-white px-3.5 text-[13px] tabular-nums outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] focus:border-[#f26b2a]/45 focus:ring-3 focus:ring-[#f26b2a]/15 dark:border-white/10 dark:bg-white/[0.04]"
                />
              </div>
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className={cn(
                    OUTLINE,
                    "h-11 px-3.5 text-[13px] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                  )}
                >
                  <X className="size-3.5" /> Clear
                </button>
              )}
            </div>

            {/* Table */}
            <div className="mt-4 overflow-hidden rounded-[22px] bg-white ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]">
              <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <table className="data-table w-full min-w-[880px]">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Ingredient</th>
                      <th>Qty delta</th>
                      <th>Unit cost</th>
                      <th>Value impact</th>
                      <th>Reason</th>
                      <th>Recorded by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="[&>td]:py-4">
                        <td className="whitespace-nowrap text-[12.5px] text-muted-foreground tabular-nums">
                          {fmtDateTime(r.createdAt)}
                        </td>
                        <td>
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full px-2.5 py-1 text-[11.5px] font-semibold whitespace-nowrap",
                              KIND_META[r.kind].chip,
                            )}
                          >
                            {KIND_META[r.kind].label}
                          </span>
                        </td>
                        <td className="text-left">
                          <p className="font-medium">{r.stockName}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">{r.sku}</p>
                        </td>
                        <td
                          className={cn(
                            "text-center font-semibold whitespace-nowrap tabular-nums",
                            r.qtyDeltaBase < 0
                              ? "text-[#b42318] dark:text-[#fca5a5]"
                              : "text-[#2f7a4b] dark:text-[#86efac]",
                          )}
                        >
                          {fmtSignedQty(r.qtyDelta, r.unit)}
                        </td>
                        <td className="text-center whitespace-nowrap tabular-nums text-muted-foreground">
                          {rs(r.unitCost)} / {r.unit}
                        </td>
                        <td className="text-center font-semibold whitespace-nowrap tabular-nums">
                          {fmtSignedRs(r.valueImpact)}
                        </td>
                        <td className="max-w-[240px] truncate text-[13px] text-[#57534e] dark:text-white/70">
                          {r.reason || "—"}
                        </td>
                        <td className="whitespace-nowrap text-[13px] text-muted-foreground">
                          {r.actorName ?? "—"}
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-16 text-center text-[13.5px] text-muted-foreground">
                          {hasFilters ? (
                            <>
                              No adjustments match your filters.{" "}
                              <button
                                type="button"
                                onClick={clearFilters}
                                className="font-medium text-[#c2410c] hover:underline dark:text-[#fdba74]"
                              >
                                Clear filters
                              </button>
                            </>
                          ) : (
                            <>
                              No stock adjustments recorded yet.{" "}
                              {canWrite && (stockQuery.data?.items ?? []).length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setDialogOpen(true)}
                                  className="font-medium text-[#c2410c] hover:underline dark:text-[#fdba74]"
                                >
                                  Record your first adjustment
                                </button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {dialogOpen && (
        <RecordAdjustmentDialog
          items={stockQuery.data?.items ?? []}
          wasteNeedsReason={wasteNeedsReason}
          onClose={() => setDialogOpen(false)}
          onSaved={() => {
            setDialogOpen(false);
            void queryClient.invalidateQueries({ queryKey: ["stock-adjustments"] });
            void queryClient.invalidateQueries({ queryKey: ["stock"] });
            void queryClient.invalidateQueries({ queryKey: ["menu"] });
          }}
        />
      )}
    </div>
  );
}

function RecordAdjustmentDialog({
  items,
  wasteNeedsReason,
  onClose,
  onSaved,
}: {
  items: StockBoardItemLite[];
  wasteNeedsReason: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [stockItemId, setStockItemId] = useState(items[0]?.id ?? "");
  const [kind, setKind] = useState<"waste" | "count_adjust" | "return_to_stock">("waste");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const selected = items.find((i) => i.id === stockItemId) ?? items[0];
  const num = Number(amount);
  const hasValidNum =
    amount.trim() !== "" &&
    Number.isFinite(num) &&
    (kind === "count_adjust" ? num >= 0 : num > 0);
  const needsReason = kind === "waste" && wasteNeedsReason;
  const valid = Boolean(selected) && hasValidNum && (!needsReason || reason.trim().length > 0);

  const deltaPreview = useMemo(() => {
    if (!selected || !hasValidNum) return null;
    if (kind === "waste") return -num;
    if (kind === "return_to_stock") return num;
    return num - selected.onHand;
  }, [selected, hasValidNum, kind, num]);

  const submit = async () => {
    if (!selected || !valid || busy) return;
    setBusy(true);
    try {
      const payload =
        kind === "count_adjust"
          ? {
              kind,
              countedOnHand: num,
              reason: reason.trim() || "Physical stock count",
            }
          : {
              kind,
              qty: num,
              reason: reason.trim(),
            };
      const res = await apiPost<{
        item: { name: string; onHand: number; unit: string };
        auto86MenuItemIds?: string[];
      }>(`/api/stock/${encodeURIComponent(selected.id)}/adjust`, payload, {
        idempotencyKey: newId(),
      });
      const soldOutNote =
        res.auto86MenuItemIds && res.auto86MenuItemIds.length > 0
          ? ` · Auto-86 marked ${res.auto86MenuItemIds.length} dish${res.auto86MenuItemIds.length === 1 ? "" : "es"} sold out.`
          : "";
      toast.success(`${res.item.name} adjusted`, {
        description: `Now ${fmtQty(res.item.onHand, res.item.unit)} on hand${soldOutNote}`,
      });
      onSaved();
    } catch (err) {
      toast.error(
        err instanceof ApiClientError ? err.message : "Could not record stock adjustment",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="w-full max-w-[480px] rounded-[24px] p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <DialogTitle className="text-[18px] font-semibold">Record stock adjustment</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px]">
              Log waste, reconcile a physical shelf count, or return unused stock.
            </DialogDescription>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-8 place-items-center rounded-full text-muted-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-muted p-1 text-[13px]">
          {(
            [
              ["waste", "Waste"],
              ["count_adjust", "Stock count"],
              ["return_to_stock", "Return"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKind(id)}
              className={cn(
                "rounded-lg py-2 font-medium transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                kind === id
                  ? "bg-background font-semibold text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor="adj-item" className="mb-1.5 block text-[12.5px] font-medium text-muted-foreground">
              Ingredient
            </label>
            <select
              id="adj-item"
              value={stockItemId}
              onChange={(e) => setStockItemId(e.target.value)}
              className={cn(FIELD, "text-[13.5px]")}
            >
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.sku}) — {fmtQty(item.onHand, item.unit)} on hand
                </option>
              ))}
            </select>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium text-muted-foreground">
              {kind === "count_adjust"
                ? `Actual counted shelf quantity (${selected?.unit ?? ""})`
                : `Quantity (${selected?.unit ?? ""})`}
            </p>
            <Suffix unit={selected?.unit ?? ""}>
              <input
                type="number"
                min={0}
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={kind === "count_adjust" && selected ? String(selected.onHand) : "0"}
                className={cn(FIELD, "pr-14 tabular-nums")}
              />
            </Suffix>
            {selected && deltaPreview !== null && (
              <p className="mt-1.5 text-[12px] text-muted-foreground tabular-nums">
                Change:{" "}
                <b
                  className={cn(
                    "font-semibold",
                    deltaPreview < 0
                      ? "text-[#b42318] dark:text-[#fca5a5]"
                      : deltaPreview > 0
                        ? "text-[#2f7a4b] dark:text-[#86efac]"
                        : "text-foreground",
                  )}
                >
                  {fmtSignedQty(deltaPreview, selected.unit)}
                </b>{" "}
                · Impact: <b className="font-semibold text-foreground">{fmtSignedRs(Math.round(deltaPreview * selected.unitCost))}</b>
              </p>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium text-muted-foreground">
              Reason {needsReason ? "(required)" : "(optional)"}
            </p>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                kind === "waste"
                  ? "e.g. Spoiled, dropped, burnt"
                  : kind === "return_to_stock"
                    ? "e.g. Unused portion returned to cold room"
                    : "e.g. End-of-day physical count"
              }
              className={FIELD}
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className={cn(
              OUTLINE,
              "transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
            )}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid || busy}
            onClick={() => void submit()}
            className={cn(
              PRIMARY,
              "shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
            )}
          >
            <Check className="size-4" /> {busy ? "Saving…" : "Save adjustment"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
