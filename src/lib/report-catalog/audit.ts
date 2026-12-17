import type { LogKind } from "../reports-ops";
import { BRANCH_META, type AuditEvent, type Totals } from "../reports-data";
import { channelLabel, DATE_GROUPS, div, newestFirst, overTime, periodName, rs, sumBy, when, type Col, type Kpi, type ReportDef, type ReportResult, type Row, type Tone } from "../report-core";
import { each } from "./util";

const EVENT_TONE: Record<AuditEvent["kind"], Tone> = { Void: "bad", Comp: "info", Refund: "warn", Discount: "info" };
const LOG_TONE: Partial<Record<LogKind, Tone>> = { Reprint: "info", "Price change": "warn", "KOT cancelled": "bad", "KOT modified": "info", "Drawer opened": "warn", "Signed in": "good", "Signed out": "info", "Shift opened": "good", "Shift closed": "info", "Day closed": "info", "Menu edited": "warn" };

const topOf = <T,>(list: T[], key: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of list) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m.entries()].sort((a, z) => z[1] - a[1])[0] ?? null;
};

/** Voids, comps, refunds and manager discounts as a log, newest first. */
function eventLog(ev: AuditEvent[], kpis: Kpi[], note: string): ReportResult {
  ev = [...ev].sort(newestFirst);
  const cols: Col[] = [
    { key: "reason", label: "Reason", fmt: "text", left: true },
    { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
    { key: "kind", label: "Type", fmt: "text", left: true },
    { key: "bill", label: "Bill", fmt: "text", left: true, optional: true },
    { key: "what", label: "What", fmt: "text", left: true, optional: true },
    { key: "by", label: "By", fmt: "text", left: true },
    { key: "approved", label: "Approved", fmt: "text", left: true, optional: true },
    { key: "amount", label: "Amount", fmt: "money", strong: true },
  ];
  return {
    kpis,
    firstCol: "When",
    columns: cols,
    rows: ev.map((e) => ({ id: e.id, ...when(e.day, e.at), cells: { reason: e.reason, branch: BRANCH_META[e.branch].name, kind: e.kind, bill: `#${e.bill}`, what: e.what, by: e.by, approved: e.approved, amount: e.amount }, tones: { kind: EVENT_TONE[e.kind], approved: e.approved === "Auto" ? "warn" : "good" } })),
    total: ev.length ? { id: "total", label: `${ev.length} entries`, cells: { reason: "", branch: "", kind: "", bill: "", what: "", by: "", approved: "", amount: sumBy(ev, (e) => e.amount) } } : undefined,
    note,
  };
}

/** Entries from the activity log, newest first. */
function activityLog(t: Totals, kinds: LogKind[] | null, kpis: (list: ReturnType<typeof logOf>) => Kpi[], note: string, firstText: "detail" | "by" = "detail"): ReportResult {
  const list = logOf(t, kinds);
  const cols: Col[] = [
    ...(firstText === "by" ? [{ key: "by", label: "User", fmt: "text", left: true } as Col] : []),
    { key: "detail", label: "Detail", fmt: "text", left: true },
    { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
    { key: "kind", label: "Action", fmt: "text", left: true },
    { key: "what", label: "What", fmt: "text", left: true, optional: true },
    ...(firstText === "by" ? [] : [{ key: "by", label: "By", fmt: "text", left: true } as Col]),
    { key: "approved", label: "Approved", fmt: "text", left: true, optional: true },
    { key: "amount", label: "Amount", fmt: "money", strong: true },
  ];
  return {
    kpis: kpis(list),
    firstCol: "When",
    columns: cols,
    rows: list.map((l) => ({ id: l.id, ...when(l.day, l.at), cells: { detail: l.detail, branch: BRANCH_META[l.branch].name, kind: l.kind, what: l.what, by: l.by, approved: l.approved || "—", amount: l.amount }, tones: { kind: l.tone } })),
    total: list.length ? { id: "total", label: `${list.length} entries`, cells: { detail: "", branch: "", kind: "", what: "", by: "", approved: "", amount: sumBy(list, (l) => l.amount) } } : undefined,
    note,
  };
}

function logOf(t: Totals, kinds: LogKind[] | null) {
  return each(t, (d) => d.ops.log)
    .filter((l) => !kinds || kinds.includes(l.kind))
    .map((l) => ({ ...l, tone: LOG_TONE[l.kind] ?? ("info" as Tone) }))
    .sort(newestFirst);
}

export const AUDIT: ReportDef[] = [
  {
    id: "void-orders",
    title: "Void & cancelled orders",
    category: "audit",
    description: "Every bill cancelled before payment, with the reason, who did it and who approved it.",
    build(ctx) {
      const ev = ctx.cur.events.filter((e) => e.kind === "Void");
      const pv = ctx.before?.events.filter((e) => e.kind === "Void") ?? null;
      const top = topOf(ev, (e) => e.reason);
      const auto = ev.filter((e) => e.approved === "Auto").length;
      return eventLog(
        ev,
        [
          { id: "value", label: "Voided value", value: sumBy(ev, (e) => e.amount), prev: pv ? sumBy(pv, (e) => e.amount) : null, fmt: "money", good: "down" },
          { id: "count", label: "Voided bills", value: ev.length, prev: pv?.length ?? null, fmt: "count", good: "down", sub: `${(div(ev.length, ctx.cur.orders) * 100).toFixed(2)}% of orders` },
          { id: "auto", label: "No manager PIN", value: auto, fmt: "count", good: "none", sub: auto ? "under the auto-approve limit" : "every void approved" },
          { id: "top", label: "Top reason", value: top?.[1] ?? 0, fmt: "count", good: "none", sub: top ? top[0] : "—" },
        ],
        "A void cancels a bill before it is paid, so it never reaches sales. KOT cancellations are in the KOT report.",
      );
    },
  },
  {
    id: "refunds",
    title: "Refunds & returns",
    category: "audit",
    description: "Money handed back to guests after payment, and bills cancelled before it: why, by whom, and when.",
    groups: DATE_GROUPS,
    build(ctx) {
      const m = (t: Totals) => ({ refunds: t.refunds, refundCount: t.refundCount, voids: t.voids, voidCount: t.voidCount, rate: div(t.refunds, t.net) * 100 });
      const { parts, chart } = overTime(ctx, m, [
        { key: "refunds", label: "Refunds", fmt: "money" },
        { key: "voids", label: "Voided bills", fmt: "money" },
      ]);
      const c = m(ctx.cur), p = ctx.before ? m(ctx.before) : null;
      return {
        kpis: [
          { id: "refunds", label: "Refunded", value: c.refunds, prev: p?.refunds, fmt: "money", good: "down", metric: "refunds" },
          { id: "refundCount", label: "Refunds", value: c.refundCount, prev: p?.refundCount, fmt: "count", good: "down", sub: `${c.rate.toFixed(2)}% of net sales` },
          { id: "voids", label: "Voided bills", value: c.voids, prev: p?.voids, fmt: "money", good: "down", metric: "voids" },
          { id: "voidCount", label: "Voids", value: c.voidCount, prev: p?.voidCount, fmt: "count", good: "down" },
        ],
        chart,
        firstCol: periodName[ctx.groupBy],
        columns: [
          { key: "refundCount", label: "Refunds", fmt: "count" },
          { key: "refunds", label: "Refunded", fmt: "money", strong: true },
          { key: "rate", label: "% of sales", fmt: "pct", optional: true },
          { key: "voidCount", label: "Voids", fmt: "count" },
          { key: "voids", label: "Voided value", fmt: "money" },
          { key: "dRef", label: "vs before", fmt: "pct", delta: "refunds", deltaGood: "down" },
        ],
        rows: parts.map((x, i) => ({ id: `${i}`, label: x.label, sub: x.sub, cells: x.cur, prev: x.prev, drill: x.drill })),
        total: { id: "total", label: "Total", cells: c, prev: p },
        note: "Voided bills never reached payment, so they are not in sales. Every one is listed in the audit log.",
      };
    },
  },
  {
    id: "discounts-comps",
    title: "Discounts & complimentary",
    category: "audit",
    description: "Manager discounts and complimentary (free) food: who gave them, why and who approved.",
    build(ctx) {
      const ev = ctx.cur.events.filter((e) => e.kind === "Discount" || e.kind === "Comp");
      const top = topOf(ev, (e) => e.approved);
      return eventLog(
        ev,
        [
          { id: "disc", label: "Discounts", value: ctx.cur.discounts, prev: ctx.before?.discounts, fmt: "money", good: "down", sub: `${Math.round(ctx.cur.discountCount).toLocaleString("en-PK")} bills · ${(div(ctx.cur.discounts, ctx.cur.net + ctx.cur.discounts) * 100).toFixed(1)}% of gross` },
          { id: "comp", label: "Complimentary", value: ctx.cur.comps, prev: ctx.before?.comps, fmt: "money", good: "down", sub: `${Math.round(ctx.cur.compCount)} comps` },
          { id: "mgr", label: "Needed a manager", value: sumBy(ev.filter((e) => e.kind === "Discount"), (e) => e.amount), fmt: "money", good: "none", sub: `${ev.filter((e) => e.kind === "Discount").length} discounts above 10%` },
          { id: "who", label: "Approved most", value: top?.[1] ?? 0, fmt: "count", good: "none", sub: top ? top[0] : "—" },
        ],
        "Discounts up to 10% need no PIN and appear only in the totals; everything above, and every comp, is listed with its approval.",
      );
    },
  },
  {
    id: "reprint-price",
    title: "Bill reprints & price changes",
    category: "audit",
    isNew: true,
    description: "Bills printed again and prices changed at the till, with who did it and why.",
    build(ctx) {
      return activityLog(
        ctx.cur,
        ["Reprint", "Price change"],
        (list) => {
          const re = list.filter((l) => l.kind === "Reprint"), pc = list.filter((l) => l.kind === "Price change");
          const top = topOf(re, (l) => l.by);
          return [
            { id: "re", label: "Reprints", value: re.length, prev: ctx.before ? logOf(ctx.before, ["Reprint"]).length : null, fmt: "count", good: "down", sub: `${rs(sumBy(re, (l) => l.amount))} of bills` },
            { id: "pc", label: "Price changes", value: pc.length, prev: ctx.before ? logOf(ctx.before, ["Price change"]).length : null, fmt: "count", good: "down" },
            { id: "lost", label: "Given off by price changes", value: -sumBy(pc, (l) => l.amount), fmt: "money", good: "none", sub: "below the menu price" },
            { id: "top", label: "Reprints most", value: top?.[1] ?? 0, fmt: "count", good: "none", sub: top ? top[0] : "—" },
          ];
        },
        "A reprint is any bill printed after the first copy. A price change is a dish rung up at a different price from the menu.",
      );
    },
  },
  {
    id: "kot-changes",
    title: "KOT cancel & modify",
    category: "audit",
    isNew: true,
    description: "Kitchen tickets cancelled or changed after they reached the kitchen.",
    build(ctx) {
      return activityLog(
        ctx.cur,
        ["KOT cancelled", "KOT modified"],
        (list) => {
          const c = list.filter((l) => l.kind === "KOT cancelled"), m = list.filter((l) => l.kind === "KOT modified");
          const tickets = sumBy(Object.values(ctx.cur.kitchen), (k) => k.tickets);
          const top = topOf(c, (l) => l.detail);
          return [
            { id: "c", label: "KOTs cancelled", value: c.length, prev: ctx.before ? logOf(ctx.before, ["KOT cancelled"]).length : null, fmt: "count", good: "down", sub: `${rs(sumBy(c, (l) => l.amount))} of food` },
            { id: "m", label: "KOTs modified", value: m.length, prev: ctx.before ? logOf(ctx.before, ["KOT modified"]).length : null, fmt: "count", good: "down" },
            { id: "rate", label: "Changed tickets", value: div(c.length + m.length, tickets) * 100, fmt: "pct", good: "none", sub: "of all kitchen tickets" },
            { id: "top", label: "Top cancel reason", value: top?.[1] ?? 0, fmt: "count", good: "none", sub: top ? top[0] : "—" },
          ];
        },
        "Cancelled KOTs after cooking started may be wasted food; check them against the wastage report.",
      );
    },
  },
  {
    id: "user-activity",
    title: "User activity log",
    category: "audit",
    isNew: true,
    description: "Everything staff did on the POS: sign-ins, shifts, drawer openings, reprints, voids and refunds.",
    build(ctx) {
      // voids, refunds and the rest join the log as their own actions
      const ev = ctx.cur.events.map((e) => ({ id: e.id, day: e.day, branch: e.branch, at: e.at, kind: e.kind as unknown as LogKind, what: `Bill #${e.bill}`, detail: `${e.kind} · ${e.reason}`, by: e.by, approved: e.approved, amount: e.amount, channel: e.channel, tone: EVENT_TONE[e.kind] }));
      const res = activityLog(
        ctx.cur,
        null,
        (list) => {
          const all = [...list, ...ev];
          const users = new Set(all.map((l) => l.by));
          const sensitive = all.filter((l) => ["Void", "Refund", "Price change", "Drawer opened", "KOT cancelled"].includes(l.kind as string));
          const top = topOf(sensitive, (l) => l.by);
          return [
            { id: "n", label: "Actions logged", value: all.length, fmt: "count", good: "none" },
            { id: "users", label: "Users active", value: users.size, fmt: "count", good: "none" },
            { id: "sens", label: "Sensitive actions", value: sensitive.length, fmt: "count", good: "none", sub: "voids, refunds, price changes, drawer" },
            { id: "top", label: "Most sensitive actions", value: top?.[1] ?? 0, fmt: "count", good: "none", sub: top ? top[0] : "—" },
          ];
        },
        "Times are when the action was saved on the till. Pick a user in the filter bar to see only their actions.",
        "by",
      );
      const extra: Row[] = ev.map((l) => ({ id: l.id, ...when(l.day, l.at), cells: { by: l.by, detail: l.detail, branch: BRANCH_META[l.branch].name, kind: l.kind, what: `${l.what} · ${channelLabel(l.channel)}`, approved: l.approved, amount: l.amount }, tones: { kind: l.tone } }));
      const rows = [...res.rows, ...extra];
      const key = (r: Row) => r.id.slice(0, 10) + String(r.sub);
      rows.sort((a, z) => z.id.slice(0, 10).localeCompare(a.id.slice(0, 10)) || toMin(String(z.sub)) - toMin(String(a.sub)) || key(z).localeCompare(key(a)));
      return { ...res, rows, total: rows.length ? { id: "total", label: `${rows.length} entries`, cells: { by: "", detail: "", branch: "", kind: "", what: "", approved: "", amount: sumBy(rows, (r) => Number(r.cells.amount)) } } : undefined };
    },
  },
];

/** "9:05 PM" back to minutes, with after-midnight times last. */
function toMin(s: string) {
  const m = s.match(/(\d+):(\d+) (AM|PM)/);
  if (!m) return 0;
  let h = Number(m[1]) % 12 + (m[3] === "PM" ? 12 : 0);
  if (h < 6) h += 24;
  return h * 60 + Number(m[2]);
}

