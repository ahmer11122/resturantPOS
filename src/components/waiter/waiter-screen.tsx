"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChefHat, Clock3, HandPlatter, Undo2, UsersRound } from "lucide-react";
import { apiPatch, ApiClientError } from "@/lib/api-client";
import { useKitchen, type LiveTicket } from "@/components/dashboard/kitchen-store";
import { useTables } from "@/components/tables/tables-store";
import { useStaff } from "@/components/staff/staff-store";
import { useQr } from "@/components/qr/qr-store";
import { Calls, OrderCard, useNow } from "@/components/qr/guest-orders";
import { ScreenHeading } from "@/components/screen-heading";
import { useSession } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { playTicketSound } from "@/lib/sound";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { Station } from "@/lib/pos-data";

/*
 * The waiter's pickup screen. The kitchen bumps a dine-in ticket -> it lands here as "Ready to pick up".
 * Pickup claims are persisted atomically on the server so reloads and other waiters see "Picked by <name>".
 * Undoing a served ticket returns it cleanly to "Ready to pick up" (or "With you, to serve" if still claimed).
 */

const UNDO_WINDOW_MS = 30_000;
const tableOf = (source: string) => source.split("·").pop()?.trim() ?? source;
const clock = (sec: number) => (sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);
const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));

/* how long food may sit at the pass before it matters */
const WARM = 120;
const COLD = 240;
const waitTone = (sec: number) => (sec >= COLD ? "text-destructive" : sec >= WARM ? "text-[#b45309] dark:text-[#fbbf24]" : "text-foreground");

const STATION_NOTE: Record<Station, string> = { Kitchen: "Kitchen", BBQ: "BBQ", Tandoor: "Tandoor", Bar: "Bar" };
const PRESS = "transition-[background-color,border-color,color,filter,opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]";

interface TableInfo {
  area: string;
  guests?: number;
  server?: string;
}

function Items({ t, muted = false }: { t: LiveTicket; muted?: boolean }) {
  return (
    <ul className="divide-y divide-border/70">
      {t.items.map((it, i) => (
        <li key={i} className="flex items-baseline gap-3 py-2">
          <span className="w-7 shrink-0 text-[15px] font-semibold tabular-nums">{it.qty}×</span>
          <span className="min-w-0 flex-1">
            <span className={cn("text-[15px] font-medium", muted && "font-normal")}>{it.name}</span>
            {it.detail && <span className="block text-[13px] text-muted-foreground">{it.detail}</span>}
            {it.note && <span className="block text-[13px] text-[#b45309] dark:text-[#fbbf24]">Note: {it.note}</span>}
          </span>
          <span className="shrink-0 text-[12px] text-muted-foreground">{STATION_NOTE[it.station]}</span>
        </li>
      ))}
    </ul>
  );
}

function TableHead({ t, info, right }: { t: LiveTicket; info?: TableInfo; right: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[28px] leading-none font-semibold tracking-tight">{tableOf(t.source)}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
          {info?.area ?? "Dine-in"}
          {info?.guests ? (
            <>
              <span aria-hidden>·</span>
              <UsersRound className="size-3.5" /> {info.guests}
            </>
          ) : null}
          {info?.server && (
            <>
              <span aria-hidden>·</span>
              {info.server}
            </>
          )}
          <span aria-hidden>·</span>
          <span className="tabular-nums">{t.ticketNo ?? t.id}</span>
        </p>
      </div>
      {right}
    </div>
  );
}

function ReadyCard({
  t,
  info,
  fresh,
  busy,
  onPick,
}: {
  t: LiveTicket;
  info?: TableInfo;
  fresh: boolean;
  busy: boolean;
  onPick: () => void;
}) {
  const cold = t.waitingSec >= COLD;
  const passLabel = cold ? "Getting cold" : t.handed === false ? "ready at kitchen" : "at the pass";
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
      className={cn("flex flex-col rounded-2xl border bg-card p-5", fresh && "border-success/60", cold && "border-destructive/50")}
      aria-label={`${tableOf(t.source)} ready to pick up`}
    >
      <TableHead
        t={t}
        info={info}
        right={
          <div className="text-right">
            <p className={cn("text-[24px] leading-none font-semibold tabular-nums", waitTone(t.waitingSec))}>{clock(t.waitingSec)}</p>
            <p className={cn("mt-1.5 text-[12px]", cold ? "font-medium text-destructive" : "text-muted-foreground")}>{passLabel}</p>
          </div>
        }
      />
      <div className="mt-3 flex-1 border-t pt-1">
        <Items t={t} />
      </div>
      <button
        type="button"
        disabled={busy || !t.serverId}
        onClick={onPick}
        className={cn(
          "mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-[15px] font-semibold text-brand-foreground hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50",
          PRESS,
        )}
      >
        <HandPlatter className="size-[18px]" /> {busy ? "Claiming…" : "Pick up from kitchen"}
      </button>
    </motion.article>
  );
}

function CarryingCard({
  t,
  info,
  claimedByName,
  isMine,
  canRelease,
  sinceSec,
  busy,
  onServed,
  onBack,
}: {
  t: LiveTicket;
  info?: TableInfo;
  claimedByName: string;
  isMine: boolean;
  canRelease: boolean;
  sinceSec: number;
  busy: boolean;
  onServed: () => void;
  onBack: () => void;
}) {
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
      className="flex flex-col rounded-2xl border bg-card p-5"
    >
      <TableHead
        t={t}
        info={info}
        right={
          <div className="text-right">
            <p className="text-[14px] font-semibold">Picked by {claimedByName}</p>
            <p className="mt-1 text-[12px] text-muted-foreground tabular-nums">
              {sinceSec < 60 ? "just now" : `${minutes(sinceSec)} min ago`}
            </p>
          </div>
        }
      />
      <div className="mt-3 flex-1 border-t pt-1">
        <Items t={t} muted />
      </div>
      <div className={cn("mt-4 grid gap-2", canRelease ? "grid-cols-[1fr_auto]" : "grid-cols-1")}>
        <button
          type="button"
          disabled={busy || (!isMine && !canRelease)}
          onClick={onServed}
          className={cn(
            "flex h-12 items-center justify-center gap-2 rounded-xl bg-foreground text-[15px] font-semibold text-background hover:opacity-90 disabled:opacity-50",
            PRESS,
          )}
        >
          <Check className="size-[18px]" strokeWidth={2.4} /> Served at {tableOf(t.source)}
        </button>
        {canRelease && (
          <button
            type="button"
            disabled={busy}
            onClick={onBack}
            aria-label={`Release ${tableOf(t.source)} back to the pass`}
            className={cn(
              "flex h-12 items-center gap-1.5 rounded-xl border px-4 text-[14px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50",
              PRESS,
            )}
          >
            <Undo2 className="size-4" /> Back
          </button>
        )}
      </div>
    </motion.article>
  );
}

function Section({ title, count, hint, children }: { title: string; count: number; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        <span className="text-[15px] text-muted-foreground tabular-nums">{count}</span>
        {hint && <span className="ml-auto text-[13px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export function WaiterScreen() {
  const queryClient = useQueryClient();
  const { tickets, served, advance, claimTicket, undoBump, now, realAvgPrepSec } = useKitchen();
  const { tables, areas } = useTables();
  const { members } = useStaff();
  const session = useSession();
  const { waiting: guestOrders, openRequests } = useQr();
  const clockNow = useNow();
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [epochNow, setEpochNow] = useState(0);

  useEffect(() => {
    const initial = setTimeout(() => setEpochNow(Date.now()), 0);
    const id = setInterval(() => setEpochNow(Date.now()), 2000);
    return () => {
      clearTimeout(initial);
      clearInterval(id);
    };
  }, []);

  const me = members.find((m) => m.id === session?.memberId);
  const myId = session?.memberId ?? null;
  const isManager = session?.member?.role === "manager";
  const myName = (me?.name ?? session?.member?.name)?.split(" ")[0];
  const myTables = useMemo(() => new Set(tables.filter((t) => myName && t.server === myName).map((t) => t.no)), [tables, myName]);
  const [scope, setScope] = useState<"mine" | "all" | null>(null);
  // a waiter with tables starts on their own; anyone else sees the whole floor
  const view = scope ?? (myTables.size ? "mine" : "all");

  const infoOf = (source: string): TableInfo | undefined => {
    const t = tables.find((x) => x.no === tableOf(source));
    if (!t) return undefined;
    return { area: areas.find((a) => a.id === t.area)?.name ?? "", guests: t.guests, server: t.server };
  };

  // guest orders from the QR menu: a waiter sees the ones meant for them (or for any waiter) on "My tables"
  const mineOnly = (waiter: string | null | undefined, table: string) => view === "all" || !waiter || waiter.split(" ")[0] === myName || myTables.has(table);
  const newOrders = guestOrders.filter((o) => mineOnly(o.waiter, o.table));
  const tableCalls = openRequests.filter((r) => mineOnly(r.waiter, r.table));

  const foodTickets = tickets.filter((t) => t.kind !== "void_kot" && !/-x\d+$/.test(t.id));
  const dineIn = foodTickets.filter((t) => t.type === "dine-in" && (view === "all" || myTables.has(tableOf(t.source))));
  // Include ALL ready (and handed) tickets so Undo (served -> ready) never hides a ticket inside "Cooking now".
  const atPass = dineIn.filter((t) => t.status === "ready" && !t.claimedById).sort((a, b) => b.waitingSec - a.waitingSec);
  const carrying = dineIn.filter((t) => t.status === "ready" && Boolean(t.claimedById)).sort((a, b) => (a.claimedAt ?? 0) - (b.claimedAt ?? 0));
  const cooking = dineIn.filter((t) => t.status !== "ready").sort((a, b) => b.elapsed - a.elapsed);
  const recent = served.filter((t) => t.kind !== "void_kot" && t.type === "dine-in" && (view === "all" || myTables.has(tableOf(t.source)))).slice(0, 5);
  const counterReady = foodTickets.filter((t) => t.type !== "dine-in" && t.status === "ready").length;

  // a chime + ready alert when the kitchen sends something new to the pass, and a short highlight on its card
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const readyIds = atPass.map((t) => t.id).join(",");
  useEffect(() => {
    const ids = readyIds ? readyIds.split(",") : [];
    if (seen.current === null) {
      seen.current = new Set(ids);
      return;
    }
    const added = ids.filter((id) => !seen.current!.has(id));
    ids.forEach((id) => seen.current!.add(id));
    if (!added.length) return;
    playTicketSound(getSettings().ticketSound);
    const readyNow = atPass.filter((t) => added.includes(t.id));
    if (readyNow.length > 0) {
      const tablesLabel = readyNow.map((t) => tableOf(t.source)).join(", ");
      toast.success(`Ready at the pass: ${tablesLabel}`, {
        description: `${readyNow.length === 1 ? "Order is" : `${readyNow.length} orders are`} waiting for pickup.`,
      });
    }
    setFresh((f) => new Set([...f, ...added]));
    setTimeout(() => setFresh((f) => new Set([...f].filter((id) => !added.includes(id)))), 8000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyIds]);

  const setBusy = (key: string, value: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const pickUp = async (t: LiveTicket) => {
    if (!t.serverId) {
      toast.error("Ticket is not saved on the server yet");
      return;
    }
    setBusy(t.id, true);
    try {
      const ok = await claimTicket(t.serverId, false);
      if (ok) {
        toast.success(`Picked up for ${tableOf(t.source)}`, { description: "Tap Served once it is on the table." });
      }
    } finally {
      setBusy(t.id, false);
    }
  };

  const putBack = async (t: LiveTicket) => {
    if (!t.serverId) return;
    setBusy(t.id, true);
    try {
      const ok = await claimTicket(t.serverId, true);
      if (ok) {
        toast.success(`Returned ${tableOf(t.source)} to the pass`);
      }
    } finally {
      setBusy(t.id, false);
    }
  };

  const serve = async (t: LiveTicket) => {
    if (!t.serverId) {
      advance(t.id);
      return;
    }
    setBusy(t.id, true);
    try {
      await apiPatch(`/api/kitchen/tickets/${encodeURIComponent(t.serverId)}`, { status: "served" });
      void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
      toast.success(`${tableOf(t.source)} served`, {
        description: `${t.ticketNo ?? t.id} is closed. Undo within 30s to return it to Ready.`,
        action: {
          label: "Undo",
          onClick: () => {
            void undoBump(t.serverId);
          },
        },
      });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not mark ticket served";
      toast.error(msg);
      void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
    } finally {
      setBusy(t.id, false);
    }
  };

  const oldest = atPass[0];
  const myCarrying = carrying.filter((t) => myId && t.claimedById === myId);

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="space-y-7 p-4 sm:p-6 md:px-px md:pt-px">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={[{ label: "Restaurant" }, { label: "Waiter" }]}
            title="Waiter"
            description={myName ? `${myName} · pick up from the kitchen and serve` : "Pick up from the kitchen and serve"}
          />
          <div className="flex rounded-xl bg-muted p-1 text-[14px]" role="tablist" aria-label="Whose tables">
            {(
              [
                { id: "mine", label: "My tables", n: myTables.size },
                { id: "all", label: "All tables" },
              ] as const
            ).map((o) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                aria-selected={view === o.id}
                disabled={o.id === "mine" && !myTables.size}
                onClick={() => setScope(o.id)}
                className={cn(
                  "rounded-lg px-4 py-2 transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] disabled:opacity-40",
                  view === o.id ? "bg-background font-semibold shadow-[0_1px_2px_rgba(28,25,23,0.12)]" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {o.label}
                {"n" in o && o.n ? <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{o.n}</span> : null}
              </button>
            ))}
          </div>
        </div>

        {/* orders guests sent from their phones: check, then accept to send to the kitchen */}
        {newOrders.length > 0 && (
          <section>
            <h2 className="text-[15px] font-semibold">
              New orders from guests <span className="font-normal text-muted-foreground">· {newOrders.length}</span>
            </h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Check the order, then accept it to send it to the kitchen.</p>
            <div className="mt-3 grid gap-4 xl:grid-cols-2">
              {newOrders.map((o) => (
                <OrderCard key={o.id} o={o} now={clockNow} />
              ))}
            </div>
          </section>
        )}
        <Calls list={tableCalls} now={clockNow} />

        {/* the one line that says what to do next */}
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-2xl border bg-card px-5 py-4">
          <p className="min-w-0 flex-1 text-[16px]">
            {oldest ? (
              <>
                <span className="font-semibold">Go to the kitchen:</span> {tableOf(oldest.source)}&apos;s food has waited{" "}
                <span className={cn("font-semibold tabular-nums", waitTone(oldest.waitingSec))}>{clock(oldest.waitingSec)}</span>
                {atPass.length > 1 ? ` · ${atPass.length - 1} more after it` : ""}.
              </>
            ) : myCarrying.length ? (
              <>
                <span className="font-semibold">Nothing at the pass.</span> Mark {myCarrying.map((t) => tableOf(t.source)).join(", ")} served once the food is on the table.
              </>
            ) : (
              <>
                <span className="font-semibold">Nothing at the pass.</span> You&apos;ll hear a chime when the kitchen sends food out.
              </>
            )}
          </p>
          <dl className="flex gap-8 text-[13px] text-muted-foreground">
            <div>
              <dt>Ready</dt>
              <dd className="text-[20px] font-semibold text-foreground tabular-nums">{atPass.length}</dd>
            </div>
            <div>
              <dt>Picked up</dt>
              <dd className="text-[20px] font-semibold text-foreground tabular-nums">{carrying.length}</dd>
            </div>
            <div>
              <dt>Cooking</dt>
              <dd className="text-[20px] font-semibold text-foreground tabular-nums">{cooking.length}</dd>
            </div>
          </dl>
        </div>

        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-8">
            <Section title="Ready to pick up" count={atPass.length} hint="Longest wait first">
              {atPass.length ? (
                <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  <AnimatePresence mode="popLayout">
                    {atPass.map((t) => (
                      <ReadyCard
                        key={t.id}
                        t={t}
                        info={infoOf(t.source)}
                        fresh={fresh.has(t.id)}
                        busy={busyIds.has(t.id)}
                        onPick={() => void pickUp(t)}
                      />
                    ))}
                  </AnimatePresence>
                </div>
              ) : carrying.length ? (
                <p className="rounded-2xl border border-dashed px-5 py-4 text-[14px] text-muted-foreground">No more food waiting at the pass.</p>
              ) : (
                <div className="rounded-2xl border border-dashed px-6 py-10 text-center">
                  <ChefHat className="mx-auto size-6 text-muted-foreground" />
                  <p className="mt-2 text-[15px] font-medium">No food waiting at the pass</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">When the kitchen bumps an order it shows here with its table.</p>
                </div>
              )}
              {counterReady > 0 && (
                <p className="mt-3 text-[13px] text-muted-foreground">
                  {counterReady} takeaway or delivery {counterReady === 1 ? "order is" : "orders are"} ready too; the counter hands {counterReady === 1 ? "it" : "them"} out.
                </p>
              )}
            </Section>

            {carrying.length > 0 && (
              <Section title="Picked up, to serve" count={carrying.length} hint="Tap Served at the table">
                <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  <AnimatePresence mode="popLayout">
                    {carrying.map((t) => {
                      const isMine = Boolean(myId && t.claimedById === myId);
                      const canRelease = isMine || isManager;
                      const sinceSec = epochNow > 0 && t.claimedAt ? Math.max(0, Math.round((epochNow - t.claimedAt) / 1000)) : 0;
                      return (
                        <CarryingCard
                          key={t.id}
                          t={t}
                          info={infoOf(t.source)}
                          claimedByName={t.claimedByName ?? "Staff"}
                          isMine={isMine}
                          canRelease={canRelease}
                          sinceSec={sinceSec}
                          busy={busyIds.has(t.id)}
                          onServed={() => void serve(t)}
                          onBack={() => void putBack(t)}
                        />
                      );
                    })}
                  </AnimatePresence>
                </div>
              </Section>
            )}
          </div>

          <div className="space-y-8">
            <Section
              title="Cooking now"
              count={cooking.length}
              hint={realAvgPrepSec !== null ? `About ${minutes(realAvgPrepSec)} min a ticket` : "Not enough data"}
            >
              <div className="divide-y rounded-2xl border bg-card">
                {cooking.length ? (
                  cooking.map((t) => {
                    const done = t.items.filter((i) => i.done).length;
                    const left = realAvgPrepSec !== null ? Math.max(0, realAvgPrepSec - t.cookSec) : null;
                    const progress = done / Math.max(1, t.items.length);
                    return (
                      <div key={t.id} className="px-4 py-3.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="text-[16px] font-semibold">{tableOf(t.source)}</p>
                          <p className={cn("text-[13px] tabular-nums", t.late ? "font-medium text-destructive" : "text-muted-foreground")}>
                            {t.status === "new"
                              ? "Waiting for the cook"
                              : t.late
                                ? `Running late · ${minutes(t.timerSec)} min`
                                : left !== null
                                  ? left > 0
                                    ? `About ${minutes(left)} min left`
                                    : "Nearly ready"
                                  : "Cooking"}
                          </p>
                        </div>
                        <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{t.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</p>
                        <div className="mt-2 flex items-center gap-2.5">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                "h-full w-full origin-left rounded-full transition-transform duration-200 ease-[var(--ease-out)]",
                                t.late ? "bg-destructive" : "bg-foreground/70",
                              )}
                              style={{ transform: `scaleX(${progress})` }}
                            />
                          </div>
                          <span className="text-[12px] text-muted-foreground tabular-nums">
                            {done} of {t.items.length} done
                          </span>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="px-4 py-6 text-center text-[14px] text-muted-foreground">Nothing cooking for these tables.</p>
                )}
              </div>
            </Section>

            <Section title="Served recently" count={recent.length}>
              <div className="divide-y rounded-2xl border bg-card">
                {recent.length ? (
                  recent.map((t) => {
                    const canUndo = Boolean(epochNow > 0 && t.serverId && t.servedAtMs && epochNow - t.servedAtMs < UNDO_WINDOW_MS);
                    return (
                      <div key={t.id} className="flex items-center gap-3 px-4 py-3">
                        <Check className="size-4 shrink-0 text-success" strokeWidth={2.4} />
                        <p className="w-12 shrink-0 text-[15px] font-semibold">{tableOf(t.source)}</p>
                        <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{t.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</p>
                        {canUndo && t.serverId ? (
                          <button
                            type="button"
                            onClick={() => void undoBump(t.serverId)}
                            className={cn(
                              "inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[#ea580c]/30 bg-white px-2.5 text-[12px] font-semibold text-[#c2410c] hover:bg-[#fff7ed] dark:bg-card dark:text-[#fdba74]",
                              PRESS,
                            )}
                          >
                            <Undo2 className="size-3" /> Undo
                          </button>
                        ) : (
                          <p className="flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground tabular-nums">
                            <Clock3 className="size-3.5" />
                            {now - t.servedAt < 60 ? "just now" : `${minutes(now - t.servedAt)} min ago`}
                          </p>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="px-4 py-6 text-center text-[14px] text-muted-foreground">Served orders show here.</p>
                )}
              </div>
            </Section>
          </div>
        </div>
      </div>
    </div>
  );
}
