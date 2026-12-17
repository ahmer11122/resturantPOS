/* Demo reservation book. Dates are stored as a day offset from today so the demo always looks current. */

export type BookingStatus = "booked" | "confirmed" | "arrived" | "completed" | "no-show" | "cancelled";
export type Occasion = "Birthday" | "Anniversary" | "Business" | "Family" | "Date night" | "Other";
export type BookingSource = "Phone" | "WhatsApp" | "Website" | "Walk-in";

export interface Booking {
  id: string;
  name: string;
  phone: string;
  guests: number;
  /** 0 = today, 1 = tomorrow, … */
  day: number;
  /** minutes from midnight */
  start: number;
  /** minutes */
  duration: number;
  table: string;
  status: BookingStatus;
  source: BookingSource;
  occasion?: Occasion;
  note?: string;
  deposit?: { amount: number; paid: boolean };
}

/** Service hours shown on the timeline. */
export const OPEN_MIN = 12 * 60; // 12:00 PM
export const CLOSE_MIN = 24 * 60; // midnight
export const SLOT_MIN = 30;
export const DURATIONS = [60, 90, 120, 150, 180];
export const OCCASIONS: Occasion[] = ["Birthday", "Anniversary", "Business", "Family", "Date night", "Other"];
export const SOURCES: BookingSource[] = ["Phone", "WhatsApp", "Website", "Walk-in"];
/** Parties at or above this size need a deposit. */
export const DEPOSIT_FROM_GUESTS = 8;
export const DEPOSIT_PER_GUEST = 500;

const t = (h: number, m = 0) => h * 60 + m;

let n = 0;
const B = (b: Omit<Booking, "id" | "source"> & { source?: BookingSource }): Booking => ({ id: `R-${(++n).toString().padStart(3, "0")}`, source: "Phone", ...b });

export const seedBookings: Booking[] = [
  // today — lunch, already done
  B({ name: "Nadia Khan", phone: "0300 1112233", guests: 4, day: 0, start: t(13), duration: 90, table: "T6", status: "completed" }),
  B({ name: "Imran & colleagues", phone: "0321 4455667", guests: 6, day: 0, start: t(13, 30), duration: 90, table: "T7", status: "completed", occasion: "Business" }),
  B({ name: "Sara Malik", phone: "0333 9988776", guests: 2, day: 0, start: t(14), duration: 60, table: "T2", status: "no-show" }),
  // today — dinner
  B({ name: "Farah Siddiqui", phone: "0300 5566778", guests: 2, day: 0, start: t(20, 30), duration: 90, table: "T5", status: "confirmed", occasion: "Anniversary", note: "Window side if possible, small cake at dessert" }),
  B({ name: "Zain & family", phone: "0345 2233445", guests: 6, day: 0, start: t(21), duration: 120, table: "T11", status: "confirmed", occasion: "Family", note: "Needs a high chair", source: "WhatsApp" }),
  B({ name: "Corporate dinner", phone: "0423 5751234", guests: 8, day: 0, start: t(21, 15), duration: 150, table: "F3", status: "booked", occasion: "Business", note: "Set menu B", deposit: { amount: 4000, paid: false } }),
  B({ name: "Ahmed Raza", phone: "0312 7788990", guests: 2, day: 0, start: t(21, 30), duration: 90, table: "R2", status: "booked", source: "Website" }),
  B({ name: "Hassan Raza", phone: "0301 3344556", guests: 4, day: 0, start: t(21, 45), duration: 90, table: "T2", status: "confirmed" }),
  B({ name: "Usman Tariq", phone: "0322 6677889", guests: 2, day: 0, start: t(22, 15), duration: 60, table: "T9", status: "booked", occasion: "Date night", source: "WhatsApp" }),
  // tomorrow
  B({ name: "Ayesha Noor", phone: "0300 1234567", guests: 5, day: 1, start: t(13), duration: 90, table: "T4", status: "confirmed", occasion: "Birthday", note: "Bringing own cake" }),
  B({ name: "Kamran Ali", phone: "0333 2345678", guests: 10, day: 1, start: t(20), duration: 150, table: "F1", status: "confirmed", occasion: "Family", deposit: { amount: 5000, paid: true } }),
  B({ name: "Mehwish & friends", phone: "0345 3456789", guests: 4, day: 1, start: t(21), duration: 90, table: "R1", status: "booked", source: "Website" }),
  B({ name: "Bilal Sheikh", phone: "0311 4567890", guests: 2, day: 1, start: t(21, 30), duration: 90, table: "T1", status: "booked" }),
  // later this week
  B({ name: "Hina Javed", phone: "0300 5678901", guests: 8, day: 2, start: t(20, 30), duration: 120, table: "T7", status: "booked", occasion: "Birthday", deposit: { amount: 4000, paid: false } }),
  B({ name: "Omar Farooq", phone: "0321 6789012", guests: 3, day: 3, start: t(19, 30), duration: 90, table: "T3", status: "confirmed" }),
  B({ name: "Wedding family dinner", phone: "0333 7890123", guests: 10, day: 5, start: t(21), duration: 180, table: "F1", status: "confirmed", occasion: "Family", deposit: { amount: 5000, paid: true }, note: "Mehndi night — extra naan, cold drinks on arrival" }),
  B({ name: "Saad Qureshi", phone: "0302 8901234", guests: 2, day: 6, start: t(20), duration: 90, table: "R2", status: "booked", occasion: "Date night", source: "Website" }),
];

export const fmtMin = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ap}`;
};

/** Bookings that still hold their table (finished or dropped ones don't). */
export const isActive = (b: Booking) => b.status === "booked" || b.status === "confirmed" || b.status === "arrived";

export const overlaps = (a: { start: number; duration: number }, b: { start: number; duration: number }) =>
  a.start < b.start + b.duration && b.start < a.start + a.duration;
