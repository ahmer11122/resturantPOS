import { BRANCH_META, HOUR_COUNT, hourLabel, KITCHEN_STATIONS, type Totals } from "../reports-data";
import { bestIndex, div, sumBy, type ReportDef, type Row, type Tone } from "../report-core";

/** Dine-in tables served per hour, average minutes at the table and table-days open. */
function dining(t: Totals) {
  const served = Array(HOUR_COUNT).fill(0), minsW = Array(HOUR_COUNT).fill(0);
  let tableDays = 0;
  const seen = new Set<string>();
  for (const d of t.list) {
    const dineShare = div(d.chOrders["dine-in"], d.orders);
    if (!seen.has(d.key + d.branch)) {
      seen.add(d.key + d.branch);
      tableDays += d.ops.tables;
    }
    d.hourOrders.forEach((v, i) => {
      served[i] += v * dineShare;
      minsW[i] += v * dineShare * d.ops.dineMins[i];
    });
  }
  const tables = sumBy(served, (v) => v);
  return { served, mins: minsW.map((m, i) => div(m, served[i])), tables, avgMins: div(sumBy(minsW, (v) => v), tables), tableDays };
}

export const OPERATIONS: ReportDef[] = [
  {
    id: "table-turnover",
    title: "Table turnover & dining time",
    category: "operations",
    isNew: true,
    description: "How often each table is turned, how long guests stay and how full the floor is, hour by hour.",
    build(ctx) {
      const c = dining(ctx.cur), p = ctx.before ? dining(ctx.before) : null;
      const perDay = div(c.tableDays, ctx.cur.days);
      const rows: Row[] = c.served.map((v, i) => {
        const occ = Math.min(100, div(v * (c.mins[i] / 60), c.tableDays) * 100);
        return { id: `${i}`, label: hourLabel(i), sub: `– ${hourLabel(i + 1)}`, cells: { seated: v, mins: c.mins[i], occ, turns: div(v, c.tableDays) }, prev: p ? { seated: p.served[i] } : null, tones: { occ: (occ >= 85 ? "bad" : occ >= 60 ? "warn" : "good") as Tone } };
      });
      const best = bestIndex(rows.map((r) => Number(r.cells.occ)));
      rows.forEach((r, i) => (r.best = i === best));
      return {
        kpis: [
          { id: "turns", label: "Turns per table", value: div(c.tables, c.tableDays), prev: p ? div(p.tables, p.tableDays) : null, fmt: "count", sub: "each day, on average" },
          { id: "mins", label: "Avg dining time", value: c.avgMins, prev: p?.avgMins, fmt: "mins", good: "none" },
          { id: "seated", label: "Tables served", value: c.tables, prev: p?.tables, fmt: "count", metric: "seated", sub: `${Math.round(perDay)} tables open a day` },
          { id: "peak", label: "Fullest hour", value: Number(rows[best]?.cells.occ ?? 0), fmt: "pct", good: "none", sub: best >= 0 ? `${hourLabel(best)} · tables in use` : "—" },
        ],
        chart: {
          labels: rows.map((r) => r.label),
          metrics: [
            { key: "occ", label: "Tables in use %", fmt: "pct" },
            { key: "seated", label: "Tables served", fmt: "count" },
            { key: "mins", label: "Dining minutes", fmt: "mins" },
          ],
          cur: { occ: rows.map((r) => Number(r.cells.occ)), seated: c.served, mins: c.mins },
          prev: p ? { occ: p.served.map((v, i) => Math.min(100, div(v * (p.mins[i] / 60), p.tableDays) * 100)), seated: p.served, mins: p.mins } : null,
          best,
        },
        firstCol: "Hour",
        columns: [
          { key: "seated", label: "Tables served", fmt: "count", strong: true },
          { key: "dSeated", label: "vs before", fmt: "pct", delta: "seated", optional: true },
          { key: "mins", label: "Avg time", fmt: "mins" },
          { key: "occ", label: "Tables in use", fmt: "pct" },
          { key: "turns", label: "Turns / table", fmt: "count", optional: true },
        ],
        rows,
        total: { id: "total", label: "Whole day", cells: { seated: c.tables, mins: c.avgMins, occ: div(sumBy(c.served.map((v, i) => v * c.mins[i]), (x) => x) / 60, c.tableDays * HOUR_COUNT) * 100, turns: div(c.tables, c.tableDays) } },
        note: "A table is served from the first KOT to payment. Tables in use = tables served × average minutes ÷ tables on the floor.",
      };
    },
  },
  {
    id: "ticket-times",
    title: "Kitchen preparation time",
    category: "operations",
    description: "How long each station takes from ticket printed to dish ready, and how many ran late.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const rows: Row[] = KITCHEN_STATIONS.map((s) => {
        const k = t.kitchen[s.id];
        const mins = div(k.minutesSum, k.tickets), latePct = div(k.late, k.tickets) * 100;
        return {
          id: s.id,
          label: s.id,
          sub: `target ${s.target} min`,
          cells: { tickets: k.tickets, mins, target: s.target, late: k.late, latePct },
          prev: b ? { mins: div(b.kitchen[s.id].minutesSum, b.kitchen[s.id].tickets), tickets: b.kitchen[s.id].tickets } : null,
          tones: { latePct: latePct > 15 ? "bad" : latePct > 8 ? "warn" : "good", mins: mins > s.target ? "bad" : "good" },
        };
      });
      const tk = KITCHEN_STATIONS.reduce((a, s) => a + t.kitchen[s.id].tickets, 0);
      const lt = KITCHEN_STATIONS.reduce((a, s) => a + t.kitchen[s.id].late, 0);
      const ms = KITCHEN_STATIONS.reduce((a, s) => a + t.kitchen[s.id].minutesSum, 0);
      const btk = b ? KITCHEN_STATIONS.reduce((a, s) => a + b.kitchen[s.id].tickets, 0) : 0;
      const blt = b ? KITCHEN_STATIONS.reduce((a, s) => a + b.kitchen[s.id].late, 0) : 0;
      const bms = b ? KITCHEN_STATIONS.reduce((a, s) => a + b.kitchen[s.id].minutesSum, 0) : 0;
      return {
        kpis: [
          { id: "tickets", label: "Tickets", value: tk, prev: b ? btk : null, fmt: "count", good: "none", metric: "tickets" },
          { id: "mins", label: "Avg ticket time", value: div(ms, tk), prev: b ? div(bms, btk) : null, fmt: "mins", good: "down", metric: "mins" },
          { id: "late", label: "Late tickets", value: lt, prev: b ? blt : null, fmt: "count", good: "down" },
          { id: "ontime", label: "On time", value: 100 - div(lt, tk) * 100, prev: b ? 100 - div(blt, btk) * 100 : null, fmt: "pct" },
        ],
        chart: {
          labels: KITCHEN_STATIONS.map((s) => s.id),
          metrics: [
            { key: "mins", label: "Avg minutes", fmt: "mins" },
            { key: "tickets", label: "Tickets", fmt: "count" },
          ],
          cur: { mins: rows.map((r) => r.cells.mins as number), tickets: rows.map((r) => r.cells.tickets as number) },
          prev: b ? { mins: rows.map((r) => r.prev!.mins), tickets: rows.map((r) => r.prev!.tickets) } : null,
        },
        firstCol: "Station",
        columns: [
          { key: "tickets", label: "Tickets", fmt: "count" },
          { key: "mins", label: "Avg time", fmt: "mins", strong: true },
          { key: "dMins", label: "vs before", fmt: "pct", delta: "mins", deltaGood: "down" },
          { key: "late", label: "Late", fmt: "count" },
          { key: "latePct", label: "Late %", fmt: "pct" },
        ],
        rows,
        total: { id: "total", label: "All stations", cells: { tickets: tk, mins: div(ms, tk), late: lt, latePct: div(lt, tk) * 100 }, prev: b ? { mins: div(bms, btk) } : null },
        note: "Timed on the kitchen screen from the moment a ticket arrives until it is bumped as ready.",
      };
    },
  },
  {
    id: "delivery",
    title: "Delivery status & time",
    category: "operations",
    isNew: true,
    description: "Own riders and Foodpanda: orders delivered, cancelled or returned, and how long delivery took.",
    build(ctx) {
      const per = (t: Totals | null) => {
        const m = new Map<string, { name: string; branch: keyof typeof BRANCH_META; orders: number; mins: number; late: number; cancelled: number; returned: number; cod: number; km: number }>();
        let fp = 0, fpc = 0;
        for (const d of t?.list ?? []) {
          fp += d.ops.fpDelivered;
          fpc += d.ops.fpCancelled;
          for (const r of d.ops.riders) {
            const cur = m.get(r.name) ?? { name: r.name, branch: d.branch, orders: 0, mins: 0, late: 0, cancelled: 0, returned: 0, cod: 0, km: 0 };
            cur.orders += r.orders;
            cur.mins += r.minsSum;
            cur.late += r.late;
            cur.cancelled += r.cancelled;
            cur.returned += r.returned;
            cur.cod += r.cod;
            cur.km += r.km;
            m.set(r.name, cur);
          }
        }
        return { riders: [...m.values()].sort((a, z) => z.orders - a.orders), fp, fpc };
      };
      const c = per(ctx.cur), p = ctx.before ? per(ctx.before) : null;
      const own = sumBy(c.riders, (r) => r.orders), mins = sumBy(c.riders, (r) => r.mins), late = sumBy(c.riders, (r) => r.late);
      const canc = sumBy(c.riders, (r) => r.cancelled + r.returned);
      const pOwn = p ? sumBy(p.riders, (r) => r.orders) : 0;
      const rows: Row[] = [
        ...c.riders.map((r) => {
          const lp = div(r.late, r.orders) * 100;
          return { id: r.name, label: r.name, sub: `Own rider · ${BRANCH_META[r.branch].name}`, cells: { orders: r.orders - r.cancelled - r.returned, cancelled: r.cancelled, returned: r.returned, mins: div(r.mins, r.orders), late: lp, cod: r.cod, km: r.km }, prev: p ? { orders: (p.riders.find((x) => x.name === r.name)?.orders ?? 0) } : null, tones: { late: (lp > 15 ? "bad" : lp > 8 ? "warn" : "good") as Tone } };
        }),
        { id: "foodpanda", label: "Foodpanda riders", sub: "their riders, their timing", cells: { orders: c.fp - c.fpc, cancelled: c.fpc, returned: 0, mins: 0, late: 0, cod: 0, km: 0 }, prev: p ? { orders: p.fp } : null, dot: "#d946ef" },
      ];
      return {
        kpis: [
          { id: "delivered", label: "Delivered", value: own + c.fp - canc - c.fpc, prev: p ? pOwn + p.fp : null, fmt: "count", sub: `${Math.round(own - canc)} own · ${Math.round(c.fp - c.fpc)} Foodpanda` },
          { id: "mins", label: "Avg delivery time", value: div(mins, own), prev: p ? div(sumBy(p.riders, (r) => r.mins), pOwn) : null, fmt: "mins", good: "down", sub: "own riders, kitchen to door" },
          { id: "ontime", label: "On time", value: 100 - div(late, own) * 100, prev: p ? 100 - div(sumBy(p.riders, (r) => r.late), pOwn) * 100 : null, fmt: "pct", sub: "within 40 minutes" },
          { id: "cancel", label: "Cancelled or returned", value: canc + c.fpc, fmt: "count", good: "none", sub: `${(div(canc + c.fpc, own + c.fp) * 100).toFixed(1)}% of delivery orders` },
        ],
        chart: {
          labels: rows.map((r) => r.label.split(" ")[0]),
          metrics: [
            { key: "orders", label: "Delivered", fmt: "count" },
            { key: "mins", label: "Avg minutes", fmt: "mins" },
          ],
          cur: { orders: rows.map((r) => Number(r.cells.orders)), mins: rows.map((r) => Number(r.cells.mins)) },
          prev: null,
          best: 0,
        },
        firstCol: "Rider",
        columns: [
          { key: "orders", label: "Delivered", fmt: "count", strong: true },
          { key: "cancelled", label: "Cancelled", fmt: "count" },
          { key: "returned", label: "Returned", fmt: "count", optional: true },
          { key: "mins", label: "Avg time", fmt: "mins" },
          { key: "late", label: "Late %", fmt: "pct" },
          { key: "cod", label: "Cash collected", fmt: "money", optional: true },
          { key: "km", label: "Km", fmt: "count", optional: true },
        ],
        rows,
        total: { id: "total", label: "All deliveries", cells: { orders: own + c.fp - canc - c.fpc, cancelled: sumBy(c.riders, (r) => r.cancelled) + c.fpc, returned: sumBy(c.riders, (r) => r.returned), mins: div(mins, own), late: div(late, own) * 100, cod: sumBy(c.riders, (r) => r.cod), km: sumBy(c.riders, (r) => r.km) } },
        note: "Timed from 'ready' on the kitchen screen to 'delivered' in the rider app. Foodpanda times stay with Foodpanda.",
      };
    },
  },
];

