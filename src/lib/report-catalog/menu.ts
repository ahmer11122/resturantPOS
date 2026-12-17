import { CATEGORY_ADD_ONS } from "../add-ons";
import { categories as MENU_CATEGORIES } from "../menu-data";
import { DEALS } from "../reports-ops";
import { DISH_BY_ID, type Totals } from "../reports-data";
import { div, sumBy, type Fmt, type ReportDef, type Row, type Tone } from "../report-core";
import { addUp } from "./util";

const catLabel = (c: string) => MENU_CATEGORIES.find((x) => x.id === c)?.label ?? c;
const addOnOf = (key: string) => {
  const [cat, id] = key.split("|");
  return { cat, a: CATEGORY_ADD_ONS[cat as keyof typeof CATEGORY_ADD_ONS]?.find((x) => x.id === id) };
};
const short = (n: string) => n.replace(/\s*\(.*\)/, "");

export const MENU: ReportDef[] = [
  {
    id: "item-sales",
    title: "Item-wise sales",
    category: "menu",
    description: "Every dish: how many sold, what it brought in and what it kept after food cost.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const list = [...t.items.entries()].map(([id, v]) => ({ id, ...v, item: DISH_BY_ID.get(id)! })).filter((x) => x.item).sort((a, z) => z.net - a.net);
      const catLabel = (c: string) => MENU_CATEGORIES.find((x) => x.id === c)?.label ?? c;
      const qty = list.reduce((a, x) => a + x.qty, 0), net = list.reduce((a, x) => a + x.net, 0), cost = list.reduce((a, x) => a + x.cost, 0);
      const bq = b ? [...b.items.values()].reduce((a, x) => a + x.qty, 0) : 0;
      const bc = b ? [...b.items.values()].reduce((a, x) => a + x.cost, 0) : 0;
      const top = [...list].sort((a, z) => z.qty - a.qty)[0];
      const rows: Row[] = list.map((x) => {
        const pv = b?.items.get(x.id);
        const margin = div(x.net - x.cost, x.net) * 100;
        return {
          id: x.id,
          label: x.item.name,
          sub: catLabel(x.item.category),
          cells: { qty: x.qty, price: div(x.net, x.qty), net: x.net, cost: x.cost, margin },
          prev: pv ? { qty: pv.qty, net: pv.net } : b ? { qty: 0, net: 0 } : null,
          tones: { margin: margin >= 65 ? "good" : margin >= 55 ? "info" : "warn" },
        };
      });
      const top12 = list.slice(0, 12);
      return {
        kpis: [
          { id: "qty", label: "Items sold", value: qty, prev: b ? bq : null, fmt: "count", metric: "qty" },
          { id: "net", label: "Item sales", value: net, prev: b ? [...b.items.values()].reduce((a, x) => a + x.net, 0) : null, fmt: "money", metric: "net" },
          { id: "food", label: "Food cost", value: div(cost, net) * 100, prev: b ? div(bc, b.net) * 100 : null, fmt: "pct", good: "down", sub: `Rs ${Math.round(cost).toLocaleString("en-PK")}` },
          { id: "top", label: "Best seller", value: top?.qty ?? 0, fmt: "count", good: "none", sub: top ? `${top.item.name} · sold` : "—" },
        ],
        chart: {
          labels: top12.map((x) => x.item.name.replace(/\s*\(.*\)/, "")),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "qty", label: "Qty sold", fmt: "count" },
          ],
          cur: { net: top12.map((x) => x.net), qty: top12.map((x) => x.qty) },
          prev: b ? { net: top12.map((x) => b.items.get(x.id)?.net ?? 0), qty: top12.map((x) => b.items.get(x.id)?.qty ?? 0) } : null,
          best: 0,
        },
        firstCol: "Item",
        columns: [
          { key: "qty", label: "Qty", fmt: "count" },
          { key: "price", label: "Avg price", fmt: "money", optional: true },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "cost", label: "Food cost", fmt: "money", muted: true, optional: true },
          { key: "margin", label: "Margin", fmt: "pct" },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { qty, price: div(net, qty), net, cost, margin: div(net - cost, net) * 100 }, prev: b ? { net: b.net } : null },
        note: "Food cost comes from each dish's recipe cost on the Menu screen. Chart shows the top 12 dishes.",
      };
    },
  },
  {
    id: "category-sales",
    title: "Category-wise sales",
    category: "menu",
    description: "Karahi, BBQ, rice, breads and the rest: which part of the menu earns the most.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const cats = MENU_CATEGORIES.filter((c) => c.id !== "popular" && c.id !== "all");
      const agg = (tt: Totals) =>
        Object.fromEntries(
          cats.map((c) => {
            let qty = 0, net = 0, cost = 0;
            for (const [id, v] of tt.items) if (DISH_BY_ID.get(id)?.category === c.id) {
              qty += v.qty;
              net += v.net;
              cost += v.cost;
            }
            return [c.id, { qty, net, cost }];
          }),
        );
      const cur = agg(t), pre = b ? agg(b) : null;
      const sorted = [...cats].sort((a, z) => cur[z.id].net - cur[a.id].net);
      const tq = sorted.reduce((a, c) => a + cur[c.id].qty, 0), tn = sorted.reduce((a, c) => a + cur[c.id].net, 0), tc = sorted.reduce((a, c) => a + cur[c.id].cost, 0);
      return {
        kpis: sorted.slice(0, 4).map((c) => ({ id: c.id, label: c.label, value: cur[c.id].net, prev: pre?.[c.id].net, fmt: "money" as Fmt, sub: `${Math.round(cur[c.id].qty).toLocaleString("en-PK")} sold` })),
        chart: {
          labels: sorted.map((c) => c.label),
          metrics: [
            { key: "net", label: "Net sales", fmt: "money" },
            { key: "qty", label: "Qty sold", fmt: "count" },
          ],
          cur: { net: sorted.map((c) => cur[c.id].net), qty: sorted.map((c) => cur[c.id].qty) },
          prev: pre ? { net: sorted.map((c) => pre[c.id].net), qty: sorted.map((c) => pre[c.id].qty) } : null,
          best: 0,
        },
        firstCol: "Category",
        columns: [
          { key: "qty", label: "Qty", fmt: "count" },
          { key: "net", label: "Net sales", fmt: "money", strong: true },
          { key: "cost", label: "Food cost", fmt: "money", muted: true, optional: true },
          { key: "margin", label: "Margin", fmt: "pct" },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows: sorted.map((c) => ({
          id: c.id,
          label: c.label,
          sub: c.emoji,
          cells: { qty: cur[c.id].qty, net: cur[c.id].net, cost: cur[c.id].cost, margin: div(cur[c.id].net - cur[c.id].cost, cur[c.id].net) * 100 },
          prev: pre ? { net: pre[c.id].net, qty: pre[c.id].qty } : null,
        })),
        total: { id: "total", label: "Total", cells: { qty: tq, net: tn, cost: tc, margin: div(tn - tc, tn) * 100 }, prev: b ? { net: b.net } : null },
        note: "Categories follow the sections on the Menu screen.",
      };
    },
  },
  {
    id: "deal-sales",
    title: "Deal-wise sales",
    category: "menu",
    isNew: true,
    description: "Every deal and combo: how many sold, what they brought in and how much they saved guests.",
    build(ctx) {
      const cur = addUp(ctx.cur, (d) => d.ops.deals), pre = ctx.before ? addUp(ctx.before, (d) => d.ops.deals) : null;
      const rows: Row[] = DEALS.map((d) => {
        const c = cur.get(d.id) ?? { qty: 0, net: 0 };
        const p = pre?.get(d.id);
        return { id: d.id, label: d.name, sub: d.parts, cells: { qty: c.qty, price: d.price, net: c.net, saved: c.qty * (d.worth - d.price), off: div(d.worth - d.price, d.worth) * 100 }, prev: p ? { qty: p.qty, net: p.net } : pre ? { qty: 0, net: 0 } : null };
      }).sort((a, z) => Number(z.cells.net) - Number(a.cells.net));
      const qty = sumBy(rows, (r) => Number(r.cells.qty)), net = sumBy(rows, (r) => Number(r.cells.net)), saved = sumBy(rows, (r) => Number(r.cells.saved));
      const pq = pre ? sumBy([...pre.values()], (v) => v.qty) : null, pn = pre ? sumBy([...pre.values()], (v) => v.net) : null;
      return {
        kpis: [
          { id: "net", label: "Deal sales", value: net, prev: pn, fmt: "money", metric: "net" },
          { id: "qty", label: "Deals sold", value: qty, prev: pq, fmt: "count", metric: "qty" },
          { id: "share", label: "Of net sales", value: div(net, ctx.cur.net) * 100, prev: pn !== null && ctx.before ? div(pn, ctx.before.net) * 100 : null, fmt: "pct", good: "none", sub: "came through deals" },
          { id: "saved", label: "Saved by guests", value: saved, fmt: "money", good: "none", sub: "vs ordering the same à la carte" },
        ],
        chart: {
          labels: rows.map((r) => r.label),
          metrics: [
            { key: "net", label: "Deal sales", fmt: "money" },
            { key: "qty", label: "Deals sold", fmt: "count" },
          ],
          cur: { net: rows.map((r) => Number(r.cells.net)), qty: rows.map((r) => Number(r.cells.qty)) },
          prev: pre ? { net: rows.map((r) => r.prev?.net ?? 0), qty: rows.map((r) => r.prev?.qty ?? 0) } : null,
          best: 0,
        },
        firstCol: "Deal",
        columns: [
          { key: "qty", label: "Sold", fmt: "count" },
          { key: "price", label: "Deal price", fmt: "money", optional: true },
          { key: "net", label: "Deal sales", fmt: "money", strong: true },
          { key: "off", label: "Off à la carte", fmt: "pct", optional: true },
          { key: "saved", label: "Saved by guests", fmt: "money", muted: true, optional: true },
          { key: "dNet", label: "vs before", fmt: "pct", delta: "net" },
          { key: "share", label: "Share", fmt: "pct", share: "net" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { qty, price: div(net, qty), net, off: div(saved, net + saved) * 100, saved }, prev: pn !== null ? { net: pn, qty: pq ?? 0 } : null },
        note: "Deal sales are part of item sales: the dishes inside a deal are counted under each dish as well.",
      };
    },
  },
  {
    id: "top-slow",
    title: "Top selling & slow moving",
    category: "menu",
    isNew: true,
    description: "Which dishes fly and which barely move, with plates per day and the change against before.",
    build(ctx) {
      const t = ctx.cur, b = ctx.before;
      const list = [...t.items.entries()].map(([id, v]) => ({ id, ...v, item: DISH_BY_ID.get(id)! })).filter((x) => x.item).sort((a, z) => z.qty - a.qty);
      const n = list.length;
      const topN = Math.max(1, Math.round(n * 0.2));
      const plates = sumBy(list, (x) => x.qty);
      const rows: Row[] = list.map((x, i) => {
        const pv = b?.items.get(x.id);
        const status = i < topN ? "Top seller" : i >= n - topN ? "Slow mover" : "Steady";
        const tone: Tone = status === "Top seller" ? "good" : status === "Slow mover" ? "bad" : "info";
        return { id: x.id, label: x.item.name, sub: catLabel(x.item.category), cells: { rank: i + 1, qty: x.qty, perDay: div(x.qty, t.days), net: x.net, status }, prev: pv ? { qty: pv.qty, net: pv.net } : b ? { qty: 0, net: 0 } : null, tones: { status: tone } };
      });
      const top5 = sumBy(list.slice(0, 5), (x) => x.qty);
      const slow = list.slice(-topN);
      const chartList = [...list.slice(0, 8), ...list.slice(-4)];
      return {
        kpis: [
          { id: "top", label: "Best seller", value: list[0]?.qty ?? 0, fmt: "count", good: "none", sub: list[0] ? `${list[0].item.name} · plates` : "—" },
          { id: "top5", label: "Top 5 dishes", value: div(top5, plates) * 100, fmt: "pct", good: "none", sub: "of every plate sold" },
          { id: "slow", label: "Slowest dish", value: list.at(-1)?.qty ?? 0, fmt: "count", good: "none", sub: list.at(-1) ? `${list.at(-1)!.item.name} · plates` : "—" },
          { id: "slowN", label: "Slow movers", value: slow.length, fmt: "count", good: "none", sub: `under ${Math.ceil(div(slow[0]?.qty ?? 0, t.days))} plates a day` },
        ],
        chart: {
          labels: chartList.map((x) => short(x.item.name)),
          metrics: [
            { key: "qty", label: "Plates sold", fmt: "count" },
            { key: "net", label: "Net sales", fmt: "money" },
          ],
          cur: { qty: chartList.map((x) => x.qty), net: chartList.map((x) => x.net) },
          prev: b ? { qty: chartList.map((x) => b.items.get(x.id)?.qty ?? 0), net: chartList.map((x) => b.items.get(x.id)?.net ?? 0) } : null,
          best: 0,
        },
        firstCol: "Item",
        columns: [
          { key: "rank", label: "Rank", fmt: "count", optional: true },
          { key: "qty", label: "Plates", fmt: "count", strong: true },
          { key: "perDay", label: "Per day", fmt: "count" },
          { key: "dQty", label: "vs before", fmt: "pct", delta: "qty" },
          { key: "net", label: "Net sales", fmt: "money", optional: true },
          { key: "status", label: "Status", fmt: "text" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { rank: n, qty: plates, perDay: div(plates, t.days), net: sumBy(list, (x) => x.net), status: "" } },
        note: "Top sellers are the busiest fifth of the menu by plates sold, slow movers the quietest fifth. The chart shows the top 8 and the bottom 4.",
      };
    },
  },
  {
    id: "modifiers",
    title: "Modifiers & add-ons",
    category: "menu",
    isNew: true,
    description: "Extra gravy, cheese, butter on top and the rest: how often guests add them and what they earn.",
    build(ctx) {
      const cur = addUp(ctx.cur, (d) => d.ops.modifiers), pre = ctx.before ? addUp(ctx.before, (d) => d.ops.modifiers) : null;
      const catQty = (t: Totals, cat: string) => sumBy([...t.items.entries()].filter(([id]) => DISH_BY_ID.get(id)?.category === cat), ([, v]) => v.qty);
      const rows: Row[] = [...cur.entries()]
        .map(([key, v]) => {
          const { cat, a } = addOnOf(key);
          const p = pre?.get(key);
          return { id: key, label: a?.label ?? key, sub: catLabel(cat), cells: { qty: v.qty, price: a?.price ?? 0, net: v.net, attach: div(v.qty, catQty(ctx.cur, cat)) * 100 }, prev: p ? { qty: p.qty, net: p.net } : pre ? { qty: 0, net: 0 } : null };
        })
        .sort((a, z) => Number(z.cells.qty) - Number(a.cells.qty));
      const qty = sumBy(rows, (r) => Number(r.cells.qty)), net = sumBy(rows, (r) => Number(r.cells.net));
      const dishQty = sumBy([...new Set(rows.map((r) => r.id.split("|")[0]))], (c) => catQty(ctx.cur, c));
      const pq = pre ? sumBy([...pre.values()], (v) => v.qty) : null, pn = pre ? sumBy([...pre.values()], (v) => v.net) : null;
      const top = [...rows].sort((a, z) => Number(z.cells.net) - Number(a.cells.net))[0];
      const top12 = rows.slice(0, 12);
      return {
        kpis: [
          { id: "qty", label: "Add-ons sold", value: qty, prev: pq, fmt: "count", metric: "qty" },
          { id: "net", label: "Add-on sales", value: net, prev: pn, fmt: "money", metric: "net" },
          { id: "attach", label: "Attach rate", value: div(qty, dishQty) * 100, fmt: "pct", good: "none", sub: "add-ons per 100 dishes that offer them" },
          { id: "top", label: "Earns the most", value: Number(top?.cells.net ?? 0), fmt: "money", good: "none", sub: top ? `${top.label} · ${top.sub}` : "—" },
        ],
        chart: {
          labels: top12.map((r) => r.label),
          metrics: [
            { key: "qty", label: "Times added", fmt: "count" },
            { key: "net", label: "Add-on sales", fmt: "money" },
          ],
          cur: { qty: top12.map((r) => Number(r.cells.qty)), net: top12.map((r) => Number(r.cells.net)) },
          prev: pre ? { qty: top12.map((r) => r.prev?.qty ?? 0), net: top12.map((r) => r.prev?.net ?? 0) } : null,
          best: 0,
        },
        firstCol: "Add-on",
        columns: [
          { key: "qty", label: "Times added", fmt: "count", strong: true },
          { key: "attach", label: "Attach rate", fmt: "pct" },
          { key: "price", label: "Price", fmt: "money", optional: true },
          { key: "net", label: "Add-on sales", fmt: "money" },
          { key: "dQty", label: "vs before", fmt: "pct", delta: "qty" },
          { key: "share", label: "Share", fmt: "pct", share: "qty" },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { qty, attach: div(qty, dishQty) * 100, price: div(net, qty), net }, prev: pn !== null ? { qty: pq ?? 0, net: pn } : null },
        note: "Attach rate = how many times an add-on was picked per 100 dishes of its category. Free extras (Rs 0) are counted too.",
      };
    },
  },
  {
    id: "item-margin",
    title: "Item cost & profit margin",
    category: "menu",
    description: "Each dish's selling price, recipe cost and what it leaves you per plate, sorted into stars and dogs.",
    build(ctx) {
      const list = [...ctx.cur.items.entries()].map(([id, v]) => ({ id, ...v, item: DISH_BY_ID.get(id)! })).filter((x) => x.item && x.qty > 0);
      const qty = sumBy(list, (x) => x.qty), net = sumBy(list, (x) => x.net), cost = sumBy(list, (x) => x.cost);
      const profit = net - cost;
      const avgCm = div(profit, qty);
      const popLine = (1 / Math.max(1, list.length)) * 0.7;
      const CLASS = {
        star: { label: "Star", tone: "good" as Tone },
        plow: { label: "Plowhorse", tone: "warn" as Tone },
        puzzle: { label: "Puzzle", tone: "info" as Tone },
        dog: { label: "Dog", tone: "bad" as Tone },
      };
      const rows: Row[] = list
        .map((x) => {
          const cm = div(x.net - x.cost, x.qty);
          const k = (cm >= avgCm ? (div(x.qty, qty) >= popLine ? "star" : "puzzle") : div(x.qty, qty) >= popLine ? "plow" : "dog") as keyof typeof CLASS;
          const margin = div(x.net - x.cost, x.net) * 100;
          return {
            id: x.id,
            label: x.item.name,
            sub: catLabel(x.item.category),
            cells: { qty: x.qty, price: div(x.net, x.qty), unitCost: div(x.cost, x.qty), cm, cost: x.cost, profit: x.net - x.cost, margin, cls: CLASS[k].label },
            tones: { margin: (margin >= 65 ? "good" : margin >= 55 ? "info" : "warn") as Tone, cls: CLASS[k].tone },
          };
        })
        .sort((a, z) => Number(z.cells.profit) - Number(a.cells.profit));
      const best = [...rows].sort((a, z) => Number(z.cells.margin) - Number(a.cells.margin));
      const top12 = rows.slice(0, 12);
      return {
        kpis: [
          { id: "profit", label: "Gross profit on items", value: profit, prev: ctx.before ? sumBy([...ctx.before.items.values()], (x) => x.net - x.cost) : null, fmt: "money", metric: "profit" },
          { id: "food", label: "Food cost", value: div(cost, net) * 100, prev: ctx.before ? div(sumBy([...ctx.before.items.values()], (x) => x.cost), sumBy([...ctx.before.items.values()], (x) => x.net)) * 100 : null, fmt: "pct", good: "down", sub: `Rs ${Math.round(cost).toLocaleString("en-PK")} of item sales` },
          { id: "best", label: "Best margin", value: Number(best[0]?.cells.margin ?? 0), fmt: "pct", good: "none", sub: best[0]?.label ?? "—" },
          { id: "worst", label: "Thinnest margin", value: Number(best.at(-1)?.cells.margin ?? 0), fmt: "pct", good: "none", sub: best.at(-1)?.label ?? "—" },
        ],
        chart: {
          labels: top12.map((r) => short(r.label)),
          metrics: [
            { key: "profit", label: "Gross profit", fmt: "money" },
            { key: "margin", label: "Margin %", fmt: "pct" },
          ],
          cur: { profit: top12.map((r) => Number(r.cells.profit)), margin: top12.map((r) => Number(r.cells.margin)) },
          prev: null,
          best: 0,
        },
        firstCol: "Item",
        columns: [
          { key: "qty", label: "Sold", fmt: "count", optional: true },
          { key: "price", label: "Avg price", fmt: "money" },
          { key: "unitCost", label: "Cost / plate", fmt: "money", muted: true },
          { key: "cm", label: "Profit / plate", fmt: "money", optional: true },
          { key: "profit", label: "Total profit", fmt: "money", strong: true },
          { key: "margin", label: "Margin", fmt: "pct" },
          { key: "cls", label: "Class", fmt: "text", optional: true },
        ],
        rows,
        total: { id: "total", label: "Total", cells: { qty, price: div(net, qty), unitCost: div(cost, qty), cm: avgCm, cost, profit, margin: div(profit, net) * 100, cls: "" } },
        note: `Cost comes from each dish's recipe on the Menu screen. Star = popular and above the average profit per plate (Rs ${Math.round(avgCm).toLocaleString("en-PK")}); Dog = neither.`,
      };
    },
  },
];

