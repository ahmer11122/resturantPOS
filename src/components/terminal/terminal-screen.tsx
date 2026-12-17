"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { PauseCircle, ShoppingCart } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Topbar } from "@/components/dashboard/topbar";
import { usePos } from "@/components/pos/pos-store";
import { useSettings } from "@/lib/use-settings";
import { fmt } from "@/lib/format";
import { SideNav } from "@/components/side-nav";
import { ScrollRail } from "@/components/scroll-rail";
import { SortMenu, type SortId } from "./terminal-header";
import { ProductList } from "./product-list";
import { CartPanel } from "./cart-panel";

const DOCKED = "(min-width: 1280px)"; // xl: the cart docks on the right from here

/**
 * Cashier terminal: the same top bar and main navigation as every other screen, and a rounded work surface with
 * the product grid. The top bar's search filters the dishes here. The cart
 * stays out of the way until something is added: from xl it slides in on the right, below that a
 * floating bar opens it as a sheet. Closing it hides it until the cart changes again.
 */
export function TerminalScreen() {
  const { state, totals } = usePos();
  const mainRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const { menuSort } = useSettings();
  // Settings › Menu › default sort, until the cashier picks another one here
  const [picked, setSort] = useState<SortId | null>(null);
  const sort: SortId = picked ?? (menuSort === "az" ? "name" : menuSort === "popular" ? "popular" : "menu");
  const [cartOpen, setCartOpen] = useState(false);

  const lines = state.order.lines;
  // what is in the cart right now; closing the panel remembers this, any change brings it back
  const cartKey = lines.map((l) => `${l.key}:${l.qty}`).join("|");
  const [closedAt, setClosedAt] = useState<string | null>(null);
  // opened by hand (e.g. to resume a held order) while the cart is still empty
  const [forced, setForced] = useState(false);
  // bumps every time the add-to-cart form adds something, so the cart can point at the payment button
  const [added, setAdded] = useState(0);
  const showCart = forced || (lines.length > 0 && cartKey !== closedAt);

  const closeCart = () => {
    setForced(false);
    setClosedAt(cartKey);
  };

  const openCart = () => {
    if (window.matchMedia(DOCKED).matches) {
      setForced(true);
      setClosedAt(null);
    } else setCartOpen(true);
  };

  // after the add-to-cart form: show the cart (docked or as a sheet) at its payment section
  const onAdded = () => {
    setClosedAt(null);
    setAdded((n) => n + 1);
    if (!window.matchMedia(DOCKED).matches) setCartOpen(true);
  };

  const held = state.held.length;
  const heldButton =
    held > 0 && !showCart ? (
      <button
        type="button"
        onClick={openCart}
        className="flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-medium transition-colors hover:border-[#f2c3a5] hover:bg-[#fff3ea] hover:text-[#c2410c] dark:hover:bg-[#f26b2a]/10 dark:hover:text-[#fdba74]"
      >
        <PauseCircle className="size-4" /> Held orders
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#f26b2a] px-1 text-[11px] font-semibold text-white tabular-nums">{held}</span>
      </button>
    ) : null;

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-[#f5f4f2] md:pt-3 dark:bg-sidebar">
      {/* the same top bar as every other screen; its search filters the dishes */}
      <Topbar query={query} onQuery={setQuery} placeholder="Search dishes…" className="md:mx-4" />

      <div className="flex min-h-0 flex-1 md:-mt-[4.75rem] md:gap-6 md:pb-2">
      {/* the same main navigation as every other page, with Order lit up */}
      <SideNav className="hidden md:mt-[5.5rem] md:block md:h-[calc(100%-5.5rem)]" />

      {/* no card around the product grid: it sits on the page background; its scrollbar is drawn in a rail on the right */}
      <div className="flex min-w-0 flex-1">
      <main ref={mainRef} className="flex min-w-0 flex-1 flex-col overflow-hidden dark:[color-scheme:dark]">
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-y-auto px-4 pt-5 pb-24 sm:px-6 md:px-px md:pt-[calc(5.5rem+1px)] md:scroll-pt-[5.5rem] xl:pb-8 [scrollbar-width:thin]">
            <ProductList
              globalQuery={query}
              sort={sort}
              headerAction={
                <span className="flex items-center gap-2">
                  {heldButton}
                  <SortMenu sort={sort} onSort={setSort} />
                </span>
              }
              onAdded={onAdded}
            />
          </div>

          {/* xl+: the cart slides in once something is in it */}
          <AnimatePresence initial={false}>
            {showCart && (
              <motion.div
                key="cart"
                initial={{ opacity: 0, x: 48 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 48 }}
                transition={{ type: "spring", stiffness: 380, damping: 36 }}
                className="mt-px mb-px ml-6 hidden w-[380px] md:mt-[calc(5.5rem+1px)] shrink-0 overflow-hidden rounded-[20px] ring-1 ring-[#ece8e4] xl:flex 2xl:w-[410px] dark:ring-white/[0.07]"
              >
                <CartPanel className="w-full" onClose={closeCart} flash={added} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>
      <ScrollRail hostRef={mainRef} className="mt-[5.5rem] hidden w-4 shrink-0 md:block" />
      </div>
      </div>

      {/* below xl: a floating bar appears once the cart has items and opens it as a sheet */}
      <AnimatePresence>
        {totals.items > 0 && (
          <motion.button
            type="button"
            onClick={() => setCartOpen(true)}
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            className="fixed inset-x-4 bottom-4 z-30 flex h-14 items-center gap-3 rounded-2xl bg-gradient-to-b from-[#ff8a4c] to-[#ec5a1c] px-5 text-white shadow-[0_16px_32px_-14px_#f26b2a] dark:bg-none dark:bg-[#e8601f] dark:shadow-none md:left-auto md:w-96 xl:hidden"
          >
            <ShoppingCart className="size-5" />
            <span className="text-sm font-medium">
              {totals.items} item{totals.items > 1 ? "s" : ""} in cart
            </span>
            <span className="ml-auto text-base font-semibold tabular-nums">Rs {fmt(totals.total)}</span>
          </motion.button>
        )}
      </AnimatePresence>
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 sm:max-w-md">
          <SheetTitle className="sr-only">Cart details</SheetTitle>
          <CartPanel className="h-full" onClose={() => setCartOpen(false)} flash={added} />
        </SheetContent>
      </Sheet>
    </div>
  );
}
