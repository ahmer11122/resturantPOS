"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, DatabaseZap, Download, FileSpreadsheet, Lock, Printer, Search } from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Skeleton } from "@/components/ui/skeleton";
import { downloadReportExport, useLiveReport } from "@/hooks/use-reports-query";
import {
  autoGroup,
  canAccessReport,
  presetRange,
  rangeText,
  reportById,
  REPORTS,
  type Compare,
  type ReportDaypart,
} from "@/lib/report-defs";
import type { Channel, Range } from "@/lib/reports-data";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import { change, fmtBig } from "./report-format";
import { Delta } from "./report-kpis";
import { ReportTable } from "./report-table";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";

const BTN =
  "inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";
const CARD = "rounded-[20px] border border-[#ece8e4] bg-white dark:border-white/[0.08] dark:bg-card";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VALID_CHANNELS = new Set<string>(["dine-in", "takeaway", "delivery", "foodpanda"]);
const VALID_DAYPARTS = new Set<string>(["lunch", "afternoon", "dinner", "late"]);

/**
 * Full-page table view for one live report (/reports/details?report=expenses&from=...&to=...).
 * Enforces real session permissions and shows "Not yet connected to live data" for unconnected IDs.
 */
export function ReportDetails() {
  const params = useSearchParams();
  const { now, branch } = useDashboard();
  const session = useSession();
  const [query, setQuery] = useState("");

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

  const from = params.get("from");
  const to = params.get("to");
  const range: Range | null = now
    ? from && to && DAY.test(from) && DAY.test(to)
      ? { from, to }
      : presetRange("7d", now)
    : null;
  const rawCmp = params.get("compare");
  const compare: Compare =
    rawCmp === "none" || rawCmp === "lastYear" || rawCmp === "previous" ? rawCmp : "previous";
  const supportedFilters = def.filters ?? [];
  const rawChannels = params.get("channels")?.split(",").map((s) => s.trim()).filter((s): s is Channel => VALID_CHANNELS.has(s)) ?? [];
  const rawStaffIds = params.get("staffIds")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const rawCategories = params.get("categories")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const rawDayparts = params.get("dayparts")?.split(",").map((s) => s.trim()).filter((s): s is ReportDaypart => VALID_DAYPARTS.has(s)) ?? [];

  const channels = supportedFilters.includes("channels") ? [...new Set(rawChannels)] : [];
  const staffIds = supportedFilters.includes("staff") ? [...new Set(rawStaffIds)] : [];
  const categories = supportedFilters.includes("categories") ? [...new Set(rawCategories)] : [];
  const dayparts = supportedFilters.includes("dayparts") ? [...new Set(rawDayparts)] : [];

  const allowed = canAccessReport(session?.perms, def.id);
  const isLive = Boolean(def.live && !def.locked);

  const liveQuery = useLiveReport({
    reportId: def.id,
    from: range?.from,
    to: range?.to,
    compare,
    groupBy: range ? autoGroup(range) : "day",
    channels,
    staffIds,
    categories,
    dayparts,
  });

  if (!now || !range || session === undefined) {
    return <Skeleton className="h-[420px] w-full rounded-[20px]" />;
  }

  if (!allowed) {
    return (
      <div className="flex flex-col items-start gap-4">
        {backLink}
        <p className="flex items-center gap-2 text-[14px] text-muted-foreground">
          <Lock className="size-4" /> Your account does not have permission to open this report.
        </p>
      </div>
    );
  }

  if (!isLive) {
    return (
      <div className="flex flex-col items-start gap-4">
        {backLink}
        <section className={`${CARD} grid w-full place-items-center px-6 py-16 text-center`}>
          <span className="grid size-12 place-items-center rounded-2xl bg-[#fff4ed] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
            <DatabaseZap className="size-5" />
          </span>
          <p className="mt-3 text-[16px] font-semibold">Not yet connected to live data</p>
          <p className="mt-1 max-w-md text-[13.5px] text-muted-foreground">
            {def.title} is not backed by live SQLite data yet.
          </p>
        </section>
      </div>
    );
  }

  if (liveQuery.isError) {
    return (
      <div className="flex flex-col items-start gap-4">
        {backLink}
        <section className={`${CARD} grid w-full place-items-center px-6 py-16 text-center`}>
          <p className="text-[16px] font-semibold text-[#b91c1c] dark:text-red-400">
            Could not load {def.title}
          </p>
          <p className="mt-1 max-w-md text-[13.5px] text-muted-foreground">
            {liveQuery.error instanceof Error ? liveQuery.error.message : "Server error"}
          </p>
          <button type="button" onClick={() => void liveQuery.refetch()} className={`${BTN} mt-4`}>
            Retry
          </button>
        </section>
      </div>
    );
  }

  if (liveQuery.isLoading || !liveQuery.data) {
    return (
      <div className="space-y-4">
        {backLink}
        <Skeleton className="h-[420px] w-full rounded-[20px]" />
      </div>
    );
  }

  const result = liveQuery.data.result;
  const compareOn = Boolean(liveQuery.data.prevRange);
  const q = query.trim().toLowerCase();
  const rows = q
    ? result.rows.filter((r) =>
        [r.label, r.sub, ...Object.values(r.cells)].join(" ").toLowerCase().includes(q),
      )
    : result.rows;
  const table = {
    ...result,
    rows: rows.map((r) => ({ ...r, drill: undefined })),
    total: q ? undefined : result.total,
  };
  const sub = rangeText(range);

  const exportFile = async (format: "csv" | "xlsx") => {
    try {
      await downloadReportExport({
        reportId: def.id,
        format,
        from: range.from,
        to: range.to,
        compare,
        groupBy: liveQuery.data.groupBy,
        channels,
        staffIds,
        categories,
        dayparts,
      });
    } catch (err) {
      toast.error("Could not export report", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    }
  };

  return (
    <div className="pb-6">
      {backLink}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] leading-tight font-bold tracking-[-0.03em]">{def.title}</h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            {sub} · {branch.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" className={BTN} onClick={() => void exportFile("csv")}>
            <Download className="size-4" /> CSV
          </button>
          <button type="button" className={BTN} onClick={() => void exportFile("xlsx")}>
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
              <p className="mt-1.5 truncate text-[22px] leading-none font-bold tracking-[-0.03em] tabular-nums">
                {fmtBig(k.value, k.fmt)}
              </p>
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
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search records"
              aria-label="Search records"
              className={`${SEARCH_INPUT}`}
            />
          </label>
        </div>
        <div className={`${CARD} overflow-clip`}>
          {rows.length ? (
            <ReportTable key={def.id} result={table} compare={compareOn} onDrill={() => {}} full />
          ) : (
            <p className="py-10 text-center text-[13.5px] text-muted-foreground">
              {q ? `Nothing matches “${query}”.` : "No records in this date range."}
            </p>
          )}
        </div>
        <p className="mt-3 px-1 text-[12.5px] text-muted-foreground">{result.note}</p>
      </div>
    </div>
  );
}
