import { INGREDIENTS, ING_BY_ID, qtyText, SUPPLIERS, usageOf } from "../inventory-data";
import { addDays, BRANCH_META, collect, keyOf, total, type Totals } from "../reports-data";
import { dice } from "../seeded";
import { D, div, newestFirst, rs, sumBy, when, type ReportDef, type Row, type Tone } from "../report-core";
import { each } from "./util";

const packed = (t: Totals) => t.chOrders.takeaway + t.chOrders.delivery + t.chOrders.foodpanda;
const usage = (t: Totals) => usageOf([...t.items.entries()].map(([id, v]) => ({ id, qty: v.qty })), packed(t));

export const INVENTORY: ReportDef[] = [
  {
    id: "stock-levels",
    title: "Current stock & low stock alerts",
    category: "inventory",
    isNew: true,
    description: "What is on the shelf right now, how many days it lasts, and what needs ordering.",
    build(ctx) {
      // stock is a picture of now: daily use comes from the last 7 closed days
      const today = keyOf(ctx.now);
      const week = total(collect({ from: addDays(today, -7), to: addDays(today, -1) }, { ...ctx.filter, dayparts: [], channels: [] }, ctx.now));
      const perDay = usage(week);
      const days = Math.max(1, week.days);
      const rows: Row[] = INGREDIENTS.map((ing) => {
        const use = (perDay[ing.id] ?? 0) / days;
        const { between, chance } = dice(`stock:${today}:${ctx.filter.branches.join()}:${ing.id}`);
        const cover = chance(0.04) ? 0 : chance(0.16) ? between(0.2, 1.4) : between(1.6, ing.perishable ? 4 : 12);
        const onHand = ing.unit === "pcs" ? Math.round(use * cover) : Math.round(use * cover * 10) / 10;
        const reorder = use * 2, par = use * (ing.perishable ? 4 : 10);
        const status = onHand <= 0 ? "Out of stock" : onHand < reorder ? "Low" : onHand > par * 1.2 ? "Overstock" : "OK";
        const tone: Tone = status === "Out of stock" ? "bad" : status === "Low" ? "warn" : status === "Overstock" ? "info" : "good";
        return {
          id: ing.id,
          label: ing.name,
          sub: SUPPLIERS.find((s) => s.id === ing.supplier)!.name,
          cells: { onHand: qtyText(onHand, ing.unit), use: qtyText(use, ing.unit), days: div(onHand, use), reorder: qtyText(reorder, ing.unit), order: status === "Out of stock" || status === "Low" ? qtyText(Math.max(0, par - onHand), ing.unit) : "—", orderValue: status === "Out of stock" || status === "Low" ? Math.max(0, par - onHand) * ing.cost : 0, value: onHand * ing.cost, status },
          tones: { status: tone, days: tone },
        };
      }).sort((a, z) => Number(a.cells.days) - Number(z.cells.days));
      const low = rows.filter((r) => r.cells.status === "Low").length, out = rows.filter((r) => r.cells.status === "Out of stock").length;
      return {
        kpis: [
          { id: "value", label: "Stock value", value: sumBy(rows, (r) => Number(r.cells.value)), fmt: "money", good: "none", sub: `${rows.length} ingredients on hand` },
          { id: "low", label: "Low stock", value: low, fmt: "count", good: "none", sub: "below 2 days of use" },
          { id: "out", label: "Out of stock", value: out, fmt: "count", good: "none", sub: out ? rows.filter((r) => r.cells.status === "Out of stock").map((r) => r.label.split(" (")[0]).join(", ") : "nothing has run out" },
          { id: "order", label: "To reorder", value: sumBy(rows, (r) => Number(r.cells.orderValue)), fmt: "money", good: "none", sub: "to bring low items back to par" },
        ],
        chart: {
          labels: rows.slice(0, 12).map((r) => r.label.split(" (")[0]),
          metrics: [{ key: "days", label: "Days of stock left", fmt: "count" }],
          cur: { days: rows.slice(0, 12).map((r) => Number(r.cells.days)) },
          prev: null,
        },
        firstCol: "Ingredient",
        columns: [
          { key: "onHand", label: "On hand", fmt: "text" },
          { key: "use", label: "Use / day", fmt: "text", optional: true },
          { key: "days", label: "Days left", fmt: "count", strong: true },
          { key: "reorder", label: "Reorder at", fmt: "text", optional: true },
          { key: "order", label: "Order now", fmt: "text", optional: true },
          { key: "value", label: "Value", fmt: "money", optional: true },
          { key: "status", label: "Status", fmt: "text" },
        ],
        rows,
        note: `Stock as of ${D(today, { day: "numeric", month: "short" })}, whatever dates are picked. Low = under 2 days of average use; the order brings it to par (4 days for fresh items, 10 for dry).`,
      };
    },
  },
  {
    id: "consumption",
    title: "Raw material consumption",
    category: "inventory",
    isNew: true,
    description: "Ingredients the kitchen should have used, worked out from dishes sold × their recipes.",
    build(ctx) {
      const cur = usage(ctx.cur), pre = ctx.before ? usage(ctx.before) : null;
      const rows: Row[] = INGREDIENTS.filter((i) => cur[i.id])
        .map((ing) => ({ id: ing.id, label: ing.name, sub: ing.unit, cells: { qty: qtyText(cur[ing.id], ing.unit), perDay: qtyText(cur[ing.id] / Math.max(1, ctx.cur.days), ing.unit), cost: cur[ing.id] * ing.cost }, prev: pre ? { cost: (pre[ing.id] ?? 0) * ing.cost } : null }))
        .sort((a, z) => Number(z.cells.cost) - Number(a.cells.cost));
      const cost = sumBy(rows, (r) => Number(r.cells.cost));
      const pc = pre ? sumBy(INGREDIENTS, (i) => (pre[i.id] ?? 0) * i.cost) : null;
      const top = rows[0];
      return {
        kpis: [
          { id: "cost", label: "Ingredients used", value: cost, prev: pc, fmt: "money", good: "none", metric: "cost" },
          { id: "pct", label: "Of net sales", value: div(cost, ctx.cur.net) * 100, prev: pc !== null && ctx.before ? div(pc, ctx.before.net) * 100 : null, fmt: "pct", good: "down", sub: "food & packaging cost" },
          { id: "day", label: "Per day", value: div(cost, ctx.cur.days), fmt: "money", good: "none" },
          { id: "top", label: "Costs the most", value: Number(top?.cells.cost ?? 0), fmt: "money", good: "none", sub: top ? `${top.label} · ${top.cells.qty}` : "—" },
        ],
        chart: {
          labels: rows.slice(0, 12).map((r) => r.label.split(" (")[0]),
          metrics: [{ key: "cost", label: "Cost used", fmt: "money" }],
          cur: { cost: rows.slice(0, 12).map((r) => Number(r.cells.cost)) },
          prev: pre ? { cost: rows.slice(0, 12).map((r) => r.prev?.cost ?? 0) } : null,
          best: 0,
        },
        firstCol: "Ingredient",
        columns: [
          { key: "qty", label: "Used", fmt: "text" },
          { key: "perDay", label: "Per day", fmt: "text", optional: true },
          { key: "cost", label: "Cost", fmt: "money", strong: true },
          { key: "dCost", label: "vs before", fmt: "pct", delta: "cost" },
          { key: "share", label: "Share", fmt: "pct", share: "cost" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { qty: "", perDay: "", cost }, prev: pc !== null ? { cost: pc } : null },
        note: "Recipe-based: plates sold × each dish's recipe, plus boxes and bags for takeaway and delivery. Compare with Stock variance to see what went missing.",
      };
    },
  },
  {
    id: "purchases",
    title: "Purchases & suppliers",
    category: "inventory",
    isNew: true,
    description: "What was bought from each supplier, how often they delivered, and what is still unpaid.",
    build(ctx) {
      const today = keyOf(ctx.now);
      const list = each(ctx.cur, (d) => d.ops.purchases);
      const pl = each(ctx.before, (d) => d.ops.purchases);
      const rows: Row[] = SUPPLIERS.map((s) => {
        const mine = list.filter((p) => p.supplier === s.id);
        const due = sumBy(mine.filter((p) => p.paidOn > today), (p) => p.amount);
        const last = mine.map((p) => p.day).sort().at(-1);
        return {
          id: s.id,
          label: s.name,
          sub: s.terms ? `${s.terms} days credit` : "cash on delivery",
          cells: { pos: mine.length, last: last ? D(last, { day: "numeric", month: "short" }) : "—", amount: sumBy(mine, (p) => p.amount), paid: sumBy(mine, (p) => p.amount) - due, due },
          prev: ctx.before ? { amount: sumBy(pl.filter((p) => p.supplier === s.id), (p) => p.amount) } : null,
          tones: { due: (due ? "warn" : "good") as Tone },
        };
      })
        .filter((r) => Number(r.cells.pos) > 0)
        .sort((a, z) => Number(z.cells.amount) - Number(a.cells.amount));
      const amount = sumBy(list, (p) => p.amount), due = sumBy(rows, (r) => Number(r.cells.due));
      return {
        kpis: [
          { id: "amount", label: "Purchases", value: amount, prev: ctx.before ? sumBy(pl, (p) => p.amount) : null, fmt: "money", good: "none", metric: "amount" },
          { id: "pos", label: "Deliveries", value: list.length, fmt: "count", good: "none", sub: `from ${rows.length} suppliers` },
          { id: "due", label: "Unpaid to suppliers", value: due, fmt: "money", good: "none", sub: "on credit terms, as of today" },
          { id: "pct", label: "Of net sales", value: div(amount, ctx.cur.net) * 100, fmt: "pct", good: "down" },
        ],
        chart: {
          labels: rows.map((r) => r.label),
          metrics: [{ key: "amount", label: "Purchased", fmt: "money" }],
          cur: { amount: rows.map((r) => Number(r.cells.amount)) },
          prev: ctx.before ? { amount: rows.map((r) => r.prev?.amount ?? 0) } : null,
          best: 0,
        },
        firstCol: "Supplier",
        columns: [
          { key: "pos", label: "Deliveries", fmt: "count" },
          { key: "last", label: "Last delivery", fmt: "text", optional: true },
          { key: "amount", label: "Purchased", fmt: "money", strong: true },
          { key: "paid", label: "Paid", fmt: "money", muted: true, optional: true },
          { key: "due", label: "Unpaid", fmt: "money" },
          { key: "dAmt", label: "vs before", fmt: "pct", delta: "amount" },
          { key: "share", label: "Share", fmt: "pct", share: "amount" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { pos: list.length, last: "", amount, paid: amount - due, due } },
        note: "Each delivery is entered as a purchase order when it arrives. Unpaid = delivered but not yet due or paid under the supplier's credit terms.",
      };
    },
  },
  {
    id: "wastage",
    title: "Wastage report",
    category: "inventory",
    isNew: true,
    description: "Spoiled, dropped, burnt and over-prepared stock, with its cost and who logged it.",
    build(ctx) {
      const list = each(ctx.cur, (d) => d.ops.wastage).sort(newestFirst);
      const pl = each(ctx.before, (d) => d.ops.wastage);
      const cost = sumBy(list, (w) => w.cost);
      const used = sumBy(Object.entries(usage(ctx.cur)), ([id, q]) => q * (ING_BY_ID.get(id)?.cost ?? 0));
      const byIng = new Map<string, number>();
      for (const w of list) byIng.set(w.ing, (byIng.get(w.ing) ?? 0) + w.cost);
      const top = [...byIng.entries()].sort((a, z) => z[1] - a[1])[0];
      return {
        kpis: [
          { id: "cost", label: "Wasted", value: cost, prev: ctx.before ? sumBy(pl, (w) => w.cost) : null, fmt: "money", good: "down" },
          { id: "pct", label: "Of ingredients used", value: div(cost, used) * 100, fmt: "pct", good: "down", sub: "target under 3%" },
          { id: "n", label: "Entries", value: list.length, prev: ctx.before ? pl.length : null, fmt: "count", good: "down" },
          { id: "top", label: "Wasted most", value: top?.[1] ?? 0, fmt: "money", good: "none", sub: top ? ING_BY_ID.get(top[0])!.name : "—" },
        ],
        firstCol: "When",
        columns: [
          { key: "reason", label: "Reason", fmt: "text", left: true },
          { key: "what", label: "Ingredient", fmt: "text", left: true },
          { key: "qty", label: "Qty", fmt: "text" },
          { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
          { key: "by", label: "Logged by", fmt: "text", left: true },
          { key: "cost", label: "Cost", fmt: "money", strong: true },
        ],
        rows: list.map((w) => {
          const ing = ING_BY_ID.get(w.ing)!;
          return { id: w.id, ...when(w.day, w.at), cells: { reason: w.reason, what: ing.name, qty: qtyText(w.qty, ing.unit), branch: BRANCH_META[w.branch].name, by: w.by, cost: w.cost }, tones: { reason: (w.reason.startsWith("Spoiled") ? "warn" : "info") as Tone } };
        }),
        total: list.length ? { id: "total", label: `${list.length} entries`, cells: { reason: "", what: "", qty: "", branch: "", by: "", cost } } : undefined,
        note: "Logged by the kitchen on the KDS. Cost is at the latest purchase price.",
      };
    },
  },
  {
    id: "stock-variance",
    title: "Stock variance (system vs physical)",
    category: "inventory",
    isNew: true,
    description: "What the system says should be on the shelf against the physical count, and the value of the gap.",
    build(ctx) {
      const use = usage(ctx.cur);
      const waste = new Map<string, number>();
      for (const w of each(ctx.cur, (d) => d.ops.wastage)) waste.set(w.ing, (waste.get(w.ing) ?? 0) + w.qty);
      const counted = ctx.range.to;
      const rows: Row[] = INGREDIENTS.filter((i) => use[i.id])
        .map((ing) => {
          const { between, chance } = dice(`variance:${counted}:${ctx.filter.branches.join()}:${ing.id}`);
          const expected = use[ing.id] + (waste.get(ing.id) ?? 0);
          // meat and drinks walk out more often than flour does
          const u = ing.perishable || ing.unit === "pcs" ? between(-0.01, chance(0.3) ? 0.07 : 0.03) : between(-0.015, 0.02);
          const system = expected * between(0.25, 0.6);
          const gap = -expected * u;
          const phys = Math.max(0, system + gap);
          const pct = div(phys - system, expected) * 100;
          return {
            id: ing.id,
            label: ing.name,
            sub: ing.unit,
            cells: { system: qtyText(system, ing.unit), phys: qtyText(phys, ing.unit), gap: `${phys - system >= 0 ? "+" : "−"}${qtyText(Math.abs(phys - system), ing.unit)}`, pct, value: (phys - system) * ing.cost },
            tones: { pct: (pct < -3 ? "bad" : pct < -1 ? "warn" : "good") as Tone, value: (pct < -3 ? "bad" : pct < -1 ? "warn" : "good") as Tone },
          };
        })
        .sort((a, z) => Number(a.cells.value) - Number(z.cells.value));
      const net = sumBy(rows, (r) => Number(r.cells.value));
      const short = rows.filter((r) => Number(r.cells.value) < 0);
      return {
        kpis: [
          { id: "net", label: "Net variance", value: net, fmt: "money", good: "none", sub: net < 0 ? "stock missing at the count" : "more counted than expected" },
          { id: "short", label: "Items short", value: short.length, fmt: "count", good: "none", sub: `${rs(-sumBy(short, (r) => Number(r.cells.value)))} missing` },
          { id: "worst", label: "Biggest gap", value: Number(rows[0]?.cells.value ?? 0), fmt: "money", good: "none", sub: rows[0]?.label ?? "—" },
          { id: "pct", label: "Of stock used", value: div(net, sumBy(INGREDIENTS, (i) => (use[i.id] ?? 0) * i.cost)) * 100, fmt: "pct", good: "none", sub: "within ±1% is healthy" },
        ],
        chart: {
          labels: rows.slice(0, 12).map((r) => r.label.split(" (")[0]),
          metrics: [{ key: "value", label: "Variance (Rs)", fmt: "money" }],
          cur: { value: rows.slice(0, 12).map((r) => Number(r.cells.value)) },
          prev: null,
        },
        firstCol: "Ingredient",
        columns: [
          { key: "system", label: "System stock", fmt: "text" },
          { key: "phys", label: "Physical count", fmt: "text" },
          { key: "gap", label: "Difference", fmt: "text", optional: true },
          { key: "pct", label: "Variance %", fmt: "pct" },
          { key: "value", label: "Value", fmt: "money", strong: true },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { system: "", phys: "", gap: "", pct: div(net, sumBy(INGREDIENTS, (i) => (use[i.id] ?? 0) * i.cost)) * 100, value: net } },
        note: `Physical count taken at close on ${D(counted, { day: "numeric", month: "short" })}. System stock = opening + purchases − recipe use − logged wastage. Variance % is against what was used in the period.`,
      };
    },
  },
];

