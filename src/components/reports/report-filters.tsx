"use client";

import { useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import Link from "next/link";
import { Calendar, Check, ChevronDown, Clock3, LayoutList, MoonStar, Plus, Store, UserRound, Utensils, X } from "lucide-react";
import { useStaff } from "@/components/staff/staff-store";
import { useSections } from "@/lib/menu-sections";
import {
  PRESETS,
  rangeShort,
  rangeText,
  REPORT_DAYPARTS,
  type Compare,
  type GroupBy,
  type Preset,
  type ReportDaypart,
  type ReportFilterKey,
} from "@/lib/report-defs";
import { CHANNELS, HISTORY_START, keyOf, type Channel, type Range } from "@/lib/reports-data";
import { cn } from "@/lib/utils";

const PILL =
  "inline-flex h-9 shrink-0 items-center gap-2 rounded-[11px] border border-[#ece8e4] bg-white px-3 text-[13px] font-medium whitespace-nowrap outline-none dark:border-white/10 dark:bg-white/[0.04]";
const PILL_BTN =
  `${PILL} transition-[border-color,background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#dcd5cf] focus-visible:ring-3 focus-visible:ring-[#f26b2a]/20 active:scale-[0.97] data-[state=open]:border-[#f26b2a]/45 dark:hover:border-white/20`;
const MENU =
  "z-50 origin-[var(--radix-popover-content-transform-origin)] rounded-[16px] bg-popover p-1.5 text-popover-foreground shadow-[0_18px_50px_-12px_rgba(28,25,23,0.25)] ring-1 ring-black/[0.07] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 dark:ring-white/10";
const ITEM =
  "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf6f2] active:scale-[0.97] dark:hover:bg-white/[0.06]";

function Menu({ trigger, children, width = 240, open, onOpenChange, label }: { trigger: ReactNode; children: ReactNode; width?: number; open?: boolean; onOpenChange?: (o: boolean) => void; label: string }) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={12} aria-label={label} className={MENU} style={{ width }}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Tick = ({ on, box }: { on: boolean; box?: boolean }) =>
  box ? (
    <span className={cn("grid size-4 shrink-0 place-items-center rounded-[5px] border", on ? "border-[#ea580c] bg-[#ea580c] text-white" : "border-[#d6cfc8] dark:border-white/25")}>{on && <Check className="size-3" strokeWidth={3} />}</span>
  ) : (
    <Check className={cn("size-4 shrink-0 text-[#ea580c]", !on && "invisible")} strokeWidth={2.5} />
  );

const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export const COMPARE_LABEL: Record<Compare, string> = { previous: "Period before", lastYear: "Same days last year", none: "No comparison" };

/* ------------------------------------------------------------------ dates */

function DateMenu({ preset, range, today, onPreset, onCustom }: { preset: Preset; range: Range; today: string; onPreset: (p: Exclude<Preset, "custom">) => void; onCustom: (r: Range) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const valid = from && to && from <= to && from >= HISTORY_START && to <= today;
  return (
    <Menu
      label="Date range"
      width={430}
      open={open}
      onOpenChange={(o) => (setOpen(o), o && (setFrom(range.from), setTo(range.to)))}
      trigger={
        <button type="button" className={PILL_BTN}>
          <Calendar className="size-[15px] text-muted-foreground" />
          <span className="tabular-nums">{rangeText(range)}</span>
          <span className="text-[12px] text-muted-foreground">· {preset === "custom" ? "Custom" : PRESETS.find((p) => p.id === preset)?.label}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </button>
      }
    >
      <div className="grid grid-cols-[150px_1fr] gap-1.5">
        <div className="flex flex-col border-r border-[#f1eeeb] pr-1.5 dark:border-white/[0.06]">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" onClick={() => (onPreset(p.id), setOpen(false))} className={cn(ITEM, "h-8", preset === p.id && "bg-[#fff4ed] font-semibold text-[#9a3412] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]")}>
              {p.label}
            </button>
          ))}
        </div>
        <form
          className="flex flex-col gap-3 p-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onCustom({ from, to });
            setOpen(false);
          }}
        >
          <p className="text-[13.5px] font-semibold">Custom range</p>
          {(
            [
              ["From", from, setFrom],
              ["To", to, setTo],
            ] as const
          ).map(([l, v, set]) => (
            <label key={l} className="flex flex-col gap-1 text-[12px] text-muted-foreground">
              {l}
              <input
                type="date"
                value={v}
                min={HISTORY_START}
                max={today}
                onChange={(e) => set(e.target.value)}
                className="h-10 rounded-[10px] border border-[#ece8e4] bg-background px-3 text-[13.5px] text-foreground tabular-nums outline-none focus:border-[#f26b2a]/50 focus:ring-3 focus:ring-[#f26b2a]/15 dark:border-white/10"
              />
            </label>
          ))}
          <p className="text-[12px] text-muted-foreground">{valid ? rangeText({ from, to }) : "Pick a start on or before the end, up to today."}</p>
          <button type="submit" disabled={!valid} className="mt-auto h-10 rounded-full bg-[#ea580c] text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:opacity-40">
            Apply dates
          </button>
        </form>
      </div>
    </Menu>
  );
}

/* ------------------------------------------------------------------ the bar */

export interface FilterBarProps {
  preset: Preset;
  range: Range;
  prevRange: Range | null;
  today: Date;
  compare: Compare;
  branchName: string;
  filters?: ReadonlyArray<ReportFilterKey>;
  channels: Channel[];
  dayparts: ReportDaypart[];
  onPreset: (p: Exclude<Preset, "custom">) => void;
  onCustom: (r: Range) => void;
  onCompare: (c: Compare) => void;
  onChannels: (c: Channel[]) => void;
  onDayparts: (d: ReportDaypart[]) => void;
  staffIds: string[];
  onStaffIds: (ids: string[]) => void;
  categories: string[];
  onCategories: (c: string[]) => void;
  /** "4:00 AM": when the business day ends (Settings → General) */
  dayCloses: string;
  /** status and actions at the right end of the bar */
  right?: ReactNode;
}

export function FilterBar(p: FilterBarProps) {
  const { members, roles } = useStaff();
  const sections = useSections();
  const today = keyOf(p.today);
  const supported = p.filters ?? [];
  const showChannels = supported.includes("channels");
  const showStaff = supported.includes("staff");
  const showCategories = supported.includes("categories");
  const showDayparts = supported.includes("dayparts");

  const chLabel = !p.channels.length ? "All channels" : p.channels.length === 1 ? CHANNELS.find((c) => c.id === p.channels[0])?.label ?? "1 channel" : `${p.channels.length} channels`;
  const activeMembers = members.filter((m) => m.active);
  const inactiveMembers = members.filter((m) => !m.active);
  const staffLabel = !p.staffIds.length ? "All staff" : p.staffIds.length === 1 ? members.find((m) => m.id === p.staffIds[0])?.name ?? "1 staff member" : `${p.staffIds.length} staff`;
  const catLabel = !p.categories.length ? "All categories" : p.categories.length === 1 ? sections.find((c) => c.id === p.categories[0])?.label ?? "1 category" : `${p.categories.length} categories`;
  const ON = "border-[#f26b2a]/45 bg-[#fff4ed] text-[#9a3412] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]";
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[16px] border border-[#ece8e4] bg-[#faf8f5] p-2.5 dark:border-white/[0.08] dark:bg-white/[0.02] print:hidden">
      <DateMenu key={`${p.range.from}${p.range.to}`} preset={p.preset} range={p.range} today={today} onPreset={p.onPreset} onCustom={p.onCustom} />

      <Menu
        label="Compare with"
        trigger={
          <button type="button" className={PILL_BTN}>
            <span className={cn("h-[3px] w-3.5 rounded-full", p.compare === "none" ? "bg-[#e7e2dd] dark:bg-white/15" : "bg-[#d6cfc8] dark:bg-white/40")} />
            {p.prevRange ? <span className="tabular-nums">Compare: {rangeShort(p.prevRange)}</span> : "No comparison"}
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
        }
      >
        {(Object.keys(COMPARE_LABEL) as Compare[]).map((c) => (
          <Popover.Close key={c} asChild>
            <button type="button" onClick={() => p.onCompare(c)} className={ITEM}>
              <Tick on={p.compare === c} />
              {COMPARE_LABEL[c]}
            </button>
          </Popover.Close>
        ))}
      </Menu>

      <span className={cn(PILL, "cursor-default text-muted-foreground")} title="Single-branch POS — active branch">
        <Store className="size-[15px] text-muted-foreground" />
        {p.branchName}
      </span>

      {showChannels && (
        <Menu
          label="Channels"
          trigger={
            <button type="button" className={cn(PILL_BTN, p.channels.length > 0 && ON)}>
              <Utensils className="size-[15px] opacity-60" />
              {chLabel}
              <ChevronDown className="size-3.5 opacity-60" />
            </button>
          }
        >
          {CHANNELS.map((c) => (
            <button key={c.id} type="button" role="checkbox" aria-checked={p.channels.includes(c.id)} onClick={() => p.onChannels(flip(p.channels, c.id))} className={ITEM}>
              <Tick on={p.channels.includes(c.id)} box />
              <span className="size-2 rounded-[3px]" style={{ background: c.color }} />
              {c.label}
            </button>
          ))}
          {p.channels.length > 0 && (
            <button type="button" onClick={() => p.onChannels([])} className={cn(ITEM, "mt-1 border-t border-[#f1eeeb] text-muted-foreground dark:border-white/[0.06]")}>
              Show all channels
            </button>
          )}
        </Menu>
      )}

      {showStaff && (
        <Menu
          label="Staff"
          width={270}
          trigger={
            <button type="button" className={cn(PILL_BTN, p.staffIds.length > 0 && ON)}>
              <UserRound className="size-[15px] opacity-60" />
              <span className="max-w-[140px] truncate">{staffLabel}</span>
              <ChevronDown className="size-3.5 opacity-60" />
            </button>
          }
        >
          <div className="max-h-[320px] overflow-y-auto">
            {members.length === 0 ? (
              <p className="px-2.5 py-3 text-[12.5px] text-muted-foreground">No staff members found.</p>
            ) : (
              <>
                {roles.map((role) => {
                  const group = activeMembers.filter((m) => m.role === role.id);
                  if (!group.length) return null;
                  return (
                    <div key={role.id}>
                      <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">{role.name}</p>
                      {group.map((m) => (
                        <button key={m.id} type="button" role="checkbox" aria-checked={p.staffIds.includes(m.id)} onClick={() => p.onStaffIds(flip(p.staffIds, m.id))} className={ITEM}>
                          <Tick on={p.staffIds.includes(m.id)} box />
                          <span className="min-w-0 flex-1 truncate">{m.name}</span>
                          {m.title && <span className="truncate text-[11px] text-muted-foreground">{m.title}</span>}
                        </button>
                      ))}
                    </div>
                  );
                })}
                {inactiveMembers.length > 0 && (
                  <div>
                    <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">Inactive</p>
                    {inactiveMembers.map((m) => (
                      <button key={m.id} type="button" role="checkbox" aria-checked={p.staffIds.includes(m.id)} onClick={() => p.onStaffIds(flip(p.staffIds, m.id))} className={ITEM}>
                        <Tick on={p.staffIds.includes(m.id)} box />
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">{m.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          {p.staffIds.length > 0 && (
            <button type="button" onClick={() => p.onStaffIds([])} className={cn(ITEM, "mt-1 border-t border-[#f1eeeb] text-muted-foreground dark:border-white/[0.06]")}>
              Show everyone
            </button>
          )}
        </Menu>
      )}

      {showCategories && (
        <Menu
          label="Menu category"
          width={250}
          trigger={
            <button type="button" className={cn(PILL_BTN, p.categories.length > 0 && ON)}>
              <LayoutList className="size-[15px] opacity-60" />
              {catLabel}
              <ChevronDown className="size-3.5 opacity-60" />
            </button>
          }
        >
          <div className="max-h-[320px] overflow-y-auto">
            {sections.length === 0 ? (
              <p className="px-2.5 py-3 text-[12.5px] text-muted-foreground">No menu categories found.</p>
            ) : (
              sections.map((c) => (
                <button key={c.id} type="button" role="checkbox" aria-checked={p.categories.includes(c.id)} onClick={() => p.onCategories(flip(p.categories, c.id))} className={ITEM}>
                  <Tick on={p.categories.includes(c.id)} box />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                </button>
              ))
            )}
          </div>
          {p.categories.length > 0 && (
            <button type="button" onClick={() => p.onCategories([])} className={cn(ITEM, "mt-1 border-t border-[#f1eeeb] text-muted-foreground dark:border-white/[0.06]")}>
              Whole menu
            </button>
          )}
        </Menu>
      )}

      {showDayparts && p.dayparts.length > 0 && (
        <span className="inline-flex h-9 items-center gap-2 rounded-[11px] border border-[#f26b2a]/45 bg-[#fff4ed] pr-1.5 pl-3 text-[13px] font-medium text-[#9a3412] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
          <Clock3 className="size-[15px] opacity-70" />
          {p.dayparts.map((d) => REPORT_DAYPARTS.find((x) => x.id === d)?.label ?? d).join(", ")}
          <button type="button" aria-label="Remove time of day filter" onClick={() => p.onDayparts([])} className="grid size-6 place-items-center rounded-full transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f26b2a]/15 active:scale-[0.95]">
            <X className="size-3.5" />
          </button>
        </span>
      )}

      {showDayparts && (
        <Menu
          label="Time of day"
          width={260}
          trigger={
            <button type="button" className={cn(PILL_BTN, "border-dashed bg-transparent text-muted-foreground dark:bg-transparent")}>
              <Plus className="size-[15px]" />
              {p.dayparts.length ? "Time of day" : "Add filter"}
            </button>
          }
        >
          <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">Time of day</p>
          {REPORT_DAYPARTS.map((d) => (
            <button key={d.id} type="button" role="checkbox" aria-checked={p.dayparts.includes(d.id)} onClick={() => p.onDayparts(flip(p.dayparts, d.id))} className={ITEM}>
              <Tick on={p.dayparts.includes(d.id)} box />
              <span className="flex-1">{d.label}</span>
              <span className="text-[12px] text-muted-foreground tabular-nums">{d.hint}</span>
            </button>
          ))}
        </Menu>
      )}

      <Link href="/settings?s=general" title="Business day cut-off: sales after midnight count for the previous day until this time. Change it in Settings → General." className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[11px] px-2 text-[12.5px] whitespace-nowrap text-muted-foreground transition-[color] duration-150 ease-[var(--ease-out)] hover:text-foreground">
        <MoonStar className="size-[15px]" />
        Day closes {p.dayCloses}
      </Link>

      {p.right && <div className="ml-auto flex items-center gap-2">{p.right}</div>}
    </div>
  );
}

/** Hour / Day / Week / Month for reports laid out over time. */
export function GroupBySeg({ groups, value, onChange }: { groups: GroupBy[]; value: GroupBy; onChange: (g: GroupBy) => void }) {
  return (
    <div role="radiogroup" aria-label="Group by" className="flex rounded-[11px] border border-[#ece8e4] bg-[#faf8f5] p-[3px] dark:border-white/10 dark:bg-white/[0.04] print:hidden">
      {groups.map((g) => (
        <button
          key={g}
          type="button"
          role="radio"
          aria-checked={value === g}
          onClick={() => onChange(g)}
          className={cn("h-7 rounded-[8px] px-3 text-[12.5px] font-medium capitalize transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]", value === g ? "bg-[#1c1917] text-white dark:bg-white dark:text-[#1c1917]" : "text-muted-foreground hover:text-foreground")}
        >
          {g}
        </button>
      ))}
    </div>
  );
}
