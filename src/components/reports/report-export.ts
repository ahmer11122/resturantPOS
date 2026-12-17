/* Getting a report out of the screen: CSV, Excel (.xlsx) and a narrow thermal-printer slip. */
import type { Col, ReportResult, Row } from "@/lib/report-defs";
import { xlsxBlob, type XCell } from "@/lib/xlsx";
import { fmtValue } from "./report-format";

const deltaOf = (r: Row, key: string) => {
  const a = Number(r.cells[key] ?? 0), b = r.prev?.[key];
  return b ? (a - b) / Math.abs(b) : null;
};
const shareOf = (result: ReportResult, r: Row, key: string) => {
  const tot = Number(result.total?.cells[key] ?? 0) || result.rows.reduce((s, x) => s + Number(x.cells[key] ?? 0), 0);
  return tot ? Number(r.cells[key] ?? 0) / tot : null;
};
const rowName = (r: Row) => (r.sub && !r.sub.startsWith("–") ? `${r.label} · ${r.sub}` : r.label);

/** Comma-separated values of a report, as a spreadsheet would read them. */
export function toCsv(result: ReportResult, compare: boolean) {
  const cols = result.columns.filter((c) => !c.delta || compare);
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const cell = (r: Row, c: Col) => {
    if (c.delta) {
      const d = deltaOf(r, c.delta);
      return d === null ? "" : (d * 100).toFixed(1) + "%";
    }
    if (c.share) {
      const s = shareOf(result, r, c.share);
      return s === null ? "" : (s * 100).toFixed(1) + "%";
    }
    const v = r.cells[c.key];
    if (typeof v === "number") return c.fmt === "pct" ? v.toFixed(1) + "%" : c.fmt === "count" || c.fmt === "mins" ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString();
    return v ?? "";
  };
  const lines = [[result.firstCol, ...cols.map((c) => c.label + (c.fmt === "money" ? " (Rs)" : ""))].map(esc).join(",")];
  for (const r of result.rows) lines.push([rowName(r), ...cols.map((c) => cell(r, c))].map((v) => esc(String(v))).join(","));
  if (result.total) lines.push([result.total.label, ...cols.map((c) => (c.share ? "100%" : cell(result.total!, c)))].map((v) => esc(String(v))).join(","));
  return lines.join("\n");
}

/** The report as an Excel workbook: title, filters, headline figures, then the table with real numbers. */
export function toXlsx(result: ReportResult, compare: boolean, title: string, sub: string) {
  const cols = result.columns.filter((c) => !c.delta || compare);
  const num = (r: Row, c: Col, bold = false): XCell => {
    if (c.delta) {
      const d = deltaOf(r, c.delta);
      return { v: d, s: bold ? "pctBold" : "pct" };
    }
    if (c.share) return { v: r === result.total ? 1 : shareOf(result, r, c.share), s: bold ? "pctBold" : "pct" };
    const v = r.cells[c.key];
    if (typeof v !== "number") return { v: v ?? "", s: bold ? "bold" : "text" };
    if (c.fmt === "pct") return { v: v / 100, s: bold ? "pctBold" : "pct" };
    if (c.fmt === "count" || c.fmt === "mins") return { v: Math.round(v * 10) / 10, s: bold ? "numBold" : "dec" };
    return { v: Math.round(v), s: bold ? "numBold" : "num" };
  };
  const rows: XCell[][] = [
    [{ v: title, s: "title" }],
    [{ v: sub, s: "muted" }],
    [],
    ...result.kpis.map((k) => [{ v: k.label, s: "bold" as const }, k.fmt === "pct" ? { v: k.value / 100, s: "pct" as const } : { v: Math.round(k.value * 10) / 10, s: k.fmt === "money" ? ("num" as const) : ("dec" as const) }, { v: k.sub ?? "", s: "muted" as const }]),
    [],
    [{ v: result.firstCol, s: "bold" }, ...cols.map((c) => ({ v: c.label + (c.fmt === "money" ? " (Rs)" : ""), s: "bold" as const }))],
    ...result.rows.map((r) => [{ v: rowName(r) }, ...cols.map((c) => num(r, c))]),
    ...(result.total ? [[{ v: result.total.label, s: "bold" as const }, ...cols.map((c) => num(result.total!, c, true))]] : []),
    [],
    [{ v: result.note, s: "muted" }],
  ];
  const widths = [Math.min(46, Math.max(16, ...result.rows.map((r) => rowName(r).length * 0.95))), ...cols.map((c) => Math.max(12, c.label.length + 4, c.fmt === "text" ? 22 : 0))];
  return xlsxBlob(title, rows, widths);
}

/** A slip for an 80 mm or 58 mm receipt printer: headline figures and each row's main value. */
export function printThermal(result: ReportResult, o: { title: string; sub: string; shop: string; paper: "58" | "80"; printedAt: string }) {
  const w = o.paper === "58" ? 32 : 42;
  const main = result.columns.find((c) => c.strong) ?? result.columns.find((c) => c.fmt === "money") ?? result.columns[0];
  const line = (l: string, r = "") => {
    const room = w - r.length - 1;
    const left = l.length > room ? l.slice(0, Math.max(0, room - 1)) + "…" : l;
    return left + " ".repeat(Math.max(1, w - left.length - r.length)) + r;
  };
  const centre = (t: string) => " ".repeat(Math.max(0, Math.floor((w - t.length) / 2))) + t;
  const rule = "-".repeat(w);
  const val = (v: unknown, fmt: Col["fmt"]) => (typeof v === "number" ? fmtValue(v, fmt) : String(v ?? ""));
  const out: string[] = [centre(o.shop.toUpperCase()), centre(o.title), ...o.sub.split(" · ").map(centre), centre(`Printed ${o.printedAt}`), rule];
  for (const k of result.kpis) out.push(line(k.label, fmtValue(k.value, k.fmt)));
  out.push(rule, line(result.firstCol.toUpperCase(), main.label.toUpperCase()));
  for (const r of result.rows.slice(0, 80)) out.push(line(r.sub && !r.sub.startsWith("–") && r.sub.length < 14 ? `${r.label} ${r.sub}` : r.label, val(r.cells[main.key], main.fmt)));
  if (result.rows.length > 80) out.push(centre(`… ${result.rows.length - 80} more rows`));
  if (result.total) out.push(rule, line(result.total.label.toUpperCase(), val(result.total.cells[main.key], main.fmt)));
  out.push(rule, centre("-- end of report --"), "", "");
  const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const win = window.open("", "_blank", "width=420,height=720");
  if (!win) return false;
  win.document.write(`<!doctype html><html><head><title>${escHtml(o.title)}</title><style>@page{size:${o.paper}mm auto;margin:3mm}body{margin:0;font:12px/1.35 "JetBrains Mono","Consolas",monospace;color:#000}pre{margin:0;white-space:pre}</style></head><body><pre>${escHtml(out.join("\n"))}</pre><script>window.onload=function(){window.print();setTimeout(function(){window.close()},400)}</script></body></html>`);
  win.document.close();
  return true;
}
