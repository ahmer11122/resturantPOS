import { DATE_GROUPS, type ReportDef } from "../report-core";

export const STAFF: ReportDef[] = [
  {
    id: "staff-sales",
    title: "Cashier, waiter & rider sales",
    category: "staff",
    description: "What each waiter and cashier rang up and each rider delivered, with bill size and tips.",
  },
  {
    id: "tips-service",
    title: "Tips & service charges",
    category: "staff",
    description: "Tips left on card and wallet payments and the service charge on dine-in bills, over time.",
    groups: DATE_GROUPS,
  },
  {
    id: "attendance",
    title: "Attendance & shift hours",
    category: "staff",
    isNew: true,
    description: "Who came in, who was late or absent, and the hours each person worked against their rota.",
  },
];
