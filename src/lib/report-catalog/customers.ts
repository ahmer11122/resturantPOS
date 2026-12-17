import { CUSTOMER_BY_ID, CUSTOMERS, maskPhone } from "../customers-data";
import { BRANCH_META, keyOf, type Totals } from "../reports-data";
import { getSettings } from "../settings";
import { channelLabel, D, div, methodLabel, newestFirst, rs, sumBy, when, type ReportDef, type Row, type Tone } from "../report-core";
import { daysSince, each } from "./util";

function byCustomer(t: Totals | null) {
  const m = new Map<number, { id: number; orders: number; spend: number; last: string; channels: Set<string>; branches: Set<string> }>();
  for (const o of each(t, (d) => d.ops.customers)) {
    const cur = m.get(o.cust) ?? { id: o.cust, orders: 0, spend: 0, last: o.day, channels: new Set<string>(), branches: new Set<string>() };
    cur.orders++;
    cur.spend += o.amount;
    if (o.day > cur.last) cur.last = o.day;
    cur.channels.add(channelLabel(o.channel));
    cur.branches.add(BRANCH_META[o.branch].name);
    m.set(o.cust, cur);
  }
  return m;
}

const loyaltyRate = () => {
  try {
    return getSettings().loyaltyRate || 1;
  } catch {
    return 1;
  }
};

export const CUSTOMERS_REPORTS: ReportDef[] = [
  {
    id: "top-customers",
    title: "Top & repeat customers",
    category: "customers",
    isNew: true,
    description: "Your best guests by spend, how often they come back and when they last ordered.",
    build(ctx) {
      const today = keyOf(ctx.now);
      const cur = byCustomer(ctx.cur), pre = ctx.before ? byCustomer(ctx.before) : null;
      const list = [...cur.values()].sort((a, z) => z.spend - a.spend);
      const repeat = list.filter((c) => c.orders >= 2);
      const rows: Row[] = list.slice(0, 150).map((c) => {
        const who = CUSTOMER_BY_ID.get(c.id)!;
        const since = daysSince(c.last, today);
        return { id: String(c.id), label: who.name, sub: `${maskPhone(who.phone)} · ${who.area}`, cells: { orders: c.orders, spend: c.spend, avg: div(c.spend, c.orders), last: since === 0 ? "Today" : `${since} days ago`, how: [...c.channels].join(", "), type: c.orders >= 4 ? "Regular" : c.orders >= 2 ? "Repeat" : "New" }, prev: pre ? { spend: pre.get(c.id)?.spend ?? 0 } : null, tones: { type: (c.orders >= 4 ? "good" : c.orders >= 2 ? "info" : "warn") as Tone } };
      });
      const spend = sumBy(list, (c) => c.spend);
      const pSpend = pre ? sumBy([...pre.values()], (c) => c.spend) : null;
      const top = list[0];
      const top10 = rows.slice(0, 10);
      return {
        kpis: [
          { id: "n", label: "Known customers", value: list.length, prev: pre?.size ?? null, fmt: "count", sub: `${rs(spend)} spent` },
          { id: "repeat", label: "Came back", value: div(repeat.length, list.length) * 100, prev: pre ? div([...pre.values()].filter((c) => c.orders >= 2).length, pre.size) * 100 : null, fmt: "pct", sub: `${repeat.length} ordered twice or more` },
          { id: "avg", label: "Spend per customer", value: div(spend, list.length), prev: pre && pSpend !== null ? div(pSpend, pre.size) : null, fmt: "money" },
          { id: "top", label: "Top customer", value: top?.spend ?? 0, fmt: "money", good: "none", sub: top ? `${CUSTOMER_BY_ID.get(top.id)!.name} · ${top.orders} orders` : "—" },
        ],
        chart: {
          labels: top10.map((r) => r.label.split(" (")[0]),
          metrics: [
            { key: "spend", label: "Spend", fmt: "money" },
            { key: "orders", label: "Orders", fmt: "count" },
          ],
          cur: { spend: top10.map((r) => Number(r.cells.spend)), orders: top10.map((r) => Number(r.cells.orders)) },
          prev: pre ? { spend: top10.map((r) => r.prev?.spend ?? 0), orders: top10.map(() => 0) } : null,
          best: 0,
        },
        firstCol: "Customer",
        columns: [
          { key: "orders", label: "Orders", fmt: "count" },
          { key: "spend", label: "Spend", fmt: "money", strong: true },
          { key: "avg", label: "Avg bill", fmt: "money", optional: true },
          { key: "last", label: "Last order", fmt: "text", optional: true },
          { key: "how", label: "Orders by", fmt: "text", left: true, optional: true },
          { key: "type", label: "Type", fmt: "text" },
          { key: "dSpend", label: "vs before", fmt: "pct", delta: "spend" },
        ],
        rows,
        total: { id: "total", label: `${list.length} customers`, cells: { orders: sumBy(list, (c) => c.orders), spend, avg: div(spend, sumBy(list, (c) => c.orders)), last: "", how: "", type: "" } },
        note: "Customers are matched by phone number. Foodpanda customers stay with Foodpanda and are not included.",
      };
    },
  },
  {
    id: "customer-history",
    title: "Customer order history",
    category: "customers",
    isNew: true,
    description: "Every order from a known customer: when, where, what type, how they paid and how much.",
    build(ctx) {
      const list = each(ctx.cur, (d) => d.ops.customers).sort(newestFirst);
      const spend = sumBy(list, (o) => o.amount);
      const custs = new Set(list.map((o) => o.cust));
      return {
        kpis: [
          { id: "orders", label: "Orders", value: list.length, prev: ctx.before ? each(ctx.before, (d) => d.ops.customers).length : null, fmt: "count" },
          { id: "customers", label: "Customers", value: custs.size, fmt: "count", good: "none" },
          { id: "spend", label: "Spent", value: spend, fmt: "money", good: "none" },
          { id: "avg", label: "Avg bill", value: div(spend, list.length), fmt: "money", good: "none" },
        ],
        firstCol: "When",
        columns: [
          { key: "what", label: "Customer", fmt: "text", left: true },
          { key: "phone", label: "Phone", fmt: "text", left: true, optional: true },
          { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
          { key: "type", label: "Order type", fmt: "text", left: true },
          { key: "bill", label: "Bill", fmt: "text", left: true, optional: true },
          { key: "method", label: "Paid by", fmt: "text", left: true, optional: true },
          { key: "amount", label: "Amount", fmt: "money", strong: true },
        ],
        rows: list.map((o) => {
          const c = CUSTOMER_BY_ID.get(o.cust)!;
          return { id: o.id, ...when(o.day, o.at), cells: { what: c.name, phone: maskPhone(c.phone), branch: BRANCH_META[o.branch].name, type: channelLabel(o.channel), bill: `#${o.bill}`, method: methodLabel(o.method), amount: o.amount }, tones: { method: (o.method === "Credit" ? "warn" : "info") as Tone } };
        }),
        total: list.length ? { id: "total", label: `${list.length} orders`, cells: { what: "", phone: "", branch: "", type: "", bill: "", method: "", amount: spend } } : undefined,
        note: "Search the table or pick dates to see one customer's history. Phone numbers are masked.",
      };
    },
  },
  {
    id: "loyalty-credit",
    title: "Loyalty points & credit balance",
    category: "customers",
    isNew: true,
    description: "Points each customer earned and used, and what account customers owe against their credit limit.",
    build(ctx) {
      const today = keyOf(ctx.now);
      const rate = loyaltyRate();
      const orders = each(ctx.cur, (d) => d.ops.customers);
      const dues = each(ctx.cur, (d) => d.ops.dues).filter((u) => u.kind === "Credit");
      const ids = new Set([...orders.map((o) => o.cust), ...CUSTOMERS.filter((c) => c.creditLimit).map((c) => c.id)]);
      const rows: Row[] = [...ids]
        .map((id) => {
          const c = CUSTOMER_BY_ID.get(id)!;
          const mine = orders.filter((o) => o.cust === id);
          const earned = sumBy(mine, (o) => Math.floor(o.amount / 100) * rate);
          const used = sumBy(mine, (o) => o.redeemed);
          const owed = c.openingCredit + sumBy(dues.filter((u) => u.customer === id && u.settledOn > today), (u) => u.total);
          const usedPct = c.creditLimit ? div(owed, c.creditLimit) * 100 : 0;
          return {
            id: String(id),
            label: c.name,
            sub: `${maskPhone(c.phone)} · member since ${D(c.since, { month: "short", year: "numeric" })}`,
            cells: { earned, used, points: c.openingPoints + earned - used, limit: c.creditLimit, owed, usedPct, status: c.creditLimit ? (usedPct >= 100 ? "Over limit" : usedPct >= 80 ? "Near limit" : "OK") : "No account" },
            tones: { status: (!c.creditLimit ? "info" : usedPct >= 100 ? "bad" : usedPct >= 80 ? "warn" : "good") as Tone },
          };
        })
        .sort((a, z) => Number(z.cells.owed) - Number(a.cells.owed) || Number(z.cells.points) - Number(a.cells.points));
      const credit = rows.filter((r) => Number(r.cells.limit) > 0);
      return {
        kpis: [
          { id: "earned", label: "Points earned", value: sumBy(rows, (r) => Number(r.cells.earned)), fmt: "count", good: "none", sub: `${rate} point per Rs 100` },
          { id: "used", label: "Points redeemed", value: sumBy(rows, (r) => Number(r.cells.used)), fmt: "count", good: "none", sub: `worth ${rs(sumBy(rows, (r) => Number(r.cells.used)))}` },
          { id: "owed", label: "Credit owed", value: sumBy(credit, (r) => Number(r.cells.owed)), fmt: "money", good: "none", sub: `${credit.length} account customers` },
          { id: "near", label: "Near or over limit", value: credit.filter((r) => Number(r.cells.usedPct) >= 80).length, fmt: "count", good: "none", sub: "80% of their limit or more" },
        ],
        firstCol: "Customer",
        columns: [
          { key: "earned", label: "Earned", fmt: "count", optional: true },
          { key: "used", label: "Redeemed", fmt: "count", optional: true },
          { key: "points", label: "Points balance", fmt: "count" },
          { key: "limit", label: "Credit limit", fmt: "money", muted: true, optional: true },
          { key: "owed", label: "Credit owed", fmt: "money", strong: true },
          { key: "usedPct", label: "Of limit", fmt: "pct", optional: true },
          { key: "status", label: "Account", fmt: "text" },
        ],
        rows,
        total: { id: "total", label: `${rows.length} customers`, cells: { earned: sumBy(rows, (r) => Number(r.cells.earned)), used: sumBy(rows, (r) => Number(r.cells.used)), points: sumBy(rows, (r) => Number(r.cells.points)), limit: sumBy(credit, (r) => Number(r.cells.limit)), owed: sumBy(credit, (r) => Number(r.cells.owed)), usedPct: 0, status: "" } },
        note: "Points are earned on known-customer orders in these dates (rate set in Settings → Discounts). Credit owed is as of today.",
      };
    },
  },
];
