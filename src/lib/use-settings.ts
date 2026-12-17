"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api-client";
import { useSession } from "./session";
import {
  DEFAULT_SETTINGS,
  getSettings,
  subscribeSettings,
  type OrderKind,
  type ServerSettingsSnapshot,
  type Settings,
} from "./settings";

/**
 * The settings in force, kept live: hydrated from `GET /api/settings` via TanStack Query inside
 * `<AppProviders />` and mirrored to the store so every screen and helper stays synchronous.
 */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, () => DEFAULT_SETTINGS);
}

/** Raw server settings query (incl. `rolePerms`, `deductOn`, and `branch`) backed by TanStack Query. */
export function useServerSettings() {
  const session = useSession();
  return useQuery({
    queryKey: ["settings", session?.branchId ?? "default"],
    queryFn: () => apiGet<ServerSettingsSnapshot>("/api/settings"),
    enabled: Boolean(session && !session.locked),
    staleTime: 60_000,
  });
}

/* ------------------------------------------------------------------ helpers the screens share */

/** The POS order types as Settings names them. */
export const KIND_OF = { "dine-in": "dine", takeaway: "take", delivery: "del" } as const satisfies Record<string, OrderKind>;
export const KIND_LABEL: Record<OrderKind, string> = { dine: "Dine-in", take: "Takeaway", del: "Delivery" };

/** "8:15 PM" or "20:15", as Settings › General says. */
export function timeText(d: Date | number, s: Settings = getSettings()) {
  const date = typeof d === "number" ? new Date(d) : d;
  return s.timeFormat === "24"
    ? `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    : date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** 07/12/2026, 12/07/2026 or 2026-12-07, as Settings › General says. */
export function dateText(d: Date | number, s: Settings = getSettings()) {
  const date = typeof d === "number" ? new Date(d) : d;
  const dd = String(date.getDate()).padStart(2, "0"), mm = String(date.getMonth() + 1).padStart(2, "0"), y = date.getFullYear();
  return s.dateFormat === "mdy" ? `${mm}/${dd}/${y}` : s.dateFormat === "ymd" ? `${y}-${mm}-${dd}` : `${dd}/${mm}/${y}`;
}

/** An order number with the prefix from Settings › Orders, e.g. SR-1054. */
export const orderCode = (n: number | string, s: Settings = getSettings()) => `${s.orderPrefix}${n}`;
/** A bill number with the prefix from Settings › Billing, e.g. INV-1054. */
export const billCode = (n: number | string, s: Settings = getSettings()) => `${s.billPrefix}${n}`;

/** 0300 •••• 334 when Settings › Security hides phone numbers. */
export function phoneText(p: string, s: Settings = getSettings()) {
  if (!s.maskPhones || !p) return p;
  const digits = p.replace(/\D/g, "");
  if (digits.length < 7) return p;
  return `${digits.slice(0, 4)} •••• ${digits.slice(-3)}`;
}

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Is the happy hour from Settings › Discounts running at this moment? */
export function happyHourNow(s: Settings = getSettings(), now = new Date()) {
  if (!s.happyHour || s.happyPct <= 0) return false;
  const t = now.getHours() * 60 + now.getMinutes(), a = minutesOf(s.happyFrom), b = minutesOf(s.happyTo);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

/** The printers that are switched on and print this kind of ticket. */
export function printersFor(kind: "receipt" | string, s: Settings = getSettings()) {
  return s.printers.filter((p) => p.on && (kind === "receipt" ? /receipt|bill/i.test(p.prints) : new RegExp(`KOT.*${kind}`, "i").test(p.prints)));
}

/** Does the cash drawer open for this payment (Settings › Payments and Printers & devices)? */
export function drawerOpens(method: "cash" | "card" | "wallet" | "other", s: Settings = getSettings()) {
  if (s.drawerKick === "never") return false;
  if (s.drawerKick === "all") return true;
  return method === "cash" && s.drawerOnCash;
}

/** Where a receipt prints: "Counter printer × 2", or why it did not. */
export function receiptPrintText(s: Settings = getSettings()) {
  const ps = printersFor("receipt", s);
  if (!ps.length) return "no receipt printer is switched on";
  return `${ps.map((p) => p.name).join(", ")}${s.copies > 1 ? ` × ${s.copies} copies` : ""} · ${s.paper} mm`;
}

/** Settings › Notifications: does this alert show inside the POS? */
export const notifiesInApp = (kind: keyof Settings["notify"], s: Settings = getSettings()) => s.notify[kind].includes("app");
