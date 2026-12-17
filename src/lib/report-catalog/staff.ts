import { BRANCH_META, type Totals } from "../reports-data";
import { DATE_GROUPS, div, overTime, periodName, sumBy, wallets, type ReportDef, type Row, type Tone } from "../report-core";
import { each } from "./util";

/** Own riders across the days: deliveries and the value they carried. */
function riderTotals(t: Totals | null) {
  const m = new Map<string, { name: string; branch: keyof typeof BRANCH_META; orders: number; net: number; cod: number }>();
  if (!t) return m;
  for (const d of t.list) {
    const per = d.chOrders.delivery ? d.chNet.delivery / d.chOrders.delivery : 0;
    for (const r of d.ops.riders) {
      const cur = m.get(r.name) ?? { name: r.name, branch: d.branch, orders: 0, net: 0, cod: 0 };
      cur.orders += r.orders;
      cur.net += r.orders * per;
      cur.cod += r.cod;
      m.set(r.name, cur);
    }
  }
  return m;
}

export const STAFF: ReportDef[] = [
  {
    id: "staff-sales",
    title: "Cashier, waiter & rider sales",
    category: "staff",
    description: "What each waiter and cashier rang up and each rider delivered, with bill size and tips.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const sellers = [...t.staff.values()].sort((a, z) => z.net - a.net);
      const riders = [...riderTotals(t).values()].sort((a, z) => z.net - a.net);
      const pr = riderTotals(b);
      const sumNet = (l: { net: number }[]) => sumBy(l, (x) => x.net);
      const waiters = sellers.filter((l) => l.role === "Waiter"), cashiers = sellers.filter((l) => l.role === "Cashier");
      const bw = b ? [...b.staff.values()].filter((l) => l.role === "Waiter") : [];
      const bc = b ? [...b.staff.values()].filter((l) => l.role === "Cashier") : [];
      const rows: Row[] = [
        ...sellers.map((l) => ({ id: l.name, label: l.name, sub: `${l.role} · ${BRANCH_META[l.branch].name}`, cells: { role: l.role, orders: l.orders, avg: div(l.net, l.orders), net: l.net, tips: l.tips }, prev: b ? { net: b.staff.get(l.name)?.net ?? 0, orders: b.staff.get(l.name)?.orders ?? 0 } : null })),
        ...riders.map((r) => ({ id: r.name, label: r.name, sub: `Rider · ${BRANCH_META[r.branch].name} · delivered`, cells: { role: "Rider", orders: r.orders, avg: div(r.net, r.orders), net: r.net, tips: 0 }, prev: b ? { net: pr.get(r.name)?.net ?? 0, orders: pr.get(r.name)?.orders ?? 0 } : null, tones: { role: "info" as Tone } })),
      ];
      const top = sellers[0];
      return {
        kpis: [
          { id: "cashier", label: "Cashiers", value: sumNet(cashiers), prev: b ? sumNet(bc) : null, fmt: "money", sub: "takeaway, delivery & Foodpanda" },
          { id: "waiter", label: "Waiters", value: sumNet(waiters), prev: b ? sumNet(bw) : null, fmt: "money", sub: "dine-in tables" },
          { id: "rider", label: "Riders delivered", value: sumNet(riders), prev: b ? sumNet([...pr.values()]) : null, fmt: "money", sub: `${Math.round(sumBy(riders, (r) => r.orders)).toLocaleString("en-PK")} own deliveries` },
          { id: "top", label: "Top seller", value: top?.net ?? 0, fmt: "money", good: "none", sub: top ? `${top.name} · ${top.role.toLowerCase()}` : "—" },
        ],
        chart: {
          labels: rows.map((r) => r.label.split(" ")[0]),
          metrics: [
            { key: "net", label: "Sales", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
          ],
          cur: { net: rows.map((r) => Number(r.cells.net)), orders: rows.map((r) => Number(r.cells.orders)) },
          prev: b ? { net: rows.map((r) => r.prev?.net ?? 0), orders: rows.map((r) => r.prev?.orders ?? 0) } : null,
          best: 0,
        },
        firstCol: "Name",
        columns: [
          { key: "role", label: "Role", fmt: "text", left: true, optional: true },
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "avg", label: "Avg bill", fmt: "money", optional: true },
          { key: "net", label: "Sales", fmt: "money", strong: true },
          { key: "tips", label: "Tips", fmt: "money", optional: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
        ],
        rows,
        total: { id: "total", label: "Waiters & cashiers", cells: { role: "", orders: sumBy(sellers, (l) => l.orders), avg: div(sumNet(sellers), sumBy(sellers, (l) => l.orders)), net: sumNet(sellers), tips: sumBy(sellers, (l) => l.tips) }, prev: b ? { net: b.net } : null },
        note: "Dine-in bills count for the waiter on the table; takeaway, delivery and Foodpanda for the cashier. Riders carry bills the cashier already rang up, so they are not in the total.",
      };
    },
  },
  {
    id: "tips-service",
    title: "Tips & service charges",
    category: "staff",
    description: "Tips left on card and wallet payments and the service charge on dine-in bills, over time.",
    groups: DATE_GROUPS,
    build(ctx) {
      const m = (t: Totals) => {
        const dig = t.pay.Card + wallets(t.pay);
        return { digital: dig, tips: t.tips, rate: div(t.tips, dig) * 100, service: t.service, dine: t.chNet["dine-in"], both: t.tips + t.service };
      };
      const { parts, chart } = overTime(ctx, m, [
        { key: "both", label: "Tips + service", fmt: "money" },
        { key: "tips", label: "Tips", fmt: "money" },
        { key: "service", label: "Service charge", fmt: "money" },
      ]);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      const staff = [...ctx.cur.staff.values()].sort((a, z) => z.tips - a.tips)[0];
      return {
        kpis: [
          { id: "both", label: "Tips + service", value: c.both, prev: p?.both, fmt: "money", metric: "both" },
          { id: "tips", label: "Tips", value: c.tips, prev: p?.tips, fmt: "money", metric: "tips", sub: `${c.rate.toFixed(1)}% of card & wallet sales` },
          { id: "service", label: "Service charge", value: c.service, prev: p?.service, fmt: "money", metric: "service", sub: `${(div(c.service, c.dine) * 100).toFixed(0)}% on dine-in bills` },
          { id: "top", label: "Most tips", value: staff?.tips ?? 0, fmt: "money", good: "none", sub: staff ? staff.name : "—" },
        ],
        chart,
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "digital", label: "Card & wallet sales", fmt: "money", muted: true, optional: true },
          { key: "tips", label: "Tips", fmt: "money" },
          { key: "rate", label: "Tip rate", fmt: "pct", optional: true },
          { key: "service", label: "Service charge", fmt: "money" },
          { key: "both", label: "Total", fmt: "money", strong: true },
          { key: "dBoth", label: "vs before", fmt: "pct", delta: "both" },
        ],
        rows: parts.map((x, i) => ({ id: `${i}`, label: x.label, sub: x.sub, cells: x.cur, prev: x.prev, drill: x.drill })),
        total: { id: "total", label: "Total", cells: c, prev: p },
        note: "Cash tips go straight to staff and are not recorded. Waiters share 70% of card tips, the counter 30%. Service charge belongs to the restaurant.",
      };
    },
  },
  {
    id: "attendance",
    title: "Attendance & shift hours",
    category: "staff",
    isNew: true,
    description: "Who came in, who was late or absent, and the hours each person worked against their rota.",
    build(ctx) {
      const punches = each(ctx.cur, (d) => d.ops.attendance);
      const people = new Map<string, { name: string; role: string; branch: keyof typeof BRANCH_META; sched: number; present: number; late: number; absent: number; lateMins: number; mins: number; schedMins: number }>();
      for (const p of punches) {
        const cur = people.get(p.name) ?? { name: p.name, role: p.role, branch: p.branch, sched: 0, present: 0, late: 0, absent: 0, lateMins: 0, mins: 0, schedMins: 0 };
        if (p.status !== "Day off") cur.sched++;
        if (p.status === "On time" || p.status === "Late") cur.present++;
        if (p.status === "Late") {
          cur.late++;
          cur.lateMins += p.lateMins;
        }
        if (p.status === "Absent") cur.absent++;
        cur.mins += p.mins;
        cur.schedMins += p.scheduled;
        people.set(p.name, cur);
      }
      const list = [...people.values()].sort((a, z) => z.mins - a.mins);
      const rows: Row[] = list.map((p) => {
        const rate = div(p.present, p.sched) * 100;
        const over = Math.max(0, p.mins - p.schedMins + p.lateMins);
        return {
          id: p.name,
          label: p.name,
          sub: `${p.role} · ${BRANCH_META[p.branch].name}`,
          cells: { days: p.sched, present: p.present, late: p.late, absent: p.absent, rate, hours: p.mins / 60, overtime: over / 60, avgLate: div(p.lateMins, p.late) },
          tones: { rate: (rate >= 95 ? "good" : rate >= 85 ? "warn" : "bad") as Tone, late: (p.late > 2 ? "warn" : "good") as Tone },
        };
      });
      const sched = sumBy(list, (p) => p.sched), present = sumBy(list, (p) => p.present);
      const hours = sumBy(list, (p) => p.mins) / 60;
      return {
        kpis: [
          { id: "rate", label: "Attendance", value: div(present, sched) * 100, fmt: "pct", good: "none", sub: `${present} of ${sched} rostered shifts` },
          { id: "late", label: "Late arrivals", value: sumBy(list, (p) => p.late), fmt: "count", good: "none", sub: `avg ${Math.round(div(sumBy(list, (p) => p.lateMins), sumBy(list, (p) => p.late)))} min late` },
          { id: "absent", label: "Absences", value: sumBy(list, (p) => p.absent), fmt: "count", good: "none" },
          { id: "hours", label: "Hours worked", value: hours, fmt: "count", good: "none", sub: `labour ${((div(ctx.cur.labourCost, ctx.cur.net)) * 100).toFixed(1)}% of sales` },
        ],
        chart: {
          labels: rows.map((r) => r.label.split(" ")[0]),
          metrics: [
            { key: "hours", label: "Hours worked", fmt: "count" },
            { key: "late", label: "Late arrivals", fmt: "count" },
          ],
          cur: { hours: rows.map((r) => Number(r.cells.hours)), late: rows.map((r) => Number(r.cells.late)) },
          prev: null,
          best: 0,
        },
        firstCol: "Name",
        columns: [
          { key: "days", label: "Rostered", fmt: "count", optional: true },
          { key: "present", label: "Present", fmt: "count" },
          { key: "late", label: "Late", fmt: "count" },
          { key: "absent", label: "Absent", fmt: "count" },
          { key: "rate", label: "Attendance", fmt: "pct" },
          { key: "hours", label: "Hours", fmt: "count", strong: true },
          { key: "overtime", label: "Overtime", fmt: "count", optional: true },
          { key: "avgLate", label: "Avg late (min)", fmt: "count", optional: true },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { days: sched, present, late: sumBy(list, (p) => p.late), absent: sumBy(list, (p) => p.absent), rate: div(present, sched) * 100, hours, overtime: sumBy(rows, (r) => Number(r.cells.overtime)), avgLate: div(sumBy(list, (p) => p.lateMins), sumBy(list, (p) => p.late)) } },
        note: "From clock-in on the POS (Staff screen). Hours are after a 30-minute break. Late = more than 5 minutes after the rota start.",
      };
    },
  },
];
