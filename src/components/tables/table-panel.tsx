"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/toast";
import { ArrowRightLeft, CalendarClock, Check, Clock3, Minus, Plus, Receipt, ShoppingBag, Sparkles, UserRound, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTables, type LiveTable } from "./tables-store";
import { STATUS } from "./floor-plan";
import { usePos, computeTotals } from "@/components/pos/pos-store";
import { areas, servers } from "@/lib/pos-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { orderCode, useSettings } from "@/lib/use-settings";

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex h-10 items-center rounded-xl border px-1" aria-label={label}>
      <Button variant="ghost" size="icon" className="size-8 rounded-lg" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Fewer ${label}`}>
        <Minus />
      </Button>
      <span className="flex w-12 items-center justify-center gap-1 text-sm font-semibold tabular-nums">
        <UserRound className="size-3.5 text-muted-foreground" />
        {value}
      </span>
      <Button variant="ghost" size="icon" className="size-8 rounded-lg" onClick={() => onChange(Math.min(max, value + 1))} aria-label={`More ${label}`}>
        <Plus />
      </Button>
    </div>
  );
}

function Row({ icon: Icon, label, value }: { icon: typeof Clock3; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2 text-sm">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon className="size-4" /> {label}
      </span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}

/** Open POS orders for a table (current + held), so the panel shows the real running bill. */
export function useTableOrders(no: string) {
  const { state } = usePos();
  return [state.order, ...state.held].filter((o) => o.type === "dine-in" && o.table === no && o.lines.length);
}

export function TablePanel({ table: t, onClose }: { table: LiveTable; onClose?: () => void }) {
  const router = useRouter();
  const { dispatch } = usePos();
  const tablesApi = useTables();
  const orders = useTableOrders(t.no);
  const orderTotal = orders.reduce((a, o) => a + computeTotals(o).total, 0);
  const bill = orders.length ? orderTotal : (t.bill ?? 0);
  const s = STATUS[t.status];
  const cfg = useSettings();
  // Settings › Tables › turn time target: a party sitting longer than this is flagged
  const overTurn = (t.status === "occupied" || t.status === "billing") && (t.mins ?? 0) > cfg.turnTarget;
  const area = areas.find((a) => a.id === t.area)?.name;

  const [guests, setGuests] = useState(Math.min(t.seats, t.reservation?.guests ?? 2));
  const [server, setServer] = useState(servers[0]);
  const [moveTo, setMoveTo] = useState<string>("");
  const [resv, setResv] = useState({ name: "", at: "20:30", guests: Math.min(t.seats, 2) });
  const [reserving, setReserving] = useState(false);

  const free = tablesApi.tables.filter((x) => x.status === "available" && x.no !== t.no && x.seats >= (t.guests ?? 1));

  const takeOrder = () => {
    dispatch({ type: "openTable", table: t.no, guests: t.guests ?? guests });
    router.push("/pos");
  };

  const fmtTime = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3 border-b p-5">
        <div>
          <p className="text-xs text-muted-foreground">
            {area} · {t.seats} seats
          </p>
          <h2 className="text-2xl font-semibold tracking-tight">Table {t.no}</h2>
          <span className={cn("mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", s.chip)}>
            <span className={cn("size-1.5 rounded-full", s.dot)} />
            {s.label}
          </span>
        </div>
        {onClose && (
          <Button variant="ghost" size="icon" className="rounded-full" onClick={onClose} aria-label="Close table details">
            <X />
          </Button>
        )}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {(t.status === "occupied" || t.status === "billing") && (
          <>
            <div className="divide-y rounded-2xl border px-4">
              <Row icon={Users} label="Guests" value={`${t.guests ?? 0} of ${t.seats}`} />
              <Row icon={Clock3} label="Seated" value={overTurn ? `${t.mins} min · over ${cfg.turnTarget} min target` : `${t.mins} min`} />
              {cfg.assignWaiter && <Row icon={UserRound} label="Server" value={t.server ?? "—"} />}
              <Row icon={Receipt} label={orders.length ? "Running bill" : "Bill"} value={t.prepaid && !orders.length ? "Paid before meal" : rs(bill)} />
            </div>
            {orders.map((o) => (
              <div key={o.number} className="rounded-2xl bg-muted/50 p-4 text-sm">
                <p className="mb-2 font-medium">Order {orderCode(o.number, cfg)}</p>
                <ul className="space-y-1 text-muted-foreground">
                  {o.lines.map((l) => (
                    <li key={l.key} className="flex justify-between gap-3">
                      <span className="truncate">
                        {l.qty}× {l.name}
                      </span>
                      <span className="tabular-nums">{l.qty * l.unitPrice}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}

        {t.status === "reserved" && t.reservation && (
          <div className="rounded-2xl border p-4">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarClock className="size-4" /> Reservation
            </p>
            <p className="mt-1 text-lg font-semibold">{t.reservation.name}</p>
            <p className="text-sm text-muted-foreground">
              {t.reservation.at} · {t.reservation.guests} guests
            </p>
            <p className="mt-2 text-xs text-muted-foreground">Held for {cfg.reservationHold} min after the booking time, then the table can be given away.</p>
          </div>
        )}

        {t.status === "available" && !reserving && (
          <div className="space-y-3">
            <p className="text-sm font-medium">Seat a party</p>
            <div className={cn("grid gap-2", cfg.assignWaiter ? "grid-cols-[auto_1fr]" : "grid-cols-[auto]")}>
              <Stepper value={guests} min={1} max={t.seats + 2} onChange={setGuests} label="guests" />
              {/* Settings › Tables › assign a waiter when seating */}
              {cfg.assignWaiter && (
              <Select value={server} onValueChange={setServer}>
                <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Server">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {servers.map((sv) => (
                    <SelectItem key={sv} value={sv}>
                      {sv}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              )}
            </div>
            {guests > t.seats && <p className="text-xs text-warning-foreground">More guests than seats — add chairs or move to a bigger table.</p>}
          </div>
        )}

        {t.status === "available" && reserving && (
          <div className="space-y-3">
            <p className="text-sm font-medium">Reserve this table</p>
            <div className="space-y-1.5">
              <Label htmlFor="resv-name">Name</Label>
              <Input id="resv-name" value={resv.name} onChange={(e) => setResv({ ...resv, name: e.target.value })} className="h-10 rounded-xl" placeholder="Guest name" />
            </div>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="resv-time">Time</Label>
                <Input id="resv-time" type="time" value={resv.at} onChange={(e) => setResv({ ...resv, at: e.target.value })} className="h-10 rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <Label>Guests</Label>
                <Stepper value={resv.guests} min={1} max={t.seats} onChange={(n) => setResv({ ...resv, guests: n })} label="reservation guests" />
              </div>
            </div>
          </div>
        )}

        {t.status === "cleaning" && (
          <p className="rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">The last party has left. Mark the table clean once it is reset so hosts can seat the next guests.</p>
        )}

        {(t.status === "occupied" || t.status === "billing") && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Move party to another table</p>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Select value={moveTo} onValueChange={setMoveTo}>
                <SelectTrigger className="h-10! w-full rounded-xl" aria-label="Move to table">
                  <SelectValue placeholder={free.length ? "Choose a free table" : "No free table fits"} />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {free.map((x) => (
                    <SelectItem key={x.no} value={x.no}>
                      {x.no} · {x.seats} seats · {areas.find((a) => a.id === x.area)?.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                className="h-10 rounded-xl"
                disabled={!moveTo}
                onClick={() => {
                  tablesApi.move(t.no, moveTo);
                  dispatch({ type: "retable", from: t.no, to: moveTo });
                  toast.success(`Party moved from ${t.no} to ${moveTo}`);
                  setMoveTo("");
                }}
              >
                <ArrowRightLeft /> Move
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* actions */}
      <div className="grid gap-2 border-t p-4">
        {t.status === "available" &&
          (reserving ? (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-11 rounded-full" onClick={() => setReserving(false)}>
                Cancel
              </Button>
              <Button
                className="h-11 rounded-full"
                disabled={!resv.name.trim()}
                onClick={() => {
                  tablesApi.reserve(t.no, { name: resv.name.trim(), at: fmtTime(resv.at), guests: resv.guests });
                  toast.success(`${t.no} reserved for ${resv.name.trim()} at ${fmtTime(resv.at)}`);
                  setReserving(false);
                }}
              >
                Save reservation
              </Button>
            </div>
          ) : (
            <>
              <Button
                className="h-11 rounded-full bg-brand text-brand-foreground hover:bg-brand/90"
                onClick={() => {
                  tablesApi.seat(t.no, guests, cfg.assignWaiter ? server : undefined);
                  toast.success(`${guests} guests seated at ${t.no}`, cfg.assignWaiter ? { description: `Server: ${server}` } : undefined);
                }}
              >
                <Users /> Seat {guests} guests
              </Button>
              <Button variant="outline" className="h-11 rounded-full" onClick={() => setReserving(true)}>
                <CalendarClock /> Reserve
              </Button>
            </>
          ))}

        {t.status === "reserved" && (
          <>
            <Button
              className="h-11 rounded-full bg-brand text-brand-foreground hover:bg-brand/90"
              onClick={() => {
                tablesApi.seat(t.no, t.reservation?.guests ?? guests, server);
                toast.success(`${t.reservation?.name ?? "Guests"} seated at ${t.no}`);
              }}
            >
              <Check /> Guests arrived · seat them
            </Button>
            <Button variant="outline" className="h-11 rounded-full" onClick={() => tablesApi.cancelReservation(t.no)}>
              Cancel reservation
            </Button>
          </>
        )}

        {t.status === "occupied" && (
          <>
            <Button className="h-11 rounded-full bg-brand text-brand-foreground hover:bg-brand/90" onClick={takeOrder}>
              <ShoppingBag /> {orders.length ? "Add items in POS" : "Take order in POS"}
            </Button>
            {t.prepaid && !orders.length ? (
              <Button
                variant="outline"
                className="h-11 rounded-full"
                onClick={() => {
                  tablesApi.settle(t.no);
                  toast.success(`${t.no} sent for cleaning`, { description: "Paid before the meal" });
                }}
              >
                <Check /> Guests left · clear table
              </Button>
            ) : (
              <Button
                variant="outline"
                className="h-11 rounded-full"
                onClick={() => {
                  tablesApi.requestBill(t.no);
                  toast.success(`Bill requested for ${t.no}`);
                }}
              >
                <Receipt /> Request bill
              </Button>
            )}
          </>
        )}

        {t.status === "billing" && (
          <>
            <Button className="h-11 rounded-full bg-brand text-brand-foreground hover:bg-brand/90" onClick={takeOrder}>
              <Receipt /> Take payment in POS · {rs(bill)}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-full"
              onClick={() => {
                tablesApi.settle(t.no);
                toast.success(`${t.no} marked paid`, { description: "Table sent for cleaning" });
              }}
            >
              Already paid · clear table
            </Button>
          </>
        )}

        {t.status === "cleaning" && (
          <Button
            className="h-11 rounded-full"
            onClick={() => {
              tablesApi.markClean(t.no);
              toast.success(`${t.no} is ready for guests`);
            }}
          >
            <Sparkles /> Mark clean
          </Button>
        )}
      </div>
    </div>
  );
}
