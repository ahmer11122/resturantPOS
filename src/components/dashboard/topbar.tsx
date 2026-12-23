"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Moon, Search, ShoppingCart, Sun, X } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SideNav } from "@/components/side-nav";
import { NotificationsMenu } from "./notifications-menu";
import { AccountMenu } from "./account-menu";
import { Logo } from "./logo";
import { usePos } from "@/components/pos/pos-store";
import { setTheme, useIsDark } from "@/hooks/use-theme";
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
