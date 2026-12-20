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

/* Stock portraits for the demo team (Unsplash, free licence), hot-linked like the dish photos.
   They are models, not staff: real photos are uploaded from each member's panel. */
const PORTRAIT = (id: string) => `https://images.unsplash.com/photo-${id}?w=192&h=192&fit=crop&crop=faces&q=80`;
const PHOTOS: Record<string, string> = {
  "Imran Ali": "1618306842557-a2515acf2112",
  "Faisal Mirza": "1594823825986-a3e022974919",
  "Ayesha Rauf": "1573497019707-1c04de26e58c",
  "Saad Hussain": "1621960883434-e910537c8052",
  "Usman Malik": "1757744705465-ea08b0ddc38a",
  "Bilal Qureshi": "1633888631696-a39d2d1f9865",
  "Hamza Tariq": "1719154718540-8ef3d94e7712",
  "Fahad Butt": "1625241152315-4a698f74ceb7",
  "Kashif Javed": "1507003211169-0a1dd7228f2d",
  "Nida Kamal": "1749700332031-cf99864959ea",
  "Mariam Shah": "1658724683859-7f366527255d",
  "Sana Iqbal": "1541657333963-d31b55f58de1",
  "Ali Raza": "1617718860170-dd5d9f2ed43d",
  "Zubair Ahmed": "1711374316403-2bfa31ae9c2a",
  "Rabia Noor": "1536766768598-e09213fdcf22",
};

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

/* ---------------------------------------------------------------- seed */

interface Seed {
  no: number;
  name: string;
  phone: string;
  title: string;
  role: RoleId;
  station: string;
  rate: number;
  joined: string;
  /** rostered later today at this hour (or shortly from now, if that has passed) */
  laterAt?: number;
  /** shift starts this many minutes before the page loaded (negative: still to come); none = day off */
  startAgo?: number;
  len?: number;
  /** clocked in this many minutes after the shift start (negative: early); none = not in yet */
  inDelta?: number;
  /** finished: clocked out this many minutes after clocking in */
  outAfter?: number;
  /** on break for this many minutes */
  breakFor?: number;
  /** usual shift on past days, minutes after midnight */
  usual: [number, number];
  /** days ago this person was off */
  offDays: number[];
  tickets?: number;
  prepMins?: number;
  drops?: number;
  tripMins?: number;
}

const SEEDS: Seed[] = [
  { no: 1010, name: "Imran Ali", phone: "0346 9021117", title: "Cook", role: "kitchen", station: "Karahi", rate: 520, joined: "Aug 2024", startAgo: 40, len: 270, usual: [1170, 1440], offDays: [2], tickets: 0, prepMins: 0 },
  { no: 1002, name: "Faisal Mirza", phone: "0300 4412908", title: "Manager", role: "manager", station: "Floor", rate: 900, joined: "Jan 2022", startAgo: 500, len: 720, inDelta: -8, usual: [720, 1440], offDays: [5] },
  { no: 1007, name: "Ayesha Rauf", phone: "0321 7765120", title: "Waiter", role: "waiter", station: "Main hall", rate: 400, joined: "Mar 2024", startAgo: 250, len: 480, inDelta: 4, usual: [960, 1440], offDays: [3] },
  { no: 1004, name: "Saad Hussain", phone: "0333 2290455", title: "Waiter", role: "waiter", station: "Family hall", rate: 400, joined: "Jun 2023", startAgo: 190, len: 420, inDelta: -2, usual: [1020, 1440], offDays: [4] },
  { no: 1003, name: "Usman Malik", phone: "0300 8812334", title: "Cashier", role: "cashier", station: "Counter 1", rate: 450, joined: "Nov 2022", startAgo: 255, len: 480, inDelta: -4, usual: [960, 1440], offDays: [1] },
  { no: 1001, name: "Bilal Qureshi", phone: "0301 5578230", title: "Head chef", role: "kitchen-lead", station: "Kitchen", rate: 1000, joined: "Feb 2021", startAgo: 510, len: 660, inDelta: -20, usual: [700, 1390], offDays: [], tickets: 112, prepMins: 14 },
  { no: 1006, name: "Hamza Tariq", phone: "0322 1180642", title: "Cook", role: "kitchen", station: "Tandoor", rate: 550, joined: "Sep 2023", startAgo: 310, len: 480, inDelta: 2, usual: [900, 1380], offDays: [2], tickets: 74, prepMins: 9 },
  { no: 1012, name: "Fahad Butt", phone: "0315 3307864", title: "Kitchen helper", role: "kitchen", station: "Dishwash", rate: 300, joined: "Oct 2025", startAgo: 250, len: 480, inDelta: 1, usual: [960, 1440], offDays: [6] },
  { no: 1008, name: "Kashif Javed", phone: "0300 6655902", title: "Rider", role: "rider", station: "Delivery", rate: 350, joined: "Apr 2024", startAgo: 190, len: 420, inDelta: 9, usual: [1020, 1440], offDays: [3], drops: 9, tripMins: 27 },
  { no: 1005, name: "Nida Kamal", phone: "0312 4409871", title: "Cashier", role: "cashier", station: "Takeaway", rate: 450, joined: "Jul 2023", startAgo: 490, len: 510, inDelta: -2, breakFor: 15, usual: [720, 1230], offDays: [4] },
  { no: 1013, name: "Mariam Shah", phone: "0345 6620718", title: "Waiter", role: "waiter", station: "Rooftop", rate: 400, joined: "Oct 2025", laterAt: 16, len: 480, usual: [1230, 1440], offDays: [1, 5] },
  { no: 1009, name: "Sana Iqbal", phone: "0331 2208547", title: "Host", role: "host", station: "Front door", rate: 380, joined: "May 2024", startAgo: 550, len: 360, inDelta: -3, outAfter: 369, usual: [660, 1020], offDays: [6] },
  { no: 1011, name: "Ali Raza", phone: "0344 7719036", title: "Rider", role: "rider", station: "Delivery", rate: 350, joined: "Dec 2024", laterAt: 20, len: 360, usual: [1020, 1440], offDays: [2] },
  // on leave today: no shift rostered
  { no: 1014, name: "Rabia Noor", phone: "0322 5518842", title: "Waiter", role: "waiter", station: "Family hall", rate: 400, joined: "Feb 2026", usual: [960, 1440], offDays: [1] },
  { no: 1015, name: "Zubair Ahmed", phone: "0312 4470391", title: "Cook", role: "kitchen", station: "Tandoor", rate: 520, joined: "May 2025", usual: [1020, 1440], offDays: [] },
];

const HALF_HOUR = 30 * MIN;
/** Every demo team member signs in with this PIN until they choose their own (Forgot PIN on the sign-in, or Staff › reset PIN). */
export const DEMO_PIN = "1234";

/** The team as it stands when the page loads (`now`), with today's punches placed around it. */
export function seedMembers(now: number): Member[] {
  const dow = new Date(now).getDay(); // 0 = Sunday
  // the week runs Monday to today
  const daysIntoWeek = (dow + 6) % 7;
  // squeeze the day into the hours since opening (10 AM), so at lunchtime nobody started at 3 AM
  const open = new Date(now);
  open.setHours(10, 0, 0, 0);
  const sinceOpen = (now - open.getTime()) / MIN;
  const fit = Math.min(1, Math.max(0.06, sinceOpen / 560));
  return SEEDS.map((s, i) => {
    const m: Member = {
      id: `S-${String(i + 1).padStart(2, "0")}`,
      empId: empIdOf(s.no),
      photo: PHOTOS[s.name] ? PORTRAIT(PHOTOS[s.name]) : undefined,
      name: s.name,
      phone: s.phone,
      title: s.title,
      role: s.role,
      station: s.station,
      team: TEAM_OF_ROLE[s.role],
      rate: s.rate,
      joined: s.joined,
      pin: DEMO_PIN,
      active: true,
      extra: s.name === "Ayesha Rauf" ? ["discounts"] : [],
      revoked: [],
      breakMins: 0,
      past: Array.from({ length: daysIntoWeek }, (_, k) => {
        const ago = k + 1;
        if (s.offDays.includes(ago)) return { ago };
        // a few minutes either side of the usual shift, the same every load
        const wobble = ((i * 7 + ago * 13) % 11) - 5;
        return { ago, in: s.usual[0] + wobble, out: s.usual[1] + ((i + ago) % 3) * 5 };
      }),
      tickets: s.tickets,
      prepMins: s.prepMins,
      drops: s.drops,
      tripMins: s.tripMins,
    };
    if (s.laterAt !== undefined && s.len) {
      const rostered = new Date(now).setHours(s.laterAt, 0, 0, 0);
      const start = Math.max(rostered, Math.ceil((now + 20 * MIN) / HALF_HOUR) * HALF_HOUR);
      m.shift = { start, end: start + s.len * MIN };
    } else if (s.startAgo !== undefined && s.len) {
      // people already in are spread over the hours since opening; late and upcoming keep their gap to now
      const ago = s.inDelta !== undefined ? s.startAgo * fit : s.startAgo;
      const start = Math.round((now - ago * MIN) / HALF_HOUR) * HALF_HOUR;
      const outAfter = s.outAfter ? Math.max(20, Math.round(s.outAfter * fit)) : 0;
      m.shift = { start, end: start + (outAfter ? Math.max(60, Math.round((s.len * fit) / 30) * 30) : s.len) * MIN };
      if (s.inDelta !== undefined) {
        m.in = start + s.inDelta * MIN;
        if (outAfter) {
          m.out = Math.min(now - 5 * MIN, m.in + outAfter * MIN);
          m.breakMins = outAfter > 240 ? 30 : 0;
        }
        if (s.breakFor) m.breakAt = now - s.breakFor * MIN;
      }
    }
    return m;
  });
}
