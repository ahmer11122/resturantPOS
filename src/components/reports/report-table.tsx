"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import type { Col, ReportResult, Row } from "@/lib/report-defs";
import { cn } from "@/lib/utils";
import { change, fmtValue, TONE_PILL, TONE_TEXT } from "./report-format";
import { Delta } from "./report-kpis";

const PAGE = 60;

type Sort = { key: string; dir: 1 | -1 } | null;

const num = (v: unknown) => (typeof v === "number" ? v : 0);

/** The report's table: sortable columns, change chips, share bars and a total row. Rows that open a
    closer look (a day opens its hours) are clickable. */
export function ReportTable({ result, compare, onDrill, full }: { result: ReportResult; compare: boolean; onDrill: (row: Row) => void; /** every row and every column, scrolling sideways if it must */ full?: boolean }) {
  const [sort, setSort] = useState<Sort>(null);
  const [all, setAll] = useState(false);
  const cols = result.columns.filter((c) => compare || !c.delta);

  // share bars are measured against the biggest row, percentages against the total
  const shareMax = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of cols) if (c.share) m[c.share] = Math.max(1, ...result.rows.map((r) => num(r.cells[c.share!])));
    return m;
  }, [cols, result.rows]);
  const shareTotal = (key: string) => num(result.total?.cells[key]) || result.rows.reduce((a, r) => a + num(r.cells[key]), 0) || 1;

  const valueOf = (r: Row, c: Col): number | string => {
    if (c.delta) return change(num(r.cells[c.delta]), r.prev?.[c.delta]) ?? -Infinity;
    if (c.share) return num(r.cells[c.share]);
    return r.cells[c.key] ?? "";
  };
  const rows = useMemo(() => {
    if (!sort) return result.rows;
    const col = cols.find((c) => c.key === sort.key);
    if (!col && sort.key !== "__label") return result.rows;
    return [...result.rows].sort((a, b) => {
      const va = col ? valueOf(a, col) : a.label;
      const vb = col ? valueOf(b, col) : b.label;
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * sort.dir;
      return String(va).localeCompare(String(vb)) * sort.dir;
    });
  }, [sort, result.rows, cols]);
  const shown = all || full ? rows : rows.slice(0, PAGE);

  // The name column on the full page is one block, as wide as its longest name, so the heading sits
  // centred over the names (as on the Staff table). Widths are estimated from the text length.
  const nameWidth = Math.round(
    Math.min(240, Math.max(96, ...result.rows.map((r) => (r.dot ? 18 : 0) + Math.max(r.label.length * 8 + (r.best ? 48 : 0), (r.sub?.length ?? 0) * 6.5)))),
  );

  const head = (key: string, label: string, left?: boolean, optional?: boolean) => {
    const on = sort?.key === key;
    const button = (
      <button
        type="button"
        onClick={() => setSort(on ? (sort!.dir === -1 ? { key, dir: 1 } : null) : { key, dir: -1 })}
        className={cn("inline-flex items-center gap-1 rounded tracking-[inherit] uppercase transition-colors hover:text-foreground", on && "text-foreground")}
      >
        {label}
        {on ? sort!.dir === -1 ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" /> : null}
      </button>
    );
    return (
      <th
        key={key}
        scope="col"
        aria-sort={on ? (sort!.dir === 1 ? "ascending" : "descending") : "none"}
        // on the full page the table's own card rounds the corners
        className={cn(!full && "first:rounded-tl-[12px] last:rounded-tr-[12px]", optional && "@max-[860px]:hidden print:table-cell")}
      >
        {full && key === "__label" ? (
          <span className="flex max-w-full justify-center" style={{ width: nameWidth }}>
            {button}
          </span>
        ) : (
          button
        )}
      </th>
    );
  };

  const cell = (r: Row, c: Col, isTotal = false) => {
    const base = cn("whitespace-nowrap tabular-nums", c.optional && "@max-[860px]:hidden print:table-cell");
    if (c.delta) {
      const d = change(num(r.cells[c.delta]), r.prev?.[c.delta]);
      return (
        <td key={c.key} className={base}>
          {r.prev ? <Delta value={d} good={c.deltaGood ?? "up"} /> : null}
        </td>
      );
    }
    if (c.share) {
      const v = num(r.cells[c.share]);
      const pct = (v / shareTotal(c.share)) * 100;
      return (
        <td key={c.key} className={base}>
          {isTotal ? (
            "100%"
          ) : (
            <span className="inline-flex items-center justify-center gap-2.5">
              <span className="block h-1.5 w-24 overflow-hidden rounded-full bg-[#f4efeb] dark:bg-white/10 print:hidden">
                <span className="block h-full rounded-full bg-[#ea580c]/85" style={{ width: `${Math.max(2, (v / shareMax[c.share]) * 100)}%` }} />
              </span>
              <span className="w-11 text-right">{fmtValue(pct, "pct")}</span>
            </span>
          )}
        </td>
      );
    }
    const v = r.cells[c.key];
    const tone = r.tones?.[c.key];
    const text = c.minus && typeof v === "number" && v > 0 ? `−${fmtValue(v, c.fmt).replace("Rs ", "")}` : fmtValue(v, c.fmt);
    if (c.fmt === "text" && tone && v)
      return (
        <td key={c.key} className={base}>
          <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-semibold", TONE_PILL[tone])}>{text}</span>
        </td>
      );
    return (
      <td key={c.key} className={cn(base, (c.strong || isTotal) && "font-semibold", c.muted && !isTotal && "text-muted-foreground", tone && TONE_TEXT[tone], c.fmt === "text" && "max-w-[220px] truncate")} title={c.fmt === "text" ? String(v ?? "") : undefined}>
        {text}
      </td>
    );
  };

  const anyDrill = result.rows.some((r) => r.drill);

  return (
    <div className={full ? undefined : "@container"}>
      <div className="overflow-x-auto">
        <table className="data-table w-full min-w-[640px] border-separate border-spacing-0">
          {full && (
            // the name column first, then every other column an equal share
            <colgroup>
              <col style={{ width: "24%" }} />
              {cols.map((c) => (
                <col key={c.key} style={{ width: `${76 / cols.length}%` }} />
              ))}
            </colgroup>
          )}
          <thead>
            <tr>
              {head("__label", result.firstCol, true)}
              {cols.map((c) => head(c.key, c.label, c.left, c.optional))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr
                key={r.id}
                onClick={r.drill ? () => onDrill(r) : undefined}
                tabIndex={r.drill ? 0 : undefined}
                onKeyDown={r.drill ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onDrill(r)) : undefined}
                title={r.drill ? "Open this period in detail" : undefined}
                className={cn(
                  "group outline-none",
                  r.best && "bg-[#fffaf6] dark:bg-[#f26b2a]/[0.07]",
                  r.drill && "cursor-pointer hover:bg-[#fbf8f5] focus-visible:bg-[#fbf8f5] dark:hover:bg-white/[0.03]",
                  full && "transition-colors hover:bg-[#fbfaf8] dark:hover:bg-white/[0.03]",
                )}
              >
                <td className="whitespace-nowrap">
                  {full ? (
                    <span className="flex max-w-full items-center gap-2.5" style={{ width: nameWidth }} title={[r.label, r.sub].filter(Boolean).join(" · ")}>
                      {r.dot && <span className="size-2 shrink-0 rounded-[3px]" style={{ background: r.dot }} />}
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-semibold">{r.label}</span>
                          {r.best && <span className="shrink-0 rounded-full bg-[#ffedd5] px-1.5 py-px text-[10.5px] font-semibold text-[#c2410c] dark:bg-[#f26b2a]/20 dark:text-[#fdba74]">Best</span>}
                        </span>
                        {r.sub && <span className="block truncate text-[12.5px] leading-[18px] text-muted-foreground">{r.sub}</span>}
                      </span>
                    </span>
                  ) : (
                  <span className="flex items-center gap-2">
                    {r.dot && <span className="size-2 shrink-0 rounded-[3px]" style={{ background: r.dot }} />}
                    <span className="font-semibold">{r.label}</span>
                    {r.sub && <span className="max-w-[300px] truncate text-[12.5px] text-muted-foreground">{r.sub}</span>}
                    {r.best && <span className="rounded-full bg-[#ffedd5] px-1.5 py-px text-[10.5px] font-semibold text-[#c2410c] dark:bg-[#f26b2a]/20 dark:text-[#fdba74]">Best</span>}
                    {anyDrill && r.drill && <ChevronRight className="size-3.5 text-[#c9c1ba] opacity-0 transition-opacity group-hover:opacity-100 print:hidden" />}
                  </span>
                  )}
                </td>
                {cols.map((c) => cell(r, c))}
              </tr>
            ))}
            {!result.rows.length && (
              <tr>
                <td colSpan={cols.length + 1} className="py-14 !text-center text-[13.5px] text-muted-foreground">
                  Nothing to show for these dates and filters.
                </td>
              </tr>
            )}
          </tbody>
          {result.total && result.rows.length > 0 && (
            <tfoot>
              <tr className={full ? "bg-[#faf9f7] dark:bg-white/[0.03] [&>td]:border-t [&>td]:border-[#e7e2dd] dark:[&>td]:border-white/10" : "[&>td]:border-t-[1.5px] [&>td]:border-foreground"}>
                <td className="font-semibold">{result.total.label}</td>
                {cols.map((c) => cell(result.total!, c, true))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!full && rows.length > PAGE && (
        <div className="mt-3 flex justify-center print:hidden">
          <button type="button" onClick={() => setAll((v) => !v)} className="h-9 rounded-full border border-[#e7e2dd] px-4 text-[13px] font-semibold hover:bg-[#faf8f5] dark:border-white/10 dark:hover:bg-white/[0.06]">
            {all ? "Show fewer" : `Show all ${rows.length.toLocaleString("en-PK")} rows`}
          </button>
        </div>
      )}
    </div>
  );
}
