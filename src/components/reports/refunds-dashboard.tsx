"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, Check, ListChecks, Send, ShieldCheck, Sparkles, TriangleAlert, UtensilsCrossed, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { BRANCH_META, collect, dateOf, DAYPARTS, HOUR_COUNT, hourLabel, MANAGERS, OPEN_HOUR, rangeKeys, STAFF_OF, total, type AuditEvent, type BranchKey, type Range, type ReportFilter, filterKey } from "@/lib/reports-data";

/* ------------------------------------------------------------------ helpers */

const rs = (n: number) => `Rs ${Math.round(n).toLocaleString("en-PK")}`;
const pct = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);
const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
const OR = "#ea580c";
const INK = "#3f3a36";
const CARD = "rounded-[20px] border border-[#ece8e4] bg-white shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)] dark:border-white/[0.08] dark:bg-card dark:shadow-none";
const SM_BTN = "inline-flex h-[34px] items-center gap-2 rounded-full border px-[13px] text-[13px] font-semibold whitespace-nowrap transition-colors";
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (key: string) => {
  const d = dateOf(key);
  return `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`;
};
const clock = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${Math.floor(m / 60) % 24 < 12 ? "AM" : "PM"}`;
const hourIdx = (e: AuditEvent) => Math.min(HOUR_COUNT - 1, Math.max(0, Math.floor(e.at / 60) - OPEN_HOUR));
const partOf = (e: AuditEvent) => DAYPARTS.findIndex((p) => hourIdx(e) >= p.from && hourIdx(e) < p.to);
const dish = (e: AuditEvent) => e.what.replace(/^Bill · /, "");
const noApproval = (e: AuditEvent) => e.kind === "Void" && e.approved === "Auto";
const BILL_PREFIX: Record<BranchKey, string> = { gulberg: "G", dha: "D", johar: "J" };

/** Who a short name on a bill belongs to. */
const PEOPLE = new Map<string, { name: string; role: string; branch: BranchKey }>();
(Object.keys(STAFF_OF) as BranchKey[]).forEach((b) => {
  const add = (name: string, role: string) => PEOPLE.set(`${name.split(" ")[0]} ${name.split(" ")[1]?.[0] ?? ""}.`.trim(), { name, role, branch: b });
  STAFF_OF[b].waiters.forEach((n) => add(n, "Waiter"));
  STAFF_OF[b].cashiers.forEach((n) => add(n, "Cashier"));
});
const person = (short: string) => PEOPLE.get(short) ?? { name: short, role: "Staff", branch: "gulberg" as BranchKey };
const AV_TONES = [
  ["#fde2cf", "#9a3412"],
  ["#e0e7ff", "#3730a3"],
  ["#dcfce7", "#166534"],
  ["#fae8ff", "#86198f"],
  ["#fef3c7", "#92400e"],
  ["#e0f2fe", "#075985"],
];
const tone = (name: string) => AV_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_TONES.length];
const initials = (name: string) => name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

function Avatar({ name, size = 30 }: { name: string; size?: number }) {
  const [bg, fg] = tone(name);
  return (
    <span className="inline-grid shrink-0 place-items-center rounded-full font-semibold bg-(--av) text-(--av-fg) dark:bg-[color-mix(in_oklab,var(--av)_16%,transparent)] dark:text-(--av)" style={{ width: size, height: size, "--av": bg, "--av-fg": fg, fontSize: size > 26 ? 11 : 10 } as CSSProperties}>
      {initials(name)}
    </span>
  );
}

/** Refunds and voids going up is bad news, so up reads red. */
function Delta({ v }: { v: number | null }) {
  if (v === null || !Number.isFinite(v)) return null;
  const bad = v > 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-full px-[7px] py-0.5 text-[11.5px] font-semibold whitespace-nowrap", bad ? "bg-[#fef2f2] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]" : "bg-[#ecfdf3] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]")}>
      {v >= 0 ? "↑" : "↓"} {Math.abs(v).toFixed(1)}%
    </span>
  );
}

function Head({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <h3 className="text-[15px] font-semibold tracking-[-0.015em]">{title}</h3>
      {sub && <span className="text-[12.5px] text-muted-foreground">· {sub}</span>}
      <span className="flex-1" />
      {right}
    </div>
  );
}

/* ------------------------------------------------------------------ the chart */

type Group = "hour" | "day" | "week";
interface Bucket {
  label: string;
  long: string;
  voids: number;
  refunds: number;
  prevVoids: number | null;
  prevRefunds: number | null;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const niceMax = (v: number) => {
  const step = [1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 250000, 500000].find((s) => v / s <= 6) ?? 1_000_000;
  return { max: Math.max(step, Math.ceil(v / step) * step), step };
};

function StackedChart({ buckets, active, hovered, onActive, compareLabel }: { buckets: Bucket[]; active: number; hovered: boolean; onActive: (i: number) => void; compareLabel: string | null }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const H = 300, L = 40, B = 28, T = 26;
  const top = Math.max(1, ...buckets.map((b) => Math.max(b.voids + b.refunds, (b.prevVoids ?? 0) + (b.prevRefunds ?? 0))));
  const { max, step } = niceMax(top * 1.12);
  const y = (v: number) => H - B - (v / max) * (H - B - T);
  const n = buckets.length;
  const gw = W > L ? (W - L) / n : 0;
  const bw = Math.max(4, Math.min(52, gw * 0.42));
  const showLabels = gw >= 34;
  const everyX = Math.max(1, Math.ceil(64 / Math.max(gw, 1)));
  const a = buckets[active];
  const ax = L + gw * active + gw / 2;
  const pts = buckets.map((b, i) => (b.prevVoids === null ? null : ([L + gw * i + gw / 2, y((b.prevVoids ?? 0) + (b.prevRefunds ?? 0))] as const)));
  const line = pts.filter(Boolean) as (readonly [number, number])[];
  // the tooltip goes where it hides no other bar: above the bar, beside it, or at the top of the chart
  const aChange = a && a.prevVoids ? pct(a.voids, a.prevVoids) : null;
  const TW = 190, TH = aChange !== null && compareLabel ? 92 : 70;
  const tip = (() => {
    if (!a || !W) return null;
    const ay = y(a.voids + a.refunds);
    const blocks = buckets.map((b, i) => {
      const cx = L + gw * i + gw / 2;
      return { x0: cx - Math.max(bw, 30) / 2, x1: cx + Math.max(bw, 30) / 2, y0: y(b.voids + b.refunds) - 24 };
    });
    const hits = (x: number, t: number) => blocks.some((bl) => bl.x1 > x && bl.x0 < x + TW && bl.y0 < t + TH);
    const clampX = (x: number) => Math.min(Math.max(0, x), W - TW);
    const above = { x: clampX(ax - TW / 2), t: ay - 26 - TH };
    const right = { x: ax + bw / 2 + 12, t: Math.max(0, Math.min(ay - 46, H - B - TH)) };
    const left = { x: ax - bw / 2 - 12 - TW, t: right.t };
    const options = [above, right, left, { x: right.x, t: -8 }, { x: left.x, t: -8 }].filter((o) => o.t >= -10 && o.x >= 0 && o.x + TW <= W);
    return options.find((o) => !hits(o.x, o.t)) ?? null;
  })();

  return (
    <div ref={ref} className="relative">
      {W > 0 && (
        <svg width={W} height={H} className="block overflow-visible" role="img" aria-label="Refunds and voids, stacked, with the period before as a dashed line">
          {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line x1={L} x2={W} y1={y(v)} y2={y(v)} className={v ? "stroke-[#f1ede9] dark:stroke-white/[0.06]" : "stroke-[#e2dcd6] dark:stroke-white/15"} strokeDasharray={v ? "3 4" : undefined} />
              <text x={L - 10} y={y(v) + 4} textAnchor="end" fontSize="11.5" className="fill-[#a8a29e]">
                {v ? (v >= 1000 ? `${v / 1000}k` : v) : 0}
              </text>
            </g>
          ))}
          {buckets.map((b, i) => {
            const cx = L + gw * i + gw / 2;
            const yv = y(b.voids), yt = y(b.voids + b.refunds);
            const on = i === active;
            return (
              <g key={i} onMouseEnter={() => onActive(i)} className="cursor-default">
                <rect x={L + gw * i + 2} y={0} width={Math.max(0, gw - 4)} height={H - B} fill="transparent" />
                {on && <rect x={L + gw * i + Math.min(8, gw * 0.08)} y={2} width={Math.max(0, gw - Math.min(16, gw * 0.16))} height={H - B - 2} rx={12} className="fill-[#fff6ef] dark:fill-[#f26b2a]/10" />}
                {b.voids > 0 && <rect x={cx - bw / 2} y={yv} width={bw} height={Math.max(0, H - B - yv)} rx={Math.min(4, bw / 4)} fill={INK} className="dark:fill-[#a8a29e]" />}
                {b.refunds > 0 && <rect x={cx - bw / 2} y={yt} width={bw} height={Math.max(2, yv - yt - (b.voids > 0 ? 2 : 0))} rx={Math.min(7, bw / 4)} fill={OR} />}
                {showLabels && b.voids + b.refunds > 0 && (
                  <text x={cx} y={yt - 8} textAnchor="middle" fontSize="12" fontWeight="600" className="fill-[#1c1917] dark:fill-white">
                    {k(b.voids + b.refunds)}
                  </text>
                )}
                {(i % everyX === 0 || on) && (
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize="12" fontWeight={on ? 600 : 400} className={on ? "fill-[#1c1917] dark:fill-white" : "fill-[#78716c]"}>
                    {b.label}
                  </text>
                )}
              </g>
            );
          })}
          {line.length > 1 && <path d={line.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(" ")} fill="none" stroke="#a8a29e" strokeWidth={1.8} strokeDasharray="5 5" pointerEvents="none" />}
          {gw >= 14 && line.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={3} strokeWidth={1.6} stroke="#a8a29e" className="fill-white dark:fill-card" pointerEvents="none" />)}
        </svg>
      )}
      {a && W > 0 && a.voids + a.refunds > 0 && (tip || hovered) && (
        <div className="pointer-events-none absolute w-[190px] rounded-[12px] bg-[#1c1917] px-3 py-2.5 text-[12px] text-white shadow-[0_12px_24px_-10px_rgba(0,0,0,0.4)] ring-1 ring-white/10 dark:bg-popover dark:text-popover-foreground" style={tip ? { left: tip.x, top: tip.t } : { left: Math.min(Math.max(0, ax + bw / 2 + 12), W - TW), top: -8 }}>
          <b className="text-[13px]">{a.long}</b>
          <div className="mt-1.5 flex text-[#e7e5e4]">
            <span>Voids</span>
            <span className="ml-auto font-semibold text-white tabular-nums">{rs(a.voids)}</span>
          </div>
          <div className="mt-[3px] flex text-[#e7e5e4]">
            <span>Refunds</span>
            <span className="ml-auto font-semibold text-white tabular-nums">{rs(a.refunds)}</span>
          </div>
          {aChange !== null && compareLabel && (
            <div className={cn("mt-1.5", aChange > 0 ? "text-[#fca5a5]" : "text-[#86efac]")}>
              Voids {aChange >= 0 ? "↑" : "↓"} {Math.abs(aChange).toFixed(0)}% vs {compareLabel}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ the screen */

export interface RefundsDashboardProps {
  range: Range;
  prevRange: Range | null;
  now: Date;
  filter: ReportFilter;
  onOpenReport: (id: string) => void;
}

/**
 * Refunds & voids as a one-screen story: what changed, the headline figures, the days it happened,
 * who did it and why, when in the day, which dishes, and the latest entries from the audit trail.
 */
export function RefundsDashboard({ range, prevRange, now, filter, onOpenReport }: RefundsDashboardProps) {
  const days = rangeKeys(range);
  const autoGroup: Group = days.length === 1 ? "hour" : days.length > 31 ? "week" : "day";
  const [group, setGroup] = useState<Group>(autoGroup);
  const [active, setActive] = useState<number | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [pinOn, setPinOn] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  // a new date range starts from its natural grouping
  const rangeId = `${range.from}|${range.to}`;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGroup(autoGroup);
    setActive(null);
    setReview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeId]);

  const hourKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}T${now.getHours()}`;
  const prevId = prevRange ? `${prevRange.from}|${prevRange.to}` : "";
  const filterId = filterKey(filter);
  const data = useMemo(() => {
    const curDays = collect(range, filter, now);
    const prevDays = prevRange ? collect(prevRange, filter, now) : [];
    const cur = total(curDays);
    const ev = cur.events.filter((e) => e.kind === "Void" || e.kind === "Refund");
    const pev = prevDays.flatMap((d) => d.events).filter((e) => e.kind === "Void" || e.kind === "Refund");
    return { cur, ev, pev };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeId, prevId, filterId, hourKey]);

  const { cur, ev, pev } = data;
  const voids = ev.filter((e) => e.kind === "Void");
  const refunds = ev.filter((e) => e.kind === "Refund");
  const pVoids = pev.filter((e) => e.kind === "Void");
  const pRefunds = pev.filter((e) => e.kind === "Refund");
  const sum = (l: AuditEvent[]) => l.reduce((a, e) => a + e.amount, 0);
  const V = sum(voids), R = sum(refunds), PV = sum(pVoids), PR = sum(pRefunds);
  const hasPrev = !!prevRange;
  const prevKeys = prevRange ? rangeKeys(prevRange) : [];

  /* buckets for the chart */
  const buckets: Bucket[] = useMemo(() => {
    const tally = (list: AuditEvent[], f: (e: AuditEvent) => boolean) => list.filter(f).reduce((a, e) => [a[0] + (e.kind === "Void" ? e.amount : 0), a[1] + (e.kind === "Refund" ? e.amount : 0)], [0, 0]);
    if (group === "hour") {
      return Array.from({ length: HOUR_COUNT }, (_, i) => {
        const [v, r] = tally(ev, (e) => hourIdx(e) === i);
        const [pv, pr] = tally(pev, (e) => hourIdx(e) === i);
        return { label: hourLabel(i), long: `${hourLabel(i)} – ${hourLabel(i + 1)}`, voids: v, refunds: r, prevVoids: hasPrev ? pv : null, prevRefunds: hasPrev ? pr : null };
      });
    }
    const size = group === "week" ? 7 : 1;
    const out: Bucket[] = [];
    for (let i = 0; i < days.length; i += size) {
      const ks = new Set(days.slice(i, i + size));
      const pks = new Set(prevKeys.slice(i, i + size));
      const [v, r] = tally(ev, (e) => ks.has(e.day));
      const [pv, pr] = tally(pev, (e) => pks.has(e.day));
      const first = days[i], last = days[Math.min(i + size, days.length) - 1];
      const d = dateOf(first);
      out.push({
        label: size === 1 && days.length <= 7 ? dayLabel(first) : `${d.getDate()} ${MONTH[d.getMonth()]}`,
        long: size === 1 ? dayLabel(first) : `${dayLabel(first)} – ${dayLabel(last)}`,
        voids: v,
        refunds: r,
        prevVoids: hasPrev && pks.size ? pv : null,
        prevRefunds: hasPrev && pks.size ? pr : null,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, group]);

  // voids day by day against the same day of the period before, for the story
  const dayBuckets = useMemo(() => {
    return days.map((key, i) => {
      const pk = prevKeys[i];
      return { key, voids: sum(voids.filter((e) => e.day === key)), prevVoids: pk ? sum(pVoids.filter((e) => e.day === pk)) : null };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // the bar worth looking at first: the biggest jump on the period before, else the biggest bar
  const story = useMemo(() => {
    let best = 0, score = -Infinity;
    buckets.forEach((b, i) => {
      const t = b.voids + b.refunds, p = (b.prevVoids ?? 0) + (b.prevRefunds ?? 0);
      const s = hasPrev ? t - p : t;
      if (s > score) {
        score = s;
        best = i;
      }
    });
    return best;
  }, [buckets, hasPrev]);


  /* staff */
  const staff = useMemo(() => {
    const m = new Map<string, { short: string; n: number; amt: number; noOk: number }>();
    voids.forEach((e) => {
      const x = m.get(e.by) ?? { short: e.by, n: 0, amt: 0, noOk: 0 };
      x.n++;
      x.amt += e.amount;
      if (noApproval(e)) x.noOk++;
      m.set(e.by, x);
    });
    return [...m.values()]
      .map((x) => {
        const p = person(x.short);
        const net = cur.staff.get(p.name)?.net ?? 0;
        return { ...x, ...p, rate: net ? (x.amt / net) * 100 : null };
      })
      .sort((a, z) => z.amt - a.amt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const flagged = [...staff].sort((a, z) => z.noOk - a.noOk)[0];
  const managerOf = flagged ? MANAGERS[flagged.branch].find((m) => m.startsWith("Sana")) ?? MANAGERS[flagged.branch][0] : MANAGERS.gulberg[0];

  /* reasons */
  const reasons = (list: AuditEvent[]) => {
    const m = new Map<string, { n: number; amt: number }>();
    list.forEach((e) => {
      const x = m.get(e.reason) ?? { n: 0, amt: 0 };
      x.n++;
      x.amt += e.amount;
      m.set(e.reason, x);
    });
    return [...m.entries()].map(([name, x]) => ({ name, ...x, flag: name === "No reason given" })).sort((a, z) => Number(a.flag) - Number(z.flag) || z.amt - a.amt);
  };
  const voidReasons = reasons(voids);
  const refundReasons = reasons(refunds);

  /* heat: dayparts × days (or weekdays for longer ranges) */
  const heatCols = days.length <= 7 ? days.map((d) => ({ id: d, label: WEEKDAY[dateOf(d).getDay()], match: (e: AuditEvent) => e.day === d })) : [1, 2, 3, 4, 5, 6, 0].map((w) => ({ id: String(w), label: WEEKDAY[w], match: (e: AuditEvent) => dateOf(e.day).getDay() === w }));
  const heat = DAYPARTS.map((p, j) => heatCols.map((c) => voids.filter((e) => c.match(e) && partOf(e) === j).length));
  const heatMax = Math.max(1, ...heat.flat());
  const shade = (n: number) => {
    if (!n) return { bg: "", fg: "" };
    const lvl = Math.min(4, Math.ceil((n / heatMax) * 4));
    return { bg: ["", "#fde7d6", "#fbc9a3", "#f59f62", "#ea580c"][lvl], fg: lvl >= 3 ? "#fff" : "#9a3412" };
  };

  /* dishes */
  const dishes = useMemo(() => {
    const m = new Map<string, { n: number; amt: number }>();
    ev.forEach((e) => {
      const x = m.get(dish(e)) ?? { n: 0, amt: 0 };
      x.n++;
      x.amt += e.amount;
      m.set(dish(e), x);
    });
    return [...m.entries()].map(([name, x]) => ({ name, ...x })).sort((a, z) => z.amt - a.amt).slice(0, 5);
  }, [ev]);

  /* the log: the latest day with entries, or the person under review */
  const lastDay = [...ev].sort((a, z) => z.day.localeCompare(a.day))[0]?.day;
  const order = (a: AuditEvent, z: AuditEvent) => z.day.localeCompare(a.day) || z.at - a.at;
  const log = review ? voids.filter((e) => e.by === review && noApproval(e)).sort(order) : ev.filter((e) => e.day === lastDay).sort(order).slice(0, 6);

  /* the story */
  const vChange = pct(V, PV), rChange = pct(R, PR);
  const spike = dayBuckets.filter((d) => d.prevVoids && d.voids / d.prevVoids >= 1.5).sort((a, z) => z.voids / z.prevVoids! - a.voids / a.prevVoids!)[0];
  const spikeBar = spike && group === "day" ? days.indexOf(spike.key) : -1;
  const activeBar = active !== null && active < buckets.length ? active : spikeBar >= 0 ? spikeBar : story;
  const byPart = DAYPARTS.map((p, j) => ({ p, n: voids.filter((e) => partOf(e) === j).length })).sort((a, z) => z.n - a.n)[0];
  const topRefund = refundReasons[0];
  const REFUND_WORDS: Record<string, string> = { "Food cold / quality": "cold food", "Wrong order delivered": "wrong orders", "Late delivery": "late deliveries", Overcharged: "overcharging" };
  const eyebrow = days.length === 1 ? (days[0] === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}` ? "What happened today" : "What happened that day") : days.length === 7 ? "What happened this week" : "What happened in this period";
  const firstName = flagged?.name.split(" ")[0];

  const reviewBills = () => {
    if (!flagged?.noOk) return;
    setReview(flagged.short);
    logRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  if (!ev.length && !pev.length) {
    return (
      <div className={cn(CARD, "mt-4 grid place-items-center px-6 py-16 text-center")}>
        <span className="grid size-14 place-items-center rounded-2xl bg-[#ecfdf3] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#86efac]">
          <Check className="size-6" />
        </span>
        <p className="mt-4 text-[16px] font-semibold">No refunds or voids</p>
        <p className="mt-1.5 max-w-md text-[13.5px] text-muted-foreground">Nothing was handed back or cancelled for these dates and filters.</p>
      </div>
    );
  }

  const tiles = [
    { l: "Refunded", c: OR, v: rs(R), d: hasPrev ? pct(R, PR) : null, p: hasPrev ? `vs ${rs(PR)}` : "" },
    { l: "Refunds", c: OR, v: refunds.length.toLocaleString("en-PK"), d: hasPrev ? pct(refunds.length, pRefunds.length) : null, p: `${cur.net ? ((R / cur.net) * 100).toFixed(1) : "0"}% of net sales` },
    { l: "Voided value", c: INK, v: rs(V), d: hasPrev ? pct(V, PV) : null, p: hasPrev ? `vs ${rs(PV)}` : "" },
    { l: "Voided bills", c: INK, v: voids.length.toLocaleString("en-PK"), d: hasPrev ? pct(voids.length, pVoids.length) : null, p: hasPrev ? `vs ${pVoids.length} bills` : "" },
  ];

  return (
    <div className="print:text-[12px]">
      {/* ---------------- hero */}
      <div className="mt-4 grid gap-7 rounded-[24px] border border-[#f6dfcd] bg-[radial-gradient(120%_140%_at_0%_0%,#fff1e6_0%,#fff8f2_45%,#fff_100%)] px-5 py-6 sm:px-7 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,560px)] dark:border-[#f26b2a]/20 dark:bg-[radial-gradient(120%_140%_at_0%_0%,rgba(242,107,42,0.16)_0%,rgba(242,107,42,0.05)_45%,transparent_100%)] print:break-inside-avoid">
        <div className="min-w-0">
          <p className="flex items-center gap-[7px] text-[12px] font-semibold tracking-[0.08em] text-[#c2410c] uppercase dark:text-[#fdba74]">
            <Sparkles className="size-[15px]" /> {eyebrow}
          </p>
          <p className="mt-3 max-w-[900px] text-[20px] leading-[1.32] font-medium tracking-[-0.025em] text-[#44403c] sm:text-[24px] dark:text-white/75 [&_b]:font-[650] [&_b]:text-[#1c1917] dark:[&_b]:text-white">
            {vChange === null ? (
              <>
                Voids came to <b>{rs(V)}</b>
              </>
            ) : (
              <>
                Voids {vChange >= 0 ? "rose" : "fell"} <span className={cn("font-[650]", vChange >= 0 ? "text-[#b91c1c] dark:text-[#f87171]" : "text-[#15803d] dark:text-[#4ade80]")}>{Math.abs(vChange).toFixed(0)}%</span> to <b>{rs(V)}</b>
              </>
            )}
            {spike ? (
              <>
                , and {WEEKDAY_LONG[dateOf(spike.key).getDay()]}&apos;s voids <b>{spike.voids / spike.prevVoids! >= 1.9 ? "doubled" : `rose ${Math.round((spike.voids / spike.prevVoids! - 1) * 100)}%`}</b>.{" "}
              </>
            ) : (
              ". "
            )}
            {byPart && byPart.n > 0 && (
              <>
                {byPart.n} of {voids.length} came at <b>{byPart.p.label.toLowerCase()}</b>
              </>
            )}
            {flagged && flagged.noOk > 0 ? (
              <>
                {byPart && byPart.n > 0 ? ", and " : ""}
                <b>
                  {flagged.name} at {BRANCH_META[flagged.branch].name}
                </b>{" "}
                cancelled <b>{flagged.noOk} {flagged.noOk === 1 ? "bill" : "bills"} with no manager approval</b>.{" "}
              </>
            ) : (
              <>{byPart && byPart.n > 0 ? ", and every void had a manager's approval. " : "Every void had a manager's approval. "}</>
            )}
            {refunds.length > 0 && (
              <>
                Refunds are {rChange === null ? `at ${rs(R)}` : `${rChange >= 0 ? "up" : "down"} ${Math.abs(rChange).toFixed(0)}%`}
                {topRefund && (
                  <>
                    , mostly for <b>{REFUND_WORDS[topRefund.name] ?? topRefund.name.toLowerCase()}</b>
                  </>
                )}
                .
              </>
            )}
          </p>
          <div className="mt-5 flex flex-wrap gap-2 print:hidden">
            {flagged && flagged.noOk > 0 && (
              <button type="button" onClick={reviewBills} className={cn(SM_BTN, "border-[#1c1917] bg-[#1c1917] text-white hover:bg-[#292524] dark:border-white dark:bg-white dark:text-[#1c1917]")}>
                <ListChecks className="size-4" /> Review {firstName}&apos;s {flagged.noOk} {flagged.noOk === 1 ? "bill" : "bills"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPinOn((v) => !v);
                toast.success(pinOn ? "Manager PIN no longer required" : "Manager PIN now required for voids", { description: pinOn ? "Cashiers can void bills on their own again." : "Every void from now on needs a manager to enter their PIN." });
              }}
              className={cn(SM_BTN, pinOn ? "border-[#bbf7d0] bg-[#ecfdf3] text-[#15803d] dark:border-[#16a34a]/30 dark:bg-[#16a34a]/15 dark:text-[#4ade80]" : "border-[#ece8e4] bg-white hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04]")}
            >
              {pinOn ? <Check className="size-4" /> : <ShieldCheck className="size-4" />} {pinOn ? "Manager PIN required" : "Require manager PIN for voids"}
            </button>
            <button type="button" onClick={() => toast.success(`Sent to ${managerOf}`, { description: "This summary and the bills behind it are in their inbox." })} className={cn(SM_BTN, "border-[#ece8e4] bg-white hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04]")}>
              <Send className="size-4" /> Send to {managerOf}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 self-start">
          {tiles.map((t) => (
            <div key={t.l} className="rounded-[16px] border border-[#ece8e4] bg-white px-4 py-3.5 dark:border-white/[0.08] dark:bg-card">
              <p className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                <i className="size-2 rounded-[3px]" style={{ background: t.c }} />
                {t.l}
              </p>
              <p className="mt-[7px] text-[22px] leading-none font-[650] tracking-[-0.035em] tabular-nums sm:text-[25px]">{t.v}</p>
              <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-[#a8a29e]">
                <Delta v={t.d} />
                {t.p}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* ---------------- bento */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <div className={cn(CARD, "px-5 py-[18px] lg:col-span-2 print:break-inside-avoid")}>
          <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Refunds and voids by {group}</h3>
            <span className="text-[12.5px] text-muted-foreground">· amount, stacked</span>
            <span className="flex-1" />
            <div className="flex flex-wrap gap-3.5 text-[12px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <i className="size-2.5 rounded-[3px]" style={{ background: OR }} /> Refunds
              </span>
              <span className="flex items-center gap-1.5">
                <i className="size-2.5 rounded-[3px] dark:!bg-[#a8a29e]" style={{ background: INK }} /> Voids
              </span>
              {hasPrev && (
                <span className="flex items-center gap-1.5">
                  <i className="w-3.5 border-t-[1.5px] border-dashed border-[#a8a29e]" /> {days.length === 7 ? "Week before" : "Period before"}, total
                </span>
              )}
            </div>
            <div role="radiogroup" aria-label="Group by" className="ml-2 flex rounded-[11px] border border-[#ece8e4] bg-white p-[3px] dark:border-white/10 dark:bg-white/[0.04] print:hidden">
              {(["hour", "day", "week"] as Group[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  role="radio"
                  aria-checked={group === g}
                  disabled={g === "week" && days.length < 8}
                  onClick={() => (setGroup(g), setActive(null))}
                  className={cn("rounded-[8px] px-[11px] py-[5px] text-[12.5px] font-medium capitalize transition-colors disabled:opacity-40", group === g ? "bg-[#1c1917] text-white dark:bg-white dark:text-[#1c1917]" : "text-muted-foreground enabled:hover:text-foreground")}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
          <StackedChart buckets={buckets} active={activeBar} hovered={active !== null} onActive={setActive} compareLabel={hasPrev ? (group === "day" && days.length <= 7 ? `last ${WEEKDAY[dateOf(days[Math.min(activeBar, days.length - 1)]).getDay()]}` : "before") : null} />
        </div>

        <div className={cn(CARD, "px-5 py-[18px] print:break-inside-avoid")}>
          <Head title="Who" sub="voids by staff" right={<span className="text-[12.5px] text-muted-foreground">Bills · Amount</span>} />
          {staff.length ? (
            staff.slice(0, 5).map((p, i) => (
              <div key={p.short} className={cn(i && "border-t border-[#f4f1ee] dark:border-white/[0.05]")}>
                <div className="grid grid-cols-[30px_minmax(0,1fr)_34px_86px] items-center gap-2.5 py-[9px] text-[13.5px]">
                  <Avatar name={p.name} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{p.name}</p>
                    <p className="truncate text-[12px] text-muted-foreground">
                      {p.role} · {BRANCH_META[p.branch].name.split(" ")[0]}
                      {p.rate !== null && ` · ${p.rate.toFixed(1)}% of their sales`}
                    </p>
                  </div>
                  <span className="text-right text-muted-foreground tabular-nums">{p.n}</span>
                  <span className="text-right font-semibold tabular-nums">{rs(p.amt)}</span>
                </div>
                {p.noOk >= 2 && (
                  <p className="-mt-0.5 mb-2 ml-10">
                    <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full bg-[#fffbeb] px-2 text-[11.5px] font-semibold text-[#b45309] dark:bg-[#f59e0b]/15 dark:text-[#fbbf24]">
                      <TriangleAlert className="size-3" /> {p.noOk} voids without manager approval
                    </span>
                  </p>
                )}
              </div>
            ))
          ) : (
            <p className="py-6 text-center text-[13px] text-muted-foreground">No voids in these dates.</p>
          )}
        </div>

        <ReasonCard title="Why bills were voided" count={`${voids.length} ${voids.length === 1 ? "void" : "voids"}`} list={voidReasons} color={INK} />
        <ReasonCard title="Why money went back" count={`${refunds.length} ${refunds.length === 1 ? "refund" : "refunds"}`} list={refundReasons} color={OR} />

        <div className={cn(CARD, "px-5 py-[18px] print:break-inside-avoid")}>
          <Head title="When voids happen" right={<span className="text-[12.5px] text-muted-foreground">Bills per shift</span>} />
          <div className="grid gap-[5px] text-[11.5px] text-muted-foreground" style={{ gridTemplateColumns: `70px repeat(${heatCols.length}, minmax(0,1fr))` }}>
            <span />
            {heatCols.map((c) => (
              <span key={c.id} className="text-center">
                {c.label}
              </span>
            ))}
            {DAYPARTS.map((p, j) => (
              <div key={p.id} className="contents">
                <span className="flex flex-col justify-center leading-tight">
                  <b className="text-[12.5px] font-semibold text-foreground">{p.label.replace(" night", "")}</b>
                  {p.hint.replace(" – ", "–").replace("12 AM", "12")}
                </span>
                {heat[j].map((n, i) => {
                  const s = shade(n);
                  return (
                    <span key={i} title={`${p.label}, ${heatCols[i].label}: ${n} ${n === 1 ? "void" : "voids"}`} className={cn("grid h-10 place-items-center rounded-[9px] text-[12.5px] font-semibold tabular-nums", !n && "bg-[#f7f4f1] text-[#c9c1ba] dark:bg-white/[0.04] dark:text-white/25")} style={n ? { background: s.bg, color: s.fg } : undefined}>
                      {n || "·"}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className={cn(CARD, "px-5 py-[18px] print:break-inside-avoid")}>
          <Head title="Most voided dishes" />
          {dishes.map((d, i) => (
            <div key={d.name} className={cn("flex items-center gap-2.5 py-2 text-[13.5px]", i && "border-t border-[#f4f1ee] dark:border-white/[0.05]")}>
              <span className="grid size-8 shrink-0 place-items-center rounded-[10px] border border-[#ece8e4] bg-[#faf8f5] text-[#c2410c] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#fdba74]">
                <UtensilsCrossed className="size-3.5" />
              </span>
              <span className="min-w-0 truncate">{d.name}</span>
              <span className="ml-auto text-[12.5px] text-muted-foreground tabular-nums">{d.n}×</span>
              <span className="w-20 text-right font-semibold tabular-nums">{rs(d.amt)}</span>
            </div>
          ))}
        </div>

        <div ref={logRef} className={cn(CARD, "min-w-0 px-5 py-[18px] lg:col-span-2")}>
          <Head
            title={review ? `${person(review).name}: voids with no approval` : "Latest refunds and voids"}
            sub={review ? `${log.length} bills` : lastDay ? dayLabel(lastDay) : undefined}
            right={
              review ? (
                <button type="button" onClick={() => setReview(null)} className={cn(SM_BTN, "border-[#ece8e4] bg-white hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04]")}>
                  <X className="size-4" /> Show latest
                </button>
              ) : (
                <button type="button" onClick={() => onOpenReport("audit-log")} className={cn(SM_BTN, "border-[#ece8e4] bg-white hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04] print:hidden")}>
                  See all {ev.length} <ArrowRight className="size-4" />
                </button>
              )
            }
          />
          <div className="-mx-5 overflow-x-auto">
            <table className="data-table w-full border-collapse">
              <thead>
                <tr>
                  {["Time", "Type", "Bill", "Dish", "By", "Reason", "Approval", "Amount"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {log.map((e) => {
                  const p = person(e.by);
                  return (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap text-muted-foreground tabular-nums">{review ? `${dateOf(e.day).getDate()} ${MONTH[dateOf(e.day).getMonth()]}, ` : ""}{clock(e.at)}</td>
                      <td>
                        <span className={cn("inline-flex h-[22px] items-center rounded-full px-2 text-[11.5px] font-semibold", e.kind === "Void" ? "bg-[#fef2f2] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]" : "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#2563eb]/15 dark:text-[#93c5fd]")}>{e.kind}</span>
                      </td>
                      <td className="font-semibold whitespace-nowrap tabular-nums">
                        #{BILL_PREFIX[e.branch]}-{e.bill}
                      </td>
                      <td className="max-w-[230px] truncate text-muted-foreground">{e.channel === "foodpanda" ? `Foodpanda · ${dish(e)}` : dish(e)}</td>
                      <td className="whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <Avatar name={p.name} size={24} />
                          {p.name}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-[#44403c] dark:text-white/75">{e.reason}</td>
                      <td className="whitespace-nowrap">
                        {noApproval(e) ? (
                          <span className="inline-flex h-[22px] items-center rounded-full bg-[#fffbeb] px-2 text-[11.5px] font-semibold text-[#b45309] dark:bg-[#f59e0b]/15 dark:text-[#fbbf24]">No approval</span>
                        ) : (
                          <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full bg-[#ecfdf3] px-2 text-[11.5px] font-semibold text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]">
                            <Check className="size-3" /> {e.approved}
                          </span>
                        )}
                      </td>
                      <td className="font-semibold whitespace-nowrap tabular-nums">{rs(e.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReasonCard({ title, count, list, color }: { title: string; count: string; list: { name: string; n: number; amt: number; flag: boolean }[]; color: string }) {
  const mx = Math.max(1, ...list.map((x) => x.amt));
  return (
    <div className={cn(CARD, "px-5 py-[18px] print:break-inside-avoid")}>
      <Head title={title} right={<span className="text-[12.5px] text-muted-foreground">{count}</span>} />
      {list.length ? (
        list.map((x) => (
          <div key={x.name} className="grid grid-cols-[minmax(0,1fr)_34px_80px] items-center gap-2.5 py-1.5 text-[13px]">
            <div className="flex min-w-0 flex-col gap-[5px]">
              <span className="flex items-center gap-1.5 truncate">
                {x.flag && <TriangleAlert className="size-3.5 shrink-0 text-[#b45309] dark:text-[#fcd34d]" />}
                {x.name}
              </span>
              <span className="h-[7px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                <i className={cn("block h-full rounded-full", color === INK && !x.flag && "dark:!bg-[#a8a29e]")} style={{ width: `${(x.amt / mx) * 100}%`, background: x.flag ? "#f59e0b" : color }} />
              </span>
            </div>
            <span className="text-right text-muted-foreground tabular-nums">{x.n}</span>
            <span className="text-right font-semibold tabular-nums">{rs(x.amt)}</span>
          </div>
        ))
      ) : (
        <p className="py-6 text-center text-[13px] text-muted-foreground">None in these dates.</p>
      )}
    </div>
  );
}
