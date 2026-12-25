import { DATE_GROUPS, type ReportDef } from "../report-core";

export const PAYMENTS: ReportDef[] = [
  {
    id: "payment-methods",
    title: "Payment methods: cash, card, wallet, credit",
    category: "payments",
    description: "Cash, card, JazzCash and Easypaisa wallets, customer credit and Foodpanda payouts: what came in through each.",
  },
  {
    id: "shift-report",
    title: "Shift opening & closing",
    category: "payments",
    isNew: true,
    description: "Every shift: who opened and closed it, the float, takings by method, cash in and out, and the count.",
  },
  {
    id: "x-report",
    title: "X-Report (during the shift)",
    category: "payments",
    isNew: true,
    description: "The shift open right now: takings so far by method and what should be in the drawer. Does not close anything.",
  },
  {
    id: "z-report",
    title: "Z-Report (day end)",
    category: "payments",
    description: "Each day's takings from net sales to total collected, with the cash count at close.",
    groups: DATE_GROUPS,
  },
  {
    id: "cash-drawer",
    title: "Cash drawer: in, out, short & excess",
    category: "payments",
    isNew: true,
    description: "Every pay-in, pay-out and no-sale opening of the cash drawer, and how each shift's count came out.",
  },
  {
    id: "pending-payments",
    title: "Pending & partial payments",
    category: "payments",
    isNew: true,
    description: "Bills on customer credit and bills paid in part: what is still owed, by whom and for how long.",
  },
];
