import { BRANCH_META, BRANCH_KEYS, METHODS, type BranchKey, type Totals } from "../reports-data";
import { getSettings, TAX_AUTHORITIES } from "../settings";
import { dice } from "../seeded";
import { BOXES_PER_ORDER, ING_BY_ID } from "../inventory-data";
import { DATE_GROUPS, div, overTime, periodName, sumBy, type Kpi, type ReportDef, type Row, type Tone } from "../report-core";
import { each } from "./util";

const RENT: Record<BranchKey, number> = { gulberg: 450000, dha: 380000, johar: 220000 };

/** Where the money went, from the same days as the sales: purchases, payroll, rent and running costs. */
export function expensesOf(t: Totals) {
  const buys = each(t, (d) => d.ops.purchases);
  const bought = (ids: string[]) => sumBy(buys.filter((p) => ids.includes(p.supplier)), (p) => p.amount);
  const branchDays = new Map<BranchKey, number>();
  const seen = new Set<string>();
  for (const d of t.list)
    if (!seen.has(d.key + d.branch)) {
      seen.add(d.key + d.branch);
      branchDays.set(d.branch, (branchDays.get(d.branch) ?? 0) + 1);
    }
  const rent = sumBy(BRANCH_KEYS, (b) => ((branchDays.get(b) ?? 0) * RENT[b] * 12) / 365);
  const jitter = (k: string) => dice(`exp:${t.list[0]?.key ?? ""}:${t.days}:${k}`).between(0.9, 1.1);
  return [
    { id: "ing", label: "Ingredients", sub: "meat, sabzi, dairy, dry goods", amount: bought(["poultry", "meat", "sabzi", "dairy", "metro"]) },
    { id: "sal", label: "Salaries & wages", sub: "from timecards", amount: t.labourCost },
    { id: "rent", label: "Rent", sub: "per branch, by day", amount: rent },
    { id: "bev", label: "Beverages", sub: "soft drinks & water", amount: bought(["drinks"]) },
    { id: "del", label: "Foodpanda commission", sub: "25% of Foodpanda sales", amount: t.chNet.foodpanda * 0.25 },
    { id: "util", label: "Electricity & water", sub: "LESCO, WASA, internet", amount: t.net * 0.042 * jitter("util") },
    { id: "fuel", label: "Gas & fuel", sub: "LPG, Sui gas, rider fuel", amount: t.net * 0.026 * jitter("fuel") },
    { id: "pack", label: "Packaging", sub: "boxes, bags, foil", amount: bought(["pack"]) },
    { id: "mkt", label: "Marketing", sub: "ads, printing", amount: t.net * 0.011 * jitter("mkt") },
    { id: "rep", label: "Repairs & cleaning", sub: "kitchen, AC, supplies", amount: t.net * 0.009 * jitter("rep") },
    { id: "oth", label: "Other", sub: "transport, bank charges", amount: t.net * 0.005 * jitter("oth") },
  ];
}

/** Revenue down to net profit for a set of days. */
export function profitAndLoss(t: Totals) {
  const exp = expensesOf(t);
  const amt = (id: string) => exp.find((e) => e.id === id)!.amount;
  /* packaging is bought every two weeks: charge what the packed orders used, not the delivery */
  const packUsed = (t.chOrders.takeaway + t.chOrders.delivery + t.chOrders.foodpanda) * BOXES_PER_ORDER * (ING_BY_ID.get("boxes")?.cost ?? 0);
  const cogs = sumBy([...t.items.values()], (x) => x.cost) + packUsed;
  const revenue = t.net + t.service;
  const opex = sumBy(exp.filter((e) => !["ing", "bev", "pack"].includes(e.id)), (e) => e.amount);
  return { revenue, net: t.net, service: t.service, cogs, gross: revenue - cogs, sal: amt("sal"), rent: amt("rent"), util: amt("util") + amt("fuel"), del: amt("del"), mkt: amt("mkt"), other: amt("rep") + amt("oth"), opex, profit: revenue - cogs - opex };
}

const authorityName = () => {
  try {
    const s = getSettings();
    return TAX_AUTHORITIES.find((a) => a.id === s.authority)?.name ?? s.authority;
  } catch {
    return "Punjab Revenue Authority (PRA)";
  }
};

export const FINANCE: ReportDef[] = [
  {
    id: "tax-summary",
    title: "Tax summary (FBR / PRA)",
    category: "finance",
    description: "Sales tax by configured cash/credit and card/wallet rates, by period, ready for filing.",
    groups: DATE_GROUPS,
    build(ctx) {
      const st = getSettings();
      const highRate = st.taxCash / 100;
      const highPct = `${st.taxCash}%`;
      const lowPct = `${st.taxCard}%`;
      const m = (t: Totals) => {
        const taxable = sumBy(METHODS, (x) => t.taxable[x.id]);
        const high = (t.taxable.Cash + t.taxable.Credit) * highRate;
        return { taxable, high, low: t.tax - high, tax: t.tax, invoices: t.orders };
      };
      const { parts, chart } = overTime(ctx, m, [
        { key: "tax", label: "Sales tax", fmt: "money" },
        { key: "taxable", label: "Taxable sales", fmt: "money" },
      ]);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      return {
        kpis: [
          { id: "tax", label: "Sales tax payable", value: c.tax, prev: p?.tax, fmt: "money", good: "none", metric: "tax" },
          { id: "high", label: `On cash & credit · ${highPct}`, value: c.high, prev: p?.high, fmt: "money", good: "none" },
          { id: "low", label: `On card & wallet · ${lowPct}`, value: c.low, prev: p?.low, fmt: "money", good: "none" },
          { id: "inv", label: "Invoices reported", value: c.invoices, fmt: "count", good: "none", sub: "every bill synced, none pending" },
          { id: "taxable", label: "Taxable sales", value: c.taxable, prev: p?.taxable, fmt: "money", metric: "taxable" },
        ],
        chart,
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "invoices", label: "Invoices", fmt: "count", optional: true },
          { key: "taxable", label: "Taxable sales", fmt: "money" },
          { key: "high", label: `Tax at ${highPct}`, fmt: "money", optional: true },
          { key: "low", label: `Tax at ${lowPct}`, fmt: "money", optional: true },
          { key: "tax", label: "Total tax", fmt: "money", strong: true },
          { key: "dTax", label: "vs before", fmt: "pct", delta: "tax" },
        ],
        rows: parts.map((x, i) => ({ id: `${i}`, label: x.label, sub: x.sub, cells: x.cur, prev: x.prev, drill: x.drill })),
        total: { id: "total", label: "Total", cells: c, prev: p },
        note: `Filed with ${authorityName()} (Settings → Tax). Restaurant services in Punjab pay PRA; FBR's NTN and invoice numbers print on every bill. File by the 15th of the next month.`,
      };
    },
  },
  {
    id: "expenses",
    title: "Expense report",
    category: "finance",
    isNew: true,
    description: "What the branches spent, by category: ingredients, salaries, rent, utilities and the rest.",
    build(ctx) {
      const cur = expensesOf(ctx.cur), pre = ctx.before ? expensesOf(ctx.before) : null;
      const tot = sumBy(cur, (e) => e.amount), ptot = pre ? sumBy(pre, (e) => e.amount) : null;
      const rows: Row[] = [...cur].sort((a, z) => z.amount - a.amount).map((e) => ({ id: e.id, label: e.label, sub: e.sub, cells: { amount: e.amount, pct: div(e.amount, ctx.cur.net) * 100, perDay: div(e.amount, ctx.cur.days) }, prev: pre ? { amount: pre.find((x) => x.id === e.id)?.amount ?? 0 } : null }));
      return {
        kpis: [
          { id: "tot", label: "Total expenses", value: tot, prev: ptot, fmt: "money", good: "down", metric: "amount" },
          { id: "pct", label: "Of net sales", value: div(tot, ctx.cur.net) * 100, prev: ptot !== null && ctx.before ? div(ptot, ctx.before.net) * 100 : null, fmt: "pct", good: "down" },
          { id: "day", label: "Per day", value: div(tot, ctx.cur.days), fmt: "money", good: "none" },
          { id: "top", label: "Biggest cost", value: Number(rows[0]?.cells.amount ?? 0), fmt: "money", good: "none", sub: rows[0]?.label ?? "—" },
        ],
        chart: {
          labels: rows.map((r) => r.label),
          metrics: [{ key: "amount", label: "Spent", fmt: "money" }],
          cur: { amount: rows.map((r) => Number(r.cells.amount)) },
          prev: pre ? { amount: rows.map((r) => r.prev?.amount ?? 0) } : null,
          best: 0,
        },
        firstCol: "Category",
        columns: [
          { key: "amount", label: "Spent", fmt: "money", strong: true },
          { key: "pct", label: "Of sales", fmt: "pct" },
          { key: "perDay", label: "Per day", fmt: "money", optional: true },
          { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount", deltaGood: "down" },
          { key: "share", label: "Share", fmt: "pct", share: "amount" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { amount: tot, pct: div(tot, ctx.cur.net) * 100, perDay: div(tot, ctx.cur.days) }, prev: ptot !== null ? { amount: ptot } : null },
        note: "Ingredients and drinks are purchases delivered in these dates; rent and salaries are spread over the days. Day-to-day spending entered on the Expenses screen is included under its category.",
      };
    },
  },
  {
    id: "pnl",
    title: "Profit & loss summary",
    category: "finance",
    isNew: true,
    description: "Revenue, food cost, gross profit, running costs and what is left as profit, against the period before.",
    build(ctx) {
      const c = profitAndLoss(ctx.cur), p = ctx.before ? profitAndLoss(ctx.before) : null;
      type K = keyof typeof c;
      const LINES: { k: K; label: string; sub?: string; sign: 1 | -1; strong?: boolean; tone?: Tone }[] = [
        { k: "net", label: "Net sales", sign: 1 },
        { k: "service", label: "Service charge", sign: 1 },
        { k: "revenue", label: "Total revenue", sign: 1, strong: true },
        { k: "cogs", label: "Food, drink & packaging cost", sub: "recipe cost of what was sold, plus boxes used", sign: -1 },
        { k: "gross", label: "Gross profit", sign: 1, strong: true, tone: "good" },
        { k: "sal", label: "Salaries & wages", sign: -1 },
        { k: "rent", label: "Rent", sign: -1 },
        { k: "util", label: "Utilities, gas & fuel", sign: -1 },
        { k: "del", label: "Foodpanda commission", sign: -1 },
        { k: "mkt", label: "Marketing", sign: -1 },
        { k: "other", label: "Repairs, cleaning & other", sign: -1 },
        { k: "opex", label: "Running costs", sign: -1, strong: true },
        { k: "profit", label: "Net profit", sub: "before income tax", sign: 1, strong: true, tone: c.profit >= 0 ? "good" : "bad" },
      ];
      const rows: Row[] = LINES.map((l) => ({ id: l.k, label: l.label, sub: l.sub, best: l.strong, subtotal: l.strong, cells: { amount: c[l.k] * l.sign, pct: div(c[l.k], c.revenue) * 100 * l.sign }, prev: p ? { amount: p[l.k] * l.sign } : null, tones: l.tone ? { amount: l.tone, pct: l.tone } : undefined }));
      const kpis: Kpi[] = [
        { id: "revenue", label: "Revenue", value: c.revenue, prev: p?.revenue, fmt: "money" },
        { id: "gross", label: "Gross profit", value: c.gross, prev: p?.gross, fmt: "money", sub: `${(div(c.gross, c.revenue) * 100).toFixed(1)}% margin` },
        { id: "opex", label: "Running costs", value: c.opex, prev: p?.opex, fmt: "money", good: "down", sub: `${(div(c.opex, c.revenue) * 100).toFixed(1)}% of revenue` },
        { id: "profit", label: "Net profit", value: c.profit, prev: p?.profit, fmt: "money", sub: `${(div(c.profit, c.revenue) * 100).toFixed(1)}% net margin` },
      ];
      return {
        kpis,
        chart: {
          labels: ["Revenue", "Food cost", "Gross profit", "Salaries", "Rent", "Other costs", "Net profit"],
          metrics: [{ key: "amount", label: "Rs", fmt: "money" }],
          cur: { amount: [c.revenue, c.cogs, c.gross, c.sal, c.rent, c.util + c.del + c.mkt + c.other, c.profit] },
          prev: p ? { amount: [p.revenue, p.cogs, p.gross, p.sal, p.rent, p.util + p.del + p.mkt + p.other, p.profit] } : null,
        },
        firstCol: "Line",
        columns: [
          { key: "amount", label: "Amount", fmt: "money", strong: true },
          { key: "pct", label: "% of revenue", fmt: "pct" },
          { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount" },
        ],
        rows,
        note: `${ctx.filter.branches.length === 3 ? "All branches" : ctx.filter.branches.map((b) => BRANCH_META[b].name).join(", ")}. Sales tax is collected for the government and is left out. Costs are shown as minus.`,
      };
    },
  },
];
