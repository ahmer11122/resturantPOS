import type { ReportDef } from "../report-core";

export const OPERATIONS: ReportDef[] = [
  {
    id: "table-turnover",
    title: "Table turnover & dining time",
    category: "operations",
    isNew: true,
    description: "How often each table is turned, how long guests stay and how full the floor is, hour by hour.",
  },
  {
    id: "ticket-times",
    title: "Kitchen preparation time",
    category: "operations",
    description: "How long each station takes from ticket printed to dish ready, and how many ran late.",
  },
  {
    id: "delivery",
    title: "Delivery status & time",
    category: "operations",
    isNew: true,
    description: "Own riders and Foodpanda: orders delivered, cancelled or returned, and how long delivery took.",
  },
];
