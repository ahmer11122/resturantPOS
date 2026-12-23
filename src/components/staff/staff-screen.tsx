"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "@/lib/toast";
import { Banknote, CalendarDays, ChevronDown, Download, FileSpreadsheet, FileText, Pencil, Search, Trash2, UserPlus, UsersRound, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaQuery } from "@/hooks/use-mobile";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useSession } from "@/lib/session";
import { useTables } from "@/components/tables/tables-store";
import { useAllBills } from "@/components/bills/bills-store";
import { paidAmount, refundedAmount } from "@/lib/bills-data";
import { cn } from "@/lib/utils";
import { clearStaffFocus, pendingStaffFocus, subscribeStaffFocus } from "@/lib/staff-focus";
import { STAT_GRID } from "@/components/stat-card-style";
import {
  clock,
  firstName,
  mobile,
  STATUS_ORDER,
  statusOf,
  weekMins,
  workedToday,
  type Member,
  type MemberStatus,
} from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { MemberAvatar, punchText, shiftName, shiftText, StatusPill } from "./staff-bits";
import { MemberPanel, type Perf } from "./member-panel";
import { MemberDialog } from "./member-dialog";
import { DeleteDialog } from "./delete-dialog";
import { StaffStatCards, type StaffStat, type StatId } from "./staff-stat-cards";
import { countFilters, FilterMenu, NO_FILTERS, passes, type Filters } from "./staff-filters";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";
import { RosterTab } from "./roster-tab";
import { PayRunTab } from "./pay-run-tab";

type StaffView = "team" | "roster" | "pay-runs";


/** Wide enough for the table and the member column side by side; below this the member opens in a drawer. */
const SIDE_BY_SIDE = "(min-width: 1680px)";

interface Row {
  m: Member;
  status: MemberStatus;
  worked: number;
  week: number;
  perf: Perf;
}

/** The team table's header cells: they stay at the top while a long team scrolls. */
const TH =
  "sticky top-0 z-10 h-11 border-b border-[#f1eeeb] bg-[#faf9f7] px-4 text-center text-[11px] font-semibold tracking-[0.07em] whitespace-nowrap text-[#a8a29e] uppercase dark:border-white/[0.06] dark:bg-[#232020]";

/** The six columns after the name set no width, so whichever of them are showing share the room equally.
    On a tight table their padding shrinks too. */
const COL = "@max-[640px]:px-2";
/** The round row buttons under Action. */
const ACTION = "grid size-8 place-items-center rounded-full border border-[#ece8e4] text-[#78716c] transition-colors dark:border-white/10 dark:text-white/60";
/** The table's two outer edges: Member starts as far in from the left as the Action buttons end from the right. */
const EDGE_L = "pr-4 pl-4 @min-[640px]:pl-8";
const EDGE_R = "pr-4 pl-4 @max-[640px]:pl-2 @min-[640px]:pr-8";
/** The width of the two row buttons together, so the Action heading sits centred over them. */
const ACTIONS_W = "ml-auto w-[4.375rem]";
/** The Member column's cells: photo, then names. */
const MEMBER_GRID = "grid w-32 max-w-full grid-cols-[2.25rem_minmax(0,5rem)] gap-x-3";
/** A one-line body cell of the team table. */
const TD = "px-4 text-center text-[14px] leading-5 whitespace-nowrap";

/* ---------------------------------------------------------------- screen */

/**
 * Staff: the whole team in one table (who is in, their shift, when they clocked in and their mobile
 * number), with the selected person's profile, access and timecards beside it.
 *
 */
export function StaffScreen() {
  const { now: clockNow, branch } = useDashboard();
  const { members, roles, canManageStaff } = useStaff();
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  const { tables } = useTables();
  const bills = useAllBills();
  const sideBySide = useMediaQuery(SIDE_BY_SIDE);
  const [view, setView] = useState<StaffView>("team");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [deleting, setDeleting] = useState<Member | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const now = clockNow?.getTime() ?? null;

  // My profile (account menu) asks for one person: clear the search and filters so they are in the list, and open them
  const focus = useSyncExternalStore(subscribeStaffFocus, pendingStaffFocus, () => null);
  useEffect(() => {
    if (!focus) return;
    clearStaffFocus();
    /* eslint-disable react-hooks/set-state-in-effect */
    setView("team");
    setQuery("");
    setFilters(NO_FILTERS);
    setSelected(focus);
    /* eslint-enable react-hooks/set-state-in-effect */
    requestAnimationFrame(() => document.querySelector(`[data-member="${focus}"]`)?.scrollIntoView({ block: "nearest" }));
  }, [focus]);

  // "/" jumps to search, like the other back-office screens
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el?.closest("[role=dialog]")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // what each person rang up today, from the same bills the Bills screen shows
  const salesBy = useMemo(() => {
    const map = new Map<string, { sales: number; orders: number }>();
    const addTo = (who: string | undefined, amount: number) => {
      if (!who) return;
      const cur = map.get(who) ?? { sales: 0, orders: 0 };
      map.set(who, { sales: cur.sales + amount, orders: cur.orders + 1 });
    };
    for (const b of bills) {
      if (b.state === "open" || b.state === "voided") continue;
      const kept = paidAmount(b) - refundedAmount(b);
      addTo(b.server ? `server:${b.server}` : undefined, kept);
      addTo(b.cashier ? `cashier:${b.cashier}` : undefined, kept);
    }
    return map;
  }, [bills]);

  const rows: Row[] = useMemo(() => {
    if (now === null) return [];
    return members
      .map((m) => {
        const first = firstName(m.name);
        const s = m.role === "waiter" ? salesBy.get(`server:${first}`) : m.role === "cashier" ? salesBy.get(`cashier:${first}`) : undefined;
        const perf: Perf =
          m.role === "waiter" || m.role === "cashier"
            ? { kind: "sales", sales: s?.sales ?? 0, orders: s?.orders ?? 0 }
            : m.tickets !== undefined
              ? { kind: "kitchen", tickets: m.tickets, prepMins: m.prepMins ?? 0 }
              : m.drops !== undefined
                ? { kind: "rider", drops: m.drops, tripMins: m.tripMins ?? 0 }
                : null;
        return { m, status: statusOf(m, now), worked: workedToday(m, now), week: weekMins(m, now), perf };
      })
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
  }, [members, now, salesBy]);

  const active = rows.filter((r) => r.m.active);
  const count = (...st: MemberStatus[]) => active.filter((r) => st.includes(r.status)).length;
  const onDuty = count("on", "break");
  const late = count("late");
  const onLeave = count("off");
  const absent = count("missed");
  // the percentages on the cards' bottom line
  const pct = (n: number, of: number) => (of ? (n / of) * 100 : 0);
  const year = clockNow?.getFullYear() ?? 0;
  const beforeThisYear = rows.filter((r) => Number(r.m.joined.slice(-4)) < year).length;
  const growth = pct(rows.length - beforeThisYear, beforeThisYear);
  const activeRate = pct(active.length, rows.length);
  const came = count("on", "break", "done");
  const attendance = pct(came, came + late + absent);
  const leaveRate = pct(onLeave, active.length);
  const stats: StaffStat[] = [
    { id: "total", value: rows.length, label: "Total Staff", figure: `${growth >= 0 ? "+" : "−"}${Math.abs(growth).toFixed(1)}%`, hint: "Team size compared with the start of the year", tone: growth >= 0 ? "good" : "bad" },
    { id: "active", value: active.length, label: "Active Employees", figure: `+${activeRate.toFixed(1)}%`, hint: "Share of the team that is active", tone: activeRate >= 90 ? "good" : "warn" },
    { id: "duty", value: onDuty, label: "On Duty Now", figure: `+${attendance.toFixed(1)}%`, hint: "Attendance: who has come in, of those due by now", tone: attendance >= 90 ? "good" : attendance >= 75 ? "warn" : "bad" },
    { id: "leave", value: onLeave, label: "On Leave Today", figure: `+${leaveRate.toFixed(1)}%`, hint: "Share of the team on leave today", tone: onLeave ? "bad" : "good" },
  ];
  // each card applies its own filter to the table; clicking it again clears it
  const STAT_FILTER: Record<StatId, Filters> = {
    total: NO_FILTERS,
    active: NO_FILTERS,
    duty: { ...NO_FILTERS, status: ["on", "break"] },
    leave: { ...NO_FILTERS, status: ["off"] },
  };
  const same = (a: Filters, b: Filters) => JSON.stringify(a) === JSON.stringify(b);
  const pickedStat = (["duty", "leave"] as StatId[]).find((id) => same(filters, STAT_FILTER[id])) ?? null;
  const pickStat = (id: StatId) => setFilters(pickedStat === id ? NO_FILTERS : STAT_FILTER[id]);
  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const shown = rows.filter(
    (r) => passes(r, filters) && (!q || r.m.name.toLowerCase().includes(q) || r.m.empId.toLowerCase().includes(q) || r.m.title.toLowerCase().includes(q) || r.m.station.toLowerCase().includes(q) || (digits.length >= 3 && r.m.phone.replace(/\D/g, "").includes(digits))),
  );


  // wide screens always show someone in the side column; narrow screens open the drawer on demand
  const panelRow = rows.find((r) => r.m.id === selected) ?? (sideBySide ? shown[0] : undefined);
  const tablesOf = (m: Member) =>
    m.role === "waiter"
      ? tables.filter((t) => t.server === firstName(m.name) && (t.status === "occupied" || t.status === "billing")).map((t) => ({ no: t.no, billing: t.status === "billing" }))
      : [];

  const exportCsv = () => {
    const head = ["Employee ID", "Name", "Phone", "Job title", "Role", "Station", "Status", "Shift", "Shift hours", "Hours this week", "PIN set"];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = rows.map((r) => [r.m.empId, r.m.name, r.m.phone, r.m.title, r.m.role, r.m.station, r.status, shiftName(r.m), shiftText(r.m), (r.week / 60).toFixed(1), r.m.pin ? "yes" : "no"].map(esc).join(","));
    const url = URL.createObjectURL(new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `staff-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Team list downloaded", { description: `${rows.length} people, PINs left out.` });
  };

  const exportPayrollXlsx = async () => {
    try {
      const res = await fetch("/api/staff/payroll?format=xlsx", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        let message = `Export failed (${res.status})`;
        try {
          const json = (await res.json()) as { error?: { message?: string } };
          if (json?.error?.message) message = json.error.message;
        } catch {
          // keep fallback message
        }
        throw new Error(message);
      }
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") ?? "";
      const fileMatch = /filename="([^"]+)"/.exec(disp);
      const filename = fileMatch?.[1] ?? `payroll-${new Date().toISOString().slice(0, 10)}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Payroll exported", { description: filename });
    } catch (err) {
      toast.error("Could not export payroll", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    }
  };


  const panel = (onClose?: () => void) =>
    panelRow && now !== null ? (
      <MemberPanel key={panelRow.m.id} member={panelRow.m} status={panelRow.status} now={now} perf={panelRow.perf} tables={tablesOf(panelRow.m)} onClose={onClose} />
    ) : null;

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="p-4 sm:p-6 md:px-px md:pt-px">
        {/* page header: title and tagline on the left, the two actions on the right; the stat cards 16px under it */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading trail={[{ label: "Finance" }, { label: "Staff" }]} title="Staff" description={`Your team, today's shifts and who is clocked in · ${branch.name}`} />
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" onClick={() => setAdding(true)} className="inline-flex h-11 items-center gap-2 rounded-full bg-[#ea580c] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#c2410c]">
              <UserPlus className="size-4" /> Add member
            </button>
            {canManageStaff ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    disabled={!rows.length}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[14px] font-semibold transition-colors hover:bg-[#faf8f5] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                  >
                    <Download className="size-4" /> Export <ChevronDown className="size-3.5 opacity-60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={8} className="w-52 rounded-2xl p-1.5">
                  <DropdownMenuItem onSelect={() => void exportPayrollXlsx()} className="gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px]">
                    <FileSpreadsheet className="size-4 text-[#15803d]" /> Payroll (.xlsx)
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={exportCsv} className="gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px]">
                    <FileText className="size-4 text-muted-foreground" /> Team list (.csv)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <button
                type="button"
                onClick={exportCsv}
                disabled={!rows.length}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[14px] font-semibold transition-colors hover:bg-[#faf8f5] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
              >
                <Download className="size-4" /> Export
              </button>
            )}
          </div>
        </div>

        {now === null ? (
          <div className="space-y-3">
            <div className={STAT_GRID}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[140px] rounded-[23px]" />
              ))}
            </div>
            <Skeleton className="h-11 w-full max-w-xl rounded-full" />
            <Skeleton className="h-[520px] w-full rounded-[20px]" />
          </div>
        ) : (
          <>
            <div className="mb-4 inline-flex items-center gap-1 rounded-full border border-[#ece8e4] bg-[#faf8f5] p-1 dark:border-white/[0.08] dark:bg-white/[0.03]" role="tablist" aria-label="Staff views">
              {([
                { id: "team" as const, label: "Team", icon: UsersRound, show: true },
                { id: "roster" as const, label: "Roster", icon: CalendarDays, show: true },
                { id: "pay-runs" as const, label: "Pay Run", icon: Banknote, show: canManageStaff },
              ] as const)
                .filter((t) => t.show)
                .map((t) => {
                  const Icon = t.icon;
                  const activeTab = view === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab}
                      onClick={() => setView(t.id)}
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold transition-[background-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                        activeTab
                          ? "bg-white text-foreground shadow-[0_1px_3px_rgba(28,25,23,0.12),0_0_0_1px_rgba(28,25,23,0.04)] dark:bg-white/12 dark:text-white"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                      {t.label}
                    </button>
                  );
                })}
            </div>

            {view === "roster" ? (
              <RosterTab canManageStaff={canManageStaff} />
            ) : view === "pay-runs" && canManageStaff ? (
              <PayRunTab isManager={isManager} />
            ) : (
            <>
            <div>
              <StaffStatCards stats={stats} selected={pickedStat} onSelect={pickStat} />
            </div>

            {/* search and filters */}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              {/* the same search field as the Order screen */}
              <label className="relative block w-full sm:w-auto sm:min-w-[240px] sm:flex-1">
                <Search className={`${SEARCH_FIELD_ICON}`} />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
                  placeholder="Search name, ID or phone"
                  aria-label="Search team"
                  className={`${SEARCH_FIELD} h-11 pr-10`}
                />
                {query && (
                  <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute top-1/2 right-2.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                    <X className="size-4" />
                  </button>
                )}
              </label>
              <FilterMenu value={filters} onChange={setFilters} entries={rows} roles={roles} />
            </div>

            <div className="mt-4 grid items-start gap-4 min-[1680px]:grid-cols-[minmax(0,1fr)_390px]">
              {shown.length ? (
                <>
                  {/* the team table, from tablet width up */}
                  <div className="@container hidden overflow-clip rounded-[20px] bg-white ring-1 ring-[#ece8e4] md:block dark:bg-card dark:ring-white/[0.07]">
                    <table className="w-full table-fixed border-collapse text-left">
                      <thead>
                        <tr>
                          {/* centred over photo and name together, the block the cells below are built on */}
                          <th className={cn(TH, EDGE_L, "w-44 text-left @max-[520px]:w-40 @min-[840px]:w-[19%]")}>
                            <span className="block w-32 max-w-full text-center">Member</span>
                          </th>
                          <th className={cn(TH, COL, "@max-[960px]:hidden")}>Emp ID</th>
                          <th className={cn(TH, COL, "@max-[880px]:hidden")}>Role</th>
                          <th className={cn(TH, COL)}>Status</th>
                          <th className={cn(TH, COL, "@max-[760px]:hidden")}>Shift today</th>
                          <th className={cn(TH, COL, "@max-[520px]:hidden")}>Clocked in</th>
                          <th className={cn(TH, COL, "@max-[1000px]:hidden")}>Mobile</th>
                          <th className={cn(TH, EDGE_R, "w-32 @max-[640px]:w-24")}>
                            <span className={cn("block", ACTIONS_W)}>Action</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => {
                          const { m, status } = r;
                          const on = panelRow?.m.id === m.id && (sideBySide || selected === m.id);
                          const punch = punchText(m, status, now, r.worked);
                          const dim = status === "off" || status === "inactive";
                          return (
                            <tr
                              key={m.id}
                              data-member={m.id}
                              tabIndex={0}
                              aria-selected={on}
                              onClick={() => setSelected(m.id)}
                              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSelected(m.id))}
                              className={cn(
                                "h-16 cursor-pointer border-b border-[#f3f0ed] transition-colors outline-none last:border-b-0 hover:bg-[#fbfaf8] focus-visible:bg-[#fbfaf8] dark:border-white/[0.05] dark:hover:bg-white/[0.03]",
                                on && "bg-[#fff7f1] shadow-[inset_3px_0_0_#ea580c] hover:bg-[#fff7f1] dark:bg-[#f26b2a]/10",
                              )}
                            >
                              <td className={EDGE_L}>
                                <span className={cn(MEMBER_GRID, "items-center text-left")}>
                                  <MemberAvatar name={m.name} photo={m.photo} className={cn(dim && "opacity-60")} />
                                  <span className="min-w-0">
                                    <span className="block w-max max-w-32 truncate text-[14px] leading-5 font-semibold tracking-[-0.01em]">{m.name}</span>
                                    {/* on narrow tables the ID and role columns fold in under the name */}
                                    <span className="hidden w-max max-w-32 truncate text-[12.5px] leading-[18px] text-muted-foreground tabular-nums @max-[960px]:block">
                                      {m.empId}
                                      <span className="hidden @max-[880px]:inline"> · {m.title}</span>
                                    </span>
                                  </span>
                                </span>
                              </td>
                              <td className={cn(TD, "text-muted-foreground tabular-nums @max-[960px]:hidden")}>{m.empId}</td>
                              <td className={cn(TD, "@max-[880px]:hidden", dim && "text-muted-foreground")} title={m.station}>
                                {m.title}
                              </td>
                              <td className={cn("px-4", COL)}>
                                <StatusPill member={m} status={status} now={now} className="mx-auto flex w-max" />
                                {/* the narrowest tables drop the Clocked in column; the time moves under the status */}
                                {m.in && (
                                  <span className="mt-1 hidden text-center text-[12px] leading-4 whitespace-nowrap text-muted-foreground tabular-nums @max-[520px]:block">In {clock(m.in)}</span>
                                )}
                              </td>
                              <td className={cn(TD, "@max-[760px]:hidden", (!m.shift || dim) && "text-muted-foreground")} title={m.shift ? shiftText(m) : undefined}>
                                {shiftName(m)}
                              </td>
                              <td className={cn(TD, COL, "tabular-nums @max-[520px]:hidden", punch.warn && "font-medium text-[#b91c1c] dark:text-[#f87171]", punch.main === "—" && "text-muted-foreground/60")} title={punch.sub}>
                                {punch.main}
                              </td>
                              <td className="px-4 @max-[1000px]:hidden">
                                <a
                                  href={`tel:${m.phone.replace(/\s/g, "")}`}
                                  title={`Call ${firstName(m.name)}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => e.stopPropagation()}
                                  className={cn("mx-auto block w-max text-[14px] leading-5 whitespace-nowrap tabular-nums transition-colors hover:text-[#c2410c] dark:hover:text-[#fdba74]", dim && "text-muted-foreground")}
                                >
                                  {mobile(m.phone)}
                                </a>
                              </td>
                              <td className={EDGE_R}>
                                <span className={cn("flex justify-center gap-1.5", ACTIONS_W)}>
                                  <button
                                    type="button"
                                    aria-label={`Edit ${m.name}`}
                                    title="Edit details"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditing(m);
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    className={cn(ACTION, "hover:border-[#f26b2a]/40 hover:bg-[#fff1e8] hover:text-[#c2410c] dark:hover:bg-[#f26b2a]/15 dark:hover:text-[#fdba74]")}
                                  >
                                    <Pencil className="size-[15px]" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Delete ${m.name}`}
                                    title="Delete member"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setDeleting(m);
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    className={cn(ACTION, "hover:border-[#dc2626]/35 hover:bg-[#fff0f0] hover:text-[#b91c1c] dark:hover:bg-[#dc2626]/15 dark:hover:text-[#f87171]")}
                                  >
                                    <Trash2 className="size-[15px]" />
                                  </button>
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* the same people as a list on phones */}
                  <div className="overflow-hidden rounded-[20px] bg-white ring-1 ring-[#ece8e4] md:hidden dark:bg-card dark:ring-white/[0.07]">
                    {shown.map((r) => {
                      const punch = punchText(r.m, r.status, now, r.worked);
                      return (
                        <button key={r.m.id} type="button" onClick={() => setSelected(r.m.id)} className="flex w-full items-center gap-3 border-b border-[#f1eeeb] px-4 py-3.5 text-left last:border-b-0 dark:border-white/[0.06]">
                          <MemberAvatar name={r.m.name} photo={r.m.photo} className="size-10" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] font-semibold">{r.m.name}</span>
                            <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">
                              {r.m.empId} · {r.m.title} · {punch.sub ?? `${shiftName(r.m)} ${r.m.shift ? shiftText(r.m) : ""}`}
                            </span>
                          </span>
                          <StatusPill member={r.m} status={r.status} now={now} />
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="grid place-items-center rounded-[20px] bg-white py-16 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
                  <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                    <UsersRound className="size-5" />
                  </span>
                  <p className="mt-3 text-sm font-medium">{q || countFilters(filters) ? "Nobody matches" : "Nobody here yet"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{countFilters(filters) ? "No one fits these filters." : q ? "Try another name, ID or phone number." : "Add a member to start your team."}</p>
                  {countFilters(filters) > 0 && (
                    <button type="button" onClick={() => setFilters(NO_FILTERS)} className="mt-4 h-9 rounded-full border border-[#e7e2dd] px-4 text-[13px] font-semibold hover:bg-[#faf8f5] dark:border-white/10 dark:hover:bg-white/[0.06]">
                      Clear filters
                    </button>
                  )}
                </div>
              )}

              {/* the selected person, beside the table on wide screens */}
              {sideBySide && panelRow && (
                <aside className="sticky top-0 max-h-[calc(100svh-9.75rem)] overflow-hidden rounded-[20px] bg-white ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">{panel()}</aside>
              )}
            </div>
            {shown.length > 0 && (
              <p className="mt-3 px-1 text-[13px] text-muted-foreground tabular-nums">
                Showing {shown.length} of {filters.status.includes("inactive") ? rows.length : active.length} members
              </p>
            )}
            </>
            )}
          </>
        )}
      </div>

      {/* narrower screens: the selected person in a drawer */}
      <Sheet open={!sideBySide && !!panelRow} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="gap-0 p-0 data-[side=right]:w-[min(460px,100vw)] data-[side=right]:sm:max-w-none"
        >
          <SheetTitle className="sr-only">Team member</SheetTitle>
          {!sideBySide && panel(() => setSelected(null))}
        </SheetContent>
      </Sheet>

      {adding && <MemberDialog onClose={() => setAdding(false)} onSaved={(m) => (setQuery(""), setFilters(NO_FILTERS), setSelected(m.id))} />}
      {deleting && <DeleteDialog member={deleting} onClose={() => setDeleting(null)} onDeleted={() => selected === deleting.id && setSelected(null)} />}
      {editing && <MemberDialog key={editing.id} member={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
