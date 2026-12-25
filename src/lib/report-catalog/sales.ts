import { ALL_GROUPS, type ReportDef } from "../report-core";

export const SALES: ReportDef[] = [
  {
    id: "kpi-dashboard",
    title: "KPI dashboard",
    category: "sales",
    isNew: true,
    description: "Total orders, average order value, net sales and gross profit at a glance, for any period.",
    groups: ALL_GROUPS,
  },
  {
    id: "sales-summary",
    title: "Daily, weekly & monthly sales",
    category: "sales",
    description: "Sales for each day, week or month of any date range, side by side with the period before.",
    groups: ALL_GROUPS,
  },
  {
    id: "gross-to-net",
    title: "Gross, discounts, tax & net",
    category: "sales",
    isNew: true,
    description: "From gross sales to net: discounts, comps and refunds taken off, then tax and service charge added on.",
    groups: ALL_GROUPS,
  },
  {
    id: "sales-by-hour",
    title: "Hourly sales · peak hours",
    category: "sales",
    description: "When the money comes in: every trading hour added up across the dates you picked.",
  },
  {
    id: "sales-by-type",
    title: "Order type: dine-in, takeaway, delivery",
    category: "sales",
    description: "Dine-in, takeaway, your own riders and Foodpanda, with orders and bill size for each.",
  },
];
