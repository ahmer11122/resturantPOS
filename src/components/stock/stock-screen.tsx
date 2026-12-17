"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { OUTLINE, PRIMARY } from "@/components/expenses/expense-bits";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { rs } from "@/lib/format";
import { CATEGORIES, DELIVERY, LOCS, SUPPLIERS, applyEdit, type ItemEdit, registerSupplier, type CustomSupplier, STATUS_TONE, buildStock, daysLabel, fmtQty, type NewStockItem, type Status, type StockItem } from "@/lib/stock-data";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ParBar, StatusChip } from "./stock-bits";
import { StockStatCards } from "./stock-stat-cards";
import { AddStockDialog, type CustomUnit } from "./add-stock-dialog";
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
/** Gulberg's share of the group; the stock figures are Gulberg's. */
const GULBERG = 0.46;

const fmtDate = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });

/**
 * Stock: what every ingredient has on hand against its par, how long it lasts at today's pace and
 * whether that is before its supplier's next drop, plus an order list grouped by supplier that the
 * manager can trim and send as purchase orders.
 */
export function StockScreen() {
  const { branch } = useDashboard();
  // a new branch starts with its own suggestions
  return <StockBody key={branch.id} />;
}

function StockBody() {
  const { branch, now } = useDashboard();
  const [received, setReceived] = useState<Record<string, number>>({});
  const [created, setCreated] = useState<NewStockItem[]>([]);
  const [customCats, setCustomCats] = useState<string[]>([]);
  const [customUnits, setCustomUnits] = useState<CustomUnit[]>([]);
  const [customLocs, setCustomLocs] = useState<string[]>([]);
  const [customSuppliers, setCustomSuppliers] = useState<CustomSupplier[]>([]);
  const areas = [...LOCS, ...customLocs];
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<StockItem | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [receiveId, setReceiveId] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<StockItem | null>(null);
  const [edits, setEdits] = useState<Record<string, ItemEdit>>({});
  const [deleted, setDeleted] = useState<string[]>([]);
  // items just added or received: pinned to the top of the table, newest first
  const [recent, setRecent] = useState<string[]>([]);
  const pin = (id: string) => (setRecent((r) => [id, ...r.filter((x) => x !== id)]), clearFilters(), document.querySelector("[data-stock-scroll]")?.scrollTo({ top: 0, behavior: "smooth" }));
  const full = useMemo(() => buildStock(branch.id === "all" ? 1 / GULBERG : branch.share / GULBERG, received, created), [branch.id, branch.share, received, created]);
  // the manager's edits laid over the list, with deleted items taken out
  const stock = useMemo(() => full.filter((s) => !deleted.includes(s.id)).map((s) => (edits[s.id] ? applyEdit(s, edits[s.id]) : s)), [full, edits, deleted]);

  const [status, setStatus] = useState<Status | "all">("all");
  const [cat, setCat] = useState("all");
  const [area, setArea] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [sort, setSort] = useState<Sort>(null);
  const [query, setQuery] = useState("");
  const clearFilters = () => (setQuery(""), setStatus("all"), setCat("all"), setArea("all"), setSupplier("all"));
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" jumps to search, like the other back-office screens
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

  // search and the four filters narrow the pool; the quick tabs then split that pool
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

  const sortVal = (s: StockItem, k: SortKey): string | number =>
    k === "sku" ? s.sku ?? "" : k === "name" ? s.name.toLowerCase() : k === "cost" ? s.cost : k === "loc" ? s.loc.toLowerCase() : k === "on" ? (s.par ? s.on / s.par : 0) : k === "exp" ? s.exp ?? 9999 : k === "status" ? RANK[s.status] : s.value;
  const pinned = (s: StockItem) => (recent.includes(s.id) ? recent.indexOf(s.id) : 99);
  const rows = pool
    .sort((a, b) => {
      if (pinned(a) !== pinned(b)) return pinned(a) - pinned(b);
      if (sort) {
        const x = sortVal(a, sort.key);
        const y = sortVal(b, sort.key);
        const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
        if (c) return c * sort.dir;
      }
      return RANK[a.status] - RANK[b.status] || a.days - b.days;
    });
  // header click: ascending, then descending, then back to the default order
  const toggleSort = (key: SortKey) => setSort((p) => (p?.key !== key ? { key, dir: 1 } : p.dir === 1 ? { key, dir: -1 } : null));

  // pagination: back to page 1 whenever the list itself changes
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

  const addSupplier = (n: { name: string; phone: string; every: number }) => {
    const s = registerSupplier(n);
    setCustomSuppliers((p) => [...p, s]);
    return s;
  };

  const createItem = (n: NewStockItem) => {
    const id = `new-${created.length}`;
    setCreated((c) => [...c, n]);
    pin(id);
    toast.success(`${n.name} added to stock`, { description: `${fmtQty(n.opening, n.unit)} opening stock in ${n.loc}.` });
  };

  const addStock = (id: string, qty: number) => {
    const next = { ...received, [id]: (received[id] ?? 0) + qty };
    const item = buildStock(branch.id === "all" ? 1 / GULBERG : branch.share / GULBERG, next, created).find((x) => x.id === id)!;
    setReceived(next);
    pin(id);
    toast.success(`${fmtQty(qty, item.unit)} of ${item.name} added`, { description: `Now ${fmtQty(item.on, item.unit)} on hand · lasts ${daysLabel(item.days).replace(" left", "")}.` });
  };

  const saveEdit = (id: string, e: ItemEdit) => {
    const was = stock.find((x) => x.id === id)!;
    setEdits((p) => ({ ...p, [id]: e }));
    toast.success(`${e.name} updated`, { description: was.name !== e.name ? `Renamed from ${was.name}.` : "Changes saved." });
  };

  const removeItem = (s: StockItem) => {
    setDeleted((d) => [...d, s.id]);
    setRecent((r) => r.filter((x) => x !== s.id));
    toast.success(`${s.name} deleted`, { description: `${s.sku} was removed from stock.` });
  };

  const exportCsv = () => {
    const head = ["SKU", "Ingredient", "Area", "Supplier", "On hand", "Par", "Unit", "Lasts (days)", "Next drop", "Variance %", "Value (Rs)", "Status", "Suggested order"];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = rows.map((s) =>
      [s.sku ?? "", s.name, s.loc, s.supplier, String(s.on), String(s.par), s.unit, s.days.toFixed(1), DELIVERY[s.supplierId].when, s.varPct.toFixed(1), String(Math.round(s.value)), STATUS_TONE[s.status].label, s.orderQty ? String(s.orderQty) : ""].map(esc).join(","),
    );
    const url = URL.createObjectURL(new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `stock-${branch.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Stock list downloaded", { description: `${rows.length} ingredients · ${rs(rows.reduce((t, s) => t + s.value, 0))} on hand.` });
  };

  return (
    <div data-stock-scroll className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        {/* header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={[{ label: "Inventory" }, { label: "Stock" }]}
            title="Stock"
            description={`${branch.name}${now ? ` · ${fmtDate(now)}` : ""}`}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" onClick={exportCsv} className={OUTLINE}>
              <Download className="size-4" /> Export
            </button>
            <button type="button" onClick={() => (setReceiveId(undefined), setAdding(true))} className={cn(PRIMARY, "shadow-none")}>
              <Plus className="size-4" /> Add stock
            </button>
          </div>
        </div>

        {/* summary cards: the Dashboard card frame */}
        <StockStatCards stock={stock} received={received} className="mt-4" />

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
          <FilterMenu label="Supplier" value={supplier} onChange={setSupplier} options={[["all", "All suppliers"], ...[...SUPPLIERS, ...customSuppliers].map((x): [string, string] => [x.id, x.name])]} />
        </div>

        <div className="mt-4">
          {/* table */}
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
                  {pageRows.map((s) => {
                    return (
                      <tr key={s.id} tabIndex={0} role="button" aria-label={`Open details for ${s.name}`} onClick={() => setDetailId(s.id)} onKeyDown={(e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setDetailId(s.id))} className={cn("cursor-pointer transition-colors [&>td]:h-[80px]", recent.includes(s.id) && "bg-[#fff8f3] shadow-[inset_3px_0_0_#ea580c] dark:bg-[#f26b2a]/[0.07]")}>
                        <td>
                          <span className="font-mono text-[12.5px] font-semibold tracking-wide whitespace-nowrap text-[#57534e] dark:text-white/70">{s.sku}</span>
                        </td>
                        <td className="truncate text-center">
                          <p className="truncate font-medium">
                            {s.name}
                            {recent.includes(s.id) && <span className="ml-2 rounded-full bg-[#ea580c] px-2 py-0.5 align-middle text-[10.5px] font-semibold text-white">{s.id.startsWith("new-") && !received[s.id] ? "New" : "Just added"}</span>}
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
                            <DropdownMenuContent align="end" className="w-44 rounded-2xl p-1.5">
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
                    );
                  })}
                  {!rows.length && (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-[13.5px] text-muted-foreground">
                        Nothing matches.{" "}
                        <button type="button" className="font-medium text-[#c2410c] hover:underline dark:text-[#fdba74]" onClick={clearFilters}>
                          Show all stock
                        </button>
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
      {adding && <AddStockDialog stock={stock} receiveId={receiveId} onClose={() => setAdding(false)} onReceive={addStock} onCreate={createItem} customCats={customCats} onAddCategory={(c) => setCustomCats((p) => [...p, c])} customUnits={customUnits} onAddUnit={(u) => setCustomUnits((p) => [...p, u])} customLocs={customLocs} onAddLocation={(l) => setCustomLocs((p) => [...p, l])} customSuppliers={customSuppliers} onAddSupplier={addSupplier} issued={full.length} />}
      <ItemDetailSheet
        item={stock.find((x) => x.id === detailId) ?? null}
        now={now}
        onClose={() => setDetailId(null)}
        onReceive={(s) => (setDetailId(null), setReceiveId(s.id), setAdding(true))}
        onEdit={(s) => (setDetailId(null), setEditing(s))}
        onDelete={(s) => (setDetailId(null), setDeleting(s))}
      />
      {editing && <EditStockDialog item={editing} onClose={() => setEditing(null)} onSave={saveEdit} customUnits={customUnits} onAddUnit={(u) => setCustomUnits((p) => [...p, u])} customLocs={customLocs} onAddLocation={(l) => setCustomLocs((p) => [...p, l])} customSuppliers={customSuppliers} onAddSupplier={addSupplier} />}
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

/** A filter dropdown: shows its name until a choice is made, then the choice, highlighted. */
function FilterMenu({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const active = value !== "all";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(OUTLINE, "max-w-[190px] font-medium", active && "border-[#f4c9ae] bg-[#fff6f0] text-[#c2410c] dark:border-[#f26b2a]/40 dark:bg-[#f26b2a]/10 dark:text-[#ff8a4c]")}>
        <span className="truncate">{active ? options.find(([id]) => id === value)?.[1] ?? label : label}</span>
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

/** A column header that sorts the table: first click ascending, second descending, third back to the default order. */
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
