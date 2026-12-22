"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Popover } from "radix-ui";
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCopy,
  DatabaseZap,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  Lock,
  Mail,
  MailPlus,
  Printer,
  ReceiptText,
  ShieldCheck,
  Star,
  Table2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { downloadReportExport, useLiveReport } from "@/hooks/use-reports-query";
import { readJson, writeJson } from "@/lib/persist";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/use-settings";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  autoGroup,
  canAccessReport,
  CATEGORIES,
  clock,
  compareRange,
  LIVE_REPORT_IDS,
  PRESETS,
  presetRange,
  rangeText,
  reportById,
  REPORTS,
  type Compare,
  type GroupBy,
  type Preset,
  type Row,
} from "@/lib/report-defs";
import {
  hourLabel,
  type Channel,
  type Daypart,
  type Range,
  type ReportFilter,
} from "@/lib/reports-data";
import { printThermal, toCsv } from "./report-export";
import { FilterBar } from "./report-filters";
import { ReportLibrary } from "./report-library";
import { StoryReport } from "./story-report";
import { loadSchedules, nextEmailText, ScheduleDialog, type Schedule } from "./schedule-dialog";
import { ScreenHeading } from "@/components/screen-heading";

const PINS_KEY = "spice-route.report-pins";
const LAST_KEY = "spice-route.report-last";
const DEFAULT_PINS = ["sales-summary", "z-report", "payment-methods"];

const QUICK_LIVE_REPORTS = [
  { id: "sales-summary", label: "Sales summary" },
  { id: "payment-methods", label: "Payment methods" },
  { id: "z-report", label: "Z-Report" },
  { id: "tax-summary", label: "Tax summary" },
  { id: "stock-levels", label: "Stock levels" },
  { id: "expenses", label: "Expenses" },
] as const;

interface View {
  preset: Preset;
  range: Range | null;
  groupBy: GroupBy | null;
  hour?: number;
}

const minutesOf = (t: string) => {
  const [h, m] = (t || "04:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

const OUTLINE =
  "inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold whitespace-nowrap transition-colors hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";
const ICON_BTN =
  "grid size-[38px] place-items-center rounded-[11px] border border-[#ece8e4] bg-white text-[#44403c] transition-colors hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/80";

/**
 * Reports: preserves all 41 report IDs in the library. The 12 core reports load live
 * indexed SQLite queries with real session RBAC; the remaining 29 clearly show
 * "Not yet connected to live data" without ever showing fake demo figures.
 */
export function ReportsScreen() {
  const { now, branch, setBranchId } = useDashboard();
  const session = useSession();
  const settings = useSettings();
  const [reportId, setReportId] = useState("sales-summary");
  const [view, setView] = useState<View>({ preset: "7d", range: null, groupBy: null });
  const [trail, setTrail] = useState<View[]>([]);
  const [compare, setCompare] = useState<Compare>("previous");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [dayparts, setDayparts] = useState<Daypart[]>([]);
  const [users, setUsers] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [metric, setMetric] = useState<string | null>(null);
  const [pins, setPins] = useState<string[]>(DEFAULT_PINS);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [scheduling, setScheduling] = useState(false);
  const router = useRouter();
  const [libOpen, setLibOpen] = useState(false);

  // Restore user preferences (pins, last opened, schedules) via src/lib/persist.ts
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPins((readJson<string[]>(PINS_KEY) ?? DEFAULT_PINS).filter((id) => REPORTS.some((r) => r.id === id)));
    setSchedules(loadSchedules());
    const q = new URLSearchParams(window.location.search);
    const last = q.get("report") ?? readJson<string>(LAST_KEY);
    if (last && REPORTS.some((r) => r.id === last)) setReportId(last);
    const from = q.get("from");
    const to = q.get("to");
    const cmp = q.get("compare");
    if (from && to) setView({ preset: "custom", range: { from, to }, groupBy: null });
    if (cmp === "previous" || cmp === "lastYear" || cmp === "none") setCompare(cmp);
  }, []);

  // Ctrl K opens the report switcher
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setLibOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const def = reportById(reportId);
  const isLive = Boolean(def.live && !def.locked);
  const allowed = canAccessReport(session?.perms, def.id);
  const range = useMemo(
    () =>
      now
        ? view.preset === "custom" && view.range
          ? view.range
          : presetRange(view.preset === "custom" ? "7d" : view.preset, now)
        : null,
    [now, view],
  );
  const groupBy = view.groupBy ?? (range ? autoGroup(range) : "day");
  const effectiveGroup = def.groups
    ? def.groups.includes(groupBy)
      ? groupBy
      : range && def.groups.includes(autoGroup(range))
        ? autoGroup(range)
        : def.groups[0]
    : groupBy === "bill"
      ? "day"
      : groupBy;

  const liveQuery = useLiveReport({
    reportId: def.id,
    from: range?.from,
    to: range?.to,
    compare,
    groupBy: effectiveGroup,
    channels,
  });

  const result = isLive && allowed ? (liveQuery.data?.result ?? null) : null;
  const prevRange = liveQuery.data?.prevRange ?? (range ? compareRange(range, compare) : null);
  const compareOn = Boolean(prevRange);
  const cutoff = minutesOf(settings.dayCloses);
  const filter: ReportFilter = useMemo(
    () => ({
      branches: ["gulberg"],
      channels,
      dayparts,
      users,
      categories: cats,
      cutoff,
    }),
    [channels, dayparts, users, cats, cutoff],
  );

  const pinned = pins.includes(reportId);
  const roleLabel = session?.member?.title ?? session?.member?.role ?? "Staff";

  const detailsUrl = (id: string) => {
    const q = new URLSearchParams({ report: id, back: reportId, compare });
    if (range) {
      q.set("from", range.from);
      q.set("to", range.to);
    }
    if (channels.length) q.set("channels", channels.join(","));
    return `/reports/details?${q}`;
  };

  const pick = (id: string) => {
    setTrail([]);
    setReportId(id);
    setMetric(null);
    setLibOpen(false);
    writeJson(LAST_KEY, id);
  };
  const go = (next: View) => {
    setTrail([]);
    setView(next);
  };
  const drill = (r: Row) => {
    if (!r.drill) return;
    setTrail((t) => [...t, view]);
    setView({ preset: "custom", range: r.drill.range, groupBy: r.drill.groupBy, hour: r.drill.hour });
  };
  const back = () => {
    const prev = trail.at(-1);
    if (!prev) return;
    setTrail((t) => t.slice(0, -1));
    setView(prev);
  };
  const togglePin = () => {
    const next = pinned ? pins.filter((p) => p !== reportId) : [...pins, reportId];
    setPins(next);
    writeJson(PINS_KEY, next);
    toast.success(pinned ? "Unpinned" : "Pinned", {
      description: pinned
        ? `${def.title} left your pinned reports.`
        : `${def.title} now sits at the top of the list.`,
    });
  };

  const handleExport = async (format: "csv" | "xlsx") => {
    if (!range || !isLive || !allowed) return;
    try {
      const filename = await downloadReportExport({
        reportId: def.id,
        format,
        from: range.from,
        to: range.to,
        compare,
        groupBy: effectiveGroup,
        channels,
      });
      toast.success(format === "xlsx" ? "Excel file downloaded" : "CSV downloaded", {
        description: filename,
      });
    } catch (err) {
      toast.error("Could not export report", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    }
  };

  const thermal = () => {
    if (!result || !now) return;
    const ok = printThermal(result, {
      title,
      sub,
      shop: settings.receiptName || settings.name || "Spice Route",
      paper: settings.paper,
      printedAt: `${now.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${clock(now.getHours() * 60 + now.getMinutes())}`,
    });
    if (!ok) {
      toast.error("Pop-up blocked", {
        description: "Allow pop-ups for this site to print to the receipt printer.",
      });
    }
  };

  const copyTable = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(toCsv(result, compareOn).replace(/,/g, "\t"));
      toast.success("Table copied", { description: "Paste it into Excel or Google Sheets." });
    } catch {
      toast.error("Could not copy", {
        description: "Your browser blocked the clipboard. Use Download CSV instead.",
      });
    }
  };
  const print = () => window.print();

  const branchLabel = branch.name;
  const title = view.groupBy === "bill" && view.hour !== undefined
    ? `${def.title} · bills ${hourLabel(view.hour)} – ${hourLabel(view.hour + 1)}`
    : def.title;
  const sub = range
    ? `${branchLabel} · ${rangeText(range)}${compareOn && prevRange ? ` · compared with ${rangeText(prevRange)}` : ""}`
    : "";

  const library = (cls?: string) => (
    <ReportLibrary
      key={reportId}
      current={reportId}
      pins={pins}
      onPick={pick}
      nextEmail={schedules.length ? nextEmailText(schedules) : null}
      perms={session?.perms}
      className={cls}
    />
  );

  const actions = (
    <>
      <span className="mr-1 hidden items-center gap-1.5 text-[12.5px] whitespace-nowrap text-muted-foreground 2xl:flex">
        <span className="size-[7px] rounded-full bg-[#22c55e] shadow-[0_0_0_3px_#dcfce7] dark:shadow-[0_0_0_3px_rgba(34,197,94,0.2)]" />
        Live SQLite data
      </span>
      <button type="button" onClick={print} className={ICON_BTN} aria-label="Print report" title="Print">
        <Printer className="size-4" />
      </button>
      <button type="button" onClick={() => setScheduling(true)} className={ICON_BTN} aria-label="Email this report" title="Email this report on a schedule">
        <MailPlus className="size-4" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={!result}
            className="inline-flex h-[34px] items-center gap-2 rounded-full bg-[#ea580c] px-[13px] text-[13px] font-semibold text-white shadow-[0_10px_20px_-12px_rgba(234,88,12,0.8)] transition-colors hover:bg-[#c2410c] disabled:opacity-50"
          >
            <Download className="size-4" /> Export <ChevronDown className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60 rounded-[14px] p-1.5">
          <DropdownMenuItem onSelect={() => void handleExport("xlsx")} className="gap-2.5 rounded-[9px] py-2">
            <FileSpreadsheet className="size-4" /> Excel workbook (.xlsx)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void handleExport("csv")} className="gap-2.5 rounded-[9px] py-2">
            <Table2 className="size-4" /> CSV file
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={print} className="gap-2.5 rounded-[9px] py-2">
            <FileText className="size-4" /> Save as PDF
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={thermal} className="gap-2.5 rounded-[9px] py-2">
            <ReceiptText className="size-4" /> Thermal print ({settings.paper} mm)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={copyTable} className="gap-2.5 rounded-[9px] py-2">
            <ClipboardCopy className="size-4" /> Copy table
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setScheduling(true)} className="gap-2.5 rounded-[9px] py-2">
            <Mail className="size-4" /> Email on a schedule
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  const category = CATEGORIES.find((c) => c.id === def.category);

  return (
    <div className="report-print h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:scroll-pt-[5.5rem] md:pt-[5.5rem] print:h-auto print:overflow-visible">
      <div className="p-4 sm:p-6 md:px-px md:pt-px print:p-0">
        {/* page header */}
        <div className="flex flex-wrap items-end gap-x-[18px] gap-y-3 print:hidden">
          <ScreenHeading
            trail={[{ label: "Finance" }, { label: "Reports" }]}
            title="Reports"
            description="Sales, payments and day-end figures"
          />
          <Popover.Root open={libOpen} onOpenChange={setLibOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label="Switch report"
                className="inline-flex h-11 max-w-full items-center gap-2.5 rounded-[14px] border border-[#ece8e4] bg-white pr-2 pl-3.5 text-[14px] font-semibold shadow-[0_6px_16px_-12px_rgba(28,25,23,0.4)] transition-colors outline-none hover:border-[#dcd5cf] data-[state=open]:border-[#f26b2a]/45 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <span className="flex items-center gap-1.5 font-medium text-muted-foreground">
                  <LayoutGrid className="size-4" />
                  {category?.label}
                  <ChevronRight className="size-[13px]" />
                </span>
                <span className="truncate">{def.title}</span>
                {isLive ? (
                  <span className="rounded-full bg-[#ecfdf3] px-2 py-0.5 text-[11px] font-semibold text-[#15803d] dark:bg-green-500/15 dark:text-green-400">
                    Live
                  </span>
                ) : (
                  <span className="rounded-full bg-[#f5f5f4] px-2 py-0.5 text-[11px] font-semibold text-[#78716c] dark:bg-white/10 dark:text-white/60">
                    Not live
                  </span>
                )}
                <ChevronsUpDown className="size-4 text-muted-foreground" />
                <kbd className="ml-1 hidden rounded-[6px] border border-[#ece8e4] bg-[#faf8f5] px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted-foreground sm:inline dark:border-white/10 dark:bg-white/[0.04]">
                  Ctrl K
                </kbd>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                sideOffset={8}
                collisionPadding={12}
                className="z-50 max-h-[min(640px,calc(100svh-140px))] w-[340px] overflow-y-auto rounded-[18px] bg-popover p-3.5 text-popover-foreground shadow-[0_18px_50px_-12px_rgba(28,25,23,0.25)] ring-1 ring-black/[0.07] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 dark:ring-white/10"
              >
                {library()}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <span className="flex-1" />
          <div className="flex flex-wrap items-center gap-2">
            {/* Read-only indicator of the signed-in member's real server role */}
            <span
              className={cn(OUTLINE, "cursor-default text-muted-foreground hover:bg-white dark:hover:bg-white/[0.04]")}
              title="Access enforced by server session permissions"
            >
              <ShieldCheck className="size-4" /> {roleLabel}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={OUTLINE}>
                  <Star className={cn("size-4", pinned && "fill-[#fcd34d] text-[#f59e0b]")} /> Pinned · {pins.length}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 rounded-[14px] p-1.5">
                {pins.map((id) => (
                  <DropdownMenuItem
                    key={id}
                    onSelect={() => pick(id)}
                    className={cn(
                      "gap-2.5 rounded-[9px] py-2",
                      id === reportId && "font-semibold text-[#c2410c] dark:text-[#fdba74]",
                    )}
                  >
                    <Star className="size-4 fill-[#fcd34d] text-[#f59e0b]" /> {reportById(id).title}
                  </DropdownMenuItem>
                ))}
                {!def.locked && (
                  <>
                    {pins.length > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={togglePin} className="gap-2.5 rounded-[9px] py-2">
                      <Star className="size-4" /> {pinned ? `Unpin ${def.title}` : `Pin ${def.title}`}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button" onClick={() => setScheduling(true)} className={OUTLINE}>
              <Mail className="size-4" /> Scheduled emails{schedules.length ? ` · ${schedules.length}` : ""}
            </button>
          </div>
        </div>

        {/* print header */}
        <div className="hidden print:block">
          <h2 className="text-[22px] font-bold tracking-[-0.03em]">{title}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{sub}</p>
        </div>

        {isLive && allowed && range && now && (
          <div className="mt-5">
            <FilterBar
              preset={view.preset}
              range={range}
              prevRange={prevRange}
              today={now}
              compare={compare}
              branchId={branch.id}
              channels={channels}
              dayparts={dayparts}
              onPreset={(p) => go({ preset: p, range: null, groupBy: null })}
              onCustom={(r) => go({ preset: "custom", range: r, groupBy: null })}
              onCompare={setCompare}
              onBranch={setBranchId}
              onChannels={setChannels}
              onDayparts={setDayparts}
              users={users}
              onUsers={setUsers}
              categories={cats}
              onCategories={setCats}
              dayCloses={clock(cutoff)}
              liveOnly
              right={actions}
            />
          </div>
        )}

        {!allowed ? (
          <section className="mt-5 grid place-items-center rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-14 place-items-center rounded-2xl bg-[#faf8f5] text-[#a8a29e] ring-1 ring-[#ece8e4] dark:bg-white/[0.04] dark:ring-white/10">
              <Lock className="size-6" />
            </span>
            <p className="mt-4 text-[16px] font-semibold">
              {roleLabel} can&apos;t open {def.title}
            </p>
            <p className="mt-1.5 max-w-md text-[13.5px] text-muted-foreground">
              Your account doesn&apos;t have permission for this report. Ask a manager to update access in Settings → Staff &amp; permissions.
            </p>
            {(() => {
              const first = REPORTS.find((r) => r.live && canAccessReport(session?.perms, r.id));
              return first ? (
                <button type="button" onClick={() => pick(first.id)} className={cn(OUTLINE, "mt-5")}>
                  Open {first.title} instead
                </button>
              ) : null;
            })()}
          </section>
        ) : !isLive ? (
          <section className="mt-5 grid place-items-center rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-14 place-items-center rounded-2xl bg-[#fff4ed] text-[#c2410c] ring-1 ring-[#fbd9c2] dark:bg-[#f26b2a]/15 dark:text-[#fdba74] dark:ring-[#f26b2a]/30">
              <DatabaseZap className="size-6" />
            </span>
            <p className="mt-4 text-[16px] font-semibold">Not yet connected to live data</p>
            <p className="mt-1.5 max-w-lg text-[13.5px] text-muted-foreground">
              <b>{def.title}</b> is preserved in the report catalogue, but isn&apos;t backed by a live SQLite query yet. To avoid showing simulated numbers as real data, open one of the 12 live reports below.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {QUICK_LIVE_REPORTS.filter((q) => canAccessReport(session?.perms, q.id)).map((q) => (
                <button key={q.id} type="button" onClick={() => pick(q.id)} className={OUTLINE}>
                  {q.label}
                </button>
              ))}
            </div>
          </section>
        ) : liveQuery.isError ? (
          <section className="mt-5 grid place-items-center rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <p className="text-[16px] font-semibold text-[#b91c1c] dark:text-red-400">
              Could not load {def.title}
            </p>
            <p className="mt-1.5 max-w-md text-[13.5px] text-muted-foreground">
              {liveQuery.error instanceof Error ? liveQuery.error.message : "Server error"}
            </p>
            <button type="button" onClick={() => void liveQuery.refetch()} className={cn(OUTLINE, "mt-5")}>
              Retry
            </button>
          </section>
        ) : !result || !range || !now ? (
          <div className="mt-4 space-y-4">
            <Skeleton className="h-[230px] rounded-[24px]" />
            <div className="grid gap-4 xl:grid-cols-3">
              <Skeleton className="h-[370px] rounded-[20px] xl:col-span-2" />
              <Skeleton className="h-[370px] rounded-[20px]" />
            </div>
          </div>
        ) : (
          <StoryReport
            details={(id) =>
              LIVE_REPORT_IDS.has(id) && canAccessReport(session?.perms, id)
                ? () => router.push(detailsUrl(id))
                : undefined
            }
            def={def}
            result={result}
            range={range}
            prevRange={prevRange}
            now={now}
            filter={filter}
            metric={metric}
            onMetric={setMetric}
            group={effectiveGroup}
            onGroup={def.groups ? (g) => setView((v) => ({ ...v, groupBy: g, hour: undefined })) : null}
            backTo={
              trail.length
                ? trail.at(-1)!.preset === "custom" && trail.at(-1)!.range
                  ? rangeText(trail.at(-1)!.range!)
                  : (PRESETS.find((x) => x.id === trail.at(-1)!.preset)?.label ?? "the full range")
                : null
            }
            onBack={back}
            onDrill={drill}
            onCsv={() => void handleExport("csv")}
          />
        )}
      </div>

      {scheduling && (
        <ScheduleDialog
          open
          onClose={() => setScheduling(false)}
          reportId={isLive ? reportId : "sales-summary"}
          schedules={schedules}
          onChange={setSchedules}
        />
      )}
    </div>
  );
}
