"use client";

import { Check, ChevronDown, X } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { SHIFT_NAME, shiftKind, TEAMS, type Member, type MemberStatus, type Role, type RoleId, type ShiftKind, type TeamId } from "@/lib/staff-data";
import { STATUS_STYLE } from "./staff-bits";

export interface Filters {
  status: MemberStatus[];
  shift: (ShiftKind | "off")[];
  team: TeamId[];
  role: RoleId[];
}

export const NO_FILTERS: Filters = { status: [], shift: [], team: [], role: [] };

const STATUSES: MemberStatus[] = ["on", "break", "late", "soon", "done", "missed", "off", "inactive"];
const SHIFTS: (ShiftKind | "off")[] = ["day", "afternoon", "night", "off"];

const shiftOf = (m: Member): ShiftKind | "off" => (m.shift ? shiftKind(m.shift.start) : "off");
const shiftLabel = (s: ShiftKind | "off") => (s === "off" ? "No shift" : SHIFT_NAME[s]);

type Entry = { m: Member; status: MemberStatus };

export const countFilters = (f: Filters) => f.status.length + f.shift.length + f.team.length + f.role.length;

/** Within a group any ticked option matches; across groups all of them have to. Deactivated people only show when asked for. */
export const passes = ({ m, status }: Entry, f: Filters) =>
  (m.active || f.status.includes("inactive")) &&
  (!f.status.length || f.status.includes(status)) &&
  (!f.shift.length || f.shift.includes(shiftOf(m))) &&
  (!f.team.length || f.team.includes(m.team)) &&
  (!f.role.length || f.role.includes(m.role));

const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** One dropdown button: tick any number of options; the button shows the choice (or how many) once something is ticked. */
function MultiMenu<T extends string>({ label, all, options, value, onChange }: { label: string; all: string; options: { id: T; text: string; dot?: string; disabled?: boolean }[]; value: T[]; onChange: (v: T[]) => void }) {
  const active = value.length > 0;
  const names = value.map((v) => options.find((o) => o.id === v)?.text ?? v);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-11 max-w-[210px] shrink-0 items-center gap-2 rounded-full border px-4.5 text-[13.5px] font-medium transition-colors outline-none",
          active ? "border-[#f4c9ae] bg-[#fff6f0] text-[#c2410c] dark:border-[#f26b2a]/40 dark:bg-[#f26b2a]/10 dark:text-[#ff8a4c]" : "bg-background hover:bg-[#faf8f5] dark:hover:bg-white/[0.08]",
        )}
      >
        <span className="truncate">{!active ? label : value.length === 1 ? names[0] : `${label} · ${value.length}`}</span>
        <ChevronDown className="size-4 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} className="max-h-[340px] w-56 overflow-y-auto rounded-2xl p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <DropdownMenuItem onSelect={(e) => (e.preventDefault(), onChange([]))} className="rounded-xl px-2.5 py-2.5 text-[13.5px]">
          <span className={cn("flex-1", !active && "font-semibold")}>{all}</span>
          {!active && <Check className="size-4 text-[#ea580c]" />}
        </DropdownMenuItem>
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.id}
            checked={value.includes(o.id)}
            disabled={o.disabled}
            onCheckedChange={() => onChange(flip(value, o.id))}
            onSelect={(e) => e.preventDefault()}
            className="rounded-xl px-2.5 py-2.5 text-[13.5px] data-[state=checked]:font-semibold"
          >
            {o.dot && <span className={cn("mr-0.5 size-1.5 shrink-0 rounded-full", o.dot)} />}
            <span className="truncate">{o.text}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The filter buttons beside search: status, shift, team and role. Changes apply as they are ticked. */
export function FilterMenu({ value, onChange, entries, roles }: { value: Filters; onChange: (f: Filters) => void; entries: Entry[]; roles: Role[] }) {
  const active = entries.filter((e) => e.m.active);
  const hasInactive = active.length < entries.length;
  return (
    <>
      <MultiMenu
        label="Status"
        all="All statuses"
        value={value.status}
        onChange={(status) => onChange({ ...value, status })}
        options={STATUSES.filter((s) => s !== "inactive" || hasInactive || value.status.includes(s)).map((s) => ({ id: s, text: STATUS_STYLE[s].label, dot: STATUS_STYLE[s].dot, disabled: !entries.some((e) => e.status === s) && !value.status.includes(s) }))}
      />
      <MultiMenu label="Shift" all="All shifts" value={value.shift} onChange={(shift) => onChange({ ...value, shift })} options={SHIFTS.map((s) => ({ id: s, text: shiftLabel(s) }))} />
      <MultiMenu label="Team" all="All teams" value={value.team} onChange={(team) => onChange({ ...value, team })} options={TEAMS.map((t) => ({ id: t.id, text: t.label }))} />
      <MultiMenu label="Role" all="All roles" value={value.role} onChange={(role) => onChange({ ...value, role })} options={roles.map((r) => ({ id: r.id, text: r.name }))} />
    </>
  );
}

/** What is ticked right now, as pills that can be taken off one at a time. */
export function ActiveFilters({ value, onChange, roles }: { value: Filters; onChange: (f: Filters) => void; roles: Role[] }) {
  if (!countFilters(value)) return null;
  const pills = [
    ...value.status.map((s) => ({ key: s, group: "Status", label: STATUS_STYLE[s].label, off: () => onChange({ ...value, status: flip(value.status, s) }) })),
    ...value.shift.map((s) => ({ key: `shift-${s}`, group: "Shift", label: shiftLabel(s), off: () => onChange({ ...value, shift: flip(value.shift, s) }) })),
    ...value.team.map((id) => ({ key: `team-${id}`, group: "Team", label: TEAMS.find((t) => t.id === id)?.label ?? id, off: () => onChange({ ...value, team: flip(value.team, id) }) })),
    ...value.role.map((id) => ({ key: id, group: "Role", label: roles.find((r) => r.id === id)?.name ?? id, off: () => onChange({ ...value, role: flip(value.role, id) }) })),
  ];
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {pills.map((p) => (
        <span key={p.key} className="inline-flex h-8 items-center gap-1 rounded-full border border-[#ece8e4] bg-[#faf8f5] pr-1 pl-3 text-[12.5px] dark:border-white/10 dark:bg-white/[0.04]">
          <span className="text-muted-foreground">{p.group}:</span>
          <span className="font-semibold">{p.label}</span>
          <button type="button" aria-label={`Remove ${p.group} ${p.label}`} onClick={p.off} className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/10">
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      <button type="button" onClick={() => onChange(NO_FILTERS)} className="h-8 rounded-full px-2.5 text-[12.5px] font-semibold text-[#c2410c] hover:underline dark:text-[#fdba74]">
        Clear all
      </button>
    </div>
  );
}
