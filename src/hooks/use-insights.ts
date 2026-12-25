"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api-client";
import { useHasPerm, useSession } from "@/lib/session";
import type { ServerPurchaseOrderDto } from "@/hooks/use-stock-query";

export interface MorningBriefingDto {
  todayDate: string;
  yesterdayDate: string;
  yesterdayLabel: string;
  lastWeekDate: string;
  hasData: boolean;
  yesterdaySales: number;
  lastWeekSales: number;
  salesDeltaRs: number;
  salesDeltaPct: number | null;
  yesterdayOrderCount: number;
  yesterdayAvgBill: number;
  topDish: { name: string; qty: number; revenue: number } | null;
  cashVariance: number;
  closedShiftCount: number;
  shiftsWithVariance: Array<{ id: string; shiftKind: string; variance: number }>;
  lowStock: {
    totalUrgent: number;
    outCount: number;
    lowCount: number;
    expiredCount: number;
    items: Array<{
      id: string;
      name: string;
      onHand: number;
      unit: string;
      status: string;
      daysLeft: number | null;
    }>;
  };
  unusualVoids: {
    count: number;
    amount: number;
    dailyAvgCount: number;
    isUnusual: boolean;
  };
  plainSummary: string;
}

export interface RadarEventDto {
  id: string;
  kind: "void" | "discount" | "refund" | "drawer";
  summary: string;
  reason: string | null;
  amount: number;
  createdAt: number;
}

export interface RadarFlaggedStaffDto {
  staffId: string;
  name: string;
  role: string;
  reasons: string[];
  metrics: {
    voidCount: number;
    voidAmount: number;
    discountCount: number;
    discountAmount: number;
    refundCount: number;
    refundAmount: number;
    drawerOpens: number;
  };
  events: RadarEventDto[];
  reviewed: boolean;
  lastReviewedAt: number | null;
  reviewedByName: string | null;
}

export interface TheftRadarDto {
  windowDays: number;
  fromDate: string;
  toDate: string;
  totalEventsTracked: number;
  teamAvg: {
    voids: number;
    discounts: number;
    refunds: number;
    drawerOpens: number;
  };
  flagged: RadarFlaggedStaffDto[];
}

export interface TomorrowForecastDto {
  tomorrowDate: string;
  tomorrowLabel: string;
  hasData: boolean;
  confidence: "high" | "medium" | "low";
  basisLabel: string;
  sampleDays: number;
  expectedOrders: number;
  peakWindowLabel: string;
  peakHourOrders: number;
  peakDineInOrders: number;
  recommendedWaiters: number;
  scheduledWaiters: number;
  prepItems: Array<{
    stockItemId: string;
    name: string;
    unit: string;
    neededQty: number;
    onHand: number;
    shortfallQty: number;
  }>;
  hourlyOrders: number[];
}

export interface DashboardInsightsDto {
  briefing: MorningBriefingDto;
  radar: TheftRadarDto | null;
  forecast: TomorrowForecastDto;
}

export interface SmartReorderItemDto {
  stockItemId: string;
  sku: string;
  name: string;
  unit: string;
  baseScale: number;
  onHand: number;
  parLevel: number;
  dailyBurn: number;
  daysLeft: number | null;
  deliveryEveryDays: number;
  suggestedQty: number;
  unitCost: number;
  estimatedCost: number;
  status: string;
  alreadyOnPoNo: string | null;
  urgent: boolean;
}

export interface SmartReorderSupplierGroupDto {
  supplierId: string;
  supplierName: string;
  deliveryEveryDays: number;
  itemCount: number;
  urgentCount: number;
  estimatedTotal: number;
  items: SmartReorderItemDto[];
}

export interface SmartReorderDto {
  draftOrders: ServerPurchaseOrderDto[];
  supplierGroups: SmartReorderSupplierGroupDto[];
  unassignedItems: SmartReorderItemDto[];
  coveredCount: number;
}

export interface MenuSuggestionsDto {
  windowDays: number;
  hasSalesHistory: boolean;
  stars: Array<{
    id: string;
    name: string;
    qtySold: number;
    marginPct: number;
    price: number;
    popular: boolean;
    reason: string;
  }>;
  deadWeight: Array<{
    id: string;
    name: string;
    price: number;
    daysSinceCreated: number;
    reason: string;
  }>;
  reprice: Array<{
    id: string;
    name: string;
    qtySold: number;
    currentPrice: number;
    unitCost: number;
    currentMarginPct: number;
    suggestedPrice: number;
    projectedMarginPct: number;
    reason: string;
  }>;
  starIds: string[];
}

export interface PosFavouritesDto {
  source: "sales" | "manual";
  itemIds: string[];
  counts: Record<string, number>;
}

export function useDashboardInsights() {
  const session = useSession();
  const canReports = useHasPerm("reports");
  const canDayClose = useHasPerm("dayClose");
  const enabled = Boolean(session && !session.locked && (canReports || canDayClose));

  return useQuery({
    queryKey: ["insights", "dashboard"],
    queryFn: ({ signal }) => apiGet<DashboardInsightsDto>("/api/insights/dashboard", { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useMarkRadarReviewed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { staffId: string; note?: string }) =>
      apiPost<{ staffId: string; reviewedAt: number }>("/api/insights/radar/review", payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["insights", "dashboard"] });
    },
  });
}

export function useSmartReorder() {
  const session = useSession();
  const canMenu = useHasPerm("menu");
  const canReports = useHasPerm("reports");
  const enabled = Boolean(session && !session.locked && (canMenu || canReports));

  return useQuery({
    queryKey: ["insights", "smart-reorder"],
    queryFn: ({ signal }) => apiGet<SmartReorderDto>("/api/insights/smart-reorder", { signal }),
    enabled,
    staleTime: 30_000,
  });
}

export function useGenerateSmartDrafts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (supplierId?: string) =>
      apiPost<{ created: ServerPurchaseOrderDto[]; skipped: number }>(
        "/api/purchase-orders/smart-drafts",
        supplierId ? { supplierId } : {},
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["insights", "smart-reorder"] });
    },
  });
}

export function useApprovePurchaseOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (poId: string) =>
      apiPost<{ purchaseOrder: ServerPurchaseOrderDto }>(
        `/api/purchase-orders/${encodeURIComponent(poId)}/approve`,
        {},
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["insights", "smart-reorder"] });
      void qc.invalidateQueries({ queryKey: ["insights", "dashboard"] });
    },
  });
}

export function useMenuSuggestions() {
  const session = useSession();
  const canMenu = useHasPerm("menu");
  const canReports = useHasPerm("reports");
  const enabled = Boolean(session && !session.locked && (canMenu || canReports));

  return useQuery({
    queryKey: ["insights", "menu-suggestions"],
    queryFn: ({ signal }) => apiGet<MenuSuggestionsDto>("/api/insights/menu-suggestions", { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function usePosFavourites() {
  const session = useSession();
  const canOrders = useHasPerm("orders");
  const canMenu = useHasPerm("menu");
  const canReports = useHasPerm("reports");
  const enabled = Boolean(session && !session.locked && (canOrders || canMenu || canReports));

  return useQuery({
    queryKey: ["insights", "pos-favourites"],
    queryFn: ({ signal }) => apiGet<PosFavouritesDto>("/api/insights/pos-favourites", { signal }),
    enabled,
    staleTime: 60_000,
  });
}
