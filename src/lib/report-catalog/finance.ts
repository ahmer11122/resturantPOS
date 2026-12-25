import { DATE_GROUPS, type ReportDef } from "../report-core";

export const FINANCE: ReportDef[] = [
  {
    id: "tax-summary",
    title: "Tax summary (FBR / PRA)",
    category: "finance",
    description: "Sales tax by configured cash/credit and card/wallet rates, by period, ready for filing.",
    groups: DATE_GROUPS,
  },
  {
    id: "expenses",
    title: "Expense report",
    category: "finance",
    isNew: true,
    description: "What the branches spent, by category: ingredients, salaries, rent, utilities and the rest.",
  },
  {
    id: "pnl",
    title: "Profit & loss summary",
    category: "finance",
    isNew: true,
    description: "Revenue, food cost, gross profit, running costs and what is left as profit, against the period before.",
  },
];
