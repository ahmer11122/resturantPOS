"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { ArrowRightLeft, CalendarClock, Check, Clock3, Link2, Minus, Plus, Receipt, ShoppingBag, Sparkles, Unlink2, UserRound, Users, X } from "lucide-react";
import { apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTables, type LiveTable } from "./tables-store";
import { STATUS, tableName } from "./floor-plan";
import { TABLES_PRIMARY } from "./layout-editor";
import { usePos, computeTotals } from "@/components/pos/pos-store";
import { useReservations } from "@/components/reservations/reservations-store";
import { useStaff } from "@/components/staff/staff-store";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { servers } from "@/lib/pos-data";
import { fmtMin, isActive } from "@/lib/reservations-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { orderCode, useSettings } from "@/lib/use-settings";

const SECONDARY =
  "rounded-full active:scale-[0.97] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]";

function fmtDuration(mins: number) {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function parseTimeToMin(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 20 * 60 + 30;
  return Math.max(0, Math.min(23 * 60 + 59, h * 60 + m));
}

function Stepper({
  value,
  min,
  max,
  onChange,
  label,
  labelledBy,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  label: string;
  labelledBy?: string;
}) {
  return (
    <div
      role="group"
      className="flex h-11 items-center rounded-xl border px-1"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={value <= min}
        className="size-9 rounded-lg transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95"
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={`Fewer ${label}`}
      >
        <Minus />
      </Button>
      <span className="flex w-12 items-center justify-center gap-1 text-sm font-semibold tabular-nums">
        <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {value}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={value >= max}
        className="size-9 rounded-lg transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95"
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`More ${label}`}
      >
        <Plus />
      </Button>
    </div>
  );
}

function Row({ icon: Icon, label, value }: { icon: typeof Clock3; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2 text-sm">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon className="size-4" aria-hidden="true" /> {label}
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

interface ServerTablesLookup {
  tables: Array<{
    id: string;
    tableNo: string;
    activeOrderId: string | null;
    activeOrderBillNo: number | null;
    activeOrderStatus: "open" | "parked" | "closed" | "cancelled" | "voided" | null;
    activeOrderTotal: number | null;
    activeOrderPrepaid: boolean;
  }>;
}

export function TablePanel({
  table: t,
  onClose,
  onMoved,
}: {
  table: LiveTable;
  onClose?: () => void;
  onMoved?: (toNo: string) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = useSession();
  const { dispatch } = usePos();
  const tablesApi = useTables();
  const reservations = useReservations();
  const { members } = useStaff();
  const { now } = useDashboard();
  const orders = useTableOrders(t.no);
  const [clearing, setClearing] = useState(false);

  // Share the live ["tables"] React Query cache to inspect exact server order status/billNo without extra requests
  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => apiGet<ServerTablesLookup>("/api/tables"),
    enabled: Boolean(session && !session.locked),
    staleTime: 15_000,
  });
  const serverTable = tablesQuery.data?.tables.find((x) => x.id === t.id || x.tableNo === t.no);
  const hasUnpaidServerOrder =
    serverTable?.activeOrderStatus === "open" || serverTable?.activeOrderStatus === "parked";
  const hasUnpaidOrder = hasUnpaidServerOrder || orders.length > 0;
  const serverConfirmsSettled =
    !session ||
    session.locked ||
    (tablesQuery.isSuccess &&
      (!serverTable?.activeOrderId ||
        serverTable.activeOrderStatus === "closed" ||
        serverTable.activeOrderStatus === "cancelled" ||
        serverTable.activeOrderStatus === "voided"));
  const canClearTable = !hasUnpaidOrder && serverConfirmsSettled;
  const activeBillNo = serverTable?.activeOrderBillNo ?? orders[0]?.number ?? null;

  const orderTotal = orders.reduce((a, o) => a + computeTotals(o).total, 0);
  const bill = orders.length ? orderTotal : (serverTable?.activeOrderTotal ?? t.bill ?? 0);
  const s = STATUS[t.status];
  const cfg = useSettings();
  // Settings › Tables › turn time target: a party sitting longer than this is flagged
  const overTurn = (t.status === "occupied" || t.status === "billing") && (t.mins ?? 0) > cfg.turnTarget;
  const floorName = (id: string) => tablesApi.areas.find((a) => a.id === id)?.name;
  const area = floorName(t.area) ?? t.area;

  const liveBooking = reservations.bookings.find((b) => b.table === t.no && b.day === 0 && isActive(b));
  const displayResv = liveBooking
    ? {
        name: liveBooking.name,
        at: fmtMin(liveBooking.start),
        guests: liveBooking.guests,
        note: liveBooking.note,
        occasion: liveBooking.occasion,
      }
    : t.reservation
      ? {
          name: t.reservation.name,
          at: t.reservation.at,
          guests: t.reservation.guests,
          note: undefined,
          occasion: undefined,
        }
      : null;

  const floorStaff = members.filter(
    (m) => m.active && (m.role === "waiter" || m.role === "host" || m.role === "manager"),
  );
  const serverOptions = floorStaff.length
    ? floorStaff.map((m) => ({ id: m.id as string | null, name: m.name }))
    : servers.map((name) => ({ id: null as string | null, name }));

  const [guests, setGuests] = useState(Math.min(t.seats, displayResv?.guests ?? 2));
  const [serverKey, setServerKey] = useState<string>("");
  const selectedServer =
    serverOptions.find((sv) => (sv.id ?? sv.name) === serverKey) ?? serverOptions[0];

  const [moveTo, setMoveTo] = useState<string>("");
  const [mergeTo, setMergeTo] = useState<string>("");
  const [merging, setMerging] = useState(false);
  const [unmerging, setUnmerging] = useState(false);
  const [resv, setResv] = useState({ name: "", at: "20:30", guests: Math.min(t.seats, 2) });
  const [reserving, setReserving] = useState(false);
  const [resvTried, setResvTried] = useState(false);

  const free = tablesApi.tables.filter((x) => x.status === "available" && x.no !== t.no && x.seats >= (t.guests ?? 1));
  const mergedParent = t.mergedIntoTableId
    ? tablesApi.tables.find((x) => x.id === t.mergedIntoTableId)
    : undefined;
  const mergedChildren = t.id
    ? tablesApi.tables.filter((x) => x.mergedIntoTableId === t.id)
    : [];
  const mergeCandidates = tablesApi.tables.filter(
    (x) =>
      x.no !== t.no &&
      x.id !== t.id &&
      !x.mergedIntoTableId &&
      !x.hasActiveOrder &&
      x.status === "available",
  );
  const isMerged = Boolean(mergedParent || mergedChildren.length > 0);
  const partyPicks = [
    ...[2, 4, 6, 8].filter((n) => n < t.seats).map((n) => ({ value: n, label: String(n) })),
    ...(t.seats >= 2 ? [{ value: t.seats, label: `Full (${t.seats})` }] : []),
  ];
  const resvNameError = reserving && resvTried && !resv.name.trim() ? "Enter the guest's name" : null;

  const takeOrder = () => {
    dispatch({ type: "openTable", table: t.no, guests: t.guests ?? guests });
    router.push("/pos");
  };

  const settleBill = () => {
    const url = activeBillNo ? `/bills?order=${encodeURIComponent(String(activeBillNo))}` : "/bills";
    router.push(url);
  };

  const clearTable = async (description?: string) => {
    if (clearing) return;
    if (!session || session.locked) {
      tablesApi.settle(t.no);
      toast.success(`${tableName(t.no)} sent for cleaning`, description ? { description } : undefined);
      return;
    }
    setClearing(true);
    try {
      const targetId = serverTable?.id ?? t.id ?? t.no;
      await apiPatch(`/api/tables/${encodeURIComponent(targetId)}/status`, { status: "cleaning" });
      await queryClient.invalidateQueries({ queryKey: ["tables"] });
      toast.success(`${tableName(t.no)} sent for cleaning`, description ? { description } : undefined);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not clear table";
      toast.error(msg);
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
    } finally {
      setClearing(false);
    }
  };

  const handleMerge = async () => {
    if (!mergeTo || merging) return;
    if (!session || session.locked) {
      toast.error("Sign in to merge tables");
      return;
    }
    const candidate = mergeCandidates.find((x) => (x.id ?? x.no) === mergeTo);
    setMerging(true);
    try {
      const primaryId = serverTable?.id ?? t.id ?? t.no;
      await apiPost(`/api/tables/${encodeURIComponent(primaryId)}/merge`, {
        secondaryTableIds: [mergeTo],
      });
      await queryClient.invalidateQueries({ queryKey: ["tables"] });
      setMergeTo("");
      toast.success(
        candidate
          ? `Merged ${tableName(candidate.no)} into ${tableName(t.no)}`
          : `Merged table into ${tableName(t.no)}`,
      );
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not merge tables";
      toast.error(msg);
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
    } finally {
      setMerging(false);
    }
  };

  const handleUnmerge = async () => {
    if (unmerging) return;
    if (!session || session.locked) {
      toast.error("Sign in to unmerge tables");
      return;
    }
    setUnmerging(true);
    try {
      const targetId = serverTable?.id ?? t.id ?? t.no;
      const res = await apiPost<{
        primaryTableNo: string;
        releasedTables: Array<{ id: string; tableNo: string }>;
      }>(`/api/tables/${encodeURIComponent(targetId)}/unmerge`, {});
      await queryClient.invalidateQueries({ queryKey: ["tables"] });
      const count = res.releasedTables.length;
      toast.success(
        count > 0
          ? `Unmerged ${res.releasedTables.map((r) => tableName(r.tableNo)).join(", ")}`
          : `${tableName(t.no)} is no longer merged`,
      );
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not unmerge tables";
      toast.error(msg);
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
    } finally {
      setUnmerging(false);
    }
  };

  const submitReserve = (e: React.FormEvent) => {
    e.preventDefault();
    setResvTried(true);
    const trimmed = resv.name.trim();
    if (!trimmed) {
      document.getElementById("resv-name")?.focus();
      return;
    }
    const startMin = parseTimeToMin(resv.at);
    const formattedAt = fmtMin(startMin);
    const nowMin = now ? now.getHours() * 60 + now.getMinutes() : null;
    reservations.add(
      {
        name: trimmed,
        phone: "",
        guests: resv.guests,
        day: 0,
        start: startMin,
        duration: 90,
        table: t.no,
        source: "Walk-in",
        note: "",
      },
      nowMin,
    );
    tablesApi.reserve(t.no, { name: trimmed, at: formattedAt, guests: resv.guests });
    toast.success(`${tableName(t.no)} reserved for ${trimmed} at ${formattedAt}`);
    setReserving(false);
    setResvTried(false);
  };

  const panelBody = (
    <>
      <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
        {(t.status === "occupied" || t.status === "billing") && (
          <>
            <div className="divide-y rounded-2xl border px-4">
              <Row icon={Users} label="Guests" value={`${t.guests ?? 0} of ${t.seats}`} />
              <Row icon={Clock3} label="Seated" value={overTurn ? `${fmtDuration(t.mins)} · over ${cfg.turnTarget} min target` : fmtDuration(t.mins)} />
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
                      <span className="tabular-nums">{rs(l.qty * l.unitPrice)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}

        {t.status === "reserved" && (
          <div className="space-y-4">
            {displayResv ? (
              <div className="rounded-2xl border p-4">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CalendarClock className="size-4" aria-hidden="true" /> Reservation
                </p>
                <p className="mt-1 text-lg font-semibold">{displayResv.name}</p>
                <p className="text-sm text-muted-foreground">
                  {displayResv.at} · {displayResv.guests} guests
                  {displayResv.occasion ? ` · ${displayResv.occasion}` : ""}
                </p>
                {displayResv.note && <p className="mt-2 text-xs text-muted-foreground">{displayResv.note}</p>}
                <p className="mt-2 text-xs text-muted-foreground">Held for {cfg.reservationHold} min after the booking time, then the table can be given away.</p>
              </div>
            ) : (
              <div className="rounded-2xl border p-4">
                <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <CalendarClock className="size-4" aria-hidden="true" /> Reservation
                </p>
                <p className="mt-2 text-sm text-muted-foreground">Reserved table — booking details are managed in Reservations.</p>
                <Link
                  href="/reservations"
                  className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-[#c2410c] underline-offset-4 hover:underline dark:text-[#ff8a4c]"
                >
                  Open Reservations
                </Link>
              </div>
            )}
            {cfg.assignWaiter && (
              <div className="space-y-1.5">
                <Label htmlFor="reserved-server">Assign server</Label>
                <Select value={selectedServer ? (selectedServer.id ?? selectedServer.name) : ""} onValueChange={setServerKey}>
                  <SelectTrigger id="reserved-server" className="h-11! w-full rounded-xl">
                    <SelectValue placeholder="Choose a server" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    {serverOptions.map((sv) => {
                      const val = sv.id ?? sv.name;
                      return (
                        <SelectItem key={val} value={val}>
                          {sv.name}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}

        {t.status === "available" && !reserving && (
          <div className="space-y-3">
            <p className="text-sm font-medium">Seat a party</p>
            <div className={cn("grid gap-2", cfg.assignWaiter ? "grid-cols-[auto_1fr]" : "grid-cols-[auto]")}>
              <Stepper value={guests} min={1} max={t.seats + 2} onChange={setGuests} label="guests" />
              {/* Settings › Tables › assign a waiter when seating */}
              {cfg.assignWaiter && (
                <Select value={selectedServer ? (selectedServer.id ?? selectedServer.name) : ""} onValueChange={setServerKey}>
                  <SelectTrigger className="h-11! w-full rounded-xl" aria-label="Server">
                    <SelectValue placeholder="Choose a server" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    {serverOptions.map((sv) => {
                      const val = sv.id ?? sv.name;
                      return (
                        <SelectItem key={val} value={val}>
                          {sv.name}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              )}
            </div>
            {partyPicks.length > 0 && (
              <div role="group" aria-label="Quick party size" className="flex flex-wrap gap-1.5">
                {partyPicks.map((p) => {
                  const active = guests === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setGuests(p.value)}
                      className={cn(
                        "h-9 min-w-10 rounded-full border px-3 text-xs font-medium tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 sm:h-8",
                        active
                          ? "border-transparent bg-foreground text-background"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            )}
            {guests > t.seats && <p className="text-xs text-warning-foreground">More guests than seats — add chairs or move to a bigger table.</p>}
          </div>
        )}

        {t.status === "available" && reserving && (
          <div className="space-y-3">
            <p className="text-sm font-medium">Reserve this table</p>
            <div className="space-y-1.5">
              <Label htmlFor="resv-name">Guest name</Label>
              <Input
                id="resv-name"
                autoFocus
                value={resv.name}
                onChange={(e) => setResv({ ...resv, name: e.target.value })}
                aria-invalid={Boolean(resvNameError)}
                aria-describedby={resvNameError ? "resv-name-error" : undefined}
                className="h-11 rounded-xl"
                placeholder="e.g. Farah Siddiqui"
              />
              {resvNameError && (
                <p id="resv-name-error" className="text-xs text-[#b91c1c] dark:text-[#fca5a5]">
                  {resvNameError}
                </p>
              )}
            </div>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="resv-time">Time</Label>
                <Input id="resv-time" type="time" value={resv.at} onChange={(e) => setResv({ ...resv, at: e.target.value })} className="h-11 rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <span id="resv-guests-label" className="block text-sm leading-none font-medium">
                  Guests
                </span>
                <Stepper value={resv.guests} min={1} max={t.seats} onChange={(n) => setResv({ ...resv, guests: n })} label="reservation guests" labelledBy="resv-guests-label" />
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
                <SelectTrigger className="h-11! w-full rounded-xl" aria-label="Move to table">
                  <SelectValue placeholder={free.length ? "Choose a free table" : "No free table fits"} />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {free.map((x) => {
                    const destFloor = floorName(x.area);
                    return (
                      <SelectItem key={x.no} value={x.no}>
                        {tableName(x.no)} · {x.seats} seats{destFloor ? ` · ${destFloor}` : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                className={cn("h-11 rounded-xl", SECONDARY)}
                disabled={!moveTo}
                onClick={() => {
                  const dest = moveTo;
                  tablesApi.move(t.no, dest);
                  dispatch({ type: "retable", from: t.no, to: dest });
                  toast.success(`Party moved from ${tableName(t.no)} to ${tableName(dest)}`);
                  setMoveTo("");
                  onMoved?.(dest);
                }}
              >
                <ArrowRightLeft /> Move
              </Button>
            </div>
          </div>
        )}

        {(isMerged || (cfg.mergeTables && !mergedParent && t.status !== "cleaning")) && (
          <div className="space-y-2.5 rounded-2xl border bg-muted/30 p-3.5">
            {isMerged && (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <Link2 className="size-4 shrink-0 text-[#c2410c] dark:text-[#fdba74]" aria-hidden="true" />
                    {mergedParent
                      ? `Merged into ${tableName(mergedParent.no)}`
                      : `Merged with ${mergedChildren.map((c) => tableName(c.no)).join(", ")}`}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {mergedParent
                      ? "Release to return this table to Available."
                      : "Release to free the joined table(s)."}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={unmerging}
                  onClick={() => void handleUnmerge()}
                  className={cn("h-11 shrink-0 rounded-xl px-3.5", SECONDARY)}
                >
                  <Unlink2 className="size-4" />
                  {unmerging ? "Unmerging…" : "Unmerge"}
                </Button>
              </div>
            )}

            {cfg.mergeTables && !mergedParent && t.status !== "cleaning" && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Merge another table</p>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <Select value={mergeTo} onValueChange={setMergeTo}>
                    <SelectTrigger className="h-11! w-full rounded-xl" aria-label="Merge table">
                      <SelectValue
                        placeholder={
                          mergeCandidates.length ? "Choose an available table" : "No free tables to merge"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl">
                      {mergeCandidates.map((x) => {
                        const val = x.id ?? x.no;
                        const destFloor = floorName(x.area);
                        return (
                          <SelectItem key={val} value={val}>
                            {tableName(x.no)} · {x.seats} seats{destFloor ? ` · ${destFloor}` : ""}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!mergeTo || merging}
                    onClick={() => void handleMerge()}
                    className={cn("h-11 rounded-xl px-3.5", SECONDARY)}
                  >
                    <Link2 className="size-4" />
                    {merging ? "Merging…" : "Merge"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* actions */}
      <div className="grid gap-2 border-t p-4">
        {t.status === "available" &&
          (reserving ? (
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                className={cn("h-11", SECONDARY)}
                onClick={() => {
                  setReserving(false);
                  setResvTried(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" className={cn("h-11", TABLES_PRIMARY)}>
                Save reservation
              </Button>
            </div>
          ) : (
            <>
              <Button
                className={cn("h-11", TABLES_PRIMARY)}
                onClick={() => {
                  tablesApi.seat(
                    t.no,
                    guests,
                    cfg.assignWaiter ? selectedServer?.name : undefined,
                    cfg.assignWaiter ? (selectedServer?.id ?? null) : null,
                  );
                  toast.success(
                    `${guests} guests seated at ${tableName(t.no)}`,
                    cfg.assignWaiter && selectedServer ? { description: `Server: ${selectedServer.name}` } : undefined,
                  );
                }}
              >
                <Users /> Seat {guests} guests
              </Button>
              <Button variant="outline" className={cn("h-11", SECONDARY)} onClick={() => setReserving(true)}>
                <CalendarClock /> Reserve
              </Button>
            </>
          ))}

        {t.status === "reserved" && (
          <>
            <Button
              className={cn("h-11", TABLES_PRIMARY)}
              onClick={() => {
                const partyGuests = displayResv?.guests ?? guests;
                const partyName = displayResv?.name;
                if (liveBooking) {
                  reservations.setStatus(liveBooking.id, "arrived");
                }
                tablesApi.seat(
                  t.no,
                  partyGuests,
                  cfg.assignWaiter ? selectedServer?.name : undefined,
                  cfg.assignWaiter ? (selectedServer?.id ?? null) : null,
                );
                toast.success(
                  partyName ? `${partyName} seated at ${tableName(t.no)}` : `${partyGuests} guests seated at ${tableName(t.no)}`,
                  cfg.assignWaiter && selectedServer ? { description: `Server: ${selectedServer.name}` } : undefined,
                );
              }}
            >
              <Check /> Guests arrived · seat them
            </Button>
            <Button
              variant="outline"
              className={cn("h-11", SECONDARY)}
              onClick={() => {
                if (liveBooking) {
                  reservations.setStatus(liveBooking.id, "cancelled");
                }
                tablesApi.cancelReservation(t.no);
                toast.success(`Reservation cancelled for ${tableName(t.no)}`);
              }}
            >
              Cancel reservation
            </Button>
          </>
        )}

        {t.status === "occupied" && (
          <>
            <Button className={cn("h-11", TABLES_PRIMARY)} onClick={takeOrder}>
              <ShoppingBag /> {orders.length ? "Add items in POS" : "Take order in POS"}
            </Button>
            {t.prepaid && canClearTable ? (
              <Button
                variant="outline"
                disabled={clearing}
                className={cn("h-11", SECONDARY)}
                onClick={() => void clearTable("Paid before the meal")}
              >
                <Check /> {clearing ? "Clearing…" : "Guests left · clear table"}
              </Button>
            ) : (
              <Button
                variant="outline"
                className={cn("h-11", SECONDARY)}
                onClick={() => {
                  tablesApi.requestBill(t.no);
                  toast.success(`Bill requested for ${tableName(t.no)}`);
                }}
              >
                <Receipt /> Request bill
              </Button>
            )}
          </>
        )}

        {t.status === "billing" && (
          <>
            <Button className={cn("h-11", TABLES_PRIMARY)} onClick={takeOrder}>
              <Receipt /> Take payment in POS · {rs(bill)}
            </Button>
            {hasUnpaidOrder ? (
              <Button
                variant="outline"
                className={cn("h-11", SECONDARY)}
                onClick={settleBill}
              >
                Settle bill{activeBillNo ? ` #${activeBillNo}` : ""}
              </Button>
            ) : canClearTable ? (
              <Button
                variant="outline"
                disabled={clearing}
                className={cn("h-11", SECONDARY)}
                onClick={() => void clearTable("Order already settled")}
              >
                {clearing ? "Clearing…" : "Clear table"}
              </Button>
            ) : null}
          </>
        )}

        {t.status === "cleaning" && (
          <Button
            className={cn("h-11", TABLES_PRIMARY)}
            onClick={() => {
              tablesApi.markClean(t.no);
              toast.success(`${tableName(t.no)} is ready for guests`);
            }}
          >
            <Sparkles /> Mark clean
          </Button>
        )}
      </div>
    </>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3 border-b p-5">
        <div>
          <p className="text-xs text-muted-foreground">
            {area} · {t.seats} seats
          </p>
          <h2 className="text-2xl font-semibold tracking-tight">{tableName(t.no)}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", s.chip)}>
              <span className={cn("size-1.5 rounded-full", s.dot)} aria-hidden="true" />
              {s.label}
            </span>
            {mergedParent && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ffedd5] px-2.5 py-0.5 text-xs font-medium text-[#9a3412] dark:bg-[#ea580c]/20 dark:text-[#fdba74]">
                <Link2 className="size-3" aria-hidden="true" />
                Merged into {tableName(mergedParent.no)}
              </span>
            )}
            {!mergedParent && mergedChildren.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ffedd5] px-2.5 py-0.5 text-xs font-medium text-[#9a3412] dark:bg-[#ea580c]/20 dark:text-[#fdba74]">
                <Link2 className="size-3" aria-hidden="true" />
                +{mergedChildren.length} merged
              </span>
            )}
          </div>
        </div>
        {onClose && (
          <Button variant="ghost" size="icon" className={cn("size-11 lg:size-10", SECONDARY)} onClick={onClose} aria-label="Close table details">
            <X />
          </Button>
        )}
      </div>

      {t.status === "available" && reserving ? (
        <form onSubmit={submitReserve} noValidate className="flex min-h-0 flex-1 flex-col">
          {panelBody}
        </form>
      ) : (
        panelBody
      )}
    </div>
  );
}
