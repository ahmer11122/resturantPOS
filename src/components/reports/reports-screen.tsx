"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Popover } from "radix-ui";
import { ChevronDown, ChevronRight, ChevronsUpDown, ClipboardCopy, Download, FileSpreadsheet, FileText, LayoutGrid, LayoutTemplate, Lock, Mail, MailPlus, Printer, ReceiptText, ShieldCheck, Star, Table2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { readJson, writeJson } from "@/lib/persist";
import { useSettings } from "@/lib/use-settings";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { autoGroup, canOpen, CATEGORIES, clock, compareRange, PRESETS, presetRange, rangeText, reportById, REPORTS, runReport, VIEWER_ROLES, type Compare, type GroupBy, type Preset, type Row, type ViewerRole } from "@/lib/report-defs";
import { BRANCH_KEYS, hourLabel, keyOf, type BranchKey, type Channel, type Daypart, type Range, type ReportFilter } from "@/lib/reports-data";
import { printThermal, toCsv, toXlsx } from "./report-export";
import { FilterBar } from "./report-filters";
import { ReportLibrary } from "./report-library";
import { RefundsDashboard } from "./refunds-dashboard";
import { StoryReport } from "./story-report";
import { loadSchedules, nextEmailText, ScheduleDialog, type Schedule } from "./schedule-dialog";
import { ScreenHeading } from "@/components/screen-heading";

const PINS_KEY = "spice-route.report-pins";
const LAST_KEY = "spice-route.report-last";
const ROLE_KEY = "spice-route.report-role";
const DEFAULT_PINS = ["kpi-dashboard", "z-report", "item-sales"];

interface View {
  preset: Preset;
  range: Range | null;
  groupBy: GroupBy | null;
  /** with groupBy "bill": the hour whose bills are open */
  hour?: number;
}

/** "04:00" → minutes after midnight */
const minutesOf = (t: string) => {
  const [h, m] = (t || "04:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

const OUTLINE = "inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold whitespace-nowrap transition-colors hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";
const ICON_BTN = "grid size-[38px] place-items-center rounded-[11px] border border-[#ece8e4] bg-white text-[#44403c] transition-colors hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/80";

/**
 * Reports: a library of reports on the left and the open report on the right, with its dates,
 * comparison and filters, headline figures, chart and table. Rows of a report over time open the
 * period below them (a week opens its days, a day its hours).
 */
export function ReportsScreen() {
  const { now, branch, setBranchId } = useDashboard();
  const settings = useSettings();
  const [reportId, setReportId] = useState("sales-summary");
  const [view, setView] = useState<View>({ preset: "7d", range: null, groupBy: null });
  const [trail, setTrail] = useState<View[]>([]);
  const [compare, setCompare] = useState<Compare>("previous");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [dayparts, setDayparts] = useState<Daypart[]>([]);
  const [users, setUsers] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [role, setRole] = useState<ViewerRole>("owner");
  const [metric, setMetric] = useState<string | null>(null);
  const [pins, setPins] = useState<string[]>(DEFAULT_PINS);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [scheduling, setScheduling] = useState(false);
  const router = useRouter();
  const [libOpen, setLibOpen] = useState(false);

  // what the browser remembers between visits
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPins((readJson<string[]>(PINS_KEY) ?? DEFAULT_PINS).filter((id) => REPORTS.some((r) => r.id === id)));
    const savedRole = readJson<ViewerRole>(ROLE_KEY);
    if (savedRole && VIEWER_ROLES.some((r) => r.id === savedRole)) setRole(savedRole);
    setSchedules(loadSchedules());
    // a link can open a report directly: /reports?report=refunds
    const last = new URLSearchParams(window.location.search).get("report") ?? readJson<string>(LAST_KEY);
    if (last && REPORTS.some((r) => r.id === last)) setReportId(last);
    // coming back from a details page keeps the dates that were open
    const q = new URLSearchParams(window.location.search);
    const from = q.get("from"),
      to = q.get("to"),
      cmp = q.get("compare");
    if (from && to) setView({ preset: "custom", range: { from, to }, groupBy: null });
    if (cmp) setCompare(cmp as Compare);
  }, []);

  // Ctrl K on this screen opens the report switcher (before the top bar's search sees it)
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
  const range = useMemo(() => (now ? (view.preset === "custom" && view.range ? view.range : presetRange(view.preset === "custom" ? "7d" : view.preset, now)) : null), [now, view]);
  const groupBy = view.groupBy ?? (range ? autoGroup(range) : "day");
  const billView = view.groupBy === "bill" && view.hour !== undefined;
  const branchKeys: BranchKey[] = branch.id === "all" ? BRANCH_KEYS : [branch.id as BranchKey];
  const cutoff = minutesOf(settings.dayCloses);
  const filter: ReportFilter = useMemo(
    () => ({ branches: branchKeys, channels, dayparts, users, categories: cats, cutoff }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [branch.id, channels, dayparts, users, cats, cutoff],
  );
  const allowed = canOpen(role, def.category);

  // today's figures move hour by hour, so the report reruns when the hour turns (not on every clock tick)
  const hourKey = now ? `${keyOf(now)}T${now.getHours()}` : null;
  const result = useMemo(
    () => (range && now && def.build && allowed ? runReport(def, { range, compare: billView ? "none" : compare, groupBy, filter, now, hour: view.hour }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [def, range, compare, groupBy, view.hour, filter, hourKey, allowed],
  );
  const effectiveGroup = billView ? "bill" : def.groups ? (def.groups.includes(groupBy) ? groupBy : range && def.groups.includes(autoGroup(range)) ? autoGroup(range) : def.groups[0]) : groupBy;
  const prevRange = range && !billView ? compareRange(range, compare) : null;
  const compareOn = !!prevRange;
  const pinned = pins.includes(reportId);
  /** the address of a report's own page, carrying these dates and filters */
  const detailsUrl = (id: string) => {
    const q = new URLSearchParams({ report: id, back: reportId, compare });
    if (range) {
      q.set("from", range.from);
      q.set("to", range.to);
    }
    for (const [key, list] of Object.entries({ channels, dayparts, users, categories: cats })) if (list.length) q.set(key, list.join(","));
    return `/reports/details?${q}`;
  };

  const pick = (id: string) => {
    // a bill list belongs to the report it was opened from: go back to the top first
    if (billView && trail.length) {
      setView(trail[0]);
      setTrail([]);
    }
    setReportId(id);
    setMetric(null);
    setLibOpen(false);
    writeJson(LAST_KEY, id);
  };
  const go = (next: View) => (setTrail([]), setView(next));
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
    toast.success(pinned ? "Unpinned" : "Pinned", { description: pinned ? `${def.title} left your pinned reports.` : `${def.title} now sits at the top of the list.` });
  };

  const fileName = range ? `${def.id}${billView ? `-bills-${hourLabel(view.hour!).replace(" ", "")}` : ""}-${range.from}${range.to !== range.from ? `-to-${range.to}` : ""}` : def.id;
  const save = (blob: Blob, ext: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileName}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const downloadCsv = () => {
    if (!result) return;
    save(new Blob(["\ufeff" + toCsv(result, compareOn)], { type: "text/csv;charset=utf-8" }), "csv");
    toast.success("CSV downloaded", { description: `${def.title} · ${result.rows.length} rows.` });
  };
  const downloadXlsx = () => {
    if (!result) return;
    save(toXlsx(result, compareOn, title, sub), "xlsx");
    toast.success("Excel file downloaded", { description: `${def.title} · ${result.rows.length} rows, with totals and number formats.` });
  };
  const thermal = () => {
    if (!result || !now) return;
    const ok = printThermal(result, { title, sub, shop: settings.receiptName || settings.name || "Spice Route", paper: settings.paper, printedAt: `${now.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${clock(now.getHours() * 60 + now.getMinutes())}` });
    if (!ok) toast.error("Pop-up blocked", { description: "Allow pop-ups for this site to print to the receipt printer." });
  };
  const copyTable = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(toCsv(result, compareOn).replace(/,/g, "\t"));
      toast.success("Table copied", { description: "Paste it into Excel or Google Sheets." });
    } catch {
      toast.error("Could not copy", { description: "Your browser blocked the clipboard. Use Download CSV instead." });
    }
  };
  const print = () => window.print();

  const branchLabel = branch.id === "all" ? "All branches" : branch.name;
  const title = billView ? `${def.title} · bills ${hourLabel(view.hour!)} – ${hourLabel(view.hour! + 1)}` : def.title;
  const sub = range ? `${branchLabel} · ${rangeText(range)}${compareOn ? ` · compared with ${rangeText(prevRange!)}` : ""}${users.length ? ` · ${users.join(", ")}` : ""}` : "";
  const roleInfo = VIEWER_ROLES.find((r) => r.id === role)!;

  const library = (cls?: string) => <ReportLibrary key={reportId} current={reportId} pins={pins} onPick={pick} nextEmail={schedules.length ? nextEmailText(schedules) : null} role={role} className={cls} />;

  const actions = (
    <>
      <span className="mr-1 hidden items-center gap-1.5 text-[12.5px] whitespace-nowrap text-muted-foreground 2xl:flex">
        <span className="size-[7px] rounded-full bg-[#22c55e] shadow-[0_0_0_3px_#dcfce7] dark:shadow-[0_0_0_3px_rgba(34,197,94,0.2)]" />
        {range && range.to === (now ? keyOf(now) : "") ? "Live · today updates as bills close" : "Closed days · final figures"}
      </span>
      <button type="button" onClick={print} className={ICON_BTN} aria-label="Print report" title="Print">
        <Printer className="size-4" />
      </button>
      <button type="button" onClick={() => setScheduling(true)} className={ICON_BTN} aria-label="Email this report" title="Email this report on a schedule">
        <MailPlus className="size-4" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" disabled={!result} className="inline-flex h-[34px] items-center gap-2 rounded-full bg-[#ea580c] px-[13px] text-[13px] font-semibold text-white shadow-[0_10px_20px_-12px_rgba(234,88,12,0.8)] transition-colors hover:bg-[#c2410c] disabled:opacity-50">
            <Download className="size-4" /> Export <ChevronDown className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60 rounded-[14px] p-1.5">
          <DropdownMenuItem onSelect={downloadXlsx} className="gap-2.5 rounded-[9px] py-2">
            <FileSpreadsheet className="size-4" /> Excel workbook (.xlsx)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={downloadCsv} className="gap-2.5 rounded-[9px] py-2">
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
    <div className="report-print h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] print:h-auto print:overflow-visible">
      <div className="p-4 sm:p-6 md:px-px md:pt-px print:p-0">
        {/* page header: title, the report switcher, and the page actions */}
        <div className="flex flex-wrap items-end gap-x-[18px] gap-y-3 print:hidden">
          <ScreenHeading trail={[{ label: "Finance" }, { label: "Reports" }]} title="Reports" description="Sales, payments and day-end figures" />
          <Popover.Root open={libOpen} onOpenChange={setLibOpen}>
            <Popover.Trigger asChild>
              <button type="button" aria-label="Switch report" className="inline-flex h-11 max-w-full items-center gap-2.5 rounded-[14px] border border-[#ece8e4] bg-white pr-2 pl-3.5 text-[14px] font-semibold shadow-[0_6px_16px_-12px_rgba(28,25,23,0.4)] transition-colors outline-none hover:border-[#dcd5cf] data-[state=open]:border-[#f26b2a]/45 dark:border-white/10 dark:bg-white/[0.04]">
                <span className="flex items-center gap-1.5 font-medium text-muted-foreground">
                  <LayoutGrid className="size-4" />
                  {category?.label}
                  <ChevronRight className="size-[13px]" />
                </span>
                <span className="truncate">{def.title}</span>
                <ChevronsUpDown className="size-4 text-muted-foreground" />
                <kbd className="ml-1 hidden rounded-[6px] border border-[#ece8e4] bg-[#faf8f5] px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted-foreground sm:inline dark:border-white/10 dark:bg-white/[0.04]">Ctrl K</kbd>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="start" sideOffset={8} collisionPadding={12} className="z-50 max-h-[min(640px,calc(100svh-140px))] w-[340px] overflow-y-auto rounded-[18px] bg-popover p-3.5 text-popover-foreground shadow-[0_18px_50px_-12px_rgba(28,25,23,0.25)] ring-1 ring-black/[0.07] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 dark:ring-white/10">
                {library()}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <span className="flex-1" />
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={OUTLINE} title="Which reports this role can open">
                  <ShieldCheck className="size-4" /> {roleInfo.label}
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 rounded-[14px] p-1.5">
                <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">Viewing as</p>
                {VIEWER_ROLES.map((r) => (
                  <DropdownMenuItem
                    key={r.id}
                    onSelect={() => {
                      setRole(r.id);
                      writeJson(ROLE_KEY, r.id);
                    }}
                    className={cn("flex-col items-start gap-0 rounded-[9px] py-2", r.id === role && "bg-[#fff4ed] dark:bg-[#f26b2a]/15")}
                  >
                    <span className={cn("text-[13.5px] font-medium", r.id === role && "font-semibold text-[#c2410c] dark:text-[#fdba74]")}>{r.label}</span>
                    <span className="text-[12px] text-muted-foreground">{r.note}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={OUTLINE}>
                  <Star className={cn("size-4", pinned && "fill-[#fcd34d] text-[#f59e0b]")} /> Pinned · {pins.length}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 rounded-[14px] p-1.5">
                {pins.map((id) => (
                  <DropdownMenuItem key={id} onSelect={() => pick(id)} className={cn("gap-2.5 rounded-[9px] py-2", id === reportId && "font-semibold text-[#c2410c] dark:text-[#fdba74]")}>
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
            <button type="button" onClick={() => toast.info("Custom reports are coming soon", { description: "Pick your own columns, filters and grouping, then save it to the library." })} className={cn(OUTLINE, "hidden sm:inline-flex")}>
              <LayoutTemplate className="size-4" /> Build custom report
            </button>
          </div>
        </div>

        {/* what gets printed in place of the header */}
        <div className="hidden print:block">
          <h2 className="text-[22px] font-bold tracking-[-0.03em]">{title}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{sub}</p>
        </div>

        {!def.locked && allowed && range && now && (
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
              right={actions}
            />
          </div>
        )}

        {!allowed ? (
          <section className="mt-5 grid place-items-center rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-14 place-items-center rounded-2xl bg-[#faf8f5] text-[#a8a29e] ring-1 ring-[#ece8e4] dark:bg-white/[0.04] dark:ring-white/10">
              <Lock className="size-6" />
            </span>
            <p className="mt-4 text-[16px] font-semibold">{roleInfo.label} can&apos;t open {def.title}</p>
            <p className="mt-1.5 max-w-md text-[13.5px] text-muted-foreground">
              {CATEGORIES.find((c) => c.id === def.category)?.label} reports are not part of this role ({roleInfo.note.toLowerCase()}). Ask the owner to give access in Settings → Staff &amp; permissions.
            </p>
            {(() => {
              const first = REPORTS.find((r) => canOpen(role, r.category));
              return first ? (
                <button type="button" onClick={() => pick(first.id)} className={cn(OUTLINE, "mt-5")}>
                  Open {first.title} instead
                </button>
              ) : null;
            })()}
          </section>
        ) : def.locked ? (
          <section className="mt-5 grid place-items-center rounded-[22px] bg-white px-6 py-20 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-14 place-items-center rounded-2xl bg-[#faf8f5] text-[#a8a29e] ring-1 ring-[#ece8e4] dark:bg-white/[0.04] dark:ring-white/10">
              <Lock className="size-6" />
            </span>
            <p className="mt-4 text-[16px] font-semibold">{def.title} is not switched on yet</p>
            <p className="mt-1.5 max-w-md text-[13.5px] text-muted-foreground">{def.locked}</p>
            <button type="button" onClick={() => pick("item-sales")} className={cn(OUTLINE, "mt-5")}>
              Open Item-wise sales instead
            </button>
          </section>
        ) : reportId === "refunds" && !billView && range && now ? (
          <RefundsDashboard range={range} prevRange={prevRange} now={now} filter={filter} onOpenReport={pick} />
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
            details={(id) => (canOpen(role, reportById(id).category) ? () => router.push(detailsUrl(id)) : undefined)}
            def={def}
            result={result}
            range={range}
            prevRange={prevRange}
            now={now}
            filter={filter}
            metric={metric}
            onMetric={setMetric}
            group={effectiveGroup}
            onGroup={def.groups && !billView ? (g) => setView((v) => ({ ...v, groupBy: g, hour: undefined })) : null}
            backTo={trail.length ? (trail.at(-1)!.preset === "custom" && trail.at(-1)!.range ? rangeText(trail.at(-1)!.range!) : (PRESETS.find((x) => x.id === trail.at(-1)!.preset)?.label ?? "the full range")) : null}
            onBack={back}
            onDrill={drill}
            onCsv={downloadCsv}
          />
        )}
      </div>

      {scheduling && <ScheduleDialog open onClose={() => setScheduling(false)} reportId={def.locked ? "sales-summary" : reportId} schedules={schedules} onChange={setSchedules} />}
    </div>
  );
}
