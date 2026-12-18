"use client";

import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import { newId } from "@/lib/id";
import { useSession } from "@/lib/session";
import { DELIVERY, type CustomSupplier, type Status, type StockItem } from "@/lib/stock-data";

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
  status: "draft" | "ordered" | "received";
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

function fmtCounted(ms: number | null): string {
  if (!ms) return "Not counted";
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function toUiStockItem(row: ServerStockItemDto): StockItem {
  const step = row.unit === "pcs" ? 1 : 0.5;
  const need =
    row.parLevel > row.onHand
      ? Math.max(step, Math.ceil((row.parLevel - row.onHand) / step) * step)
      : 0;
  const supplierId = row.supplierId ?? "";
  const delivery = supplierId ? DELIVERY[supplierId] : undefined;
  const daily = row.parLevel > 0 ? Math.max(0.1, Math.round((row.parLevel / 5) * 10) / 10) : 0;
  const days = daily > 0 ? Math.max(0, row.onHand / daily) : 99;
  const short = daily > 0 && Boolean(delivery) && days < (delivery?.inDays ?? 1);

  return {
    id: row.id,
    sku: row.sku,
    category: row.category || undefined,
    name: row.name,
    unit: row.unit,
    cost: row.unitCost,
    supplierId,
    supplier: row.supplierName,
    loc: row.location,
    on: row.onHand,
    par: row.parLevel,
    daily,
    exp: row.expiresInDays ?? undefined,
    varPct: 0,
    counted: fmtCounted(row.lastCountedAt),
    days,
    status: row.status,
    short,
    orderQty: row.status === "out" || row.status === "low" || row.status === "expired" ? need : 0,
    value: row.value,
    use7: [0, 0, 0, 0, 0, 0, 0],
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
  });

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["stock"] });
  }, [queryClient]);

  const items = useMemo(
    () => (query.data ? query.data.items.map(toUiStockItem) : null),
    [query.data],
  );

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
    isLoading: query.isLoading,
    items,
    suppliers: serverSuppliers,
    purchaseOrders,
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
