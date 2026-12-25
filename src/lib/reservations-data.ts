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
