import type { Fmt, Tone } from "@/lib/report-defs";

const group = (n: number, digits = 0) => n.toLocaleString("en-PK", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** A count that may be a fraction once filters split a day: shown whole, except single digits keep a decimal. */
const countText = (v: number) => (Math.abs(v) < 10 && Math.abs(v - Math.round(v)) > 0.05 ? group(v, 1) : group(Math.round(v)));

/** Table and tooltip format: exact rupees. */
export function fmtValue(v: number | string | null | undefined, fmt: Fmt): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "—";
  switch (fmt) {
    case "money":
      return `${v < 0 ? "−" : ""}Rs ${group(Math.abs(Math.round(v)))}`;
    case "count":
      return countText(v);
    case "pct":
      return `${group(v, Math.abs(v) >= 100 ? 0 : 1)}%`;
    case "mins":
      return `${group(v, 1)} min`;
    default:
      return String(v);
  }
}

/** Headline format: big rupee figures read in lakh and crore, the way owners talk about them. */
export function fmtBig(v: number, fmt: Fmt): string {
  if (fmt !== "money") return fmtValue(v, fmt);
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  if (a >= 1e7) return `${s}Rs ${(a / 1e7).toFixed(2)} crore`;
  if (a >= 1e6) return `${s}Rs ${(a / 1e5).toFixed(2)} lakh`;
  return fmtValue(v, fmt);
}

/** Axis ticks: 120k, 1.2M. */
export function fmtAxis(v: number, fmt: Fmt): string {
  if (fmt === "pct") return `${Math.round(v)}%`;
  if (fmt === "mins") return `${Math.round(v)}m`;
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(Math.round(v));
}

export const change = (cur: number, prev: number | null | undefined) => (prev === null || prev === undefined ? null : prev === 0 ? (cur === 0 ? 0 : null) : ((cur - prev) / Math.abs(prev)) * 100);

export const TONE_TEXT: Record<Tone, string> = {
  good: "text-[#15803d] dark:text-[#4ade80]",
  warn: "text-[#b45309] dark:text-[#fbbf24]",
  bad: "text-[#b91c1c] dark:text-[#f87171]",
  info: "text-[#6d28d9] dark:text-[#c4b5fd]",
};
export const TONE_PILL: Record<Tone, string> = {
  good: "bg-[#ecfdf3] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]",
  warn: "bg-[#fffbeb] text-[#b45309] dark:bg-[#f59e0b]/15 dark:text-[#fbbf24]",
  bad: "bg-[#fef2f2] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]",
  info: "bg-[#f5f3ff] text-[#6d28d9] dark:bg-[#7c3aed]/15 dark:text-[#c4b5fd]",
};
