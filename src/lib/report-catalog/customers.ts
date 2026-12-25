import type { ReportDef } from "../report-core";

export const CUSTOMERS_REPORTS: ReportDef[] = [
  {
    id: "top-customers",
    title: "Top & repeat customers",
    category: "customers",
    isNew: true,
    description: "Your best guests by spend, how often they come back and when they last ordered.",
  },
  {
    id: "customer-history",
    title: "Customer order history",
    category: "customers",
    isNew: true,
    description: "Every order from a known customer: when, where, what type, how they paid and how much.",
  },
  {
    id: "loyalty-credit",
    title: "Loyalty points & credit balance",
    category: "customers",
    isNew: true,
    description: "Points each customer earned and used, and what account customers owe against their credit limit.",
  },
];
