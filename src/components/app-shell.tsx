"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { SideNav } from "@/components/side-nav";
import { Topbar } from "@/components/dashboard/topbar";
import { ScrollRail } from "@/components/scroll-rail";
import { Toaster } from "@/components/ui/sonner";
import { dismissScope, screenScope } from "@/lib/toast";
import { getSettings } from "@/lib/settings";
import { ManagerApprovalHost } from "@/components/manager-approval";
import { SettingsEffects } from "@/components/settings-effects";
import { LoginGate } from "@/components/login/login-gate";
import { OfflineBanner } from "@/components/shared/offline-banner";

/** Screens that bring their own full-window chrome (the overview dashboard and the cashier terminal). */
const FULL_SCREEN = ["/", "/pos"];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const cardRef = useRef<HTMLDivElement>(null);
  // saved tax and charges (Settings) drive the POS arithmetic from the first screen on
  useEffect(() => void getSettings(), []);
  // leaving a screen closes its toasts, so they never wait for you when you come back
  useEffect(() => {
    const scope = screenScope(pathname);
    return () => dismissScope(scope);
  }, [pathname]);
  if (FULL_SCREEN.includes(pathname)) {
    return (
      <>
        {children}
        <OfflineBanner />
        <ManagerApprovalHost />
        <SettingsEffects />
        <LoginGate />
        {/* the cart's payment button sits bottom-right, so toasts go to the top here */}
        <Toaster id={screenScope(pathname)} position="top-center" />
      </>
    );
  }
  // the screens size themselves to calc(100svh - 6.75rem) from md: the 0.75rem frame on top, the 4.75rem floating
  // top bar, the 0.75rem gap under it and 0.5rem at the bottom (4rem of top bar on phones). The top bar spans the full width;
  // under it the side panel sits flush with the left and bottom edges, rounded only at its top-right corner.
  // Screens sit straight on the page background, with no white card around them (their own panels are the cards);
  // their content lines up with the top bar's edges. The screen's scrollbar is drawn in a 1rem rail on the right.
  // From md the screen area starts under the floating bar (each screen pads its top by 5.5rem), so scrolled content
  // passes behind the bar, which turns to frosted glass.
  return (
    <div className="min-h-svh bg-[#f5f4f2] md:pt-3 dark:bg-sidebar print:block print:min-h-0 print:p-0">
      {/* the side panels keep their action buttons bottom-right, so toasts go to the top */}
      <Toaster id={screenScope(pathname)} position="top-center" />
      <OfflineBanner />
      <ManagerApprovalHost />
      <SettingsEffects />
      <LoginGate />
      <Topbar className="md:top-3 md:mx-4 print:hidden" />
      <div className="flex md:-mt-[4.75rem] md:gap-6 print:mt-0 print:block">
        <SideNav className="sticky top-[6.25rem] hidden h-[calc(100svh-6.25rem)] self-start md:mt-[5.5rem] md:block print:hidden" />
        <div className="flex min-w-0 flex-1 print:block">
          {/* the screen scrolls inside this area */}
          <div ref={cardRef} className="app-surface relative min-w-0 flex-1 bg-[#f5f4f2] md:mb-2 md:overflow-hidden dark:bg-sidebar print:m-0 print:overflow-visible print:bg-white">
            {children}
          </div>
          <ScrollRail hostRef={cardRef} watch={pathname} className="mt-[5.5rem] mb-2 hidden w-4 shrink-0 md:block print:hidden" />
        </div>
      </div>
    </div>
  );
}
