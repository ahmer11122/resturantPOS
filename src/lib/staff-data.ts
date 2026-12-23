/* The restaurant's team: who they are, what their role lets them do on the POS, and today's punches.
   Demo data until a backend stores it. Punch times are real timestamps (ms), seeded relative to when
   the page loads, so "on shift for 4h 06m" and "40 min late" read true at any hour. */

export type Perm = "orders" | "discounts" | "voids" | "refunds" | "drawer" | "menu" | "reports" | "staff" | "dayClose";

export const PERMS: { id: Perm; label: string }[] = [
  { id: "orders", label: "Take orders" },
  { id: "discounts", label: "Apply discounts" },
  { id: "voids", label: "Void items" },
  { id: "refunds", label: "Refund bills" },
  { id: "drawer", label: "Open cash drawer" },
  { id: "menu", label: "Edit menu" },
  { id: "reports", label: "View reports" },
  { id: "staff", label: "Manage staff" },
  { id: "dayClose", label: "Day close" },
];

export type RoleId = "manager" | "cashier" | "waiter" | "host" | "kitchen-lead" | "kitchen" | "rider";

export interface Role {
  id: RoleId;
  name: string;
  perms: Perm[];
}

export const SEED_ROLES: Role[] = [
  { id: "manager", name: "Manager", perms: PERMS.map((p) => p.id) },
  { id: "cashier", name: "Cashier", perms: ["orders", "discounts", "refunds", "drawer", "dayClose"] },
  { id: "waiter", name: "Waiter", perms: ["orders"] },
  { id: "host", name: "Host", perms: ["orders"] },
  { id: "kitchen-lead", name: "Kitchen lead", perms: ["voids", "menu", "reports"] },
  { id: "kitchen", name: "Kitchen", perms: [] },
  { id: "rider", name: "Rider", perms: [] },
];

export type TeamId = "front" | "counter" | "kitchen" | "delivery";

export const TEAMS: { id: TeamId; label: string }[] = [
  { id: "front", label: "Front of house" },
  { id: "counter", label: "Counter" },
  { id: "kitchen", label: "Kitchen" },
  { id: "delivery", label: "Delivery" },
];

/** The places people can be stationed; ones added on the staff form join them. */
export const STATIONS = ["Floor", "Main hall", "Family hall", "Rooftop", "Front door", "Counter 1", "Takeaway", "Kitchen", "Karahi", "Tandoor", "Dishwash", "Delivery"];

/** Where a new member of each role usually works. */
export const TEAM_OF_ROLE: Record<RoleId, TeamId> = {
  manager: "front",
  waiter: "front",
  host: "front",
  cashier: "counter",
  "kitchen-lead": "kitchen",
  kitchen: "kitchen",
  rider: "delivery",
};

/** One past day on the timecard (today is worked out from the live punches). */
export interface PastDay {
  /** days before today */
  ago: number;
  /** minutes after midnight; absent on a day off */
  in?: number;
  out?: number;
  /** actual break minutes from server attendance records */
  breakMins?: number;
  /** server-computed worked minutes (respects paidBreaks setting) */
  workedMins?: number;
}

export interface Member {
  id: string;
  /** the number printed on their staff card, e.g. "SR-1001"; given in joining order, never reused */
  empId: string;
  /** profile picture: a URL or an uploaded data URL; initials show when there is none */
  photo?: string;
  name: string;
  phone: string;
  /** job title shown under the name, e.g. "Head chef" */
  title: string;
  /** access role on the POS */
  role: RoleId;
  station: string;
  team: TeamId;
  /** Rs per hour */
  rate: number;
  joined: string;
  /** 4-digit POS PIN; null until one is set */
  pin: string | null;
  active: boolean;
  /** permissions given or taken away for this person only, on top of the role */
  extra: Perm[];
  revoked: Perm[];
  /** today's scheduled shift, as timestamps */
  shift?: { start: number; end: number };
  /** today's punches, as timestamps */
  in?: number;
  out?: number;
  breakAt?: number;
  /** minutes of break already finished today */
  breakMins: number;
  /** the rest of this week */
  past: PastDay[];
  /** today's work for roles that do not ring up bills */
  tickets?: number;
  prepMins?: number;
  drops?: number;
  tripMins?: number;
}

export type MemberStatus = "late" | "on" | "break" | "soon" | "done" | "missed" | "off" | "inactive";

export const STATUS_ORDER: Record<MemberStatus, number> = { late: 0, on: 1, break: 2, soon: 3, done: 4, missed: 5, off: 6, inactive: 7 };

export function statusOf(m: Member, now: number): MemberStatus {
  if (!m.active) return "inactive";
  if (m.out) return "done";
  if (m.breakAt) return "break";
  if (m.in) return "on";
  if (!m.shift) return "off";
  if (m.shift.start > now) return "soon";
  return m.shift.end > now ? "late" : "missed";
}

const MIN = 60_000;

/** Minutes worked today, breaks taken off. */
export function workedToday(m: Member, now: number) {
  if (!m.in) return 0;
  const end = m.out ?? now;
  const onBreak = m.breakAt ? Math.max(0, now - m.breakAt) / MIN : 0;
  return Math.max(0, Math.round((end - m.in) / MIN - m.breakMins - onBreak));
}

export const pastMins = (d: PastDay) => {
  if (d.workedMins !== undefined) return Math.max(0, d.workedMins);
  if (d.in === undefined || d.out === undefined) return 0;
  const span = d.out >= d.in ? d.out - d.in : d.out + 1440 - d.in;
  return Math.max(0, span - (d.breakMins ?? 30));
};

/** Hours this week so far, today included. */
export const weekMins = (m: Member, now: number) => m.past.reduce((a, d) => a + pastMins(d), 0) + workedToday(m, now);

/** Overtime starts after 48 hours in a week. */
export const WEEK_LIMIT_MIN = 48 * 60;

export const effectivePerms = (m: Member, role: Role | undefined): Set<Perm> => {
  const set = new Set<Perm>([...(role?.perms ?? []), ...m.extra]);
  m.revoked.forEach((p) => set.delete(p));
  return set;
};

export type ShiftKind = "day" | "afternoon" | "night";

/** Which shift a start time belongs to: day shifts begin before 2 PM, afternoon ones before 7 PM, nights after. */
export function shiftKind(start: number): ShiftKind {
  const h = new Date(start).getHours();
  return h >= 5 && h < 14 ? "day" : h >= 14 && h < 19 ? "afternoon" : "night";
}

export const SHIFT_NAME: Record<ShiftKind, string> = { day: "Day", afternoon: "Afternoon", night: "Night" };

const empIdOf = (no: number) => `SR-${no}`;

/** The next free employee ID after the highest one handed out. */
export const nextEmpId = (members: Pick<Member, "empId">[]) => empIdOf(Math.max(1000, ...members.map((m) => Number(m.empId.replace(/\D/g, "")))) + 1);

export const newPin = () => String(Math.floor(1000 + Math.random() * 9000));

/** "0346 902 1117": an 11-digit mobile in groups that are easy to read out; anything else as typed. */
export function mobile(phone: string) {
  const d = phone.replace(/\D/g, "");
  return d.length === 11 ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : phone;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** "4:04 PM" from a timestamp. */
export const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** "4 PM" for whole hours, "8:30 PM" otherwise. */
export const clockShort = (t: number) => clock(t).replace(":00 ", " ");

/** "4h 06m" */
export const hm = (mins: number) => `${Math.floor(mins / 60)}h ${String(Math.round(mins % 60)).padStart(2, "0")}m`;

/** "36 h" or "36.5 h" */
export const hours = (mins: number) => `${Math.round((mins / 60) * 2) / 2} h`;

const at = (min: number) => {
  const h = Math.floor(min / 60);
  return `${h % 12 || 12}:${String(min % 60).padStart(2, "0")} ${h < 12 || h === 24 ? "AM" : "PM"}`;
};
/** "11:52 AM" from minutes after midnight (timecard days). */
export const minClock = (min: number) => at(((min % 1440) + 1440) % 1440);
