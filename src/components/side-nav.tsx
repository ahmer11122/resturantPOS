"use client";

import { Fragment, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import {
  Armchair,
  Bike,
  Boxes,
  CalendarClock,
  ChartNoAxesColumn,
  ChefHat,
  ChevronsLeft,
  QrCode,
  ClipboardList,
  HandCoins,
  HandPlatter,
  IdCard,
  LayoutGrid,
  MonitorSmartphone,
  ReceiptText,
  Settings,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { useTables } from "@/components/tables/tables-store";
import { useQr } from "@/components/qr/qr-store";
import { cn } from "@/lib/utils";

interface Item {
  title: string;
  icon: LucideIcon;
  href?: string;
  badge?: string;
  /** show the open kitchen tickets as the badge */
  kitchen?: boolean;
  /** show the tables still waiting to pay as the badge */
  bills?: boolean;
  /** show the dine-in orders waiting at the pass as the badge */
  pickup?: boolean;
  /** show the guest phone orders and calls waiting on the QR menu as the badge */
  qr?: boolean;
}

const SECTIONS: { label?: string; items: Item[] }[] = [
  { items: [{ title: "Dashboard", icon: LayoutGrid, href: "/" }] },
  {
    label: "Sales",
    items: [
      { title: "Order", icon: MonitorSmartphone, href: "/pos" },
      { title: "Bills", icon: ReceiptText, href: "/bills", bills: true },
    ],
  },
  {
    label: "Restaurant",
    items: [
      { title: "Tables & floor", icon: Armchair, href: "/tables" },
      { title: "Kitchen", icon: ChefHat, href: "/kitchen", kitchen: true },
      { title: "Waiter", icon: HandPlatter, href: "/waiter", pickup: true },
      { title: "Delivery", icon: Bike, href: "/delivery" },
      { title: "Reservations", icon: CalendarClock, href: "/reservations" },
      { title: "Menu", icon: UtensilsCrossed, href: "/items" },
      { title: "QR menu", icon: QrCode, href: "/qr-menu", qr: true },
    ],
  },
  {
    label: "Inventory",
    items: [
      { title: "Stock", icon: Boxes, href: "/stock" },
      { title: "Adjustments", icon: ClipboardList, href: "/stock/adjustments" },
    ],
  },
  {
    label: "Finance",
    items: [
      { title: "Expenses", icon: HandCoins, href: "/expenses" },
      { title: "Reports", icon: ChartNoAxesColumn, href: "/reports" },
      { title: "Staff", icon: IdCard, href: "/staff" },
      { title: "Settings", icon: Settings, href: "/settings" },
    ],
  },
];

const NARROW = "(max-width: 1535px)";
const subscribeNarrow = (cb: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

const soon = (title: string) => toast.info(`${title} is coming soon`, { description: "This section is part of the next release." });

/** The orange pill used for the active page (restaurant colours in place of the reference's green). */
const ACTIVE =
  "bg-gradient-to-r from-[#c2410c] via-[#e8571c] to-[#ff8a4c] text-white shadow-[0_12px_24px_-10px_rgba(232,87,28,0.75),inset_0_1px_0_rgba(255,255,255,0.22)] dark:bg-none dark:bg-[#e8601f] dark:shadow-none";

function NavRow({ item, active, collapsed, count, onNavigate }: { item: Item; active: boolean; collapsed: boolean; count?: number; onNavigate?: () => void }) {
  const badge = item.kitchen || item.bills || item.pickup || item.qr ? (count ? String(count) : undefined) : item.badge;
  const body = (
    <>
      <span
        className={cn(
          "relative grid size-8 shrink-0 place-items-center rounded-full transition-colors",
          active
            ? "bg-white/[0.16] ring-1 ring-white/25"
            : "bg-[#fff4ec] text-[#e2541b] ring-1 ring-[#f6dccb]/80 group-hover:bg-white group-hover:ring-[#f2c3a5] dark:bg-white/[0.04] dark:text-[#ff8a4c] dark:ring-[#f26b2a]/25",
        )}
      >
        <item.icon className="size-4" strokeWidth={1.9} />
        {collapsed && badge && <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-[#f26b2a] ring-2 ring-white dark:ring-card" />}
      </span>
      {!collapsed && (
        <>
          <span className={cn("flex-1 truncate text-[14px]", active ? "font-semibold" : "font-medium text-[#3b2a20] dark:text-white/85")}>{item.title}</span>
          {active ? (
            <span className="mr-2 size-1.5 rounded-full bg-[#ffe2cf] dark:bg-[#fdba74] shadow-[0_0_8px_2px_rgba(255,226,207,0.8)] dark:shadow-none" />
          ) : (
            badge && (
              <span
                className={cn(
                  "mr-1 min-w-6 rounded-full px-1.5 py-0.5 text-center text-[10.5px] font-semibold tabular-nums",
                  item.kitchen || item.pickup || item.qr ? "bg-[#f26b2a] text-white" : "bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]",
                )}
              >
                {badge}
              </span>
            )
          )}
        </>
      )}
    </>
  );

  const cls = cn(
    "group flex items-center gap-3 rounded-full text-left transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/45 active:scale-[0.98]",
    collapsed ? "size-11 justify-center" : "h-11 w-full pr-2 pl-1.5",
    active ? ACTIVE : "hover:bg-[#fff3ea] dark:hover:bg-white/[0.04]",
    collapsed && active && "[&>span:first-child]:bg-transparent [&>span:first-child]:ring-0",
  );

  const el = item.href ? (
    <Link href={item.href} aria-current={active ? "page" : undefined} aria-label={collapsed ? item.title : undefined} className={cls} onClick={onNavigate}>
      {body}
    </Link>
  ) : (
    <button type="button" aria-label={collapsed ? item.title : undefined} className={cls} onClick={() => soon(item.title)}>
      {body}
    </button>
  );

  if (!collapsed) return el;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{el}</TooltipTrigger>
      <TooltipContent side="right">{item.title}</TooltipContent>
    </Tooltip>
  );
}

function SectionLabel({ label, collapsed }: { label: string; collapsed: boolean }) {
  if (collapsed) return <span className="mx-auto my-3 block h-px w-6 bg-[#f6dccb] dark:bg-white/10" aria-hidden />;
  return (
    <div className="flex items-center gap-3 px-2 pt-5 pb-2">
      <span className="text-[10.5px] font-semibold tracking-[0.22em] text-[#a8907f] uppercase dark:text-white/40">{label}</span>
      <span className="h-px flex-1 bg-gradient-to-r from-[#f9c9aa] to-transparent dark:from-[#f26b2a]/30" />
    </div>
  );
}

/**
 * Sectioned side navigation for the dashboard: an orange active pill, peach icon bubbles and spaced
 * section labels. Collapses to an icon column (and starts collapsed below 1536px, where the right column needs the room).
 * It is a panel that sits under the top bar, flush with the screen's left and bottom edges, so only its top-right
 * corner is rounded; screens without the top bar (the POS terminal) pass a fully rounded class instead.
 */
export function SideNav({ className, onNavigate }: { className?: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { tickets } = useKitchen();
  const open = tickets.filter((t) => t.status !== "ready").length;
  const { tables } = useTables();
  const toPay = tables.filter((t) => t.status === "billing").length;
  const toPickUp = tickets.filter((t) => t.status === "ready" && t.type === "dine-in").length;
  const qr = useQr();
  const qrWaiting = qr.waiting.length + qr.openRequests.length;
  const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);
  const [choice, setChoice] = useState<boolean | null>(null);
  // the phone drawer (onNavigate) always shows the full list
  const collapsed = !onNavigate && (choice ?? narrow);

  return (
    <motion.aside
      animate={{ width: collapsed ? 76 : 256 }}
      initial={false}
      transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
      className={cn(
        "relative shrink-0 rounded-tr-[28px] bg-gradient-to-b from-white via-white to-[#fff6ef] ring-1 ring-[#f1e6de] dark:bg-none dark:bg-card dark:ring-white/[0.06]",
        onNavigate && "rounded-none ring-0",
        className,
      )}
    >
      {!onNavigate && (
        <button
          type="button"
          onClick={() => setChoice(!collapsed)}
          aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
          className="absolute top-[22px] -right-4 z-10 grid size-8 place-items-center rounded-full bg-white text-[#3f2a1f] shadow-[0_4px_14px_-4px_rgba(43,29,22,0.3)] ring-1 ring-[#f1e6de] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:text-[#e2541b] active:scale-[0.94] dark:bg-[#2a221e] dark:text-white/80 dark:ring-white/10"
        >
          <ChevronsLeft className={cn("size-4 transition-transform", collapsed && "rotate-180")} />
        </button>
      )}

      <nav aria-label="Main" className={cn("h-full overflow-y-auto overscroll-y-contain pt-4 pb-4 [scrollbar-width:none]", collapsed ? "px-4" : "pr-5 pl-3.5")}>
        {SECTIONS.map((s, i) => (
          <Fragment key={s.label ?? i}>
            {s.label && <SectionLabel label={s.label} collapsed={collapsed} />}
            <ul className={cn("space-y-0.5", collapsed && "flex flex-col items-center")}>
              {s.items.map((it) => (
                <li key={it.title} className={cn(!collapsed && "w-full")}>
                  <NavRow item={it} active={it.href === pathname || (it.href === "/reports" && pathname.startsWith("/reports/"))} collapsed={collapsed} count={it.kitchen ? open : it.bills ? toPay : it.pickup ? toPickUp : it.qr ? qrWaiting : undefined} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </Fragment>
        ))}
      </nav>
    </motion.aside>
  );
}
