import type { ReportDef } from "../report-core";

export const INVENTORY: ReportDef[] = [
  {
    id: "stock-levels",
    title: "Current stock & low stock alerts",
    category: "inventory",
    isNew: true,
    description: "What is on the shelf right now, how many days it lasts, and what needs ordering.",
  },
  {
    id: "consumption",
    title: "Raw material consumption",
    category: "inventory",
    isNew: true,
    description: "Ingredients the kitchen should have used, worked out from dishes sold × their recipes.",
  },
  {
    id: "purchases",
    title: "Purchases & suppliers",
    category: "inventory",
    isNew: true,
    description: "What was bought from each supplier, how often they delivered, and what is still unpaid.",
  },
  {
    id: "wastage",
    title: "Wastage report",
    category: "inventory",
    isNew: true,
    description: "Spoiled, dropped, burnt and over-prepared stock, with its cost and who logged it.",
  },
  {
    id: "stock-variance",
    title: "Stock variance (system vs physical)",
    category: "inventory",
    isNew: true,
    description: "What the system says should be on the shelf against the physical count, and the value of the gap.",
  },
];
