"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { clock, clockShort, hm, initials, SHIFT_NAME, shiftKind, type Member, type MemberStatus } from "@/lib/staff-data";

/* Soft warm tints, picked from the name so a person always keeps the same colour. */
const TINTS = [
  "bg-[#fde7d7] text-[#9a3412] dark:bg-[#f26b2a]/20 dark:text-[#fdba74]",
  "bg-[#ebe6df] text-[#57534e] dark:bg-white/[0.08] dark:text-white/75",
  "bg-[#dcebe1] text-[#166534] dark:bg-[#16a34a]/20 dark:text-[#86efac]",
  "bg-[#e3e7f3] text-[#3730a3] dark:bg-[#6366f1]/20 dark:text-[#c7d2fe]",
  "bg-[#f6e3e3] text-[#9f1239] dark:bg-[#e11d48]/20 dark:text-[#fda4af]",
  "bg-[#efe6d2] text-[#854d0e] dark:bg-[#ca8a04]/20 dark:text-[#fde68a]",
];
const tintOf = (name: string) => TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];

/** The person's photo in a circle; their initials while there is none, or if it fails to load. */
export function MemberAvatar({ name, photo, className }: { name: string; photo?: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (photo && failed !== photo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- remote demo portraits and uploads; swap for next/image once a CDN is set up
      <img src={photo} alt="" decoding="async" onError={() => setFailed(photo)} className={cn("size-9 shrink-0 rounded-full bg-muted object-cover ring-1 ring-black/[0.06] dark:ring-white/10", className)} />
    );
  }
  return (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-[12.5px] font-semibold tracking-[-0.01em]", tintOf(name), className)}>
      {initials(name)}
    </span>
  );
}

export const STATUS_STYLE: Record<MemberStatus, { label: string; chip: string; dot: string }> = {
  on: { label: "On shift", chip: "bg-[#ecfbf1] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]", dot: "bg-[#16a34a]" },
  break: { label: "On break", chip: "bg-[#fff7e6] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fbbf24]", dot: "bg-[#d97706]" },
  late: { label: "Late", chip: "bg-[#fff0f0] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]", dot: "bg-[#dc2626]" },
  soon: { label: "Starts later", chip: "bg-[#eef4ff] text-[#1d4ed8] dark:bg-[#2563eb]/15 dark:text-[#93b4fd]", dot: "bg-[#2563eb]" },
  done: { label: "Shift done", chip: "bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-white/55", dot: "bg-[#a8a29e]" },
  missed: { label: "Didn't come", chip: "bg-[#fff0f0] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]", dot: "bg-[#dc2626]" },
  off: { label: "Day off", chip: "bg-[#f5f4f2] text-[#a8a29e] dark:bg-white/[0.04] dark:text-white/40", dot: "bg-[#d6d3d1] dark:bg-white/30" },
  inactive: { label: "Deactivated", chip: "bg-[#f5f4f2] text-[#a8a29e] dark:bg-white/[0.04] dark:text-white/40", dot: "bg-[#d6d3d1] dark:bg-white/30" },
};

const MIN = 60_000;

export function StatusPill({ member, status, now, className }: { member: Member; status: MemberStatus; now: number; className?: string }) {
  const s = STATUS_STYLE[status];
  const lateBy = status === "late" && member.shift ? Math.max(1, Math.round((now - member.shift.start) / MIN)) : 0;
  const label = status === "late" ? (lateBy >= 60 ? `${hm(lateBy).replace(/ 00m$/, "")} late` : `${lateBy} min late`) : s.label;
  return (
    <span className={cn("inline-flex h-[26px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold whitespace-nowrap", s.chip, className)}>
      <span className={cn("size-1.5 shrink-0 rounded-full", s.dot)} />
      {label}
    </span>
  );
}

/** The employee ID as a small tag, set in tabular figures so IDs line up down a column. */
export function EmpId({ id, className }: { id: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-[26px] items-center rounded-lg bg-[#f6f3f0] px-2.5 text-[12px] font-medium tracking-[0.02em] whitespace-nowrap text-[#57534e] tabular-nums dark:bg-white/[0.06] dark:text-white/70", className)}>
      {id}
    </span>
  );
}

/** Today's shift as "4 PM – 12 AM". */
export const shiftText = (m: Member) => (m.shift ? `${clockShort(m.shift.start)} – ${clockShort(m.shift.end)}` : "Day off");

/** Today's shift: its name over its hours. */
export function ShiftTag({ member, className }: { member: Member; className?: string }) {
  if (!member.shift) return <span className={cn("text-[14px] text-muted-foreground", className)}>Day off</span>;
  return (
    <span className={cn("block whitespace-nowrap", className)}>
      <span className="block text-[14px] leading-5 font-medium">{SHIFT_NAME[shiftKind(member.shift.start)]}</span>
      <span className="mt-0.5 block text-[12.5px] leading-[18px] text-muted-foreground tabular-nums">{shiftText(member)}</span>
    </span>
  );
}

/** "Day", "Afternoon", "Night" or "Day off". */
export const shiftName = (m: Member) => (m.shift ? SHIFT_NAME[shiftKind(m.shift.start)] : "Day off");

/** The "Clocked in" cell: the time in and a line about where they are now. */
export function punchText(m: Member, status: MemberStatus, now: number, worked: number): { main: string; sub?: string; warn?: boolean } {
  switch (status) {
    case "on":
      return { main: clock(m.in!), sub: `${hm(worked)} so far` };
    case "break":
      return { main: clock(m.in!), sub: `Break ${Math.max(1, Math.round((now - m.breakAt!) / MIN))} min` };
    case "late":
      return { main: "Not in", sub: `Due ${clock(m.shift!.start)}`, warn: true };
    case "missed":
      return { main: "Not in", sub: `Was due ${clock(m.shift!.start)}`, warn: true };
    case "soon":
      return { main: "—", sub: `Due ${clock(m.shift!.start)}` };
    case "done":
    case "inactive":
      return m.in ? { main: clock(m.in), sub: m.out ? `Out ${clock(m.out)}` : undefined } : { main: "—" };
    default:
      return { main: "—" };
  }
}
