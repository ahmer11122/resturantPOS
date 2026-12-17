"use client";

import { Check, Minus, Pencil, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { rs } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import type { LiveTable } from "./tables-store";
import { STATUS, tableName } from "./floor-plan";

const th = "sticky top-0 z-10 first:rounded-tl-[18px] last:rounded-tr-[18px]";

/** What is going on at a table, in one line. */
function detail(t: LiveTable, bill: number) {
  if (t.status === "occupied" || t.status === "billing") return `${t.guests} guests · ${t.mins}m${(t.mins ?? 0) > getSettings().turnTarget ? " (over target)" : ""} · ${rs(bill)}`;
  if (t.status === "reserved") return `${t.reservation?.name} · ${t.reservation?.at}`;
  if (t.status === "cleaning") return "Being reset";
  return "Ready to seat";
}

/** Round checkbox, ticked, empty or "some" (a dash). */
function Tick({ state, label, onClick }: { state: "on" | "off" | "some"; label: string; onClick: (e: React.MouseEvent) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "some" ? "mixed" : state === "on"}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "grid size-[22px] place-items-center rounded-[7px] border transition-colors",
        state === "off" ? "border-[#d4d4d8] bg-white hover:border-[#a1a1aa] dark:border-white/20 dark:bg-transparent" : "border-transparent bg-[#e8571c] text-white",
      )}
    >
      {state === "on" && <Check className="size-3.5" strokeWidth={3} />}
      {state === "some" && <Minus className="size-3.5" strokeWidth={3} />}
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
  onSelect: (no: string) => void;
  onPick: (no: string) => void;
  onPickAll: () => void;
  onClearPicks: () => void;
  onEdit: (t: LiveTable) => void;
  onDelete: (t: LiveTable) => void;
  onDeletePicked: () => void;
}) {
  if (!tables.length) {
    return <div className="grid place-items-center rounded-[18px] bg-white py-16 text-sm text-muted-foreground ring-1 ring-[#ececee] dark:bg-card dark:ring-white/[0.07]">No tables to show here.</div>;
  }
  const count = tables.filter((t) => picked.has(t.no)).length;
  const all = count === tables.length;
  const head: "on" | "off" | "some" = all ? "on" : count ? "some" : "off";

  return (
    <div className="rounded-[18px] bg-white ring-1 ring-[#ececee] max-lg:overflow-x-auto lg:overflow-clip dark:bg-card dark:ring-white/[0.07]">
      <table className="data-table w-full min-w-[760px] table-fixed">
        <colgroup>
          <col className="w-14" />
          <col className="w-[22%]" />
          <col className="w-[11%]" />
          <col className="w-[17%]" />
          <col />
          <col className="w-28" />
        </colgroup>
        <thead>
          <tr>
            <th className={cn(th, "pl-4")}>
              <Tick state={head} label={all ? "Unselect all" : "Select all"} onClick={() => (all ? onClearPicks() : onPickAll())} />
            </th>
            {count ? (
              // selection bar, in place of the column labels
              <th colSpan={5} className={cn(th, "pr-5 pl-1 font-normal tracking-normal normal-case")}>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-[#18181b] tabular-nums dark:text-white">{count} selected</span>
                  {!all && (
                    <button type="button" onClick={onPickAll} className="rounded-full px-2 py-1 text-[12.5px] font-medium text-[#c2410c] hover:bg-[#ffedd5] dark:text-[#fb923c] dark:hover:bg-[#ea580c]/15">
                      Select all {tables.length}
                    </button>
                  )}
                  <button type="button" onClick={onClearPicks} className="rounded-full px-2 py-1 text-[12.5px] font-medium text-[#71717a] hover:bg-black/[0.04] hover:text-[#18181b] dark:hover:bg-white/10 dark:hover:text-white">
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={onDeletePicked}
                    className="ml-auto flex h-8 items-center gap-1.5 rounded-full bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#c81e1e]"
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
          {tables.map((t) => {
            const s = STATUS[t.status];
            const on = selected === t.no;
            const isPicked = picked.has(t.no);
            return (
              <tr
                key={t.no}
                onClick={() => onSelect(t.no)}
                className={cn(
                  "group h-[72px] cursor-pointer transition-colors hover:bg-[#fafafa] dark:border-white/[0.06] dark:hover:bg-white/[0.03]",
                  on && "bg-[#fff6f0] hover:bg-[#fff6f0] dark:bg-[#f26b2a]/10",
                  isPicked && "bg-[#fff6f0]/70 dark:bg-[#f26b2a]/[0.07]",
                )}
              >
                <td className="pl-4" onClick={(e) => e.stopPropagation()}>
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
                  <span className="flex items-center gap-3">
                    <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl text-[13px] font-semibold", s.table, s.ink)}>{t.no}</span>
                    <span className="min-w-0 truncate text-[14px] font-semibold">{tableName(t.no)}</span>
                  </span>
                </td>
                <td>
                  <span className="inline-flex items-center gap-1.5 text-sm tabular-nums text-muted-foreground">
                    <UserRound className="size-3.5" /> {t.seats}
                  </span>
                </td>
                <td>
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", s.chip)}>
                    <span className={cn("size-1.5 rounded-full", s.dot)} />
                    {s.label}
                  </span>
                </td>
                <td className="truncate text-muted-foreground tabular-nums">{detail(t, billFor(t))}</td>
                <td>
                  <span className="flex items-center justify-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${tableName(t.no)}`}
                      className="size-9 rounded-full text-muted-foreground hover:text-foreground"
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
                      className="size-9 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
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
    </div>
  );
}
