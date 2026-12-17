import { CHANNELS, HOUR_COUNT, hourLabel, BRANCH_META, TERMINALS, type Channel, type Totals } from "../reports-data";
import { ALL_GROUPS, bestIndex, div, gross, overTime, periodName, sumBy, type Fmt, type ReportDef, type Row } from "../report-core";

const itemCost = (t: Totals) => sumBy([...t.items.values()], (x) => x.cost);
const itemNet = (t: Totals) => sumBy([...t.items.values()], (x) => x.net);

export const SALES: ReportDef[] = [
  {
    id: "kpi-dashboard",
    title: "KPI dashboard",
    category: "sales",
    isNew: true,
    description: "Total orders, average order value, net sales and gross profit at a glance, for any period.",
    groups: ALL_GROUPS,
    build(ctx) {
      // food cost as a share of item sales holds for any slice of the day
      const m = (t: Totals) => {
        const ratio = 1 - div(itemCost(t), itemNet(t));
        return { orders: t.orders, aov: div(t.net, t.orders), guests: t.guests, net: t.net, profit: t.net * ratio, margin: ratio * 100 };
      };
      const { parts, chart } = overTime(ctx, m, [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "orders", label: "Total orders", fmt: "count" },
        { key: "aov", label: "Avg order value", fmt: "money" },
        { key: "profit", label: "Gross profit", fmt: "money" },
      ]);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      const best = bestIndex(parts.map((x) => x.cur.net));
      chart.best = best;
      return {
        kpis: [
          { id: "net", label: "Net sales", value: c.net, prev: p?.net, fmt: "money", metric: "net" },
          { id: "orders", label: "Total orders", value: c.orders, prev: p?.orders, fmt: "count", metric: "orders" },
          { id: "aov", label: "Avg order value", value: c.aov, prev: p?.aov, fmt: "money", metric: "aov" },
          { id: "profit", label: "Gross profit", value: c.profit, prev: p?.profit, fmt: "money", metric: "profit", sub: `${c.margin.toFixed(1)}% after food cost` },
          { id: "guests", label: "Guests served", value: c.guests, prev: p?.guests, fmt: "count", sub: `${div(c.guests, c.orders).toFixed(1)} per order` },
        ],
        chart,
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "aov", label: "Avg order", fmt: "money", optional: true },
          { key: "guests", label: "Guests", fmt: "count", optional: true },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "profit", label: "Gross profit", fmt: "money", optional: true },
          { key: "margin", label: "Margin", fmt: "pct", optional: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows: parts.map((x, i) => ({ id: `${i}`, label: x.label, sub: x.sub, cells: x.cur, prev: x.prev, best: i === best && parts.length > 2, drill: x.drill })),
        total: { id: "total", label: "Total", cells: c, prev: p },
        note: "Gross profit = net sales − food cost from each dish's recipe. Click a row to open it; a single day's hour opens its bills.",
      };
    },
  },
  {
    id: "sales-summary",
    title: "Daily, weekly & monthly sales",
    category: "sales",
    description: "Sales for each day, week or month of any date range, side by side with the period before.",
    groups: ALL_GROUPS,
    build(ctx) {
      const m = (t: Totals) => ({ orders: t.orders, guests: t.guests, avg: div(t.net, t.orders), gross: gross(t), discounts: t.discounts + t.comps, net: t.net });
      const { parts, chart } = overTime(ctx, m, [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "orders", label: "Orders", fmt: "count" },
        { key: "avg", label: "Avg bill", fmt: "money" },
        { key: "guests", label: "Guests", fmt: "count" },
        { key: "discounts", label: "Discounts", fmt: "money" },
      ]);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      const best = bestIndex(parts.map((x) => x.cur.net));
      chart.best = best;
      return {
        kpis: [
          { id: "net", label: "Net sales", value: c.net, prev: p?.net, fmt: "money", metric: "net" },
          { id: "orders", label: "Orders", value: c.orders, prev: p?.orders, fmt: "count", metric: "orders" },
          { id: "avg", label: "Avg bill", value: c.avg, prev: p?.avg, fmt: "money", metric: "avg" },
          { id: "guests", label: "Guests", value: c.guests, prev: p?.guests, fmt: "count", metric: "guests", sub: `${div(c.guests, c.orders).toFixed(1)} per order` },
          { id: "disc", label: "Discounts", value: c.discounts, prev: p?.discounts, fmt: "money", good: "down", metric: "discounts", sub: `${(div(c.discounts, c.gross) * 100).toFixed(1)}% of gross sales` },
        ],
        chart,
        // staff, expense, inventory, customer and tax cards under the figures
        staffPanel: true,
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "guests", label: "Guests", fmt: "count", optional: true },
          { key: "avg", label: "Avg bill", fmt: "money", optional: true },
          { key: "gross", label: "Gross sales", fmt: "money", optional: true },
          { key: "discounts", label: "Discounts", fmt: "money", minus: true, muted: true, optional: true },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows: parts.map((x, i) => ({ id: `${i}`, label: x.label, sub: x.sub, cells: x.cur, prev: x.prev, best: i === best && parts.length > 2, drill: x.drill })),
        total: { id: "total", label: "Total", cells: c, prev: p },
        note: "Net sales = gross sales − discounts − comps − refunds. Voided bills are not counted.",
      };
    },
  },
  {
    id: "gross-to-net",
    title: "Gross, discounts, tax & net",
    category: "sales",
    isNew: true,
    description: "From gross sales to net: discounts, comps and refunds taken off, then tax and service charge added on.",
    groups: ALL_GROUPS,
    build(ctx) {
      const m = (t: Totals) => ({ gross: gross(t), discounts: t.discounts, comps: t.comps, refunds: t.refunds, net: t.net, tax: t.tax, service: t.service, billed: t.net + t.tax + t.service });
      const { parts, chart } = overTime(ctx, m, [
        { key: "net", label: "Net sales", fmt: "money" },
        { key: "gross", label: "Gross sales", fmt: "money" },
        { key: "discounts", label: "Discounts", fmt: "money" },
        { key: "tax", label: "Sales tax", fmt: "money" },
      ]);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      return {
        kpis: [
          { id: "gross", label: "Gross sales", value: c.gross, prev: p?.gross, fmt: "money", metric: "gross" },
          { id: "discounts", label: "Discounts & comps", value: c.discounts + c.comps, prev: p ? p.discounts + p.comps : null, fmt: "money", good: "down", metric: "discounts", sub: `${(div(c.discounts + c.comps, c.gross) * 100).toFixed(1)}% of gross` },
          { id: "net", label: "Net sales", value: c.net, prev: p?.net, fmt: "money", metric: "net" },
          { id: "tax", label: "Sales tax collected", value: c.tax, prev: p?.tax, fmt: "money", good: "none", metric: "tax" },
          { id: "billed", label: "Total billed", value: c.billed, prev: p?.billed, fmt: "money", sub: "net + tax + service" },
        ],
        chart,
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "gross", label: "Gross sales", fmt: "money" },
          { key: "discounts", label: "Discounts", fmt: "money", minus: true, muted: true },
          { key: "comps", label: "Comps", fmt: "money", minus: true, muted: true, optional: true },
          { key: "refunds", label: "Refunds", fmt: "money", minus: true, muted: true, optional: true },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "tax", label: "Tax", fmt: "money" },
          { key: "service", label: "Service", fmt: "money", optional: true },
          { key: "billed", label: "Total billed", fmt: "money", optional: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
        ],
        rows: parts.map((x, i) => ({ id: `${i}`, label: x.label, sub: x.sub, cells: x.cur, prev: x.prev, drill: x.drill })),
        total: { id: "total", label: "Total", cells: c, prev: p },
        note: "Net sales = gross − discounts − comps − refunds. Tax and service charge are collected on top and are not income.",
      };
    },
  },
  {
    id: "sales-by-hour",
    title: "Hourly sales · peak hours",
    category: "sales",
    description: "When the money comes in: every trading hour added up across the dates you picked.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const rows: Row[] = t.hourNet.map((v, i) => ({
        id: `${i}`,
        label: hourLabel(i),
        sub: `– ${hourLabel(i + 1)}`,
        cells: { orders: t.hourOrders[i], avg: div(v, t.hourOrders[i]), perDay: div(v, t.days), net: v },
        prev: b ? { orders: b.hourOrders[i], avg: div(b.hourNet[i], b.hourOrders[i]), perDay: div(b.hourNet[i], b.days), net: b.hourNet[i] } : null,
        drill: ctx.range.from === ctx.range.to ? { range: ctx.range, groupBy: "bill" as const, hour: i } : undefined,
      }));
      const best = bestIndex(t.hourNet);
      rows.forEach((r, i) => (r.best = i === best));
      const sumH = (x: Totals, a: number, z: number) => x.hourNet.slice(a, z).reduce((s, v) => s + v, 0);
      return {
        kpis: [
          { id: "peak", label: "Busiest hour", value: t.hourNet[best] ?? 0, fmt: "money", good: "none", sub: best >= 0 ? `${hourLabel(best)} – ${hourLabel(best + 1)}` : "—" },
          { id: "lunch", label: "Lunch · 12–3 PM", value: sumH(t, 0, 3), prev: b ? sumH(b, 0, 3) : null, fmt: "money" },
          { id: "dinner", label: "Dinner · 6–10 PM", value: sumH(t, 6, 10), prev: b ? sumH(b, 6, 10) : null, fmt: "money", sub: `late night after 10 PM: Rs ${Math.round(sumH(t, 10, HOUR_COUNT)).toLocaleString("en-PK")}` },
          { id: "oph", label: "Orders per hour", value: div(t.orders, t.days * HOUR_COUNT), prev: b ? div(b.orders, b.days * HOUR_COUNT) : null, fmt: "count", sub: "average open hour" },
        ],
        chart: {
          labels: rows.map((r) => r.label),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
          ],
          cur: { net: t.hourNet, orders: t.hourOrders },
          prev: b ? { net: b.hourNet, orders: b.hourOrders } : null,
          best,
        },
        firstCol: "Hour",
        columns: [
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "avg", label: "Avg bill", fmt: "money", optional: true },
          { key: "perDay", label: "Per day", fmt: "money", optional: true },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { orders: t.orders, avg: div(t.net, t.orders), perDay: div(t.net, t.days), net: t.net }, prev: b ? { net: b.net } : null },
        note: "Each hour adds up every day in the range. “Per day” is the average for one day. On a single day, click an hour to see its bills.",
      };
    },
  },
  {
    id: "sales-by-type",
    title: "Order type: dine-in, takeaway, delivery",
    category: "sales",
    description: "Dine-in, takeaway, your own riders and Foodpanda, with orders and bill size for each.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      // with a channel filter on, only the chosen channels are listed
      const CH = ctx.filter.channels.length ? CHANNELS.filter((c) => ctx.filter.channels.includes(c.id)) : CHANNELS;
      const rows: Row[] = CH.map((c) => ({
        id: c.id,
        label: c.label,
        dot: c.color,
        cells: { orders: t.chOrders[c.id], avg: div(t.chNet[c.id], t.chOrders[c.id]), net: t.chNet[c.id] },
        prev: b ? { orders: b.chOrders[c.id], net: b.chNet[c.id] } : null,
      }));
      return {
        kpis: CH.map((c) => ({ id: c.id, label: c.label, value: t.chNet[c.id], prev: b?.chNet[c.id], fmt: "money" as Fmt, sub: `${Math.round(t.chOrders[c.id]).toLocaleString("en-PK")} orders` })),
        chart: {
          labels: CH.map((c) => c.label),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
          ],
          cur: { net: CH.map((c) => t.chNet[c.id]), orders: CH.map((c) => t.chOrders[c.id]) },
          prev: b ? { net: CH.map((c) => b.chNet[c.id]), orders: CH.map((c) => b.chOrders[c.id]) } : null,
        },
        firstCol: "Order type",
        columns: [
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "dOrders", label: "Orders vs before", fmt: "pct", delta: "orders", optional: true },
          { key: "avg", label: "Avg bill", fmt: "money" },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { orders: t.orders, avg: div(t.net, t.orders), net: t.net }, prev: b ? { orders: b.orders, net: b.net } : null },
        note: "Foodpanda sales are shown before Foodpanda takes its commission.",
      };
    },
  },
  {
    id: "branch-terminal",
    title: "Branch, counter & terminal",
    category: "sales",
    description: "Sales for every branch, counter and till or tablet that rang them up.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const of = (tt: Totals, term: (typeof TERMINALS)[number]) => {
        let net = 0, orders = 0;
        for (const [ch, share] of Object.entries(term.takes) as [Channel, number][]) {
          net += tt.branch[term.branch].chNet[ch] * share;
          orders += tt.branch[term.branch].chOrders[ch] * share;
        }
        return { net, orders };
      };
      const terms = TERMINALS.filter((x) => ctx.filter.branches.includes(x.branch));
      const rows: Row[] = terms.map((term) => {
        const c = of(t, term), p = b ? of(b, term) : null;
        return { id: term.id, label: term.label, sub: `${BRANCH_META[term.branch].name} · ${term.counter}`, cells: { branch: BRANCH_META[term.branch].name, counter: term.counter, orders: c.orders, avg: div(c.net, c.orders), net: c.net }, prev: p ? { net: p.net, orders: p.orders } : null };
      });
      const br = ctx.filter.branches.map((k) => ({ k, net: t.branch[k].net }));
      const topB = [...br].sort((a, z) => z.net - a.net)[0];
      const topT = [...rows].sort((a, z) => Number(z.cells.net) - Number(a.cells.net))[0];
      const floor = sumBy(rows.filter((r) => r.cells.counter === "Floor"), (r) => Number(r.cells.net));
      return {
        kpis: [
          { id: "net", label: ctx.filter.branches.length > 1 ? "All branches" : BRANCH_META[ctx.filter.branches[0]].name, value: t.net, prev: b?.net, fmt: "money" },
          { id: "topb", label: "Top branch", value: topB?.net ?? 0, fmt: "money", good: "none", sub: topB ? `${BRANCH_META[topB.k].name} · ${(div(topB.net, t.net) * 100).toFixed(0)}% of sales` : "—" },
          { id: "topt", label: "Busiest till", value: Number(topT?.cells.net ?? 0), fmt: "money", good: "none", sub: topT ? `${topT.label} · ${topT.sub}` : "—" },
          { id: "floor", label: "Rung up on the floor", value: div(floor, t.net) * 100, fmt: "pct", good: "none", sub: "waiter tablets, not the counter" },
        ],
        chart: {
          labels: rows.map((r) => `${String(r.cells.branch).split(" ")[0]} ${r.label.split(" · ")[0]}`),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
          ],
          cur: { net: rows.map((r) => Number(r.cells.net)), orders: rows.map((r) => Number(r.cells.orders)) },
          prev: b ? { net: rows.map((r) => r.prev?.net ?? 0), orders: rows.map((r) => r.prev?.orders ?? 0) } : null,
        },
        firstCol: "Terminal",
        columns: [
          { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
          { key: "counter", label: "Counter", fmt: "text", left: true },
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "avg", label: "Avg bill", fmt: "money", optional: true },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { branch: "", counter: "", orders: t.orders, avg: div(t.net, t.orders), net: t.net }, prev: b ? { net: b.net, orders: b.orders } : null },
        note: "Each bill counts for the till or tablet that closed it. Foodpanda orders arrive on the branch's Foodpanda tablet.",
      };
    },
  },
];

