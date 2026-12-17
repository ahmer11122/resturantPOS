"use client";

import Link from "next/link";
import { ArrowRight, Clock3, Repeat } from "lucide-react";
import { MemberAvatar } from "@/components/staff/staff-bits";
import { useStaff } from "@/components/staff/staff-store";
import { catOf, dueWords, owedOf, PAY, payLabel, type CatId, type Expense } from "@/lib/expenses-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

/* Shared looks for the Expenses screen, so every card, pill and button lines up the same way. */

/** White pill buttons and the dropdown triggers in the header and toolbar. */
export const OUTLINE =
  "inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-[#ece8e4] bg-white px-4 text-[13.5px] font-semibold whitespace-nowrap transition-colors outline-none hover:border-[#dcd5cf] hover:bg-[#faf8f5] focus-visible:ring-3 focus-visible:ring-[#f26b2a]/20 data-[state=open]:border-[#f26b2a]/45 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";
/** The smaller pills inside the table toolbar. */
export const OUTLINE_SM =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#ece8e4] bg-white px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors outline-none hover:border-[#dcd5cf] hover:bg-[#faf8f5] focus-visible:ring-3 focus-visible:ring-[#f26b2a]/20 data-[state=open]:border-[#f26b2a]/45 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";
export const PRIMARY =
  "inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-[#ea580c] px-5 text-[14px] font-semibold whitespace-nowrap text-white shadow-[0_10px_20px_-12px_rgba(234,88,12,0.8)] transition-colors outline-none hover:bg-[#c2410c] focus-visible:ring-3 focus-visible:ring-[#f26b2a]/30 disabled:pointer-events-none disabled:opacity-50";
/** Every card on the screen: one radius, one hairline, one soft shadow. */
export const CARD = "rounded-[22px] bg-white ring-1 ring-[#ece8e4] shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)] dark:bg-card dark:ring-white/[0.07] dark:shadow-none";
/** Popover panels opened from the pills. */
export const POPOVER =
  "z-50 rounded-[18px] bg-popover p-1.5 text-popover-foreground shadow-[0_18px_50px_-12px_rgba(28,25,23,0.22)] ring-1 ring-black/[0.07] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 dark:ring-white/10";

/** The category's icon in a peach-ringed circle, like the side navigation's bubbles. */
export function CatIcon({ cat, className }: { cat: CatId; className?: string }) {
  const c = catOf(cat);
  return (
    <span aria-hidden className={cn("grid size-[34px] shrink-0 place-items-center rounded-full border border-[#f6dccb] bg-white text-[#e2541b] dark:border-[#f26b2a]/25 dark:bg-white/[0.03] dark:text-[#ff8a4c]", className)}>
      <c.icon className="size-[15px]" strokeWidth={1.9} />
    </span>
  );
}

/** How it was paid: a muted icon and its name. */
export function PayTag({ e, className }: { e: Pick<Expense, "pay" | "amount" | "paid">; className?: string }) {
  const Icon = PAY[e.pay].icon;
  // bought on credit and nothing paid yet: there is no way of paying to name
  if (e.paid === 0) {
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-2 text-[#a16207] dark:text-[#fbbf24]", className)}>
        <Clock3 className="size-[15px] shrink-0" />
        <span className="truncate">Not paid yet</span>
      </span>
    );
  }
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-[#44403c] dark:text-white/75", className)}>
      <Icon className="size-[15px] shrink-0 text-[#a8a29e]" />
      <span className="truncate">{payLabel(e)}</span>
    </span>
  );
}

/** Who added it: their staff photo or initials, or a repeat mark for automatic deductions. */
export function Person({ name, size = "size-7", className }: { name: string; size?: string; className?: string }) {
  const { members } = useStaff();
  if (name === "Automatic") {
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-white/55", size, className)}>
        <Repeat className="size-3.5" />
      </span>
    );
  }
  const photo = members.find((m) => m.name === name)?.photo;
  return <MemberAvatar name={name} photo={photo} className={cn(size, "text-[11px]", className)} />;
}

export const firstName = (name: string) => (name === "Automatic" ? "System" : name.split(" ")[0]);

/** The "View all" pill in a card header: opens the full page behind the card. */
export function ViewAll({ href, label = "View all" }: { href: string; label?: string }) {
  return (
    <Link href={href} className={cn(OUTLINE_SM, "shrink-0 font-semibold")}>
      {label} <ArrowRight className="size-3.5" />
    </Link>
  );
}

/** What is still owed on an expense bought on credit: "Rs 21,400 due", red once the date has passed. Nothing when it is paid. */
export function DueChip({ e, now, className }: { e: Pick<Expense, "amount" | "paid" | "dueBy">; now: number; className?: string }) {
  const owed = owedOf(e);
  if (!owed) return null;
  const when = e.dueBy ? dueWords(e.dueBy, now) : null;
  return (
    <span
      title={when?.text ?? "No due date set"}
      className={cn(
        "inline-flex h-[18px] items-center rounded-full px-1.5 text-[11px] leading-none font-semibold whitespace-nowrap tabular-nums",
        when?.late ? "bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400" : "bg-[#fff7e6] text-[#b45309] dark:bg-amber-500/15 dark:text-amber-300",
        className,
      )}
    >
      {when?.late ? "Overdue · " : ""}
      {rs(owed)} due
    </span>
  );
}
