import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AddOn } from "@/lib/add-ons";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { DealPart, ModifierGroup, Variant } from "@/lib/menu-data";
import type { KdsStation } from "@/lib/permissions";
import type {
  CancelOrderInput,
  CreateOrderInput,
  OrderDiscountInput,
  OrderLineInput,
  SendRoundInput,
  UpdateOrderLineInput,
} from "@/lib/validators/orders";
import { consumeApprovalToken, type AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  customers,
  diningTables,
  kitchenTickets,
  menuItems,
  menuSections,
  orderLines,
  orders,
  settings,
  type KitchenTicketRow,
  type MenuItemRow,
  type OrderLineRow,
  type OrderRow,
  type SettingsRow,
} from "@/server/db/schema";
import { nextSequence } from "@/server/db/sequences";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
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

function toLineDto(row: OrderLineRow): OrderLineDto {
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

function toTicketDto(row: KitchenTicketRow): KitchenTicketDto {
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
  };
}

function toOrderDto(row: OrderRow, lines: OrderLineRow[], tickets: KitchenTicketRow[]): OrderDto {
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
    prepaid: row.prepaid === 1,
    voidReason: row.voidReason,
    voidedById: row.voidedById,
    businessDate: row.businessDate,
    openedAt: row.openedAt,
    closedAt: row.closedAt,
    updatedAt: row.updatedAt,
    lines: lines.map(toLineDto),
    tickets: tickets.map(toTicketDto),
  };
}

function getSettingsRow(tx: PosDbOrTx, branchId: string): SettingsRow {
  const row = tx.select().from(settings).where(eq(settings.branchId, branchId)).get();
  if (!row) {
    throw new ApiError(500, "SETTINGS_MISSING", `Branch "${branchId}" settings not initialized`);
  }
  return row;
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
): ComputedOrderTotals {
  const subtotal = lines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);
  const discountAmount = Math.round((subtotal * discountPct) / 100);
  const afterDiscount = subtotal - discountAmount;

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
    serviceType === "delivery" && subtotal > 0 && !freeDelivery ? settingsRow.deliveryFee : 0;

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
function insertStationTickets(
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

function loadOrderDto(tx: PosDbOrTx, orderId: string): OrderDto {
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
  const totals = computeServerOrderTotals(lines, order.serviceType, order.discountPct, settingsRow);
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
): { order: OrderDto; tickets: KitchenTicketDto[]; printWarnings: string[] } {
  const { auth, input } = opts;
  const settingsRow = getSettingsRow(tx, auth.branchId);
  const resolvedLines = resolveOrderLines(tx, input.lines, settingsRow);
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
    if (!deliveryAddress) deliveryAddress = customer.area;
  }

  const orderId = input.id ?? newId();
  const billNo = nextSequence(tx, `bill:${auth.branchId}`);
  const businessDate = getBusinessDate(now, settingsRow.dayClosesAt, "Asia/Karachi");
  const payWhen = input.payWhen ?? (input.serviceType === "dine-in" ? "after" : "before");
  const totals = computeServerOrderTotals(resolvedLines, input.serviceType, 0, settingsRow);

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
  if (input.sendNow) {
    tickets = insertStationTickets(tx, {
      order: orderRow,
      deltas: insertedLines.map((line) => ({ line, deltaQty: line.qty })),
      kind: "kot",
      roundNo: 1,
      ticketNo: `#${billNo}`,
    });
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
    meta: { billNo, sendNow: input.sendNow, lineCount: insertedLines.length },
  });

  const order = loadOrderDto(tx, orderId);
  return {
    order,
    tickets: tickets.map(toTicketDto),
    printWarnings: [],
  };
}

/**
 * Contract #1 (part 2): Incremental `send-round` inside an existing sync tx.
 * Only dispatches `delta = qty - sent_qty > 0`, never duplicating already-sent quantities.
 */
export function sendOrderRoundTx(
  tx: PosTx,
  opts: { auth: AuthContext; orderId: string; input: SendRoundInput },
): { order: OrderDto; tickets: KitchenTicketDto[]; printWarnings: string[] } {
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

  const existingTickets = tx
    .select({ roundNo: kitchenTickets.roundNo })
    .from(kitchenTickets)
    .where(and(eq(kitchenTickets.orderId, orderId), eq(kitchenTickets.kind, "kot")))
    .all();
  const nextRoundNo = existingTickets.reduce((max, t) => Math.max(max, t.roundNo), 0) + 1;

  // Apply explicit qty increments on existing lines first
  for (const inc of input.lineIncrements ?? []) {
    const line = tx
      .select()
      .from(orderLines)
      .where(and(eq(orderLines.id, inc.lineId), eq(orderLines.orderId, orderId)))
      .get();
    if (!line) {
      throw new ApiError(404, "LINE_NOT_FOUND", `Order line "${inc.lineId}" not found`);
    }
    tx.update(orderLines)
      .set({ qty: line.qty + inc.addQty })
      .where(eq(orderLines.id, line.id))
      .run();
  }

  // Append newly added lines for this round
  if (input.lines && input.lines.length > 0) {
    const resolved = resolveOrderLines(tx, input.lines, settingsRow);
    for (const line of resolved) {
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
  if (deltas.length > 0) {
    const ticketNo = nextRoundNo === 1 ? `#${order.billNo}` : `#${order.billNo}-${nextRoundNo}`;
    tickets = insertStationTickets(tx, {
      order,
      deltas,
      kind: "kot",
      roundNo: nextRoundNo,
      ticketNo,
    });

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

  persistRecalculatedTotals(tx, order, settingsRow);
  return {
    order: loadOrderDto(tx, orderId),
    tickets: tickets.map(toTicketDto),
    printWarnings: [],
  };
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

    persistRecalculatedTotals(tx, order, settingsRow);
    return {
      order: loadOrderDto(tx, orderId),
      voidTickets: voidTickets.map(toTicketDto),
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
      voidTickets: voidTickets.map(toTicketDto),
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
