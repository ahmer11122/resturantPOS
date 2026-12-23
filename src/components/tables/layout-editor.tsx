"use client";

import { useState } from "react";
import { toast } from "@/lib/toast";
import { Armchair, Hand, Layers, Minus, MousePointerClick, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MAX_SEATS, MIN_SEATS, SEAT_PRESETS } from "@/lib/floor-layout";
import type { AreaId } from "@/lib/pos-data";
import { cn } from "@/lib/utils";
import { useTables, type LiveTable } from "./tables-store";
import { STATUS, tableName } from "./floor-plan";
import { DeleteFloorDialog, DeleteTableDialog } from "./confirm-delete-dialog";

const PRIMARY =
  "rounded-full bg-gradient-to-b from-[#f2702f] to-[#c2410c] text-white shadow-[0_8px_18px_-10px_rgba(194,65,12,0.9)] hover:brightness-110 disabled:opacity-50 dark:bg-none dark:bg-[#e8601f] dark:shadow-none";

const TABLES_PRIMARY =
  "rounded-full bg-[#ea580c] text-white hover:bg-[#c2410c] active:scale-[0.97] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] disabled:opacity-50";

const PRESS =
  "active:scale-[0.97] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]";

/* ---------------------------------------------------------------- seats */

export function SeatPicker({ value, onChange, min = MIN_SEATS }: { value: number; onChange: (n: number) => void; min?: number }) {
  const set = (n: number) => onChange(Math.min(MAX_SEATS, Math.max(min, MIN_SEATS, n)));
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => set(value - 1)}
          disabled={value <= min}
          aria-label="Fewer seats"
          className="grid size-10 place-items-center rounded-full border transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95 disabled:opacity-40"
        >
          <Minus className="size-4" />
        </button>
        <div className="flex min-w-20 flex-col items-center leading-none">
          <span className="text-2xl font-semibold tabular-nums">{value}</span>
          <span className="mt-1 text-[11px] text-muted-foreground">seat{value === 1 ? "" : "s"}</span>
        </div>
        <button
          type="button"
          onClick={() => set(value + 1)}
          disabled={value >= MAX_SEATS}
          aria-label="More seats"
          className="grid size-10 place-items-center rounded-full border transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95 disabled:opacity-40"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {SEAT_PRESETS.map((n) => (
          <button
            key={n}
            type="button"
            disabled={n < min}
            aria-pressed={value === n}
            onClick={() => set(n)}
            className={cn(
              "h-8 min-w-11 rounded-full border px-3 text-xs font-medium tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 disabled:opacity-35",
              value === n ? "border-transparent bg-[#ea580c] text-white" : "hover:bg-muted",
            )}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FloorSelect({ id, value, onChange }: { id?: string; value: AreaId; onChange: (id: AreaId) => void }) {
  const { areas } = useTables();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="h-10 w-full rounded-xl">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {areas.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Table numbers are short codes like T13 or F4; they must be unique across every floor. */
export function useNumberCheck(current?: string) {
  const { tables } = useTables();
  return (raw: string) => {
    const no = raw.trim().toUpperCase();
    if (!no) return "Give the table a number";
    if (!/^[A-Z0-9-]{1,6}$/.test(no)) return "Use up to 6 letters or digits, e.g. T13";
    if (no !== current && tables.some((t) => t.no.toUpperCase() === no)) return `${no} is already used`;
    return null;
  };
}

/* ---------------------------------------------------------------- floors */

export function FloorDialog({
  open,
  onOpenChange,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** the floor being renamed; omit to add a new one */
  editing?: { id: AreaId; name: string };
  onSaved: (id: AreaId) => void;
}) {
  const { areas, addArea, renameArea } = useTables();
  const [name, setName] = useState(editing?.name ?? "");
  const [tried, setTried] = useState(false);
  const clean = name.trim();
  const clash = areas.some((a) => a.id !== editing?.id && a.name.toLowerCase() === clean.toLowerCase());
  const error = !clean ? "Give the floor a name" : clean.length > 24 ? "Keep it under 24 characters" : clash ? "A floor with this name already exists" : null;
  const showError = Boolean(error && (name || tried));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (error) {
      document.getElementById("floor-name")?.focus();
      return;
    }
    if (editing) {
      renameArea(editing.id, clean);
      toast.success(`Renamed to ${clean}`);
      onSaved(editing.id);
    } else {
      const id = addArea(clean);
      toast.success(`${clean} added`, { description: "Now add its tables." });
      onSaved(id);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-3xl sm:max-w-sm">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{editing ? "Rename floor" : "Add a floor"}</DialogTitle>
            <DialogDescription>{editing ? "The new name shows everywhere tables are listed." : "A floor, hall or seating area, e.g. First floor, Terrace or VIP room."}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5 py-1">
            <Label htmlFor="floor-name">Name</Label>
            <Input
              id="floor-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. First floor"
              className="h-10 rounded-xl"
              aria-invalid={showError}
              aria-describedby={showError ? "floor-name-error" : undefined}
            />
            {showError && (
              <p id="floor-name-error" className="text-xs text-[#b91c1c] dark:text-[#fca5a5]">
                {error}
              </p>
            )}
            {!editing && (
              <div className="flex flex-wrap gap-1.5 pt-1.5">
                {["First floor", "Terrace", "VIP room", "Garden"].filter((s) => !areas.some((a) => a.name === s)).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setName(s)}
                    className={cn("h-7 rounded-full border px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground", PRESS)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className={cn("rounded-full", PRESS)} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className={TABLES_PRIMARY}>
              {editing ? "Save" : "Add floor"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Delete floor" button; the popup confirms, or explains why the floor can't go yet. */
export function DeleteFloorButton({ id, onDeleted }: { id: AreaId; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className={cn("rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive", PRESS)} onClick={() => setOpen(true)}>
        <Trash2 /> Delete floor
      </Button>
      {open && (
        <DeleteFloorDialog
          id={id}
          onClose={() => setOpen(false)}
          onDeleted={() => {
            setOpen(false);
            onDeleted();
          }}
        />
      )}
    </>
  );
}

/* ---------------------------------------------------------------- right panel */

/** Edit one table: number, seats, floor, or remove it. */
export function TableEditor({ table, onClose, onRenamed }: { table: LiveTable; onClose: () => void; onRenamed: (no: string) => void }) {
  const { editTable, areas } = useTables();
  const [removing, setRemoving] = useState(false);
  const check = useNumberCheck(table.no);
  const [no, setNo] = useState(table.no);
  const [seats, setSeats] = useState(table.seats);
  const [floor, setFloor] = useState(table.area);
  const free = table.status === "available" || table.status === "cleaning";
  const seated = table.status === "occupied" || table.status === "billing" ? (table.guests ?? 0) : 0;
  const minSeats = Math.max(MIN_SEATS, seated, table.status === "reserved" ? (table.reservation?.guests ?? 0) : 0);
  const error = check(no);
  const dirty = no.trim().toUpperCase() !== table.no || seats !== table.seats || floor !== table.area;
  const s = STATUS[table.status];

  const save = () => {
    if (error) return;
    const code = no.trim().toUpperCase();
    editTable(table.no, { no: code, seats, area: floor });
    toast.success(`${tableName(code)} updated`, { description: `${seats} seats · ${areas.find((a) => a.id === floor)?.name}` });
    if (code !== table.no) onRenamed(code);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3 border-b p-5">
        <div>
          <p className="text-xs text-muted-foreground">Edit table</p>
          <h2 className="text-2xl font-semibold tracking-tight">{tableName(table.no)}</h2>
          <span className={cn("mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", s.chip)}>
            <span className={cn("size-1.5 rounded-full", s.dot)} />
            {s.label}
          </span>
        </div>
        <Button variant="ghost" size="icon" className={cn("size-11 rounded-full lg:size-10", PRESS)} onClick={onClose} aria-label="Close table editor">
          <X />
        </Button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto overscroll-contain p-5">
        <div className="grid gap-1.5">
          <Label htmlFor="edit-no">Table number</Label>
          <Input
            id="edit-no"
            value={no}
            disabled={!free}
            onChange={(e) => setNo(e.target.value.toUpperCase())}
            className="h-10 rounded-xl font-semibold uppercase"
            aria-invalid={!!error}
            aria-describedby={error || !free ? "edit-no-msg" : undefined}
          />
          {error ? (
            <p id="edit-no-msg" className="text-xs text-[#b91c1c] dark:text-[#fca5a5]">
              {error}
            </p>
          ) : (
            !free && (
              <p id="edit-no-msg" className="text-xs text-muted-foreground">
                The number can change once the table is free.
              </p>
            )
          )}
        </div>

        <div className="grid gap-2">
          <Label>Seating</Label>
          <SeatPicker value={seats} onChange={setSeats} min={minSeats} />
          {minSeats > MIN_SEATS && <p className="text-xs text-muted-foreground">At least {minSeats} while this party is here.</p>}
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="edit-floor">Floor</Label>
          <FloorSelect id="edit-floor" value={floor} onChange={setFloor} />
        </div>

        <p className="flex items-start gap-2 rounded-2xl bg-muted/60 p-3 text-xs text-muted-foreground">
          <Hand className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> Drag the table on the plan, or nudge with arrow keys (Shift for 40px).
        </p>
      </div>

      <div className="flex items-center gap-2 border-t p-4">
        <Button variant="ghost" className={cn("rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive", PRESS)} onClick={() => setRemoving(true)}>
          <Trash2 /> Remove
        </Button>
        {removing && (
          <DeleteTableDialog
            table={table}
            onClose={() => setRemoving(false)}
            onDeleted={() => {
              setRemoving(false);
              onClose();
            }}
          />
        )}
        <Button className={cn(TABLES_PRIMARY, "ml-auto h-10 px-5")} disabled={!dirty || !!error} onClick={save}>
          Save changes
        </Button>
      </div>
    </div>
  );
}

/** Edit mode with nothing selected: what you can do, and this floor at a glance. */
export function EditIntro({ area, onAddTable, onAddFloor }: { area: AreaId; onAddTable: () => void; onAddFloor: () => void }) {
  const { tables, areas } = useTables();
  const floor = areas.find((a) => a.id === area);
  const mine = tables.filter((t) => t.area === area);
  const steps = [
    { icon: Layers, text: "Add a floor for every hall, level or terrace." },
    { icon: Armchair, text: "Add tables and choose seats for each." },
    { icon: Hand, text: "Drag tables or nudge with arrow keys (Shift for 40px)." },
    { icon: MousePointerClick, text: "Select a table to change its number, seats or floor." },
  ];
  return (
    <div className="flex h-full flex-col gap-6 p-5">
      <div>
        <p className="text-xs text-muted-foreground">Editing layout</p>
        <h2 className="text-2xl font-semibold tracking-tight">{floor?.name}</h2>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-2xl border p-3">
            <p className="text-xs text-muted-foreground">Tables</p>
            <p className="text-xl font-semibold tabular-nums">{mine.length}</p>
          </div>
          <div className="rounded-2xl border p-3">
            <p className="text-xs text-muted-foreground">Seats</p>
            <p className="text-xl font-semibold tabular-nums">{mine.reduce((a, t) => a + t.seats, 0)}</p>
          </div>
        </div>
      </div>
      <ul className="space-y-3">
        {steps.map((s) => (
          <li key={s.text} className="flex items-start gap-3 text-sm text-muted-foreground">
            <span className="grid size-8 shrink-0 place-items-center rounded-full border border-[#f6dccb] bg-[#fff6f0] text-[#c2410c] dark:border-[#f26b2a]/25 dark:bg-[#f26b2a]/10 dark:text-[#ff8a4c]">
              <s.icon className="size-4" aria-hidden="true" />
            </span>
            <span className="pt-1.5">{s.text}</span>
          </li>
        ))}
      </ul>
      <div className="mt-auto grid gap-2">
        <Button className={cn(TABLES_PRIMARY, "h-11")} onClick={onAddTable}>
          <Plus /> Add table
        </Button>
        <Button variant="outline" className={cn("h-11 rounded-full", PRESS)} onClick={onAddFloor}>
          <Layers /> Add floor
        </Button>
      </div>
    </div>
  );
}

export { PRIMARY, TABLES_PRIMARY };
