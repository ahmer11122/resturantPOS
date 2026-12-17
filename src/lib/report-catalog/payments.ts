import { CUSTOMER_BY_ID } from "../customers-data";
import { SHIFTS } from "../reports-ops";
import { addDays, BRANCH_META, collect, keyOf, METHODS, OPEN_HOUR, type Totals } from "../reports-data";
import { channelLabel, clock, D, DATE_GROUPS, div, newestFirst, overTime, periodName, rs, sumBy, when, type Fmt, type ReportDef, type Row, type Tone } from "../report-core";
import { expensesOf, profitAndLoss } from "./finance";
import { daysSince, each } from "./util";

const shiftLabel = (id: string) => SHIFTS.find((s) => s.id === id)?.label ?? id;

const spent = (t: Totals) => sumBy(expensesOf(t), (e) => e.amount);

export const PAYMENTS: ReportDef[] = [
  {
    id: "payment-methods",
    title: "Payment methods: cash, card, wallet, credit",
    category: "payments",
    description: "Cash, card, JazzCash and Easypaisa wallets, customer credit and Foodpanda payouts: what came in through each.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const all = METHODS.reduce((a, m) => a + t.pay[m.id], 0);
      const ball = b ? METHODS.reduce((a, m) => a + b.pay[m.id], 0) : 0;
      const cnt = METHODS.reduce((a, m) => a + t.payCount[m.id], 0);
      const { chart } = overTime(ctx, (x) => ({ sales: sumBy(METHODS, (m) => x.pay[m.id]), orders: x.orders }), [
        { key: "sales", label: "Sales", fmt: "money" },
        { key: "orders", label: "Orders", fmt: "count" },
      ]);
      return {
        kpis: [
          { id: "all", label: "Total sales", value: all, prev: b ? ball : null, fmt: "money", metric: "sales" },
          { id: "profit", label: "Net profit", value: profitAndLoss(t).profit, prev: b ? profitAndLoss(b).profit : null, fmt: "money" },
          { id: "orders", label: "Total orders", value: t.orders, prev: b?.orders, fmt: "count", metric: "orders" },
          { id: "expense", label: "Total expense", value: spent(t), prev: b ? spent(b) : null, fmt: "money", good: "down" },
          { id: "credit", label: "Customer credit", value: t.pay.Credit, prev: b?.pay.Credit, fmt: "money", good: "none", sub: `${(div(t.pay.Credit, all) * 100).toFixed(1)}% on account · see Pending payments` },
        ],
        chart: { ...chart, title: "Sales overview" },
        topProducts: true,
        paymentMix: true,
        staffPanel: true,
        firstCol: "Method",
        columns: [
          { key: "count", label: "Payments", fmt: "count" },
          { key: "avg", label: "Avg payment", fmt: "money", optional: true },
          { key: "amount", label: "Amount", fmt: "money", strong: true },
          { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount" },
          { key: "share", label: "Share", fmt: "pct", share: "amount" },
        ],
        rows: METHODS.map((m) => ({
          id: m.id,
          label: m.label,
          dot: m.color,
          cells: { count: t.payCount[m.id], avg: div(t.pay[m.id], t.payCount[m.id]), amount: t.pay[m.id] },
          prev: b ? { amount: b.pay[m.id] } : null,
        })),
        total: { id: "total", label: "Total", cells: { count: cnt, avg: div(all, cnt), amount: all }, prev: b ? { amount: ball } : null },
        note: "Amounts include sales tax, service charge and tips. Customer credit is billed but collected later.",
      };
    },
  },
  {
    id: "shift-report",
    title: "Shift opening & closing",
    category: "payments",
    isNew: true,
    description: "Every shift: who opened and closed it, the float, takings by method, cash in and out, and the count.",
    build(ctx) {
      const today = keyOf(ctx.now);
      const list = each(ctx.cur, (d) => d.ops.shifts).sort((a, z) => newestFirst({ day: a.day, at: a.opened }, { day: z.day, at: z.opened }));
      const rows: Row[] = list.map((s) => {
        const over = s.counted === null ? 0 : s.counted - s.expected;
        return {
          id: `${s.day}-${s.branch}-${s.id}`,
          label: D(s.day, { day: "numeric", month: "short" }),
          sub: `${shiftLabel(s.id)} · ${BRANCH_META[s.branch].name}`,
          cells: { opened: `${clock(s.opened)} · ${s.openedBy}`, closed: s.closed === null ? "Still open" : `${clock(s.closed)} · ${s.closedBy}`, float: s.float, orders: s.orders, net: s.net, cash: s.cash, card: s.card, wallet: s.wallet, moves: s.cashIn - s.cashOut, expected: s.expected, counted: s.counted ?? s.expected, over },
          tones: { closed: (s.closed === null ? "info" : "good") as Tone, over: (s.counted === null ? "info" : over < 0 ? "bad" : over > 0 ? "warn" : "good") as Tone },
        };
      });
      const closed = list.filter((s) => s.counted !== null);
      const over = sumBy(closed, (s) => s.counted! - s.expected);
      const short = closed.filter((s) => s.counted! < s.expected).length;
      const open = list.filter((s) => s.closed === null && s.day >= addDays(today, -1)).length;
      return {
        kpis: [
          { id: "shifts", label: "Shifts", value: list.length, fmt: "count", good: "none", sub: open ? `${open} open right now` : "all closed" },
          { id: "net", label: "Shift takings", value: sumBy(list, (s) => s.net), prev: ctx.before ? ctx.before.net : null, fmt: "money" },
          { id: "over", label: "Over / short", value: over, fmt: "money", good: "none", sub: over === 0 ? "every drawer balanced" : over < 0 ? "cash missing across shifts" : "extra cash across shifts" },
          { id: "short", label: "Shifts short", value: short, fmt: "count", good: "none", sub: `of ${closed.length} closed shifts` },
        ],
        firstCol: "Day",
        columns: [
          { key: "opened", label: "Opened", fmt: "text", left: true },
          { key: "closed", label: "Closed", fmt: "text", left: true },
          { key: "float", label: "Float", fmt: "money", muted: true, optional: true },
          { key: "orders", label: "Orders", fmt: "count", optional: true },
          { key: "net", label: "Sales", fmt: "money", strong: true },
          { key: "cash", label: "Cash", fmt: "money", optional: true },
          { key: "card", label: "Card", fmt: "money", optional: true },
          { key: "wallet", label: "Wallet", fmt: "money", optional: true },
          { key: "moves", label: "Cash in − out", fmt: "money", optional: true },
          { key: "expected", label: "Expected", fmt: "money", optional: true },
          { key: "counted", label: "Counted", fmt: "money", optional: true },
          { key: "over", label: "Over / short", fmt: "money" },
        ],
        rows,
        total: { id: "total", label: `${list.length} shifts`, cells: { opened: "", closed: "", float: sumBy(list, (s) => s.float), orders: sumBy(list, (s) => s.orders), net: sumBy(list, (s) => s.net), cash: sumBy(list, (s) => s.cash), card: sumBy(list, (s) => s.card), wallet: sumBy(list, (s) => s.wallet), moves: sumBy(list, (s) => s.cashIn - s.cashOut), expected: sumBy(list, (s) => s.expected), counted: sumBy(list, (s) => s.counted ?? s.expected), over }, tones: { over: over < 0 ? "bad" : "good" } },
        note: "Expected = float + cash takings + cash in − cash out. The cashier counts the drawer when the shift closes; an open shift has no count yet.",
      };
    },
  },
  {
    id: "x-report",
    title: "X-Report (during the shift)",
    category: "payments",
    isNew: true,
    description: "The shift open right now: takings so far by method and what should be in the drawer. Does not close anything.",
    build(ctx) {
      // the business day that is trading now (after midnight that is still yesterday's)
      const hr = ctx.now.getHours();
      const day = hr < OPEN_HOUR ? addDays(keyOf(ctx.now), -1) : keyOf(ctx.now);
      const days = collect({ from: day, to: day }, ctx.filter, ctx.now);
      const lines = days.map((d) => {
        const s = d.ops.shifts.find((x) => x.closed === null) ?? d.ops.shifts.at(-1);
        const f = s && d.net ? s.net / d.net : 0;
        return { d, s, f };
      });
      const L = (label: string, v: (x: (typeof lines)[number]) => number, opts: Partial<Row> = {}): Row => {
        const cells: Record<string, number | string> = {};
        let sum = 0;
        for (const x of lines) {
          const n = x.s ? v(x) : 0;
          cells[x.d.branch] = n;
          sum += n;
        }
        cells.all = sum;
        return { id: label, label, cells, ...opts };
      };
      const rows: Row[] = [
        L("Gross sales", (x) => (x.d.net + x.d.discounts + x.d.comps + x.d.refunds) * x.f, { sub: "before discounts" }),
        L("Discounts & comps", (x) => -(x.d.discounts + x.d.comps) * x.f),
        L("Refunds", (x) => -x.d.refunds * x.f),
        L("Net sales", (x) => x.s!.net, { best: true }),
        L("Sales tax", (x) => x.d.tax * x.f),
        L("Service charge", (x) => x.d.service * x.f),
        ...METHODS.map((m) => L(m.label, (x) => (m.id === "Cash" ? x.s!.cash : m.id === "Card" ? x.s!.card : m.id === "Credit" ? x.s!.credit : x.d.pay[m.id] * x.f), { sub: "collected", dot: m.color })),
        L("Opening float", (x) => x.s!.float, { sub: "drawer" }),
        L("Cash in", (x) => x.s!.cashIn, { sub: "drawer" }),
        L("Cash out", (x) => -x.s!.cashOut, { sub: "drawer" }),
        L("Expected in drawer", (x) => x.s!.expected, { sub: "float + cash + in − out", best: true }),
      ];
      const net = sumBy(lines, (x) => x.s?.net ?? 0);
      const orders = sumBy(lines, (x) => x.s?.orders ?? 0);
      const open = lines.filter((x) => x.s && x.s.closed === null);
      const first = lines.find((x) => x.s)?.s;
      return {
        kpis: [
          { id: "net", label: "Sales so far", value: net, fmt: "money", good: "none", sub: first ? `${SHIFTS.find((z) => z.id === first.id)!.label} · opened ${clock(first.opened)}` : "no shift today" },
          { id: "orders", label: "Orders", value: orders, fmt: "count", good: "none" },
          { id: "avg", label: "Avg bill", value: div(net, orders), fmt: "money", good: "none" },
          { id: "drawer", label: "Cash expected in drawer", value: sumBy(lines, (x) => x.s?.expected ?? 0), fmt: "money", good: "none", sub: open.length ? `${open.length} shift${open.length > 1 ? "s" : ""} still open` : "shift already closed" },
        ],
        firstCol: "Line",
        columns: [
          ...lines.map((x) => ({ key: x.d.branch, label: BRANCH_META[x.d.branch].name, fmt: "money" as Fmt, optional: lines.length > 2 })),
          ...(lines.length > 1 ? [{ key: "all", label: "All branches", fmt: "money" as Fmt, strong: true }] : []),
        ],
        rows,
        note: `Printed ${clock(hr * 60 + ctx.now.getMinutes())} for the business day of ${D(day, { day: "numeric", month: "short" })}. An X-report reads the open shift; it does not close it or reset totals. The date picker does not apply to it.`,
      };
    },
  },
  {
    id: "z-report",
    title: "Z-Report (day end)",
    category: "payments",
    description: "Each day's takings from net sales to total collected, with the cash count at close.",
    groups: DATE_GROUPS,
    build(ctx) {
      const today = keyOf(ctx.now);
      const m = (t: Totals) => {
        const collected = t.net + t.tax + t.service + t.tips;
        return { net: t.net, tax: t.tax, service: t.service, tips: t.tips, collected, expected: t.cashExpected, counted: t.cashCounted, over: t.cashCounted - t.cashExpected };
      };
      const { parts } = overTime(ctx, m, []);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      const rows: Row[] = parts.map((x, i) => {
        const open = x.range && x.range.to >= today;
        return {
          id: `${i}`,
          label: x.label,
          sub: open && ctx.groupBy === "day" ? "Still open" : x.sub,
          cells: x.cur,
          prev: x.prev,
          drill: x.drill,
          tones: { over: open && ctx.groupBy === "day" ? "info" : x.cur.over < 0 ? "bad" : x.cur.over > 0 ? "warn" : "good" },
        };
      });
      const short = ctx.groupBy === "day" ? rows.filter((r) => (r.cells.over as number) < 0).length : 0;
      return {
        kpis: [
          { id: "collected", label: "Total collected", value: c.collected, prev: p?.collected, fmt: "money", metric: "collected" },
          { id: "expected", label: "Cash expected", value: c.expected, prev: p?.expected, fmt: "money" },
          { id: "over", label: "Over / short", value: c.over, fmt: "money", good: "none", sub: c.over === 0 ? "Every drawer balanced" : c.over < 0 ? "Cash missing at close" : "Extra cash at close" },
          { id: "short", label: "Days short", value: short, fmt: "count", good: "none", sub: ctx.groupBy === "day" ? `of ${rows.length} day closes` : "group by day to count" },
        ],
        chart: {
          labels: parts.map((x) => x.label),
          subs: parts.map((x) => x.sub ?? ""),
          metrics: [
            { key: "collected", label: "Total collected", fmt: "money" },
            { key: "net", label: "Net sales", fmt: "money" },
          ],
          cur: { collected: parts.map((x) => x.cur.collected), net: parts.map((x) => x.cur.net) },
          prev: ctx.before ? { collected: parts.map((x) => x.prev?.collected ?? 0), net: parts.map((x) => x.prev?.net ?? 0) } : null,
        },
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "net", label: "Net sales", fmt: "money" },
          { key: "tax", label: "Sales tax", fmt: "money", optional: true },
          { key: "service", label: "Service", fmt: "money", optional: true },
          { key: "tips", label: "Tips", fmt: "money", optional: true },
          { key: "collected", label: "Collected", fmt: "money", strong: true },
          { key: "expected", label: "Cash expected", fmt: "money", muted: true, optional: true },
          { key: "counted", label: "Cash counted", fmt: "money", optional: true },
          { key: "over", label: "Over / short", fmt: "money" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: c, prev: p, tones: { over: c.over < 0 ? "bad" : "good" } },
        note: "Collected = net sales + sales tax + service charge + tips. Cash expected includes cash in and out of the drawer; the count is entered at day close."
      };
    },
  },
  {
    id: "cash-drawer",
    title: "Cash drawer: in, out, short & excess",
    category: "payments",
    isNew: true,
    description: "Every pay-in, pay-out and no-sale opening of the cash drawer, and how each shift's count came out.",
    build(ctx) {
      const moves = each(ctx.cur, (d) => d.ops.cash).sort(newestFirst);
      const pm = each(ctx.before, (d) => d.ops.cash);
      const shifts = each(ctx.cur, (d) => d.ops.shifts).filter((s) => s.counted !== null);
      const cin = sumBy(moves.filter((m) => m.kind === "Cash in"), (m) => m.amount);
      const cout = sumBy(moves.filter((m) => m.kind === "Cash out"), (m) => m.amount);
      const over = sumBy(shifts, (s) => s.counted! - s.expected);
      const excess = sumBy(shifts.filter((s) => s.counted! > s.expected), (s) => s.counted! - s.expected);
      const tone: Record<string, Tone> = { "Cash in": "good", "Cash out": "warn", "No sale": "info" };
      return {
        kpis: [
          { id: "in", label: "Cash in", value: cin, prev: ctx.before ? sumBy(pm.filter((m) => m.kind === "Cash in"), (m) => m.amount) : null, fmt: "money", good: "none", sub: `${moves.filter((m) => m.kind === "Cash in").length} entries` },
          { id: "out", label: "Cash out", value: cout, prev: ctx.before ? sumBy(pm.filter((m) => m.kind === "Cash out"), (m) => m.amount) : null, fmt: "money", good: "down", sub: `${moves.filter((m) => m.kind === "Cash out").length} entries` },
          { id: "short", label: "Short / excess", value: over, fmt: "money", good: "none", sub: `short ${rs(excess - over)} · excess ${rs(excess)}` },
          { id: "nosale", label: "No-sale openings", value: moves.filter((m) => m.kind === "No sale").length, prev: ctx.before ? pm.filter((m) => m.kind === "No sale").length : null, fmt: "count", good: "down", sub: "drawer opened without a bill" },
        ],
        firstCol: "When",
        columns: [
          { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
          { key: "kind", label: "Type", fmt: "text", left: true },
          { key: "what", label: "Reason", fmt: "text", left: true },
          { key: "shift", label: "Shift", fmt: "text", left: true, optional: true },
          { key: "by", label: "By", fmt: "text", left: true },
          { key: "amount", label: "Amount", fmt: "money", strong: true },
        ],
        rows: moves.map((m) => ({ id: m.id, ...when(m.day, m.at), cells: { branch: BRANCH_META[m.branch].name, kind: m.kind, what: m.reason, shift: shiftLabel(m.shift), by: m.by, amount: m.kind === "Cash out" ? -m.amount : m.amount }, tones: { kind: tone[m.kind] } })),
        total: moves.length ? { id: "total", label: `${moves.length} entries`, cells: { branch: "", kind: "", what: "", shift: "", by: "", amount: cin - cout } } : undefined,
        note: "Cash out is shown as a minus. Short / excess adds up the count at every closed shift: counted − expected.",
      };
    },
  },
  {
    id: "pending-payments",
    title: "Pending & partial payments",
    category: "payments",
    isNew: true,
    description: "Bills on customer credit and bills paid in part: what is still owed, by whom and for how long.",
    build(ctx) {
      const today = keyOf(ctx.now);
      const dues = each(ctx.cur, (d) => d.ops.dues).map((u) => {
        const paid = u.settledOn <= today;
        const balance = paid ? 0 : u.total - u.paidNow;
        return { ...u, balance, status: paid ? "Paid" : u.paidNow ? "Partly paid" : "Pending", age: daysSince(u.day, today) };
      });
      dues.sort((a, z) => (z.balance > 0 ? 1 : 0) - (a.balance > 0 ? 1 : 0) || z.age - a.age);
      const open = dues.filter((u) => u.balance > 0);
      const owed = sumBy(open, (u) => u.balance);
      const tone: Record<string, Tone> = { Paid: "good", "Partly paid": "warn", Pending: "bad" };
      return {
        kpis: [
          { id: "owed", label: "Still owed", value: owed, fmt: "money", good: "none", sub: `${open.length} unpaid bills` },
          { id: "credit", label: "On customer credit", value: sumBy(open.filter((u) => u.kind === "Credit"), (u) => u.balance), fmt: "money", good: "none", sub: `${open.filter((u) => u.kind === "Credit").length} bills on account` },
          { id: "partial", label: "Partly paid", value: sumBy(open.filter((u) => u.kind === "Partial"), (u) => u.balance), fmt: "money", good: "none", sub: `${open.filter((u) => u.kind === "Partial").length} bills with a balance` },
          { id: "oldest", label: "Oldest unpaid", value: open.length ? Math.max(...open.map((u) => u.age)) : 0, fmt: "count", good: "none", sub: "days since the bill" },
        ],
        firstCol: "When",
        columns: [
          { key: "what", label: "Customer", fmt: "text", left: true },
          { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
          { key: "kind", label: "Type", fmt: "text", left: true, optional: true },
          { key: "bill", label: "Bill", fmt: "text", left: true, optional: true },
          { key: "total", label: "Bill total", fmt: "money", optional: true },
          { key: "paid", label: "Paid", fmt: "money", muted: true },
          { key: "balance", label: "Balance", fmt: "money", strong: true },
          { key: "status", label: "Status", fmt: "text" },
          { key: "age", label: "Days", fmt: "count", optional: true },
        ],
        rows: dues.map((u) => ({
          id: u.id,
          ...when(u.day, u.at),
          cells: { what: CUSTOMER_BY_ID.get(u.customer)?.name ?? "Walk-in", branch: BRANCH_META[u.branch].name, kind: u.kind === "Credit" ? `Credit · ${channelLabel(u.channel)}` : "Partial payment", bill: `#${u.bill}`, total: u.total, paid: u.total - u.balance, balance: u.balance, status: u.status, age: u.age },
          tones: { status: tone[u.status] },
        })),
        total: dues.length ? { id: "total", label: `${dues.length} bills`, cells: { what: "", branch: "", kind: "", bill: "", total: sumBy(dues, (u) => u.total), paid: sumBy(dues, (u) => u.total - u.balance), balance: owed, status: "", age: 0 } } : undefined,
        note: "Status is as of today. Credit bills are settled by the customer later; partial bills are closed when the rest is paid.",
      };
    },
  },
];

