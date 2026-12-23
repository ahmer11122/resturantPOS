"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Popover } from "radix-ui";
import { ArrowRight, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, Download, EllipsisVertical, Paperclip, Pencil, ReceiptText, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { rs } from "@/lib/format";
import { branchLabel, CATEGORIES, catOf, clock, PAY, type CatId, type Expense, type PayId } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { CARD, CatIcon, firstName, OUTLINE_SM, PayTag, Person, POPOVER } from "./expense-bits";

export type TabId = "all" | "unpaid" | "receipt" | "cash" | "repeat";
export interface DayGroup {
  key: string;
  items: Expense[];
}

const TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All expenses" },
  { id: "unpaid", label: "Unpaid" },
  { id: "receipt", label: "Needs receipt" },
  { id: "cash", label: "Cash pay-outs" },
  { id: "repeat", label: "Repeating" },
];

/** Header and body cells take the shared `data-table` look (globals.css); these only add what differs. */
const TH = "";
const TD = "whitespace-nowrap";
/** The category icon as a soft peach tile, a little calmer than the round bubble used elsewhere. */
const TILE = "rounded-[10px] border-[#fde3d0] bg-[#fff4ed] dark:border-[#f26b2a]/20 dark:bg-[#f26b2a]/10";

const DAY_MS = 86_400_000;
const startOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);
const shortDate = (t: number, now: number) =>
  new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(new Date(t).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });

/** "Today" + "Saturday, 6 Dec"; older days lead with the weekday: "Thursday" + "4 Dec". */
function dayWords(t: number, now: number) {
  const ago = Math.round((startOf(now) - startOf(t)) / DAY_MS);
  const weekday = new Date(t).toLocaleDateString("en-GB", { weekday: "long" });
  if (ago === 0 || ago === 1) return { label: ago ? "Yesterday" : "Today", sub: `${weekday}, ${shortDate(t, now)}` };
  return { label: weekday, sub: shortDate(t, now) };
}

/** "1:40 pm", the time a row was entered; the day is on the band above it. */
const timeOf = (t: number) => clock(t).toLowerCase();
/** "Today", "Yesterday", then "5 Dec" (with the year when it is not this year). */
const dateOf = (t: number, now: number) => {
  const d = dayWords(t, now);
  return d.label === "Today" || d.label === "Yesterday" ? d.label : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(new Date(t).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
};

/** The two outer edges of the table line up with the toolbar's padding. */
const EDGE_L = "";
const EDGE_R = "";
/** Columns that step aside as the table narrows, widest-first. */
const HIDE = {
  by: "@max-[1100px]:hidden",
  branch: "@max-[990px]:hidden",
  cat: "@max-[880px]:hidden",
  pay: "@max-[740px]:hidden",
};


/** A pill that opens a ticklist: Category and Paid from. */
function PickMenu<T extends string>({ label, all, options, value, onChange }: { label: string; all: string; options: { id: T; name: string; n: number; icon?: React.ReactNode }[]; value: T[]; onChange: (v: T[]) => void }) {
  const [open, setOpen] = useState(false);
  // one tap picks that option (tap it again to show all) and closes the list, so the table updates at once
  const pick = (id: T) => {
    onChange(value.length === 1 && value[0] === id ? [] : [id]);
    setOpen(false);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            "flex h-11 w-full items-center justify-between gap-2 rounded-full border border-[#ece8e4] bg-white px-4 text-[13.5px] font-semibold whitespace-nowrap transition-colors hover:border-[#f2c3a5] sm:w-[210px] dark:border-white/10 dark:bg-white/[0.04]",
            value.length && "border-[#f26b2a]/45 bg-[#fff4ed] text-[#9a3412] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]",
          )}
        >
          <span className="truncate">{value.length === 0 ? all : value.length === 1 ? options.find((o) => o.id === value[0])?.name : `${value.length} selected`}</span>
          <ChevronDown className="size-4 shrink-0 text-[#c2410c] dark:text-[#fdba74]" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} className={cn(POPOVER, "w-64")}>
          <div role="group" aria-label={label} onWheel={(e) => e.stopPropagation()} className="max-h-[360px] overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {options.map((o) => {
              const on = value.includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  disabled={!o.n && !on}
                  onClick={() => pick(o.id)}
                  className={cn(
                    "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-colors hover:bg-[#f7f4f1] disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-white/[0.06]",
                    on && "bg-[#fff4ed] font-semibold text-[#9a3412] hover:bg-[#ffeddf] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]",
                  )}
                >
                  {o.icon}
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {on ? <Check className="size-4 text-[#ea580c]" strokeWidth={2.6} /> : <span className="text-[12px] text-[#a8a29e] tabular-nums">{o.n}</span>}
                </button>
              );
            })}
          </div>
          {value.length > 0 && (
            <div className="mt-1 border-t px-1 pt-1.5">
              <button type="button" onClick={() => (onChange([]), setOpen(false))} className="h-8 w-full rounded-[10px] text-[12.5px] font-semibold text-[#c2410c] hover:bg-[#fff4ed] dark:text-[#fdba74] dark:hover:bg-[#f26b2a]/10">
                Clear {label.toLowerCase()}
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The receipt cell: attached, or a button that opens the camera / file picker. */
function Receipt({ e, onAttach }: { e: Expense; onAttach: (e: Expense, file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  if (e.receipt) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#067647] dark:text-[#4ade80]">
        <Paperclip className="size-[14px]" /> Attached
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation();
          input.current?.click();
        }}
        onKeyDown={(ev) => ev.stopPropagation()}
        className="inline-flex h-7 items-center gap-1.5 rounded-[8px] border border-dashed border-[#f0b46b] px-2 text-[12px] font-semibold text-[#b45309] transition-colors outline-none hover:border-solid hover:bg-[#fffbeb] focus-visible:ring-3 focus-visible:ring-[#f59e0b]/25 dark:border-[#d97706]/50 dark:text-[#fbbf24] dark:hover:bg-[#d97706]/10"
      >
        <Camera className="size-[13px]" /> Add photo
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onClick={(ev) => ev.stopPropagation()}
        onChange={(ev) => {
          const f = ev.target.files?.[0];
          if (f) onAttach(e, f);
          ev.target.value = "";
        }}
      />
    </>
  );
}

/** The footer's nudge: "4 without a receipt", which opens just those expenses. */
/** The ⋮ button at the end of a row: edit the expense, or delete it after a confirm. */
function RowMenu({ e, onEdit, onDelete }: { e: Expense; onEdit: (e: Expense) => void; onDelete: (e: Expense) => void }) {
  const [asking, setAsking] = useState(false);
  // sits flush right, so the dots line up under the right edge of the "Action" heading
  return (
    <span className="-mr-[7px] flex justify-end" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Actions for ${e.what}`} className="grid size-8 place-items-center rounded-[9px] text-[#a8a29e] transition-colors outline-none hover:bg-[#f5f3f1] hover:text-[#44403c] focus-visible:ring-2 focus-visible:ring-[#ea580c]/30 data-[state=open]:bg-[#f5f3f1] data-[state=open]:text-[#44403c] dark:hover:bg-white/[0.07] dark:hover:text-white dark:data-[state=open]:bg-white/[0.07]">
            <EllipsisVertical className="size-[17px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="w-40 rounded-[12px] p-1.5">
          <DropdownMenuItem onSelect={() => onEdit(e)} className="h-9 gap-2.5 rounded-[8px] text-[13px] font-medium">
            <Pencil className="size-4 text-[#78716c] dark:text-muted-foreground" /> Edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAsking(true)} className="h-9 gap-2.5 rounded-[8px] text-[13px] font-medium text-[#b42318] focus:bg-[#fef3f2] focus:text-[#b42318] dark:text-[#f97066] dark:focus:bg-[#f97066]/10">
            <Trash2 className="size-4 text-current" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this expense?</AlertDialogTitle>
            <AlertDialogDescription>
              {e.what} · {rs(e.amount)} will be removed from expenses and reports. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => onDelete(e)} className="bg-[#d92d20] text-white hover:bg-[#b42318]">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </span>
  );
}

function MissingReceipts({ n, href, onClick }: { n: number; href?: string; onClick?: () => void }) {
  const body = (
    <>
      <b className="font-semibold text-[#b45309] dark:text-amber-300">{n}</b> without a receipt
    </>
  );
  const look = "ml-auto rounded-full decoration-[#d6d3d1] underline-offset-4 outline-none transition-colors hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-[#f26b2a]/20 dark:decoration-white/25";
  if (href) return <Link href={href} className={look}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={look}>{body}</button>;
  return <span className="ml-auto">{body}</span>;
}

/** An invisible line under the rows: when it comes near the screen, the next batch of rows is drawn. */
const PAGE_BTN =
  "inline-flex h-9 items-center gap-1 rounded-full border border-[#ece8e4] bg-white px-3.5 text-[13px] font-semibold transition-colors hover:border-[#f2c3a5] hover:bg-[#fff8f3] hover:text-[#c2410c] disabled:pointer-events-none disabled:opacity-40 dark:border-white/10 dark:bg-white/[0.04] dark:hover:text-[#fdba74]";


export function ExpenseTable({
  groups,
  tab,
  onTab,
  counts,      
  selected,
  now,
  onOpen,
  onAttach, 
  onEdit,
  onDelete,
  total,
  page,
  pages,
  perPage,
  onPage,
  onPerPage,
  periodLabel,
  onClear,
  filtered,
  preview,
  viewAllHref,
  branchName,
}: {
  groups: DayGroup[];
  tab: TabId;
  onTab: (t: TabId) => void;
  counts: Record<TabId, number>;
  selected: string | null;
  now: number;
  onOpen: (e: Expense) => void;
  onEdit: (e: Expense) => void;
  onDelete: (e: Expense) => void;
  onAttach: (e: Expense, file: File) => void;
  total: number;
  /** rows are drawn in batches as the end of the list scrolls near, so a long range stays quick */
  page: number;
  pages: number;
  perPage: number;
  onPage: (p: number) => void;
  onPerPage: (n: number) => void;
  periodLabel: string;
  onClear: () => void;
  filtered: boolean;
  /** the short list on the Expenses page: a few latest days, no filters, a "View all" link to the full page */
  preview?: boolean;
  viewAllHref?: string;
  branchName?: string;
}) {
  return (
    <section className={cn(CARD, "@container min-w-0 overflow-clip")}>
      {/* what this section is, for someone seeing it the first time */}
      <div className={cn("flex items-start gap-3 px-[22px] pt-5", "pb-1")}>
        <div className="mr-auto min-w-0">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Expense details</h2>
          <p className="text-[12.5px] text-muted-foreground">
            {preview ? `Latest expenses ${periodLabel}` : `Every expense recorded ${periodLabel}, newest first`} · {total} {total === 1 ? "entry" : "entries"}
          </p>
        </div>
        {preview && viewAllHref && (
          <Link href={viewAllHref} className={cn(OUTLINE_SM, "shrink-0 font-semibold")}>
            View all <ArrowRight className="size-3.5" />
          </Link>
        )}
      </div>
      {/* tabs and filters */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#f1eeeb] px-4 py-3.5 dark:border-white/[0.06]">
        <div role="tablist" aria-label="Show" className="flex max-w-full overflow-x-auto rounded-full border border-[#ece8e4] bg-[#faf8f5] p-[3px] [scrollbar-width:none] dark:border-white/10 dark:bg-white/[0.03]">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => onTab(t.id)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
                tab === t.id && "bg-white font-semibold text-foreground shadow-[0_1px_3px_rgba(28,25,23,0.12)] dark:bg-white/10",
              )}
            >
              {t.label}
              {t.id === "unpaid" && counts.unpaid > 0 && (
                <span className="rounded-full bg-[#fff7e6] px-1.5 text-[11px] leading-[18px] font-semibold text-[#b45309] tabular-nums dark:bg-amber-500/15 dark:text-amber-300">{counts.unpaid}</span>
              )}
              {t.id === "receipt" && counts.receipt > 0 && (
                <span className="rounded-full bg-[#fff1e8] px-1.5 text-[11px] leading-[18px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">{counts.receipt}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {groups.length ? (
        <>
          {/* the table, from tablet width up */}
          <table className="data-table hidden w-full table-fixed border-collapse md:table">
            <thead>
              <tr className={cn(preview && "border-t border-[#f0ece8] dark:border-white/[0.06]")}>
                <th className={cn(TH, EDGE_L, "w-[124px]")}>Date</th>
                <th className={cn(TH, "!text-left")}><span className="ml-12 inline-block">Expense</span></th>
                <th className={cn(TH, HIDE.cat, "w-[136px] !text-left")}>Category</th>
                <th className={cn(TH, HIDE.branch, "w-[108px] !text-left")}>Branch</th>
                <th className={cn(TH, HIDE.pay, "w-[156px] !text-left")}>Paid from</th>
                <th className={cn(TH, HIDE.by, "w-[136px] !text-left")}>Added by</th>
                <th className={cn(TH, "w-[128px] !text-left")}>Receipt</th>
                <th className={cn(TH, "w-[128px] !text-right")}>Amount</th>
                <th className={cn(TH, EDGE_R, "w-[104px] !text-right")}>
                  Action
                </th>
              </tr>
            </thead>
            {groups.map((g) => {
              return (
                <tbody key={g.key}>
                  {g.items.map((e) => {
                    const on = selected === e.id;
                    return (
                      <tr
                        key={e.id}
                        tabIndex={0}
                        aria-selected={on}
                        onClick={() => onOpen(e)}
                        onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), onOpen(e))}
                        className={cn(
                          "cursor-pointer transition-colors outline-none hover:bg-[#fcfbfa] focus-visible:bg-[#fcfbfa] dark:border-white/[0.05] dark:hover:bg-white/[0.03] dark:focus-visible:bg-white/[0.03]",
                          on && "bg-[#fff7f1] hover:bg-[#fff7f1] dark:bg-[#f26b2a]/10 dark:hover:bg-[#f26b2a]/10",
                        )}
                      >
                        <td className={cn(TD, EDGE_L, "tabular-nums", on && "shadow-[inset_3px_0_0_#ea580c]")}>
                          <span className="block text-[13px] font-semibold whitespace-nowrap">{dateOf(e.at, now)}</span>
                          <span className="block text-[12px] text-muted-foreground">{timeOf(e.at)}</span>
                        </td>
                        <td className={cn(TD, "!text-left")}>
                          <span className="flex min-w-0 items-center gap-3">
                            <CatIcon cat={e.cat} className={TILE} />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold tracking-[-0.01em]">{e.what}</span>
                              <span className="block truncate text-[12.5px] text-muted-foreground">{e.vendor}</span>
                            </span>
                          </span>
                        </td>
                        <td className={cn(TD, HIDE.cat, "truncate !text-left text-[#44403c] dark:text-white/75")}>{catOf(e.cat).name}</td>
                        <td className={cn(TD, HIDE.branch, "!text-left")}>
                          <span className="inline-flex h-6 max-w-full items-center truncate rounded-[7px] bg-[#f5f3f1] px-2 text-[12px] font-medium text-[#57534e] dark:bg-white/[0.07] dark:text-white/70">{branchLabel(e.branch, branchName)}</span>
                        </td>
                        <td className={cn(TD, HIDE.pay, "!text-left")}>
                          <PayTag e={e} className="max-w-full" />
                        </td>
                        <td className={cn(TD, HIDE.by)}>
                          <span className="flex min-w-0 items-center justify-start gap-2 text-[#44403c] dark:text-white/75">
                            <Person name={e.by} size="size-6" />
                            <span className="truncate">{firstName(e.by)}</span>
                          </span>
                        </td>
                        <td className={cn(TD, "!text-left")}>
                          <Receipt e={e} onAttach={onAttach} />
                        </td>
                        <td className={cn(TD, "!text-right")}>
                          <span className="block text-[14px] font-semibold tracking-[-0.01em] tabular-nums">{rs(e.amount)}</span>
                        </td>
                        <td className={cn(TD, EDGE_R)}>
                          <RowMenu e={e} onEdit={onEdit} onDelete={onDelete} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>

          {/* the same expenses as a list on phones, under the same day bands */}
          <div className="md:hidden">
            {groups.map((g) => {
              return (
                <div key={g.key}>
                  {g.items.map((e) => (
                    <button key={e.id} type="button" onClick={() => onOpen(e)} className="flex w-full items-center gap-3 border-b border-[#f5f3f0] px-4 py-3 text-left last:border-b-0 dark:border-white/[0.05]">
                      <CatIcon cat={e.cat} className={cn("size-9", TILE)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold">{e.what}</span>
                        <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">
                          {dateOf(e.at, now)}, {timeOf(e.at)} · {e.vendor}
                          {!e.receipt && <span className="font-medium text-[#b45309] dark:text-amber-300"> · no receipt</span>}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block text-[14px] font-semibold tabular-nums">{rs(e.amount)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>

          {/* pages */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-[#f1eeeb] px-[22px] py-3.5 text-[13px] tabular-nums dark:border-white/[0.06]">
            <span className="text-muted-foreground">
              Showing <b className="font-semibold text-foreground">{page * perPage + 1}–{Math.min(total, (page + 1) * perPage)}</b> of <b className="font-semibold text-foreground">{total}</b> · {periodLabel}
            </span>
            {counts.receipt > 0 && tab !== "receipt" && <MissingReceipts n={counts.receipt} onClick={() => onTab("receipt")} />}
            <div className="ml-auto flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-2 text-muted-foreground">
                Show per page
                <span className="relative">
                  <select
                    value={perPage}
                    onChange={(e) => onPerPage(Number(e.target.value))}
                    aria-label="Rows per page"
                    className="h-9 cursor-pointer appearance-none rounded-full border border-[#ece8e4] bg-white pr-8 pl-3.5 text-[13px] font-semibold text-foreground outline-none hover:border-[#f2c3a5] focus-visible:ring-3 focus-visible:ring-[#f26b2a]/15 dark:border-white/10 dark:bg-white/[0.04]"
                  >
                    {[10, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-[#c2410c] dark:text-[#fdba74]" />
                </span>
              </label>
              <span className="px-1 text-muted-foreground">
                Page <b className="font-semibold text-foreground">{page + 1}</b> of {pages}
              </span>
              <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} className={PAGE_BTN}>
                <ChevronLeft className="size-4" /> Prev
              </button>
              <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className={PAGE_BTN}>
                Next <ChevronRight className="size-4" />
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center px-6 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">
            <ReceiptText className="size-5" />
          </span>
          <p className="mt-3 text-[14px] font-medium">{filtered ? "Nothing matches" : tab === "unpaid" ? "Nothing is owed" : tab === "receipt" ? "Every expense has its receipt" : "No expenses yet"}</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">{filtered ? "Try another search or clear the filters." : tab === "unpaid" ? "Every expense in this period is paid in full." : tab === "receipt" ? "Nice work, nothing to chase." : "Expenses you add show up here, newest first."}</p>
          {filtered && (
            <button type="button" onClick={onClear} className={cn(OUTLINE_SM, "mt-4 font-semibold")}>
              Clear filters
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** Category, paid-from and CSV download: they sit beside the period and search above the table. */
export function ExpenseFilters({
  cats,
  onCats,
  pays,
  onPays,
  catCounts,
  payCounts,
}: {
  cats: CatId[];
  onCats: (v: CatId[]) => void;
  pays: PayId[];
  onPays: (v: PayId[]) => void;
  catCounts: Map<CatId, number>;
  payCounts: Map<PayId, number>;
}) {
  return (
    <>
      <PickMenu
        label="Category"
        all="All categories"
        value={cats}
        onChange={onCats}
        options={CATEGORIES.map((c) => ({ id: c.id, name: c.name, n: catCounts.get(c.id) ?? 0, icon: <c.icon className="size-[15px] text-[#e2541b]" strokeWidth={1.9} /> }))}
      />
      <PickMenu
        label="Paid from"
        all="All payment methods"
        value={pays}
        onChange={onPays}
        options={(Object.keys(PAY) as PayId[]).map((p) => {
          const Icon = PAY[p].icon;
          return { id: p, name: PAY[p].name, n: payCounts.get(p) ?? 0, icon: <Icon className="size-[15px] text-[#a8a29e]" /> };
        })}
      />
    </>
  );
}

/** Downloads the list as a CSV file; sits beside "Add expense". */
export function ExportButton({ onExport }: { onExport: () => void }) {
  return (
    <button
        type="button"
        onClick={onExport}
        title="Download the list as a CSV file"
        className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-[#ece8e4] bg-white px-4 text-[13.5px] font-semibold text-[#44403c] transition-colors hover:border-[#f2c3a5] hover:bg-[#fff8f3] hover:text-[#c2410c] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.06]"
      >
        <Download className="size-4" /> Export
      </button>
  );
}
