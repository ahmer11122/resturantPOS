"use client";

import { Layers, Undo2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { useTables, type LiveTable } from "./tables-store";
import { STATUS, TableIllustration, tableName } from "./floor-plan";
import type { AreaId } from "@/lib/pos-data";
import { cn } from "@/lib/utils";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";

const isTableBusy = (t: LiveTable) =>
  Boolean(t.hasActiveOrder || t.status === "occupied" || t.status === "billing");

const listNames = (tables: LiveTable[]) =>
  new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(
    tables.map((t) => tableName(t.no)),
  );

/**
 * The delete popup used across the POS (same as Items): what is being deleted at the top, a plain
 * question, Cancel as the safe default and a red Delete. When something blocks the delete, `blocked`
 * turns it into a single "Close" with the reason.
 */
export function ConfirmDeleteDialog({
  visual,
  title,
  description,
  confirmLabel = "Delete",
  blocked = false,
  onConfirm,
  onClose,
}: {
  visual: React.ReactNode;
  title: string;
  description: string;
  confirmLabel?: string;
  blocked?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="block w-[calc(100%-2rem)] max-w-[400px] gap-0 overflow-hidden rounded-[28px] border-0 p-0 shadow-[0_24px_70px_-20px_rgba(24,24,27,0.45)] ring-1 ring-black/[0.06] data-[size=default]:max-w-[400px] data-[size=default]:sm:max-w-[400px] dark:ring-white/10">
        <div className="flex flex-col items-center px-8 pt-9 text-center">
          {visual}
          <AlertDialogTitle className="mt-6 text-[19px] leading-snug font-semibold tracking-[-0.02em] text-[#18181b] dark:text-white">{title}</AlertDialogTitle>
          <AlertDialogDescription className="mt-2 max-w-[32ch] text-[14px] leading-relaxed text-[#71717a] dark:text-white/60">{description}</AlertDialogDescription>
        </div>

        {/* actions: Cancel is the safe default */}
        {blocked ? (
          <div className="px-8 pt-8 pb-8">
            <AlertDialogCancel
              autoFocus
              className="h-12 w-full rounded-full! border-0 bg-[#f4f4f5]! text-[14px] font-semibold text-[#18181b] shadow-none transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#e8e8ea]! focus-visible:ring-4 focus-visible:ring-[#18181b]/10 active:scale-[0.97] dark:bg-white/10! dark:text-white dark:hover:bg-white/15!"
            >
              Close
            </AlertDialogCancel>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 px-8 pt-8">
              <AlertDialogCancel
                autoFocus
                className="h-12 rounded-full! border-0 bg-[#f4f4f5]! text-[14px] font-semibold text-[#18181b] shadow-none transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#e8e8ea]! focus-visible:ring-4 focus-visible:ring-[#18181b]/10 active:scale-[0.97] dark:bg-white/10! dark:text-white dark:hover:bg-white/15!"
              >
                Cancel
              </AlertDialogCancel>
              <button
                type="button"
                onClick={onConfirm}
                className="h-12 rounded-full bg-[#dc2626] text-[14px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#c81e1e] focus-visible:ring-4 focus-visible:ring-red-500/25 focus-visible:outline-none active:scale-[0.97] active:bg-[#b91c1c]"
              >
                {confirmLabel}
              </button>
            </div>
            <p className="flex items-center justify-center gap-1.5 px-8 pt-5 pb-7 text-[12px] text-[#71717a] dark:text-white/55">
              <Undo2 className="size-3.5" aria-hidden="true" /> You&apos;ll have a few seconds to undo
            </p>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Delete one table. Blocked while a party is seated or an open order exists. */
export function DeleteTableDialog({ table, onClose, onDeleted }: { table: LiveTable; onClose: () => void; onDeleted: () => void }) {
  const { removeTable, restoreTable } = useTables();
  const busy = isTableBusy(table);
  const reserved = table.status === "reserved";
  const visual = (
    <span className="grid h-[104px] w-[200px] place-items-center overflow-hidden rounded-[24px] bg-[#faf6f0] shadow-[0_10px_24px_-12px_rgba(24,24,27,0.35)] ring-1 ring-black/[0.06] dark:bg-white/[0.05]">
      <TableIllustration no={table.no} seats={table.seats} fit={{ w: 180, h: 92 }} wood />
    </span>
  );
  const description = busy
    ? table.hasActiveOrder && table.status !== "occupied" && table.status !== "billing"
      ? "This table still has an open order. Settle or move the order before deleting it."
      : `It is ${STATUS[table.status].label.toLowerCase()} right now. Clear or move the active party before deleting this table.`
    : reserved
      ? "It has a reservation right now. Deleting it removes the table from the floor plan, the POS and bookings."
      : "It'll be removed from the floor plan, the POS and bookings.";

  return (
    <ConfirmDeleteDialog
      visual={visual}
      blocked={busy}
      title={busy ? `${tableName(table.no)} is in use` : `Delete ${tableName(table.no)}?`}
      description={description}
      confirmLabel="Delete"
      onClose={onClose}
      onConfirm={() => {
        const removed = removeTable(table.no);
        if (removed) {
          toast.success(`${tableName(table.no)} deleted`, {
            description: "Removed from the floor plan and the POS.",
            action: {
              label: "Undo",
              onClick: () => {
                restoreTable(removed);
                toast.success(`${tableName(table.no)} is back`);
              },
            },
          });
        }
        onDeleted();
      }}
    />
  );
}

/** Delete a floor and its tables. Blocked while anybody is seated or has an open order on it, and for the last floor. */
export function DeleteFloorDialog({ id, onClose, onDeleted }: { id: AreaId; onClose: () => void; onDeleted: () => void }) {
  const { areas, tables, removeArea, restoreArea } = useTables();
  const floor = areas.find((a) => a.id === id);
  if (!floor) return null;
  const mine = tables.filter((t) => t.area === id);
  const busy = mine.filter(isTableBusy);
  const reserved = mine.filter((t) => t.status === "reserved" && !isTableBusy(t));
  const lastFloor = areas.length <= 1;
  const blocked = lastFloor || busy.length > 0;
  const reason = lastFloor
    ? "You need at least one floor."
    : busy.length > 0
      ? `${listNames(busy)} ${busy.length === 1 ? "has" : "have"} an active party or open order. Clear or move ${busy.length === 1 ? "it" : "them"} before deleting this floor.`
      : null;
  const reservedNote = reserved.length
    ? `${listNames(reserved)} ${reserved.length === 1 ? "has" : "have"} a reservation. `
    : "";
  const visual = (
    <span className="grid size-[84px] place-items-center rounded-[24px] bg-[#faf6f0] text-[#8a6a45] shadow-[0_10px_24px_-12px_rgba(24,24,27,0.35)] ring-1 ring-black/[0.06] dark:bg-white/[0.05] dark:text-white/70">
      <Layers className="size-9" strokeWidth={1.6} aria-hidden="true" />
    </span>
  );
  return (
    <ConfirmDeleteDialog
      visual={visual}
      blocked={blocked}
      title={blocked ? `${floor.name} can't be deleted` : `Delete ${floor.name}?`}
      description={reason ?? `${reservedNote}It'll be removed${mine.length ? ` with its ${mine.length} table${mine.length > 1 ? "s" : ""}` : ""}. Orders already placed stay as they are.`}
      confirmLabel="Delete"
      onClose={onClose}
      onConfirm={() => {
        const removed = removeArea(id);
        if (removed) {
          toast.success(`${floor.name} deleted`, {
            description: mine.length ? `${mine.length} table${mine.length > 1 ? "s" : ""} removed with it.` : undefined,
            action: {
              label: "Undo",
              onClick: () => {
                restoreArea(removed);
                toast.success(`${floor.name} is back`);
              },
            },
          });
        }
        onDeleted();
      }}
    />
  );
}

/** Delete several tables at once. Blocked if any selected table has an active party or open order. */
export function DeleteTablesDialog({ tables, onClose, onDeleted }: { tables: LiveTable[]; onClose: () => void; onDeleted: () => void }) {
  const { removeTable, restoreTable } = useTables();
  const busy = tables.filter(isTableBusy);
  const blocked = busy.length > 0;
  const reservedCount = tables.filter((t) => t.status === "reserved" && !isTableBusy(t)).length;
  const visual = (
    <div className="flex">
      {tables.slice(0, 3).map((t, n) => (
        <span
          key={t.no}
          className={cn("grid size-[72px] place-items-center rounded-[20px] bg-[#e3c9a2] text-[15px] font-semibold text-[#5a3d1c] ring-4 ring-white dark:bg-[#5a4630] dark:text-[#f3e3cb] dark:ring-popover", n > 0 && "-ml-6")}
          style={{ zIndex: 5 - n, rotate: `${(n - 1) * 6}deg` }}
        >
          {t.no}
        </span>
      ))}
      {tables.length > 3 && (
        <span className="-ml-6 grid size-[72px] place-items-center rounded-[20px] bg-[#18181b] text-[15px] font-semibold text-white ring-4 ring-white dark:bg-white dark:text-[#18181b] dark:ring-popover" style={{ zIndex: 1, rotate: "12deg" }}>
          +{tables.length - 3}
        </span>
      )}
    </div>
  );
  const title = blocked
    ? busy.length === 1
      ? `${tableName(busy[0].no)} is in use`
      : `${busy.length} selected tables are in use`
    : tables.length === 1
      ? `Delete ${tableName(tables[0].no)}?`
      : `Delete ${tables.length} tables?`;
  const description = blocked
    ? `${listNames(busy)} ${busy.length === 1 ? "has" : "have"} an active party or open order. Uncheck or clear ${busy.length === 1 ? "it" : "them"} before deleting.`
    : `${reservedCount ? `${reservedCount} selected ${reservedCount === 1 ? "table has" : "tables have"} a reservation. ` : ""}Only the selected tables are removed from the floor plan, the POS and bookings.`;

  return (
    <ConfirmDeleteDialog
      visual={visual}
      blocked={blocked}
      title={title}
      description={description}
      onClose={onClose}
      onConfirm={() => {
        const removed = tables.map((t) => removeTable(t.no)).filter((t): t is NonNullable<typeof t> => !!t);
        if (removed.length) {
          toast.success(removed.length === 1 ? `${tableName(removed[0].no)} deleted` : `${removed.length} tables deleted`, {
            description: "Removed from the floor plan and the POS.",
            action: {
              label: "Undo",
              onClick: () => {
                removed.forEach(restoreTable);
                toast.success(removed.length === 1 ? `${tableName(removed[0].no)} is back` : `${removed.length} tables are back`);
              },
            },
          });
        }
        onDeleted();
      }}
    />
  );
}
