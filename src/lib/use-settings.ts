"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api-client";
import { useSession } from "./session";
import {
  DEFAULT_SETTINGS,
  getSettings,
  isHappyHourActive,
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

/** Is the happy hour from Settings › Discounts running at this moment? */
export function happyHourNow(s: Settings = getSettings(), now = new Date()) {
  return isHappyHourActive(s, now.getTime());
}

export interface PrintOutcomeEntry {
  ok: boolean;
  printerName: string;
  error?: string;
}

/** Formats real server ESC/POS print outcomes without inventing fake printer names. */
export function formatPrintOutcome(results: readonly PrintOutcomeEntry[]): {
  sentNames: string[];
  failed: Array<{ printerName: string; error: string }>;
  summary: string;
} {
  const sentNames = [...new Set(results.filter((r) => r.ok && r.printerName).map((r) => r.printerName))];
  const failed = results
    .filter((r) => !r.ok)
    .map((r) => ({
      printerName: r.printerName || "printer",
      error: r.error || "Print failed",
    }));

  if (sentNames.length === 0 && failed.length === 0) {
    return { sentNames, failed, summary: "No enabled printer configured" };
  }
  if (sentNames.length > 0 && failed.length === 0) {
    return { sentNames, failed, summary: `Sent to ${sentNames.join(", ")}` };
  }
  if (sentNames.length === 0) {
    const first = failed[0]!;
    return {
      sentNames,
      failed,
      summary: `Failed on ${first.printerName}: ${first.error}`,
    };
  }
  return {
    sentNames,
    failed,
    summary: `Sent to ${sentNames.join(", ")} · failed on ${failed.map((f) => f.printerName).join(", ")}`,
  };
}

/** Settings › Notifications: does this alert show inside the POS? */
export const notifiesInApp = (kind: keyof Settings["notify"], s: Settings = getSettings()) => s.notify[kind].includes("app");
