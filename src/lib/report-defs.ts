/*
 * The report catalogue, in the order of the Reports library: nine categories, each in its own file under
 * lib/report-catalog. Shapes, dates and the runner live in lib/report-core and are re-exported here.
 * All 41 report IDs are preserved; the 12 core reports are tagged `live: true` and backed by SQLite APIs.
 */
import { hasPerm, type Perm } from "./permissions";
import { AUDIT } from "./report-catalog/audit";
import { CUSTOMERS_REPORTS } from "./report-catalog/customers";
import { FINANCE } from "./report-catalog/finance";
import { INVENTORY } from "./report-catalog/inventory";
import { MENU } from "./report-catalog/menu";
import { OPERATIONS } from "./report-catalog/operations";
import { PAYMENTS } from "./report-catalog/payments";
import { SALES } from "./report-catalog/sales";
import { STAFF } from "./report-catalog/staff";
import type { ReportDef } from "./report-core";

export * from "./report-core";

/** The 12 core reports connected to live indexed SQLite queries. */
export const LIVE_REPORT_IDS: ReadonlySet<string> = new Set<string>([
  "sales-summary",
  "payment-methods",
  "shift-report",
  "x-report",
  "z-report",
  "tax-summary",
  "discounts-comps",
  "void-orders",
  "refunds",
  "stock-levels",
  "consumption",
  "expenses",
]);

/** Shift/X/Z reports accessible to cashiers via `dayClose` permission without full `reports`. */
export const CASHIER_REPORT_IDS: ReadonlySet<string> = new Set<string>([
  "shift-report",
  "x-report",
  "z-report",
]);

const RAW_REPORTS: ReportDef[] = [
  ...SALES,
  ...MENU,
  ...PAYMENTS,
  ...AUDIT,
  ...INVENTORY,
  ...STAFF,
  ...OPERATIONS,
  ...CUSTOMERS_REPORTS,
  ...FINANCE,
];

export const ALL_REPORT_IDS: ReadonlySet<string> = new Set<string>(RAW_REPORTS.map((r) => r.id));

export const REPORTS: ReportDef[] = RAW_REPORTS.map((r) => ({
  ...r,
  live: LIVE_REPORT_IDS.has(r.id),
}));

export const reportById = (id: string) => REPORTS.find((r) => r.id === id) ?? REPORTS[0];

export function canAccessReport(
  perms: ReadonlySet<Perm> | readonly Perm[] | null | undefined,
  reportId: string,
): boolean {
  if (hasPerm(perms, "reports")) return true;
  if (hasPerm(perms, "dayClose") && CASHIER_REPORT_IDS.has(reportId)) return true;
  return false;
}

export function canAccessOverview(
  perms: ReadonlySet<Perm> | readonly Perm[] | null | undefined,
): boolean {
  return hasPerm(perms, "reports") || hasPerm(perms, "dayClose");
}
