"use client";

import { Layers, Undo2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { useTables, type LiveTable } from "./tables-store";
import { STATUS, TableIllustration, tableName } from "./floor-plan";
import type { AreaId } from "@/lib/pos-data";
import { cn } from "@/lib/utils";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";

/**
 * The delete popup used across the POS (same as Items): what is being deleted at the top, a plain
 * question, Cancel as the safe default and a red Delete. When something blocks the delete, `blocked`
 * turns it into a single "OK" with the reason.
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
              className="h-12 w-full rounded-full! border-0 bg-[#f4f4f5]! text-[14px] font-semibold text-[#18181b] shadow-none transition-colors hover:bg-[#e8e8ea]! focus-visible:ring-4 focus-visible:ring-[#18181b]/10 dark:bg-white/10! dark:text-white dark:hover:bg-white/15!"
            >
              OK
            </AlertDialogCancel>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 px-8 pt-8">
              <AlertDialogCancel
                autoFocus
                className="h-12 rounded-full! border-0 bg-[#f4f4f5]! text-[14px] font-semibold text-[#18181b] shadow-none transition-colors hover:bg-[#e8e8ea]! focus-visible:ring-4 focus-visible:ring-[#18181b]/10 dark:bg-white/10! dark:text-white dark:hover:bg-white/15!"
              >
                Cancel
              </AlertDialogCancel>
              <button
                type="button"
                onClick={onConfirm}
                className="h-12 rounded-full bg-[#dc2626] text-[14px] font-semibold text-white transition-colors hover:bg-[#c81e1e] focus-visible:ring-4 focus-visible:ring-red-500/25 focus-visible:outline-none active:bg-[#b91c1c]"
              >
                {confirmLabel}
              </button>
            </div>
            <p className="flex items-center justify-center gap-1.5 px-8 pt-5 pb-7 text-[12px] text-[#a1a1aa]">
              <Undo2 className="size-3.5" /> You&apos;ll have a few seconds to undo
            </p>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Delete one table. In use: the popup explains why it can't go yet. */
export function DeleteTableDialog({ table, onClose, onDeleted }: { table: LiveTable; onClose: () => void; onDeleted: () => void }) {
  const { removeTable, restoreTable } = useTables();
  const free = table.status === "available" || table.status === "cleaning";
  const visual = (
    <span className="grid h-[104px] w-[200px] place-items-center overflow-hidden rounded-[24px] bg-[#faf6f0] shadow-[0_10px_24px_-12px_rgba(24,24,27,0.35)] ring-1 ring-black/[0.06] dark:bg-white/[0.05]">
      <TableIllustration no={table.no} seats={table.seats} fit={{ w: 180, h: 92 }} wood />
    </span>
  );
  return (
    <ConfirmDeleteDialog
      visual={visual}
      title={free ? `Delete ${tableName(table.no)}?` : `${tableName(table.no)} is in use`}
      description={free ? "It'll be removed from the floor plan, the POS and bookings." : `It is ${STATUS[table.status].label.toLowerCase()} right now. Only this table is removed from the floor plan, the POS and bookings.`}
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

/** Delete a floor and its tables. Blocked while anybody is seated or booked on it, and for the last floor. */
export function DeleteFloorDialog({ id, onClose, onDeleted }: { id: AreaId; onClose: () => void; onDeleted: () => void }) {
  const { areas, tables, removeArea, restoreArea } = useTables();
  const floor = areas.find((a) => a.id === id);
  if (!floor) return null;
  const mine = tables.filter((t) => t.area === id);
  const busy = mine.filter((t) => t.status !== "available" && t.status !== "cleaning");
  const reason = areas.length <= 1 ? "You need at least one floor." : null;
  const inUse = busy.length ? `${busy.map((t) => t.no).join(", ")} ${busy.length > 1 ? "are" : "is"} in use right now. ` : "";
  const visual = (
    <span className="grid size-[84px] place-items-center rounded-[24px] bg-[#faf6f0] text-[#8a6a45] shadow-[0_10px_24px_-12px_rgba(24,24,27,0.35)] ring-1 ring-black/[0.06] dark:bg-white/[0.05] dark:text-white/70">
      <Layers className="size-9" strokeWidth={1.6} />
    </span>
  );
  return (
    <ConfirmDeleteDialog
      visual={visual}
      blocked={!!reason}
      title={reason ? `${floor.name} can't be deleted` : `Delete ${floor.name}?`}
      description={reason ?? `${inUse}It'll be removed${mine.length ? ` with its ${mine.length} table${mine.length > 1 ? "s" : ""}` : ""}. Orders already placed stay as they are.`}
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

/** Delete several tables at once. One popup, one Undo that brings them all back. */
export function DeleteTablesDialog({ tables, onClose, onDeleted }: { tables: LiveTable[]; onClose: () => void; onDeleted: () => void }) {
  const { removeTable, restoreTable } = useTables();
  const inUse = tables.filter((t) => t.status !== "available" && t.status !== "cleaning");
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
  return (
    <ConfirmDeleteDialog
      visual={visual}
      title={`Delete ${tables.length} tables?`}
      description={`${inUse.length ? `${inUse.length} of them ${inUse.length > 1 ? "are" : "is"} in use right now. ` : ""}Only the selected tables are removed from the floor plan, the POS and bookings.`}
      onClose={onClose}
      onConfirm={() => {
        const removed = tables.map((t) => removeTable(t.no)).filter((t): t is NonNullable<typeof t> => !!t);
        if (removed.length) {
          toast.success(`${removed.length} tables deleted`, {
            description: "Removed from the floor plan and the POS.",
            action: {
              label: "Undo",
              onClick: () => {
                removed.forEach(restoreTable);
                toast.success(`${removed.length} tables are back`);
              },
            },
          });
        }
        onDeleted();
      }}
    />
  );
}
