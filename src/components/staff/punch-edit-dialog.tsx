"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, History, RefreshCw } from "lucide-react";
import { toast } from "@/lib/toast";
import { apiGet, apiPost, ApiClientError } from "@/lib/api-client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { Member } from "@/lib/staff-data";

const KARACHI_OFFSET_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

interface PunchEditRecord {
  id: string;
  prevClockIn: number | null;
  prevClockOut: number | null;
  prevBreakMins: number;
  newClockIn: number | null;
  newClockOut: number | null;
  newBreakMins: number;
  reason: string;
  editedByName: string | null;
  createdAt: number;
}

interface MemberPunchRecord {
  id: string;
  businessDate: string;
  clockIn: number | null;
  clockOut: number | null;
  breakMins: number;
  workedMins: number;
  status: string;
  edits: PunchEditRecord[];
}

function msToKarachiHHMM(ms: number | null): string {
  if (ms === null) return "";
  const shifted = new Date(ms + KARACHI_OFFSET_MS);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

function karachiToMs(businessDate: string, hhmm: string): number {
  const [y, m, d] = businessDate.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - KARACHI_OFFSET_MS;
}

function fmtShortTime(ms: number | null): string {
  if (ms === null) return "—";
  return msToKarachiHHMM(ms);
}

function todayStr(): string {
  const shifted = new Date(Date.now() + KARACHI_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

export function PunchEditDialog({
  member,
  onClose,
}: {
  member: Member;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [businessDate, setBusinessDate] = useState(todayStr());
  const [clockIn, setClockIn] = useState("10:00");
  const [clockOut, setClockOut] = useState("18:00");
  const [breakMins, setBreakMins] = useState("30");
  const [clearTimes, setClearTimes] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const query = useQuery({
    queryKey: ["staff-punches", member.id],
    queryFn: () =>
      apiGet<{ punches: MemberPunchRecord[]; paidBreaks: boolean }>(
        `/api/staff/${encodeURIComponent(member.id)}/punches`,
      ),
    staleTime: 10_000,
  });

  const punches = query.data?.punches ?? [];
  const selectedPunch = punches.find((p) => p.businessDate === businessDate) ?? null;

  const pickDate = (date: string, p?: MemberPunchRecord) => {
    setBusinessDate(date);
    if (p) {
      setClockIn(msToKarachiHHMM(p.clockIn));
      setClockOut(msToKarachiHHMM(p.clockOut));
      setBreakMins(String(p.breakMins));
      setClearTimes(p.clockIn === null && p.clockOut === null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      toast.error("Reason is required", { description: "Explain why this punch is being corrected (at least 3 characters)." });
      return;
    }

    let clockInMs: number | null = null;
    let clockOutMs: number | null = null;
    if (!clearTimes) {
      if (clockIn) {
        clockInMs = karachiToMs(businessDate, clockIn);
      }
      if (clockOut) {
        if (!clockInMs) {
          toast.error("Clock-in time required", { description: "Enter a clock-in time when setting clock-out." });
          return;
        }
        clockOutMs = karachiToMs(businessDate, clockOut);
        if (clockOutMs < clockInMs) {
          clockOutMs += DAY_MS;
        }
      }
    }

    const parsedBreak = Math.max(0, Math.min(720, Math.round(Number(breakMins) || 0)));

    setSaving(true);
    try {
      await apiPost(`/api/staff/${encodeURIComponent(member.id)}/punches`, {
        businessDate,
        clockIn: clockInMs,
        clockOut: clockOutMs,
        breakMins: parsedBreak,
        reason: trimmedReason,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["staff-punches", member.id] }),
        queryClient.invalidateQueries({ queryKey: ["staff"] }),
        queryClient.invalidateQueries({ queryKey: ["staff-roster"] }),
      ]);
      toast.success(`Punch updated for ${member.name}`, { description: `${businessDate} · logged in audit trail` });
      onClose();
    } catch (err) {
      toast.error("Could not update punch", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] max-w-lg overflow-y-auto rounded-2xl p-6">
        <DialogTitle className="text-[18px] font-semibold tracking-[-0.02em]">
          Fix punch · {member.name}
        </DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground">
          Manager-only correction. Every edit is saved permanently with your name and reason.
        </DialogDescription>

        {query.isLoading ? (
          <div className="mt-4 space-y-2">
            <Skeleton className="h-10 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : query.isError ? (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#fecaca] bg-[#fff5f5] px-3.5 py-2.5 text-[12.5px] text-[#b91c1c] dark:border-[#dc2626]/30 dark:bg-[#dc2626]/10 dark:text-[#f87171]">
            <span className="flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" />
              Could not load punch history.
            </span>
            <button
              type="button"
              onClick={() => void query.refetch()}
              className="inline-flex items-center gap-1 font-semibold underline"
            >
              <RefreshCw className="size-3" /> Retry
            </button>
          </div>
        ) : punches.length > 0 ? (
          <div className="mt-4">
            <p className="text-[11px] font-semibold tracking-[0.06em] text-[#a8a29e] uppercase">
              Recent days (click to edit)
            </p>
            <div className="mt-1.5 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {punches.slice(0, 14).map((p) => {
                const active = p.businessDate === businessDate;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => pickDate(p.businessDate, p)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[12px] font-medium tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                      active
                        ? "border-[#ea580c] bg-[#fff3ea] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]"
                        : "border-[#e7e2dd] text-muted-foreground hover:bg-[#faf8f5] hover:text-foreground dark:border-white/10 dark:hover:bg-white/[0.06]",
                    )}
                  >
                    {p.businessDate.slice(5)} · {p.clockIn ? fmtShortTime(p.clockIn) : p.status}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pe-date" className="text-[12.5px]">Business date</Label>
              <Input
                id="pe-date"
                type="date"
                required
                value={businessDate}
                onChange={(e) => {
                  const found = punches.find((p) => p.businessDate === e.target.value);
                  pickDate(e.target.value, found);
                }}
                className="h-10 rounded-xl tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pe-break" className="text-[12.5px]">Break (mins)</Label>
              <Input
                id="pe-break"
                type="number"
                min={0}
                max={720}
                disabled={clearTimes}
                value={clearTimes ? "0" : breakMins}
                onChange={(e) => setBreakMins(e.target.value)}
                className="h-10 rounded-xl tabular-nums"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground">
            <input
              type="checkbox"
              checked={clearTimes}
              onChange={(e) => setClearTimes(e.target.checked)}
              className="size-4 accent-[#ea580c]"
            />
            Clear clock-in &amp; clock-out times for this date
          </label>

          {!clearTimes && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pe-in" className="text-[12.5px]">Clock in (PKT)</Label>
                <Input
                  id="pe-in"
                  type="time"
                  value={clockIn}
                  onChange={(e) => setClockIn(e.target.value)}
                  className="h-10 rounded-xl tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pe-out" className="text-[12.5px]">Clock out (PKT)</Label>
                <Input
                  id="pe-out"
                  type="time"
                  value={clockOut}
                  onChange={(e) => setClockOut(e.target.value)}
                  className="h-10 rounded-xl tabular-nums"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="pe-reason" className="text-[12.5px]">Reason (required)</Label>
            <textarea
              id="pe-reason"
              required
              minLength={3}
              maxLength={300}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Forgot to punch out after closing shift"
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-[13.5px] outline-none"
            />
          </div>

          {selectedPunch && selectedPunch.edits.length > 0 && (
            <div className="rounded-xl border border-[#ece8e4] bg-[#faf8f5] p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
              <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground">
                <History className="size-3.5" /> Edit history ({selectedPunch.edits.length})
              </p>
              <ul className="mt-2 space-y-1.5 text-[12px]">
                {selectedPunch.edits.map((ed) => (
                  <li key={ed.id} className="leading-4">
                    <span className="font-semibold">{ed.editedByName ?? "Manager"}</span>
                    {" · "}
                    <span className="tabular-nums text-muted-foreground">
                      {fmtShortTime(ed.prevClockIn)}–{fmtShortTime(ed.prevClockOut)} → {fmtShortTime(ed.newClockIn)}–{fmtShortTime(ed.newClockOut)}
                    </span>
                    <span className="block text-muted-foreground">&ldquo;{ed.reason}&rdquo;</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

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
              disabled={saving || reason.trim().length < 3}
              className="inline-flex h-10 items-center rounded-full bg-[#1c1917] px-5 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#292524] active:scale-[0.97] disabled:opacity-45 dark:bg-white dark:text-[#1c1917]"
            >
              {saving ? "Saving…" : "Save correction"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
