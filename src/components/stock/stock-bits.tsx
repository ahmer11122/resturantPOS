import { STATUS_TONE, type Status } from "@/lib/stock-data";
import { cn } from "@/lib/utils";

/* Small pieces of the Stock screen: the 7-day use line, the par bar, the status chip and a KPI cell. */

export function Spark({ data, w = 84, h = 26, className }: { data: number[]; w?: number; h?: number; className?: string }) {
  const max = Math.max(...data) * 1.08;
  const min = Math.min(...data) * 0.85;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * (w - 4) + 2, h - 3 - ((v - min) / (max - min || 1)) * (h - 6)]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} className={cn("text-[#8a817a] dark:text-white/45", className)} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r={2.4} fill="currentColor" />
    </svg>
  );
}

/** On-hand against par: the bar is full when stock reaches par (or more). An empty shelf shows a full red bar. */
export function ParBar({ on, par, status, className }: { on: number; par: number; status: Status; className?: string }) {
  const out = status === "out";
  const fill = out ? 100 : par > 0 ? Math.min(100, (on / par) * 100) : 0;
  return (
    <div className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-[#efebe6] dark:bg-white/10", className)}>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${out ? 100 : on > 0 ? Math.max(fill, 3) : 0}%`, background: STATUS_TONE[status].bar }} />
    </div>
  );
}

export function StatusChip({ status, className }: { status: Status; className?: string }) {
  const t = STATUS_TONE[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium whitespace-nowrap", t.chip, className)}>
      <span className={cn("size-1.5 rounded-full", t.dot)} />
      {t.label}
    </span>
  );
}
