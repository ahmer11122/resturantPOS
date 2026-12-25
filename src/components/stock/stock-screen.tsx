"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Lock,
  MoreHorizontal,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { OUTLINE, PRIMARY } from "@/components/expenses/expense-bits";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { STAT_GRID } from "@/components/stat-card-style";
import { useStockQuery, type LiveStockItem, type ServerPurchaseOrderDto } from "@/hooks/use-stock-query";
import { ApiClientError, apiPost } from "@/lib/api-client";
import { rs } from "@/lib/format";
import { newId } from "@/lib/id";
import {
  CATEGORIES,
  LOCS,
  type ItemEdit,
  type CustomSupplier,
  STATUS_TONE,
  fmtQty,
  type NewStockItem,
  type Status,
} from "@/lib/stock-data";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ParBar, StatusChip } from "./stock-bits";
import { StockStatCards } from "./stock-stat-cards";
import { SmartReorderStrip } from "./smart-reorder-strip";
import { AddStockDialog, FIELD, Suffix, type CustomUnit } from "./add-stock-dialog";
import { EditStockDialog } from "./edit-stock-dialog";
import { ItemDetailSheet } from "./item-detail-sheet";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

const STATUS_OPTIONS: [Status | "all", string][] = [
  ["all", "All statuses"],
  ["out", "Out of stock"],
  ["expired", "Expired"],
  ["low", "Low"],
  ["ok", "Good"],
  ["over", "Overstock"],
];
type SortKey = "sku" | "name" | "cost" | "loc" | "on" | "exp" | "status" | "value";
type Sort = { key: SortKey; dir: 1 | -1 } | null;
const RANK = { out: 0, expired: 1, low: 2, ok: 3, over: 4 } as const;

const fmtDate = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });

/**
 * Stock: scaled-integer SQLite inventory backed by TanStack Query, with waste/return/count
 * adjustments, supplier purchase orders, and ledger balance reconciliation.
 */
export function StockScreen() {
  const { branch } = useDashboard();
  return <StockBody key={branch.id} />;
}

function StockBody() {
  const { branch, now } = useDashboard();
  const queryClient = useQueryClient();
  const stockApi = useStockQuery();

  const [customCats, setCustomCats] = useState<string[]>([]);
  const [customUnits, setCustomUnits] = useState<CustomUnit[]>([]);
  const [customLocs, setCustomLocs] = useState<string[]>([]);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<LiveStockItem | null>(null);
  const [adjusting, setAdjusting] = useState<LiveStockItem | null>(null);
  const [poOpen, setPoOpen] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [receiveId, setReceiveId] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<LiveStockItem | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  const areas = useMemo(() => {
    const base = [...LOCS, ...customLocs];
    for (const item of stockApi.items) {
      if (item.loc && !base.includes(item.loc)) base.push(item.loc);
    }
    return base;
  }, [customLocs, stockApi.items]);

  const allSuppliers = stockApi.suppliers;

  const clearFilters = () => {
    setQuery("");
    setStatus("all");
    setCat("all");
    setArea("all");
    setSupplier("all");
  };

  const pin = (id: string) => {
    setRecent((r) => [id, ...r.filter((x) => x !== id)]);
    clearFilters();
    document.querySelector("[data-stock-scroll]")?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const stock = stockApi.items;
  const issuedCount = useMemo(() => {
    let maxNum = stock.length;
    for (const s of stock) {
      const m = /^STK-(\d+)$/i.exec(s.sku ?? "");
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return maxNum;
  }, [stock]);

  const [status, setStatus] = useState<Status | "all">("all");
  const [cat, setCat] = useState("all");
  const [area, setArea] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [sort, setSort] = useState<Sort>(null);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el?.closest("[role=dialog]")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const q = query.trim().toLowerCase();
  const pool = stock.filter(
    (s) =>
      recent.includes(s.id) ||
      ((!q || s.name.toLowerCase().includes(q) || s.supplier.toLowerCase().includes(q) || (s.sku ?? "").toLowerCase().includes(q)) &&
        (status === "all" || s.status === status) &&
        (cat === "all" || s.category === cat) &&
        (area === "all" || s.loc === area) &&
        (supplier === "all" || s.supplierId === supplier)),
  );

  const sortVal = (s: LiveStockItem, k: SortKey): string | number =>
    k === "sku"
      ? (s.sku ?? "")
      : k === "name"
        ? s.name.toLowerCase()
        : k === "cost"
          ? s.cost
          : k === "loc"
            ? s.loc.toLowerCase()
            : k === "on"
              ? s.par
                ? s.on / s.par
                : 0
              : k === "exp"
                ? (s.exp ?? 9999)
                : k === "status"
                  ? RANK[s.status]
                  : s.value;
  const pinned = (s: LiveStockItem) => (recent.includes(s.id) ? recent.indexOf(s.id) : 99);
  const rows = [...pool].sort((a, b) => {
    if (pinned(a) !== pinned(b)) return pinned(a) - pinned(b);
    if (sort) {
      const x = sortVal(a, sort.key);
      const y = sortVal(b, sort.key);
      const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      if (c) return c * sort.dir;
    }
    return RANK[a.status] - RANK[b.status] || (a.days ?? Infinity) - (b.days ?? Infinity) || a.name.localeCompare(b.name);
  });
  const toggleSort = (key: SortKey) => setSort((p) => (p?.key !== key ? { key, dir: 1 } : p.dir === 1 ? { key, dir: -1 } : null));

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const cur = Math.min(page, pages);
  const pageRows = rows.slice((cur - 1) * pageSize, cur * pageSize);
  const listKey = `${status}|${cat}|${area}|${supplier}|${sort?.key}${sort?.dir}|${query}|${pageSize}|${recent.join(",")}`;
  const [seenKey, setSeenKey] = useState(listKey);
  if (seenKey !== listKey) {
    setSeenKey(listKey);
    setPage(1);
  }

  const addSupplier = async (n: { name: string; phone: string; every: number }): Promise<CustomSupplier> => {
    try {
      const createdSup = await stockApi.createSupplier({
        name: n.name,
        phone: n.phone,
        deliveryEveryDays: n.every,
      });
      toast.success(`Supplier "${createdSup.name}" added`);
      return {
        id: createdSup.id,
        name: createdSup.name,
        phone: createdSup.phone,
        every: createdSup.deliveryEveryDays,
      };
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not add supplier");
      throw err;
    }
  };

  const createItem = async (n: NewStockItem) => {
    try {
      const createdItem = await stockApi.createItem({
        name: n.name,
        category: n.category,
        unit: n.unit,
        location: n.loc,
        supplierId: n.supplierId || null,
        unitCost: Math.round(n.packCost),
        openingQty: n.opening,
        parLevel: n.max,
        minLevel: n.min,
        maxLevel: n.max,
        reorderQty: n.reorder,
        shelfDays: n.track ? n.shelfDays : 0,
        perishable: n.track,
        track: true,
      });
      pin(createdItem.id);
      toast.success(`${createdItem.name} added to stock`, {
        description: `${createdItem.sku} · ${fmtQty(createdItem.onHand, createdItem.unit)} in ${createdItem.location}.`,
      });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not add stock item");
      throw err;
    }
  };

  const addStock = async (id: string, qty: number, note?: string) => {
    try {
      const res = await stockApi.adjustItem(id, {
        kind: "purchase",
        qty,
        reason: note || "Manual stock receipt",
      });
      pin(res.item.id);
      toast.success(`${fmtQty(qty, res.item.unit)} of ${res.item.name} received`, {
        description: `Now ${fmtQty(res.item.onHand, res.item.unit)} on hand.`,
      });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not receive stock");
      throw err;
    }
  };

  const saveEdit = async (id: string, e: ItemEdit) => {
    try {
      const updated = await stockApi.updateItem(id, {
        name: e.name,
        unit: e.unit,
        category: e.category,
        location: e.loc,
        supplierId: e.supplierId || null,
        unitCost: Math.round(e.cost),
        parLevel: e.par,
        minLevel: e.min,
        reorderQty: e.reorder,
        perishable: e.perishable,
        track: true,
        shelfDays: e.track ? e.shelfDays : 0,
        expiresInDays: e.track ? e.shelfDays : null,
      });
      toast.success(`${updated.name} updated`, { description: "Changes saved to SQLite." });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not update stock item");
      throw err;
    }
  };

  const removeItem = (s: LiveStockItem) => {
    void stockApi
      .deleteItem(s.id)
      .then(() => {
        setRecent((r) => r.filter((x) => x !== s.id));
        toast.success(`${s.name} deleted`, { description: `${s.sku} was removed from stock.` });
      })
      .catch((err) => {
        toast.error(err instanceof ApiClientError ? err.message : "Could not delete stock item");
      });
  };

  const handleReconcile = async () => {
    setReconciling(true);
    try {
      const report = await stockApi.runReconcile(false);
      if (report.ok) {
        toast.success(`Ledger reconciled (${report.checkedCount} items)`, {
          description: "Every on-hand balance matches SUM(stock_movements) exactly.",
        });
      } else {
        toast.error(`Found ${report.mismatches.length} ledger mismatch${report.mismatches.length === 1 ? "" : "es"}`, {
          description: report.mismatches.map((m) => `${m.sku} (${m.driftBase > 0 ? "+" : ""}${m.driftBase} base)`).join(", "),
          action: stockApi.canWrite
            ? {
                label: "Repair from ledger",
                onClick: () => {
                  void stockApi
                    .runReconcile(true)
                    .then((fixed) => {
                      toast.success(`Repaired ${fixed.repairedCount} item${fixed.repairedCount === 1 ? "" : "s"} from ledger`);
                    })
                    .catch((err) => {
                      toast.error(err instanceof ApiClientError ? err.message : "Repair failed");
                    });
                },
              }
            : undefined,
        });
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not run reconciliation");
    } finally {
      setReconciling(false);
    }
  };

  const exportCsv = () => {
    const head = ["SKU", "Ingredient", "Area", "Supplier", "On hand", "Par", "Unit", "Lasts (days)", "Supplier cycle", "Variance %", "Value (Rs)", "Status", "Suggested order"];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = rows.map((s) =>
      [
        s.sku ?? "",
        s.name,
        s.loc,
        s.supplier,
        String(s.on),
        String(s.par),
        s.unit,
        s.days !== null ? s.days.toFixed(1) : "—",
        s.deliveryEveryDays !== null ? `Every ${s.deliveryEveryDays}d` : "—",
        s.varPct !== null ? s.varPct.toFixed(1) : "—",
        String(Math.round(s.value)),
        STATUS_TONE[s.status].label,
        s.orderQty ? String(s.orderQty) : "",
      ]
        .map(esc)
        .join(","),
    );
    const url = URL.createObjectURL(new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `stock-${branch.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Stock list downloaded", { description: `${rows.length} ingredients · ${rs(rows.reduce((t, s) => t + s.value, 0))} on hand.` });
  };

  const openPoCount = stockApi.purchaseOrders.filter((p) => {
    const st = p.status as string;
    return st !== "received" && st !== "cancelled";
  }).length;

  if (!stockApi.isLive) {
    return (
      <div data-stock-scroll className="h-[calc(100dvh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100dvh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <ScreenHeading
              trail={[{ label: "Inventory" }, { label: "Stock" }]}
              title="Stock"
              description={`${branch.name}${now ? ` · ${fmtDate(now)}` : ""}`}
            />
          </div>

          {stockApi.isForbidden ? (
            <div className="mt-6 grid place-items-center gap-3 rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]">
              <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                <Lock className="size-5" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[16px] font-semibold">You don&apos;t have permission to view stock</h2>
                <p className="max-w-sm text-[13.5px] text-muted-foreground">
                  Ask a manager if you need access to inventory and purchase orders.
                </p>
              </div>
            </div>
          ) : stockApi.isError ? (
            <div className="mt-6 grid place-items-center gap-3 rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]">
              <span className="grid size-12 place-items-center rounded-2xl bg-destructive/10 text-destructive">
                <AlertCircle className="size-6" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[16px] font-semibold">Unable to load stock</h2>
                <p className="max-w-sm text-[13.5px] text-muted-foreground">
                  {stockApi.error?.message || "Check the POS server connection and try again."}
                </p>
              </div>
              <button
                type="button"
                onClick={stockApi.refetch}
                className={cn(OUTLINE, "mt-1 transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
              >
                <RefreshCw className="size-4" /> Retry
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-6" aria-busy="true" aria-label="Loading stock">
              <div className={STAT_GRID}>
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-[140px] rounded-[23px]" />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Skeleton className="h-11 w-full rounded-full sm:min-w-[260px] sm:flex-1" />
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-11 w-32 rounded-full" />
                ))}
              </div>
              <Skeleton className="h-[460px] w-full rounded-[22px]" />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div data-stock-scroll className="h-[calc(100dvh-4rem)] min-h-0 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom))] md:h-[calc(100dvh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        {/* header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={[{ label: "Inventory" }, { label: "Stock" }]}
            title="Stock"
            description={`${branch.name}${now ? ` · ${fmtDate(now)}` : ""}`}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/stock/adjustments"
              className={cn(
                OUTLINE,
                "transition-[transform,background-color,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
              )}
            >
              <Scale className="size-4" /> Adjustments
            </Link>
            <button type="button" disabled={reconciling} onClick={() => void handleReconcile()} className={OUTLINE}>
              <CheckCircle2 className="size-4" /> Reconcile
            </button>
            <button type="button" onClick={() => setPoOpen(true)} className={OUTLINE}>
              <ClipboardList className="size-4" /> Purchase orders{openPoCount > 0 ? ` (${openPoCount})` : ""}
            </button>
            <button type="button" onClick={exportCsv} className={OUTLINE}>
              <Download className="size-4" /> Export
            </button>
            <button type="button" onClick={() => (setReceiveId(undefined), setAdding(true))} className={cn(PRIMARY, "shadow-none")}>
              <Plus className="size-4" /> Add stock
            </button>
          </div>
        </div>

        {/* summary cards */}
        <StockStatCards stock={stock} lowStockPct={stockApi.lowStockPct} className="mt-4" />

        {/* smart reorder & 1-tap draft PO approval */}
        <SmartReorderStrip canWrite={stockApi.canWrite} className="mt-4" />

        {/* search and filters */}
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <label className="relative block w-full sm:min-w-[260px] sm:flex-1">
            <Search className={`${SEARCH_FIELD_ICON}`} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
              placeholder="Search item, SKU or supplier"
              aria-label="Search stock"
              className={`${SEARCH_FIELD} h-11 pr-11`}
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="size-4" />
              </button>
            )}
          </label>
          <FilterMenu label="Status" value={status} onChange={(v) => setStatus(v as Status | "all")} options={STATUS_OPTIONS} />
          <FilterMenu label="Category" value={cat} onChange={setCat} options={[["all", "All categories"], ...[...CATEGORIES, ...customCats].map((c): [string, string] => [c, c])]} />
          <FilterMenu label="Storage area" value={area} onChange={setArea} options={[["all", "All areas"], ...areas.map((l): [string, string] => [l, l])]} />
          <FilterMenu label="Supplier" value={supplier} onChange={setSupplier} options={[["all", "All suppliers"], ...allSuppliers.map((x): [string, string] => [x.id, x.name])]} />
        </div>

        <div className="mt-4">
          <div className="min-w-0 overflow-hidden rounded-[22px] bg-white ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]">
            <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <table className="data-table w-full min-w-[860px] table-fixed">
                <colgroup>
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "17%" }} />
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "10%" }} />
                  <col style={{ width: "13%" }} />
                  <col style={{ width: "10%" }} />
                  <col style={{ width: "10%" }} />
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "7%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <SortTh k="sku" label="SKU" sort={sort} onSort={toggleSort} />
                    <SortTh k="name" label="Ingredient" sort={sort} onSort={toggleSort} />
                    <SortTh k="cost" label="Unit cost" sort={sort} onSort={toggleSort} />
                    <SortTh k="loc" label="Area" sort={sort} onSort={toggleSort} />
                    <SortTh k="on" label="On hand / par" sort={sort} onSort={toggleSort} />
                    <SortTh k="exp" label="Expires" sort={sort} onSort={toggleSort} />
                    <SortTh k="status" label="Status" sort={sort} onSort={toggleSort} />
                    <SortTh k="value" label="Value" sort={sort} onSort={toggleSort} />
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((s) => (
                    <tr key={s.id} tabIndex={0} role="button" aria-label={`Open details for ${s.name}`} onClick={() => setDetailId(s.id)} onKeyDown={(e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setDetailId(s.id))} className={cn("cursor-pointer transition-colors [&>td]:h-[80px]", recent.includes(s.id) && "bg-[#fff8f3] shadow-[inset_3px_0_0_#ea580c] dark:bg-[#f26b2a]/[0.07]")}>
                      <td>
                        <span className="font-mono text-[12.5px] font-semibold tracking-wide whitespace-nowrap text-[#57534e] dark:text-white/70">{s.sku}</span>
                      </td>
                      <td className="truncate text-center">
                        <p className="truncate font-medium">
                          {s.name}
                          {recent.includes(s.id) && <span className="ml-2 rounded-full bg-[#ea580c] px-2 py-0.5 align-middle text-[10.5px] font-semibold text-white">Updated</span>}
                        </p>
                      </td>
                      <td className="text-center whitespace-nowrap tabular-nums">
                        {rs(s.cost)}
                        <span className="text-muted-foreground"> / {s.unit}</span>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="text-[13.5px] text-[#57534e] dark:text-white/70">{s.loc}</span>
                      </td>
                      <td>
                        <div className="mx-auto max-w-[112px] text-center">
                          <p className="tabular-nums">
                            <b className="font-semibold">{fmtQty(s.on, s.unit)}</b>
                            <span className="text-[#a8a29e]"> / {s.par}</span>
                          </p>
                          <ParBar on={s.on} par={s.par} status={s.status} className="mt-2" />
                        </div>
                      </td>
                      <td className="text-center whitespace-nowrap">
                        {s.exp === undefined || s.exp <= 0 ? (
                          <span className="text-[#c4bdb6] dark:text-white/25">—</span>
                        ) : (
                          <>
                            <p className={cn("font-medium tabular-nums", s.exp <= 1 && "text-[#b42318] dark:text-[#fca5a5]")}>{now ? new Date(now.getTime() + s.exp * 86_400_000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : `${s.exp} days`}</p>
                            <p className="mt-0.5 text-[12px] text-muted-foreground">{s.exp === 1 ? "tomorrow" : `in ${s.exp} days`}</p>
                          </>
                        )}
                      </td>
                      <td className="text-center">
                        <StatusChip status={s.status} className="bg-transparent px-0 dark:bg-transparent" />
                      </td>
                      <td className="text-center font-medium whitespace-nowrap tabular-nums">{rs(s.value)}</td>
                      <td onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                        <DropdownMenu>
                          <DropdownMenuTrigger aria-label={`Actions for ${s.name}`} className="mx-auto grid size-8 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#f26b2a]/40 data-[state=open]:bg-muted">
                            <MoreHorizontal className="size-[18px]" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48 rounded-2xl p-1.5">
                            <DropdownMenuItem onSelect={() => (setReceiveId(s.id), setAdding(true))} className="rounded-xl px-2.5 py-2 text-[13.5px]">
                              <PackagePlus className="size-4" /> Receive stock
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setAdjusting(s)} className="rounded-xl px-2.5 py-2 text-[13.5px]">
                              <Scale className="size-4" /> Waste / Return / Count
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setEditing(s)} className="rounded-xl px-2.5 py-2 text-[13.5px]">
                              <Pencil className="size-4" /> Edit item
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setDeleting(s)} className="rounded-xl px-2.5 py-2 text-[13.5px] text-[#b42318] focus:text-[#b42318] dark:text-[#fca5a5]">
                              <Trash2 className="size-4" /> Delete item
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={9} className="py-16 text-center">
                        <div className="mx-auto flex max-w-xs flex-col items-center gap-2.5">
                          <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f3f0] text-[#78716c] dark:bg-white/[0.06] dark:text-white/60">
                            {stock.length === 0 ? <PackagePlus className="size-5" /> : <Search className="size-5" />}
                          </span>
                          <p className="text-[14px] font-semibold text-foreground">
                            {stock.length === 0 ? "No stock items yet" : "Nothing matches your filters"}
                          </p>
                          <p className="text-[12.5px] text-muted-foreground">
                            {stock.length === 0
                              ? "Add your first ingredient to start tracking levels and smart reorders."
                              : "Try clearing the search or picking a different status or supplier."}
                          </p>
                          <button
                            type="button"
                            onClick={() => (stock.length === 0 ? (setReceiveId(undefined), setAdding(true)) : clearFilters())}
                            className="mt-1 inline-flex h-9 items-center rounded-full border border-[#e7e1da] bg-white px-4 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f3efeb] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.06]"
                          >
                            {stock.length === 0 ? "Add your first item" : "Show all stock"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 border-t border-[#efebe6] px-5 py-3 text-[13px] text-muted-foreground dark:border-white/[0.06]">
                <div className="flex items-center gap-2.5">
                  <span>Show per page</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger aria-label="Rows per page" className="inline-flex h-10 min-w-[84px] items-center justify-between gap-3 rounded-full border border-[#ece7e1] bg-white px-4 text-[13.5px] font-semibold text-foreground outline-none transition-colors hover:bg-[#faf8f6] focus-visible:ring-2 focus-visible:ring-[#f26b2a]/40 dark:border-white/10 dark:bg-transparent">
                      {pageSize} <ChevronDown className="size-4 text-[#c2410c] dark:text-[#ff8a4c]" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[96px] rounded-2xl p-1.5">
                      {[10, 25, 50, 100].map((n) => (
                        <DropdownMenuItem key={n} onSelect={() => setPageSize(n)} className="rounded-xl px-2.5 py-2 text-[13.5px]">
                          <span className="flex-1">{n}</span>
                          {pageSize === n && <Check className="size-4 text-[#ea580c]" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <span className="tabular-nums">
                  Page <b className="font-semibold text-foreground">{cur}</b> of {pages}
                </span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setPage(cur - 1)} disabled={cur <= 1} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#ece7e1] bg-white pr-4 pl-3 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-[#faf8f6] disabled:text-[#a8a29e] disabled:hover:bg-white dark:border-white/10 dark:bg-transparent">
                    <ChevronLeft className="size-4" /> Prev
                  </button>
                  <button type="button" onClick={() => setPage(cur + 1)} disabled={cur >= pages} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#ece7e1] bg-white pr-3 pl-4 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-[#faf8f6] disabled:text-[#a8a29e] disabled:hover:bg-white dark:border-white/10 dark:bg-transparent">
                    Next <ChevronRight className="size-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {adding && (
        <AddStockDialog
          stock={stock}
          receiveId={receiveId}
          lowStockPct={stockApi.lowStockPct}
          onClose={() => setAdding(false)}
          onReceive={addStock}
          onCreate={createItem}
          customCats={customCats}
          onAddCategory={(c) => setCustomCats((p) => [...p, c])}
          customUnits={customUnits}
          onAddUnit={(u) => setCustomUnits((p) => [...p, u])}
          customLocs={customLocs}
          onAddLocation={(l) => setCustomLocs((p) => [...p, l])}
          suppliers={allSuppliers}
          onAddSupplier={addSupplier}
          issued={issuedCount}
        />
      )}

      <ItemDetailSheet
        item={stock.find((x) => x.id === detailId) ?? null}
        now={now}
        onClose={() => setDetailId(null)}
        onReceive={(s) => (setDetailId(null), setReceiveId(s.id), setAdding(true))}
        onAdjust={(s) => (setDetailId(null), setAdjusting(s))}
        onEdit={(s) => (setDetailId(null), setEditing(s))}
        onDelete={(s) => (setDetailId(null), setDeleting(s))}
      />

      {editing && (
        <EditStockDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSave={saveEdit}
          customCats={customCats}
          onAddCategory={(c) => setCustomCats((p) => [...p, c])}
          customUnits={customUnits}
          onAddUnit={(u) => setCustomUnits((p) => [...p, u])}
          customLocs={customLocs}
          onAddLocation={(l) => setCustomLocs((p) => [...p, l])}
          suppliers={allSuppliers}
          onAddSupplier={addSupplier}
        />
      )}

      {adjusting && (
        <AdjustStockDialog
          item={adjusting}
          onClose={() => setAdjusting(null)}
          onSubmit={async (payload) => {
            try {
              const res = await stockApi.adjustItem(adjusting.id, payload);
              pin(res.item.id);
              toast.success(`${res.item.name} updated`, {
                description: `Now ${fmtQty(res.item.onHand, res.item.unit)} on hand.`,
              });
              setAdjusting(null);
            } catch (err) {
              toast.error(err instanceof ApiClientError ? err.message : "Could not record stock adjustment");
            }
          }}
        />
      )}

      {poOpen && (
        <PurchaseOrdersDialog
          items={stock}
          suppliers={allSuppliers}
          purchaseOrders={stockApi.purchaseOrders as PurchaseOrderView[]}
          canWrite={stockApi.canWrite}
          onClose={() => setPoOpen(false)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ["stock"] });
            void queryClient.invalidateQueries({ queryKey: ["stock-adjustments"] });
          }}
        />
      )}

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent className="rounded-[22px]">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && deleting.on > 0 ? `${fmtQty(deleting.on, deleting.unit)} (worth ${rs(deleting.value)}) is on the shelf. ` : ""}It will be removed from stock and the order list. {deleting?.sku} will not be reused.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep item</AlertDialogCancel>
            <button type="button" onClick={() => (deleting && removeItem(deleting), setDeleting(null))} className="inline-flex h-9 items-center justify-center rounded-lg bg-[#b42318] px-4 text-[13.5px] font-semibold text-white hover:bg-[#9a1d14]">
              Delete item
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ------------------------------------------------------------ Adjust Stock Dialog */

function AdjustStockDialog({
  item,
  onClose,
  onSubmit,
}: {
  item: LiveStockItem;
  onClose: () => void;
  onSubmit: (payload: {
    kind: "waste" | "return_to_stock" | "count_adjust";
    qty?: number;
    countedOnHand?: number;
    reason: string;
  }) => Promise<void>;
}) {
  const [kind, setKind] = useState<"waste" | "return_to_stock" | "count_adjust">("waste");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const num = Number(amount);
  const valid =
    amount.trim() !== "" &&
    Number.isFinite(num) &&
    (kind === "count_adjust" ? num >= 0 : num > 0) &&
    (kind !== "waste" || reason.trim().length > 0);

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await onSubmit(
        kind === "count_adjust"
          ? { kind, countedOnHand: num, reason: reason.trim() || "Physical stock count" }
          : { kind, qty: num, reason: reason.trim() },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="w-full max-w-[460px] rounded-[24px] p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <DialogTitle className="text-[18px] font-semibold">Adjust {item.name}</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px]">
              Current on hand: <b className="text-foreground">{fmtQty(item.on, item.unit)}</b> ({item.sku})
            </DialogDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted">
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-muted p-1 text-[13px]">
          {(
            [
              ["waste", "Log waste"],
              ["return_to_stock", "Return"],
              ["count_adjust", "Stock count"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKind(id)}
              className={cn(
                "rounded-lg py-2 font-medium transition-colors",
                kind === id ? "bg-background font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <p className="mb-1.5 text-[12.5px] font-medium text-muted-foreground">
              {kind === "count_adjust" ? `Actual counted shelf quantity (${item.unit})` : `Quantity (${item.unit})`}
            </p>
            <Suffix unit={item.unit}>
              <input
                type="number"
                min={0}
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={kind === "count_adjust" ? String(item.on) : "0"}
                className={cn(FIELD, "pr-14 tabular-nums")}
              />
            </Suffix>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium text-muted-foreground">
              Reason {kind === "waste" ? "(required for waste)" : "(optional)"}
            </p>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                kind === "waste"
                  ? "e.g. Spoiled, dropped, burnt"
                  : kind === "return_to_stock"
                    ? "e.g. Uncooked cancelled order returned"
                    : "e.g. End-of-day physical count"
              }
              className={FIELD}
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={OUTLINE}>
            Cancel
          </button>
          <button type="button" disabled={!valid || busy} onClick={() => void submit()} className={cn(PRIMARY, "shadow-none disabled:opacity-50")}>
            <Check className="size-4" /> Save adjustment
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ Purchase Orders Dialog */

type PoStatusView = "draft" | "ordered" | "partial" | "received" | "cancelled";

type PurchaseOrderLineView = ServerPurchaseOrderDto["lines"][number] & {
  receivedQtyBase?: number;
  receivedQty?: number;
};

type PurchaseOrderView = Omit<ServerPurchaseOrderDto, "status" | "lines"> & {
  status: PoStatusView;
  lines: PurchaseOrderLineView[];
};

const PO_STATUS_STYLE: Record<PoStatusView, { label: string; className: string }> = {
  draft: {
    label: "Draft",
    className: "bg-muted text-muted-foreground",
  },
  ordered: {
    label: "Ordered",
    className: "bg-[#eef2f8] text-[#3f5f8f] dark:bg-[#60a5fa]/15 dark:text-[#93c5fd]",
  },
  partial: {
    label: "Partial",
    className: "bg-[#fdf3e1] text-[#a15c07] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]",
  },
  received: {
    label: "Received",
    className: "bg-[#ecf6ef] text-[#2f7a4b] dark:bg-[#22c55e]/15 dark:text-[#86efac]",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-[#fdeeec] text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]",
  },
};

interface PoDraftLine {
  key: string;
  stockItemId: string;
  qty: string;
  unitCost: string;
}

function lineRemainingQty(line: PurchaseOrderLineView): number {
  const received = typeof line.receivedQty === "number" ? line.receivedQty : 0;
  return Math.max(0, Number((line.qty - received).toFixed(3)));
}

function PurchaseOrdersDialog({
  items,
  suppliers,
  purchaseOrders,
  canWrite,
  onClose,
  onChanged,
}: {
  items: LiveStockItem[];
  suppliers: CustomSupplier[];
  purchaseOrders: PurchaseOrderView[];
  canWrite: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [poStatus, setPoStatus] = useState<"ordered" | "draft">("ordered");
  const [draftLines, setDraftLines] = useState<PoDraftLine[]>(() => {
    const first = items[0];
    return first
      ? [{ key: newId(), stockItemId: first.id, qty: "10", unitCost: String(first.cost) }]
      : [];
  });
  const [busy, setBusy] = useState(false);

  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [receiveDraft, setReceiveDraft] = useState<Record<string, string>>({});
  const [cancellingPo, setCancellingPo] = useState<PurchaseOrderView | null>(null);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const draftTotal = useMemo(() => {
    return draftLines.reduce((sum, l) => {
      const q = Number(l.qty);
      const c = Number(l.unitCost);
      if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(c) || c < 0) return sum;
      return sum + Math.round(q * Math.round(c));
    }, 0);
  }, [draftLines]);

  const draftValid =
    Boolean(supplierId) &&
    draftLines.length > 0 &&
    draftLines.every((l) => {
      const q = Number(l.qty);
      const c = Number(l.unitCost);
      return Boolean(l.stockItemId) && l.qty.trim() !== "" && Number.isFinite(q) && q > 0 && Number.isFinite(c) && c >= 0;
    });

  const addDraftLine = () => {
    const usedIds = new Set(draftLines.map((l) => l.stockItemId));
    const nextItem = items.find((i) => !usedIds.has(i.id)) ?? items[0];
    if (!nextItem) return;
    setDraftLines((prev) => [
      ...prev,
      { key: newId(), stockItemId: nextItem.id, qty: "1", unitCost: String(nextItem.cost) },
    ]);
  };

  const updateDraftLine = (key: string, patch: Partial<PoDraftLine>) => {
    setDraftLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        if (patch.stockItemId && patch.stockItemId !== l.stockItemId) {
          const picked = itemMap.get(patch.stockItemId);
          return {
            ...l,
            stockItemId: patch.stockItemId,
            unitCost: picked ? String(picked.cost) : l.unitCost,
          };
        }
        return { ...l, ...patch };
      }),
    );
  };

  const submitPo = async () => {
    if (!draftValid || busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ purchaseOrder: PurchaseOrderView }>(
        "/api/purchase-orders",
        {
          supplierId,
          status: poStatus,
          lines: draftLines.map((l) => ({
            stockItemId: l.stockItemId,
            qty: Number(l.qty),
            unitCost: Math.max(0, Math.round(Number(l.unitCost))),
          })),
        },
        { idempotencyKey: newId() },
      );
      toast.success(`Created ${res.purchaseOrder.poNo}`, {
        description: `${res.purchaseOrder.supplierName} · ${res.purchaseOrder.lines.length} line${res.purchaseOrder.lines.length === 1 ? "" : "s"} · ${rs(res.purchaseOrder.totalAmount)}`,
      });
      const first = items[0];
      setDraftLines(
        first ? [{ key: newId(), stockItemId: first.id, qty: "10", unitCost: String(first.cost) }] : [],
      );
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not create purchase order");
    } finally {
      setBusy(false);
    }
  };

  const openReceivePanel = (po: PurchaseOrderView) => {
    const defaults: Record<string, string> = {};
    for (const line of po.lines) {
      const rem = lineRemainingQty(line);
      defaults[line.stockItemId] = rem > 0 ? String(rem) : "0";
    }
    setReceiveDraft(defaults);
    setReceivingPoId(po.id);
  };

  const confirmReceive = async (po: PurchaseOrderView) => {
    if (busy) return;
    const lines = po.lines
      .map((line) => ({
        stockItemId: line.stockItemId,
        receivedQty: Number(receiveDraft[line.stockItemId] ?? "0"),
      }))
      .filter((l) => Number.isFinite(l.receivedQty) && l.receivedQty > 0);
    if (lines.length === 0) {
      toast.error("Enter a positive received quantity for at least one line.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ purchaseOrder: PurchaseOrderView; movementsInserted: number }>(
        `/api/purchase-orders/${encodeURIComponent(po.id)}/receive`,
        { lines },
        { idempotencyKey: newId() },
      );
      const isPartial = res.purchaseOrder.status === "partial";
      toast.success(
        isPartial ? `Partially received ${res.purchaseOrder.poNo}` : `Received ${res.purchaseOrder.poNo}`,
        {
          description: `${res.movementsInserted} stock line${res.movementsInserted === 1 ? "" : "s"} booked into ledger.`,
        },
      );
      setReceivingPoId(null);
      setReceiveDraft({});
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not receive purchase order");
    } finally {
      setBusy(false);
    }
  };

  const confirmCancel = async (po: PurchaseOrderView) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ purchaseOrder: PurchaseOrderView }>(
        `/api/purchase-orders/${encodeURIComponent(po.id)}/cancel`,
        {},
      );
      toast.success(`Cancelled ${res.purchaseOrder.poNo}`);
      setCancellingPo(null);
      if (receivingPoId === po.id) setReceivingPoId(null);
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not cancel purchase order");
    } finally {
      setBusy(false);
    }
  };

  const approveDraftPo = async (po: PurchaseOrderView) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ purchaseOrder: PurchaseOrderView }>(
        `/api/purchase-orders/${encodeURIComponent(po.id)}/approve`,
        {},
      );
      toast.success(`${res.purchaseOrder.poNo} approved & marked ordered`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not approve purchase order");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent showCloseButton={false} className="flex max-h-[88dvh] w-full max-w-[760px] flex-col rounded-[24px] p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="text-[18px] font-semibold">Purchase orders</DialogTitle>
              <DialogDescription className="mt-0.5 text-[13px]">
                Build multi-line supplier orders, receive partial or full deliveries, and track open POs.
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

          {canWrite && (
            suppliers.length === 0 || items.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-[#ded8d1] px-4 py-4 text-[13px] text-muted-foreground dark:border-white/15">
                Add at least one supplier and one stock item before creating a purchase order.
              </p>
            ) : (
              <div className="mt-4 space-y-3 rounded-2xl border border-[#ece7e1] bg-[#faf8f6] p-4 dark:border-white/10 dark:bg-white/[0.03]">
                <div className="grid gap-2.5 sm:grid-cols-[1fr_140px]">
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    aria-label="PO supplier"
                    className={cn(FIELD, "h-10 text-[13px]")}
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={poStatus}
                    onChange={(e) => setPoStatus(e.target.value as "ordered" | "draft")}
                    aria-label="Initial PO status"
                    className={cn(FIELD, "h-10 text-[13px]")}
                  >
                    <option value="ordered">Ordered</option>
                    <option value="draft">Draft</option>
                  </select>
                </div>

                <div className="space-y-2">
                  {draftLines.map((line, idx) => {
                    const picked = itemMap.get(line.stockItemId);
                    const q = Number(line.qty);
                    const c = Number(line.unitCost);
                    const lineTotal =
                      Number.isFinite(q) && q > 0 && Number.isFinite(c) && c >= 0
                        ? Math.round(q * Math.round(c))
                        : 0;
                    return (
                      <div key={line.key} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_96px_110px_88px_36px]">
                        <select
                          value={line.stockItemId}
                          onChange={(e) => updateDraftLine(line.key, { stockItemId: e.target.value })}
                          aria-label={`PO line ${idx + 1} item`}
                          className={cn(FIELD, "h-10 text-[13px]")}
                        >
                          {items.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.unit})
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={line.qty}
                          onChange={(e) => updateDraftLine(line.key, { qty: e.target.value })}
                          aria-label={`Line ${idx + 1} quantity (${picked?.unit ?? ""})`}
                          placeholder="Qty"
                          className={cn(FIELD, "h-10 text-[13px] tabular-nums")}
                        />
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={line.unitCost}
                          onChange={(e) => updateDraftLine(line.key, { unitCost: e.target.value })}
                          aria-label={`Line ${idx + 1} unit cost`}
                          placeholder="Cost"
                          className={cn(FIELD, "h-10 text-[13px] tabular-nums")}
                        />
                        <span className="text-right text-[13px] font-semibold tabular-nums">
                          {rs(lineTotal)}
                        </span>
                        <button
                          type="button"
                          disabled={draftLines.length <= 1}
                          onClick={() => setDraftLines((prev) => prev.filter((l) => l.key !== line.key))}
                          aria-label={`Remove line ${idx + 1}`}
                          className="grid size-9 place-items-center rounded-lg text-muted-foreground transition-[transform,background-color,color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.97] disabled:opacity-30"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8e2dc] pt-3 dark:border-white/10">
                  <button
                    type="button"
                    onClick={addDraftLine}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e7e2dc] bg-white px-3.5 text-[12.5px] font-medium transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04]"
                  >
                    <Plus className="size-3.5" /> Add line
                  </button>
                  <div className="flex items-center gap-3">
                    <span className="text-[13px] text-muted-foreground tabular-nums">
                      Total: <b className="font-semibold text-foreground">{rs(draftTotal)}</b>
                    </span>
                    <button
                      type="button"
                      disabled={!draftValid || busy}
                      onClick={() => void submitPo()}
                      className={cn(
                        PRIMARY,
                        "h-9 px-4 text-[13px] shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
                      )}
                    >
                      {busy ? "Creating…" : "Create PO"}
                    </button>
                  </div>
                </div>
              </div>
            )
          )}

          <div className="mt-4 min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain">
            {purchaseOrders.length === 0 ? (
              <p className="rounded-2xl border border-dashed py-8 text-center text-[13.5px] text-muted-foreground">
                No purchase orders yet.
              </p>
            ) : (
              purchaseOrders.map((po) => {
                const stStyle = PO_STATUS_STYLE[po.status] ?? PO_STATUS_STYLE.ordered;
                const canReceive = po.status === "draft" || po.status === "ordered" || po.status === "partial";
                const canCancel = po.status === "draft" || po.status === "ordered";
                const isReceiving = receivingPoId === po.id;
                return (
                  <div key={po.id} className="rounded-2xl border border-[#ece7e1] p-3.5 dark:border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[14px] font-semibold">
                            {po.poNo} · {po.supplierName}
                          </p>
                          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", stStyle.className)}>
                            {stStyle.label}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12.5px] text-muted-foreground tabular-nums">
                          {po.lines
                            .map((l) => {
                              const rec = typeof l.receivedQty === "number" ? l.receivedQty : 0;
                              return rec > 0 && po.status === "partial"
                                ? `${fmtQty(rec, l.unit)} / ${fmtQty(l.qty, l.unit)} ${l.name}`
                                : `${fmtQty(l.qty, l.unit)} ${l.name}`;
                            })
                            .join(", ")}{" "}
                          · <b className="font-semibold text-foreground">{rs(po.totalAmount)}</b>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canWrite && po.status === "draft" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void approveDraftPo(po)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#15803d] px-3.5 text-[12.5px] font-semibold text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-[#166534] active:scale-[0.97] disabled:opacity-50"
                          >
                            <Check className="size-3.5" strokeWidth={2.5} /> Approve &amp; order
                          </button>
                        )}
                        {canWrite && canCancel && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setCancellingPo(po)}
                            className="inline-flex h-9 items-center rounded-full border border-[#ece7e1] px-3 text-[12.5px] font-medium text-[#b42318] transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-[#fdeeec] active:scale-[0.97] disabled:opacity-50 dark:border-white/10 dark:text-[#fca5a5]"
                          >
                            Cancel
                          </button>
                        )}
                        {canWrite && canReceive && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => (isReceiving ? setReceivingPoId(null) : openReceivePanel(po))}
                            className={cn(
                              PRIMARY,
                              "h-9 px-3.5 text-[12.5px] shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
                            )}
                          >
                            {isReceiving ? "Close" : po.status === "partial" ? "Receive rest" : "Receive"}
                          </button>
                        )}
                      </div>
                    </div>

                    {isReceiving && (
                      <div className="mt-3 space-y-2 border-t border-[#efebe6] pt-3 dark:border-white/[0.08]">
                        <p className="text-[12px] font-medium text-muted-foreground">
                          Enter delivered quantities (partial receipts keep this PO open until all lines arrive):
                        </p>
                        {po.lines.map((line) => {
                          const remaining = lineRemainingQty(line);
                          const receivedSoFar = typeof line.receivedQty === "number" ? line.receivedQty : 0;
                          return (
                            <div key={line.stockItemId} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_140px]">
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium">{line.name}</p>
                                <p className="text-[11.5px] text-muted-foreground tabular-nums">
                                  Received {fmtQty(receivedSoFar, line.unit)} of {fmtQty(line.qty, line.unit)} · {fmtQty(remaining, line.unit)} remaining
                                </p>
                              </div>
                              <Suffix unit={line.unit}>
                                <input
                                  type="number"
                                  min={0}
                                  max={remaining}
                                  step="any"
                                  disabled={remaining <= 0}
                                  value={receiveDraft[line.stockItemId] ?? "0"}
                                  onChange={(e) =>
                                    setReceiveDraft((prev) => ({
                                      ...prev,
                                      [line.stockItemId]: e.target.value,
                                    }))
                                  }
                                  aria-label={`Receive quantity for ${line.name}`}
                                  className={cn(FIELD, "h-9 pr-12 text-[13px] tabular-nums disabled:opacity-50")}
                                />
                              </Suffix>
                            </div>
                          );
                        })}
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              const full: Record<string, string> = {};
                              for (const l of po.lines) full[l.stockItemId] = String(lineRemainingQty(l));
                              setReceiveDraft(full);
                            }}
                            className="inline-flex h-8 items-center rounded-full border border-[#ece7e1] px-3 text-[12px] font-medium transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] dark:border-white/10"
                          >
                            Fill remaining
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void confirmReceive(po)}
                            className={cn(
                              PRIMARY,
                              "h-8 px-3.5 text-[12px] shadow-none transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
                            )}
                          >
                            <Check className="size-3.5" /> {busy ? "Booking…" : "Confirm receipt"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!cancellingPo} onOpenChange={(o) => !o && setCancellingPo(null)}>
        <AlertDialogContent className="rounded-[22px]">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel {cancellingPo?.poNo}?</AlertDialogTitle>
            <AlertDialogDescription>
              This marks {cancellingPo?.poNo} ({cancellingPo?.supplierName}) as cancelled. No stock movements will be recorded.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep PO</AlertDialogCancel>
            <button
              type="button"
              disabled={busy}
              onClick={() => cancellingPo && void confirmCancel(cancellingPo)}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-[#b42318] px-4 text-[13.5px] font-semibold text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-[#9a1d14] active:scale-[0.97] disabled:opacity-50"
            >
              Cancel PO
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function FilterMenu({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const active = value !== "all";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(OUTLINE, "max-w-[190px] font-medium", active && "border-[#f4c9ae] bg-[#fff6f0] text-[#c2410c] dark:border-[#f26b2a]/40 dark:bg-[#f26b2a]/10 dark:text-[#ff8a4c]")}>
        <span className="truncate">{active ? (options.find(([id]) => id === value)?.[1] ?? label) : label}</span>
        <ChevronDown className="size-4 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="max-h-[320px] w-60 overflow-y-auto rounded-2xl p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {options.map(([id, text]) => (
          <DropdownMenuItem key={id} onSelect={() => onChange(id)} className="rounded-xl px-2.5 py-2.5 text-[13.5px]">
            <span className={cn("flex-1 truncate", value === id && "font-semibold")}>{text}</span>
            {value === id && <Check className="size-4 text-[#ea580c]" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SortTh({ k, label, sort, onSort }: { k: SortKey; label: string; sort: Sort; onSort: (k: SortKey) => void }) {
  const on = sort?.key === k;
  return (
    <th aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(k)} className={cn("inline-flex items-center tracking-[inherit] whitespace-nowrap uppercase transition-colors hover:text-foreground", on && "text-foreground")}>
        {label}
      </button>
    </th>
  );
}
