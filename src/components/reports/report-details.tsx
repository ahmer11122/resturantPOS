"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Download, FileSpreadsheet, Lock, Printer, Search } from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Skeleton } from "@/components/ui/skeleton";
import { readJson } from "@/lib/persist";
import { autoGroup, canOpen, compareRange, presetRange, rangeText, reportById, REPORTS, runReport, VIEWER_ROLES, type Compare, type ViewerRole } from "@/lib/report-defs";
import { BRANCH_KEYS, type BranchKey, type Channel, type Daypart, type Range, type ReportFilter } from "@/lib/reports-data";
import { useSettings } from "@/lib/use-settings";
import { change, fmtBig } from "./report-format";
import { Delta } from "./report-kpis";
import { toCsv, toXlsx } from "./report-export";
import { ReportTable } from "./report-table";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";

const BTN = "inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold whitespace-nowrap transition-colors hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";
const CARD = "rounded-[20px] border border-[#ece8e4] bg-white dark:border-white/[0.08] dark:bg-card";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One report on its own page, with every row and column: where a card's "View details" leads.
 * The address carries the report, dates, comparison and filters: /reports/details?report=expenses&from=…
 */
export function ReportDetails() {
  const params = useSearchParams();
  const { now, branch } = useDashboard();
  const settings = useSettings();
  const [role, setRole] = useState<ViewerRole | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const saved = readJson<ViewerRole>("spice-route.report-role");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRole(saved && VIEWER_ROLES.some((r) => r.id === saved) ? saved : "owner");
  }, []);

  const id = params.get("report");
  const def = reportById(id && REPORTS.some((r) => r.id === id) ? id : "sales-summary");
  const back = new URLSearchParams(params);
  back.set("report", params.get("back") ?? def.id);
  back.delete("back");
  const backLink = (
    <Link href={`/reports?${back}`} className={`${BTN} print:hidden`}>
      <ArrowLeft className="size-4" /> Back to reports
    </Link>
  );

  if (!now || !role) return <Skeleton className="h-[420px] w-full rounded-[20px]" />;
  if (!canOpen(role, def.category))
    return (
      <div className="flex flex-col items-start gap-4">
        {backLink}
        <p className="flex items-center gap-2 text-[14px] text-muted-foreground">
          <Lock className="size-4" /> This role cannot open this report.
        </p>
      </div>
    );

  const from = params.get("from"),
    to = params.get("to");
  const range: Range = from && to && DAY.test(from) && DAY.test(to) ? { from, to } : presetRange("7d", now);
  const compare = (params.get("compare") as Compare | null) ?? "previous";
  const list = (key: string) => params.get(key)?.split(",").filter(Boolean) ?? [];
  const [h, m] = (settings.dayCloses || "04:00").split(":").map(Number);
  const filter: ReportFilter = {
    branches: branch.id === "all" ? BRANCH_KEYS : [branch.id as BranchKey],
    channels: list("channels") as Channel[],
    dayparts: list("dayparts") as Daypart[],
    users: list("users"),
    categories: list("categories"),
    cutoff: (h || 0) * 60 + (m || 0),
  };
  const result = runReport(def, { range, compare, groupBy: autoGroup(range), filter, now });
  if (!result) return backLink;

  const compareOn = !!compareRange(range, compare);
  const q = query.trim().toLowerCase();
  const rows = q ? result.rows.filter((r) => [r.label, r.sub, ...Object.values(r.cells)].join(" ").toLowerCase().includes(q)) : result.rows;
  // rows here are for reading, and a total only makes sense under the full list
  const table = { ...result, rows: rows.map((r) => ({ ...r, drill: undefined })), total: q ? undefined : result.total };
  const sub = rangeText(range);
  const save = (blob: Blob, ext: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${def.id}-${range.from}-to-${range.to}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="pb-6">
      {backLink}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] leading-tight font-bold tracking-[-0.03em]">{def.title}</h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            {sub} · {branch.id === "all" ? "All branches" : branch.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" className={BTN} onClick={() => save(new Blob(["﻿" + toCsv(result, compareOn)], { type: "text/csv;charset=utf-8" }), "csv")}>
            <Download className="size-4" /> CSV
          </button>
          <button type="button" className={BTN} onClick={() => save(toXlsx(result, compareOn, def.title, sub), "xlsx")}>
            <FileSpreadsheet className="size-4" /> Excel
          </button>
          <button type="button" className={BTN} onClick={() => window.print()}>
            <Printer className="size-4" /> Print
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {result.kpis.map((k) => {
          const d = compareOn ? change(k.value, k.prev) : null;
          return (
            <div key={k.id} className={`${CARD} min-w-0 px-4 py-3.5`}>
              <p className="truncate text-[12.5px] text-muted-foreground">{k.label}</p>
              <p className="mt-1.5 truncate text-[22px] leading-none font-bold tracking-[-0.03em] tabular-nums">{fmtBig(k.value, k.fmt)}</p>
              <div className="mt-2 flex min-h-[22px] min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
                {d !== null && <Delta value={d} good={k.good} />}
                {k.sub && <span className="truncate">{k.sub}</span>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em]">All records</h2>
          <span className="text-[12.5px] text-muted-foreground">
            {rows.length.toLocaleString("en-PK")} {rows.length === 1 ? "row" : "rows"}
          </span>
          <label className={`${SEARCH_BOX} ml-auto h-10 w-full sm:w-[280px] print:hidden`}>
            <Search className={`${SEARCH_ICON}`} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search records" aria-label="Search records" className={`${SEARCH_INPUT}`} />
          </label>
        </div>
        {/* the table is its own card: the header band runs edge to edge into the rounded corners */}
        <div className={`${CARD} overflow-clip`}>{rows.length ? <ReportTable key={def.id} result={table} compare={compareOn} onDrill={() => {}} full /> : <p className="py-10 text-center text-[13.5px] text-muted-foreground">Nothing matches “{query}”.</p>}</div>
        <p className="mt-3 px-1 text-[12.5px] text-muted-foreground">{result.note}</p>
      </div>
    </div>
  );
}
