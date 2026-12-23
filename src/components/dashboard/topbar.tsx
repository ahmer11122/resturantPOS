"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, ArrowDownLeft, Lock, Menu, Moon, Search, ShoppingCart, Sun, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SideNav } from "@/components/side-nav";
import {
  CashMoveDialog,
  CloseShiftDialog,
  OpenShiftDialog,
  useCurrentShiftQuery,
} from "@/components/shifts/shift-dialogs";
import { NotificationsMenu } from "./notifications-menu";
import { AccountMenu } from "./account-menu";
import { Logo } from "./logo";
import { usePos } from "@/components/pos/pos-store";
import { setTheme, useIsDark } from "@/hooks/use-theme";
import { rs } from "@/lib/format";
import { useHasPerm, useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { SEARCH_BOX, SEARCH_ICON, SEARCH_INPUT } from "@/lib/search-style";

export { Logo };

const ICON_BTN =
  "relative grid size-10 shrink-0 place-items-center rounded-full text-[#2b1d16] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f7efe9] hover:text-[#e2541b] active:scale-[0.94] dark:text-white/75 dark:hover:bg-white/[0.06] dark:hover:text-white";
const DIVIDER = "h-7 w-px shrink-0 bg-[#ece3dc] dark:bg-white/10";

function ThemeButton() {
  const dark = useIsDark();
  return (
    <button type="button" onClick={() => setTheme(!dark)} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} className={ICON_BTN}>
      {dark ? <Sun className="size-[19px]" strokeWidth={1.9} /> : <Moon className="size-[19px]" strokeWidth={1.9} />}
    </button>
  );
}

function ShiftStatusPill() {
  const session = useSession();
  const canDayClose = useHasPerm("dayClose");
  const canDrawerPerm = useHasPerm("drawer");
  const canOrdersPerm = useHasPerm("orders");
  const canDrawerMove = canDrawerPerm || canOrdersPerm || canDayClose;
  const shiftQuery = useCurrentShiftQuery();
  const [openModal, setOpenModal] = useState(false);
  const [cashMoveModal, setCashMoveModal] = useState(false);
  const [closeModal, setCloseModal] = useState(false);

  if (!session || session.locked) return null;

  if (shiftQuery.isError) {
    return (
      <button
        type="button"
        onClick={() => void shiftQuery.refetch()}
        title="Could not check shift status — click to retry"
        className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#fecaca] bg-[#fef2f2] px-3 text-[12px] font-semibold text-[#b91c1c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fee2e2] active:scale-[0.97] dark:border-[#dc2626]/35 dark:bg-[#dc2626]/12 dark:text-[#fca5a5]"
      >
        <AlertTriangle className="size-3.5 shrink-0" />
        <span className="hidden sm:inline">Shift error</span>
      </button>
    );
  }

  if (!shiftQuery.isSuccess) {
    return (
      <span
        aria-hidden
        className="hidden h-9 w-24 shrink-0 animate-pulse rounded-full bg-[#f3ede8] sm:inline-block dark:bg-white/[0.06]"
      />
    );
  }

  const { shift, report } = shiftQuery.data;
  if (!shift || !report) {
    if (!canDayClose) {
      return (
        <span
          title="No shift is open yet — payments blocked"
          className="hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#fed7aa] bg-[#fff7ed] px-3 text-[12px] font-semibold text-[#b45309] sm:inline-flex dark:border-[#ea580c]/30 dark:bg-[#ea580c]/12 dark:text-[#fdba74]"
        >
          <span className="size-1.5 rounded-full bg-[#f59e0b]" />
          No shift
        </span>
      );
    }
    return (
      <>
        <button
          type="button"
          onClick={() => setOpenModal(true)}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#fed7aa] bg-[#fff7ed] px-3 text-[12px] font-semibold text-[#b45309] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#ffedd5] active:scale-[0.97] dark:border-[#ea580c]/30 dark:bg-[#ea580c]/12 dark:text-[#fdba74] dark:hover:bg-[#ea580c]/20"
        >
          <span className="size-1.5 rounded-full bg-[#f59e0b]" />
          <span className="hidden sm:inline">No shift</span>
        </button>
        <OpenShiftDialog open={openModal} onOpenChange={setOpenModal} />
      </>
    );
  }

  const label =
    shift.shiftKind === "afternoon"
      ? "Afternoon"
      : shift.shiftKind === "night"
        ? "Night"
        : "Day shift";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Shift open (${label}), expected cash ${rs(report.expectedCash)}`}
            className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-[#bbf7d0] bg-[#f0fdf4] px-3 text-[12px] font-semibold text-[#15803d] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#dcfce7] active:scale-[0.97] dark:border-[#16a34a]/30 dark:bg-[#16a34a]/12 dark:text-[#86efac] dark:hover:bg-[#16a34a]/20"
          >
            <span className="size-1.5 shrink-0 rounded-full bg-[#16a34a]" />
            <span className="hidden sm:inline">{label}</span>
            <span className="hidden font-medium text-[#166534]/80 tabular-nums xl:inline dark:text-[#86efac]/80">
              {rs(report.expectedCash)}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={6}
          className="w-[230px] rounded-[20px] p-1.5"
        >
          <div className="px-3 py-2">
            <p className="text-[12.5px] font-semibold text-foreground">{label} open</p>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
              Expected cash: <span className="font-semibold text-foreground">{rs(report.expectedCash)}</span>
            </p>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              {report.orders.closedCount} paid · Float {rs(report.openingFloat)}
            </p>
          </div>
          {(canDrawerMove || canDayClose) && <DropdownMenuSeparator />}
          {canDrawerMove && (
            <DropdownMenuItem
              onSelect={() => setCashMoveModal(true)}
              className="h-9 gap-2 rounded-xl px-3 text-[13px]"
            >
              <ArrowDownLeft className="size-4" />
              Cash in / out
            </DropdownMenuItem>
          )}
          {canDayClose && (
            <DropdownMenuItem
              onSelect={() => setCloseModal(true)}
              className="h-9 gap-2 rounded-xl px-3 text-[13px]"
            >
              <Lock className="size-4" />
              Close shift
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canDrawerMove && (
        <CashMoveDialog
          open={cashMoveModal}
          onOpenChange={setCashMoveModal}
          shiftId={shift.id}
        />
      )}
      {canDayClose && (
        <CloseShiftDialog
          open={closeModal}
          onOpenChange={setCloseModal}
          report={report}
        />
      )}
    </>
  );
}

/**
 * Floating top bar: brand, search, the New order button and account controls.
 * Pass query / onQuery to drive a screen's own search from here.
 */
export function Topbar({ query, onQuery, placeholder = "Search live orders…", className }: { query?: string; onQuery?: (q: string) => void; placeholder?: string; className?: string }) {
  const pathname = usePathname();
  const { totals } = usePos();
  const search = useRef<HTMLInputElement>(null);
  const [nav, setNav] = useState(false);
  const [own, setOwn] = useState("");
  const value = query ?? own;
  const setValue = onQuery ?? setOwn;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // once the page scrolls under the bar it turns to frosted glass, so the content shows faintly through it.
  // Kept per screen: moving to another screen starts solid again.
  const headerRef = useRef<HTMLElement>(null);
  const [scroll, setScroll] = useState({ path: "", on: false });
  const scrolled = scroll.on && scroll.path === pathname;
  useEffect(() => {
    const onScroll = (e: Event) => {
      const bar = headerRef.current;
      if (!bar) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      let top = window.scrollY;
      if (el) {
        // only a page scroller that runs up under the bar counts, not a side list or a sideways slider
        const r = el.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        if (el.scrollHeight <= el.clientHeight + 1 || r.top > b.bottom - 1 || r.right <= b.left || r.left >= b.right) return;
        top = el.scrollTop;
      }
      const on = top > 4;
      setScroll((s) => (s.on === on && s.path === window.location.pathname ? s : { path: window.location.pathname, on }));
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, []);

  return (
    <header
      ref={headerRef}
      data-scrolled={scrolled || undefined}
      data-glass={scrolled || undefined}
      className={cn(
        "sticky top-0 z-20 flex h-16 shrink-0 items-center gap-2 bg-[#fdfbf9] px-3 pt-[env(safe-area-inset-top)] shadow-[0_1px_0_#efe7e0] transition-[background-color,box-shadow,backdrop-filter] duration-200 ease-[var(--ease-out)] sm:gap-3 sm:px-4 md:h-[76px] md:gap-4 md:rounded-[24px] md:px-7 md:pt-0 md:shadow-[0_10px_28px_-14px_rgba(90,50,25,0.22),0_0_0_1px_rgba(236,226,218,0.7)] dark:bg-card dark:md:shadow-[0_0_0_1px_rgba(255,255,255,0.08)]",
        scrolled &&
          "bg-[#fdfbf9]/72 backdrop-blur-xl backdrop-saturate-150 md:shadow-[0_14px_34px_-16px_rgba(90,50,25,0.26),0_0_0_1px_rgba(236,226,218,0.55),inset_0_1px_0_rgba(255,255,255,0.85)] dark:bg-card/72 dark:md:shadow-[0_14px_34px_-16px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.08),inset_0_1px_0_rgba(255,255,255,0.08)]",
        className,
      )}
    >
      <button type="button" onClick={() => setNav(true)} aria-label="Open navigation" className={cn(ICON_BTN, "-ml-1 md:hidden")}>
        <Menu className="size-5" />
      </button>
      <Logo />

      <label className={cn(SEARCH_BOX, "mx-auto hidden h-11 max-w-[480px] flex-1 gap-3 border-[#ebe2db] bg-white px-[18px] md:flex")}>
        <Search className={cn(SEARCH_ICON, "size-[17px] text-[#e8571c]")} strokeWidth={2} />
        <input
          ref={search}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          className={cn(SEARCH_INPUT, "text-[14px] placeholder:text-[#8a7a70]")}
        />
        <span className="grid size-6 shrink-0 place-items-center">
          {value && (
            <button
              type="button"
              onClick={() => setValue("")}
              aria-label="Clear search"
              className="grid size-6 place-items-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.94]"
            >
              <X className="size-3.5" />
            </button>
          )}
        </span>
      </label>

      <div className="ml-auto flex items-center gap-1.5 sm:gap-2 md:ml-0">
        <ShiftStatusPill />
        {(
          <Link
            href="/pos"
            aria-label={totals.items ? `Open order (${totals.items} items)` : "New order"}
            onClick={(e) => {
              // already on the order screen: start by finding a dish
              if (pathname === "/pos") {
                e.preventDefault();
                search.current?.focus();
              }
            }}
            className="flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[#ec5d1e] px-3.5 text-[15px] font-bold text-white shadow-[0_6px_14px_-8px_rgba(236,93,30,0.8)] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#d24e14] active:scale-[0.97] sm:px-4"
          >
            <ShoppingCart className="size-[18px]" strokeWidth={2.2} />
            <span className="hidden sm:inline">{totals.items ? "Open order" : "New order"}</span>
            {totals.items > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-white px-1 text-[11px] font-bold text-[#c2410c] tabular-nums">{totals.items}</span>}
          </Link>
        )}
        <span className={cn(DIVIDER, "mx-1.5 hidden sm:block")} />
        <NotificationsMenu buttonClass={ICON_BTN} />
        <ThemeButton />
        <AccountMenu />
      </div>

      <Sheet open={nav} onOpenChange={setNav}>
        <SheetContent side="left" className="w-[280px] gap-0 p-0">
          <SheetTitle className="px-5 pt-5">
            <Logo showName />
          </SheetTitle>
          <SideNav className="min-h-0 w-full! flex-1" onNavigate={() => setNav(false)} />
        </SheetContent>
      </Sheet>
    </header>
  );
}
