"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { apiGet, apiPost, apiPut, ApiClientError } from "@/lib/api-client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { MemberAvatar } from "./staff-bits";

interface RosterCell {
  punchId: string;
  businessDate: string;
  scheduledStart: number | null;
  scheduledEnd: number | null;
  startTime: string | null;
  endTime: string | null;
  clockIn: number | null;
  clockOut: number | null;
  status: "scheduled" | "clocked_in" | "on_break" | "clocked_out" | "off" | "leave";
  note: string;
}

interface RosterMember {
  id: string;
  empId: string;
  name: string;
  title: string;
  role: string;
  team: string;
  photoUrl: string;
  active: boolean;
  shifts: Record<string, RosterCell | null>;
}

interface WeekRosterResponse {
  branchId: string;
  businessDate: string;
  weekStart: string;
  weekEnd: string;
  days: string[];
  members: RosterMember[];
}

const DAY_MS = 86_400_000;

function parseDateUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function addDays(dateStr: string, delta: number): string {
  const dt = new Date(parseDateUtc(dateStr).getTime() + delta * DAY_MS);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function formatShortDay(dateStr: string): { weekday: string; dayMonth: string } {
  const dt = parseDateUtc(dateStr);
  return {
    weekday: dt.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
    dayMonth: dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
  };
}

function formatWeekRange(start: string, end: string): string {
  const s = parseDateUtc(start);
  const e = parseDateUtc(end);
  const sText = s.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const eText = e.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${sText} – ${eText}`;
}

function formatHHMM12(hhmm: string | null): string {
  if (!hhmm) return "";
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h < 12 ? "a" : "p";
  const h12 = h % 12 || 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

function shiftTone(startTime: string | null): string {
  if (!startTime) return "bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-white/60";
  const h = Number(startTime.slice(0, 2));
  if (h >= 5 && h < 14) {
    return "bg-[#fff7e6] text-[#92400e] ring-1 ring-[#fde68a]/80 dark:bg-[#d97706]/15 dark:text-[#fcd34d] dark:ring-[#d97706]/30";
  }
  if (h >= 14 && h < 19) {
    return "bg-[#fff3ea] text-[#c2410c] ring-1 ring-[#fbd9c2] dark:bg-[#f26b2a]/15 dark:text-[#fdba74] dark:ring-[#f26b2a]/30";
  }
  return "bg-[#eef2ff] text-[#3730a3] ring-1 ring-[#c7d2fe] dark:bg-[#4f46e5]/15 dark:text-[#a5b4fc] dark:ring-[#4f46e5]/30";
}

const PRESETS: { label: string; start: string; end: string }[] = [
  { label: "Day", start: "10:00", end: "18:00" },
  { label: "Afternoon", start: "16:00", end: "00:00" },
  { label: "Night", start: "20:00", end: "02:00" },
];

const PILL_BTN =
  "inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";

interface EditingTarget {
  member: RosterMember;
  businessDate: string;
  cell: RosterCell | null;
}

export function RosterTab({ canManageStaff }: { canManageStaff: boolean }) {
  const queryClient = useQueryClient();
  const [weekStart, setWeekStart] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [editing, setEditing] = useState<EditingTarget | null>(null);

  const query = useQuery({
    queryKey: ["staff-roster", weekStart ?? "current"],
    queryFn: () =>
      apiGet<WeekRosterResponse>(
        weekStart ? `/api/staff/roster?weekStart=${encodeURIComponent(weekStart)}` : "/api/staff/roster",
      ),
    staleTime: 20_000,
  });

  const data = query.data;
  const activeWeekStart = weekStart ?? data?.weekStart ?? null;

  const shiftWeek = (deltaDays: number) => {
    const base = activeWeekStart ?? data?.weekStart;
    if (!base) return;
    setWeekStart(addDays(base, deltaDays));
  };

  const handleCopyPreviousWeek = async () => {
    if (!data || copying) return;
    setCopying(true);
    try {
      const res = await apiPost<{
        targetWeekStart: string;
        sourceWeekStart: string;
        copied: number;
        skipped: number;
      }>("/api/staff/roster/copy-week", { targetWeekStart: data.weekStart });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["staff-roster"] }),
        queryClient.invalidateQueries({ queryKey: ["staff"] }),
      ]);
      toast.success("Previous week copied", {
        description: `${res.copied} shift${res.copied === 1 ? "" : "s"} copied${res.skipped ? `, ${res.skipped} existing clocked/leave kept` : ""}.`,
      });
    } catch (err) {
      toast.error("Could not copy previous week", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setCopying(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-10 items-center rounded-full border border-[#e7e2dd] bg-white p-1 dark:border-white/10 dark:bg-white/[0.04]">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => shiftWeek(-7)}
              disabled={!activeWeekStart}
              className="grid size-8 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f5f2ee] hover:text-foreground active:scale-[0.97] disabled:opacity-40 dark:hover:bg-white/10"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="min-w-[172px] px-2 text-center text-[13.5px] font-semibold tabular-nums">
              {data ? formatWeekRange(data.weekStart, data.weekEnd) : "Loading week…"}
            </span>
            <button
              type="button"
              aria-label="Next week"
              onClick={() => shiftWeek(7)}
              disabled={!activeWeekStart}
              className="grid size-8 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f5f2ee] hover:text-foreground active:scale-[0.97] disabled:opacity-40 dark:hover:bg-white/10"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          {weekStart !== null && (
            <button type="button" onClick={() => setWeekStart(null)} className={PILL_BTN}>
              This week
            </button>
          )}
        </div>

        {canManageStaff && (
          <button
            type="button"
            disabled={!data || copying}
            onClick={() => void handleCopyPreviousWeek()}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#1c1917] px-4 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#292524] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 dark:bg-white dark:text-[#1c1917] dark:hover:bg-white/90"
          >
            <Copy className="size-4" />
            {copying ? "Copying…" : "Copy previous week"}
          </button>
        )}
      </div>

      {query.isLoading ? (
        <div className="space-y-2 rounded-[20px] bg-white p-4 ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : query.isError ? (
        <div className="grid place-items-center rounded-[20px] bg-white py-14 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#fff0f0] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]">
            <AlertCircle className="size-5" />
          </span>
          <p className="mt-3 text-[14.5px] font-semibold">Could not load roster</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {query.error instanceof ApiClientError ? query.error.message : "Check the connection and retry."}
          </p>
          <button type="button" onClick={() => void query.refetch()} className={cn(PILL_BTN, "mt-4")}>
            <RefreshCw className="size-3.5" /> Retry
          </button>
        </div>
      ) : !data || data.members.length === 0 ? (
        <div className="grid place-items-center rounded-[20px] bg-white py-14 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
          <span className="grid size-11 place-items-center rounded-2xl bg-muted text-muted-foreground">
            <CalendarDays className="size-5" />
          </span>
          <p className="mt-3 text-[14.5px] font-semibold">No active staff to schedule</p>
          <p className="mt-1 text-[13px] text-muted-foreground">Add a team member to start planning weekly shifts.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[20px] bg-white ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
          <table className="w-full min-w-[880px] table-fixed border-collapse text-left">
            <thead>
              <tr className="border-b border-[#f1eeeb] bg-[#faf9f7] dark:border-white/[0.06] dark:bg-[#232020]">
                <th className="sticky left-0 z-10 w-[210px] bg-[#faf9f7] px-5 py-3 text-[11px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase dark:bg-[#232020]">
                  Member
                </th>
                {data.days.map((d) => {
                  const { weekday, dayMonth } = formatShortDay(d);
                  const isToday = d === data.businessDate;
                  return (
                    <th
                      key={d}
                      className={cn(
                        "px-2 py-3 text-center text-[11px] font-semibold tracking-[0.06em] uppercase",
                        isToday ? "text-[#ea580c] dark:text-[#fb923c]" : "text-[#a8a29e]",
                      )}
                    >
                      <span className="block">{weekday}</span>
                      <span className="mt-0.5 block text-[12px] font-medium tracking-normal normal-case tabular-nums">
                        {dayMonth}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.id} className="border-b border-[#f3f0ed] last:border-b-0 dark:border-white/[0.05]">
                  <td className="sticky left-0 z-10 bg-white px-5 py-3 dark:bg-card">
                    <div className="flex items-center gap-2.5">
                      <MemberAvatar name={m.name} photo={m.photoUrl || undefined} className="size-8 text-[11.5px]" />
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-semibold leading-5">{m.name}</p>
                        <p className="truncate text-[11.5px] text-muted-foreground tabular-nums">
                          {m.empId} · {m.title}
                        </p>
                      </div>
                    </div>
                  </td>
                  {data.days.map((d) => {
                    const cell = m.shifts[d] ?? null;
                    const isLeave = cell?.status === "leave";
                    const isOff = cell?.status === "off";
                    const hasShift = Boolean(cell?.startTime && cell?.endTime);
                    const hasClock = cell?.clockIn !== null && cell?.clockIn !== undefined;
                    const clickable = canManageStaff && !isLeave;

                    return (
                      <td key={d} className={cn("p-1.5 text-center align-middle", d === data.businessDate && "bg-[#fffaf6] dark:bg-[#f26b2a]/[0.04]")}>
                        <button
                          type="button"
                          disabled={!clickable}
                          onClick={() => clickable && setEditing({ member: m, businessDate: d, cell })}
                          className={cn(
                            "flex min-h-[48px] w-full flex-col items-center justify-center rounded-xl px-1.5 py-1.5 text-[12px] font-semibold leading-4 tabular-nums transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)]",
                            clickable && "cursor-pointer active:scale-[0.97]",
                            isLeave
                              ? "cursor-default bg-[#eef4ff] text-[#1d4ed8] ring-1 ring-[#bfdbfe] dark:bg-[#2563eb]/15 dark:text-[#93c5fd] dark:ring-[#2563eb]/30"
                              : hasShift
                                ? cn(shiftTone(cell?.startTime ?? null), clickable && "hover:brightness-95 dark:hover:brightness-110")
                                : isOff
                                  ? cn("bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-white/55", clickable && "hover:bg-[#ece8e4] dark:hover:bg-white/[0.1]")
                                  : cn(
                                      "border border-dashed border-[#e7e2dd] text-[#b8b0a8] dark:border-white/10 dark:text-white/30",
                                      clickable && "hover:border-[#ea580c]/50 hover:bg-[#fff7f1] hover:text-[#ea580c] dark:hover:bg-[#f26b2a]/10",
                                    ),
                          )}
                        >
                          {isLeave ? (
                            <span>On leave</span>
                          ) : hasShift ? (
                            <>
                              <span className="whitespace-nowrap">
                                {formatHHMM12(cell!.startTime)}–{formatHHMM12(cell!.endTime)}
                              </span>
                              {hasClock && (
                                <span className="mt-0.5 text-[10.5px] font-medium opacity-75">
                                  {cell?.clockOut ? "Clocked out" : "Clocked in"}
                                </span>
                              )}
                            </>
                          ) : isOff ? (
                            <span>Day off</span>
                          ) : (
                            <span>{clickable ? "+" : "—"}</span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <ShiftEditDialog
          target={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["staff-roster"] }),
              queryClient.invalidateQueries({ queryKey: ["staff"] }),
            ]);
          }}
        />
      )}
    </div>
  );
}

function ShiftEditDialog({
  target,
  onClose,
  onSaved,
}: {
  target: EditingTarget;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const initialOff = target.cell?.status === "off";
  const [off, setOff] = useState(initialOff);
  const [startTime, setStartTime] = useState(target.cell?.startTime ?? "10:00");
  const [endTime, setEndTime] = useState(target.cell?.endTime ?? "18:00");
  const [note, setNote] = useState(target.cell?.note ?? "");
  const [saving, setSaving] = useState(false);

  const day = formatShortDay(target.businessDate);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await apiPut("/api/staff/roster", {
        memberId: target.member.id,
        businessDate: target.businessDate,
        off,
        startTime: off ? null : startTime,
        endTime: off ? null : endTime,
        note: note.trim(),
      });
      await onSaved();
      toast.success(
        off ? `Marked ${target.member.name} off` : `Updated shift for ${target.member.name}`,
        { description: `${day.weekday} ${day.dayMonth}${off ? "" : ` · ${startTime}–${endTime}`}` },
      );
    } catch (err) {
      toast.error("Could not save shift", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md rounded-2xl p-6">
        <DialogTitle className="text-[18px] font-semibold tracking-[-0.02em]">
          {target.member.name}
        </DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground tabular-nums">
          {day.weekday}, {day.dayMonth} · {target.businessDate}
        </DialogDescription>

        <form onSubmit={(e) => void save(e)} className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => {
              const active = !off && startTime === p.start && endTime === p.end;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setOff(false);
                    setStartTime(p.start);
                    setEndTime(p.end);
                  }}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                    active
                      ? "border-[#ea580c] bg-[#fff3ea] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]"
                      : "border-[#e7e2dd] text-foreground hover:bg-[#faf8f5] dark:border-white/10 dark:hover:bg-white/[0.06]",
                  )}
                >
                  <Clock className="size-3.5" /> {p.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setOff(true)}
              className={cn(
                "inline-flex h-9 items-center rounded-full border px-3.5 text-[12.5px] font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                off
                  ? "border-[#1c1917] bg-[#1c1917] text-white dark:border-white dark:bg-white dark:text-[#1c1917]"
                  : "border-[#e7e2dd] text-foreground hover:bg-[#faf8f5] dark:border-white/10 dark:hover:bg-white/[0.06]",
              )}
            >
              Day off
            </button>
          </div>

          {!off && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="roster-start" className="text-[12.5px]">Start</Label>
                <Input
                  id="roster-start"
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="h-10 rounded-xl tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="roster-end" className="text-[12.5px]">End</Label>
                <Input
                  id="roster-end"
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="h-10 rounded-xl tabular-nums"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="roster-note" className="text-[12.5px]">Note (optional)</Label>
            <Input
              id="roster-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Covering main hall"
              maxLength={240}
              className="h-10 rounded-xl"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center rounded-full border border-[#e7e2dd] px-4 text-[13.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center rounded-full bg-[#ea580c] px-5 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save shift"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
