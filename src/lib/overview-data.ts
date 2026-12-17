/* Demo data for the overview dashboard (orders, delivery map, trends). Swap for API calls later. */

const FLUENT = (name: string) =>
  `https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/${encodeURIComponent(name)}/3D/${name.toLowerCase().replace(/ /g, "_")}_3d.png`;

/** 3D illustrations for the stat cards (Microsoft Fluent Emoji, MIT). */
export const ILLUSTRATION = {
  preparing: FLUENT("Pot of food"),
  delivery: FLUENT("Motor scooter"),
  delivered: FLUENT("Shopping bags"),
  scooter: FLUENT("Motor scooter"),
};

export interface TrendPoint {
  label: string;
  full: string;
  orders: number;
}

/** Orders per month, Dec 2025 → Nov 2026 (the current month is last). */
export const monthlyOrders: TrendPoint[] = [
  ["Dec", "December", 214],
  ["Jan", "January", 248],
  ["Feb", "February", 231],
  ["Mar", "March", 286],
  ["Apr", "April", 302],
  ["May", "May", 268],
  ["Jun", "June", 376],
  ["Jul", "July", 341],
  ["Aug", "August", 298],
  ["Sep", "September", 322],
  ["Oct", "October", 352],
  ["Nov", "November", 389],
].map(([label, full, orders]) => ({ label: label as string, full: full as string, orders: orders as number }));

/** Orders per day, this week. */
export const weeklyOrders: TrendPoint[] = [
  ["Mon", "Monday", 46],
  ["Tue", "Tuesday", 52],
  ["Wed", "Wednesday", 49],
  ["Thu", "Thursday", 61],
  ["Fri", "Friday", 78],
  ["Sat", "Saturday", 92],
  ["Sun", "Sunday", 71],
].map(([label, full, orders]) => ({ label: label as string, full: full as string, orders: orders as number }));

/** Riders and customers shown as pins on the live map (x / y on a 360 × 200 canvas). */
export const mapPins = [
  { name: "Bilal Ahmed", role: "Rider", x: 58, y: 58, tone: "from-[#ffb489] to-[#f26b2a]" },
  { name: "Hira Khan", role: "Customer", x: 150, y: 34, tone: "from-[#a5b4fc] to-[#6366f1]" },
  { name: "Usman Tariq", role: "Rider", x: 262, y: 64, tone: "from-[#86efac] to-[#16a34a]" },
  { name: "Sana Malik", role: "Customer", x: 318, y: 120, tone: "from-[#f9a8d4] to-[#db2777]" },
  { name: "Ali Raza", role: "Rider", x: 104, y: 146, tone: "from-[#fcd34d] to-[#d97706]" },
  { name: "Zara Sheikh", role: "Customer", x: 214, y: 158, tone: "from-[#67e8f9] to-[#0891b2]" },
];

/** Names for orders whose ticket only names a table or a platform. */
export const DEMO_CUSTOMERS = ["Ahmed Raza", "Fatima Noor", "Hamza Ali", "Ayesha Khan", "Bilal Shah", "Mariam Iqbal", "Omer Farooq", "Sana Javed"];

/** A stable demo star rating (4.5 – 4.9) for a dish. */
export function ratingOf(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (45 + (h % 5)) / 10;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

/* ---------------------------------------------------------------- live operations (Option B) */

/** Sales per hour in rupees, 11 am → 11 pm. Today runs up to the current hour (8 pm). */
export const SALES_HOURS = ["11 am", "12 pm", "1 pm", "2 pm", "3 pm", "4 pm", "5 pm", "6 pm", "7 pm", "8 pm", "9 pm", "10 pm", "11 pm"];
export const salesToday: (number | null)[] = [3200, 9800, 17500, 21400, 12600, 8900, 9600, 14200, 22800, 26400, null, null, null];
export const salesLastWeek: number[] = [2800, 8600, 15900, 19000, 11800, 8100, 8400, 12900, 20100, 21900, 24600, 15200, 6100];

/** Best sellers by menu id for each period, with plates sold and the change on the period before. */
export type TopRange = "today" | "week" | "month";
export const topDishesByRange: Record<TopRange, { id: string; sold: number; change: number }[]> = {
  today: [
    { id: "chk-karahi", sold: 86, change: 12 },
    { id: "chk-biryani", sold: 74, change: 8 },
    { id: "tikka", sold: 61, change: 5 },
    { id: "zinger", sold: 58, change: -3 },
    { id: "nihari", sold: 44, change: 4 },
  ],
  week: [
    { id: "chk-karahi", sold: 512, change: 9 },
    { id: "chk-biryani", sold: 468, change: 6 },
    { id: "tikka", sold: 401, change: 11 },
    { id: "zinger", sold: 377, change: -2 },
    { id: "nihari", sold: 296, change: 3 },
  ],
  month: [
    { id: "chk-biryani", sold: 2140, change: 7 },
    { id: "chk-karahi", sold: 2086, change: 4 },
    { id: "tikka", sold: 1712, change: 9 },
    { id: "nihari", sold: 1320, change: 5 },
    { id: "zinger", sold: 1288, change: -4 },
  ],
};

/** Today's best sellers (kept for older cards). */
export const topDishesToday = [
  { id: "chk-karahi", sold: 86, change: 12 },
  { id: "chk-biryani", sold: 74, change: 8 },
  { id: "tikka", sold: 61, change: 5 },
  { id: "zinger", sold: 58, change: -3 },
  { id: "nihari", sold: 44, change: 4 },
];

/** Delivery orders already with a rider (the kitchen no longer holds their tickets). */
export const onTheRoad = [
  { id: "#1047", customer: "Hira Khan", rider: "Bilal Ahmed", platform: "Foodpanda", area: "Gulberg III", etaSec: 504, items: ["chk-karahi", "tikka"] },
  { id: "#1045", customer: "Zara Sheikh", rider: "Usman Tariq", platform: "Own delivery", area: "MM Alam Rd", etaSec: 186, items: ["chk-biryani"] },
];

/** Orders finished earlier today, before this screen opened (live served tickets add to it). */
export const DELIVERED_BEFORE = 26;
/** Other deliveries out with riders today that the demo doesn't list one by one. */
export const ROAD_BEFORE = 12;
/** Kitchen tickets each station can hold before it backs up. */
export const STATION_CAPACITY = { Kitchen: 8, BBQ: 6, Tandoor: 6, Bar: 4 } as const;

/* ---------------------------------------------------------------- sales over time (daily / weekly / monthly) */

export type SalesRange = "day" | "week" | "month";

export interface SalesSeries {
  /** card title and what the big number covers */
  title: string;
  /** one label per point, for the tooltip */
  points: string[];
  /** x-axis labels (empty strings stay blank) */
  axis: string[];
  /** this period; null after "now" */
  now: (number | null)[];
  /** the period to compare with */
  before: number[];
  /** legend, tooltip and delta wording */
  nowLabel: string;
  beforeLabel: string;
  /** names of the compared points, when they differ from this period's (e.g. Oct 14) */
  beforePoints?: string[];
  /** how far through the current point we are (0–1), so the comparison is like for like */
  share: number;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKEND = [1.04, 0.82, 0.86, 0.9, 0.98, 1.3, 1.42]; // Sun … Sat: Friday and Saturday are the busy days
const wobble = (n: number, k: number) => ((n * k + 11) % 17 - 8) / 100; // small, repeatable ups and downs (no Math.sin, so server and browser agree)

/** Nov 2026 starts on a Sunday; Oct 2026 on a Thursday. Today is Sat 28 Nov, so the 28th is part-way through. */
const nov = Array.from({ length: 30 }, (_, i) => {
  const d = i + 1;
  return Math.round((118000 * WEEKEND[i % 7] * (1 + wobble(d, 37)) + d * 350) / 100) * 100;
});
const oct = Array.from({ length: 30 }, (_, i) => {
  const d = i + 1;
  return Math.round((112000 * WEEKEND[(i + 4) % 7] * (1 + wobble(d, 29)) + d * 300) / 100) * 100;
});
const TODAY_SO_FAR = 146400;

export const SALES: Record<SalesRange, SalesSeries> = {
  day: {
    title: "Sales today",
    points: SALES_HOURS,
    axis: ["11a", "", "1p", "", "3p", "", "5p", "", "7p", "", "9p", "", "11p"],
    now: salesToday,
    before: salesLastWeek,
    nowLabel: "Today",
    beforeLabel: "Same day last week",
    share: 1,
  },
  week: {
    title: "Sales this week",
    points: ["Mon 23 Nov", "Tue 24 Nov", "Wed 25 Nov", "Thu 26 Nov", "Fri 27 Nov", "Sat 28 Nov", "Sun 29 Nov"],
    axis: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    now: [98200, 104600, 112300, 126800, 171900, TODAY_SO_FAR, null],
    before: [91500, 99800, 108400, 118200, 158300, 183600, 167900],
    nowLabel: "This week",
    beforeLabel: "Last week",
    share: 0.72,
  },
  month: {
    title: "Sales this month",
    points: Array.from({ length: 30 }, (_, i) => `${DAYS[i % 7]} ${i + 1} Nov`),
    axis: Array.from({ length: 30 }, (_, i) => ([1, 5, 10, 15, 20, 25, 30].includes(i + 1) ? String(i + 1) : "")),
    now: nov.map((v, i) => (i < 27 ? v : i === 27 ? TODAY_SO_FAR : null)),
    before: oct,
    nowLabel: "This month",
    beforeLabel: "Last month",
    beforePoints: Array.from({ length: 30 }, (_, i) => `${DAYS[(i + 4) % 7]} ${i + 1} Oct`),
    share: 0.72,
  },
};
