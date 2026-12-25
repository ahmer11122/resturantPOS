"use client";

import { useRef, useState } from "react";
import { Topbar } from "@/components/dashboard/topbar";
import { SideNav } from "@/components/side-nav";
import { ScrollRail } from "@/components/scroll-rail";
import { SalesToday, TopDishes } from "./ops-insights";
import { LiveOrders } from "./order-pipeline";
import { StatCards } from "./stat-cards";
import { DashboardSpending } from "./dashboard-vendors";
import { DashboardUpcoming } from "./dashboard-upcoming";
import { MorningBriefing } from "./morning-briefing";
import { TheftRadarCard, TomorrowForecastCard } from "./smart-ops-cards";
import { ScreenHeading } from "@/components/screen-heading";

/**
 * Manager overview, built around live service: three live stat cards (Preparing, Out for Delivery, Delivered) on top, today's sales beside the top dishes,
 * the live order board with timers, with kitchen load and deliveries beside it.
 *
 * Laid out exactly like every other screen: the page scrolls inside the screen area (not the window), with the slim
 * scroll rail in the 16px gutter on the right, so the top bar, the side panel and the content edges, and with them the
 * four stat cards, are the same size here as on Tables, Kitchen, Expenses and Staff.
 */
export function OverviewScreen() {
  const [query, setQuery] = useState("");
  const hostRef = useRef<HTMLDivElement>(null);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#f5f4f2] text-foreground md:pt-3 dark:bg-sidebar dark:[color-scheme:dark]">
      {/* the same top bar as every other screen; its search filters the live orders */}
      <Topbar query={query} onQuery={setQuery} className="md:mx-4" />

      <div className="flex min-h-0 flex-1 md:-mt-[4.75rem] md:gap-6 md:pb-2">
        <SideNav className="hidden md:mt-[5.5rem] md:block md:h-[calc(100%-5.5rem)]" />

        <div className="flex min-w-0 flex-1">
          <div ref={hostRef} className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* the page scroller: runs up under the floating bar (which then turns frosted), 1px in from each edge like the other screens */}
            <main className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-contain px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 md:px-px md:pt-[calc(5.5rem+1px)] md:pb-3 md:scroll-pt-[5.5rem]">
              <ScreenHeading trail={[{ label: "Home", href: "/" }, { label: "Dashboard" }]} title="Dashboard" description="Live service and today's money at a glance" />
              <MorningBriefing />
              <StatCards />
              <div className="grid gap-4 xl:grid-cols-2">
                <TheftRadarCard />
                <TomorrowForecastCard />
              </div>
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
                <SalesToday />
                <TopDishes />
              </div>

              {/* live service beside where the money went */}
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
                <div className="flex min-w-0 flex-col gap-4">
                  <LiveOrders query={query} />
                  <DashboardSpending only="vendors" className="flex flex-1 flex-col [&>section]:flex-1" />
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                  <DashboardSpending only="categories" className="min-w-0" />
                  <div className="flex-1">
                    <DashboardUpcoming />
                  </div>
                </div>
              </div>
            </main>
          </div>
          <ScrollRail hostRef={hostRef} className="mt-[5.5rem] hidden w-4 shrink-0 md:block" />
        </div>
      </div>
    </div>
  );
}
