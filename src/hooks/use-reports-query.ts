"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api-client";
import type { Compare, GroupBy, ReportDaypart, ReportResult } from "@/lib/report-core";
import { canAccessOverview, canAccessReport, LIVE_REPORT_IDS } from "@/lib/report-defs";
import { useSession } from "@/lib/session";

export interface OverviewSeriesPoint {
  label: string;
  axis: string;
  now: number | null;
  before: number;
}

export interface OverviewSeries {
  title: string;
  nowLabel: string;
  beforeLabel: string;
  total: number;
  beforeTotal: number;
  changePct: number;
  points: OverviewSeriesPoint[];
}

export interface OverviewTopDish {
  id: string;
  name: string;
  emoji: string;
  sold: number;
  revenue: number;
  changePct: number;
}

export interface OverviewReportDto {
  branchId: string;
  branchName: string;
  businessDate: string;
  dayClosesAt: string;
  generatedAt: number;
  liveCounts: {
    preparing: number;
    ready: number;
    out: number;
    delivered: number;
  };
  today: {
    netSales: number;
    grossSales: number;
    totalCollected: number;
    orderCount: number;
    avgBill: number;
    taxAmount: number;
    discounts: number;
    refunds: number;
    prevDayNetSales: number;
    changePct: number;
  };
  series: {
    day: OverviewSeries;
    week: OverviewSeries;
    month: OverviewSeries;
  };
  history30d: Array<{ date: string; sales: number; bills: number }>;
  topDishes: {
    today: OverviewTopDish[];
    week: OverviewTopDish[];
    month: OverviewTopDish[];
  };
  openShift: {
    id: string;
    shiftKind: string;
    openedAt: number;
    expectedCash: number;
    openingFloat: number;
  } | null;
  alerts: {
    lowStockCount: number;
    outOfStockCount: number;
    pendingExpensesCount: number;
    pendingQrOrdersCount: number;
  };
}

export interface LiveReportApiResponse {
  reportId: string;
  range: { from: string; to: string };
  prevRange: { from: string; to: string } | null;
  groupBy: Exclude<GroupBy, "bill">;
  result: ReportResult;
}

export interface LiveReportQueryInput {
  reportId: string;
  from?: string;
  to?: string;
  compare: Compare;
  groupBy?: GroupBy;
  channels?: string[];
  staffIds?: string[];
  categories?: string[];
  dayparts?: ReportDaypart[];
}

function buildReportSearchParams(input: Omit<LiveReportQueryInput, "reportId">): string {
  const sp = new URLSearchParams();
  if (input.from) sp.set("from", input.from);
  if (input.to) sp.set("to", input.to);
  if (input.compare) sp.set("compare", input.compare);
  if (input.groupBy && input.groupBy !== "bill") sp.set("groupBy", input.groupBy);
  if (input.channels && input.channels.length > 0) sp.set("channels", input.channels.join(","));
  if (input.staffIds && input.staffIds.length > 0) sp.set("staffIds", input.staffIds.join(","));
  if (input.categories && input.categories.length > 0) sp.set("categories", input.categories.join(","));
  if (input.dayparts && input.dayparts.length > 0) sp.set("dayparts", input.dayparts.join(","));
  return sp.toString();
}

export function useOverviewReport() {
  const session = useSession();
  const branchKey = session?.branchId ?? "default";
  const enabled = Boolean(session && !session.locked && canAccessOverview(session.perms));

  return useQuery({
    queryKey: ["reports", "overview", branchKey],
    queryFn: () => apiGet<OverviewReportDto>("/api/reports/overview"),
    enabled,
    staleTime: 15_000,
  });
}

export function useLiveReport(input: LiveReportQueryInput) {
  const session = useSession();
  const branchKey = session?.branchId ?? "default";
  const isLive = LIVE_REPORT_IDS.has(input.reportId);
  const permitted = canAccessReport(session?.perms, input.reportId);
  const channelsKey = input.channels?.slice().sort().join(",") ?? "";
  const staffIdsKey = input.staffIds?.slice().sort().join(",") ?? "";
  const categoriesKey = input.categories?.slice().sort().join(",") ?? "";
  const daypartsKey = input.dayparts?.slice().sort().join(",") ?? "";
  const enabled = Boolean(
    session &&
      !session.locked &&
      isLive &&
      permitted &&
      input.from &&
      input.to,
  );

  return useQuery({
    queryKey: [
      "reports",
      "live",
      branchKey,
      input.reportId,
      input.from ?? "",
      input.to ?? "",
      input.compare,
      input.groupBy ?? "",
      channelsKey,
      staffIdsKey,
      categoriesKey,
      daypartsKey,
    ],
    queryFn: () => {
      const qs = buildReportSearchParams(input);
      return apiGet<LiveReportApiResponse>(
        `/api/reports/${encodeURIComponent(input.reportId)}${qs ? `?${qs}` : ""}`,
      );
    },
    enabled,
    staleTime: 15_000,
  });
}

export async function downloadReportExport(
  input: LiveReportQueryInput & { format: "csv" | "xlsx" },
): Promise<string> {
  const sp = new URLSearchParams(buildReportSearchParams(input));
  sp.set("reportId", input.reportId);
  sp.set("format", input.format);

  const res = await fetch(`/api/reports/export?${sp.toString()}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });

  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json?.error?.message) message = json.error.message;
    } catch {
      // keep fallback message
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const disp = res.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disp);
  const filename =
    match?.[1] ?? `${input.reportId}-${input.from ?? "report"}.${input.format}`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
