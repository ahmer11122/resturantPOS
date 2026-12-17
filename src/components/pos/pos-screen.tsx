"use client";

import { motion } from "motion/react";
import { ShoppingBag } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { MenuPanel } from "./menu-panel";
import { OrderPanel } from "./order-panel";
import { usePos } from "./pos-store";
import { rs } from "@/lib/format";

export function PosScreen() {
  const { totals } = usePos();

  return (
    // fills the inset under the 4rem top bar (inset adds 1rem of margin on md+)
    <div className="flex h-[calc(100svh-4rem)] min-h-0 md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <MenuPanel />

      {/* desktop: order panel docked on the right */}
      <OrderPanel className="hidden w-[380px] shrink-0 border-l lg:flex xl:w-[420px]" />

      {/* tablet / phone: floating bar opens the order as a sheet */}
      <Sheet>
        <SheetTrigger asChild>
          <motion.button
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            className="fixed inset-x-4 bottom-4 z-30 flex h-14 items-center gap-3 rounded-full bg-foreground px-5 text-background shadow-xl lg:hidden"
          >
            <ShoppingBag className="size-5" />
            <span className="text-sm font-medium">
              {totals.items ? `${totals.items} item${totals.items > 1 ? "s" : ""}` : "View order"}
            </span>
            <span className="ml-auto text-base font-semibold tabular-nums">{rs(totals.total)}</span>
          </motion.button>
        </SheetTrigger>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
          <SheetTitle className="sr-only">Current order</SheetTitle>
          <OrderPanel className="h-full" />
        </SheetContent>
      </Sheet>
    </div>
  );
}
