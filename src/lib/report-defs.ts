/*
 * The report catalogue, in the order of the Reports library: nine categories, each in its own file under
 * lib/report-catalog. Shared shapes, constants and date helpers live in lib/report-core and are re-exported here.
 * All 40 report IDs are preserved and tagged `live: true`, backed by indexed SQLite APIs.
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

/** All 40 reports connected to live indexed SQLite queries. */
export const LIVE_REPORT_IDS: ReadonlySet<string> = new Set<string>([
  "kpi-dashboard",
  "sales-summary",
  "gross-to-net",
  "sales-by-hour",
  "sales-by-type",
  "item-sales",
  "category-sales",
  "deal-sales",
  "top-slow",
  "modifiers",
  "item-margin",
  "payment-methods",
  "shift-report",
  "x-report",
  "z-report",
  "cash-drawer",
  "pending-payments",
  "tax-summary",
  "discounts-comps",
  "void-orders",
  "refunds",
  "reprint-price",
  "kot-changes",
  "user-activity",
  "stock-levels",
  "consumption",
  "purchases",
  "wastage",
  "stock-variance",
  "staff-sales",
  "tips-service",
  "attendance",
  "table-turnover",
  "ticket-times",
  "delivery",
  "top-customers",
  "customer-history",
  "loyalty-credit",
  "expenses",
  "pnl",
]);

/** Filter controls supported by each live report (controls not listed are hidden so no filter is dead). */
const REPORT_FILTERS: Readonly<Record<string, ReadonlyArray<ReportFilterKey>>> = {
  "kpi-dashboard": ["channels", "dayparts", "staff", "categories"],
  "sales-summary": ["channels", "dayparts", "staff", "categories"],
  "gross-to-net": ["channels", "dayparts", "staff", "categories"],
  "sales-by-hour": ["channels", "dayparts", "staff"],
  "sales-by-type": ["channels", "dayparts", "staff"],
  "item-sales": ["channels", "dayparts", "staff", "categories"],
  "category-sales": ["channels", "dayparts", "staff", "categories"],
  "deal-sales": ["channels", "dayparts", "staff"],
  "top-slow": ["channels", "dayparts", "staff", "categories"],
  modifiers: ["channels", "dayparts", "staff", "categories"],
  "item-margin": ["channels", "dayparts", "staff", "categories"],
  "payment-methods": ["channels", "dayparts", "staff", "categories"],
  "tax-summary": ["channels", "dayparts", "staff", "categories"],
  "z-report": ["channels", "dayparts", "staff", "categories"],
  "shift-report": [],
  "x-report": [],
  "cash-drawer": [],
  "pending-payments": ["channels", "staff"],
  "discounts-comps": ["channels", "dayparts", "staff"],
  "void-orders": ["channels", "dayparts", "staff"],
  refunds: ["channels", "dayparts", "staff"],
  "reprint-price": ["dayparts", "staff"],
  "kot-changes": ["channels", "dayparts", "staff"],
  "user-activity": ["dayparts", "staff"],
  "stock-levels": [],
  consumption: [],
  purchases: [],
  wastage: ["dayparts", "staff"],
  "stock-variance": [],
  "staff-sales": ["channels", "dayparts", "staff"],
  "tips-service": ["channels", "dayparts", "staff"],
  attendance: ["staff"],
  "table-turnover": ["dayparts", "staff"],
  "ticket-times": ["channels", "dayparts"],
  delivery: ["channels", "dayparts", "staff"],
  "top-customers": ["channels", "dayparts", "staff"],
  "customer-history": ["channels", "dayparts", "staff"],
  "loyalty-credit": ["staff"],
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
