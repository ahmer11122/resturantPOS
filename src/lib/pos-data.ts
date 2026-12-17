/* Demo data for the dashboard. Swap these for API calls once the backend exists. */

export type BranchId = "all" | "gulberg" | "dha" | "johar";

export interface Branch {
  id: BranchId;
  name: string;
  meta: string;
  share: number; // share of group sales
  avgMod: number; // average-bill modifier vs group
  code?: string;
  weekSales?: number;
}

export const branches: Branch[] = [
  { id: "all", name: "All branches", meta: "3 branches", share: 1, avgMod: 1 },
  { id: "gulberg", name: "Gulberg", meta: "Branch · LHR-01", share: 0.46, avgMod: 1.06, code: "GLB-01", weekSales: 812400 },
  { id: "dha", name: "DHA Phase 5", meta: "Branch · LHR-02", share: 0.38, avgMod: 1.02, code: "DHA-02", weekSales: 668900 },
  { id: "johar", name: "Johar Town", meta: "Branch · LHR-03", share: 0.16, avgMod: 0.84, code: "JHR-03", weekSales: 287300 },
];

export const today = {
  sales: 284650,
  yesterday: 253200,
  bills: 186,
  yesterdayBills: 171,
  covers: 412,
  expenses: 14600,
  grossMargin: 0.62,
  hourLabels: ["11am", "12pm", "1pm", "2pm", "3pm", "4pm", "5pm", "6pm", "7pm", "8pm", "9pm"],
  hourly: [6200, 18400, 34600, 29800, 14200, 11800, 15600, 22400, 38200, 46800, 46650],
};

/** The floor at this time yesterday: what the Tables & floor cards measure their change against. Demo figures. */
export const floorYesterday = {
  occupancy: 42,
  guests: 36,
  minutesSeated: 41,
  openBills: 49200,
};

export type PayMethod = "Cash" | "Card" | "Wallet" | "Foodpanda";
export const payments: { method: PayMethod; label: string; value: number }[] = [
  { method: "Cash", label: "Cash", value: 118400 },
  { method: "Card", label: "Card", value: 96250 },
  { method: "Wallet", label: "JazzCash / Easypaisa", value: 41800 },
  { method: "Foodpanda", label: "Foodpanda", value: 28200 },
];

export type TableStatus = "available" | "occupied" | "billing" | "reserved" | "cleaning";
/** Floor / dining area id. The seeded floors are "main", "family" and "rooftop"; managers can add more. */
export type AreaId = string;

export interface Area {
  id: AreaId;
  name: string;
  /** letter used for table numbers on this floor, e.g. "T" for T1, T2 */
  prefix: string;
  decor: { label: string; x: number; y: number; w: number; h: number }[];
}

export const areas: Area[] = [
  {
    id: "main",
    name: "Main hall",
    prefix: "T",
    decor: [
      { label: "Entrance", x: 380, y: 572, w: 200, h: 28 },
      { label: "Cashier", x: 0, y: 250, w: 28, h: 120 },
      { label: "Kitchen pass", x: 932, y: 230, w: 28, h: 160 },
    ],
  },
  { id: "family", name: "Family hall", prefix: "F", decor: [{ label: "Entrance", x: 380, y: 572, w: 200, h: 28 }, { label: "Kids corner", x: 800, y: 470, w: 140, h: 100 }] },
  { id: "rooftop", name: "Rooftop", prefix: "R", decor: [{ label: "Stairs", x: 0, y: 260, w: 28, h: 100 }, { label: "BBQ grill", x: 820, y: 20, w: 120, h: 60 }] },
];

/** The floor plan is drawn on a 960 × 600 canvas; cx/cy are table centres on it. */
export const FLOOR_W = 960;
export const FLOOR_H = 600;

export interface DiningTable {
  no: string;
  seats: number;
  area: AreaId;
  cx: number;
  cy: number;
  status: TableStatus;
  guests?: number;
  /** minutes the party has been seated (demo seed; live time is tracked by the tables store) */
  mins?: number;
  bill?: number;
  server?: string;
  reservation?: { name: string; at: string; guests: number };
}

export const tables: DiningTable[] = [
  { no: "T1", seats: 2, area: "main", cx: 140, cy: 110, status: "occupied", guests: 2, mins: 34, bill: 3240, server: "Ayesha" },
  { no: "T2", seats: 4, area: "main", cx: 350, cy: 110, status: "available" },
  { no: "T3", seats: 4, area: "main", cx: 560, cy: 110, status: "billing", guests: 4, mins: 72, bill: 8650, server: "Ayesha" },
  { no: "T4", seats: 6, area: "main", cx: 790, cy: 110, status: "occupied", guests: 5, mins: 18, bill: 5120, server: "Saad" },
  { no: "T5", seats: 2, area: "main", cx: 140, cy: 300, status: "reserved", reservation: { name: "Farah Siddiqui", at: "8:30 PM", guests: 2 } },
  { no: "T6", seats: 4, area: "main", cx: 350, cy: 300, status: "occupied", guests: 3, mins: 51, bill: 6480, server: "Saad" },
  { no: "T7", seats: 8, area: "main", cx: 600, cy: 300, status: "occupied", guests: 8, mins: 26, bill: 14300, server: "Ayesha" },
  { no: "T8", seats: 4, area: "main", cx: 820, cy: 300, status: "cleaning" },
  { no: "T9", seats: 2, area: "main", cx: 140, cy: 480, status: "available" },
  { no: "T10", seats: 4, area: "main", cx: 350, cy: 480, status: "billing", guests: 2, mins: 64, bill: 4780, server: "Saad" },
  { no: "T11", seats: 6, area: "main", cx: 580, cy: 480, status: "reserved", reservation: { name: "Zain & family", at: "9:00 PM", guests: 6 } },
  { no: "T12", seats: 4, area: "main", cx: 800, cy: 480, status: "occupied", guests: 4, mins: 9, bill: 1850, server: "Ayesha" },
  { no: "F1", seats: 10, area: "family", cx: 300, cy: 200, status: "occupied", guests: 9, mins: 44, bill: 21400, server: "Saad" },
  { no: "F2", seats: 6, area: "family", cx: 700, cy: 200, status: "available" },
  { no: "F3", seats: 8, area: "family", cx: 460, cy: 430, status: "available" },
  { no: "R1", seats: 4, area: "rooftop", cx: 220, cy: 200, status: "available" },
  { no: "R2", seats: 2, area: "rooftop", cx: 480, cy: 200, status: "reserved", reservation: { name: "Ahmed Raza", at: "9:30 PM", guests: 2 } },
  { no: "R3", seats: 4, area: "rooftop", cx: 740, cy: 220, status: "occupied", guests: 2, mins: 12, bill: 2400, server: "Ayesha" },
  { no: "R4", seats: 6, area: "rooftop", cx: 480, cy: 430, status: "available" },
];

export const servers = ["Ayesha", "Saad", "Usman"];

export type TicketStatus = "new" | "preparing" | "ready";
export type Station = "Kitchen" | "BBQ" | "Tandoor" | "Bar";
export type ServiceType = "dine-in" | "takeaway" | "delivery";

export interface KitchenItem {
  qty: number;
  name: string;
  station: Station;
  /** size / options, e.g. "Full · Hot · Extra butter" */
  detail?: string;
  /** free-text note from the waiter, shown highlighted to the cook */
  note?: string;
  /** ticked off by the cook on the KDS */
  done?: boolean;
}

export interface Ticket {
  id: string;
  source: string;
  type: ServiceType;
  items: KitchenItem[];
  startedSecAgo: number;
  status: TicketStatus;
}

const K = (qty: number, name: string, station: Station, extra: Partial<KitchenItem> = {}): KitchenItem => ({ qty, name, station, ...extra });

export const tickets: Ticket[] = [
  {
    id: "#1048", source: "Dine-in · T7", type: "dine-in", startedSecAgo: 1210, status: "preparing",
    items: [K(2, "Chicken Karahi", "Kitchen", { detail: "Full · Hot", done: true }), K(4, "Garlic Naan", "Tandoor"), K(1, "Raita", "Kitchen", { done: true })],
  },
  {
    id: "#1051", source: "Delivery · Foodpanda", type: "delivery", startedSecAgo: 640, status: "preparing",
    items: [K(1, "Zinger Burger", "Kitchen", { detail: "Fries + drink", note: "No mayo" }), K(1, "Loaded Fries", "Kitchen"), K(2, "Mint Margarita", "Bar")],
  },
  {
    id: "#1052", source: "Dine-in · T12", type: "dine-in", startedSecAgo: 420, status: "new",
    items: [K(2, "Chicken Tikka", "BBQ", { detail: "Leg · Medium" }), K(1, "Mutton Biryani", "Kitchen", { detail: "Full" })],
  },
  {
    id: "#1046", source: "Dine-in · T1", type: "dine-in", startedSecAgo: 1080, status: "ready",
    items: [K(2, "Chicken Tikka", "BBQ", { detail: "Leg · Medium", done: true }), K(3, "Garlic Naan", "Tandoor", { done: true }), K(2, "Mint Margarita", "Bar", { done: true })],
  },
  {
    id: "#1047", source: "Dine-in · T4", type: "dine-in", startedSecAgo: 1320, status: "ready",
    items: [K(1, "Mutton Karahi", "Kitchen", { detail: "Full · Medium", done: true }), K(5, "Roghni Naan", "Tandoor", { done: true }), K(1, "Raita", "Kitchen", { done: true })],
  },
  {
    id: "#1049", source: "Takeaway · Hamza", type: "takeaway", startedSecAgo: 980, status: "ready",
    items: [K(3, "Seekh Kebab (4 pcs)", "BBQ", { detail: "Beef", done: true }), K(2, "Tandoori Roti", "Tandoor", { done: true })],
  },
  {
    id: "#1053", source: "Dine-in · F1", type: "dine-in", startedSecAgo: 150, status: "new",
    items: [K(1, "Beef Nihari", "Kitchen", { detail: "Nalli · Extra tarka" }), K(6, "Khameeri Roti", "Tandoor"), K(2, "Lassi", "Bar", { detail: "Sweet" })],
  },
];

/** Orders that "arrive" from other terminals every so often, so the KDS feels live in the demo. */
export const incomingTickets: Omit<Ticket, "startedSecAgo" | "status">[] = [
  { id: "#2107", source: "Delivery · Foodpanda", type: "delivery", items: [K(2, "Chicken Biryani", "Kitchen", { detail: "Single" }), K(2, "Raita", "Kitchen"), K(2, "Pepsi", "Bar", { detail: "300 ml" })] },
  { id: "#2108", source: "Dine-in · T6", type: "dine-in", items: [K(1, "Malai Boti", "BBQ"), K(1, "Chicken Tikka", "BBQ", { detail: "Breast · Hot" }), K(4, "Plain Naan", "Tandoor")] },
  { id: "#2109", source: "Takeaway · Sana", type: "takeaway", items: [K(1, "Chicken White Handi", "Kitchen", { detail: "Half · Mild", note: "Pack gravy separately" }), K(3, "Roghni Naan", "Tandoor")] },
  { id: "#2110", source: "Dine-in · T4", type: "dine-in", items: [K(2, "Doodh Patti Chai", "Bar"), K(2, "Gulab Jamun (2 pcs)", "Kitchen")] },
];

export const bestSellers = [
  { emoji: "🍛", name: "Chicken Karahi (full)", qty: 412, unit: "plates", revenue: 741600 },
  { emoji: "🍚", name: "Mutton Biryani", qty: 338, unit: "plates", revenue: 473200 },
  { emoji: "🍲", name: "Beef Nihari", qty: 256, unit: "plates", revenue: 307200 },
  { emoji: "🍢", name: "Seekh Kebab", qty: 301, unit: "skewers", revenue: 270900 },
  { emoji: "🍔", name: "Zinger Burger", qty: 284, unit: "pcs", revenue: 198800 },
];

export interface Bill {
  no: number;
  time: string;
  cashier: string;
  where: string;
  amount: number;
  pay: string;
  /** branch that rang the bill up; demo bills without one are spread across branches */
  branch?: BranchId;
}

export const latestBills: Bill[] = [
  { no: 214, time: "8:14 PM", cashier: "Usman", where: "Table F1", amount: 6950, pay: "Card" },
  { no: 213, time: "8:09 PM", cashier: "Ayesha", where: "Table T12", amount: 1850, pay: "Cash" },
  { no: 212, time: "8:05 PM", cashier: "Usman", where: "Foodpanda", amount: 2340, pay: "Online" },
  { no: 211, time: "7:58 PM", cashier: "Nida", where: "Takeaway", amount: 1280, pay: "JazzCash" },
];

export const incomingBills: Omit<Bill, "no" | "time">[] = [
  { cashier: "Saad", where: "Table T4", amount: 5120, pay: "Card" },
  { cashier: "Usman", where: "Takeaway", amount: 1640, pay: "Cash" },
  { cashier: "Ayesha", where: "Table T6", amount: 6480, pay: "Easypaisa" },
  { cashier: "Nida", where: "Foodpanda", amount: 2890, pay: "Online" },
];

export const lowStock = [
  { name: "Chicken (boneless)", unit: "kg", have: 6, reorder: 15, max: 40 },
  { name: "Basmati rice", unit: "kg", have: 9, reorder: 20, max: 50 },
  { name: "Cooking oil", unit: "L", have: 12, reorder: 15, max: 40 },
  { name: "Fresh mint", unit: "bunch", have: 4, reorder: 10, max: 30 },
];

export const staff = [
  { initials: "UM", name: "Usman Malik", role: "Cashier · Counter 1", sales: 98400, orders: 64, onFloor: true },
  { initials: "AR", name: "Ayesha Rauf", role: "Waiter · Main hall", sales: 76200, orders: 41, onFloor: true },
  { initials: "SH", name: "Saad Hussain", role: "Waiter · Family hall", sales: 62850, orders: 33, onFloor: true },
  { initials: "NK", name: "Nida Kamal", role: "Cashier · On break", sales: 47200, orders: 48, onFloor: false },
];

export const notifications = [
  { tone: "critical", text: "Order #1048 is running late", time: "1 min ago" },
  { tone: "warning", text: "Chicken (boneless) is below reorder level", time: "12 min ago" },
  { tone: "info", text: "New booking: Zain & family, 6 guests at 9:00 PM", time: "25 min ago" },
  { tone: "success", text: "Rider picked up order #1046", time: "31 min ago" },
] as const;

/* ---------- 30-day history (deterministic, so server and client agree) ---------- */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WEEKDAY = [1.2, 0.78, 0.74, 0.8, 0.88, 1.12, 1.3]; // Sun..Sat

export interface DayPoint {
  date: Date;
  sales: number;
  bills: number;
}

export function buildHistory(now: Date, days = 30): DayPoint[] {
  const rand = mulberry32(1907);
  const out: DayPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const sales = i === 0 ? today.sales : i === 1 ? today.yesterday : 248000 * WEEKDAY[d.getDay()] * (0.88 + rand() * 0.24);
    const bills = i === 0 ? today.bills : i === 1 ? today.yesterdayBills : Math.round(sales / (1500 * (0.94 + rand() * 0.12)));
    out.push({ date: d, sales, bills });
  }
  return out;
}
