"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Armchair, Layers, Minus, Move, Plus, Trash2, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MAX_SEATS, MIN_SEATS, SEAT_PRESETS } from "@/lib/floor-layout";
import type { AreaId } from "@/lib/pos-data";
import { cn } from "@/lib/utils";
import { useTables } from "./tables-store";
import { TableIllustration, tableName } from "./floor-plan";
import { TABLES_PRIMARY } from "./layout-editor";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const PRESS =
  "active:scale-[0.97] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]";
const PREVIEW_MAT =
  "bg-[#faf8f5] [background-image:radial-gradient(rgba(28,25,23,0.08)_1px,transparent_1px)] [background-size:16px_16px] dark:bg-white/[0.025] dark:[background-image:radial-gradient(rgba(255,255,255,0.08)_1px,transparent_1px)]";
const CLOSE_BTN =
  "grid size-9 shrink-0 place-items-center rounded-full border border-transparent text-muted-foreground transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-border hover:bg-muted hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/60";

export type AddMode = "tables" | "floor";

const MAX_BATCH = 12;
const FLOOR_IDEAS = ["First floor", "Terrace", "VIP room", "Garden", "Family hall", "Rooftop"];
const MODES = [
  { id: "tables" as const, Icon: Armchair, title: "Tables", hint: "Seats on a floor" },
  { id: "floor" as const, Icon: Layers, title: "Floor", hint: "Hall, level or terrace" },
];

/* ------------------------------------------------------------ numbering */

/** "T13" -> ["T", 13]; a code without trailing digits can't be counted up. */
function splitCode(code: string): [string, number] | null {
  const m = /^(.*?)(\d+)$/.exec(code);
  return m ? [m[1], Number(m[2])] : null;
}

/** Matches `addArea` prefix assignment in `tables-store.tsx` so the preview stays honest. */
function previewPrefix(name: string, taken: string[], count: number) {
  const words = name.trim().toUpperCase().replace(/[^A-Z ]/g, "").split(/\s+/).filter(Boolean);
  if (!words.length) return "—";
  const first = words[0];
  const candidates = [
    first[0],
    words.map((w) => w[0]).join("").slice(0, 2),
    first.slice(0, 2),
    ..."ABCDEGHJKLMNPQSUVWXYZ",
  ].filter((c): c is string => !!c);
  return candidates.find((c) => !taken.includes(c)) ?? `X${count}`;
}

/** One table being set up in the dialog. `no` is null until the user types their own number. */
interface Draft {
  id: number;
  seats: number;
  no: string | null;
}

/** Seat choices for one table: a stepper plus the common sizes. */
function SeatChoice({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const set = (n: number) => onChange(Math.min(MAX_SEATS, Math.max(MIN_SEATS, n)));
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
      <div className="flex h-10 items-center rounded-full border bg-background">
        <button
          type="button"
          aria-label="Fewer seats"
          disabled={value <= MIN_SEATS}
          onClick={() => set(value - 1)}
          className="grid size-10 place-items-center rounded-full transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95 disabled:opacity-35"
        >
          <Minus className="size-4" />
        </button>
        <span className="min-w-14 text-center text-sm font-semibold tabular-nums">{value} seats</span>
        <button
          type="button"
          aria-label="More seats"
          disabled={value >= MAX_SEATS}
          onClick={() => set(value + 1)}
          className="grid size-10 place-items-center rounded-full transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-95 disabled:opacity-35"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Seat presets">
        {SEAT_PRESETS.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === n}
            onClick={() => set(n)}
            className={cn(
              "h-8 min-w-9 rounded-full border px-2.5 text-xs font-medium tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95",
              value === n ? "border-transparent bg-foreground text-background" : "bg-background hover:bg-muted",
            )}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ dialog */

export function AddLayoutDialog({
  open,
  onOpenChange,
  initialMode = "tables",
  area,
  onTablesAdded,
  onFloorAdded,
  onArrange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialMode?: AddMode;
  /** the floor that's open on the plan; new tables go here by default */
  area: AreaId;
  onTablesAdded: (floor: AreaId, first: string) => void;
  onFloorAdded: (floor: AreaId) => void;
  /** leave the dialog and drag tables around on the plan */
  onArrange: () => void;
}) {
  const { tables, areas, addArea, addTable, nextNumber } = useTables();
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<AddMode>(initialMode);
  const [keySwitched, setKeySwitched] = useState(false);
  const tabRefs = useRef<Partial<Record<AddMode, HTMLButtonElement | null>>>({});
  const listEndRef = useRef<HTMLDivElement>(null);

  /* ---- tables: every table has its own seats, number and preview ---- */
  const [chosenFloor, setFloor] = useState<AreaId>(area);
  const floor = areas.some((a) => a.id === chosenFloor) ? chosenFloor : (areas[0]?.id ?? area);
  const [drafts, setDrafts] = useState<Draft[]>([{ id: 1, seats: 4, no: null }]);
  const [tried, setTried] = useState(false);
  const floorName = areas.find((a) => a.id === floor)?.name ?? "";

  // numbers are handed out in order: the floor's next free number, then the next one after it, ...
  const used = new Set(tables.map((t) => t.no.toUpperCase()));
  const base = splitCode(nextNumber(floor));
  const codes: string[] = [];
  const taken = new Set(used);
  drafts.forEach((d) => {
    if (d.no !== null) taken.add(d.no.trim().toUpperCase());
  });
  let counter = base?.[1] ?? 1;
  drafts.forEach((d) => {
    if (d.no !== null) {
      codes.push(d.no.trim().toUpperCase());
      return;
    }
    while (base && taken.has(`${base[0]}${counter}`)) counter++;
    const code = base ? `${base[0]}${counter}` : "";
    taken.add(code);
    codes.push(code);
  });

  const errorFor = (i: number) => {
    const c = codes[i];
    if (!c) return "Give the table a number";
    if (!/^[A-Z0-9-]{1,6}$/.test(c)) return "Use up to 6 letters or digits, e.g. T13";
    if (used.has(c)) return `${c} is already used`;
    if (codes.indexOf(c) !== i) return `${c} is used twice here`;
    return null;
  };
  const hasError = codes.some((_, i) => errorFor(i));

  const patch = (id: number, p: Partial<Draft>) => setDrafts((l) => l.map((d) => (d.id === id ? { ...d, ...p } : d)));
  const addDraft = () => {
    setDrafts((l) => (l.length >= MAX_BATCH ? l : [...l, { id: Math.max(...l.map((d) => d.id)) + 1, seats: l[l.length - 1].seats, no: null }]));
    requestAnimationFrame(() => {
      listEndRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    });
  };
  const renumber = () => setDrafts((l) => l.map((d) => ({ ...d, no: null })));

  const addTables = () => {
    setTried(true);
    if (hasError) return;
    drafts.forEach((d, i) => addTable({ no: codes[i], seats: d.seats, area: floor }));
    const seatsTotal = drafts.reduce((n, d) => n + d.seats, 0);
    toast.success(drafts.length === 1 ? `${tableName(codes[0])} added` : `${drafts.length} tables added`, {
      description: drafts.length === 1 ? `${drafts[0].seats} seats · ${floorName}` : `${codes.join(", ")} · ${seatsTotal} seats · ${floorName}`,
    });
    onTablesAdded(floor, codes[0]);
    onOpenChange(false);
  };

  /* ---- floor ---- */
  const [name, setName] = useState("");
  // where the new floor goes among the floor tabs: 0 = first, areas.length = last
  const [position, setPosition] = useState<number | null>(null);
  const at = Math.min(position ?? areas.length, areas.length);
  const clean = name.trim();
  const nextPrefix = previewPrefix(
    clean,
    areas.map((a) => a.prefix),
    areas.length,
  );
  const floorError = !clean
    ? "Give the floor a name"
    : clean.length > 24
      ? "Keep it under 24 characters"
      : areas.some((a) => a.name.toLowerCase() === clean.toLowerCase())
        ? "A floor with this name already exists"
        : null;

  const addFloor = () => {
    setTried(true);
    if (floorError) return;
    const id = addArea(clean, at);
    toast.success(`${clean} added`, { description: "You can add tables to it any time." });
    onFloorAdded(id);
    onOpenChange(false);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "tables") addTables();
    else addFloor();
  };

  const selectMode = (next: AddMode, fromKey = false) => {
    setMode(next);
    setKeySwitched(fromKey);
    setTried(false);
  };

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : MODES.length - 1)) % MODES.length;
    const nextId = MODES[nextIdx].id;
    selectMode(nextId, true);
    tabRefs.current[nextId]?.focus();
  };

  const totalSeats = drafts.reduce((n, d) => n + d.seats, 0);
  const HeaderIcon = mode === "tables" ? Armchair : Layers;
  const submitLabel =
    mode === "tables"
      ? drafts.length === 1
        ? "Add table"
        : `Add ${drafts.length} tables`
      : "Add floor";
  const previewBadge =
    mode === "tables"
      ? `${drafts.length} ${drafts.length === 1 ? "table" : "tables"} · ${totalSeats} seats`
      : `${areas.length + 1} floors`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[820px]">
        <form onSubmit={submit} className="grid max-h-[90svh] grid-rows-[auto_minmax(0,1fr)_auto] md:h-[min(620px,88svh)]">
          {/* header */}
          <header className="flex items-center justify-between gap-4 border-b px-6 py-5">
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#f2c3a5]/65 bg-[#fff4ec] text-[#ea580c] dark:border-[#f26b2a]/25 dark:bg-[#f26b2a]/12 dark:text-[#ff8a4c]">
                <motion.span
                  key={mode}
                  initial={{ opacity: 0, scale: reduce ? 1 : 0.88 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: reduce ? 0 : 0.15, ease: EASE_OUT }}
                  className="grid place-items-center"
                >
                  <HeaderIcon className="size-5" aria-hidden="true" />
                </motion.span>
              </span>
              <div className="min-w-0">
                <DialogTitle className="text-[18px] leading-tight font-semibold tracking-[-0.02em]">Add to your floor plan</DialogTitle>
                <DialogDescription className="mt-0.5 text-[13px] text-muted-foreground">
                  Add tables to a floor, or create a new dining area.
                </DialogDescription>
              </div>
            </div>
            <DialogClose asChild>
              <button type="button" aria-label="Close dialog" className={CLOSE_BTN}>
                <X className="size-4" aria-hidden="true" />
              </button>
            </DialogClose>
          </header>

          {/* body */}
          <div className="flex min-h-0 flex-col overflow-y-auto overscroll-contain md:grid md:grid-cols-[minmax(0,1fr)_312px] md:overflow-hidden">
            {/* form side */}
            <div className="flex shrink-0 flex-col md:min-h-0 md:shrink">
              {/* pinned spring segmented mode switcher */}
              <div className="shrink-0 border-b border-border/60 px-6 pt-5 pb-4">
                <div
                  className="grid grid-cols-2 gap-1 rounded-2xl bg-muted/75 p-1 ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                  role="tablist"
                  aria-label="What to add"
                >
                  {MODES.map(({ id, Icon, title, hint }, idx) => {
                    const on = mode === id;
                    return (
                      <button
                        key={id}
                        ref={(el) => {
                          tabRefs.current[id] = el;
                        }}
                        id={`add-tab-${id}`}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        aria-controls={`add-panel-${id}`}
                        tabIndex={on ? 0 : -1}
                        onClick={() => selectMode(id)}
                        onKeyDown={(e) => onTabKeyDown(e, idx)}
                        className="relative flex items-center justify-center gap-2.5 rounded-[12px] px-3 py-2 text-left transition-[color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/60 sm:justify-start"
                      >
                        {on && (
                          <motion.span
                            layoutId="add-layout-mode-pill"
                            transition={reduce ? { duration: 0 } : { type: "spring", duration: 0.28, bounce: 0.08 }}
                            className="absolute inset-0 rounded-[12px] bg-background shadow-[0_1px_3px_rgba(24,24,27,0.08),0_0_0_1px_rgba(24,24,27,0.04)] dark:shadow-none dark:ring-1 dark:ring-white/10"
                          />
                        )}
                        <span
                          className={cn(
                            "relative grid size-8 shrink-0 place-items-center rounded-lg transition-colors duration-150",
                            on ? "bg-[#fff3ea] text-[#ea580c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]" : "bg-transparent text-muted-foreground",
                          )}
                        >
                          <Icon className="size-4" aria-hidden="true" />
                        </span>
                        <span className="relative min-w-0">
                          <span className={cn("block text-sm leading-tight font-semibold", on ? "text-foreground" : "text-muted-foreground")}>
                            {title}
                          </span>
                          <span className="hidden truncate text-[11.5px] leading-tight text-muted-foreground sm:block">{hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* scrollable form region */}
              <div className="px-6 py-5 md:min-h-0 md:flex-1 md:overflow-y-auto md:overscroll-contain">
                <motion.div
                  key={mode}
                  id={`add-panel-${mode}`}
                  role="tabpanel"
                  aria-labelledby={`add-tab-${mode}`}
                  initial={{ opacity: 0, y: reduce ? 0 : 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reduce ? 0 : 0.15, ease: EASE_OUT }}
                  className="space-y-5"
                >
                  {mode === "tables" ? (
                    <>
                      {/* floor */}
                      <div className="grid gap-2">
                        <Label>Floor</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {areas.map((a) => {
                            const n = tables.filter((t) => t.area === a.id).length;
                            const on = floor === a.id;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => {
                                  setFloor(a.id);
                                  renumber();
                                }}
                                aria-pressed={on}
                                className={cn(
                                  "inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium",
                                  PRESS,
                                  on ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                                )}
                              >
                                {a.name}
                                <span className={cn("text-xs tabular-nums", on ? "text-background/75" : "text-muted-foreground")}>{n}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* one card per table */}
                      <div className="grid gap-3">
                        <Label>Tables to add</Label>
                        <AnimatePresence initial={false}>
                          {drafts.map((d, i) => {
                            const err = tried ? errorFor(i) : null;
                            return (
                              <motion.div
                                key={d.id}
                                layout={!reduce}
                                initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, scale: reduce ? 1 : 0.96 }}
                                transition={{ duration: reduce ? 0 : 0.16, ease: EASE_OUT }}
                                className="rounded-2xl border border-border/80 bg-card p-4 shadow-[0_1px_2px_rgba(24,24,27,0.03)]"
                              >
                                <div className="flex items-center gap-3">
                                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">{i + 1}</span>
                                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                    <Label htmlFor={`no-${d.id}`} className="shrink-0 text-xs text-muted-foreground">
                                      Table number
                                    </Label>
                                    <Input
                                      id={`no-${d.id}`}
                                      value={codes[i]}
                                      onChange={(e) => patch(d.id, { no: e.target.value.toUpperCase() })}
                                      aria-invalid={!!err}
                                      aria-describedby={err ? `no-err-${d.id}` : undefined}
                                      className="h-9 w-24 rounded-xl font-semibold uppercase"
                                    />
                                    {d.no === null && (
                                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                                        Auto
                                      </span>
                                    )}
                                  </div>
                                  {drafts.length > 1 && (
                                    <button
                                      type="button"
                                      aria-label={`Remove table ${codes[i]}`}
                                      onClick={() => setDrafts((l) => l.filter((x) => x.id !== d.id))}
                                      className={cn("grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive", PRESS)}
                                    >
                                      <Trash2 className="size-4" />
                                    </button>
                                  )}
                                </div>
                                {err && (
                                  <p id={`no-err-${d.id}`} className="mt-2 text-xs text-[#b91c1c] dark:text-[#fca5a5]">
                                    {err}
                                  </p>
                                )}
                                <div className="mt-3">
                                  <SeatChoice value={d.seats} onChange={(n) => patch(d.id, { seats: n })} />
                                </div>
                              </motion.div>
                            );
                          })}
                        </AnimatePresence>
                        <button
                          type="button"
                          onClick={addDraft}
                          disabled={drafts.length >= MAX_BATCH}
                          className={cn(
                            "inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[#f2c3a5] text-sm font-medium text-[#c2410c] hover:bg-[#fff3ea] disabled:opacity-40 dark:border-[#f26b2a]/40 dark:text-[#ff8a4c] dark:hover:bg-[#f26b2a]/10",
                            PRESS,
                          )}
                        >
                          <Plus className="size-4" /> Add another table
                        </button>
                        <div ref={listEndRef} className="h-px" aria-hidden="true" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid gap-2">
                        <div className="flex items-baseline justify-between gap-2">
                          <Label htmlFor="new-floor">Floor name</Label>
                          {clean.length > 0 && (
                            <span
                              className={cn(
                                "text-[11.5px] font-medium tabular-nums",
                                clean.length > 24 ? "text-[#b91c1c] dark:text-[#fca5a5]" : "text-muted-foreground",
                              )}
                            >
                              {clean.length}/24
                            </span>
                          )}
                        </div>
                        <Input
                          id="new-floor"
                          autoFocus={!keySwitched}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="First floor"
                          aria-invalid={tried && !!floorError}
                          aria-describedby={tried && floorError ? "new-floor-error" : undefined}
                          className="h-11 rounded-2xl"
                        />
                        {tried && floorError && (
                          <p id="new-floor-error" className="text-xs text-[#b91c1c] dark:text-[#fca5a5]">
                            {floorError}
                          </p>
                        )}
                      </div>
                      <div className="grid gap-2">
                        <Label>Quick picks</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {FLOOR_IDEAS.filter((s) => !areas.some((a) => a.name.toLowerCase() === s.toLowerCase())).map((s) => (
                            <button
                              key={s}
                              type="button"
                              aria-pressed={name === s}
                              onClick={() => setName(s)}
                              className={cn(
                                "h-8 rounded-full border px-3 text-xs font-medium",
                                PRESS,
                                name === s ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid gap-2">
                        <Label>Where should it go?</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {[{ i: 0, label: "First" }, ...areas.map((a, k) => ({ i: k + 1, label: `After ${a.name}` }))].map((o) => (
                            <button
                              key={o.i}
                              type="button"
                              aria-pressed={at === o.i}
                              onClick={() => setPosition(o.i)}
                              className={cn(
                                "h-9 rounded-full border px-3.5 text-sm font-medium",
                                PRESS,
                                at === o.i ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                        <p className="text-xs text-muted-foreground">This is the order of the floor tabs on the Tables screen.</p>
                      </div>
                    </>
                  )}
                </motion.div>
              </div>
            </div>

            {/* live preview side */}
            <aside aria-label="Live preview" className={cn("flex shrink-0 flex-col border-t md:min-h-0 md:shrink md:border-t-0 md:border-l", PREVIEW_MAT)}>
              {/* fixed top bar */}
              <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-4 pb-2">
                <p className="text-xs font-medium text-muted-foreground">Live preview</p>
                <span className="rounded-full border border-border/70 bg-card/85 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                  {previewBadge}
                </span>
              </div>

              {/* scrollable preview body */}
              <div className="px-5 py-2 md:min-h-0 md:flex-1 md:overflow-y-auto md:overscroll-contain">
                <motion.div
                  key={mode}
                  initial={{ opacity: 0, y: reduce ? 0 : 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reduce ? 0 : 0.15, ease: EASE_OUT }}
                  className="flex min-h-full flex-col"
                >
                  {mode === "tables" ? (
                    <div className={cn("grid gap-3", drafts.length === 1 && "my-auto")}>
                      {drafts.map((d, i) => (
                        <div key={d.id} className="grid place-items-center rounded-2xl border border-[#e7ddd0] bg-card/85 py-3 shadow-[0_1px_2px_rgba(24,24,27,0.03)] dark:border-white/10">
                          <TableIllustration no={codes[i] || "T?"} seats={d.seats} fit={{ w: 230, h: drafts.length === 1 ? 190 : 120 }} wood />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="my-auto grid gap-2.5">
                      <p className="text-xs text-muted-foreground">Floor tabs, left to right</p>
                      <ol className="grid gap-1.5">
                        {[
                          ...areas.slice(0, at).map((a) => ({ key: a.id, name: a.name, isNew: false })),
                          { key: "new", name: clean || "New floor", isNew: true },
                          ...areas.slice(at).map((a) => ({ key: a.id, name: a.name, isNew: false })),
                        ].map((f, n) => (
                          <motion.li
                            layout={!reduce}
                            key={f.key}
                            transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }}
                            className={cn(
                              "flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-sm",
                              f.isNew ? "border-[#f26b2a] bg-[#fff6f0] font-semibold dark:bg-[#f26b2a]/10" : "bg-card/80 text-muted-foreground",
                            )}
                          >
                            <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs tabular-nums", f.isNew ? "bg-[#ea580c] text-white" : "bg-muted")}>
                              {n + 1}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{f.name}</span>
                            {f.isNew && <span className="text-[11px] font-medium text-[#c2410c] dark:text-[#ff8a4c]">New</span>}
                          </motion.li>
                        ))}
                      </ol>
                    </div>
                  )}
                </motion.div>
              </div>

              {/* fixed bottom summary dl in both modes */}
              <div className="shrink-0 px-5 pt-2 pb-5">
                <dl className="grid grid-cols-3 gap-2 rounded-2xl border border-border/80 bg-card p-3 text-center shadow-[0_1px_2px_rgba(24,24,27,0.03)]">
                  {mode === "tables" ? (
                    <>
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Tables</dt>
                        <dd className="mt-0.5 text-[15px] leading-6 font-semibold tabular-nums">{drafts.length}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Seats</dt>
                        <dd className="mt-0.5 text-[15px] leading-6 font-semibold tabular-nums">{totalSeats}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[11px] text-muted-foreground">Floor</dt>
                        <dd className="mt-0.5 truncate text-[13.5px] leading-6 font-semibold">{floorName}</dd>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Order</dt>
                        <dd className="mt-0.5 text-[15px] leading-6 font-semibold tabular-nums">#{at + 1}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Prefix</dt>
                        <dd className="mt-0.5 text-[15px] leading-6 font-semibold uppercase tabular-nums">{nextPrefix}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Floors</dt>
                        <dd className="mt-0.5 text-[15px] leading-6 font-semibold tabular-nums">{areas.length + 1}</dd>
                      </div>
                    </>
                  )}
                </dl>
              </div>
            </aside>
          </div>

          {/* footer */}
          <footer className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:mr-auto">
              <Button
                type="button"
                variant="ghost"
                className={cn("rounded-full text-muted-foreground hover:text-foreground", PRESS)}
                onClick={() => {
                  onOpenChange(false);
                  onArrange();
                }}
              >
                <Move className="size-4" /> Arrange on plan
              </Button>
              <p className="hidden items-center gap-1.5 text-[12px] text-[#71717a] lg:flex dark:text-white/55">
                <kbd className="rounded-md border border-[#e7e5e4] bg-background px-1.5 py-0.5 font-sans text-[11px] text-[#57534e] dark:border-white/10 dark:bg-white/5 dark:text-white/65">Esc</kbd> to close
                <span className="mx-0.5">·</span>
                <kbd className="rounded-md border border-[#e7e5e4] bg-background px-1.5 py-0.5 font-sans text-[11px] text-[#57534e] dark:border-white/10 dark:bg-white/5 dark:text-white/65">Enter</kbd> to save
              </p>
            </div>
            <Button type="button" variant="outline" className={cn("h-10 rounded-full px-5", PRESS)} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className={cn(TABLES_PRIMARY, "h-10 whitespace-nowrap px-5")}>
              {submitLabel}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
