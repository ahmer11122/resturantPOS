"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/toast";
import { ChevronRight, Pencil, ReceiptText, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Pager } from "@/components/pager";
import { useMediaQuery } from "@/hooks/use-mobile";
import { useTables } from "@/components/tables/tables-store";
import { useMenu } from "@/components/menu/menu-store";
import { DishImage } from "@/components/terminal/dish-image";
import { refundedAmount, type BillMethod } from "@/lib/bills-data";
import type { ServiceType } from "@/lib/pos-data";
import { rs } from "@/lib/format";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { timeAgo, useAllBills, useBillActions, useBills, type BillView } from "./bills-store";
import { BillDetail } from "./bill-detail";
import { BillStatCards } from "./bills-stat-cards";
import { billTitle, DiscountDialog, METHOD_ICON, RefundDialog, SplitDialog, VoidDialog } from "./bill-dialogs";
import { shortDuration, StateChip, timeTone, titleOf } from "./bill-bits";
import { EditOrderDialog } from "./edit-order-dialog";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";
import { ShiftBanner } from "@/components/shifts/shift-dialogs";

type Tab = "all" | "open" | "paid" | "refunded" | "voided";
const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "paid", label: "Paid" },
  { id: "refunded", label: "Refunded" },
  { id: "voided", label: "Void" },
];
const inTab = (b: BillView, tab: Tab) =>
  tab === "all" || (tab === "refunded" ? b.state === "refunded" || b.state === "part-refunded" : b.state === tab);

const methodsOf = (b: BillView) => b.payments.map((p) => p.method).filter((m, i, a) => a.indexOf(m) === i);

/* ------------------------------------------------------------ bits of a row */

/** The first dish's photo, or a receipt mark for a bill with nothing on it yet. */
function Thumb({ b, photoId, emoji }: { b: BillView; photoId?: string; emoji?: string }) {
  if (!photoId) {
    return (
      <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-[#f4f1ee] text-muted-foreground dark:bg-white/[0.06]">
        <ReceiptText className="size-5" />
      </span>
    );
  }
  return <DishImage id={photoId} emoji={emoji ?? "🍽️"} alt="" className={cn("size-12 shrink-0 rounded-[14px]", b.state === "voided" && "grayscale")} emojiClass="text-2xl" />;
}

const subOf = (b: BillView) =>
  [b.no ? `#${b.no}` : "New", b.guests ? `${b.guests} guests` : b.type === "takeaway" ? "Takeaway" : b.type === "delivery" ? "Delivery" : ""].filter(Boolean).join(" · ");

function dishesOf(b: BillView) {
  if (!b.lines.length) return "Nothing ordered yet";
  const names = [...new Set(b.lines.map((l) => l.name))];
  return names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
}

/** True once running in the browser, so clock-based text is not baked into the server render. */
const useInBrowser = () =>
  useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

function TimeCell({ b }: { b: BillView }) {
  const inBrowser = useInBrowser();
  if (b.state === "open") {
    const since = b.opened || (inBrowser && b.minutesOpen ? timeAgo(b.minutesOpen) : "");
    return b.minutesOpen ? (
      <>
        <span className={cn("block text-[14px] leading-5 font-semibold tabular-nums", timeTone(b.minutesOpen))}>{shortDuration(b.minutesOpen)}</span>
        {since && <span className="mt-0.5 block text-[12.5px] leading-[18px] whitespace-nowrap text-muted-foreground tabular-nums">since {since}</span>}
      </>
    ) : (
      <span className="text-[13.5px] leading-5 text-muted-foreground">On the terminal</span>
    );
  }
  return (
    <>
      <span className="block text-[14px] leading-5 font-medium tabular-nums">{b.closed}</span>
      {b.opened && <span className="mt-0.5 block text-[12.5px] leading-[18px] whitespace-nowrap text-muted-foreground tabular-nums">opened {b.opened}</span>}
    </>
  );
}

function PaidBy({ b }: { b: BillView }) {
  const methods = methodsOf(b);
  if (!methods.length) return <span className="text-[14px] leading-5 text-muted-foreground/70">{b.state === "open" ? "Not yet" : "—"}</span>;
  const Icon = METHOD_ICON[methods[0]];
  return (
    <>
      <span className="flex min-w-0 items-center justify-center gap-2 text-[14px] leading-5 text-foreground/85">
        <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
        <span className="truncate">{methods.join(" + ")}</span>
      </span>
      {b.prepaid && <span className="mt-0.5 block text-[12px] leading-[18px] whitespace-nowrap text-[#c2410c] dark:text-[#fdba74]">Before meal</span>}
    </>
  );
}

function Amount({ b, className }: { b: BillView; className?: string }) {
  const refunded = refundedAmount(b);
  return (
    <span className={cn("block text-right", className)}>
      <span className={cn("block text-[14.5px] leading-5 font-semibold tabular-nums", b.state === "voided" && "font-semibold text-muted-foreground line-through decoration-1")}>{rs(b.totals.total)}</span>
      {refunded > 0 && <span className="mt-0.5 block text-[12px] leading-[18px] font-medium whitespace-nowrap text-[#6d28d9] tabular-nums dark:text-[#c4b5fd]">−{rs(refunded)} refunded</span>}
    </span>
  );
}

/* ------------------------------------------------------------ screen */

type Dialog = { kind: "edit" | "split" | "discount" | "refund" | "void"; key: string } | null;

/**
 * Bills: today's summary, then every bill of the day in one table, open ones on top. Opening a row
 * slides the bill in from the right as its receipt, with payment, edits and refunds there.
 */
export function BillsScreen() {
  const session = useSession();
  const { canReadBills, isLoading, isError, refetch } = useBills();
  const bills = useAllBills();
  const { tables, areas } = useTables();
  const { items } = useMenu();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [type, setType] = useState<ServiceType | "all">("all");
  const [method, setMethod] = useState<BillMethod | "all">("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const { openOnTerminal } = useBillActions();

  const byName = useMemo(() => new Map(items.map((i) => [i.name, i])), [items]);
  const photoOf = (b: BillView) => b.lines.map((l) => byName.get(l.name)).find(Boolean);

  // search, type and payment filters first; the status tabs count what is left
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#/, "");
    return bills.filter((b) => {
      if (type !== "all" && b.type !== type) return false;
      if (method !== "all" && !b.payments.some((p) => p.method === method)) return false;
      if (!q) return true;
      return [String(b.no ?? ""), b.table, b.customer, b.server, b.cashier, ...b.lines.map((l) => l.name)].some((v) => v?.toLowerCase().includes(q));
    });
  }, [bills, query, type, method]);
  const shown = filtered.filter((b) => inTab(b, tab));
  const counts = Object.fromEntries(TABS.map((t) => [t.id, filtered.filter((b) => inTab(b, t.id)).length])) as Record<Tab, number>;

  // open bills first, then the closed ones; the page is cut from that order
  const ordered = [...shown.filter((b) => b.state === "open"), ...shown.filter((b) => b.state !== "open")];

  // pagination: back to page 1 whenever the list itself changes
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(ordered.length / pageSize));
  const cur = Math.min(page, pages);
  const pageRows = ordered.slice((cur - 1) * pageSize, cur * pageSize);
  const listKey = `${tab}|${query}|${type}|${method}|${pageSize}`;
  const [seenKey, setSeenKey] = useState(listKey);
  if (seenKey !== listKey) {
    setSeenKey(listKey);
    setPage(1);
  }
  // a new page starts at its first row: bring the table's top back into view when it has scrolled away
  const goPage = (n: number) => {
    setPage(n);
    const el = tableRef.current;
    if (el && el.getBoundingClientRect().top < 72) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pager = {
    noun: "bill",
    from: ordered.length ? (cur - 1) * pageSize + 1 : 0,
    to: Math.min(cur * pageSize, ordered.length),
    total: ordered.length,
    page: cur,
    pages,
    pageSize,
    onPage: goPage,
    onPageSize: setPageSize,
  };

  const groups = [
    { id: "open", title: "Open now", rows: pageRows.filter((b) => b.state === "open") },
    { id: "closed", title: "Closed today", rows: pageRows.filter((b) => b.state !== "open") },
  ].filter((g) => g.rows.length);

  const sel = selected ? bills.find((b) => b.key === selected) : undefined;
  const target = dialog ? bills.find((b) => b.key === dialog.key) : undefined;
  const filtering = query || type !== "all" || method !== "all";
  const clear = () => {
    setQuery("");
    setType("all");
    setMethod("all");
  };
  const areaOf = (b: BillView) => {
    const t = b.table ? tables.find((x) => x.no === b.table) : undefined;
    return t ? areas.find((a) => a.id === t.area)?.name : undefined;
  };

  // "/" jumps to search, like most back-office tools
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || dialog) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog]);

  // after paying or voiding, keep the drawer on the bill so the cashier sees it closed
  const afterClose = (no: number) => {
    setDialog(null);
    setSelected(`c-${no}`);
  };

  const open = (b: BillView) => setSelected(b.key);

  // adding to a bill happens where orders are taken: open it on the terminal and go there
  const editOnTerminal = (b: BillView) => {
    if (!openOnTerminal(b)) return;
    toast.success(`Editing ${billTitle(b)} · ${titleOf(b)}`, { description: "New items go to the kitchen as the next round on the same bill." });
    router.push("/pos");
  };

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      {/* no card around this screen (app shell): from md the content lines up with the top bar's edges */}
      <div className="space-y-5 p-4 sm:p-6 md:px-px md:pt-px">
        <ScreenHeading trail={[{ label: "Sales" }, { label: "Bills" }]} title="Bills" description="Every bill from today: open, paid, refunded and voided" className="mb-4" />

        <ShiftBanner />

        {session && !session.locked && !canReadBills ? (
          <div className="grid place-items-center rounded-[20px] bg-white py-16 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <ReceiptText className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium">You don&apos;t have permission to view bills.</p>
            <p className="mt-1 text-xs text-muted-foreground">Ask a manager if you need access to the Bills screen.</p>
          </div>
        ) : isError ? (
          <div className="grid place-items-center rounded-[20px] bg-white py-16 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-12 place-items-center rounded-2xl bg-destructive/10 text-destructive">
              <ReceiptText className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium">Could not load bills from the server.</p>
            <p className="mt-1 text-xs text-muted-foreground">Check the POS server connection and try again.</p>
            <Button variant="outline" size="sm" className="mt-4 rounded-full" onClick={refetch}>
              Retry
            </Button>
          </div>
        ) : isLoading ? (
          <div className="grid place-items-center rounded-[20px] bg-white py-16 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="size-6 animate-spin rounded-full border-2 border-muted-foreground/25 border-t-foreground" />
            <p className="mt-3 text-sm font-medium text-muted-foreground">Loading bills…</p>
          </div>
        ) : (
        <>
        {/* the four numbers on top: the dashboard card frame, 16px under the heading */}
        <BillStatCards bills={bills} />

        {/* status tabs, search and filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex max-w-full gap-1 overflow-x-auto rounded-full bg-muted p-1 [scrollbar-width:none]" role="tablist" aria-label="Bill status">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground", tab === t.id && "bg-background text-foreground shadow-sm")}
              >
                {t.label}
                <span className="text-xs text-muted-foreground tabular-nums">{counts[t.id]}</span>
              </button>
            ))}
          </div>

          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 max-sm:flex-wrap">
            <label className={`${SEARCH_BOX} h-10 min-w-[180px] flex-1 sm:max-w-[320px]`}>
              <Search className={`${SEARCH_ICON}`} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
                placeholder="Bill no., table, guest or dish"
                className={`${SEARCH_INPUT}`}
              />
              {query ? (
                <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="text-muted-foreground hover:text-foreground">
                  <X className="size-4" />
                </button>
              ) : (
                <kbd className="hidden rounded-md border px-1.5 text-[11px] text-muted-foreground sm:inline">/</kbd>
              )}
            </label>
            <Select value={type} onValueChange={(v) => setType(v as ServiceType | "all")}>
              <SelectTrigger className="h-10! w-[134px] shrink-0 rounded-full bg-white px-4 dark:bg-white/[0.03]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="all">All orders</SelectItem>
                <SelectItem value="dine-in">Dine-in</SelectItem>
                <SelectItem value="takeaway">Takeaway</SelectItem>
                <SelectItem value="delivery">Delivery</SelectItem>
              </SelectContent>
            </Select>
            <Select value={method} onValueChange={(v) => setMethod(v as BillMethod | "all")}>
              <SelectTrigger className="h-10! w-[146px] shrink-0 rounded-full bg-white px-4 dark:bg-white/[0.03]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="all">Any payment</SelectItem>
                {(["Cash", "Card", "JazzCash", "Easypaisa", "Bank", "Account", "Foodpanda", "Coupon"] as BillMethod[]).map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {groups.length ? (
          <>
            {/* the table, from tablet width up */}
            <div ref={tableRef} className="hidden scroll-mt-6 overflow-hidden rounded-[20px] bg-white ring-1 ring-[#ece8e4] md:block dark:bg-card dark:ring-white/[0.07]">
              <div className="overflow-x-auto">
                {/* one rhythm for every cell: 20px sides (24px at the table edges), 76px rows, two-line cells
                    with a 14px line over a 12.5px line, single-line cells centred on the same middle */}
                <table className="data-table w-full min-w-[1040px] table-fixed border-collapse">
                  <colgroup>
                    <col className="w-[21%]" />
                    <col />
                    <col className="w-[8%]" />
                    <col className="w-[11%]" />
                    <col className="w-[10%]" />
                    <col className="w-[10%]" />
                    <col className="w-[10%]" />
                    <col className="w-[116px]" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Bill</th>
                      <th>Items</th>
                      <th>Server</th>
                      <th>Time</th>
                      <th>Paid by</th>
                      <th>Status</th>
                      <th>Amount</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((g) => (
                      <Fragment key={g.id}>
                        {g.rows.map((b) => {
                          const dish = photoOf(b);
                          const on = sel?.key === b.key;
                          return (
                            <tr
                              key={b.key}
                              tabIndex={0}
                              onClick={() => open(b)}
                              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(b))}
                              aria-selected={on}
                              className={cn(
                                "group h-[76px] cursor-pointer transition-colors outline-none hover:bg-[#fbfaf8] focus-visible:bg-[#fbfaf8] dark:border-white/[0.05] dark:hover:bg-white/[0.03]",
                                on && "bg-[#fff7f1] hover:bg-[#fff7f1] dark:bg-[#f26b2a]/10",
                              )}
                            >
                              {/* bill: photo, name, number and guests */}
                              <td>
                                <span className="flex min-w-0 items-center gap-3.5">
                                  <Thumb b={b} photoId={dish?.id} emoji={dish?.emoji} />
                                  <span className="min-w-0">
                                    <span className="block truncate text-[14.5px] leading-5 font-semibold tracking-[-0.01em]">{titleOf(b)}</span>
                                    <span className="mt-0.5 block truncate text-[12.5px] leading-[18px] text-muted-foreground tabular-nums">{subOf(b)}</span>
                                  </span>
                                </span>
                              </td>
                              {/* what was ordered */}
                              <td>
                                <span className="block truncate text-[14px] leading-5 text-foreground/85">{dishesOf(b)}</span>
                                <span className="mt-0.5 block truncate text-[12.5px] leading-[18px] text-muted-foreground tabular-nums">
                                  {b.totals.items} item{b.totals.items === 1 ? "" : "s"}
                                  {b.changes?.length ||
                                  b.auditChanges?.some(
                                    (c) =>
                                      c.kind === "order_line_voided" ||
                                      c.kind === "order_round_sent" ||
                                      c.kind === "order_discount" ||
                                      c.kind === "order_discount_applied" ||
                                      c.kind === "order_updated",
                                  )
                                    ? " · edited"
                                    : ""}
                                </span>
                              </td>
                              <td>
                                <span className="block truncate text-[14px] leading-5 text-foreground/85">{b.server ?? b.cashier ?? "Counter"}</span>
                              </td>
                              <td>
                                <TimeCell b={b} />
                              </td>
                              <td>
                                <PaidBy b={b} />
                              </td>
                              <td>
                                <span className="flex justify-center">
                                  <StateChip bill={b} />
                                </span>
                              </td>
                              <td>
                                <Amount b={b} className="text-center" />
                              </td>
                              {/* open bills can be edited straight from the row; closed ones just open */}
                              <td>
                                <span className="flex justify-center">
                                  {b.state === "open" ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      aria-label={`Edit ${titleOf(b)}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        editOnTerminal(b);
                                      }}
                                      onKeyDown={(e) => e.stopPropagation()}
                                      className="h-8 gap-1.5 rounded-full border-[#e7e2dd] bg-white px-3.5 text-[12.5px] font-semibold text-foreground shadow-[0_1px_2px_rgba(28,25,23,0.05)] hover:border-[#f26b2a]/50 hover:bg-[#fff6f0] hover:text-[#c2410c] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-[#f26b2a]/15 dark:hover:text-[#fdba74]"
                                    >
                                      <Pencil className="size-3.5" /> Edit
                                    </Button>
                                  ) : (
                                    <span title="Open bill" className="grid size-8 place-items-center rounded-full text-muted-foreground/70 group-hover:text-foreground">
                                      <ChevronRight className="size-4" />
                                    </span>
                                  )}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager {...pager} className="border-t border-[#f1eeeb] px-6 py-3 dark:border-white/[0.06]" />
            </div>

            {/* the same bills as cards on phones */}
            <div className="space-y-4 md:hidden">
              {groups.map((g) => (
                <div key={g.id}>
                  <div className="overflow-hidden rounded-[20px] bg-white ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
                    {g.rows.map((b) => {
                      const dish = photoOf(b);
                      return (
                        <button key={b.key} type="button" onClick={() => open(b)} className="flex w-full items-center gap-3.5 border-b border-[#f1eeeb] px-4 py-3.5 text-left last:border-b-0 dark:border-white/[0.06]">
                          <Thumb b={b} photoId={dish?.id} emoji={dish?.emoji} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] font-semibold">{titleOf(b)}</span>
                            <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">
                              {subOf(b)} · {b.state === "open" && b.minutesOpen ? shortDuration(b.minutesOpen) : (b.closed ?? "")}
                            </span>
                            <StateChip bill={b} className="mt-1.5 h-[22px]" />
                          </span>
                          <Amount b={b} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <Pager {...pager} className="px-1 md:hidden" />
          </>
        ) : (
          <div className="grid place-items-center rounded-[20px] bg-white py-16 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <ReceiptText className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium">{filtering ? "No bills match" : tab === "open" ? "Every table has paid" : "No bills here yet"}</p>
            <p className="mt-1 text-xs text-muted-foreground">{filtering ? "Try another search or clear the filters." : "Bills show up here as soon as they are rung up."}</p>
            {filtering && (
              <Button variant="outline" size="sm" className="mt-4 rounded-full" onClick={clear}>
                Clear filters
              </Button>
            )}
          </div>
        )}
        </>
        )}
      </div>

      {/* the opened bill: a drawer from the right on desktop, a sheet from the bottom on phones */}
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent
          side={isDesktop ? "right" : "bottom"}
          showCloseButton={false}
          className="gap-0 bg-[#faf8f5] p-0 data-[side=bottom]:h-[92svh] data-[side=bottom]:rounded-t-3xl data-[side=right]:w-[min(500px,100vw)] data-[side=right]:sm:max-w-none dark:bg-background"
        >
          <SheetTitle className="sr-only">Bill details</SheetTitle>
          {sel && (
            <BillDetail
              key={sel.key}
              bill={sel}
              area={areaOf(sel)}
              onClose={() => setSelected(null)}
              onPaid={afterClose}
              onSplit={() => setDialog({ kind: "split", key: sel.key })}
              onDiscount={() => setDialog({ kind: "discount", key: sel.key })}
              onEdit={() => editOnTerminal(sel)}
              onTakeOff={() => setDialog({ kind: "edit", key: sel.key })}
              onRefund={() => setDialog({ kind: "refund", key: sel.key })}
              onVoid={() => setDialog({ kind: "void", key: sel.key })}
            />
          )}
        </SheetContent>
      </Sheet>

      {dialog?.kind === "edit" && target && <EditOrderDialog bill={target} onClose={() => setDialog(null)} />}
      {dialog?.kind === "split" && target && <SplitDialog bill={target} onClose={() => setDialog(null)} onDone={afterClose} />}
      {dialog?.kind === "discount" && target && <DiscountDialog bill={target} onClose={() => setDialog(null)} />}
      {dialog?.kind === "refund" && target && <RefundDialog bill={target} onClose={() => setDialog(null)} />}
      {dialog?.kind === "void" && target && <VoidDialog bill={target} onClose={() => setDialog(null)} onDone={afterClose} />}
    </div>
  );
}
