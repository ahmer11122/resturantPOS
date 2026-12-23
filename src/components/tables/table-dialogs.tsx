"use client";

import { useState } from "react";
import { Pencil, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MIN_SEATS } from "@/lib/floor-layout";
import { cn } from "@/lib/utils";
import { useTables, type LiveTable } from "./tables-store";
import { STATUS, TableIllustration, tableName } from "./floor-plan";
import { FloorSelect, SeatPicker, TABLES_PRIMARY, useNumberCheck } from "./layout-editor";

const PRESS =
  "active:scale-[0.97] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]";
const PREVIEW_MAT =
  "bg-[#faf8f5] [background-image:radial-gradient(rgba(28,25,23,0.08)_1px,transparent_1px)] [background-size:16px_16px] dark:bg-white/[0.025] dark:[background-image:radial-gradient(rgba(255,255,255,0.08)_1px,transparent_1px)]";
const CLOSE_BTN =
  "grid size-9 shrink-0 place-items-center rounded-full border border-transparent text-muted-foreground transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-border hover:bg-muted hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/60";

/** Edit one table from the list: number, seats and floor, with a live picture of the table. */
export function EditTableDialog({ table, onClose, onRenamed }: { table: LiveTable; onClose: () => void; onRenamed: (no: string) => void }) {
  const { editTable, areas } = useTables();
  const check = useNumberCheck(table.no);
  const [no, setNo] = useState(table.no);
  const [seats, setSeats] = useState(table.seats);
  const [floor, setFloor] = useState(table.area);

  const free = table.status === "available" || table.status === "cleaning";
  const seated = table.status === "occupied" || table.status === "billing" ? (table.guests ?? 0) : 0;
  const minSeats = Math.max(MIN_SEATS, seated, table.status === "reserved" ? (table.reservation?.guests ?? 0) : 0);
  const code = no.trim().toUpperCase();
  const error = check(no);
  const dirty = code !== table.no || seats !== table.seats || floor !== table.area;
  const s = STATUS[table.status];
  const floorName = areas.find((a) => a.id === floor)?.name;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (error || !dirty) return;
    editTable(table.no, { no: code, seats, area: floor });
    toast.success(`${tableName(code)} updated`, { description: `${seats} seats · ${floorName}` });
    if (code !== table.no) onRenamed(code);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[760px]">
        <form onSubmit={save} className="grid max-h-[90svh] grid-rows-[auto_minmax(0,1fr)_auto]">
          <header className="flex items-center justify-between gap-4 border-b px-6 py-5">
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#f2c3a5]/65 bg-[#fff4ec] text-[#ea580c] dark:border-[#f26b2a]/25 dark:bg-[#f26b2a]/12 dark:text-[#ff8a4c]">
                <Pencil className="size-4.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-[18px] leading-tight font-semibold tracking-[-0.02em]">
                    Edit {tableName(table.no)}
                  </DialogTitle>
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium", s.chip)}>
                    <span className={cn("size-1.5 rounded-full", s.dot)} aria-hidden="true" />
                    {s.label}
                  </span>
                </div>
                <DialogDescription className="mt-0.5 text-[13px] text-muted-foreground">
                  Change the number, seats or floor.
                </DialogDescription>
              </div>
            </div>
            <DialogClose asChild>
              <button type="button" aria-label="Close dialog" className={CLOSE_BTN}>
                <X className="size-4" aria-hidden="true" />
              </button>
            </DialogClose>
          </header>

          <div className="grid min-h-0 overflow-y-auto overscroll-contain md:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-6 p-6">
              <div className="grid gap-1.5">
                <Label htmlFor="et-no">Table number</Label>
                <Input
                  id="et-no"
                  autoFocus={free}
                  value={no}
                  disabled={!free}
                  onChange={(e) => setNo(e.target.value.toUpperCase())}
                  aria-invalid={!!error}
                  aria-describedby={error || !free ? "et-no-msg" : undefined}
                  className="h-11 rounded-2xl font-semibold uppercase"
                />
                {error ? (
                  <p id="et-no-msg" className="text-xs text-[#b91c1c] dark:text-[#fca5a5]">
                    {error}
                  </p>
                ) : (
                  !free && (
                    <p id="et-no-msg" className="text-xs text-muted-foreground">
                      The number can change once the table is free.
                    </p>
                  )
                )}
              </div>
              <div className="grid gap-2">
                <Label>Seats</Label>
                <SeatPicker value={seats} onChange={setSeats} min={minSeats} />
                {minSeats > MIN_SEATS && <p className="text-xs text-muted-foreground">At least {minSeats} while this party is here.</p>}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="et-floor">Floor</Label>
                <FloorSelect id="et-floor" value={floor} onChange={setFloor} />
                {floor !== table.area && <p className="text-xs text-muted-foreground">It moves to the first free spot on {floorName}.</p>}
              </div>
            </div>

            <aside aria-label="Live preview" className={cn("flex flex-col border-t p-6 md:border-t-0 md:border-l", PREVIEW_MAT)}>
              <p className="text-xs font-medium text-muted-foreground">Live preview</p>
              <div className="my-3 grid flex-1 place-items-center">
                <TableIllustration key={seats} no={code || table.no} seats={seats} fit={{ w: 230, h: 190 }} wood />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">Drag it on the floor plan (Arrange tables) to move it around.</p>
            </aside>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="hidden items-center gap-1.5 text-[12px] text-[#71717a] sm:flex dark:text-white/55">
              <kbd className="rounded-md border border-[#e7e5e4] bg-background px-1.5 py-0.5 font-sans text-[11px] text-[#57534e] dark:border-white/10 dark:bg-white/5 dark:text-white/65">Esc</kbd> to close
              <span className="mx-1">·</span>
              <kbd className="rounded-md border border-[#e7e5e4] bg-background px-1.5 py-0.5 font-sans text-[11px] text-[#57534e] dark:border-white/10 dark:bg-white/5 dark:text-white/65">Enter</kbd> to save
            </p>
            <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
              <Button type="button" variant="outline" className={cn("h-10 rounded-full px-5", PRESS)} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" className={cn(TABLES_PRIMARY, "h-10 px-5")} disabled={!dirty || !!error}>
                Save changes
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
