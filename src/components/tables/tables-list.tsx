"use client";

import { Check, Clock3, Link2, Minus, Pencil, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { rs } from "@/lib/format";
import { useSettings } from "@/lib/use-settings";
import type { LiveTable } from "./tables-store";
import { STATUS, fmtDuration, tableName } from "./floor-plan";

const th = "sticky top-0 z-10 !text-[#57534e] dark:!text-white/65 first:rounded-tl-[18px] last:rounded-tr-[18px]";

/** Rounded checkbox with a 40×40px hit target wrapping a crisp 20×20px visual control. */
function Tick({ state, label, onClick }: { state: "on" | "off" | "some"; label: string; onClick: (e: React.MouseEvent) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "some" ? "mixed" : state === "on"}
      aria-label={label}
      onClick={onClick}
      className="group/tick inline-flex size-10 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]"
    >
      <span
        className={cn(
          "grid size-5 place-items-center rounded-[6px] border transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-active/tick:scale-95",
          state === "off"
            ? "border-[#d4d4d8] bg-white group-hover/tick:border-[#71717a] dark:border-white/25 dark:bg-transparent dark:group-hover/tick:border-white/45"
            : "border-transparent bg-[#e8571c] text-white",
        )}
      >
        {state === "on" && <Check className="size-3.5" strokeWidth={3} />}
        {state === "some" && <Minus className="size-3.5" strokeWidth={3} />}
      </span>
    </button>
  );
}

/**
 * The tables of one floor as a list, like the Items list: one row each, with edit and delete on the
 * right. Tick rows to act on several at once: the header turns into a bar with a Delete button.
 */
export function TablesList({
  tables,
  selected,
  picked,
  billFor,
  reservationFor,
  hasFilters = false,
  onResetFilters,
  footer,
  onSelect,
  onPick,
  onPickAll,
  onClearPicks,
  onEdit,
  onDelete,
  onDeletePicked,
}: {
  tables: LiveTable[];
  selected: string | null;
  picked: Set<string>;
  billFor: (t: LiveTable) => number;
  reservationFor?: (t: LiveTable) => { name: string; at: string; guests: number } | undefined;
  hasFilters?: boolean;
  onResetFilters?: () => void;
  footer?: React.ReactNode;
  onSelect: (no: string) => void;
  onPick: (no: string) => void;
  onPickAll: () => void;
  onClearPicks: () => void;
  onEdit: (t: LiveTable) => void;
  onDelete: (t: LiveTable) => void;
  onDeletePicked: () => void;
}) {
  const cfg = useSettings();

  if (!tables.length) {
    return (
      <div className="overflow-hidden rounded-[18px] bg-white ring-1 ring-[#ececee] dark:bg-card dark:ring-white/[0.07]">
        <div className="grid place-items-center gap-3 px-6 py-16 text-center">
          <p className="text-sm font-medium text-foreground">
            {hasFilters ? "No tables match your search or filter" : "No tables on this floor yet"}
          </p>
          <p className="max-w-sm text-xs text-[#71717a] dark:text-white/60">
            {hasFilters ? "Adjust your search query or clear the status filter to see all tables on this floor." : "Add a table to start seating guests here."}
          </p>
          {hasFilters && onResetFilters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onResetFilters}
              className="mt-1 h-9 rounded-full px-4 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            >
              Reset filters
            </Button>
          )}
        </div>
        {footer}
      </div>
    );
  }

  const sorted = [...tables].sort((a, b) => a.no.localeCompare(b.no, undefined, { numeric: true, sensitivity: "base" }));
  const tableNoById = new Map<string, string>();
  const childNosByParentId = new Map<string, string[]>();
  for (const tb of tables) {
    if (tb.id) tableNoById.set(tb.id, tb.no);
  }
  for (const tb of tables) {
    if (tb.mergedIntoTableId) {
      const list = childNosByParentId.get(tb.mergedIntoTableId) ?? [];
      list.push(tb.no);
      childNosByParentId.set(tb.mergedIntoTableId, list);
    }
  }
  const count = sorted.filter((t) => picked.has(t.no)).length;
  const all = count === sorted.length;
  const head: "on" | "off" | "some" = all ? "on" : count ? "some" : "off";

  return (
    <div className="rounded-[18px] bg-white ring-1 ring-[#ececee] max-lg:overflow-x-auto lg:overflow-clip dark:bg-card dark:ring-white/[0.07]">
      <table className="data-table w-full min-w-[760px] table-fixed">
        <colgroup>
          <col className="w-16" />
          <col className="w-[22%]" />
          <col className="w-[10%]" />
          <col className="w-[18%]" />
          <col />
          <col className="w-[124px]" />
        </colgroup>
        <thead>
          <tr>
            <th className={cn(th, "!pl-3")}>
              <Tick state={head} label={all ? "Unselect all" : "Select all"} onClick={() => (all ? onClearPicks() : onPickAll())} />
            </th>
            {count ? (
              // selection bar, in place of the column labels
              <th colSpan={5} className={cn(th, "pr-5 pl-1 font-normal tracking-normal normal-case")}>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-[#18181b] tabular-nums dark:text-white">{count} selected</span>
                  {!all && (
                    <button
                      type="button"
                      onClick={onPickAll}
                      className="rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[#c2410c] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#ffedd5] active:scale-[0.97] dark:text-[#fb923c] dark:hover:bg-[#ea580c]/15"
                    >
                      Select all {tables.length}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClearPicks}
                    className="rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[#52525b] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-black/[0.04] hover:text-[#18181b] active:scale-[0.97] dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={onDeletePicked}
                    className="ml-auto flex h-8 items-center gap-1.5 rounded-full bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#c81e1e] active:scale-[0.97]"
                  >
                    <Trash2 className="size-3.5" /> Delete {count}
                  </button>
                </div>
              </th>
            ) : (
              <>
                <th className={cn(th, "pl-1 !text-left")}>Table</th>
                <th className={th}>Seats</th>
                <th className={th}>Status</th>
                <th className={th}>Details</th>
                <th className={th}>Action</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {sorted.map((t) => {
            const s = STATUS[t.status];
            const on = selected === t.no;
            const isPicked = picked.has(t.no);
            const bill = billFor(t);
            const isSeated = t.status === "occupied" || t.status === "billing";
            const overTurn = isSeated && (t.mins ?? 0) > cfg.turnTarget;
            const liveRes = t.status === "reserved" ? (reservationFor?.(t) ?? t.reservation) : undefined;
            const mergedParentNo = t.mergedIntoTableId
              ? (tableNoById.get(t.mergedIntoTableId) ?? null)
              : null;
            const isMergedChild = Boolean(t.mergedIntoTableId);
            const mergedChildNos = t.id ? (childNosByParentId.get(t.id) ?? []) : [];

            return (
              <tr
                key={t.no}
                tabIndex={0}
                aria-selected={on}
                onClick={() => onSelect(t.no)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(t.no);
                  }
                }}
                className={cn(
                  "group h-[72px] cursor-pointer transition-colors hover:bg-[#fafafa] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#f26b2a] dark:border-white/[0.06] dark:hover:bg-white/[0.03]",
                  on && "bg-[#fff6f0] hover:bg-[#fff6f0] dark:bg-[#f26b2a]/10",
                  isPicked && "bg-[#fff6f0]/70 dark:bg-[#f26b2a]/[0.07]",
                )}
              >
                <td className="!pl-3" onClick={(e) => e.stopPropagation()}>
                  <Tick
                    state={isPicked ? "on" : "off"}
                    label={`${isPicked ? "Unselect" : "Select"} ${tableName(t.no)}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPick(t.no);
                    }}
                  />
                </td>
                <td className="pl-1 !text-left">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl text-[13px] font-semibold", s.table, s.ink)}>{t.no}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] font-semibold">{tableName(t.no)}</span>
                      {isMergedChild && (
                        <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-[#ffedd5] px-2 py-0.5 text-[10.5px] font-medium text-[#9a3412] dark:bg-[#ea580c]/20 dark:text-[#fdba74]">
                          <Link2 className="size-2.5 shrink-0" aria-hidden="true" />
                          {mergedParentNo ? `Merged into ${tableName(mergedParentNo)}` : "Merged"}
                        </span>
                      )}
                      {!isMergedChild && mergedChildNos.length > 0 && (
                        <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-[#ffedd5] px-2 py-0.5 text-[10.5px] font-medium text-[#9a3412] dark:bg-[#ea580c]/20 dark:text-[#fdba74]">
                          <Link2 className="size-2.5 shrink-0" aria-hidden="true" />
                          +{mergedChildNos.join(", ")}
                        </span>
                      )}
                    </span>
                  </span>
                </td>
                <td>
                  <span className="inline-flex items-center gap-1.5 text-sm text-[#52525b] tabular-nums dark:text-white/70">
                    <UserRound className="size-3.5 shrink-0" /> {t.seats}
                  </span>
                </td>
                <td>
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap", s.chip)}>
                    <span className={cn("size-1.5 shrink-0 rounded-full", s.dot)} />
                    {s.label}
                  </span>
                </td>
                <td className="text-[#52525b] tabular-nums dark:text-white/70">
                  {isSeated ? (
                    <span className="inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13.5px]">
                      <span className="truncate">
                        {t.guests ?? 0} guest{(t.guests ?? 0) === 1 ? "" : "s"} · {fmtDuration(t.mins, "full")} · {t.prepaid && bill === 0 ? "Paid before meal" : rs(bill)}
                      </span>
                      {overTurn && (
                        <span
                          title={`${fmtDuration(t.mins, "full")} seated · target ${cfg.turnTarget}m`}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[#92400e] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]"
                        >
                          <Clock3 className="size-3 shrink-0" strokeWidth={2} /> Over target
                        </span>
                      )}
                    </span>
                  ) : t.status === "reserved" ? (
                    <span className="truncate">{liveRes ? `${liveRes.name} · ${liveRes.at}` : "Reserved"}</span>
                  ) : t.status === "cleaning" ? (
                    "Being reset"
                  ) : (
                    "Ready to seat"
                  )}
                </td>
                <td>
                  <span className="flex items-center justify-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${tableName(t.no)}`}
                      className="size-10 rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-foreground active:scale-[0.95]"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(t);
                      }}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${tableName(t.no)}`}
                      className="size-10 rounded-full text-destructive transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.95]"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(t);
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {footer}
    </div>
  );
}
