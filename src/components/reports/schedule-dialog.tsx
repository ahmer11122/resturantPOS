"use client";

import { useState } from "react";
import { Mail, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { REPORTS } from "@/lib/report-defs";
import { readJson, writeJson } from "@/lib/persist";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export type Every = "daily" | "weekly" | "monthly";
export interface Schedule {
  id: string;
  reportId: string;
  every: Every;
  /** "HH:MM", 24 hour */
  time: string;
  to: string;
}

const KEY = "spice-route.report-schedules";
const SEED: Schedule[] = [
  { id: "s1", reportId: "sales-summary", every: "daily", time: "09:00", to: "owner@spiceroute.pk" },
  { id: "s2", reportId: "item-sales", every: "weekly", time: "09:00", to: "owner@spiceroute.pk" },
];

export const loadSchedules = () => readJson<Schedule[]>(KEY) ?? SEED;
const save = (list: Schedule[]) => writeJson(KEY, list);

const EVERY: Record<Every, string> = { daily: "Every day", weekly: "Every Monday", monthly: "1st of the month" };
export const timeText = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const title = (id: string) => REPORTS.find((r) => r.id === id)?.title ?? id;

/** The next email that goes out, for the line under the report list. */
export function nextEmailText(list: Schedule[]) {
  const daily = list.filter((s) => s.every === "daily").sort((a, b) => a.time.localeCompare(b.time))[0] ?? list[0];
  return daily ? `Next email: ${title(daily.reportId)} to ${daily.to.split("@")[0]} at ${timeText(daily.time)}` : null;
}

const FIELD = "h-10 w-full rounded-[10px] border border-[#ece8e4] bg-background px-3 text-[13.5px] outline-none focus:border-[#f26b2a]/50 focus:ring-3 focus:ring-[#f26b2a]/15 dark:border-white/10";

/** Report emails: what goes out, how often and to whom. Stored in this browser until the server sends them. */
export function ScheduleDialog({ open, onClose, reportId, schedules, onChange }: { open: boolean; onClose: () => void; reportId: string; schedules: Schedule[]; onChange: (s: Schedule[]) => void }) {
  const [rep, setRep] = useState(reportId);
  const [every, setEvery] = useState<Every>("daily");
  const [time, setTime] = useState("09:00");
  const [to, setTo] = useState("");
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  const set = (list: Schedule[]) => (onChange(list), save(list));
  const live = REPORTS.filter((r) => !r.locked);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
        <div className="border-b px-6 pt-5 pb-4">
          <DialogTitle className="text-[17px] tracking-[-0.02em]">Scheduled emails</DialogTitle>
          <DialogDescription className="mt-1 text-[13px]">Reports sent as a PDF, covering the period that just ended.</DialogDescription>
        </div>
        <div className="max-h-[46svh] overflow-y-auto px-6 py-3">
          {schedules.length ? (
            schedules.map((s) => (
              <div key={s.id} className="flex items-center gap-3 border-b border-[#f3f0ed] py-3 last:border-b-0 dark:border-white/[0.06]">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#fff3ea] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
                  <Mail className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold">{title(s.reportId)}</span>
                  <span className="block truncate text-[12.5px] text-muted-foreground">
                    {EVERY[s.every]} · {timeText(s.time)} · {s.to}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`Stop sending ${title(s.reportId)}`}
                  onClick={() => {
                    set(schedules.filter((x) => x.id !== s.id));
                    toast.success("Email stopped", { description: `${title(s.reportId)} will no longer be sent.` });
                  }}
                  className="grid size-8 place-items-center rounded-full border border-[#ece8e4] text-muted-foreground transition-colors hover:border-[#dc2626]/35 hover:bg-[#fff0f0] hover:text-[#b91c1c] dark:border-white/10 dark:hover:bg-red-500/10 dark:hover:text-[#fca5a5]"
                >
                  <Trash2 className="size-[15px]" />
                </button>
              </div>
            ))
          ) : (
            <p className="py-6 text-center text-[13px] text-muted-foreground">No report emails yet.</p>
          )}
        </div>
        <form
          className="grid grid-cols-2 gap-3 border-t bg-[#faf8f5] px-6 py-4 dark:bg-white/[0.02]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok) return;
            set([...schedules, { id: `s${Date.now()}`, reportId: rep, every, time, to: to.trim() }]);
            toast.success("Email scheduled", { description: `${title(rep)} · ${EVERY[every].toLowerCase()} at ${timeText(time)}` });
            setTo("");
          }}
        >
          <p className="col-span-2 text-[13.5px] font-semibold">Add an email</p>
          <label className="col-span-2 flex flex-col gap-1 text-[12px] text-muted-foreground">
            Report
            <select value={rep} onChange={(e) => setRep(e.target.value)} className={FIELD}>
              {live.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
            How often
            <select value={every} onChange={(e) => setEvery(e.target.value as Every)} className={FIELD}>
              {(Object.keys(EVERY) as Every[]).map((k) => (
                <option key={k} value={k}>
                  {EVERY[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
            At
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={FIELD} />
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-[12px] text-muted-foreground">
            Send to
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@restaurant.pk" className={FIELD} />
          </label>
          <div className="col-span-2 flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="h-10 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04]">
              Done
            </button>
            <button type="submit" disabled={!ok} className={cn("h-10 rounded-full bg-[#ea580c] px-5 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#c2410c] disabled:opacity-40")}>
              Schedule email
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
