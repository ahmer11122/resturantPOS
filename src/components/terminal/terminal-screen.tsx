"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Clock, Keyboard, PauseCircle, PlayCircle, ShoppingCart } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Topbar } from "@/components/dashboard/topbar";
import { computeTotals, usePos } from "@/components/pos/pos-store";
import { orderLabel } from "@/components/pos/use-order-actions";
import { apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import { useHasPerm, useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import { orderCode, useServerSettings, useSettings } from "@/lib/use-settings";
import { fmt, rs2 } from "@/lib/format";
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
  const queryClient = useQueryClient();
  const session = useSession();
  const canOpenShift = useHasPerm("dayClose");
  const isAuthed = Boolean(session && !session.locked);
  const shiftQuery = useQuery({
    queryKey: ["shift", "current"],
    queryFn: () =>
      apiGet<{ shift: { id: string; shiftKind: string; businessDate: string; openingFloat: number } | null }>(
        "/api/shifts/current",
      ),
    enabled: isAuthed,
    staleTime: 15_000,
  });
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shiftKind, setShiftKind] = useState<"day" | "afternoon" | "night">("day");
  const [openingFloat, setOpeningFloat] = useState("5000");
  const [openingShiftBusy, setOpeningShiftBusy] = useState(false);

  const { state, dispatch, totals } = usePos();
  const mainRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const settings = useSettings();
  const { menuSort } = settings;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (openingShiftBusy) return;
    setOpeningShiftBusy(true);
    try {
      const floatNum = Math.max(0, Math.round(Number(openingFloat) || 0));
      await apiPost("/api/shifts/open", { shiftKind, openingFloat: floatNum });
      await queryClient.invalidateQueries({ queryKey: ["shift", "current"] });
      toast.success("Shift opened", { description: `${shiftKind} shift · Rs ${fmt(floatNum)} opening float` });
      setOpenShiftModal(false);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not open shift";
      toast.error(msg);
    } finally {
      setOpeningShiftBusy(false);
    }
  };
  const noActiveShift = isAuthed && shiftQuery.isSuccess && !shiftQuery.data?.shift;
  const serverSettings = useServerSettings();
  const branchPaused = isAuthed && serverSettings.data?.branch?.isOpen === false;
  const branchLabel = serverSettings.data?.branch?.name || "This branch";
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
    held > 0 ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-medium transition-colors hover:border-[#f2c3a5] hover:bg-[#fff3ea] hover:text-[#c2410c] dark:hover:bg-[#f26b2a]/10 dark:hover:text-[#fdba74]"
          >
            <PauseCircle className="size-4" /> Held orders
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#f26b2a] px-1 text-[11px] font-semibold text-white tabular-nums">{held}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72 rounded-2xl p-1.5">
          <DropdownMenuLabel className="text-[11px] tracking-wide text-muted-foreground uppercase">
            Resume held order
          </DropdownMenuLabel>
          {state.held.map((h) => (
            <DropdownMenuItem
              key={h.number}
              className="rounded-xl py-2"
              onSelect={() => {
                dispatch({ type: "resume", number: h.number });
                openCart();
                if (h.serverId && !h.pendingSync) {
                  void apiPatch(`/api/orders/${encodeURIComponent(h.serverId)}/park`, { parked: false })
                    .then(() => {
                      void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
                    })
                    .catch((err) => {
                      toast.error("Resumed locally; could not unpark on server", {
                        description: err instanceof ApiClientError ? err.message : undefined,
                      });
                    });
                }
              }}
            >
              <span className="grid min-w-0 leading-tight">
                <span className="truncate text-[13px] font-medium">
                  {orderCode(h.number, settings)} · {orderLabel(h)}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {h.pendingSync ? "Pending sync · " : `held ${h.heldAt} · `}
                  {rs2(computeTotals(h, { s: settings }).total)}
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  // Global POS keyboard shortcuts: F2 Pay, F4 Hold, F8 Send, ? Cheat sheet, Esc Close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inField =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        Boolean(el?.isContentEditable);

      if (e.key === "F2") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("pos:shortcut", { detail: "pay" }));
        return;
      }
      if (e.key === "F4") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("pos:shortcut", { detail: "hold" }));
        return;
      }
      if (e.key === "F8") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("pos:shortcut", { detail: "send" }));
        return;
      }
      if (e.key === "?" && !inField && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape" && shortcutsOpen) {
        setShortcutsOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcutsOpen]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#f5f4f2] md:pt-3 dark:bg-sidebar">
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
            {branchPaused && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-300/80 bg-red-50/95 px-4 py-3 text-[13px] text-red-950 dark:border-red-500/30 dark:bg-red-950/35 dark:text-red-100"
              >
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="size-4 shrink-0 text-red-600 dark:text-red-400" />
                  <span>
                    <strong>{branchLabel} is paused.</strong> Sending new orders and kitchen rounds is blocked until reopened.
                  </span>
                </div>
                <Link
                  href="/settings"
                  className="inline-flex h-8 items-center rounded-full border border-red-300 bg-white px-3.5 text-[12.5px] font-semibold text-red-900 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-red-100 active:scale-[0.97] dark:border-red-500/40 dark:bg-red-950/60 dark:text-red-100"
                >
                  Open Settings
                </Link>
              </div>
            )}
            {noActiveShift && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-[13px] text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/35 dark:text-amber-100"
              >
                <div className="flex items-center gap-2.5">
                  <Clock className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    <strong>Shift not open — payments blocked.</strong> Open a shift to take payments or process refunds.
                  </span>
                </div>
                {canOpenShift ? (
                  <button
                    type="button"
                    onClick={() => setOpenShiftModal(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#ea580c] px-3.5 text-[12.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#dc520b] active:scale-[0.97]"
                  >
                    <PlayCircle className="size-3.5" /> Open shift
                  </button>
                ) : (
                  <span className="text-[12px] text-amber-800 dark:text-amber-300">
                    Ask a cashier or manager to open the shift.
                  </span>
                )}
              </div>
            )}
            <ProductList
              globalQuery={query}
              sort={sort}
              headerAction={
                <span className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShortcutsOpen(true)}
                    title="Keyboard shortcuts (?)"
                    aria-label="Keyboard shortcuts"
                    className="hidden h-10 w-10 items-center justify-center rounded-full border text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-white hover:text-foreground active:scale-[0.97] md:inline-flex dark:hover:bg-white/10"
                  >
                    <Keyboard className="size-4" />
                  </button>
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
                className="mt-px mb-px ml-6 hidden w-[380px] md:mt-[calc(5.5rem+1px)] shrink-0 flex-col overflow-hidden rounded-[20px] ring-1 ring-[#ece8e4] xl:flex 2xl:w-[410px] dark:ring-white/[0.07]"
              >
                {branchPaused && (
                  <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-[12px] font-medium text-red-900 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-100">
                    <AlertTriangle className="size-3.5 shrink-0 text-red-600 dark:text-red-400" />
                    Branch paused — sending to kitchen is disabled
                  </div>
                )}
                <CartPanel className="min-h-0 flex-1 w-full" onClose={closeCart} flash={added} />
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
        <SheetContent side="right" showCloseButton={false} className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetTitle className="sr-only">Cart details</SheetTitle>
          {branchPaused && (
            <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-[12px] font-medium text-red-900 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-100">
              <AlertTriangle className="size-3.5 shrink-0 text-red-600 dark:text-red-400" />
              Branch paused — sending to kitchen is disabled
            </div>
          )}
          <CartPanel className="min-h-0 flex-1" onClose={() => setCartOpen(false)} flash={added} />
        </SheetContent>
      </Sheet>

      <Dialog open={openShiftModal} onOpenChange={setOpenShiftModal}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>Open shift</DialogTitle>
          <DialogDescription>Enter the starting till cash float to begin taking payments.</DialogDescription>
          <form onSubmit={(e) => void handleOpenShift(e)} className="mt-2 space-y-4">
            <div className="space-y-1.5">
              <span className="text-[13px] font-medium">Shift</span>
              <div className="grid grid-cols-3 gap-2">
                {(["day", "afternoon", "night"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setShiftKind(k)}
                    className={`h-9 rounded-lg border text-[13px] capitalize transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] ${
                      shiftKind === k
                        ? "border-[#231d19] bg-[#231d19] font-semibold text-white dark:border-white dark:bg-white dark:text-[#231d19]"
                        : "border-border text-foreground/80 hover:bg-muted"
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium">Opening cash float (Rs)</span>
              <input
                type="number"
                min={0}
                step={100}
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
                className="h-11 w-full rounded-lg border border-input bg-background px-3.5 text-[15px] font-semibold tabular-nums outline-none focus:border-foreground"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOpenShiftModal(false)}
                className="h-10 rounded-lg border px-4 text-[13px] font-medium transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-muted active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={openingShiftBusy}
                className="h-10 rounded-lg bg-[#ea580c] px-5 text-[13px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#dc520b] active:scale-[0.97] disabled:opacity-50"
              >
                {openingShiftBusy ? "Opening…" : "Start shift"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="rounded-[24px] sm:max-w-sm">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Faster ordering and checkout without touching the mouse.</DialogDescription>
          <ul className="mt-2 divide-y divide-border/70 text-[13px]">
            {[
              ["/", "Focus dish search"],
              ["F2", "Open payment"],
              ["F4", "Hold current order"],
              ["F8", "Send round to kitchen"],
              ["Esc", "Clear search or close"],
              ["?", "Show / hide this list"],
            ].map(([key, label]) => (
              <li key={key} className="flex items-center justify-between gap-4 py-2.5">
                <span className="text-foreground/85">{label}</span>
                <kbd className="rounded-md border bg-muted px-2 py-0.5 font-mono text-[11.5px] font-semibold">{key}</kbd>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
