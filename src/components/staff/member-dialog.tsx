"use client";

import { useRef, useState } from "react";
import {
  Banknote,
  Bike,
  BriefcaseBusiness,
  CalendarClock,
  Camera,
  Check,
  ChefHat,
  ConciergeBell,
  CloudSun,
  CookingPot,
  Crown,
  DoorOpen,
  IdCard,
  KeyRound,
  Lock,
  Moon,
  Phone,
  Sparkles,
  Sun,
  Trash2,
  TreePalm,
  UserRound,
  UtensilsCrossed,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { ApiClientError } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney } from "@/lib/format";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";
import { firstName, mobile, SHIFT_NAME, shiftKind, type Member, type RoleId, type ShiftKind } from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { MemberAvatar } from "./staff-bits";
import { squarePhoto } from "./photo-picker";
import { StationField } from "./station-field";
import { MENU, MENU_ITEM } from "./dropdown-styles";

const DEFAULTS: Record<RoleId, { title: string; station: string; rate: number }> = {
  manager: { title: "Manager", station: "Floor", rate: 900 },
  cashier: { title: "Cashier", station: "Counter 1", rate: 450 },
  waiter: { title: "Waiter", station: "Main hall", rate: 400 },
  host: { title: "Host", station: "Front door", rate: 380 },
  "kitchen-lead": { title: "Head chef", station: "Kitchen", rate: 1000 },
  kitchen: { title: "Cook", station: "Kitchen", rate: 520 },
  rider: { title: "Rider", station: "Delivery", rate: 350 },
};

/** Usual hours filled in when a shift is picked; they can still be changed. */
const PRESETS: Record<ShiftKind, [string, string]> = { day: ["10:00", "18:00"], afternoon: ["16:00", "00:00"], night: ["20:00", "02:00"] };
const SHIFTS: ShiftKind[] = ["day", "afternoon", "night"];

const FIELD = "h-11 rounded-xl px-3.5 text-[14px]";
/** One spacing rhythm for the form: 8px from a label to its field, 16px between fields. */
const PAIR = "grid gap-4 sm:grid-cols-2";
/** The form still scrolls by wheel, touch and keyboard; only the bar itself is hidden. */
const NO_SCROLLBAR = "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const ROLE_ICON: Record<RoleId, LucideIcon> = { manager: Crown, cashier: Banknote, waiter: ConciergeBell, host: DoorOpen, "kitchen-lead": ChefHat, kitchen: CookingPot, rider: Bike };
const SHIFT_ICON: Record<ShiftKind, LucideIcon> = { day: Sun, afternoon: CloudSun, night: Moon };

/** "16:00" as "4 PM", "10:30" as "10:30 AM". */
function hour12(v: string) {
  const h = Number(v.slice(0, 2));
  const m = v.slice(3, 5);
  return `${h % 12 || 12}${m === "00" ? "" : `:${m}`} ${h < 12 ? "AM" : "PM"}`;
}

/** A form section: a small orange icon and its title; space alone sets it apart. */
function Section({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: React.ReactNode }) {
  return (
    <section className="py-[18px]">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="grid size-[30px] place-items-center rounded-[10px] bg-[#fff4ed] text-[#ea580c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
          <Icon className="size-[15px]" />
        </span>
        <h3 className="text-[14.5px] font-semibold tracking-[-0.01em]">{title}</h3>
      </div>
      {children}
    </section>
  );
}

/** One line of the card: what has been entered, the default it will take (faded), or a blank bar waiting for it. */
function Slot({ value, fallback, bar }: { value: string; fallback?: string; bar: string }) {
  if (value) return <span key="value" className="block animate-in truncate duration-300 fade-in-0 slide-in-from-bottom-1">{value}</span>;
  if (fallback) return <span key="fallback" className="block animate-in truncate font-medium text-[#c4bdb7] duration-300 fade-in-0 dark:text-white/30">{fallback}</span>;
  return (
    <span key="blank" className="flex h-[1lh] items-center">
      <span className={cn("h-2.5 rounded-full bg-[#f1ece8] dark:bg-white/[0.08]", bar)} />
      <span className="sr-only">Not added yet</span>
    </span>
  );
}

/** The person's photo or initials; a dashed empty circle while there is neither. */
function Face({ name, photo, className }: { name: string; photo?: string; className?: string }) {
  if (photo || name.trim()) return <MemberAvatar name={name.trim()} photo={photo} className={className} />;
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full border border-dashed border-[#d9d1ca] bg-[#faf8f6] text-[#c4bdb7] dark:border-white/20 dark:bg-white/[0.04]", className)}>
      <UserRound className="size-[42%]" />
    </span>
  );
}

/** An input with a muted icon inside its left edge. */
function IconField({ icon: Icon, className, ...props }: React.ComponentProps<typeof Input> & { icon: LucideIcon }) {
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#a8a29e]" />
      <Input {...props} className={cn(FIELD, "pl-10", className)} />
    </div>
  );
}

const timeOf = (t: number) => new Date(t).toTimeString().slice(0, 5);
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
const kindOf = (v: string) => shiftKind(new Date(2000, 0, 1, Number(v.slice(0, 2)), Number(v.slice(3, 5))).getTime());

/** Today's shift as timestamps; an end at or before the start runs past midnight. */
function shiftFrom(start: string, end: string, day: number) {
  const s = new Date(day).setHours(0, minutes(start), 0, 0);
  let e = new Date(day).setHours(0, minutes(end), 0, 0);
  if (e <= s) e = new Date(e).setDate(new Date(e).getDate() + 1);
  return { start: s, end: e };
}

/**
 * One form for adding a team member and for editing one: photo, contact, job and today's shift.
 * Mount it only while open, so it always starts from the member as they are now.
 */
export function MemberDialog({ member, onClose, onSaved }: { member?: Member; onClose: () => void; onSaved?: (m: { id: string }) => void }) {
  const { branch } = useDashboard();
  const settings = useSettings();
  const badgeBrand = [settings.name?.trim(), branch.name?.trim()].filter(Boolean).join(" · ").toUpperCase() || "STAFF ID";
  const { roles, add, update, nextId } = useStaff();
  // never typed in: an existing member keeps theirs, a new one gets the next in line
  const empId = member?.empId ?? nextId;
  const [photo, setPhoto] = useState(member?.photo);
  const [name, setName] = useState(member?.name ?? "");
  const [phone, setPhone] = useState(member ? mobile(member.phone) : "");
  const [role, setRole] = useState<RoleId | "">(member?.role ?? "");
  const [title, setTitle] = useState(member?.title ?? "");
  const [station, setStation] = useState(member?.station ?? "");
  const [rate, setRate] = useState(member ? String(member.rate) : "");
  const [picked, setPicked] = useState(!!member?.shift);
  const [leave, setLeave] = useState(!!member && !member.shift);
  // false: on leave today; null: no shift chosen yet
  const working = leave ? false : picked ? true : null;
  const [start, setStart] = useState(member?.shift ? timeOf(member.shift.start) : PRESETS.day[0]);
  const [end, setEnd] = useState(member?.shift ? timeOf(member.shift.end) : PRESETS.day[1]);
  const [shiftTouched, setShiftTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  // what the form started from, to count unsaved changes
  const [initial] = useState(() => ({ photo, name, phone, role, title, station, rate, working, start, end }));

  const d = role ? DEFAULTS[role] : undefined;
  const digits = phone.replace(/\D/g, "");
  const nameOk = name.trim().length >= 2;
  const phoneOk = digits.length >= 10 && digits.length <= 13;
  const timesOk = working !== true || (!!start && !!end);
  const ok = nameOk && phoneOk && !!role && working !== null && timesOk;
  const shift = working === null ? null : working ? kindOf(start || PRESETS.day[0]) : "off";
  const now = { photo, name, phone, role, title, station, rate, working, start, end };
  const changes = (Object.keys(initial) as (keyof typeof initial)[]).filter((k) => initial[k] !== now[k]).length;
  const roleName = role ? (roles.find((r) => r.id === role)?.name ?? role) : "";
  const RoleIcon = role ? ROLE_ICON[role] : BriefcaseBusiness;

  const pickShift = (v: ShiftKind) => {
    // pressing the shift that is already chosen keeps its hours as they are
    if (shift === v) return;
    setShiftTouched(true);
    setLeave(false);
    setPicked(true);
    setStart(PRESETS[v][0]);
    setEnd(PRESETS[v][1]);
  };

  const changeRole = (r: RoleId) => {
    // a title or station that was only the old role's default follows the new role
    if (d && title === d.title) setTitle(DEFAULTS[r].title);
    if (d && station === d.station) setStation(DEFAULTS[r].station);
    setRole(r);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok || !role || !d || saving) return;
    setSaving(true);
    const details = {
      name: name.trim().replace(/\s+/g, " "),
      phone: digits.length === 11 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : phone.trim(),
      role,
      title: title.trim() || d.title,
      station: station.trim() || d.station,
      rate: parseMoney(rate) > 0 ? parseMoney(rate) : d.rate,
      photo,
    };
    const today = member?.shift?.start ?? Date.now();
    const rostered = working ? shiftFrom(start, end, today) : undefined;
    try {
      if (member) {
        // an untouched shift keeps its exact times
        await update(member.id, shiftTouched ? { ...details, shift: rostered } : details);
        toast.success(`Saved ${firstName(details.name)}'s details`);
        onSaved?.(member);
      } else {
        const m = await add({ ...details, shift: rostered });
        toast.success(`${m.name} added to the team`, { description: `Employee ID ${m.empId} · POS PIN ${m.pin}. Tell ${firstName(m.name)} in person; it won't be shown again.` });
        onSaved?.(m);
      }
      onClose();
    } catch (err) {
      toast.error(member ? "Could not save employee" : "Could not add team member", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const loadPhoto = async (f: File | undefined) => {
    if (!f) return;
    try {
      setPhoto(await squarePhoto(f));
    } catch {
      toast.error("That file could not be read as a picture");
    }
  };

  // the card shows only what has been entered; blanks that will take the role's usual value show it faded
  const rateText = (n: number) => `Rs ${n} / hr`;
  const facts: { label: string; value: string; fallback?: string; bar: string }[] = [
    { label: "Role", value: roleName, bar: "w-16" },
    { label: "Rate", value: parseMoney(rate) > 0 ? rateText(parseMoney(rate)) : "", fallback: d && rateText(d.rate), bar: "w-20" },
    { label: "Shift today", value: shift === null ? "" : shift === "off" ? "Day off" : SHIFT_NAME[shift], bar: "w-14" },
    { label: "Hours", value: working === false ? "—" : working && start && end ? `${hour12(start)} – ${hour12(end)}` : "", bar: "w-24" },
    { label: "Mobile", value: phone.trim(), bar: "w-[88px]" },
    { label: "Joined", value: member?.joined ?? (name.trim() ? new Date().toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : ""), bar: "w-14" },
  ];
  const entered = [photo, name.trim(), phone.trim(), role, title.trim(), station.trim(), rate, working !== null].filter(Boolean).length;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-[calc(100svh-2rem)] gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[960px]">
        <form onSubmit={submit} className="grid max-h-[calc(100svh-2rem)] min-h-0 md:grid-cols-[minmax(0,1fr)_340px]">
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              loadPhoto(e.target.files?.[0]);
              e.target.value = "";
            }}
          />

          {/* the details */}
          <div className="flex min-h-0 flex-col">
            <div className="flex items-start gap-3 px-6 pt-7 pb-1 sm:px-8">
              <div className="min-w-0">
                <DialogTitle className="text-[21px] font-bold tracking-[-0.025em]">{member ? "Edit employee" : "Add a team member"}</DialogTitle>
                <DialogDescription className="mt-1.5 text-[13.5px]">
                  {member ? "Changes show on the card as you go." : "They get an employee ID and a PIN straight away (use 6 digits for managers)."}
                </DialogDescription>
              </div>
              <button type="button" aria-label="Close" onClick={onClose} className="ml-auto grid size-9 shrink-0 place-items-center rounded-full bg-[#faf8f5] text-muted-foreground hover:bg-muted hover:text-foreground md:hidden dark:bg-white/[0.05]">
                <X className="size-4" />
              </button>
            </div>

            <div className={cn("min-h-0 flex-1 overflow-y-auto px-6 sm:px-8", NO_SCROLLBAR)}>
              {/* fields fade out under the heading as they scroll, in place of a rule */}
              <div aria-hidden className="pointer-events-none sticky top-0 z-10 -mb-4 h-4 bg-gradient-to-b from-popover to-transparent" />
              <Section icon={UserRound} title="Personal details">
                <div className="mb-4 space-y-2">
                  <Label htmlFor="sm-empid">Employee ID</Label>
                  {/* set by the system, so it reads as locked: faded, nothing to type */}
                  <div className="relative">
                    <IdCard className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#c4bdb7] dark:text-white/30" />
                    <Input
                      id="sm-empid"
                      readOnly
                      tabIndex={-1}
                      value={empId}
                      className={cn(FIELD, "cursor-default select-none bg-[#faf8f5] pr-28 pl-10 font-medium tracking-[0.04em] text-foreground/45 tabular-nums focus-visible:border-input focus-visible:ring-0 dark:bg-white/[0.04]")}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-2 inline-flex h-[26px] -translate-y-1/2 items-center gap-1.5 rounded-lg bg-[#f1ede9] px-2.5 text-[11.5px] font-semibold text-[#8a817b] dark:bg-white/[0.07] dark:text-white/55">
                      <Lock className="size-3" /> Locked
                    </span>
                  </div>
                </div>
                {/* the profile photo: picked or dropped right here among the fields */}
                <div
                  onDragOver={(e) => (e.preventDefault(), setDragging(true))}
                  onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    loadPhoto(e.dataTransfer.files[0]);
                  }}
                  className={cn(
                    "mb-4 flex items-center gap-4 rounded-2xl border border-dashed border-[#e0d9d2] bg-[#fdfcfb] p-3.5 transition-colors dark:border-white/15 dark:bg-white/[0.02]",
                    dragging && "border-[#ea580c] bg-[#fff4ed] dark:bg-[#f26b2a]/10",
                  )}
                >
                  <Face name={name} photo={photo} className="size-14 text-[17px]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold">Profile photo</p>
                    <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{dragging ? "Let go to use this picture" : "Upload or drop a JPG or PNG"}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => file.current?.click()}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#e7e2dd] bg-white px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors hover:border-[#f26b2a]/50 hover:bg-[#fff6f0] hover:text-[#c2410c] dark:border-white/10 dark:bg-transparent dark:hover:bg-[#f26b2a]/15 dark:hover:text-[#fdba74]"
                  >
                    <Camera className="size-3.5" /> {photo ? "Change" : "Upload"}
                  </button>
                  {photo && (
                    <button
                      type="button"
                      aria-label="Remove photo"
                      title="Remove photo"
                      onClick={() => setPhoto(undefined)}
                      className="grid size-9 shrink-0 place-items-center rounded-full border border-[#e7e2dd] bg-white text-muted-foreground transition-colors hover:border-[#dc2626]/35 hover:bg-[#fff0f0] hover:text-[#b91c1c] dark:border-white/10 dark:bg-transparent dark:hover:bg-[#dc2626]/15 dark:hover:text-[#fca5a5]"
                    >
                      <Trash2 className="size-[15px]" />
                    </button>
                  )}
                </div>
                <div className={PAIR}>
                  <div className="space-y-2">
                    <Label htmlFor="sm-name">Full name</Label>
                    <Input id="sm-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hira Nawaz" className={FIELD} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="sm-phone">Mobile</Label>
                    <IconField icon={Phone} id="sm-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03xx xxx xxxx" aria-invalid={!!phone && !phoneOk} />
                    {!!phone && !phoneOk && <p className="text-[12px] text-[#b91c1c] dark:text-[#fca5a5]">Enter a full mobile number.</p>}
                  </div>
                </div>
              </Section>

              <Section icon={BriefcaseBusiness} title="Role & pay">
                <div className={PAIR}>
                  <div className="space-y-2">
                    <Label>Role</Label>
                    <Select value={role} onValueChange={(v) => changeRole(v as RoleId)}>
                      <SelectTrigger aria-label="Role" className="h-11! w-full rounded-xl pr-3 pl-3.5 text-[14px]">
                        <span className="flex items-center gap-2.5">
                          <RoleIcon className="size-4 text-[#a8a29e]" />
                          <SelectValue placeholder="Choose a role">{roleName || undefined}</SelectValue>
                        </span>
                      </SelectTrigger>
                      <SelectContent position="popper" align="start" collisionPadding={12} className={MENU}>
                        <SelectGroup className="space-y-0.5 p-2">
                          {roles.map((r) => {
                            const Icon = ROLE_ICON[r.id];
                            return (
                              <SelectItem key={r.id} value={r.id} className={MENU_ITEM}>
                                <Icon className="size-4 text-[#a8a29e]" />
                                <span className="ml-1">{r.name}</span>
                              </SelectItem>
                            );
                          })}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="sm-title">Job title</Label>
                    <Input id="sm-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={d?.title ?? "e.g. Waiter"} className={FIELD} />
                  </div>
                  <StationField value={station} onChange={setStation} fallback={d?.station} />
                  <div className="space-y-2">
                    <Label htmlFor="sm-rate">Hourly rate</Label>
                    <div className="relative">
                      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[13.5px] text-[#a8a29e]">Rs</span>
                      <Input id="sm-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(cleanMoneyInput(e.target.value))} placeholder={String(d?.rate ?? 400)} className={cn(FIELD, "pr-16 pl-10")} />
                      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[13px] text-[#a8a29e]">/ hour</span>
                    </div>
                  </div>
                </div>
                {member && role !== member.role && (
                  <p className="mt-3 rounded-xl bg-[#fff4ed] px-3 py-2.5 text-[12.5px] text-[#9a3412] dark:bg-[#f26b2a]/10 dark:text-[#fdba74]">
                    Their POS access will follow the new role; personal exceptions are cleared.
                  </p>
                )}
              </Section>

              <Section icon={CalendarClock} title="Today's shift">
                <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Shift">
                  {SHIFTS.map((v) => {
                    const Icon = SHIFT_ICON[v];
                    const on = shift === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => pickShift(v)}
                        className={cn(
                          "flex h-[52px] items-center justify-center gap-2 rounded-[14px] border border-[#e7e2dd] px-2 text-[14px] font-semibold transition-colors hover:border-[#d6cfc8] hover:bg-[#faf8f5] dark:border-white/10 dark:hover:bg-white/[0.04]",
                          on && "border-[#ea580c] bg-[#fff4ed] text-[#9a3412] shadow-[0_0_0_3px_rgba(234,88,12,0.1)] hover:border-[#ea580c] hover:bg-[#fff4ed] dark:bg-[#f26b2a]/15 dark:text-[#fdba74] dark:hover:bg-[#f26b2a]/15",
                        )}
                      >
                        <Icon className={cn("size-[17px] shrink-0", on ? "text-[#ea580c]" : "text-[#a8a29e]")} />
                        {SHIFT_NAME[v]}
                      </button>
                    );
                  })}
                </div>
                {/* leave is not a shift, so it sits apart from the three */}
                <label className="mt-4 flex cursor-pointer items-center gap-2.5 px-0.5 text-[13px] text-muted-foreground">
                  <TreePalm className={cn("size-[15px]", leave ? "text-[#ea580c]" : "text-[#a8a29e]")} />
                  <span className="flex-1">On leave today</span>
                  <Switch
                    checked={leave}
                    onCheckedChange={(v) => (setShiftTouched(true), setLeave(v))}
                    className="data-checked:bg-[#ea580c]"
                  />
                </label>
                {working === true && (
                  <div className="mt-4 grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="sm-start">Starts</Label>
                      <Input id="sm-start" type="time" value={start} onChange={(e) => (setShiftTouched(true), setStart(e.target.value))} className={FIELD} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="sm-end">Ends</Label>
                      <Input id="sm-end" type="time" value={end} onChange={(e) => (setShiftTouched(true), setEnd(e.target.value))} className={FIELD} />
                    </div>
                  </div>
                )}
              </Section>
              {/* sits on the bottom edge; at the very end it only covers the last section's padding */}
              <div aria-hidden className="pointer-events-none sticky bottom-0 z-10 -mt-4 h-4 bg-gradient-to-t from-popover to-transparent" />
            </div>

            <div className="flex items-center gap-3 px-6 pt-3 pb-6 sm:px-8">
              {member ? (
                <span className="flex items-center gap-2 text-[13px] whitespace-nowrap text-muted-foreground max-sm:hidden">
                  <span className={cn("size-[7px] rounded-full", changes ? "bg-[#f59e0b]" : "bg-[#d6d3d1] dark:bg-white/25")} />
                  {working === null ? "Pick a shift to save" : changes ? `${changes} unsaved ${changes === 1 ? "change" : "changes"}` : "No changes yet"}
                </span>
              ) : (
                <span className="truncate text-[13px] text-muted-foreground max-sm:hidden">{ok ? "ID and PIN are given on save" : "Needs name, mobile, role and shift"}</span>
              )}
              <span className="flex-1" />
              <button type="button" onClick={onClose} className="inline-flex h-[42px] min-w-[116px] items-center justify-center rounded-full border whitespace-nowrap border-[#e7e2dd] px-5 text-[14px] font-semibold transition-colors hover:bg-[#faf8f5] dark:border-white/10 dark:hover:bg-white/[0.06]">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!ok || saving || (!!member && !changes)}
                className="inline-flex h-[42px] min-w-[116px] items-center justify-center gap-2 rounded-full bg-[#ea580c] whitespace-nowrap px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#c2410c] disabled:opacity-50"
              >
                <Check className="size-4" /> {saving ? "Saving…" : member ? "Save" : "Add member"}
              </button>
            </div>
          </div>

          {/* the live card: the employee as the form has them now */}
          <aside className="hidden min-h-0 flex-col overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-l border-[#f3ebe4] bg-[linear-gradient(180deg,#fff1e6_0%,#fff8f2_45%,#fdfbf9_100%)] p-[26px] md:flex dark:border-white/[0.06] dark:bg-[linear-gradient(180deg,rgba(234,88,12,0.14)_0%,transparent_60%)]">
            <div className="flex items-center">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-[#c2410c] uppercase dark:text-[#fdba74]">
                <Sparkles className="size-[13px]" /> Live preview
              </span>
              <button type="button" aria-label="Close" onClick={onClose} className="ml-auto grid size-9 place-items-center rounded-full bg-white/80 text-muted-foreground shadow-[0_1px_2px_rgba(28,25,23,0.06)] hover:text-foreground dark:bg-white/10">
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-3 overflow-hidden rounded-[22px] bg-white shadow-[0_18px_40px_-22px_rgba(154,52,18,0.45),0_0_0_1px_rgba(234,88,12,0.08)] dark:bg-card">
              <div className="relative h-[86px] bg-[radial-gradient(120%_140%_at_0%_0%,#fb923c_0%,#ea580c_55%,#c2410c_100%)] dark:bg-none dark:bg-[#d9561c]">
                <span className="absolute inset-0 bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.07)_0_10px,transparent_10px_20px)]" />
                <span className="absolute top-4 left-[18px] flex items-center gap-1.5 text-[11.5px] font-semibold tracking-[0.04em] text-white">
                  <UtensilsCrossed className="size-[13px]" /> {badgeBrand}
                </span>
                <span className="absolute top-3.5 right-4 rounded-lg bg-white/20 px-2 py-0.5 text-[12px] font-semibold text-white tabular-nums">{empId}</span>
              </div>
              <div className="relative z-10 mx-auto -mt-[46px] size-[92px]">
                <Face name={name} photo={photo} className="size-[92px] border-4 border-white text-[26px] shadow-[0_10px_24px_-12px_rgba(0,0,0,0.4)] dark:border-card" />
              </div>
              <div className="mt-3 flex flex-col justify-center px-4 text-center text-[20px] leading-7 font-bold tracking-[-0.02em]">
                <Slot value={name.trim()} bar="mx-auto w-36 h-3.5!" />
              </div>
              <div className="mt-0.5 flex flex-col justify-center px-4 text-center text-[13.5px] leading-5 text-muted-foreground">
                <Slot
                  value={title.trim() || station.trim() ? [title.trim() || d?.title, station.trim() || d?.station].filter(Boolean).join(" · ") : ""}
                  fallback={d && `${d.title} · ${d.station}`}
                  bar="mx-auto w-28"
                />
              </div>
              <dl className="mx-4 mt-4 mb-[18px] grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-2.5 gap-y-3 border-t border-dashed border-[#eadfd6] pt-3.5 dark:border-white/10">
                {facts.map((f) => (
                  <div key={f.label} className="min-w-0">
                    <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[#a8a29e] uppercase">{f.label}</dt>
                    <dd className="mt-0.5 text-[13.5px] leading-5 font-semibold tabular-nums">
                      <Slot value={f.value} fallback={f.fallback} bar={f.bar} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            {member ? (
              <p className="mt-3.5 flex items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
                <span className="size-[7px] rounded-full bg-[#16a34a] shadow-[0_0_0_4px_rgba(22,163,74,0.15)]" /> Updates as you type
              </p>
            ) : (
              <div className="mt-4 px-1">
                <p className="flex justify-between text-[12.5px] text-muted-foreground tabular-nums">
                  <span>{entered ? "Card is filling in" : "Fill the form to build the card"}</span>
                  <b className="font-semibold text-foreground">{entered} of 8</b>
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#f3e4d8] dark:bg-white/10">
                  <div className="h-full rounded-full bg-[#ea580c] transition-[width] duration-500" style={{ width: `${(entered / 8) * 100}%` }} />
                </div>
              </div>
            )}

            <p className="mt-auto flex items-start gap-2.5 rounded-2xl border border-[#f1e7de] bg-white/70 px-3.5 py-3 text-[12.5px] leading-[1.45] text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
              <KeyRound className="mt-0.5 size-[15px] shrink-0 text-[#c2410c] dark:text-[#fdba74]" />
              <span>
                The POS PIN and extra permissions are set in the profile&apos;s <b className="font-semibold text-foreground">Access</b> tab.
              </span>
            </p>
          </aside>
        </form>
      </DialogContent>
    </Dialog>
  );
}
