"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Banknote, MapPinned, RefreshCw } from "lucide-react";
import { ScreenHeading } from "@/components/screen-heading";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { DeliveryBoardDto, RiderCodSummaryDto } from "@/server/services/delivery";
import { DispatchBoard } from "./dispatch-board";
import { CodReconciliation } from "./cod-reconciliation";
import { ZonesEditor } from "./zones-editor";

type DeliveryTab = "dispatch" | "cod" | "zones";

export function DeliveryScreen() {
  const session = useSession();
  const queryClient = useQueryClient();
  const perms = session?.perms ?? [];
  const role = session?.member?.role;

  const canDispatch = perms.includes("orders") || role === "rider";
  const canReconcile =
    perms.includes("orders") || perms.includes("drawer") || perms.includes("dayClose");
  const canManageZones = perms.includes("staff");

  const defaultTab: DeliveryTab = canDispatch ? "dispatch" : canReconcile ? "cod" : "zones";
  const [tab, setTab] = useState<DeliveryTab>(defaultTab);
  const activeTab: DeliveryTab =
    (tab === "dispatch" && !canDispatch) || (tab === "cod" && !canReconcile)
      ? defaultTab
      : tab;

  const boardQuery = useQuery({
    queryKey: ["delivery", "board"],
    queryFn: ({ signal }) => apiGet<DeliveryBoardDto>("/api/delivery/orders", { signal }),
    enabled: Boolean(session && !session.locked && canDispatch),
  });

  const codBadgeQuery = useQuery({
    queryKey: ["delivery", "cod", "open"],
    queryFn: ({ signal }) =>
      apiGet<RiderCodSummaryDto>("/api/delivery/reconciliation", { signal }),
    enabled: Boolean(session && !session.locked && canReconcile),
  });

  const pendingDispatchCount =
    boardQuery.data?.orders.filter(
      (o) =>
        o.status !== "cancelled" &&
        o.status !== "voided" &&
        (o.dispatchStatus === "pending" ||
          o.dispatchStatus === "assigned" ||
          o.dispatchStatus === "out_for_delivery"),
    ).length ?? 0;

  const unsettledCodCount = codBadgeQuery.data?.totalUnsettledOrders ?? 0;

  const tabs: Array<{
    id: DeliveryTab;
    label: string;
    icon: typeof Bike;
    badge?: number;
    visible: boolean;
  }> = [
    {
      id: "dispatch",
      label: "Dispatch board",
      icon: Bike,
      badge: pendingDispatchCount || undefined,
      visible: canDispatch,
    },
    {
      id: "cod",
      label: "Rider COD",
      icon: Banknote,
      badge: unsettledCodCount || undefined,
      visible: canReconcile,
    },
    {
      id: "zones",
      label: "Zones",
      icon: MapPinned,
      visible: true,
    },
  ];

  const handleRefresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["delivery"] });
  };

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <ScreenHeading
          trail={[{ label: "Restaurant" }, { label: "Delivery" }]}
          title="Delivery"
          description="Assign riders, track order hand-offs, settle COD cash into the shift drawer, and manage zones."
        />
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            onClick={handleRefresh}
            className="min-h-11 rounded-full px-4 transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
          >
            <RefreshCw className="size-4" />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Delivery workspace"
        className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-[#ece8e4] bg-[#faf9f7] p-1 dark:border-white/[0.08] dark:bg-white/[0.03]"
      >
        {tabs
          .filter((t) => t.visible)
          .map((t) => {
            const selected = activeTab === t.id;
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(t.id)}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[13.5px] font-medium whitespace-nowrap transition-[color,background-color,transform,box-shadow] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/50 active:scale-[0.97]",
                  selected
                    ? "bg-white text-foreground shadow-[0_2px_8px_-2px_rgba(28,25,23,0.12),0_0_0_1px_rgba(28,25,23,0.05)] dark:bg-[#2f2621] dark:text-white dark:shadow-none dark:ring-1 dark:ring-white/10"
                    : "text-[#78716c] hover:text-foreground dark:text-white/60 dark:hover:text-white",
                )}
              >
                <Icon
                  className={cn(
                    "size-4 shrink-0",
                    selected ? "text-[#e2541b] dark:text-[#ff8a4c]" : "text-current",
                  )}
                />
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span
                    className={cn(
                      "min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums",
                      selected
                        ? "bg-[#f26b2a] text-white"
                        : "bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/20 dark:text-[#ff8a4c]",
                    )}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
      </div>

      <div role="tabpanel">
        {activeTab === "dispatch" && (
          <DispatchBoard canManageOrders={perms.includes("orders")} />
        )}
        {activeTab === "cod" && <CodReconciliation />}
        {activeTab === "zones" && <ZonesEditor canManageZones={canManageZones} />}
      </div>
    </div>
  );
}
