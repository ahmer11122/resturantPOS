/*
 * The report catalogue, in the order of the Reports library: nine categories, each in its own file under
 * lib/report-catalog. Shapes, dates and the runner live in lib/report-core and are re-exported here.
 * All 40 report IDs are preserved; the 20 core reports are tagged `live: true` and backed by SQLite APIs.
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
import type { ReportDef, ReportFilterKey } from "./report-core";

export * from "./report-core";

/** The 20 core reports connected to live indexed SQLite queries. */
export const LIVE_REPORT_IDS: ReadonlySet<string> = new Set<string>([
  "sales-summary",
  "sales-by-hour",
  "sales-by-type",
  "item-sales",
  "category-sales",
  "top-slow",
  "payment-methods",
  "shift-report",
  "x-report",
  "z-report",
  "cash-drawer",
  "tax-summary",
  "discounts-comps",
  "void-orders",
  "refunds",
  "stock-levels",
  "consumption",
  "staff-sales",
  "expenses",
  "pnl",
]);

/** Filter controls supported by each live report (controls not listed are hidden so no filter is dead). */
const REPORT_FILTERS: Readonly<Record<string, ReadonlyArray<ReportFilterKey>>> = {
  "sales-summary": ["channels", "dayparts", "staff", "categories"],
  "sales-by-hour": ["channels", "dayparts", "staff"],
  "sales-by-type": ["channels", "dayparts", "staff"],
  "item-sales": ["channels", "dayparts", "staff", "categories"],
  "category-sales": ["channels", "dayparts", "staff", "categories"],
  "top-slow": ["channels", "dayparts", "staff", "categories"],
  "payment-methods": ["channels", "dayparts", "staff", "categories"],
  "tax-summary": ["channels", "dayparts", "staff", "categories"],
  "z-report": ["channels", "dayparts", "staff", "categories"],
  "shift-report": [],
  "x-report": [],
  "cash-drawer": [],
  "discounts-comps": ["channels", "dayparts", "staff"],
  "void-orders": ["channels", "dayparts", "staff"],
  refunds: ["channels", "dayparts", "staff"],
  "stock-levels": [],
  consumption: [],
  "staff-sales": ["channels", "dayparts", "staff"],
  expenses: ["staff"],
  pnl: [],
};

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
  filters: r.filters ?? REPORT_FILTERS[r.id],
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
