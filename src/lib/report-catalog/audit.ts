import { DATE_GROUPS, type ReportDef } from "../report-core";

export const AUDIT: ReportDef[] = [
  {
    id: "void-orders",
    title: "Void & cancelled orders",
    category: "audit",
    description: "Every bill cancelled before payment, with the reason, who did it and who approved it.",
  },
  {
    id: "refunds",
    title: "Refunds & returns",
    category: "audit",
    description: "Money handed back to guests after payment, and bills cancelled before it: why, by whom, and when.",
    groups: DATE_GROUPS,
  },
  {
    id: "discounts-comps",
    title: "Discounts & complimentary",
    category: "audit",
    description: "Manager discounts and complimentary (free) food: who gave them, why and who approved.",
  },
  {
    id: "reprint-price",
    title: "Bill reprints & price changes",
    category: "audit",
    isNew: true,
    description: "Bills printed again and prices changed at the till, with who did it and why.",
  },
  {
    id: "kot-changes",
    title: "KOT cancel & modify",
    category: "audit",
    isNew: true,
    description: "Kitchen tickets cancelled or changed after they reached the kitchen.",
  },
  {
    id: "user-activity",
    title: "User activity log",
    category: "audit",
    isNew: true,
    description: "Everything staff did on the POS: sign-ins, shifts, drawer openings, reprints, voids and refunds.",
  },
];
