"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import { apiDelete, apiGet, ApiClientError } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import {
  AlertCircle,
  Ban,
  BadgePercent,
  Banknote,
  CalendarOff,
  ChartNoAxesColumn,
  ClipboardList,
  Clock,
  Coffee,
  HandCoins,
  Info,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Phone,
  Play,
  RefreshCw,
  Undo2,
  UserCheck,
  UserX,
  UsersRound,
  UtensilsCrossed,
  Pencil,
  X,
  type LucideIcon,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  clock,
  effectivePerms,
  firstName,
  hm,
  hours,
  minClock,
  mobile,
  pastMins,
  PERMS,
  WEEK_LIMIT_MIN,
  workedToday,
  type Member,
  type MemberStatus,
  type Perm,
  type RoleId,
} from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { EmpId, shiftName, shiftText, StatusPill } from "./staff-bits";
import { PhotoPicker } from "./photo-picker";
import { DARK_BTN, OUTLINE_BTN } from "./button-styles";
import { MemberDialog } from "./member-dialog";
import { PunchEditDialog } from "./punch-edit-dialog";
import { IssueAdvanceDialog, MarkLeaveDialog } from "./advances-leave-dialogs";

interface LeaveSummary {
  id: string;
  kind: "annual" | "sick" | "casual" | "unpaid";
  isPaid: boolean;
  fromDate: string;
  toDate: string;
  days: number;
  reason: string;
  status: "approved" | "cancelled";
}

interface AdvanceSummary {
  id: string;
  amount: number;
  repaidAmount: number;
  remainingAmount: number;
  payMethod: string;
  reason: string;
  status: "open" | "repaid" | "cancelled";
  businessDate: string;
}

const COMPACT_ACTION =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-[#e7e2dd] bg-white px-3 text-[12.5px] font-semibold text-foreground transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#d6cfc8] hover:bg-[#faf8f5] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";

export type Perf =
  | { kind: "sales"; sales: number; orders: number }
  | { kind: "kitchen"; tickets: number; prepMins: number }
  | { kind: "rider"; drops: number; tripMins: number }
  | null;

export const PERM_ICON: Record<Perm, LucideIcon> = {
  orders: ClipboardList,
  discounts: BadgePercent,
  voids: Ban,
  refunds: Undo2,
  drawer: Banknote,
  menu: UtensilsCrossed,
  reports: ChartNoAxesColumn,
  staff: UsersRound,
  dayClose: Lock,
};

type Tab = "overview" | "access" | "timecards" | "pay";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "access", label: "Access" },
  { id: "timecards", label: "Timecards" },
  { id: "pay", label: "Pay" },
];

const SECTION = "text-[11.5px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase dark:text-white/40";
const BOX = "rounded-2xl border border-[#ece8e4] dark:border-white/[0.08]";
/* ---------------------------------------------------------------- overview */

function Overview({
  m,
  status,
  now,
  perf,
  tables,
  canManageStaff,
  isManager,
  openAdvanceBalance,
  advancesLoading,
  onMarkLeave,
  onIssueAdvance,
  onFixPunch,
}: {
  m: Member;
  status: MemberStatus;
  now: number;
  perf: Perf;
  tables: { no: string; billing: boolean }[];
  canManageStaff: boolean;
  isManager: boolean;
  openAdvanceBalance: number | null;
  advancesLoading: boolean;
  onMarkLeave: () => void;
  onIssueAdvance: () => void;
  onFixPunch: () => void;
}) {
  const { clockIn, startBreak, endBreak, clockOut } = useStaff();
  const [punching, setPunching] = useState(false);
  const worked = workedToday(m, now);
  const week = m.past.reduce((a, d) => a + pastMins(d), 0) + worked;
  const name = firstName(m.name);
  const stats =
    perf?.kind === "sales"
      ? [
          ["Sales", rs(perf.sales)],
          ["Bills", String(perf.orders)],
          ["Avg bill", perf.orders ? rs(perf.sales / perf.orders) : "—"],
        ]
      : perf?.kind === "kitchen"
        ? [
            ["Tickets", String(perf.tickets)],
            ["Avg prep", perf.prepMins ? `${perf.prepMins} min` : "—"],
            ["Worked", hm(worked)],
          ]
        : perf?.kind === "rider"
          ? [
              ["Drops", String(perf.drops)],
              ["Avg trip", `${perf.tripMins} min`],
              ["Worked", hm(worked)],
            ]
          : null;

  const act = (fn: (id: string) => Promise<void>, msg: string) => async () => {
    if (punching) return;
    setPunching(true);
    try {
      await fn(m.id);
      toast.success(msg);
    } catch (err) {
      toast.error("Could not record punch", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setPunching(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-[1fr_1.45fr_0.9fr] gap-3 rounded-2xl border border-[#ece8e4] bg-[#faf8f5] px-4 py-3.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
        {[
          ["Clocked in", m.in ? clock(m.in) : "—"],
          [m.shift ? `${shiftName(m)} shift` : "Scheduled", shiftText(m)],
          ["This week", hours(week)],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0">
            <p className="text-[12px] text-muted-foreground">{k}</p>
            <p className="mt-1 text-[15px] leading-5 font-semibold tracking-[-0.01em] whitespace-nowrap tabular-nums">{v}</p>
          </div>
        ))}
      </div>

      {stats && m.in && (
        <div>
          <p className={SECTION}>Today</p>
          <div className="mt-2.5 grid grid-cols-3 gap-2.5">
            {stats.map(([k, v]) => (
              <div key={k} className={cn(BOX, "px-3.5 py-3")}>
                <p className="text-[12px] text-muted-foreground">{k}</p>
                <p className="mt-1 truncate text-[17px] font-semibold tracking-[-0.025em] tabular-nums">{v}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {m.role === "waiter" && (
        <div>
          <p className={SECTION}>Tables now</p>
          {tables.length ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {tables.map((t) => (
                <span
                  key={t.no}
                  className={cn(
                    "rounded-[10px] border px-2.5 py-1.5 text-[13px] font-semibold",
                    t.billing ? "border-[#fbd9c2] bg-[#fff3ea] text-[#c2410c] dark:border-[#f26b2a]/30 dark:bg-[#f26b2a]/10 dark:text-[#fdba74]" : "border-[#ece8e4] dark:border-white/10",
                  )}
                >
                  {t.no}
                  {t.billing && " · wants bill"}
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-muted-foreground">No tables right now.</p>
          )}
        </div>
      )}

      <div className={cn(BOX, "divide-y divide-[#f4f1ee] dark:divide-white/[0.06]")}>
        <a href={`tel:${m.phone.replace(/\s/g, "")}`} className="flex items-center gap-3 px-4 py-3 text-[13.5px] hover:bg-[#faf8f5] dark:hover:bg-white/[0.03]">
          <Phone className="size-4 text-[#a8a29e]" />
          <span className="text-muted-foreground">Phone</span>
          <span className="ml-auto font-semibold tabular-nums">{mobile(m.phone)}</span>
        </a>
        <div className="flex items-center gap-3 px-4 py-3 text-[13.5px]">
          <UsersRound className="size-4 text-[#a8a29e]" />
          <span className="text-muted-foreground">Station</span>
          <span className="ml-auto font-semibold">{m.station}</span>
        </div>
      </div>

      {m.active && (
        <div className="flex gap-2.5">
          {(status === "late" || status === "soon" || status === "off" || status === "missed") && (
            <>
              {status === "late" && (
                <a href={`tel:${m.phone.replace(/\s/g, "")}`} className={OUTLINE_BTN}>
                  <Phone className="size-4" /> Call {name}
                </a>
              )}
              <button type="button" disabled={punching} className={DARK_BTN} onClick={act(clockIn, `${name} clocked in`)}>
                <LogIn className="size-4" /> Clock in
              </button>
            </>
          )}
          {status === "on" && (
            <>
              <button type="button" disabled={punching} className={OUTLINE_BTN} onClick={act(startBreak, `${name} is on a break`)}>
                <Coffee className="size-4" /> Start break
              </button>
              <button type="button" disabled={punching} className={DARK_BTN} onClick={act(clockOut, `${name} clocked out`)}>
                <LogOut className="size-4" /> Clock out
              </button>
            </>
          )}
          {status === "break" && (
            <>
              <button type="button" disabled={punching} className={OUTLINE_BTN} onClick={act(endBreak, `${name} is back from break`)}>
                <Play className="size-4" /> End break
              </button>
              <button type="button" disabled={punching} className={DARK_BTN} onClick={act(clockOut, `${name} clocked out`)}>
                <LogOut className="size-4" /> Clock out
              </button>
            </>
          )}
        </div>
      )}

      {(canManageStaff || isManager) && (
        <div className="space-y-2.5 border-t border-[#f4f1ee] pt-4 dark:border-white/[0.06]">
          <div className="flex items-center justify-between gap-2">
            <p className={SECTION}>HR actions</p>
            {(canManageStaff || isManager) && openAdvanceBalance !== null && openAdvanceBalance > 0 && (
              <span className="inline-flex h-5 items-center rounded-full bg-[#fff7e6] px-2 text-[11px] font-semibold text-[#b45309] tabular-nums dark:bg-[#d97706]/15 dark:text-[#fbbf24]">
                Open advance {rs(openAdvanceBalance)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageStaff && m.active && (
              <button type="button" onClick={onMarkLeave} className={COMPACT_ACTION}>
                <CalendarOff className="size-3.5 text-[#a8a29e]" /> Mark leave
              </button>
            )}
            {isManager && m.active && (
              <button type="button" onClick={onIssueAdvance} className={COMPACT_ACTION}>
                <HandCoins className="size-3.5 text-[#a8a29e]" />
                Issue advance
                {advancesLoading ? "" : openAdvanceBalance && openAdvanceBalance > 0 ? (
                  <span className="text-muted-foreground tabular-nums">· {rs(openAdvanceBalance)}</span>
                ) : null}
              </button>
            )}
            {isManager && (
              <button type="button" onClick={onFixPunch} className={COMPACT_ACTION}>
                <Clock className="size-3.5 text-[#a8a29e]" /> Fix punch
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- access */

export function Access({ m }: { m: Member }) {
  const { roles, roleOf, saveAccess, resetPin, setActive } = useStaff();
  const [role, setRole] = useState<RoleId>(m.role);
  const [extra, setExtra] = useState<Perm[]>(m.extra);
  const [revoked, setRevoked] = useState<Perm[]>(m.revoked);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const roleDef = roleOf(role);
  const fromRole = new Set(roleDef?.perms ?? []);
  const perms = effectivePerms({ ...m, extra, revoked }, roleDef);
  const name = firstName(m.name);
  const dirty = role !== m.role || extra.join() !== m.extra.join() || revoked.join() !== m.revoked.join();

  const toggle = (p: Perm, on: boolean) => {
    // a switch that now matches the role drops the personal exception
    if (on === fromRole.has(p)) {
      setExtra((l) => l.filter((x) => x !== p));
      setRevoked((l) => l.filter((x) => x !== p));
    } else if (on) setExtra((l) => [...l, p]);
    else setRevoked((l) => [...l, p]);
  };
  const changeRole = (r: RoleId) => {
    setRole(r);
    // personal exceptions belong to the old role
    setExtra([]);
    setRevoked([]);
  };
  const exceptions = [...extra.map((p) => ({ p, on: true })), ...revoked.map((p) => ({ p, on: false }))];
  const label = (p: Perm) => PERMS.find((x) => x.id === p)?.label.toLowerCase() ?? p;

  return (
    <div>
      <div className="grid grid-cols-2 gap-2.5">
        <div className={cn(BOX, "px-3 pt-2 pb-1.5")}>
          <p className="text-[12px] text-muted-foreground">Role</p>
          <Select value={role} onValueChange={(v) => changeRole(v as RoleId)} disabled={!m.active}>
            <SelectTrigger aria-label="Role" className="-ml-1 h-8! w-[calc(100%+0.5rem)] border-0 bg-transparent! px-1 text-[14px] font-semibold shadow-none focus-visible:ring-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              {roles.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className={cn(BOX, "px-3 py-2")}>
          <p className="text-[12px] text-muted-foreground">POS PIN</p>
          <div className="mt-1 flex h-7 items-center justify-between">
            <span className={cn("text-[14px] font-semibold", m.pin ? "tracking-[0.25em]" : "text-[#b45309] dark:text-[#fbbf24]")}>{m.pin ? "••••" : "Not set"}</span>
            <button
              type="button"
              disabled={!m.active || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const pin = await resetPin(m.id);
                  toast.success(`New PIN for ${name}: ${pin}`, { description: "Tell them in person. It won't be shown again." });
                } catch (err) {
                  toast.error("Could not reset PIN", {
                    description: err instanceof ApiClientError ? err.message : "Please try again.",
                  });
                } finally {
                  setBusy(false);
                }
              }}
              className="text-[13px] font-semibold text-[#ea580c] hover:text-[#c2410c] disabled:opacity-40 dark:text-[#fb923c]"
            >
              {m.pin ? "Reset" : "Set PIN"}
            </button>
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-baseline justify-between">
        <p className={SECTION}>What {name} can do</p>
        <p className="text-[12px] text-muted-foreground">From the {roleDef?.name} role</p>
      </div>
      <ul className="mt-1.5 divide-y divide-[#f4f1ee] dark:divide-white/[0.06]">
        {PERMS.map((p) => {
          const Icon = PERM_ICON[p.id];
          const own = extra.includes(p.id) || revoked.includes(p.id);
          return (
            <li key={p.id}>
              <label className="flex cursor-pointer items-center gap-3 py-2.5 text-[13.5px]">
                <Icon className="size-4 shrink-0 text-[#a8a29e]" strokeWidth={1.9} />
                <span>{p.label}</span>
                {own && <span className="text-[11.5px] text-[#a8a29e]">· {name} only</span>}
                <Switch
                  checked={perms.has(p.id)}
                  disabled={!m.active}
                  onCheckedChange={(on) => toggle(p.id, on)}
                  className="ml-auto data-checked:bg-[#1c1917] dark:data-checked:bg-white"
                />
              </label>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex gap-2.5 rounded-xl bg-[#faf8f5] px-3 py-2.5 text-[12.5px] leading-[18px] text-muted-foreground dark:bg-white/[0.03]">
        <Info className="mt-px size-4 shrink-0 text-[#ea580c]" />
        <span>
          {exceptions.length
            ? `${exceptions.map((e) => `${label(e.p)} is ${e.on ? "on" : "off"}`).join(", ").replace(/^./, (c) => c.toUpperCase())} for ${name} only. Everything else follows the ${roleDef?.name} role, so changes there update everyone in it.`
            : `Everything here follows the ${roleDef?.name} role. Switch something to make an exception for ${name} only.`}
        </span>
      </div>

      <div className="mt-5 flex gap-2.5">
        {m.active ? (
          <button type="button" className={OUTLINE_BTN} onClick={() => setConfirm(true)}>
            <UserX className="size-4" /> Deactivate
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            className={OUTLINE_BTN}
            onClick={async () => {
              setBusy(true);
              try {
                await setActive(m.id, true);
                toast.success(`${name} is active again`);
              } catch (err) {
                toast.error("Could not reactivate member", {
                  description: err instanceof ApiClientError ? err.message : "Please try again.",
                });
              } finally {
                setBusy(false);
              }
            }}
          >
            <UserCheck className="size-4" /> Reactivate
          </button>
        )}
        <button
          type="button"
          className={DARK_BTN}
          disabled={!dirty || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await saveAccess(m.id, { role, extra, revoked });
              toast.success(`Saved ${name}'s access`);
            } catch (err) {
              toast.error("Could not save access", {
                description: err instanceof ApiClientError ? err.message : "Please try again.",
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          Save changes
        </button>
      </div>

      <DeactivateDialog member={m} open={confirm} onOpenChange={setConfirm} />
    </div>
  );
}

export function DeactivateDialog({ member, open, onOpenChange }: { member: Member; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { setActive } = useStaff();
  const name = firstName(member.name);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="rounded-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>Deactivate {member.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {name}&apos;s PIN stops working on every till{member.in && !member.out ? " and they are clocked out now" : ""}. Their timecards and sales stay in your reports, and you can reactivate them any time.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="rounded-full">Keep active</AlertDialogCancel>
          <AlertDialogAction
            className="rounded-full bg-[#dc2626] text-white hover:bg-[#b91c1c]"
            onClick={async () => {
              try {
                await setActive(member.id, false);
                toast.success(`${name} deactivated`);
              } catch (err) {
                toast.error("Could not deactivate member", {
                  description: err instanceof ApiClientError ? err.message : "Please try again.",
                });
              }
            }}
          >
            Deactivate
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------------------------------------------------------------- timecards and pay */

const dayName = (now: number, ago: number) => {
  const d = new Date(now);
  d.setDate(d.getDate() - ago);
  return ago === 0 ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
};

function Timecards({
  m,
  now,
  canManageStaff,
  isManager,
  leaves,
  leavesLoading,
  leavesError,
  onRetryLeaves,
  onMarkLeave,
  onFixPunch,
}: {
  m: Member;
  now: number;
  canManageStaff: boolean;
  isManager: boolean;
  leaves: LeaveSummary[];
  leavesLoading: boolean;
  leavesError: boolean;
  onRetryLeaves: () => void;
  onMarkLeave: () => void;
  onFixPunch: () => void;
}) {
  const queryClient = useQueryClient();
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const today = workedToday(m, now);
  const rows = [
    { ago: 0, span: m.in ? `${clock(m.in)} – ${m.out ? clock(m.out) : "now"}` : m.shift ? "Not in yet" : "Day off", mins: today, live: !!m.in && !m.out },
    ...[...m.past].sort((a, b) => a.ago - b.ago).map((d) => ({ ago: d.ago, span: d.in !== undefined && d.out !== undefined ? `${minClock(d.in)} – ${minClock(d.out)}` : "Day off", mins: pastMins(d), live: false })),
  ];
  const total = rows.reduce((a, r) => a + r.mins, 0);

  const cancelLeave = async (leaveId: string) => {
    if (cancellingId) return;
    setCancellingId(leaveId);
    try {
      await apiDelete(`/api/staff/leaves/${encodeURIComponent(leaveId)}`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["staff-leaves"] }),
        queryClient.invalidateQueries({ queryKey: ["staff-roster"] }),
        queryClient.invalidateQueries({ queryKey: ["staff"] }),
      ]);
      toast.success("Leave cancelled");
    } catch (err) {
      toast.error("Could not cancel leave", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <div className={cn(BOX, "divide-y divide-[#f4f1ee] dark:divide-white/[0.06]")}>
          {rows.map((r) => (
            <div key={r.ago} className="flex items-center gap-3 px-4 py-3 text-[13.5px]">
              <span className="w-16 shrink-0 font-semibold">{dayName(now, r.ago)}</span>
              <span className={cn("min-w-0 flex-1 truncate tabular-nums", r.mins ? "text-foreground/85" : "text-muted-foreground")}>{r.span}</span>
              <span className={cn("font-semibold tabular-nums", r.live && "text-[#15803d] dark:text-[#4ade80]")}>{r.mins ? hm(r.mins) : "—"}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 flex justify-between px-1 text-[13px] text-muted-foreground">
          <span>Week so far</span>
          <span className="font-semibold text-foreground tabular-nums">{hm(total)}</span>
        </div>
      </div>

      {(isManager || (canManageStaff && m.active)) && (
        <div className="flex flex-wrap gap-2">
          {isManager && (
            <button type="button" onClick={onFixPunch} className={COMPACT_ACTION}>
              <Clock className="size-3.5 text-[#a8a29e]" /> Fix punch
            </button>
          )}
          {canManageStaff && m.active && (
            <button type="button" onClick={onMarkLeave} className={COMPACT_ACTION}>
              <CalendarOff className="size-3.5 text-[#a8a29e]" /> Mark leave
            </button>
          )}
        </div>
      )}

      <div>
        <p className={SECTION}>Leave history</p>
        {leavesLoading ? (
          <p className="mt-2 text-[12.5px] text-muted-foreground">Loading leaves…</p>
        ) : leavesError ? (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[#fecaca] bg-[#fff5f5] px-3 py-2 text-[12px] text-[#b91c1c] dark:border-[#dc2626]/30 dark:bg-[#dc2626]/10 dark:text-[#f87171]">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="size-3.5" /> Could not load leaves
            </span>
            <button type="button" onClick={onRetryLeaves} className="inline-flex items-center gap-1 font-semibold underline">
              <RefreshCw className="size-3" /> Retry
            </button>
          </div>
        ) : leaves.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-muted-foreground">No leave records yet.</p>
        ) : (
          <div className={cn(BOX, "mt-2 divide-y divide-[#f4f1ee] dark:divide-white/[0.06]")}>
            {leaves.slice(0, 6).map((lv) => (
              <div key={lv.id} className="flex items-center gap-2 px-3.5 py-2.5 text-[12.5px]">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold capitalize">
                    {lv.kind} · {lv.days}d{" "}
                    <span className="font-normal text-muted-foreground">
                      ({lv.isPaid ? "paid" : "unpaid"})
                    </span>
                  </p>
                  <p className="truncate text-[11.5px] text-muted-foreground tabular-nums">
                    {lv.fromDate}{lv.toDate !== lv.fromDate ? ` – ${lv.toDate}` : ""}
                    {lv.reason ? ` · ${lv.reason}` : ""}
                  </p>
                </div>
                {lv.status === "cancelled" ? (
                  <span className="rounded-full bg-[#f5f4f2] px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/[0.06]">
                    Cancelled
                  </span>
                ) : canManageStaff ? (
                  <button
                    type="button"
                    disabled={cancellingId === lv.id}
                    onClick={() => void cancelLeave(lv.id)}
                    className="rounded-full border border-[#fecaca] px-2.5 py-1 text-[11px] font-semibold text-[#b91c1c] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fff0f0] active:scale-[0.97] disabled:opacity-45 dark:border-[#dc2626]/30 dark:text-[#f87171] dark:hover:bg-[#dc2626]/15"
                  >
                    {cancellingId === lv.id ? "Cancelling…" : "Cancel"}
                  </button>
                ) : (
                  <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] font-semibold text-[#1d4ed8] dark:bg-[#2563eb]/15 dark:text-[#93c5fd]">
                    Approved
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Pay({
  m,
  now,
  isManager,
  advances,
  openAdvanceBalance,
  advancesLoading,
  advancesError,
  onRetryAdvances,
  onIssueAdvance,
}: {
  m: Member;
  now: number;
  isManager: boolean;
  advances: AdvanceSummary[];
  openAdvanceBalance: number | null;
  advancesLoading: boolean;
  advancesError: boolean;
  onRetryAdvances: () => void;
  onIssueAdvance: () => void;
}) {
  const week = m.past.reduce((a, d) => a + pastMins(d), 0) + workedToday(m, now);
  const regular = Math.min(week, WEEK_LIMIT_MIN);
  const over = Math.max(0, week - WEEK_LIMIT_MIN);
  const lines: [string, string, string][] = [
    ["Hourly rate", "", rs(m.rate)],
    ["Regular hours", hours(regular), rs((regular / 60) * m.rate)],
    ["Overtime at 1.5×", hours(over), rs((over / 60) * m.rate * 1.5)],
  ];
  return (
    <div className="space-y-4">
      <div>
        <div className={cn(BOX, "divide-y divide-[#f4f1ee] dark:divide-white/[0.06]")}>
          {lines.map(([k, h, v]) => (
            <div key={k} className="flex items-center gap-3 px-4 py-3 text-[13.5px]">
              <span className="text-muted-foreground">{k}</span>
              <span className="ml-auto text-muted-foreground tabular-nums">{h}</span>
              <span className="w-24 text-right font-semibold tabular-nums">{v}</span>
            </div>
          ))}
          <div className="flex items-center px-4 py-3.5 text-[14px]">
            <span className="font-semibold">This week so far</span>
            <span className="ml-auto text-[17px] font-semibold tracking-[-0.02em] tabular-nums">{rs((regular / 60) * m.rate + (over / 60) * m.rate * 1.5)}</span>
          </div>
        </div>
        <p className="mt-2.5 px-1 text-[12.5px] text-muted-foreground">Before tips and advance deductions. Create a pay run to issue payslips.</p>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <p className={SECTION}>Salary advances</p>
          {isManager && m.active && (
            <button type="button" onClick={onIssueAdvance} className={COMPACT_ACTION}>
              <HandCoins className="size-3.5 text-[#a8a29e]" /> Issue advance
            </button>
          )}
        </div>
        <div className={cn(BOX, "mt-2 px-4 py-3 text-[13.5px]")}>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Open balance</span>
            <span className="font-semibold tabular-nums">
              {advancesLoading ? "…" : advancesError ? "—" : rs(openAdvanceBalance ?? 0)}
            </span>
          </div>
        </div>

        {advancesError ? (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[#fecaca] bg-[#fff5f5] px-3 py-2 text-[12px] text-[#b91c1c] dark:border-[#dc2626]/30 dark:bg-[#dc2626]/10 dark:text-[#f87171]">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="size-3.5" /> Could not load advances
            </span>
            <button type="button" onClick={onRetryAdvances} className="inline-flex items-center gap-1 font-semibold underline">
              <RefreshCw className="size-3" /> Retry
            </button>
          </div>
        ) : advances.length > 0 ? (
          <div className={cn(BOX, "mt-2 divide-y divide-[#f4f1ee] dark:divide-white/[0.06]")}>
            {advances.slice(0, 6).map((adv) => (
              <div key={adv.id} className="flex items-center gap-2 px-3.5 py-2.5 text-[12.5px]">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold tabular-nums">{rs(adv.amount)}</p>
                  <p className="truncate text-[11.5px] text-muted-foreground tabular-nums">
                    {adv.businessDate} · {adv.payMethod}
                    {adv.reason ? ` · ${adv.reason}` : ""}
                  </p>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize tabular-nums",
                    adv.status === "open"
                      ? "bg-[#fff7e6] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fbbf24]"
                      : "bg-[#ecfbf1] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]",
                  )}
                >
                  {adv.status === "open" ? `${rs(adv.remainingAmount)} left` : adv.status}
                </span>
              </div>
            ))}
          </div>
        ) : !advancesLoading ? (
          <p className="mt-2 px-1 text-[12.5px] text-muted-foreground">No salary advances recorded.</p>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the panel */

/**
 * One team member: who they are, today at a glance, what their PIN lets them do, their week of
 * punches and what they have earned. Shown beside the team table on wide screens, in a drawer below.
 */
export function MemberPanel({
  member: m,
  status,
  now,
  perf,
  tables,
  onClose,
}: {
  member: Member;
  status: MemberStatus;
  now: number;
  perf: Perf;
  tables: { no: string; billing: boolean }[];
  onClose?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const [editing, setEditing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [fixingPunch, setFixingPunch] = useState(false);
  const { roleOf, canManageStaff } = useStaff();
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  const canViewOps = canManageStaff || session?.memberId === m.id;

  const leavesQuery = useQuery({
    queryKey: ["staff-leaves", m.id],
    queryFn: () =>
      apiGet<{ leaves: LeaveSummary[] }>(
        `/api/staff/leaves?memberId=${encodeURIComponent(m.id)}`,
      ),
    enabled: canViewOps,
    staleTime: 20_000,
  });

  const advancesQuery = useQuery({
    queryKey: ["staff-advances", m.id],
    queryFn: () =>
      apiGet<{ advances: AdvanceSummary[]; openBalanceTotal: number }>(
        `/api/staff/advances?memberId=${encodeURIComponent(m.id)}`,
      ),
    enabled: canViewOps,
    staleTime: 20_000,
  });

  const openAdvanceBalance = advancesQuery.data ? advancesQuery.data.openBalanceTotal : null;
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pt-5 sm:px-6 sm:pt-6">
        <div className="flex items-center gap-3.5">
          <PhotoPicker member={m} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[19px] font-semibold tracking-[-0.025em]">{m.name}</h2>
            <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
              {m.title} · {m.station} · joined {m.joined}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-full border border-[#e7e2dd] px-3 text-[12.5px] font-semibold transition-colors hover:border-[#f26b2a]/50 hover:bg-[#fff6f0] hover:text-[#c2410c] dark:border-white/10 dark:hover:bg-[#f26b2a]/15 dark:hover:text-[#fdba74]"
          >
            <Pencil className="size-3.5" /> Edit
          </button>
          {onClose && (
            <button type="button" aria-label="Close" onClick={onClose} className="grid size-8 shrink-0 place-items-center self-start rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="size-4" />
            </button>
          )}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <EmpId id={m.empId} />
          <StatusPill member={m} status={status} now={now} />
          {status === "on" && m.in && <span className="text-[12.5px] text-muted-foreground tabular-nums">for {hm(workedToday(m, now))}</span>}
          <span className="ml-auto text-[12.5px] text-muted-foreground">{roleOf(m.role)?.name} access</span>
        </div>

        <div className="mt-4 flex gap-1 rounded-xl border border-[#ece8e4] bg-[#faf8f5] p-1 dark:border-white/[0.08] dark:bg-white/[0.03]" role="tablist" aria-label={`${m.name} details`}>
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn("relative h-8 flex-1 rounded-[9px] text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground", tab === t.id && "text-foreground")}
            >
              {tab === t.id && (
                <motion.span
                  layoutId="staff-panel-tab"
                  className="absolute inset-0 rounded-[9px] bg-background shadow-[0_1px_3px_rgba(28,25,23,0.12),0_0_0_1px_rgba(28,25,23,0.04)] dark:bg-white/10"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                />
              )}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-5 sm:px-6 sm:pb-6">
        {tab === "overview" && (
          <Overview
            m={m}
            status={status}
            now={now}
            perf={perf}
            tables={tables}
            canManageStaff={canManageStaff}
            isManager={isManager}
            openAdvanceBalance={openAdvanceBalance}
            advancesLoading={advancesQuery.isLoading}
            onMarkLeave={() => setLeaving(true)}
            onIssueAdvance={() => setAdvancing(true)}
            onFixPunch={() => setFixingPunch(true)}
          />
        )}
        {tab === "access" && <Access key={`${m.id}-${m.role}-${m.extra.join()}-${m.revoked.join()}`} m={m} />}
        {tab === "timecards" && (
          <Timecards
            m={m}
            now={now}
            canManageStaff={canManageStaff}
            isManager={isManager}
            leaves={leavesQuery.data?.leaves ?? []}
            leavesLoading={leavesQuery.isLoading}
            leavesError={leavesQuery.isError}
            onRetryLeaves={() => void leavesQuery.refetch()}
            onMarkLeave={() => setLeaving(true)}
            onFixPunch={() => setFixingPunch(true)}
          />
        )}
        {tab === "pay" && (
          <Pay
            m={m}
            now={now}
            isManager={isManager}
            advances={advancesQuery.data?.advances ?? []}
            openAdvanceBalance={openAdvanceBalance}
            advancesLoading={advancesQuery.isLoading}
            advancesError={advancesQuery.isError}
            onRetryAdvances={() => void advancesQuery.refetch()}
            onIssueAdvance={() => setAdvancing(true)}
          />
        )}
      </div>
      {!m.active && (
        <p className="flex items-center gap-2 border-t px-6 py-3 text-[12.5px] text-muted-foreground">
          <KeyRound className="size-3.5" /> PIN switched off while deactivated
        </p>
      )}
      {editing && <MemberDialog member={m} onClose={() => setEditing(false)} />}
      {leaving && <MarkLeaveDialog member={m} onClose={() => setLeaving(false)} />}
      {advancing && (
        <IssueAdvanceDialog
          member={m}
          openBalance={openAdvanceBalance ?? 0}
          onClose={() => setAdvancing(false)}
        />
      )}
      {fixingPunch && <PunchEditDialog member={m} onClose={() => setFixingPunch(false)} />}
    </div>
  );
}
