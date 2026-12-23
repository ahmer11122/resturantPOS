import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AddOn } from "@/lib/add-ons";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { DealPart, ModifierGroup, Variant } from "@/lib/menu-data";
import type { KdsStation } from "@/lib/permissions";
import { payKindForMethod, type OrderPaymentMethod } from "@/lib/pricing";
import { isHappyHourActive } from "@/lib/settings";
import type {
  CancelOrderInput,
  CreateOrderInput,
  OrderDiscountInput,
  OrderLineInput,
  SendRoundInput,
  UpdateOrderInput,
  UpdateOrderLineInput,
} from "@/lib/validators/orders";
import type { PayOrderInput } from "@/lib/validators/payments";
import { consumeApprovalToken, type AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  branches,
  customers,
  diningTables,
  giftVouchers,
  kitchenTickets,
  menuItems,
  menuSections,
  orderLines,
  orderPayments,
  orders,
  promoCodes,
  reservations,
  settings,
  type GiftVoucherRow,
  type KitchenTicketRow,
  type MenuItemRow,
  type OrderLineRow,
  type OrderPaymentRow,
  type OrderRow,
  type PromoCodeRow,
  type SettingsRow,
} from "@/server/db/schema";
import { nextSequence } from "@/server/db/sequences";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { applyLoyaltyForPaidOrderTx } from "./customers";
import { resolveDeliveryFeeForZone } from "./delivery";
import { getReservationDepositCreditForOrder } from "./reservations";
import { requireOpenShift } from "./shifts";
import { assertStockAvailableForOrderLinesTx, deductStockForEvent } from "./stock";
import { findBranchTable } from "./tables";

export interface TicketItemPayload {
  qty: number;
  name: string;
  station: KdsStation;
  detail?: string;
  note?: string;
}

export interface OrderLineDto {
  id: string;
  orderId: string;
  menuItemId: string | null;
  variantId: string | null;
  name: string;
  detail: string;
  addOns: AddOn[];
  station: KdsStation;
  unitPrice: number;
  unitCost: number;
  qty: number;
  sentQty: number;
  voidedQty: number;
  roundNo: number;
  note: string;
  voidReason: string | null;
  createdAt: number;
}

export interface KitchenTicketDto {
  id: string;
  branchId: string;
  orderId: string;
  ticketNo: string;
  kind: "kot" | "void_kot";
  station: KdsStation;
  sourceLabel: string;
  serviceType: OrderRow["serviceType"];
  roundNo: number;
  status: KitchenTicketRow["status"];
  items: TicketItemPayload[];
  startedAt: number;
  readyAt: number | null;
  servedAt: number | null;
  claimedById: string | null;
  claimedByName: string | null;
  claimedAt: number | null;
  orderTotal?: number;
}

export interface OrderDto {
  id: string;
  branchId: string;
  shiftId: string | null;
  billNo: number;
  serviceType: OrderRow["serviceType"];
  payWhen: OrderRow["payWhen"];
  status: OrderRow["status"];
  tableId: string | null;
  tableNo: string | null;
  customerId: string | null;
  customerName: string;
  guests: number;
  deliveryPhone: string;
  deliveryAddress: string;
  deliveryZoneId: string | null;
  dispatchStatus: OrderRow["dispatchStatus"];
  codExpected: number;
  serverId: string | null;
  cashierId: string | null;
  promoCode: string | null;
  subtotal: number;
  discountPct: number;
  discountAmount: number;
  serviceCharge: number;
  packagingFee: number;
  deliveryFee: number;
  taxBps: number;
  taxAmount: number;
  roundOff: number;
  total: number;
  tipAmount: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: number;
  loyaltyPointsEarned: number;
  depositCreditAmount: number;
  prepaid: boolean;
  voidReason: string | null;
  voidedById: string | null;
  businessDate: string;
  openedAt: number;
  closedAt: number | null;
  updatedAt: number;
  lines: OrderLineDto[];
  tickets: KitchenTicketDto[];
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function toLineDto(row: OrderLineRow): OrderLineDto {
  return {
    id: row.id,
    orderId: row.orderId,
    menuItemId: row.menuItemId,
    variantId: row.variantId,
    name: row.name,
    detail: row.detail,
    addOns: parseJsonArray<AddOn>(row.addOnsJson),
    station: row.station,
    unitPrice: row.unitPrice,
    unitCost: row.unitCost,
    qty: row.qty,
    sentQty: row.sentQty,
    voidedQty: row.voidedQty,
    roundNo: row.roundNo,
    note: row.note,
    voidReason: row.voidReason,
    createdAt: row.createdAt,
  };
}

export function toTicketDto(
  row: KitchenTicketRow,
  orderTotal?: number,
  maybeArr?: unknown,
): KitchenTicketDto {
  const hasExplicitTotal = typeof orderTotal === "number" && !Array.isArray(maybeArr);
  return {
    id: row.id,
    branchId: row.branchId,
    orderId: row.orderId,
    ticketNo: row.ticketNo,
    kind: row.kind,
    station: row.station,
    sourceLabel: row.sourceLabel,
    serviceType: row.serviceType,
    roundNo: row.roundNo,
    status: row.status,
    items: parseJsonArray<TicketItemPayload>(row.itemsJson),
    startedAt: row.startedAt,
    readyAt: row.readyAt,
    servedAt: row.servedAt,
    claimedById: row.claimedById ?? null,
    claimedByName: row.claimedByName ?? null,
    claimedAt: row.claimedAt ?? null,
    ...(hasExplicitTotal ? { orderTotal } : {}),
  };
}

export function toOrderDto(row: OrderRow, lines: OrderLineRow[], tickets: KitchenTicketRow[]): OrderDto {
  return {
    id: row.id,
    branchId: row.branchId,
    shiftId: row.shiftId,
    billNo: row.billNo,
    serviceType: row.serviceType,
    payWhen: row.payWhen,
    status: row.status,
    tableId: row.tableId,
    tableNo: row.tableNo,
    customerId: row.customerId,
    customerName: row.customerName,
    guests: row.guests,
    deliveryPhone: row.deliveryPhone,
    deliveryAddress: row.deliveryAddress,
    deliveryZoneId: row.deliveryZoneId ?? null,
    dispatchStatus: row.dispatchStatus ?? null,
    codExpected: row.codExpected ?? 0,
    serverId: row.serverId,
    cashierId: row.cashierId,
    promoCode: row.promoCode,
    subtotal: row.subtotal,
    discountPct: row.discountPct,
    discountAmount: row.discountAmount,
    serviceCharge: row.serviceCharge,
    packagingFee: row.packagingFee,
    deliveryFee: row.deliveryFee,
    taxBps: row.taxBps,
    taxAmount: row.taxAmount,
    roundOff: row.roundOff,
    total: row.total,
    tipAmount: row.tipAmount,
    loyaltyPointsRedeemed: row.loyaltyPointsRedeemed ?? 0,
    loyaltyDiscountAmount: row.loyaltyDiscountAmount ?? 0,
    loyaltyPointsEarned: row.loyaltyPointsEarned ?? 0,
    depositCreditAmount: row.depositCreditAmount ?? 0,
    prepaid: row.prepaid === 1,
    voidReason: row.voidReason,
    voidedById: row.voidedById,
    businessDate: row.businessDate,
    openedAt: row.openedAt,
    closedAt: row.closedAt,
    updatedAt: row.updatedAt,
    lines: lines.map(toLineDto),
    tickets: tickets.map((t) => toTicketDto(t, row.total)),
  };
}

export function getSettingsRow(tx: PosDbOrTx, branchId: string): SettingsRow {
  const row = tx.select().from(settings).where(eq(settings.branchId, branchId)).get();
  if (!row) {
    throw new ApiError(500, "SETTINGS_MISSING", `Branch "${branchId}" settings not initialized`);
  }
  return row;
}

function assertBranchOpen(tx: PosDbOrTx, branchId: string): void {
  const branch = tx
    .select({ isOpen: branches.isOpen })
    .from(branches)
    .where(eq(branches.id, branchId))
    .get();
  if (branch && branch.isOpen === 0) {
    throw new ApiError(
      409,
      "BRANCH_PAUSED",
      "Branch is currently paused — new orders and kitchen rounds are blocked until reopened in Settings",
    );
  }
}

export interface ComputedOrderTotals {
  subtotal: number;
  discountAmount: number;
  serviceCharge: number;
  packagingFee: number;
  deliveryFee: number;
  taxBps: number;
  taxAmount: number;
  roundOff: number;
  total: number;
}

/**
 * Authoritative server-side bill arithmetic using integer PKR rupees and integer basis points.
 * Matches `src/lib/pricing.ts` rules verbatim.
 */
export function computeServerOrderTotals(
  lines: ReadonlyArray<{ unitPrice: number; qty: number }>,
  serviceType: OrderRow["serviceType"],
  discountPct: number,
  settingsRow: SettingsRow,
  payKind: "cash" | "card" | "wallet" = "cash",
  opts: { maxDiscount?: number | null; zoneFee?: number | null } = {},
): ComputedOrderTotals {
  const subtotal = lines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
  const rawDiscount = Math.round((subtotal * discountPct) / 100);
  const discountAmount =
    opts.maxDiscount != null ? Math.min(rawDiscount, Math.max(0, opts.maxDiscount)) : rawDiscount;
  const afterDiscount = Math.max(0, subtotal - discountAmount);

  const serviceOn = parseJsonArray<string>(settingsRow.serviceOnJson);
  const mappedKind =
    serviceType === "dine-in" ? "dine" : serviceType === "takeaway" ? "take" : "del";
  const serviceCharge =
    settingsRow.serviceEnabled === 1 && serviceOn.includes(mappedKind)
      ? Math.round((afterDiscount * settingsRow.serviceRateBps) / 10_000)
      : 0;

  const packagingFee =
    settingsRow.packagingEnabled === 1 && serviceType !== "dine-in" && subtotal > 0
      ? settingsRow.packagingFee
      : 0;

  const freeDelivery =
    settingsRow.freeDeliveryAbove > 0 && afterDiscount >= settingsRow.freeDeliveryAbove;
  const deliveryFee =
    serviceType === "delivery" && subtotal > 0
      ? opts.zoneFee !== undefined && opts.zoneFee !== null
        ? opts.zoneFee
        : freeDelivery
          ? 0
          : settingsRow.deliveryFee
      : 0;

  const taxBps =
    payKind === "card" || payKind === "wallet" ? settingsRow.taxCardBps : settingsRow.taxCashBps;
  const base = afterDiscount + serviceCharge + packagingFee;
  const taxAmount =
    settingsRow.taxInclusive === 1
      ? Math.round(base - base / (1 + taxBps / 10_000))
      : Math.round((base * taxBps) / 10_000);

  const raw = base + deliveryFee + (settingsRow.taxInclusive === 1 ? 0 : taxAmount);
  const step = settingsRow.roundMode === "off" ? 0 : Number(settingsRow.roundMode);
  const total = step ? Math.round(raw / step) * step : raw;

  return {
    subtotal,
    discountAmount,
    serviceCharge,
    packagingFee,
    deliveryFee,
    taxBps,
    taxAmount,
    roundOff: total - raw,
    total,
  };
}

interface ResolvedOrderLine {
  menuItemId: string | null;
  variantId: string | null;
  name: string;
  detail: string;
  addOns: AddOn[];
  station: KdsStation;
  unitPrice: number;
  unitCost: number;
  qty: number;
  note: string;
}

/**
 * Authoritatively prices every incoming catalog line from DB (`menu_items`, `variants_json`,
 * `modifiers_json`, `menu_sections.add_ons_json`), rejects sold-out items (`409 ITEM_SOLD_OUT`),
 * and gates custom open-price items on `prefs.openPrice` (`403 OPEN_PRICE_DISABLED`).
 */
function resolveOrderLines(
  tx: PosDbOrTx,
  inputs: readonly OrderLineInput[],
  settingsRow: SettingsRow,
): ResolvedOrderLine[] {
  const prefs = parseJsonObject(settingsRow.prefsJson);
  const openPriceAllowed = prefs.openPrice === true;
  const happyActive = isHappyHourActive(prefs);
  const happyPct = typeof prefs.happyPct === "number" ? prefs.happyPct : 0;
  const happyOn = prefs.happyOn === "all" ? "all" : "drinks";

  const catalogIds = [
    ...new Set(
      inputs.flatMap((l) => ("menuItemId" in l ? [l.menuItemId] : [])),
    ),
  ];

  const itemRows = catalogIds.length
    ? tx
        .select()
        .from(menuItems)
        .where(and(inArray(menuItems.id, catalogIds), isNull(menuItems.deletedAt)))
        .all()
    : [];
  const itemMap = new Map(itemRows.map((i) => [i.id, i]));

  const sectionIds = [...new Set(itemRows.map((i) => i.sectionId))];
  const sectionRows = sectionIds.length
    ? tx.select().from(menuSections).where(inArray(menuSections.id, sectionIds)).all()
    : [];
  const sectionMap = new Map(sectionRows.map((s) => [s.id, s]));

  return inputs.map((input): ResolvedOrderLine => {
    if ("customName" in input) {
      if (!openPriceAllowed) {
        throw new ApiError(
          403,
          "OPEN_PRICE_DISABLED",
          "Custom open-price items are disabled in Settings",
        );
      }
      return {
        menuItemId: null,
        variantId: null,
        name: input.customName,
        detail: "Open item",
        addOns: [],
        station: input.station,
        unitPrice: input.customPrice,
        unitCost: 0,
        qty: input.qty,
        note: input.note,
      };
    }

    const item = itemMap.get(input.menuItemId);
    if (!item) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Menu item "${input.menuItemId}" not found`);
    }
    if (item.soldOut === 1) {
      throw new ApiError(409, "ITEM_SOLD_OUT", `"${item.name}" is currently sold out`, {
        menuItemId: item.id,
      });
    }

    const variants = parseJsonArray<Variant>(item.variantsJson);
    const modifiers = parseJsonArray<ModifierGroup>(item.modifiersJson);
    const section = sectionMap.get(item.sectionId);
    const sectionAddOns = parseJsonArray<AddOn>(section?.addOnsJson);

    let unitPrice = item.basePrice;
    const detailParts: string[] = [];
    let variantId: string | null = null;

    if (input.variantId) {
      const variant = variants.find((v) => v.id === input.variantId);
      if (!variant) {
        throw new ApiError(
          400,
          "INVALID_VARIANT",
          `Variant "${input.variantId}" does not exist on "${item.name}"`,
        );
      }
      variantId = variant.id;
      unitPrice = variant.price;
      detailParts.push(variant.label);
    } else if (variants.length > 0) {
      // Default to first variant when caller omits variantId on a sized dish
      variantId = variants[0].id;
      unitPrice = variants[0].price;
      detailParts.push(variants[0].label);
    }

    const modifierIndex = new Map<string, { label: string; price: number }>();
    for (const group of modifiers) {
      for (const opt of group.options) {
        modifierIndex.set(opt.id, { label: opt.label, price: opt.price });
        modifierIndex.set(`${group.id}:${opt.id}`, { label: opt.label, price: opt.price });
      }
    }

    for (const modId of input.modifierIds ?? []) {
      const opt = modifierIndex.get(modId);
      if (!opt) {
        throw new ApiError(400, "INVALID_MODIFIER", `Modifier "${modId}" is not valid for "${item.name}"`);
      }
      unitPrice += opt.price;
      detailParts.push(opt.label);
    }

    const addOnIndex = new Map(sectionAddOns.map((a) => [a.id, a]));
    const matchedAddOns: AddOn[] = [];
    for (const addOnId of input.addOnIds ?? []) {
      const addOn = addOnIndex.get(addOnId);
      if (!addOn) {
        throw new ApiError(
          400,
          "INVALID_ADD_ON",
          `Add-on "${addOnId}" is not offered on section "${item.sectionId}"`,
        );
      }
      unitPrice += addOn.price;
      matchedAddOns.push(addOn);
      detailParts.push(addOn.label);
    }

    if (happyActive && happyPct > 0 && (happyOn === "all" || item.station === "Bar")) {
      unitPrice = Math.round(unitPrice * (1 - happyPct / 100));
      detailParts.push(`Happy hour −${happyPct}%`);
    }

    return {
      menuItemId: item.id,
      variantId,
      name: item.name,
      detail: detailParts.join(" · "),
      addOns: matchedAddOns,
      station: item.station,
      unitPrice,
      unitCost: item.costPrice,
      qty: input.qty,
      note: input.note,
    };
  });
}

function sourceLabelForOrder(order: Pick<OrderRow, "serviceType" | "tableNo" | "customerName">): string {
  if (order.serviceType === "dine-in") {
    return order.tableNo ? `Dine-in · ${order.tableNo}` : "Dine-in";
  }
  if (order.serviceType === "foodpanda") {
    return order.customerName ? `Foodpanda · ${order.customerName}` : "Delivery · Foodpanda";
  }
  const prefix = order.serviceType === "takeaway" ? "Takeaway" : "Delivery";
  const who = order.customerName.trim() || (order.serviceType === "takeaway" ? "Walk-in" : "Customer");
  return `${prefix} · ${who}`;
}

/**
 * Expands deals by station and creates station-grouped KOT or Void KOT rows for the given deltas.
 */
export function insertStationTickets(
  tx: PosTx,
  opts: {
    order: OrderRow;
    deltas: Array<{ line: OrderLineRow; deltaQty: number }>;
    kind: "kot" | "void_kot";
    roundNo: number;
    ticketNo: string;
    voidReason?: string;
  },
): KitchenTicketRow[] {
  if (opts.deltas.length === 0) return [];

  const menuItemIds = [
    ...new Set(opts.deltas.flatMap((d) => (d.line.menuItemId ? [d.line.menuItemId] : []))),
  ];
  const primaryItems = menuItemIds.length
    ? tx.select().from(menuItems).where(inArray(menuItems.id, menuItemIds)).all()
    : [];
  const primaryMap = new Map<string, MenuItemRow>(primaryItems.map((m) => [m.id, m]));

  // Pre-fetch all component dishes referenced by any deal in this batch
  const partItemIds = new Set<string>();
  for (const item of primaryItems) {
    if (item.isDeal === 1) {
      for (const part of parseJsonArray<DealPart>(item.dealPartsJson)) {
        partItemIds.add(part.itemId);
      }
    }
  }
  const partItems = partItemIds.size
    ? tx.select().from(menuItems).where(inArray(menuItems.id, [...partItemIds])).all()
    : [];
  const partMap = new Map<string, MenuItemRow>([
    ...primaryMap.entries(),
    ...partItems.map((m) => [m.id, m] as const),
  ]);

  const byStation = new Map<KdsStation, TicketItemPayload[]>();
  const pushItem = (station: KdsStation, item: TicketItemPayload) => {
    const list = byStation.get(station);
    if (list) list.push(item);
    else byStation.set(station, [item]);
  };

  for (const { line, deltaQty } of opts.deltas) {
    const catalog = line.menuItemId ? primaryMap.get(line.menuItemId) : undefined;
    const dealParts = catalog && catalog.isDeal === 1 ? parseJsonArray<DealPart>(catalog.dealPartsJson) : [];
    const noteText =
      opts.kind === "void_kot"
        ? opts.voidReason
          ? `CANCEL: ${opts.voidReason}`
          : "CANCEL"
        : line.note || undefined;

    if (dealParts.length > 0) {
      for (const part of dealParts) {
        const partDish = partMap.get(part.itemId);
        if (!partDish) continue;
        const partVariants = parseJsonArray<Variant>(partDish.variantsJson);
        const variantLabel = part.variantId
          ? partVariants.find((v) => v.id === part.variantId)?.label
          : undefined;
        pushItem(partDish.station, {
          qty: deltaQty * part.qty,
          name: partDish.name,
          station: partDish.station,
          detail: [variantLabel, line.name].filter(Boolean).join(" · "),
          note: noteText,
        });
      }
    } else {
      pushItem(line.station, {
        qty: deltaQty,
        name: line.name,
        station: line.station,
        detail: line.detail || undefined,
        note: noteText,
      });
    }
  }

  const now = Date.now();
  const sourceLabel = sourceLabelForOrder(opts.order);
  const created: KitchenTicketRow[] = [];

  for (const [station, items] of byStation.entries()) {
    const id = newId();
    tx.insert(kitchenTickets)
      .values({
        id,
        branchId: opts.order.branchId,
        orderId: opts.order.id,
        ticketNo: opts.ticketNo,
        kind: opts.kind,
        station,
        sourceLabel,
        serviceType: opts.order.serviceType,
        roundNo: opts.roundNo,
        status: "new",
        itemsJson: JSON.stringify(items),
        startedAt: now,
      })
      .run();

    created.push(tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, id)).get()!);
  }

  return created;
}

export function loadOrderDto(tx: PosDbOrTx, orderId: string): OrderDto {
  const row = tx.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!row) {
    throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
  }
  const lines = tx
    .select()
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .orderBy(asc(orderLines.createdAt))
    .all();
  const tickets = tx
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.orderId, orderId))
    .orderBy(asc(kitchenTickets.startedAt))
    .all();
  return toOrderDto(row, lines, tickets);
}

function persistRecalculatedTotals(tx: PosTx, order: OrderRow, settingsRow: SettingsRow): OrderRow {
  const lines = tx.select().from(orderLines).where(eq(orderLines.orderId, order.id)).all();
  const prelimSubtotal = lines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
  const prelimDiscount = Math.round((prelimSubtotal * order.discountPct) / 100);
  const afterDiscount = Math.max(0, prelimSubtotal - prelimDiscount);
  const zoneInfo =
    order.serviceType === "delivery" && order.deliveryZoneId
      ? resolveDeliveryFeeForZone(tx, order.branchId, order.deliveryZoneId, afterDiscount)
      : null;
  const totals = computeServerOrderTotals(
    lines,
    order.serviceType,
    order.discountPct,
    settingsRow,
    "cash",
    { zoneFee: zoneInfo ? zoneInfo.fee : null },
  );
  const isDeliveryType = order.serviceType === "delivery" || order.serviceType === "foodpanda";
  const nextCodExpected =
    order.status === "open" || order.status === "parked"
      ? isDeliveryType && order.payWhen === "after"
        ? totals.total
        : 0
      : order.codExpected;
  const now = Date.now();
  tx.update(orders)
    .set({
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      serviceCharge: totals.serviceCharge,
      packagingFee: totals.packagingFee,
      deliveryFee: totals.deliveryFee,
      taxBps: totals.taxBps,
      taxAmount: totals.taxAmount,
      roundOff: totals.roundOff,
      total: totals.total,
      codExpected: nextCodExpected,
      updatedAt: now,
    })
    .where(eq(orders.id, order.id))
    .run();
  return tx.select().from(orders).where(eq(orders.id, order.id)).get()!;
}

export function listOpenOrders(db: PosDb, branchId: string): OrderDto[] {
  const openRows = db
    .select()
    .from(orders)
    .where(and(eq(orders.branchId, branchId), inArray(orders.status, ["open", "parked"])))
    .orderBy(desc(orders.openedAt))
    .all();

  if (openRows.length === 0) return [];
  const orderIds = openRows.map((o) => o.id);

  const allLines = db
    .select()
    .from(orderLines)
    .where(inArray(orderLines.orderId, orderIds))
    .orderBy(asc(orderLines.createdAt))
    .all();
  const linesByOrder = new Map<string, OrderLineRow[]>();
  for (const l of allLines) {
    const list = linesByOrder.get(l.orderId);
    if (list) list.push(l);
    else linesByOrder.set(l.orderId, [l]);
  }

  const allTickets = db
    .select()
    .from(kitchenTickets)
    .where(inArray(kitchenTickets.orderId, orderIds))
    .orderBy(asc(kitchenTickets.startedAt))
    .all();
  const ticketsByOrder = new Map<string, KitchenTicketRow[]>();
  for (const t of allTickets) {
    const list = ticketsByOrder.get(t.orderId);
    if (list) list.push(t);
    else ticketsByOrder.set(t.orderId, [t]);
  }

  return openRows.map((o) =>
    toOrderDto(o, linesByOrder.get(o.id) ?? [], ticketsByOrder.get(o.id) ?? []),
  );
}

/**
 * Contract #1 (part 1): Creates an authoritative server-priced order inside an existing sync tx.
 * Designed to run inside `withIdempotency(db, ..., (tx) => createOrderTx(tx, ...))`.
 */
export function createOrderTx(
  tx: PosTx,
  opts: { auth: AuthContext; input: CreateOrderInput },
): {
  order: OrderDto;
  tickets: KitchenTicketDto[];
  printWarnings: string[];
  auto86MenuItemIds: string[];
} {
  const { auth, input } = opts;
  assertBranchOpen(tx, auth.branchId);
  const settingsRow = getSettingsRow(tx, auth.branchId);
  const resolvedLines = resolveOrderLines(tx, input.lines, settingsRow);
  assertStockAvailableForOrderLinesTx(tx, auth.branchId, resolvedLines);
  const now = Date.now();

  let tableId: string | null = null;
  let tableNo: string | null = null;
  const tableRef = input.tableId ?? input.tableNo;
  if (input.serviceType === "dine-in" && tableRef) {
    const table = findBranchTable(tx, auth.branchId, tableRef);
    if (!table) {
      throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${tableRef}" not found`);
    }
    if (table.activeOrderId) {
      throw new ApiError(
        409,
        "TABLE_ALREADY_OCCUPIED",
        `Table ${table.tableNo} already has an active open order`,
        { activeOrderId: table.activeOrderId },
      );
    }
    tableId = table.id;
    tableNo = table.tableNo;
  }

  let customerId: string | null = null;
  let customerName = input.customerName;
  let deliveryPhone = input.deliveryPhone;
  let deliveryAddress = input.deliveryAddress;

  if (input.customerId) {
    const customer = tx.select().from(customers).where(eq(customers.id, input.customerId)).get();
    if (!customer) {
      throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${input.customerId}" not found`);
    }
    customerId = customer.id;
    if (!customerName) customerName = customer.name;
    if (!deliveryPhone) deliveryPhone = customer.phone;
    if (!deliveryAddress) deliveryAddress = customer.address || customer.area;
  }

  const orderId = input.id ?? newId();
  if (input.id) {
    const existing = tx
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.id, input.id))
      .get();
    if (existing) {
      throw new ApiError(
        409,
        "ORDER_ALREADY_EXISTS",
        "This order has already been created",
      );
    }
  }
  const billNo = nextSequence(tx, `bill:${auth.branchId}`);
  const businessDate = getBusinessDate(now, settingsRow.dayClosesAt, "Asia/Karachi");
  const payWhen = input.payWhen ?? (input.serviceType === "dine-in" ? "after" : "before");
  const deliveryZoneId = input.serviceType === "delivery" ? (input.deliveryZoneId ?? null) : null;
  const prelimSubtotal = resolvedLines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
  const zoneInfo =
    input.serviceType === "delivery" && deliveryZoneId
      ? resolveDeliveryFeeForZone(tx, auth.branchId, deliveryZoneId, prelimSubtotal)
      : null;
  if (input.serviceType === "delivery" && deliveryZoneId && !zoneInfo) {
    throw new ApiError(404, "ZONE_NOT_FOUND", `Delivery zone "${deliveryZoneId}" not found or inactive`);
  }
  if (zoneInfo && zoneInfo.minOrder > 0 && prelimSubtotal < zoneInfo.minOrder) {
    throw new ApiError(
      400,
      "DELIVERY_MIN_ORDER",
      `Minimum order for ${zoneInfo.zoneName} is Rs ${zoneInfo.minOrder}`,
      { minOrder: zoneInfo.minOrder, subtotal: prelimSubtotal, zoneName: zoneInfo.zoneName },
    );
  }
  const totals = computeServerOrderTotals(
    resolvedLines,
    input.serviceType,
    0,
    settingsRow,
    "cash",
    { zoneFee: zoneInfo ? zoneInfo.fee : null },
  );
  const isDeliveryType = input.serviceType === "delivery" || input.serviceType === "foodpanda";
  const dispatchStatus = isDeliveryType ? "pending" : null;
  const codExpected = isDeliveryType && payWhen === "after" ? totals.total : 0;

  tx.insert(orders)
    .values({
      id: orderId,
      branchId: auth.branchId,
      billNo,
      serviceType: input.serviceType,
      payWhen,
      status: input.park ? "parked" : "open",
      tableId,
      tableNo,
      customerId,
      customerName,
      guests: input.guests,
      deliveryPhone,
      deliveryAddress,
      deliveryZoneId,
      dispatchStatus,
      codExpected,
      serverId: auth.member.id,
      cashierId: auth.member.id,
      subtotal: totals.subtotal,
      discountPct: 0,
      discountAmount: totals.discountAmount,
      serviceCharge: totals.serviceCharge,
      packagingFee: totals.packagingFee,
      deliveryFee: totals.deliveryFee,
      taxBps: totals.taxBps,
      taxAmount: totals.taxAmount,
      roundOff: totals.roundOff,
      total: totals.total,
      tipAmount: 0,
      prepaid: 0,
      businessDate,
      openedAt: now,
      updatedAt: now,
    })
    .run();

  const insertedLines: OrderLineRow[] = [];
  for (const line of resolvedLines) {
    const lineId = newId();
    tx.insert(orderLines)
      .values({
        id: lineId,
        orderId,
        menuItemId: line.menuItemId,
        variantId: line.variantId,
        name: line.name,
        detail: line.detail,
        addOnsJson: JSON.stringify(line.addOns),
        station: line.station,
        unitPrice: line.unitPrice,
        unitCost: line.unitCost,
        qty: line.qty,
        sentQty: input.sendNow ? line.qty : 0,
        voidedQty: 0,
        roundNo: 1,
        note: line.note,
        createdAt: now,
      })
      .run();
    insertedLines.push(tx.select().from(orderLines).where(eq(orderLines.id, lineId)).get()!);
  }

  const orderRow = tx.select().from(orders).where(eq(orders.id, orderId)).get()!;
  let tickets: KitchenTicketRow[] = [];
  let auto86MenuItemIds: string[] = [];
  if (input.sendNow) {
    tickets = insertStationTickets(tx, {
      order: orderRow,
      deltas: insertedLines.map((line) => ({ line, deltaQty: line.qty })),
      kind: "kot",
      roundNo: 1,
      ticketNo: `#${billNo}`,
    });

    // Contract #7: atomic recipe stock deduction when settings.deduct_on === "sent"
    const deductRes = deductStockForEvent(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      trigger: "sent",
      items: insertedLines.map((line) => ({ line, qty: line.qty, roundNo: 1 })),
    });
    auto86MenuItemIds = deductRes.auto86MenuItemIds;
  }

  if (tableId) {
    tx.update(diningTables)
      .set({
        status: "occupied",
        activeOrderId: orderId,
        guests: input.guests,
        seatedAt: now,
        assignedServerId: auth.member.id,
        updatedAt: now,
      })
      .where(eq(diningTables.id, tableId))
      .run();
  }

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "order_created",
    entityType: "order",
    entityId: orderId,
    amount: totals.total,
    summary: `Created order #${billNo} (${input.serviceType}${tableNo ? ` · ${tableNo}` : ""})`,
    meta: { billNo, sendNow: input.sendNow, lineCount: insertedLines.length, deliveryZoneId },
  });

  const order = loadOrderDto(tx, orderId);
  return {
    order,
    tickets: tickets.map((t) => toTicketDto(t, order.total)),
    printWarnings: [],
    auto86MenuItemIds,
  };
}

/**
 * Contract #1 (part 2): Incremental `send-round` inside an existing sync tx.
 * Only dispatches `delta = qty - sent_qty > 0`, never duplicating already-sent quantities.
 */
export function sendOrderRoundTx(
  tx: PosTx,
  opts: { auth: AuthContext; orderId: string; input: SendRoundInput },
): {
  order: OrderDto;
  tickets: KitchenTicketDto[];
  printWarnings: string[];
  auto86MenuItemIds: string[];
} {
  const { auth, orderId, input } = opts;
  assertBranchOpen(tx, auth.branchId);
  const order = tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
    .get();
  if (!order) {
    throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
  }
  if (order.status !== "open" && order.status !== "parked") {
    throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
  }

  const settingsRow = getSettingsRow(tx, auth.branchId);
  const now = Date.now();

  const existingTickets = tx
    .select({ roundNo: kitchenTickets.roundNo })
    .from(kitchenTickets)
    .where(and(eq(kitchenTickets.orderId, orderId), eq(kitchenTickets.kind, "kot")))
    .all();
  const nextRoundNo = existingTickets.reduce((max, t) => Math.max(max, t.roundNo), 0) + 1;

  // Validate increments + existing unsent deltas + newly added lines BEFORE modifying DB rows
  const preExistingLines = tx
    .select()
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .all();
  const preLineMap = new Map(preExistingLines.map((l) => [l.id, l]));
  const incByLineId = new Map<string, number>();

  for (const inc of input.lineIncrements ?? []) {
    if (!preLineMap.has(inc.lineId)) {
      throw new ApiError(404, "LINE_NOT_FOUND", `Order line "${inc.lineId}" not found`);
    }
    incByLineId.set(inc.lineId, (incByLineId.get(inc.lineId) ?? 0) + inc.addQty);
  }

  const resolvedNewLines =
    input.lines && input.lines.length > 0
      ? resolveOrderLines(tx, input.lines, settingsRow)
      : [];

  const stockCheckLines: Array<{
    menuItemId: string | null;
    variantId?: string | null;
    qty: number;
    name?: string;
  }> = [];

  for (const line of preExistingLines) {
    const unsentQty = Math.max(0, line.qty - line.sentQty);
    const addedQty = incByLineId.get(line.id) ?? 0;
    const totalDelta = unsentQty + addedQty;
    if (totalDelta > 0) {
      stockCheckLines.push({
        menuItemId: line.menuItemId,
        variantId: line.variantId,
        qty: totalDelta,
        name: line.name,
      });
    }
  }
  for (const line of resolvedNewLines) {
    stockCheckLines.push({
      menuItemId: line.menuItemId,
      variantId: line.variantId,
      qty: line.qty,
      name: line.name,
    });
  }
  assertStockAvailableForOrderLinesTx(tx, auth.branchId, stockCheckLines);

  // Apply explicit qty increments on existing lines first
  for (const [lineId, addQty] of incByLineId.entries()) {
    const line = preLineMap.get(lineId)!;
    tx.update(orderLines)
      .set({ qty: line.qty + addQty })
      .where(eq(orderLines.id, line.id))
      .run();
  }

  // Append newly added lines for this round
  for (const line of resolvedNewLines) {
    tx.insert(orderLines)
      .values({
        id: newId(),
        orderId,
        menuItemId: line.menuItemId,
        variantId: line.variantId,
        name: line.name,
        detail: line.detail,
        addOnsJson: JSON.stringify(line.addOns),
        station: line.station,
        unitPrice: line.unitPrice,
        unitCost: line.unitCost,
        qty: line.qty,
        sentQty: 0,
        voidedQty: 0,
        roundNo: nextRoundNo,
        note: line.note,
        createdAt: now,
      })
      .run();
  }

  const currentLines = tx
    .select()
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .orderBy(asc(orderLines.createdAt))
    .all();

  const deltas: Array<{ line: OrderLineRow; deltaQty: number }> = [];
  for (const line of currentLines) {
    const deltaQty = line.qty - line.sentQty;
    if (deltaQty > 0) {
      deltas.push({ line, deltaQty });
      tx.update(orderLines)
        .set({ sentQty: line.qty, roundNo: nextRoundNo })
        .where(eq(orderLines.id, line.id))
        .run();
    }
  }

  let tickets: KitchenTicketRow[] = [];
  let auto86MenuItemIds: string[] = [];
  if (deltas.length > 0) {
    const ticketNo = nextRoundNo === 1 ? `#${order.billNo}` : `#${order.billNo}-${nextRoundNo}`;
    tickets = insertStationTickets(tx, {
      order,
      deltas,
      kind: "kot",
      roundNo: nextRoundNo,
      ticketNo,
    });

    // Contract #7: atomic recipe stock deduction for added round delta when deduct_on === "sent"
    const deductRes = deductStockForEvent(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      trigger: "sent",
      items: deltas.map((d) => ({ line: d.line, qty: d.deltaQty, roundNo: nextRoundNo })),
    });
    auto86MenuItemIds = deductRes.auto86MenuItemIds;

    if (order.status === "parked") {
      tx.update(orders).set({ status: "open", updatedAt: now }).where(eq(orders.id, orderId)).run();
    }
    if (order.tableId) {
      tx.update(diningTables)
        .set({ status: "occupied", activeOrderId: orderId, updatedAt: now })
        .where(eq(diningTables.id, order.tableId))
        .run();
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "order_round_sent",
      entityType: "order",
      entityId: orderId,
      summary: `Sent round ${nextRoundNo} for order #${order.billNo} (${deltas.reduce((a, d) => a + d.deltaQty, 0)} items)`,
      meta: { roundNo: nextRoundNo, ticketCount: tickets.length },
    });
  }

  const refreshed = persistRecalculatedTotals(tx, order, settingsRow);
  return {
    order: loadOrderDto(tx, orderId),
    tickets: tickets.map((t) => toTicketDto(t, refreshed.total)),
    printWarnings: [],
    auto86MenuItemIds,
  };
}

export function updateOpenOrder(
  db: PosDb,
  opts: { auth: AuthContext; orderId: string; input: UpdateOrderInput },
): {
  order: OrderDto;
  ticketsUpdated: Array<{ id: string; station: KdsStation }>;
  affectedTableIds: string[];
} {
  return db.transaction((tx) => {
    const { auth, orderId, input } = opts;
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
      .get();
    if (!order) {
      throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
    }
    if (order.status !== "open" && order.status !== "parked") {
      throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
    }

    const settingsRow = getSettingsRow(tx, auth.branchId);
    const now = Date.now();
    const nextServiceType = input.serviceType ?? order.serviceType;
    const nextPayWhen = input.payWhen ?? order.payWhen;
    const nextGuests = input.guests ?? order.guests;

    let nextCustomerId = order.customerId;
    let nextCustomerName = input.customerName ?? order.customerName;
    let nextDeliveryPhone = input.deliveryPhone ?? order.deliveryPhone;
    let nextDeliveryAddress = input.deliveryAddress ?? order.deliveryAddress;

    if (input.customerId !== undefined) {
      if (input.customerId === null) {
        nextCustomerId = null;
      } else {
        const customer = tx
          .select()
          .from(customers)
          .where(and(eq(customers.id, input.customerId), eq(customers.homeBranchId, auth.branchId)))
          .get();
        if (!customer) {
          throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${input.customerId}" not found`);
        }
        nextCustomerId = customer.id;
        if (input.customerName === undefined) nextCustomerName = customer.name;
        if (input.deliveryPhone === undefined) nextDeliveryPhone = customer.phone;
        if (input.deliveryAddress === undefined) {
          nextDeliveryAddress = customer.address || customer.area;
        }
      }
    }

    const affectedTableIds = new Set<string>();
    let nextTableId = order.tableId;
    let nextTableNo = order.tableNo;

    if (nextServiceType !== "dine-in") {
      if (order.tableId) {
        affectedTableIds.add(order.tableId);
        tx.update(diningTables)
          .set({
            status: "available",
            activeOrderId: null,
            guests: null,
            seatedAt: null,
            assignedServerId: null,
            updatedAt: now,
          })
          .where(and(eq(diningTables.id, order.tableId), eq(diningTables.activeOrderId, orderId)))
          .run();
      }
      nextTableId = null;
      nextTableNo = null;
    } else if (input.tableId !== undefined || input.tableNo !== undefined) {
      const ref = input.tableId !== undefined ? input.tableId : input.tableNo;
      if (!ref) {
        if (order.tableId) {
          affectedTableIds.add(order.tableId);
          tx.update(diningTables)
            .set({
              status: "available",
              activeOrderId: null,
              guests: null,
              seatedAt: null,
              assignedServerId: null,
              updatedAt: now,
            })
            .where(and(eq(diningTables.id, order.tableId), eq(diningTables.activeOrderId, orderId)))
            .run();
        }
        nextTableId = null;
        nextTableNo = null;
      } else {
        const targetTable = findBranchTable(tx, auth.branchId, ref);
        if (!targetTable) {
          throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${ref}" not found`);
        }
        if (targetTable.activeOrderId && targetTable.activeOrderId !== orderId) {
          throw new ApiError(
            409,
            "TABLE_ALREADY_OCCUPIED",
            `Table ${targetTable.tableNo} already has an active open order`,
            { activeOrderId: targetTable.activeOrderId },
          );
        }
        if (order.tableId && order.tableId !== targetTable.id) {
          affectedTableIds.add(order.tableId);
          tx.update(diningTables)
            .set({
              status: "available",
              activeOrderId: null,
              guests: null,
              seatedAt: null,
              assignedServerId: null,
              updatedAt: now,
            })
            .where(and(eq(diningTables.id, order.tableId), eq(diningTables.activeOrderId, orderId)))
            .run();
        }
        nextTableId = targetTable.id;
        nextTableNo = targetTable.tableNo;
        affectedTableIds.add(targetTable.id);
        tx.update(diningTables)
          .set({
            status: "occupied",
            activeOrderId: orderId,
            guests: nextGuests,
            seatedAt: targetTable.seatedAt ?? now,
            assignedServerId: targetTable.assignedServerId ?? auth.member.id,
            updatedAt: now,
          })
          .where(eq(diningTables.id, targetTable.id))
          .run();
      }
    } else if (nextTableId && input.guests !== undefined && input.guests !== order.guests) {
      affectedTableIds.add(nextTableId);
      tx.update(diningTables)
        .set({ guests: nextGuests, updatedAt: now })
        .where(eq(diningTables.id, nextTableId))
        .run();
    }

    if (input.lineNotes && input.lineNotes.length > 0) {
      for (const ln of input.lineNotes) {
        const line = tx
          .select({ id: orderLines.id })
          .from(orderLines)
          .where(and(eq(orderLines.id, ln.lineId), eq(orderLines.orderId, orderId)))
          .get();
        if (!line) {
          throw new ApiError(404, "LINE_NOT_FOUND", `Order line "${ln.lineId}" not found`);
        }
        tx.update(orderLines).set({ note: ln.note }).where(eq(orderLines.id, line.id)).run();
      }
    }

    let nextDeliveryZoneId =
      nextServiceType === "delivery"
        ? input.deliveryZoneId !== undefined
          ? input.deliveryZoneId
          : order.deliveryZoneId
        : null;

    if (nextServiceType === "delivery" && nextDeliveryZoneId) {
      const currentLines = tx
        .select({ unitPrice: orderLines.unitPrice, qty: orderLines.qty })
        .from(orderLines)
        .where(eq(orderLines.orderId, orderId))
        .all();
      const prelimSubtotal = currentLines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
      const prelimDiscount = Math.round((prelimSubtotal * order.discountPct) / 100);
      const afterDiscount = Math.max(0, prelimSubtotal - prelimDiscount);
      const zoneInfo = resolveDeliveryFeeForZone(
        tx,
        auth.branchId,
        nextDeliveryZoneId,
        afterDiscount,
      );
      if (!zoneInfo) {
        if (input.deliveryZoneId !== undefined) {
          throw new ApiError(
            404,
            "ZONE_NOT_FOUND",
            `Delivery zone "${nextDeliveryZoneId}" not found or inactive`,
          );
        }
        nextDeliveryZoneId = null;
      } else if (
        input.deliveryZoneId !== undefined &&
        zoneInfo.minOrder > 0 &&
        prelimSubtotal > 0 &&
        afterDiscount < zoneInfo.minOrder
      ) {
        throw new ApiError(
          400,
          "DELIVERY_MIN_ORDER",
          `Minimum order for ${zoneInfo.zoneName} is Rs ${zoneInfo.minOrder}`,
          { minOrder: zoneInfo.minOrder, subtotal: afterDiscount, zoneName: zoneInfo.zoneName },
        );
      }
    }

    const isDeliveryType = nextServiceType === "delivery" || nextServiceType === "foodpanda";
    const nextDispatchStatus = isDeliveryType ? (order.dispatchStatus ?? "pending") : null;

    tx.update(orders)
      .set({
        serviceType: nextServiceType,
        payWhen: nextPayWhen,
        tableId: nextTableId,
        tableNo: nextTableNo,
        guests: nextGuests,
        customerId: nextCustomerId,
        customerName: nextCustomerName,
        deliveryPhone: nextDeliveryPhone,
        deliveryAddress: nextDeliveryAddress,
        deliveryZoneId: nextDeliveryZoneId,
        dispatchStatus: nextDispatchStatus,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .run();

    const updatedRow = tx.select().from(orders).where(eq(orders.id, orderId)).get()!;
    persistRecalculatedTotals(tx, updatedRow, settingsRow);

    const nextSourceLabel = sourceLabelForOrder(updatedRow);
    const linkedTickets = tx
      .select({ id: kitchenTickets.id, station: kitchenTickets.station })
      .from(kitchenTickets)
      .where(eq(kitchenTickets.orderId, orderId))
      .all();

    if (linkedTickets.length > 0) {
      tx.update(kitchenTickets)
        .set({ sourceLabel: nextSourceLabel, serviceType: nextServiceType })
        .where(eq(kitchenTickets.orderId, orderId))
        .run();
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "order_updated",
      entityType: "order",
      entityId: orderId,
      summary: `Updated order #${order.billNo} (${nextSourceLabel})`,
      meta: { changedFields: Object.keys(input), deliveryZoneId: nextDeliveryZoneId },
    });

    return {
      order: loadOrderDto(tx, orderId),
      ticketsUpdated: linkedTickets,
      affectedTableIds: [...affectedTableIds],
    };
  });
}

export function applyOrderDiscount(
  db: PosDb,
  opts: {
    auth: AuthContext;
    orderId: string;
    input: OrderDiscountInput;
    approvalToken: string | null;
  },
): OrderDto {
  return db.transaction((tx) => {
    const { auth, orderId, input } = opts;
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
      .get();
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
    if (order.status !== "open" && order.status !== "parked") {
      throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
    }

    const settingsRow = getSettingsRow(tx, auth.branchId);
    const security = parseJsonObject(settingsRow.securityConfigJson);
    const maxCap =
      typeof security.maxCashierDiscountPct === "number" ? security.maxCashierDiscountPct : 20;

    let approvedById: string | null = null;
    const needsApproval =
      input.discountPct > 0 &&
      auth.member.role !== "manager" &&
      (!auth.perms.has("discounts") || input.discountPct > maxCap);

    if (needsApproval || opts.approvalToken) {
      const consumed = consumeApprovalToken(tx, {
        token: opts.approvalToken,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        action: "discount",
        entityId: orderId,
        params: { discountPct: input.discountPct },
      });
      approvedById = consumed.approvedById;
    }

    tx.update(orders)
      .set({ discountPct: input.discountPct, updatedAt: Date.now() })
      .where(eq(orders.id, orderId))
      .run();

    const updatedOrder = tx.select().from(orders).where(eq(orders.id, orderId)).get()!;
    persistRecalculatedTotals(tx, updatedOrder, settingsRow);

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      approvedById,
      kind: "order_discount",
      entityType: "order",
      entityId: orderId,
      reason: input.reason ?? null,
      summary: `Applied ${input.discountPct}% discount to order #${order.billNo}`,
      meta: { discountPct: input.discountPct },
    });

    return loadOrderDto(tx, orderId);
  });
}

/**
 * Contract #2 (part 1): Reduce or void an open order line.
 * - Unsent reduction (`newQty >= sentQty`): requires only `orders` perm, zero Void KOT.
 * - Already-sent reduction (`newQty < sentQty`): requires `voids` perm OR scoped `X-Approval-Token`
 *   (`action: "void"`), inserts `kind: "void_kot"`, writes `audit_logs`, never auto-restores stock.
 */
export function updateOrderLineQty(
  db: PosDb,
  opts: {
    auth: AuthContext;
    orderId: string;
    lineId: string;
    input: UpdateOrderLineInput;
    approvalToken: string | null;
  },
): { order: OrderDto; voidTickets: KitchenTicketDto[] } {
  return db.transaction((tx) => {
    const { auth, orderId, lineId, input } = opts;
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
      .get();
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
    if (order.status !== "open" && order.status !== "parked") {
      throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
    }

    const line = tx
      .select()
      .from(orderLines)
      .where(and(eq(orderLines.id, lineId), eq(orderLines.orderId, orderId)))
      .get();
    if (!line) throw new ApiError(404, "LINE_NOT_FOUND", `Order line "${lineId}" not found`);

    const settingsRow = getSettingsRow(tx, auth.branchId);
    const voidDelta = Math.max(0, line.sentQty - input.qty);
    let voidTickets: KitchenTicketRow[] = [];
    let approvedById: string | null = null;

    if (voidDelta > 0) {
      const needsApproval = !auth.perms.has("voids");
      if (needsApproval || opts.approvalToken) {
        const consumed = consumeApprovalToken(tx, {
          token: opts.approvalToken,
          branchId: auth.branchId,
          requestedById: auth.member.id,
          action: "void",
          entityId: orderId,
          amount: voidDelta * line.unitPrice,
          params: { lineId, voidQty: voidDelta },
        });
        approvedById = consumed.approvedById;
      }

      const existingVoids = tx
        .select({ id: kitchenTickets.id })
        .from(kitchenTickets)
        .where(and(eq(kitchenTickets.orderId, orderId), eq(kitchenTickets.kind, "void_kot")))
        .all();

      voidTickets = insertStationTickets(tx, {
        order,
        deltas: [{ line, deltaQty: voidDelta }],
        kind: "void_kot",
        roundNo: line.roundNo,
        ticketNo: `#${order.billNo}-x${existingVoids.length + 1}`,
        voidReason: input.reason ?? "Voided on order",
      });

      tx.update(orderLines)
        .set({
          qty: input.qty,
          sentQty: input.qty,
          voidedQty: line.voidedQty + voidDelta,
          voidReason: input.reason ?? line.voidReason ?? "Voided on order",
        })
        .where(eq(orderLines.id, line.id))
        .run();

      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        approvedById,
        kind: "order_line_voided",
        entityType: "order_line",
        entityId: line.id,
        amount: voidDelta * line.unitPrice,
        reason: input.reason ?? "Voided on order",
        summary: `Voided ${voidDelta}x ${line.name} on order #${order.billNo}`,
        meta: { orderId, lineId, voidDelta, newQty: input.qty },
      });
    } else if (input.qty === 0 && line.sentQty === 0) {
      // Unsent line dropped completely
      tx.delete(orderLines).where(eq(orderLines.id, line.id)).run();
    } else {
      // Unsent qty change only -> no Void KOT
      tx.update(orderLines).set({ qty: input.qty }).where(eq(orderLines.id, line.id)).run();
    }

    const refreshed = persistRecalculatedTotals(tx, order, settingsRow);
    return {
      order: loadOrderDto(tx, orderId),
      voidTickets: voidTickets.map((t) => toTicketDto(t, refreshed.total)),
    };
  });
}

/**
 * Contract #2 (part 2): Whole-order cancellation (`POST /api/orders/[id]/cancel`).
 * Cancelling an order with `sent_qty > 0` requires `voids` perm OR scoped `X-Approval-Token`
 * (`action: "cancel_order"`), emits `void_kot`, writes `audit_logs`, and frees the table + merged tables.
 */
export function cancelWholeOrder(
  db: PosDb,
  opts: {
    auth: AuthContext;
    orderId: string;
    input: CancelOrderInput;
    approvalToken: string | null;
  },
): { order: OrderDto; voidTickets: KitchenTicketDto[] } {
  return db.transaction((tx) => {
    const { auth, orderId, input } = opts;
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
      .get();
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
    if (order.status !== "open" && order.status !== "parked") {
      throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
    }

    const lines = tx
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId))
      .orderBy(asc(orderLines.createdAt))
      .all();

    const sentDeltas = lines
      .filter((l) => l.sentQty > 0)
      .map((line) => ({ line, deltaQty: line.sentQty }));
    const hasSent = sentDeltas.length > 0;

    let approvedById: string | null = null;
    if (hasSent) {
      const needsApproval = !auth.perms.has("voids");
      if (needsApproval || opts.approvalToken) {
        const consumed = consumeApprovalToken(tx, {
          token: opts.approvalToken,
          branchId: auth.branchId,
          requestedById: auth.member.id,
          action: "cancel_order",
          entityId: orderId,
          amount: order.total,
          params: { reason: input.reason },
        });
        approvedById = consumed.approvedById;
      }
    }

    const now = Date.now();
    let voidTickets: KitchenTicketRow[] = [];

    if (hasSent) {
      const existingVoids = tx
        .select({ id: kitchenTickets.id })
        .from(kitchenTickets)
        .where(and(eq(kitchenTickets.orderId, orderId), eq(kitchenTickets.kind, "void_kot")))
        .all();

      voidTickets = insertStationTickets(tx, {
        order,
        deltas: sentDeltas,
        kind: "void_kot",
        roundNo: Math.max(1, ...lines.map((l) => l.roundNo)),
        ticketNo: `#${order.billNo}-x${existingVoids.length + 1}`,
        voidReason: input.reason,
      });

      for (const { line, deltaQty } of sentDeltas) {
        tx.update(orderLines)
          .set({
            qty: 0,
            sentQty: 0,
            voidedQty: line.voidedQty + deltaQty,
            voidReason: input.reason,
          })
          .where(eq(orderLines.id, line.id))
          .run();
      }
    }

    tx.update(orders)
      .set({
        status: "cancelled",
        voidReason: input.reason,
        voidedById: approvedById ?? auth.member.id,
        closedAt: now,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .run();

    // Free table and any tables merged into it
    if (order.tableId) {
      const nextTableStatus = hasSent ? "cleaning" : "available";
      tx.update(diningTables)
        .set({
          status: nextTableStatus,
          activeOrderId: null,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.id, order.tableId))
        .run();

      tx.update(diningTables)
        .set({
          status: nextTableStatus,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.mergedIntoTableId, order.tableId))
        .run();
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      approvedById,
      kind: "order_cancelled",
      entityType: "order",
      entityId: orderId,
      amount: order.total,
      reason: input.reason,
      summary: `Cancelled order #${order.billNo}${hasSent ? " (Void KOT sent)" : ""}`,
      meta: { billNo: order.billNo, hadSentItems: hasSent },
    });

    return {
      order: loadOrderDto(tx, orderId),
      voidTickets: voidTickets.map((t) => toTicketDto(t, order.total)),
    };
  });
}

export function setOrderParked(
  db: PosDb,
  opts: { auth: AuthContext; orderId: string; parked: boolean },
): OrderDto {
  return db.transaction((tx) => {
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, opts.orderId), eq(orders.branchId, opts.auth.branchId)))
      .get();
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${opts.orderId}" not found`);
    if (order.status !== "open" && order.status !== "parked") {
      throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
    }

    const nextStatus = opts.parked ? "parked" : "open";
    tx.update(orders)
      .set({ status: nextStatus, updatedAt: Date.now() })
      .where(eq(orders.id, order.id))
      .run();

    writeAuditLog(tx, {
      branchId: opts.auth.branchId,
      actorId: opts.auth.member.id,
      kind: opts.parked ? "order_parked" : "order_resumed",
      entityType: "order",
      entityId: order.id,
      summary: `${opts.parked ? "Parked" : "Resumed"} order #${order.billNo}`,
    });

    return loadOrderDto(tx, order.id);
  });
}

export interface OrderPaymentDto {
  id: string;
  orderId: string;
  branchId: string;
  shiftId: string;
  method: OrderPaymentMethod;
  voucherCode: string | null;
  amount: number;
  tendered: number | null;
  referenceNo: string;
  createdAt: number;
}

export function toOrderPaymentDto(row: OrderPaymentRow): OrderPaymentDto {
  return {
    id: row.id,
    orderId: row.orderId,
    branchId: row.branchId,
    shiftId: row.shiftId,
    method: row.method,
    voucherCode: row.voucherCode,
    amount: row.amount,
    tendered: row.tendered,
    referenceNo: row.referenceNo,
    createdAt: row.createdAt,
  };
}

export interface PromoValidationDto {
  code: string;
  discountPct: number;
  maxDiscount: number | null;
  minOrder: number;
  estimatedDiscount: number | null;
}

export interface VoucherValidationDto {
  code: string;
  initialValue: number;
  remainingValue: number;
}

function resolveValidPromo(
  tx: PosDbOrTx,
  branchId: string,
  rawCode: string,
  subtotal?: number,
): PromoCodeRow {
  const code = rawCode.trim().toUpperCase();
  const row = tx
    .select()
    .from(promoCodes)
    .where(and(eq(promoCodes.code, code), eq(promoCodes.branchId, branchId)))
    .get();
  if (!row || row.active !== 1) {
    throw new ApiError(400, "PROMO_INVALID", `Promo code "${code}" is not valid or inactive`);
  }
  if (row.expiresAt !== null && row.expiresAt <= Date.now()) {
    throw new ApiError(400, "PROMO_EXPIRED", `Promo code "${code}" has expired`);
  }
  if (subtotal !== undefined && subtotal < row.minOrder) {
    throw new ApiError(
      400,
      "PROMO_MIN_ORDER",
      `Promo code "${code}" requires a minimum order of Rs ${row.minOrder}`,
      { minOrder: row.minOrder, subtotal },
    );
  }
  return row;
}

function resolveValidVoucher(tx: PosDbOrTx, branchId: string, rawCode: string): GiftVoucherRow {
  const code = rawCode.trim().toUpperCase();
  const row = tx
    .select()
    .from(giftVouchers)
    .where(and(eq(giftVouchers.code, code), eq(giftVouchers.branchId, branchId)))
    .get();
  if (!row || row.active !== 1) {
    throw new ApiError(400, "VOUCHER_INVALID", `Gift voucher "${code}" is not valid or inactive`);
  }
  if (row.expiresAt !== null && row.expiresAt <= Date.now()) {
    throw new ApiError(400, "VOUCHER_EXPIRED", `Gift voucher "${code}" has expired`);
  }
  if (row.remainingValue <= 0) {
    throw new ApiError(409, "VOUCHER_DEPLETED", `Gift voucher "${code}" has no remaining balance`);
  }
  return row;
}

export function validatePromoCode(
  db: PosDb,
  branchId: string,
  rawCode: string,
  subtotal?: number,
): PromoValidationDto {
  const row = resolveValidPromo(db, branchId, rawCode, subtotal);
  let estimatedDiscount: number | null = null;
  if (subtotal !== undefined) {
    const raw = Math.round((subtotal * row.discountPct) / 100);
    estimatedDiscount = row.maxDiscount != null ? Math.min(raw, Math.max(0, row.maxDiscount)) : raw;
  }
  return {
    code: row.code,
    discountPct: row.discountPct,
    maxDiscount: row.maxDiscount,
    minOrder: row.minOrder,
    estimatedDiscount,
  };
}

export function validateGiftVoucher(
  db: PosDb,
  branchId: string,
  rawCode: string,
): VoucherValidationDto {
  const row = resolveValidVoucher(db, branchId, rawCode);
  return {
    code: row.code,
    initialValue: row.initialValue,
    remainingValue: row.remainingValue,
  };
}

/**
 * Contract #3: Atomically settles and closes an open/parked order inside an existing sync tx.
 * Designed to run inside `withIdempotency(db, ..., (tx) => payAndCloseOrderTx(tx, ...))`.
 */
export function payAndCloseOrderTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    orderId: string;
    input: PayOrderInput;
    approvalToken: string | null;
  },
): {
  order: OrderDto;
  payments: OrderPaymentDto[];
  printWarnings: string[];
  auto86MenuItemIds: string[];
} {
  const { auth, orderId, input } = opts;

  const order = tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
    .get();
  if (!order) {
    throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
  }
  if (order.status !== "open" && order.status !== "parked") {
    throw new ApiError(409, "ORDER_NOT_OPEN", `Order #${order.billNo} is already ${order.status}`);
  }

  // 1. Require active open shift for ALL settlements (`409 SHIFT_REQUIRED`)
  const shift = requireOpenShift(tx, auth.branchId);
  const settingsRow = getSettingsRow(tx, auth.branchId);
  const lines = tx
    .select()
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .orderBy(asc(orderLines.createdAt))
    .all();

  const activeSubtotal = lines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
  if (lines.every((l) => l.qty <= 0) || activeSubtotal <= 0) {
    throw new ApiError(409, "EMPTY_ORDER", `Order #${order.billNo} has no billable items`);
  }

  // 2. Promo code (discount, never payment) or manual discountPct approval
  let discountPct = order.discountPct;
  let maxDiscount: number | null = null;
  let promoCode: string | null = order.promoCode;
  let approvedById: string | null = null;

  if (input.promoCode) {
    const promo = resolveValidPromo(tx, auth.branchId, input.promoCode, activeSubtotal);
    discountPct = promo.discountPct;
    maxDiscount = promo.maxDiscount;
    promoCode = promo.code;
  } else if (input.discountPct !== undefined && input.discountPct !== order.discountPct) {
    const security = parseJsonObject(settingsRow.securityConfigJson);
    const maxCap =
      typeof security.maxCashierDiscountPct === "number" ? security.maxCashierDiscountPct : 20;
    const needsApproval =
      input.discountPct > 0 &&
      auth.member.role !== "manager" &&
      (!auth.perms.has("discounts") || input.discountPct > maxCap);

    if (needsApproval || opts.approvalToken) {
      const consumed = consumeApprovalToken(tx, {
        token: opts.approvalToken,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        action: "discount",
        entityId: orderId,
        params: { discountPct: input.discountPct },
      });
      approvedById = consumed.approvedById;
    }
    discountPct = input.discountPct;
    promoCode = null;
  }

  // 3. Exact UI tax freeze (`Card`/`JazzCash`/`Easypaisa` -> card tax; others -> cash tax)
  const splitLegs = input.payments?.length ? input.payments : null;
  const payKind = splitLegs
    ? splitLegs.every((l) => payKindForMethod(l.method) !== "cash")
      ? payKindForMethod(splitLegs[0]!.method)
      : "cash"
    : payKindForMethod(input.method!);
  const prelimRawDiscount = Math.round((activeSubtotal * discountPct) / 100);
  const prelimDiscount =
    maxDiscount != null ? Math.min(prelimRawDiscount, Math.max(0, maxDiscount)) : prelimRawDiscount;
  const afterDiscount = Math.max(0, activeSubtotal - prelimDiscount);
  const zoneInfo =
    order.serviceType === "delivery" && order.deliveryZoneId
      ? resolveDeliveryFeeForZone(tx, auth.branchId, order.deliveryZoneId, afterDiscount)
      : null;
  const totals = computeServerOrderTotals(
    lines,
    order.serviceType,
    discountPct,
    settingsRow,
    payKind,
    { maxDiscount, zoneFee: zoneInfo ? zoneInfo.fee : null },
  );

  const now = Date.now();
  const insertedPayments: OrderPaymentRow[] = [];

  // 4. Resolve linked customer on ALL payment methods + apply loyalty earn/redeem
  let resolvedCustomerId = input.customerId ?? order.customerId;
  let resolvedCustomerName = order.customerName;
  let linkedCustomer: typeof customers.$inferSelect | undefined;
  if (resolvedCustomerId) {
    linkedCustomer = tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, resolvedCustomerId), eq(customers.homeBranchId, auth.branchId)))
      .get();
    if (!linkedCustomer) {
      throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${resolvedCustomerId}" not found`);
    }
    resolvedCustomerId = linkedCustomer.id;
    if (!resolvedCustomerName) resolvedCustomerName = linkedCustomer.name;
  }

  const requestedRedeemPoints = input.redeemPoints ?? 0;
  if (requestedRedeemPoints > 0 && !linkedCustomer) {
    throw new ApiError(
      400,
      "CUSTOMER_REQUIRED",
      "Attach a customer before redeeming loyalty points",
    );
  }

  let loyaltyPointsRedeemed = 0;
  let loyaltyDiscountAmount = 0;
  let loyaltyPointsEarned = 0;
  if (linkedCustomer) {
    const loyaltyRes = applyLoyaltyForPaidOrderTx(tx, {
      auth,
      customerId: linkedCustomer.id,
      orderId,
      subtotal: activeSubtotal,
      redeemPoints: requestedRedeemPoints,
    });
    loyaltyPointsRedeemed = loyaltyRes.pointsRedeemed;
    loyaltyDiscountAmount = Math.min(loyaltyRes.discountAmount, totals.total);
    loyaltyPointsEarned = loyaltyRes.pointsEarned;
  }

  // 5. Apply unapplied reservation deposit credit (if any) and mark deposit applied
  const depositCredit = getReservationDepositCreditForOrder(tx, auth.branchId, orderId);
  const remainingAfterLoyalty = Math.max(0, totals.total - loyaltyDiscountAmount);
  const depositCreditAmount = depositCredit
    ? Math.min(depositCredit.amount, remainingAfterLoyalty)
    : 0;
  if (depositCredit && depositCreditAmount > 0) {
    tx.update(reservations)
      .set({ depositAppliedOrderId: orderId, updatedAt: now })
      .where(eq(reservations.id, depositCredit.reservationId))
      .run();
  }

  // 6. Optional gift voucher redemption (recorded as separate `GiftVoucher` payment row)
  let voucherUsed = 0;
  const remainingAfterDeposit = Math.max(0, remainingAfterLoyalty - depositCreditAmount);
  if (input.voucherCode && remainingAfterDeposit > 0) {
    const voucher = resolveValidVoucher(tx, auth.branchId, input.voucherCode);
    voucherUsed = Math.min(voucher.remainingValue, remainingAfterDeposit);
    if (voucherUsed > 0) {
      tx.update(giftVouchers)
        .set({ remainingValue: voucher.remainingValue - voucherUsed })
        .where(eq(giftVouchers.code, voucher.code))
        .run();

      const voucherPayId = newId();
      tx.insert(orderPayments)
        .values({
          id: voucherPayId,
          orderId,
          branchId: auth.branchId,
          shiftId: shift.id,
          method: "GiftVoucher",
          voucherCode: voucher.code,
          amount: voucherUsed,
          tendered: null,
          referenceNo: voucher.code,
          createdAt: now,
        })
        .run();
      insertedPayments.push(
        tx.select().from(orderPayments).where(eq(orderPayments.id, voucherPayId)).get()!,
      );
    }
  }

  // 7. Residual payment (`due = total - loyaltyDiscount - depositCredit - voucherUsed + tipAmount`)
  const tipAmount = input.tipAmount ?? 0;
  const due = Math.max(0, remainingAfterDeposit - voucherUsed) + tipAmount;

  if (due > 0) {
    if (splitLegs) {
      const splitSum = splitLegs.reduce((acc, l) => acc + l.amount, 0);
      if (splitSum !== due) {
        throw new ApiError(
          400,
          "PAYMENT_TOTAL_MISMATCH",
          `Split payments total Rs ${splitSum} does not match amount due Rs ${due}`,
          { splitSum, due },
        );
      }

      const accountLegs = splitLegs.filter((l) => l.method === "Account");
      if (accountLegs.length > 0) {
        if (!linkedCustomer) {
          throw new ApiError(
            400,
            "CUSTOMER_REQUIRED",
            "Select a credit customer before settling an order on account",
          );
        }
        const pendingAccountCharge = accountLegs.reduce((acc, l) => acc + l.amount, 0);
        if (
          linkedCustomer.creditLimit <= 0 ||
          linkedCustomer.creditBalance + pendingAccountCharge > linkedCustomer.creditLimit
        ) {
          throw new ApiError(
            409,
            "CREDIT_LIMIT_EXCEEDED",
            `${linkedCustomer.name} exceeds credit limit (balance Rs ${linkedCustomer.creditBalance} + due Rs ${pendingAccountCharge} > limit Rs ${linkedCustomer.creditLimit})`,
            {
              customerId: linkedCustomer.id,
              creditBalance: linkedCustomer.creditBalance,
              creditLimit: linkedCustomer.creditLimit,
              due: pendingAccountCharge,
            },
          );
        }
        tx.update(customers)
          .set({ creditBalance: linkedCustomer.creditBalance + pendingAccountCharge, updatedAt: now })
          .where(eq(customers.id, linkedCustomer.id))
          .run();
      }

      for (const leg of splitLegs) {
        if (leg.method === "Cash" && leg.tendered !== undefined && leg.tendered < leg.amount) {
          throw new ApiError(
            400,
            "INSUFFICIENT_TENDER",
            `Cash tendered (Rs ${leg.tendered}) is less than amount due (Rs ${leg.amount})`,
            { tendered: leg.tendered, due: leg.amount },
          );
        }
        const payId = newId();
        tx.insert(orderPayments)
          .values({
            id: payId,
            orderId,
            branchId: auth.branchId,
            shiftId: shift.id,
            method: leg.method,
            voucherCode: null,
            amount: leg.amount,
            tendered: leg.method === "Cash" ? (leg.tendered ?? leg.amount) : null,
            referenceNo: leg.referenceNo ?? "",
            createdAt: now,
          })
          .run();
        insertedPayments.push(
          tx.select().from(orderPayments).where(eq(orderPayments.id, payId)).get()!,
        );
      }
    } else if (input.method) {
      if (input.method === "Cash" && input.tendered !== undefined && input.tendered < due) {
        throw new ApiError(
          400,
          "INSUFFICIENT_TENDER",
          `Cash tendered (Rs ${input.tendered}) is less than amount due (Rs ${due})`,
          { tendered: input.tendered, due },
        );
      }

      if (input.method === "Account") {
        if (!linkedCustomer) {
          throw new ApiError(
            400,
            "CUSTOMER_REQUIRED",
            "Select a credit customer before settling an order on account",
          );
        }
        if (
          linkedCustomer.creditLimit <= 0 ||
          linkedCustomer.creditBalance + due > linkedCustomer.creditLimit
        ) {
          throw new ApiError(
            409,
            "CREDIT_LIMIT_EXCEEDED",
            `${linkedCustomer.name} exceeds credit limit (balance Rs ${linkedCustomer.creditBalance} + due Rs ${due} > limit Rs ${linkedCustomer.creditLimit})`,
            {
              customerId: linkedCustomer.id,
              creditBalance: linkedCustomer.creditBalance,
              creditLimit: linkedCustomer.creditLimit,
              due,
            },
          );
        }

        tx.update(customers)
          .set({ creditBalance: linkedCustomer.creditBalance + due, updatedAt: now })
          .where(eq(customers.id, linkedCustomer.id))
          .run();
      }

      const payId = newId();
      tx.insert(orderPayments)
        .values({
          id: payId,
          orderId,
          branchId: auth.branchId,
          shiftId: shift.id,
          method: input.method,
          voucherCode: null,
          amount: due,
          tendered: input.method === "Cash" ? (input.tendered ?? due) : null,
          referenceNo: input.referenceNo ?? "",
          createdAt: now,
        })
        .run();
      insertedPayments.push(tx.select().from(orderPayments).where(eq(orderPayments.id, payId)).get()!);
    }
  }

  // 8. Freeze financials & close order (paid at till resets `codExpected = 0`)
  const prepaid = order.payWhen === "before" ? 1 : 0;
  tx.update(orders)
    .set({
      shiftId: shift.id,
      status: "closed",
      cashierId: auth.member.id,
      customerId: resolvedCustomerId,
      customerName: resolvedCustomerName,
      promoCode,
      subtotal: totals.subtotal,
      discountPct,
      discountAmount: totals.discountAmount,
      serviceCharge: totals.serviceCharge,
      packagingFee: totals.packagingFee,
      deliveryFee: totals.deliveryFee,
      taxBps: totals.taxBps,
      taxAmount: totals.taxAmount,
      roundOff: totals.roundOff,
      total: totals.total,
      tipAmount,
      loyaltyPointsRedeemed,
      loyaltyDiscountAmount,
      loyaltyPointsEarned,
      depositCreditAmount,
      codExpected: 0,
      prepaid,
      closedAt: now,
      updatedAt: now,
    })
    .where(eq(orders.id, orderId))
    .run();

  // Free table + merged tables (prepaid dine-in stays occupied with activeOrderId until staff clears)
  if (order.tableId) {
    if (order.payWhen === "before") {
      tx.update(diningTables)
        .set({ activeOrderId: orderId, updatedAt: now })
        .where(eq(diningTables.id, order.tableId))
        .run();
    } else {
      const prefs = parseJsonObject(settingsRow.prefsJson);
      const nextTableStatus = prefs.autoFreeTable === true ? "available" : "cleaning";
      tx.update(diningTables)
        .set({
          status: nextTableStatus,
          activeOrderId: null,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.id, order.tableId))
        .run();

      tx.update(diningTables)
        .set({
          status: nextTableStatus,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.mergedIntoTableId, order.tableId))
        .run();
    }
  }

  // Contract #7: atomic recipe stock deduction when settings.deduct_on === "paid"
  const deductRes = deductStockForEvent(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    trigger: "paid",
    items: lines
      .filter((line) => line.qty > 0)
      .map((line) => ({ line, qty: line.qty, roundNo: 0 })),
  });

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    approvedById,
    kind: "order_paid",
    entityType: "order",
    entityId: orderId,
    amount: totals.total + tipAmount,
    summary: `Settled order #${order.billNo} (${insertedPayments.map((p) => `${p.method} Rs ${p.amount}`).join(" + ") || "Fully credited"})`,
    meta: {
      billNo: order.billNo,
      shiftId: shift.id,
      taxBps: totals.taxBps,
      taxAmount: totals.taxAmount,
      promoCode,
      voucherUsed,
      loyaltyPointsRedeemed,
      loyaltyDiscountAmount,
      loyaltyPointsEarned,
      depositCreditAmount,
      reservationId: depositCredit?.reservationId ?? null,
      tipAmount,
      payments: insertedPayments.map((p) => ({
        id: p.id,
        method: p.method,
        amount: p.amount,
      })),
    },
  });

  return {
    order: loadOrderDto(tx, orderId),
    payments: insertedPayments.map(toOrderPaymentDto),
    printWarnings: [],
    auto86MenuItemIds: deductRes.auto86MenuItemIds,
  };
}
