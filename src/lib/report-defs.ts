/*
 * The report catalogue, in the order of the Reports library: nine categories, each in its own file under
 * lib/report-catalog. Shapes, dates and the runner live in lib/report-core and are re-exported here.
 */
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

export const REPORTS: ReportDef[] = [...SALES, ...MENU, ...PAYMENTS, ...AUDIT, ...INVENTORY, ...STAFF, ...OPERATIONS, ...CUSTOMERS_REPORTS, ...FINANCE];

export const reportById = (id: string) => REPORTS.find((r) => r.id === id) ?? REPORTS[0];
