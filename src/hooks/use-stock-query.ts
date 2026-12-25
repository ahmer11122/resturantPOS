"use client";

import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import { newId } from "@/lib/id";
import { useSession } from "@/lib/session";
import type { CustomSupplier, Status, StockItem } from "@/lib/stock-data";

export interface ServerSupplierDto {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  deliveryEveryDays: number;
  creditTermsDays: number;
  createdAt: number;
}

export interface ServerStockItemDto {
  id: string;
  branchId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  baseScale: number;
  location: string;
  supplierId: string | null;
  supplierName: string;
  unitCost: number;
  onHandBase: number;
  parLevelBase: number;
  minLevelBase: number;
  maxLevelBase: number;
  reorderQtyBase: number;
  onHand: number;
  parLevel: number;
  minLevel: number;
  maxLevel: number;
  reorderQty: number;
  shelfDays: number;
  perishable: boolean;
  track: boolean;
  expiresAt: number | null;
  expiresInDays: number | null;
  lastCountedAt: number | null;
  updatedAt: number;
  status: Status;
  value: number;
  use7: number[];
  use7Dates: string[];
  dailyAvg: number | null;
  daysLeft: number | null;
  varPct: number | null;
  deliveryEveryDays: number | null;
  unitScaleLocked: boolean;
}

export interface ServerStockMovementDto {
  id: string;
  branchId: string;
  stockItemId: string;
  kind: "purchase" | "sale_deduct" | "waste" | "return_to_stock" | "count_adjust";
  qtyDeltaBase: number;
  qtyDelta: number;
  unit: string;
  unitCost: number;
  refType: string | null;
  refId: string | null;
  reason: string;
  actorId: string | null;
  actorName: string | null;
  createdAt: number;
}

export interface ServerStockDetailDto {
  item: ServerStockItemDto;
  movements: ServerStockMovementDto[];
}

export interface ServerPurchaseOrderLineDto {
  stockItemId: string;
  sku: string;
  name: string;
  unit: string;
  baseScale: number;
  qtyBase: number;
  qty: number;
  unitCost: number;
  lineTotal: number;
}

export interface ServerPurchaseOrderDto {
  id: string;
  branchId: string;
  poNo: string;
  supplierId: string;
  supplierName: string;
  status: "draft" | "ordered" | "partial" | "received" | "cancelled";
  lines: ServerPurchaseOrderLineDto[];
  totalAmount: number;
  paidAt: number | null;
  createdAt: number;
  receivedAt: number | null;
}

export interface ServerStockBoardDto {
  items: ServerStockItemDto[];
  suppliers: ServerSupplierDto[];
  purchaseOrders: ServerPurchaseOrderDto[];
  lowStockPct: number;
  summary: {
    totalItems: number;
    totalValue: number;
    lowCount: number;
    outCount: number;
    expiredCount: number;
  };
}

export interface ServerReconcileReportDto {
  ok: boolean;
  checkedCount: number;
  repairedCount: number;
  mismatches: Array<{
    stockItemId: string;
    sku: string;
    name: string;
    onHandBase: number;
    ledgerSumBase: number;
    driftBase: number;
  }>;
}

export type LiveStockItem = Omit<StockItem, "daily" | "days" | "varPct" | "use7" | "counted"> & {
  daily: number | null;
  days: number | null;
  varPct: number | null;
  use7: number[];
  use7Dates: string[];
  counted: string | null;
  lastCountedAt: number | null;
  deliveryEveryDays: number | null;
  minLevel: number;
  maxLevel: number;
  reorderQty: number;
  perishable: boolean;
  track: boolean;
  shelfDays: number;
  unitScaleLocked: boolean;
};

function fmtCounted(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function toUiStockItem(row: ServerStockItemDto, fallbackDeliveryEveryDays: number | null): LiveStockItem {
  const step = row.unit === "pcs" ? 1 : 0.5;
  const target = row.parLevel > 0 ? row.parLevel : row.reorderQty;
  const need =
    target > row.onHand
      ? Math.max(step, Math.ceil((target - row.onHand) / step) * step)
      : 0;
  const deliveryEveryDays = row.deliveryEveryDays ?? fallbackDeliveryEveryDays;
  const daily = row.dailyAvg;
  const days = row.daysLeft;
  const short =
    daily !== null &&
    daily > 0 &&
    days !== null &&
    deliveryEveryDays !== null &&
    days < deliveryEveryDays;

  return {
    id: row.id,
    sku: row.sku,
    category: row.category || undefined,
    name: row.name,
    unit: row.unit,
    cost: row.unitCost,
    supplierId: row.supplierId ?? "",
    supplier: row.supplierName,
    loc: row.location,
    on: row.onHand,
    par: row.parLevel,
    minLevel: row.minLevel,
    maxLevel: row.maxLevel,
    reorderQty: row.reorderQty,
    perishable: row.perishable,
    track: row.track,
    shelfDays: row.shelfDays,
    unitScaleLocked: row.unitScaleLocked,
    daily,
    exp: row.expiresInDays ?? undefined,
    varPct: row.varPct,
    counted: row.lastCountedAt ? fmtCounted(row.lastCountedAt) : null,
    lastCountedAt: row.lastCountedAt,
    deliveryEveryDays,
    days,
    status: row.status,
    short,
    orderQty: row.status === "out" || row.status === "low" || row.status === "expired" ? need : 0,
    value: row.value,
    use7: row.use7 ?? [0, 0, 0, 0, 0, 0, 0],
    use7Dates: row.use7Dates ?? [],
  };
}

export function useStockItemDetailQuery(itemId: string | null) {
  const session = useSession();
  const canRead = Boolean(
    session &&
      !session.locked &&
      (session.perms?.includes("menu") || session.perms?.includes("reports")),
  );

  const query = useQuery({
    queryKey: ["stock", "detail", session?.branchId ?? "default", itemId],
    queryFn: () => apiGet<ServerStockDetailDto>(`/api/stock/${encodeURIComponent(itemId!)}`),
    enabled: Boolean(canRead && itemId),
    staleTime: 10_000,
    retry: (failureCount, err) =>
      !(err instanceof ApiClientError && (err.status === 401 || err.status === 403 || err.status === 404)) &&
      failureCount < 2,
  });

  return {
    data: query.data ?? null,
    isLoading: Boolean(canRead && itemId && query.isLoading),
    isError: query.isError,
    error: query.error instanceof Error ? query.error : null,
    refetch: query.refetch,
  };
}

export function useStockQuery() {
  const session = useSession();
  const queryClient = useQueryClient();

  const canRead = Boolean(
    session &&
      !session.locked &&
      (session.perms?.includes("menu") || session.perms?.includes("reports")),
  );
  const canWrite = Boolean(session && !session.locked && session.perms?.includes("menu"));

  const query = useQuery({
    queryKey: ["stock", session?.branchId ?? "default"],
    queryFn: () => apiGet<ServerStockBoardDto>("/api/stock"),
    enabled: canRead,
    staleTime: 10_000,
    retry: (failureCount, err) =>
      !(err instanceof ApiClientError && (err.status === 401 || err.status === 403)) &&
      failureCount < 2,
  });

  const { refetch: queryRefetch } = query;
  const refetch = useCallback(() => {
    void queryRefetch();
  }, [queryRefetch]);

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["stock"] });
  }, [queryClient]);

  const isForbidden = Boolean(
    (session && !session.locked && !canRead) ||
      (query.error instanceof ApiClientError && query.error.status === 403),
  );

  const items = useMemo<LiveStockItem[]>(() => {
    if (!query.data) return [];
    const deliveryBySupplier = new Map<string, number>(
      query.data.suppliers.map((s) => [s.id, s.deliveryEveryDays]),
    );
    return query.data.items.map((row) =>
      toUiStockItem(row, row.supplierId ? (deliveryBySupplier.get(row.supplierId) ?? null) : null),
    );
  }, [query.data]);

  const serverSuppliers = useMemo<CustomSupplier[]>(
    () =>
      (query.data?.suppliers ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        every: s.deliveryEveryDays,
      })),
    [query.data],
  );

  const purchaseOrders = useMemo(
    () => query.data?.purchaseOrders ?? [],
    [query.data],
  );

  const createItem = useCallback(
    async (payload: {
      sku?: string;
      name: string;
      category: string;
      unit: string;
      location: string;
      supplierId: string | null;
      unitCost: number;
      openingQty?: number;
      parLevel?: number;
      minLevel?: number;
      maxLevel?: number;
      reorderQty?: number;
      shelfDays?: number;
      perishable?: boolean;
      track?: boolean;
    }) => {
      const res = await apiPost<{ item: ServerStockItemDto }>("/api/stock", payload);
      invalidate();
      return res.item;
    },
    [invalidate],
  );

  const updateItem = useCallback(
    async (
      id: string,
      payload: {
        name?: string;
        category?: string;
        unit?: string;
        location?: string;
        supplierId?: string | null;
        unitCost?: number;
        parLevel?: number;
        minLevel?: number;
        maxLevel?: number;
        reorderQty?: number;
        perishable?: boolean;
        shelfDays?: number;
        track?: boolean;
        expiresInDays?: number | null;
      },
    ) => {
      const res = await apiPatch<{ item: ServerStockItemDto }>(
        `/api/stock/${encodeURIComponent(id)}`,
        payload,
      );
      invalidate();
      return res.item;
    },
    [invalidate],
  );

  const deleteItem = useCallback(
    async (id: string) => {
      await apiDelete(`/api/stock/${encodeURIComponent(id)}`);
      invalidate();
    },
    [invalidate],
  );

  const adjustItem = useCallback(
    async (
      id: string,
      payload: {
        kind: "purchase" | "waste" | "return_to_stock" | "count_adjust";
        qty?: number;
        countedOnHand?: number;
        unitCost?: number;
        reason?: string;
      },
    ) => {
      const res = await apiPost<{ item: ServerStockItemDto; applied: boolean }>(
        `/api/stock/${encodeURIComponent(id)}/adjust`,
        payload,
        { idempotencyKey: newId() },
      );
      invalidate();
      return res;
    },
    [invalidate],
  );

  const createSupplier = useCallback(
    async (payload: { name: string; phone?: string; deliveryEveryDays?: number; creditTermsDays?: number }) => {
      const res = await apiPost<{ supplier: ServerSupplierDto }>("/api/suppliers", payload);
      invalidate();
      return res.supplier;
    },
    [invalidate],
  );

  const createPo = useCallback(
    async (payload: {
      supplierId: string;
      status?: "draft" | "ordered";
      lines: Array<{ stockItemId: string; qty: number; unitCost?: number }>;
    }) => {
      const res = await apiPost<{ purchaseOrder: ServerPurchaseOrderDto }>("/api/purchase-orders", payload);
      invalidate();
      return res.purchaseOrder;
    },
    [invalidate],
  );

  const receivePo = useCallback(
    async (poId: string) => {
      const res = await apiPost<{ purchaseOrder: ServerPurchaseOrderDto; movementsInserted: number }>(
        `/api/purchase-orders/${encodeURIComponent(poId)}/receive`,
        {},
      );
      invalidate();
      return res;
    },
    [invalidate],
  );

  const runReconcile = useCallback(
    async (fix = false) => {
      if (fix) {
        const res = await apiPost<ServerReconcileReportDto>("/api/stock/reconcile", { fix: true });
        invalidate();
        return res;
      }
      return apiGet<ServerReconcileReportDto>("/api/stock/reconcile");
    },
    [invalidate],
  );

  return {
    canRead,
    canWrite,
    isLive: query.isSuccess,
    isLoading: Boolean(canRead && query.isLoading),
    isError: query.isError,
    isForbidden,
    error: query.error instanceof Error ? query.error : null,
    refetch,
    items,
    suppliers: serverSuppliers,
    purchaseOrders,
    lowStockPct: query.data?.lowStockPct ?? 20,
    createItem,
    updateItem,
    deleteItem,
    adjustItem,
    createSupplier,
    createPo,
    receivePo,
    runReconcile,
  };
}
