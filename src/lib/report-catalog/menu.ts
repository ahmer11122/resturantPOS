import type { ReportDef } from "../report-core";

export const MENU: ReportDef[] = [
  {
    id: "item-sales",
    title: "Item-wise sales",
    category: "menu",
    description: "Every dish: how many sold, what it brought in and what it kept after food cost.",
  },
  {
    id: "category-sales",
    title: "Category-wise sales",
    category: "menu",
    description: "Karahi, BBQ, rice, breads and the rest: which part of the menu earns the most.",
  },
  {
    id: "deal-sales",
    title: "Deal-wise sales",
    category: "menu",
    isNew: true,
    description: "Every deal and combo: how many sold, what they brought in and how much they saved guests.",
  },
  {
    id: "top-slow",
    title: "Top selling & slow moving",
    category: "menu",
    isNew: true,
    description: "Which dishes fly and which barely move, with plates per day and the change against before.",
  },
  {
    id: "modifiers",
    title: "Modifiers & add-ons",
    category: "menu",
    isNew: true,
    description: "Extra gravy, cheese, butter on top and the rest: how often guests add them and what they earn.",
  },
  {
    id: "item-margin",
    title: "Item cost & profit margin",
    category: "menu",
    description: "Each dish's selling price, recipe cost and what it leaves you per plate, sorted into stars and dogs.",
  },
];
