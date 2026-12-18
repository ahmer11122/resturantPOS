"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChefHat, Clock3, HandPlatter, Undo2, UsersRound } from "lucide-react";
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
 * The waiter's pickup screen. The kitchen bumps a dine-in ticket → it lands here as "Ready to pick up".
 * The waiter taps Pick up at the pass (the kitchen sees the food has left), carries it, then Served at the table,
 * which clears the ticket from the kitchen too. Cooking orders show underneath so the waiter knows what comes next.
 */

/* ---- who picked what up: kept outside React so it survives moving between screens ---- */
const picked = new Map<string, { by: string; at: number }>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const usePicked = () => {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return picked;
};

const tableOf = (source: string) => source.split("·").pop()?.trim() ?? source;
const clock = (sec: number) => (sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);
const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));

/* how long food may sit at the pass before it matters */
const WARM = 120;
const COLD = 240;
const waitTone = (sec: number) => (sec >= COLD ? "text-destructive" : sec >= WARM ? "text-[#b45309] dark:text-[#fbbf24]" : "text-foreground");

const STATION_NOTE: Record<Station, string> = { Kitchen: "Kitchen", BBQ: "BBQ", Tandoor: "Tandoor", Bar: "Bar" };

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

function ReadyCard({ t, info, fresh, onPick }: { t: LiveTicket; info?: TableInfo; fresh: boolean; onPick: () => void }) {
  const cold = t.waitingSec >= COLD;
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.22 }}
      className={cn("flex flex-col rounded-2xl border bg-card p-5", fresh && "border-success/60", cold && "border-destructive/50")}
      aria-label={`${tableOf(t.source)} ready at the pass`}
    >
      <TableHead
        t={t}
        info={info}
        right={
          <div className="text-right">
            <p className={cn("text-[24px] leading-none font-semibold tabular-nums", waitTone(t.waitingSec))}>{clock(t.waitingSec)}</p>
            <p className={cn("mt-1.5 text-[12px]", cold ? "font-medium text-destructive" : "text-muted-foreground")}>{cold ? "Getting cold" : "at the pass"}</p>
          </div>
        }
      />
      <div className="mt-3 flex-1 border-t pt-1">
        <Items t={t} />
      </div>
      <button
        type="button"
        onClick={onPick}
        className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-[15px] font-semibold text-brand-foreground transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <HandPlatter className="size-[18px]" /> Pick up from kitchen
      </button>
    </motion.article>
  );
}

function CarryingCard({ t, info, by, sinceSec, onServed, onBack }: { t: LiveTicket; info?: TableInfo; by: string; sinceSec: number; onServed: () => void; onBack: () => void }) {
  return (
    <motion.article layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.22 }} className="flex flex-col rounded-2xl border bg-card p-5">
      <TableHead
        t={t}
        info={info}
        right={
          <div className="text-right">
            <p className="text-[15px] font-semibold">{by}</p>
            <p className="mt-1 text-[12px] text-muted-foreground tabular-nums">picked up {sinceSec < 60 ? "just now" : `${minutes(sinceSec)} min ago`}</p>
          </div>
        }
      />
      <div className="mt-3 flex-1 border-t pt-1">
        <Items t={t} muted />
      </div>
      <div className="mt-4 grid grid-cols-[1fr_auto] gap-2">
        <button type="button" onClick={onServed} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-foreground text-[15px] font-semibold text-background transition-opacity hover:opacity-90">
          <Check className="size-[18px]" strokeWidth={2.4} /> Served at {tableOf(t.source)}
        </button>
        <button type="button" onClick={onBack} aria-label={`Put ${tableOf(t.source)} back at the pass`} className="flex h-12 items-center gap-1.5 rounded-xl border px-4 text-[14px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <Undo2 className="size-4" /> Back
        </button>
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
  const { tickets, served, advance, undoBump, now, avgPrepSec } = useKitchen();
  const { tables, areas } = useTables();
  const { members } = useStaff();
  const session = useSession();
  const pickedMap = usePicked();
  const { waiting: guestOrders, openRequests } = useQr();
  const clockNow = useNow();

  const me = members.find((m) => m.id === session?.memberId);
  const myName = me?.name.split(" ")[0];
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
  const atPass = dineIn.filter((t) => t.status === "ready" && t.handed !== false && !pickedMap.has(t.id)).sort((a, b) => b.waitingSec - a.waitingSec);
  const carrying = dineIn.filter((t) => t.status === "ready" && t.handed !== false && pickedMap.has(t.id));
  const cooking = dineIn.filter((t) => t.status !== "ready" || t.handed === false).sort((a, b) => b.elapsed - a.elapsed);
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

  const pickUp = (t: LiveTicket) => {
    pickedMap.set(t.id, { by: myName ?? "You", at: now });
    bump();
    toast.success(`Picked up for ${tableOf(t.source)}`, { description: "Tap Served once it is on the table." });
  };
  const putBack = (t: LiveTicket) => {
    pickedMap.delete(t.id);
    bump();
  };
  const serve = (t: LiveTicket) => {
    advance(t.id);
    pickedMap.delete(t.id);
    bump();
    toast.success(`${tableOf(t.source)} served`, {
      description: `${t.ticketNo ?? t.id} is closed. The guest's phone now shows it as served.`,
      action: t.serverId
        ? {
            label: "Undo",
            onClick: () => {
              void undoBump(t.serverId);
            },
          }
        : undefined,
    });
  };

  const oldest = atPass[0];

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
                className={cn("rounded-lg px-4 py-2 transition-colors disabled:opacity-40", view === o.id ? "bg-background font-semibold shadow-[0_1px_2px_rgba(28,25,23,0.12)]" : "text-muted-foreground hover:text-foreground")}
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
            ) : carrying.length ? (
              <>
                <span className="font-semibold">Nothing at the pass.</span> Mark {carrying.map((t) => tableOf(t.source)).join(", ")} served once the food is on the table.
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
              <dt>With you</dt>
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
                      <ReadyCard key={t.id} t={t} info={infoOf(t.source)} fresh={fresh.has(t.id)} onPick={() => pickUp(t)} />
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
              <Section title="With you, to serve" count={carrying.length} hint="Tap Served at the table">
                <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  <AnimatePresence mode="popLayout">
                    {carrying.map((t) => {
                      const p = pickedMap.get(t.id)!;
                      return <CarryingCard key={t.id} t={t} info={infoOf(t.source)} by={p.by} sinceSec={Math.max(0, now - p.at)} onServed={() => serve(t)} onBack={() => putBack(t)} />;
                    })}
                  </AnimatePresence>
                </div>
              </Section>
            )}
          </div>

          <div className="space-y-8">
            <Section title="Cooking now" count={cooking.length} hint={`About ${minutes(avgPrepSec)} min a ticket`}>
              <div className="divide-y rounded-2xl border bg-card">
                {cooking.length ? (
                  cooking.map((t) => {
                    const done = t.items.filter((i) => i.done).length;
                    const left = Math.max(0, avgPrepSec - t.cookSec);
                    return (
                      <div key={t.id} className="px-4 py-3.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="text-[16px] font-semibold">{tableOf(t.source)}</p>
                          <p className={cn("text-[13px] tabular-nums", t.late ? "font-medium text-destructive" : "text-muted-foreground")}>
                            {t.status === "new" ? "Waiting for the cook" : t.late ? `Running late · ${minutes(t.timerSec)} min` : left > 0 ? `About ${minutes(left)} min left` : "Any moment now"}
                          </p>
                        </div>
                        <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{t.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</p>
                        <div className="mt-2 flex items-center gap-2.5">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div className={cn("h-full rounded-full", t.late ? "bg-destructive" : "bg-foreground/70")} style={{ width: `${(done / t.items.length) * 100}%` }} />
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
                  recent.map((t) => (
                    <div key={t.id} className="flex items-center gap-3 px-4 py-3">
                      <Check className="size-4 text-success" strokeWidth={2.4} />
                      <p className="w-12 text-[15px] font-semibold">{tableOf(t.source)}</p>
                      <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{t.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</p>
                      <p className="flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground tabular-nums">
                        <Clock3 className="size-3.5" />
                        {now - t.servedAt < 60 ? "just now" : `${minutes(now - t.servedAt)} min ago`}
                      </p>
                    </div>
                  ))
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
