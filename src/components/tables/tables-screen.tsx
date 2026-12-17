"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, LayoutGrid, List as ListIcon, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile, useMediaQuery } from "@/hooks/use-mobile";
import { useTables, type LiveTable } from "./tables-store";
import { FloorPlan, STATUS } from "./floor-plan";
import { TablePanel } from "./table-panel";
import { DeleteFloorButton, EditIntro, FloorDialog, TableEditor } from "./layout-editor";
import { AddLayoutDialog, type AddMode } from "./add-layout-dialog";
import { TablesList } from "./tables-list";
import { TableStatCards, type TableStat } from "./table-stat-cards";
import { EditTableDialog } from "./table-dialogs";
import { DeleteTableDialog, DeleteTablesDialog } from "./confirm-delete-dialog";
import { usePos, computeTotals } from "@/components/pos/pos-store";
import { floorYesterday, type AreaId, type TableStatus } from "@/lib/pos-data";
import { compact, pctChange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ScreenHeading } from "@/components/screen-heading";

/** the same flat orange as "Add item" on the Items screen */
const SOLID = "rounded-full bg-[#ea580c] text-white hover:bg-[#c2410c]";

/** "floor" is the Grid tab: tables drawn with their chairs, laid out like the room */
type View = "floor" | "list";

export function TablesScreen() {
  const { tables, byNo, areas, placeTable } = useTables();
  const { state } = usePos();
  const isMobile = useIsMobile();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [chosenArea, setArea] = useState<AreaId>("main");
  // fall back to the first floor if the chosen one was deleted
  const area = areas.some((a) => a.id === chosenArea) ? chosenArea : areas[0].id;
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState<AddMode | null>(null);
  // tables ticked in the list, for removing several at once
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [deletingPicked, setDeletingPicked] = useState(false);
  const [editTarget, setEditTarget] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<null | { id: AreaId; name: string }>(null);
  const [highlight, setHighlight] = useState<TableStatus | "all">("all");
  const [chosenView, setChosenView] = useState<View | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // layout editing always happens on the plan
  const view: View = editing ? "floor" : (chosenView ?? (isMobile ? "list" : "floor"));
  const currentFloor = areas.find((a) => a.id === area);

  // a table's bill is its open POS orders when there are any, otherwise the demo figure
  const posOrders = [state.order, ...state.held].filter((o) => o.type === "dine-in" && o.table && o.lines.length);
  const billFor = (t: LiveTable) => {
    const mine = posOrders.filter((o) => o.table === t.no);
    return mine.length ? mine.reduce((a, o) => a + computeTotals(o).total, 0) : (t.bill ?? 0);
  };

  const inArea = tables.filter((t) => t.area === area);
  // what the list shows, and which of the ticked tables are still among them
  const listed = inArea.filter((t) => highlight === "all" || t.status === highlight);
  const pickedListed = listed.filter((t) => picked.has(t.no));
  const seated = tables.filter((t) => t.status === "occupied" || t.status === "billing");
  const occupancy = tables.length ? (seated.length / tables.length) * 100 : 0;
  const guests = seated.reduce((a, t) => a + (t.guests ?? 0), 0);
  const avgMins = seated.length ? seated.reduce((a, t) => a + t.mins, 0) / seated.length : 0;
  const openBills = seated.reduce((a, t) => a + billFor(t), 0);
  const stats: TableStat[] = [
    { label: "Occupancy", value: `${Math.round(occupancy)}%`, change: pctChange(occupancy, floorYesterday.occupancy), photo: "/images/tables/occupancy-full.webp" },
    { label: "Guests seated", value: String(guests), change: pctChange(guests, floorYesterday.guests), photo: "/images/tables/guests-full.webp" },
    { label: "Avg time seated", value: seated.length ? `${Math.round(avgMins)}m` : "—", change: seated.length ? pctChange(Math.round(avgMins), floorYesterday.minutesSeated) : undefined, photo: "/images/tables/time-full.webp" },
    { label: "Open bills", value: `Rs ${compact(openBills)}`, change: pctChange(openBills, floorYesterday.openBills), photo: "/images/tables/bills-full.webp" },
  ];

  const sel = selected ? byNo(selected) : undefined;
  const counts = inArea.reduce<Record<string, number>>((a, t) => ((a[t.status] = (a[t.status] ?? 0) + 1), a), {});

  return (
    <div className="flex h-[calc(100svh-4rem)] min-h-0 md:h-[calc(100svh-1.25rem)]">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
        <div className="space-y-5 p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading className="mb-4" trail={[{ label: "Restaurant" }, { label: "Tables & floor" }]} title="Tables & floor" description="Live floor plan, seating and table status" />
          <TableStatCards stats={stats} />

          {/* toolbar: floors on the left, add on the right */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex max-w-full gap-1 overflow-x-auto rounded-full bg-muted p-1 [scrollbar-width:none]">
                {areas.map((a) => {
                  const busy = tables.filter((t) => t.area === a.id && (t.status === "occupied" || t.status === "billing")).length;
                  const total = tables.filter((t) => t.area === a.id).length;
                  return (
                    <button
                      key={a.id}
                      onClick={() => {
                        setArea(a.id);
                        setPicked(new Set());
                      }}
                      className={cn("relative inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-sm font-medium text-muted-foreground", area === a.id && "text-foreground")}
                    >
                      {area === a.id && <motion.span layoutId="tables-area" className="absolute inset-0 rounded-full bg-background shadow-sm" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                      <span className="relative">{a.name}</span>
                      <span className="relative text-xs text-muted-foreground tabular-nums">
                        {busy}/{total}
                      </span>
                    </button>
                  );
                })}
              </div>
              {editing && (
                <button
                  type="button"
                  onClick={() => setAdding("floor")}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-dashed border-[#f2c3a5] px-3.5 text-sm font-medium text-[#c2410c] transition-colors hover:bg-[#fff3ea] dark:border-[#f26b2a]/40 dark:text-[#ff8a4c] dark:hover:bg-[#f26b2a]/10"
                >
                  <Plus className="size-4" /> Add floor
                </button>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {editing ? (
                <Button
                  onClick={() => {
                    setEditing(false);
                    setSelected(null);
                  }}
                  className={cn(SOLID, "h-10 px-4")}
                >
                  <Check /> Done arranging
                </Button>
              ) : (
                <Button onClick={() => setAdding("tables")} className={cn(SOLID, "h-10 px-5")}>
                  <Plus /> Add
                </Button>
              )}
            </div>
          </div>

          {/* legend filter (floor actions while arranging) on the left, view switch under Add */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {editing ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {currentFloor && (
                  <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setRenaming({ id: currentFloor.id, name: currentFloor.name })}>
                    <Pencil /> Rename floor
                  </Button>
                )}
                <DeleteFloorButton id={area} onDeleted={() => setSelected(null)} />
                <Button className={cn(SOLID, "h-9 px-4")} onClick={() => setAdding("tables")}>
                  <Plus /> Add table
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(STATUS) as TableStatus[]).map((st) => (
                  <button
                    key={st}
                    onClick={() => setHighlight((h) => (h === st ? "all" : st))}
                    aria-pressed={highlight === st}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
                      highlight === st && "border-foreground bg-foreground text-background hover:text-background",
                    )}
                  >
                    <span className={cn("size-2 rounded-full", STATUS[st].dot)} />
                    {STATUS[st].label}
                    <span className="tabular-nums opacity-70">{counts[st] ?? 0}</span>
                  </button>
                ))}
              </div>
            )}
            <div className={cn("ml-auto inline-flex rounded-full bg-muted p-1", editing && "pointer-events-none opacity-50")} role="tablist" aria-label="View">
              {(
                [
                  ["floor", "Grid", LayoutGrid],
                  ["list", "List", ListIcon],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={view === id}
                  onClick={() => setChosenView(id)}
                  className={cn("relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-muted-foreground", view === id && "text-foreground")}
                >
                  {view === id && <motion.span layoutId="tables-view" className="absolute inset-0 rounded-full bg-background shadow-sm" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                  <Icon className="relative size-4" />
                  <span className="relative">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* floor or list */}
          <AnimatePresence mode="wait">
            <motion.div key={`${view}-${area}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              {view === "floor" ? (
                <FloorPlan
                  tables={inArea}
                  selected={selected}
                  highlight={highlight}
                  billFor={billFor}
                  onSelect={setSelected}
                  editing={editing}
                  onPlace={placeTable}
                  emptyAction={
                    <Button
                      className={cn(SOLID, "h-10 px-5")}
                      onClick={() => setAdding("tables")}
                    >
                      <Plus /> Add table
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {currentFloor && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm text-muted-foreground">
                        <span className="font-semibold text-foreground">{currentFloor.name}</span> · {inArea.length} table{inArea.length === 1 ? "" : "s"} · {inArea.reduce((n, t) => n + t.seats, 0)} seats
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setRenaming({ id: currentFloor.id, name: currentFloor.name })}>
                          <Pencil /> Rename floor
                        </Button>
                        <DeleteFloorButton id={area} onDeleted={() => setSelected(null)} />
                      </div>
                    </div>
                  )}
                  <TablesList
                    tables={listed}
                    selected={selected}
                    picked={picked}
                    onPick={(no) =>
                      setPicked((p) => {
                        const n = new Set(p);
                        if (n.has(no)) n.delete(no);
                        else n.add(no);
                        return n;
                      })
                    }
                    onPickAll={() => setPicked(new Set(listed.map((t) => t.no)))}
                    onClearPicks={() => setPicked(new Set())}
                    onDeletePicked={() => setDeletingPicked(true)}
                    billFor={billFor}
                    onSelect={setSelected}
                    onEdit={(t) => setEditTarget(t.no)}
                    onDelete={(t) => setDeleteTarget(t.no)}
                  />
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* details: docked on desktop, only while a table is selected or the layout is being arranged */}
      {(sel || editing) && (
        <aside className="mt-px mr-px mb-6 ml-6 hidden md:mt-[calc(5.5rem+1px)] w-[360px] shrink-0 overflow-hidden rounded-[20px] bg-card ring-1 ring-[#ece8e4] lg:block dark:ring-white/[0.07]">
          {editing ? (
            sel ? (
              <TableEditor key={sel.no} table={sel} onClose={() => setSelected(null)} onRenamed={setSelected} />
            ) : (
              <EditIntro area={area} onAddTable={() => setAdding("tables")} onAddFloor={() => setAdding("floor")} />
            )
          ) : (
            sel && <TablePanel key={sel.no} table={sel} onClose={() => setSelected(null)} />
          )}
        </aside>
      )}

      {/* details: bottom sheet on smaller screens */}
      <Sheet open={!!sel && !isDesktop} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent side="bottom" className="max-h-[85svh] gap-0 rounded-t-3xl p-0 lg:hidden">
          <SheetTitle className="sr-only">Table details</SheetTitle>
          {sel && (editing ? <TableEditor key={sel.no} table={sel} onClose={() => setSelected(null)} onRenamed={setSelected} /> : <TablePanel key={sel.no} table={sel} />)}
        </SheetContent>
      </Sheet>

      {adding && (
        <AddLayoutDialog
          key={adding}
          open
          onOpenChange={(o) => !o && setAdding(null)}
          initialMode={adding}
          area={area}
          onTablesAdded={(floor, first) => {
            setArea(floor);
            setChosenView("floor");
            setSelected(first);
          }}
          onFloorAdded={(floor) => {
            setArea(floor);
            setSelected(null);
          }}
          onArrange={() => {
            setEditing(true);
            setSelected(null);
            setHighlight("all");
          }}
        />
      )}
      {deletingPicked && pickedListed.length > 0 && (
        <DeleteTablesDialog
          tables={pickedListed}
          onClose={() => setDeletingPicked(false)}
          onDeleted={() => {
            setSelected((cur) => (cur && pickedListed.some((t) => t.no === cur) ? null : cur));
            setPicked(new Set());
            setDeletingPicked(false);
          }}
        />
      )}
      {editTarget && byNo(editTarget) && (
        <EditTableDialog table={byNo(editTarget)!} onClose={() => setEditTarget(null)} onRenamed={(no) => setSelected((cur) => (cur === editTarget ? no : cur))} />
      )}
      {deleteTarget && byNo(deleteTarget) && (
        <DeleteTableDialog
          table={byNo(deleteTarget)!}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            setSelected((cur) => (cur === deleteTarget ? null : cur));
            setDeleteTarget(null);
          }}
        />
      )}
      {renaming && (
        <FloorDialog
          open
          onOpenChange={(o) => !o && setRenaming(null)}
          editing={renaming}
          onSaved={(id) => {
            setArea(id);
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}
