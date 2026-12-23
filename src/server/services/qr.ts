import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import type { AddOn } from "@/lib/add-ons";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { DealPart, MenuItem, ModifierGroup, Variant } from "@/lib/menu-data";
import type { KdsStation } from "@/lib/permissions";
import { qrItemCount, type QrConfig, type QrLine, type QrMode, type QrOrder, type QrRequest } from "@/lib/qr-orders";
import type {
  CreateQrOrderInput,
  CreateQrRequestInput,
  DecideQrOrderInput,
  QrPickInput,
} from "@/lib/validators/qr";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  branches,
  diningTables,
  floorAreas,
  kitchenTickets,
  menuItems,
  menuSections,
  notifications,
  orderLines,
  orders,
  qrOrders,
  qrRequests,
  staffMembers,
  type DiningTableRow,
  type KitchenTicketRow,
  type OrderLineRow,
  type OrderRow,
  type QrOrderRow,
  type QrRequestRow,
  type SettingsRow,
} from "@/server/db/schema";
import { DEFAULT_BRANCH_ID } from "@/server/db/seed";
import { nextSequence } from "@/server/db/sequences";
import { ApiError } from "@/server/http";
import { publishPosEvent } from "@/server/events/bus";
import { writeAuditLog } from "./audit";
import {
  computeServerOrderTotals,
  getSettingsRow,
  insertStationTickets,
  loadOrderDto,
  toTicketDto,
  type KitchenTicketDto,
  type OrderDto,
} from "./orders";
import { deductStockForEvent } from "./stock";
import { findBranchTable } from "./tables";

const QR_HISTORY_WINDOW_MS = 16 * 60 * 60 * 1000;
const ACTIVE_SESSION_FALLBACK_WINDOW_MS = 2 * 60 * 60 * 1000;

interface StoredQrLine extends QrLine {
  variantId?: string | null;
  modifierIds?: string[];
  addOnIds?: string[];
  addOns?: AddOn[];
  unitCost?: number;
}

export interface QrPrefsDto {
  open: boolean;
  mode: QrMode;
  address: string;
}

export interface QrOrderDto extends QrOrder {
  linkedOrderId?: string | null;
}

export interface PublicQrBillLineDto {
  id: string;
  name: string;
  detail: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
  roundNo: number;
}

export interface PublicQrBillDto {
  billNo: number;
  status: OrderRow["status"];
  lines: PublicQrBillLineDto[];
  subtotal: number;
  discountAmount: number;
  serviceCharge: number;
  taxAmount: number;
  roundOff: number;
  total: number;
}

export interface PublicQrMenuResponse {
  config: QrConfig;
  branchOpen: boolean;
  table: { no: string; area: string; seats: number } | null;
  tokenValid: boolean;
  orders: QrOrderDto[];
  requests: QrRequest[];
  bill: PublicQrBillDto | null;
}

export interface PosQrSnapshotResponse {
  orders: QrOrderDto[];
  requests: QrRequest[];
  lan: string | null;
  prefs: QrPrefsDto;
}

export interface CreateQrOrderResult {
  branchId: string;
  tableId: string;
  tableNo: string;
  order: QrOrderDto;
  items: number;
  autoAccepted: boolean;
  createdNewPosOrder: boolean;
  posOrder: OrderDto | null;
  tickets: KitchenTicketDto[];
  printWarnings: string[];
  auto86MenuItemIds: string[];
}

export interface DecideQrOrderResult {
  branchId: string;
  tableId: string | null;
  tableNo: string;
  order: QrOrderDto;
  already: boolean;
  createdNewPosOrder: boolean;
  posOrder: OrderDto | null;
  tickets: KitchenTicketDto[];
  printWarnings: string[];
  auto86MenuItemIds: string[];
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

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function extractQrPrefs(settingsRow: SettingsRow): QrPrefsDto & { orderPrefix: string } {
  const prefs = parseJsonObject(settingsRow.prefsJson);
  return {
    open: prefs.qrOpen !== false,
    mode: prefs.qrMode === "auto" ? "auto" : "check",
    address: typeof prefs.qrAddress === "string" ? prefs.qrAddress : "",
    orderPrefix: typeof prefs.orderPrefix === "string" ? prefs.orderPrefix : "SR-",
  };
}

/**
 * Verifies a stable revocable table QR token against `dining_tables.qr_token`.
 * If `requestedTable` (`table ?? t`) is also provided, enforces that it matches the token's table.
 * Throws `403 INVALID_TABLE_TOKEN` on missing, invalid, mismatched, or rotated tokens.
 */
export function resolveVerifiedTable(
  tx: PosDbOrTx,
  opts: { token?: string | null; requestedTable?: string | null },
): DiningTableRow {
  const rawToken = opts.token?.trim() ?? "";
  if (!rawToken) {
    throw new ApiError(
      403,
      "INVALID_TABLE_TOKEN",
      "A valid table QR code is required. Please scan the card on your table.",
    );
  }

  const row = tx.select().from(diningTables).where(eq(diningTables.qrToken, rawToken)).get();
  if (!row || !safeTokenEquals(row.qrToken, rawToken)) {
    throw new ApiError(
      403,
      "INVALID_TABLE_TOKEN",
      "This table QR code is invalid or has been revoked. Please ask your waiter for a fresh table code.",
    );
  }

  const reqTable = opts.requestedTable?.trim().toUpperCase();
  if (reqTable && row.tableNo.toUpperCase() !== reqTable) {
    throw new ApiError(
      403,
      "INVALID_TABLE_TOKEN",
      "This QR code does not match the requested table.",
    );
  }

  return row;
}

interface KotRoundInfo {
  roundNo: number;
  tickets: KitchenTicketRow[];
  startedAt: number;
  itemNames: Set<string>;
}

function buildKotRounds(tickets: readonly KitchenTicketRow[]): KotRoundInfo[] {
  const byRound = new Map<number, KitchenTicketRow[]>();
  for (const t of tickets) {
    if (t.kind !== "kot") continue;
    const list = byRound.get(t.roundNo);
    if (list) list.push(t);
    else byRound.set(t.roundNo, [t]);
  }
  return [...byRound.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([roundNo, list]) => {
      const itemNames = new Set<string>();
      let startedAt = Infinity;
      for (const t of list) {
        if (t.startedAt < startedAt) startedAt = t.startedAt;
        for (const item of parseJsonArray<{ name?: string }>(t.itemsJson)) {
          if (item.name) itemNames.add(item.name.toLowerCase());
        }
      }
      return { roundNo, tickets: list, startedAt, itemNames };
    });
}

function countLineOverlap(lines: readonly StoredQrLine[], names: Set<string>): number {
  let matches = 0;
  for (const l of lines) {
    if (names.has(l.name.toLowerCase())) matches += 1;
  }
  return matches;
}

function assignRoundsToQrOrders(
  siblings: readonly Pick<QrOrderRow, "id" | "orderNo" | "decidedAt" | "createdAt" | "linesJson">[],
  tickets: readonly KitchenTicketRow[],
): Map<string, number> {
  const assigned = new Map<string, number>();
  const rounds = buildKotRounds(tickets);
  if (rounds.length === 0) return assigned;

  const sortedSiblings = [...siblings].sort((a, b) => {
    const ta = a.decidedAt ?? a.createdAt;
    const tb = b.decidedAt ?? b.createdAt;
    if (ta !== tb) return ta - tb;
    return a.orderNo - b.orderNo;
  });

  const usedRounds = new Set<number>();

  for (let i = 0; i < sortedSiblings.length; i++) {
    const qr = sortedSiblings[i];
    const decidedAt = qr.decidedAt ?? qr.createdAt;
    const nextDecidedAt =
      i + 1 < sortedSiblings.length
        ? (sortedSiblings[i + 1].decidedAt ?? sortedSiblings[i + 1].createdAt)
        : Infinity;
    const qrLines = parseJsonArray<StoredQrLine>(qr.linesJson);

    const unused = rounds.filter((r) => !usedRounds.has(r.roundNo));
    if (unused.length === 0) break;

    const hasStrictNext = nextDecidedAt > decidedAt;
    let candidates = unused.filter(
      (r) =>
        r.startedAt >= decidedAt - 50 &&
        (!hasStrictNext || r.startedAt <= nextDecidedAt + 50),
    );
    if (candidates.length === 0) {
      candidates = unused.filter((r) => r.startedAt >= decidedAt - 50);
    }
    if (candidates.length === 0) {
      candidates = unused;
    }

    let best = candidates[0];
    let bestScore = -1;
    let bestDelta = Infinity;
    for (const c of candidates) {
      const overlap = countLineOverlap(qrLines, c.itemNames);
      const delta = Math.abs(c.startedAt - decidedAt);
      if (
        overlap > bestScore ||
        (overlap === bestScore && delta < bestDelta) ||
        (overlap === bestScore && delta === bestDelta && c.roundNo < best.roundNo)
      ) {
        best = c;
        bestScore = overlap;
        bestDelta = delta;
      }
    }

    usedRounds.add(best.roundNo);
    assigned.set(qr.id, best.roundNo);
  }

  return assigned;
}

function deriveKitchenStage(
  tickets: readonly KitchenTicketRow[],
  roundNo?: number | null,
): { kitchen: QrOrder["kitchen"]; ticketNo?: string } {
  const allKots = tickets.filter((t) => t.kind === "kot");
  const kots = roundNo != null ? allKots.filter((t) => t.roundNo === roundNo) : allKots;
  if (kots.length === 0) return { kitchen: "new" };

  const latestTicket = kots[kots.length - 1];
  let kitchen: QrOrder["kitchen"];
  if (kots.every((t) => t.status === "served")) {
    kitchen = "served";
  } else if (kots.every((t) => t.status === "handed" || t.status === "served")) {
    kitchen = "handed";
  } else if (
    kots.every((t) => t.status === "ready" || t.status === "handed" || t.status === "served")
  ) {
    kitchen = "ready";
  } else if (kots.some((t) => t.status !== "new")) {
    kitchen = "preparing";
  } else {
    kitchen = "new";
  }

  return { kitchen, ticketNo: latestTicket?.ticketNo };
}

function toQrRequestDto(row: QrRequestRow): QrRequest {
  return {
    id: row.id,
    table: row.tableNo,
    kind: row.kind,
    waiter: row.waiterName ?? null,
    createdAt: row.createdAt,
    done: row.done === 1,
  };
}

function stripLineInternals(line: StoredQrLine): QrLine {
  return {
    itemId: line.itemId,
    name: line.name,
    emoji: line.emoji,
    station: line.station,
    ...(line.variant ? { variant: line.variant } : {}),
    modifiers: line.modifiers,
    unitPrice: line.unitPrice,
    qty: line.qty,
    ...(line.note ? { note: line.note } : {}),
  };
}

function hydrateQrOrders(
  tx: PosDbOrTx,
  rows: readonly QrOrderRow[],
  explicitRounds?: ReadonlyMap<string, number>,
): QrOrderDto[] {
  if (rows.length === 0) return [];

  const linkedOrderIds = [
    ...new Set(rows.flatMap((r) => (r.linkedOrderId ? [r.linkedOrderId] : []))),
  ];
  const ticketRows = linkedOrderIds.length
    ? tx
        .select()
        .from(kitchenTickets)
        .where(inArray(kitchenTickets.orderId, linkedOrderIds))
        .orderBy(asc(kitchenTickets.roundNo), asc(kitchenTickets.startedAt))
        .all()
    : [];

  const ticketsByOrderId = new Map<string, KitchenTicketRow[]>();
  for (const t of ticketRows) {
    const list = ticketsByOrderId.get(t.orderId);
    if (list) list.push(t);
    else ticketsByOrderId.set(t.orderId, [t]);
  }

  const resolvedRounds = new Map<string, number>();
  if (explicitRounds) {
    for (const [k, v] of explicitRounds.entries()) resolvedRounds.set(k, v);
  }

  const orderIdsNeedingRoundMap = linkedOrderIds.filter((orderId) =>
    rows.some(
      (r) =>
        r.status === "accepted" &&
        r.linkedOrderId === orderId &&
        !resolvedRounds.has(r.id),
    ),
  );
  if (orderIdsNeedingRoundMap.length > 0) {
    const siblingRows = tx
      .select({
        id: qrOrders.id,
        orderNo: qrOrders.orderNo,
        linkedOrderId: qrOrders.linkedOrderId,
        decidedAt: qrOrders.decidedAt,
        createdAt: qrOrders.createdAt,
        linesJson: qrOrders.linesJson,
      })
      .from(qrOrders)
      .where(
        and(
          inArray(qrOrders.linkedOrderId, orderIdsNeedingRoundMap),
          eq(qrOrders.status, "accepted"),
        ),
      )
      .all();

    const siblingsByOrderId = new Map<string, typeof siblingRows>();
    for (const s of siblingRows) {
      if (!s.linkedOrderId) continue;
      const list = siblingsByOrderId.get(s.linkedOrderId);
      if (list) list.push(s);
      else siblingsByOrderId.set(s.linkedOrderId, [s]);
    }

    for (const orderId of orderIdsNeedingRoundMap) {
      const assigned = assignRoundsToQrOrders(
        siblingsByOrderId.get(orderId) ?? [],
        ticketsByOrderId.get(orderId) ?? [],
      );
      for (const [qrId, roundNo] of assigned.entries()) {
        if (!resolvedRounds.has(qrId)) resolvedRounds.set(qrId, roundNo);
      }
    }
  }

  const deciderIds = [
    ...new Set(rows.flatMap((r) => (r.decidedById ? [r.decidedById] : []))),
  ];
  const deciderRows = deciderIds.length
    ? tx
        .select({ id: staffMembers.id, name: staffMembers.name })
        .from(staffMembers)
        .where(inArray(staffMembers.id, deciderIds))
        .all()
    : [];
  const deciderMap = new Map(deciderRows.map((s) => [s.id, s.name]));

  return rows.map((row): QrOrderDto => {
    const storedLines = parseJsonArray<StoredQrLine>(row.linesJson);
    const derived =
      row.status === "accepted" && row.linkedOrderId
        ? deriveKitchenStage(
            ticketsByOrderId.get(row.linkedOrderId) ?? [],
            resolvedRounds.get(row.id) ?? null,
          )
        : null;

    return {
      id: row.id,
      no: row.orderNo,
      table: row.tableNo,
      guests: row.guests,
      waiter: row.waiterName ?? null,
      ...(row.guestName ? { name: row.guestName } : {}),
      ...(row.note ? { note: row.note } : {}),
      lines: storedLines.map(stripLineInternals),
      total: row.total,
      status: row.status,
      ...(row.declineReason ? { reason: row.declineReason } : {}),
      ...(derived?.ticketNo ? { ticket: derived.ticketNo } : {}),
      ...(row.status === "accepted" ? { kitchen: derived?.kitchen ?? "new" } : {}),
      ...(row.decidedById
        ? { by: deciderMap.get(row.decidedById) }
        : row.status === "accepted"
          ? { by: "Auto" }
          : {}),
      linkedOrderId: row.linkedOrderId,
      createdAt: row.createdAt,
      ...(row.decidedAt != null ? { decidedAt: row.decidedAt } : {}),
    };
  });
}

/**
 * Authoritatively prices every guest pick from SQLite menu data (`menu_items`, `variants_json`,
 * `modifiers_json`, `menu_sections.add_ons_json`). Rejects sold-out dishes (`409 ITEM_SOLD_OUT`).
 */
function priceQrPicksTx(tx: PosDbOrTx, picks: readonly QrPickInput[]): StoredQrLine[] {
  const itemIds = [...new Set(picks.map((p) => p.itemId))];
  const itemRows = itemIds.length
    ? tx
        .select()
        .from(menuItems)
        .where(and(inArray(menuItems.id, itemIds), isNull(menuItems.deletedAt)))
        .all()
    : [];
  const itemMap = new Map(itemRows.map((i) => [i.id, i]));

  const soldOutNames: string[] = [];
  for (const pick of picks) {
    const item = itemMap.get(pick.itemId);
    if (!item) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Menu item "${pick.itemId}" is no longer available`);
    }
    if (item.soldOut === 1 && !soldOutNames.includes(item.name)) {
      soldOutNames.push(item.name);
    }
  }

  if (soldOutNames.length > 0) {
    const plural = soldOutNames.length > 1;
    throw new ApiError(
      409,
      "ITEM_SOLD_OUT",
      `${soldOutNames.join(", ")} ${plural ? "are" : "is"} sold out right now. Remove ${plural ? "them" : "it"} and send again.`,
      { soldOutItems: soldOutNames },
    );
  }

  const sectionIds = [...new Set(itemRows.map((i) => i.sectionId))];
  const sectionRows = sectionIds.length
    ? tx.select().from(menuSections).where(inArray(menuSections.id, sectionIds)).all()
    : [];
  const sectionMap = new Map(sectionRows.map((s) => [s.id, s]));

  return picks.map((pick): StoredQrLine => {
    const item = itemMap.get(pick.itemId)!;
    const variants = parseJsonArray<Variant>(item.variantsJson);
    const modifiers = parseJsonArray<ModifierGroup>(item.modifiersJson);
    const section = sectionMap.get(item.sectionId);
    const sectionAddOns = parseJsonArray<AddOn>(section?.addOnsJson);

    let unitPrice = item.basePrice;
    let variantId: string | null = null;
    let variantLabel: string | undefined;

    if (pick.variantId) {
      const matched = variants.find((v) => v.id === pick.variantId);
      if (!matched) {
        throw new ApiError(
          400,
          "INVALID_VARIANT",
          `Size "${pick.variantId}" does not exist on "${item.name}"`,
        );
      }
      variantId = matched.id;
      variantLabel = matched.label;
      unitPrice = matched.price;
    } else if (variants.length > 0) {
      variantId = variants[0].id;
      variantLabel = variants[0].label;
      unitPrice = variants[0].price;
    }

    const modifierIndex = new Map<string, { label: string; price: number }>();
    for (const group of modifiers) {
      for (const opt of group.options) {
        modifierIndex.set(opt.id, { label: opt.label, price: opt.price });
        modifierIndex.set(`${group.id}:${opt.id}`, { label: opt.label, price: opt.price });
      }
    }

    const modifierLabels: string[] = [];
    for (const modId of pick.modifierIds) {
      const opt = modifierIndex.get(modId);
      if (!opt) {
        throw new ApiError(400, "INVALID_MODIFIER", `Option "${modId}" is not valid for "${item.name}"`);
      }
      unitPrice += opt.price;
      modifierLabels.push(opt.label);
    }

    const addOnIndex = new Map(sectionAddOns.map((a) => [a.id, a]));
    const matchedAddOns: AddOn[] = [];
    for (const addOnId of pick.addOnIds) {
      const addOn = addOnIndex.get(addOnId);
      if (!addOn) {
        throw new ApiError(
          400,
          "INVALID_ADD_ON",
          `Add-on "${addOnId}" is not offered on "${item.name}"`,
        );
      }
      unitPrice += addOn.price;
      matchedAddOns.push(addOn);
      modifierLabels.push(addOn.label);
    }

    return {
      itemId: item.id,
      name: item.name,
      emoji: item.emoji,
      station: item.station,
      variant: variantLabel,
      variantId,
      modifiers: modifierLabels,
      modifierIds: pick.modifierIds,
      addOnIds: pick.addOnIds,
      addOns: matchedAddOns,
      unitPrice,
      unitCost: item.costPrice,
      qty: pick.qty,
      note: pick.note || undefined,
    };
  });
}

function materializeQrOrderIntoPosTx(
  tx: PosTx,
  opts: {
    branchId: string;
    table: DiningTableRow;
    qrOrderId: string;
    guests: number;
    guestName: string;
    note: string;
    waiterName: string | null;
    lines: readonly StoredQrLine[];
    actorId: string | null;
    settingsRow: SettingsRow;
  },
): {
  posOrder: OrderDto;
  tickets: KitchenTicketDto[];
  createdNewPosOrder: boolean;
  roundNo: number;
  auto86MenuItemIds: string[];
} {
  const { branchId, table, lines, settingsRow } = opts;
  const now = Date.now();

  // Re-verify catalog availability at acceptance time (a dish could have been 86'd while waiting)
  const itemIds = [...new Set(lines.map((l) => l.itemId))];
  const catalogRows = itemIds.length
    ? tx
        .select()
        .from(menuItems)
        .where(and(inArray(menuItems.id, itemIds), isNull(menuItems.deletedAt)))
        .all()
    : [];
  const catalogMap = new Map(catalogRows.map((c) => [c.id, c]));

  const soldOutNames: string[] = [];
  for (const l of lines) {
    const item = catalogMap.get(l.itemId);
    if (!item || item.soldOut === 1) {
      const label = item?.name ?? l.name;
      if (!soldOutNames.includes(label)) soldOutNames.push(label);
    }
  }
  if (soldOutNames.length > 0) {
    throw new ApiError(
      409,
      "ITEM_SOLD_OUT",
      `${soldOutNames.join(", ")} ${soldOutNames.length > 1 ? "are" : "is"} sold out and cannot be sent to the kitchen.`,
      { soldOutItems: soldOutNames },
    );
  }

  let resolvedServerId: string | null = opts.actorId ?? table.assignedServerId ?? null;
  if (opts.waiterName) {
    const matchedWaiter = tx
      .select({ id: staffMembers.id })
      .from(staffMembers)
      .where(
        and(
          eq(staffMembers.branchId, branchId),
          eq(staffMembers.name, opts.waiterName),
          eq(staffMembers.active, 1),
          isNull(staffMembers.deletedAt),
        ),
      )
      .get();
    if (matchedWaiter) resolvedServerId = matchedWaiter.id;
  }

  // Check if the table already has an active open/parked order so QR rounds join the same bill
  let targetOrder: OrderRow | undefined;
  if (table.activeOrderId) {
    const existing = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, table.activeOrderId), eq(orders.branchId, branchId)))
      .get();
    if (existing && (existing.status === "open" || existing.status === "parked")) {
      targetOrder = existing;
    }
  }

  let createdNewPosOrder = false;
  let orderId: string;
  let roundNo: number;
  let ticketNo: string;

  if (targetOrder) {
    orderId = targetOrder.id;
    const prevTickets = tx
      .select({ roundNo: kitchenTickets.roundNo })
      .from(kitchenTickets)
      .where(and(eq(kitchenTickets.orderId, orderId), eq(kitchenTickets.kind, "kot")))
      .all();
    roundNo = prevTickets.reduce((max, t) => Math.max(max, t.roundNo), 0) + 1;
    ticketNo = roundNo === 1 ? `#${targetOrder.billNo}` : `#${targetOrder.billNo}-${roundNo}`;
  } else {
    createdNewPosOrder = true;
    orderId = newId();
    const billNo = nextSequence(tx, `bill:${branchId}`);
    const businessDate = getBusinessDate(now, settingsRow.dayClosesAt, "Asia/Karachi");
    roundNo = 1;
    ticketNo = `#${billNo}`;

    tx.insert(orders)
      .values({
        id: orderId,
        branchId,
        billNo,
        serviceType: "dine-in",
        payWhen: "after",
        status: "open",
        tableId: table.id,
        tableNo: table.tableNo,
        customerName: opts.guestName,
        guests: opts.guests,
        deliveryPhone: "",
        deliveryAddress: "",
        serverId: resolvedServerId,
        cashierId: opts.actorId,
        subtotal: 0,
        discountPct: 0,
        discountAmount: 0,
        serviceCharge: 0,
        packagingFee: 0,
        deliveryFee: 0,
        taxBps: 0,
        taxAmount: 0,
        roundOff: 0,
        total: 0,
        tipAmount: 0,
        prepaid: 0,
        businessDate,
        openedAt: now,
        updatedAt: now,
      })
      .run();

    targetOrder = tx.select().from(orders).where(eq(orders.id, orderId)).get()!;
  }

  const insertedLines: OrderLineRow[] = [];
  lines.forEach((line, index) => {
    const catalog = catalogMap.get(line.itemId);
    const lineId = newId();
    const detail = [line.variant, ...line.modifiers, "QR menu"].filter(Boolean).join(" · ");
    const combinedNote =
      index === 0 && opts.note
        ? [line.note, `Guest: ${opts.note}`].filter(Boolean).join(" · ")
        : (line.note ?? "");

    tx.insert(orderLines)
      .values({
        id: lineId,
        orderId,
        menuItemId: line.itemId,
        variantId: line.variantId ?? null,
        name: line.name,
        detail,
        addOnsJson: JSON.stringify(line.addOns ?? []),
        station: (catalog?.station ?? line.station) as KdsStation,
        unitPrice: line.unitPrice,
        unitCost: line.unitCost ?? catalog?.costPrice ?? 0,
        qty: line.qty,
        sentQty: line.qty,
        voidedQty: 0,
        roundNo,
        note: combinedNote,
        createdAt: now,
      })
      .run();

    insertedLines.push(tx.select().from(orderLines).where(eq(orderLines.id, lineId)).get()!);
  });

  // Recalculate totals across all lines on this bill
  const allOrderLines = tx
    .select()
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .all();
  const totals = computeServerOrderTotals(
    allOrderLines,
    targetOrder.serviceType,
    targetOrder.discountPct,
    settingsRow,
  );

  tx.update(orders)
    .set({
      status: "open",
      guests: Math.max(targetOrder.guests, opts.guests),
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
    .where(eq(orders.id, orderId))
    .run();

  const updatedOrderRow = tx.select().from(orders).where(eq(orders.id, orderId)).get()!;

  const createdTickets = insertStationTickets(tx, {
    order: updatedOrderRow,
    deltas: insertedLines.map((line) => ({ line, deltaQty: line.qty })),
    kind: "kot",
    roundNo,
    ticketNo,
  });

  // Contract #7: atomic `changes > 0` recipe stock deduction when settings.deduct_on === "sent"
  const deductRes = deductStockForEvent(tx, {
    branchId,
    actorId: opts.actorId,
    trigger: "sent",
    items: insertedLines.map((line) => ({ line, qty: line.qty, roundNo })),
  });

  // Seat/occupy the dining table
  tx.update(diningTables)
    .set({
      status: "occupied",
      activeOrderId: orderId,
      guests: Math.max(table.guests ?? 0, opts.guests),
      seatedAt: table.seatedAt ?? now,
      assignedServerId: table.assignedServerId ?? resolvedServerId,
      updatedAt: now,
    })
    .where(eq(diningTables.id, table.id))
    .run();

  return {
    posOrder: loadOrderDto(tx, orderId),
    tickets: createdTickets.map((t) => toTicketDto(t, updatedOrderRow.total)),
    createdNewPosOrder,
    roundNo,
    auto86MenuItemIds: deductRes.auto86MenuItemIds,
  };
}

/**
 * Public guest endpoint data (`GET /api/qr/public`).
 * - When `token` is provided (including empty string), validates against `dining_tables.qr_token`
 *   (and `table ?? t` if provided), throwing `403 INVALID_TABLE_TOKEN` if invalid or revoked.
 * - Never exposes `costPrice` or any table's `qr_token`.
 */
export function getPublicQrMenu(
  db: PosDb,
  opts: {
    token?: string | null;
    hasTokenParam?: boolean;
    requestedTable?: string | null;
    branchId?: string | null;
  } = {},
): PublicQrMenuResponse {
  let verifiedTable: DiningTableRow | null = null;
  let branchId: string;

  if (opts.hasTokenParam || (opts.token !== undefined && opts.token !== null)) {
    verifiedTable = resolveVerifiedTable(db, {
      token: opts.token,
      requestedTable: opts.requestedTable,
    });
    branchId = verifiedTable.branchId;
  } else {
    const requestedBranch = opts.branchId?.trim() || DEFAULT_BRANCH_ID;
    const branchRow =
      db.select().from(branches).where(eq(branches.id, requestedBranch)).get() ??
      db.select().from(branches).limit(1).get();
    if (!branchRow) {
      throw new ApiError(404, "BRANCH_NOT_FOUND", "Restaurant branch is not initialized");
    }
    branchId = branchRow.id;
  }

  const branchRow = db.select().from(branches).where(eq(branches.id, branchId)).get();
  if (!branchRow) {
    throw new ApiError(404, "BRANCH_NOT_FOUND", "Restaurant branch not found");
  }

  const settingsRow = getSettingsRow(db, branchId);
  const qrPrefs = extractQrPrefs(settingsRow);

  const sectionRows = db
    .select()
    .from(menuSections)
    .where(isNull(menuSections.deletedAt))
    .orderBy(asc(menuSections.sortOrder), asc(menuSections.label))
    .all();

  const itemRows = db
    .select()
    .from(menuItems)
    .where(isNull(menuItems.deletedAt))
    .orderBy(asc(menuItems.sortOrder), asc(menuItems.name))
    .all();

  const areaRows = db
    .select()
    .from(floorAreas)
    .where(eq(floorAreas.branchId, branchId))
    .orderBy(asc(floorAreas.sortOrder), asc(floorAreas.name))
    .all();
  const areaNameById = new Map(areaRows.map((a) => [a.id, a.name]));

  const tableRows = db
    .select({
      tableNo: diningTables.tableNo,
      areaId: diningTables.areaId,
      seats: diningTables.seats,
    })
    .from(diningTables)
    .where(eq(diningTables.branchId, branchId))
    .orderBy(asc(diningTables.tableNo))
    .all();

  const waiterRows = db
    .select({ name: staffMembers.name })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, branchId),
        eq(staffMembers.role, "waiter"),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
      ),
    )
    .orderBy(asc(staffMembers.name))
    .all();

  const publicMenu: MenuItem[] = itemRows.map((item) => {
    const variants = parseJsonArray<Variant>(item.variantsJson);
    const modifiers = parseJsonArray<ModifierGroup>(item.modifiersJson);
    const deal = parseJsonArray<DealPart>(item.dealPartsJson);
    return {
      id: item.id,
      name: item.name,
      category: item.sectionId,
      emoji: item.emoji,
      ...(item.description ? { description: item.description } : {}),
      price: item.basePrice,
      station: item.station,
      ...(item.popular === 1 ? { popular: true } : {}),
      ...(item.soldOut === 1 ? { soldOut: true } : {}),
      ...(variants.length ? { variants } : {}),
      ...(modifiers.length ? { modifiers } : {}),
      ...(deal.length ? { deal } : {}),
    };
  });

  const photos: Record<string, string> = {};
  for (const item of itemRows) {
    if (item.imageUrl) photos[item.id] = item.imageUrl;
  }

  const branchOpen = branchRow.isOpen === 1;
  const config: QrConfig = {
    name: settingsRow.restaurantName || "Spice Route",
    branch: branchRow.name,
    open: qrPrefs.open && branchOpen,
    mode: qrPrefs.mode,
    sections: sectionRows.map((s) => ({ id: s.id, label: s.label })),
    menu: publicMenu,
    photos,
    tables: tableRows.map((t) => ({
      no: t.tableNo,
      area: areaNameById.get(t.areaId) ?? "",
      seats: t.seats,
    })),
    waiters: waiterRows.map((w) => w.name),
    prefix: qrPrefs.orderPrefix,
    updatedAt: settingsRow.updatedAt,
  };

  let activePosOrder: OrderRow | null = null;
  let bill: PublicQrBillDto | null = null;
  let tableOrders: QrOrderDto[] = [];
  let tableRequests: QrRequest[] = [];

  if (verifiedTable) {
    const now = Date.now();
    const sessionStart = verifiedTable.seatedAt ?? now - ACTIVE_SESSION_FALLBACK_WINDOW_MS;

    if (verifiedTable.activeOrderId) {
      const linked = db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.id, verifiedTable.activeOrderId),
            eq(orders.branchId, branchId),
          ),
        )
        .get();
      if (linked && (linked.status === "open" || linked.status === "parked")) {
        activePosOrder = linked;
      }
    }

    const isTableActive =
      Boolean(activePosOrder) ||
      verifiedTable.status === "occupied" ||
      verifiedTable.status === "billing";

    if (activePosOrder) {
      const posLines = db
        .select()
        .from(orderLines)
        .where(eq(orderLines.orderId, activePosOrder.id))
        .orderBy(asc(orderLines.roundNo), asc(orderLines.createdAt))
        .all();

      const activeLines: PublicQrBillLineDto[] = [];
      for (const line of posLines) {
        const activeQty = line.qty - line.voidedQty;
        if (activeQty <= 0) continue;
        activeLines.push({
          id: line.id,
          name: line.name,
          detail: line.detail,
          unitPrice: line.unitPrice,
          qty: activeQty,
          lineTotal: activeQty * line.unitPrice,
          roundNo: line.roundNo,
        });
      }

      bill = {
        billNo: activePosOrder.billNo,
        status: activePosOrder.status,
        lines: activeLines,
        subtotal: activePosOrder.subtotal,
        discountAmount: activePosOrder.discountAmount,
        serviceCharge: activePosOrder.serviceCharge,
        taxAmount: activePosOrder.taxAmount,
        roundOff: activePosOrder.roundOff,
        total: activePosOrder.total,
      };
    }

    // Strict session isolation: never leak a previous party's closed orders to the next seated guest
    const orderRows = db
      .select()
      .from(qrOrders)
      .where(
        and(
          eq(qrOrders.branchId, branchId),
          eq(qrOrders.tableNo, verifiedTable.tableNo),
          activePosOrder
            ? or(
                eq(qrOrders.linkedOrderId, activePosOrder.id),
                and(
                  isNull(qrOrders.linkedOrderId),
                  inArray(qrOrders.status, ["waiting", "accepted"]),
                  gte(qrOrders.createdAt, sessionStart),
                ),
              )
            : isTableActive
              ? and(
                  isNull(qrOrders.linkedOrderId),
                  inArray(qrOrders.status, ["waiting", "accepted"]),
                  gte(qrOrders.createdAt, sessionStart),
                )
              : and(
                  isNull(qrOrders.linkedOrderId),
                  eq(qrOrders.status, "waiting"),
                  gte(qrOrders.createdAt, now - ACTIVE_SESSION_FALLBACK_WINDOW_MS),
                ),
        ),
      )
      .orderBy(desc(qrOrders.createdAt))
      .all();
    tableOrders = hydrateQrOrders(db, orderRows);

    const requestRows = db
      .select()
      .from(qrRequests)
      .where(
        and(
          eq(qrRequests.branchId, branchId),
          eq(qrRequests.tableNo, verifiedTable.tableNo),
          isTableActive
            ? gte(qrRequests.createdAt, sessionStart)
            : and(
                eq(qrRequests.done, 0),
                gte(qrRequests.createdAt, now - ACTIVE_SESSION_FALLBACK_WINDOW_MS),
              ),
        ),
      )
      .orderBy(desc(qrRequests.createdAt))
      .all();
    tableRequests = requestRows.map(toQrRequestDto);
  }

  return {
    config,
    branchOpen,
    table: verifiedTable
      ? {
          no: verifiedTable.tableNo,
          area: areaNameById.get(verifiedTable.areaId) ?? "",
          seats: verifiedTable.seats,
        }
      : null,
    tokenValid: Boolean(verifiedTable),
    orders: tableOrders,
    requests: tableRequests,
    bill,
  };
}

/** Staff-authenticated POS snapshot of QR orders, requests, prefs, and LAN URL. */
export function getPosQrSnapshot(
  db: PosDb,
  opts: { branchId: string; lan: string | null },
): PosQrSnapshotResponse {
  const cutoff = Date.now() - QR_HISTORY_WINDOW_MS;
  const settingsRow = getSettingsRow(db, opts.branchId);
  const qrPrefs = extractQrPrefs(settingsRow);

  const orderRows = db
    .select()
    .from(qrOrders)
    .where(and(eq(qrOrders.branchId, opts.branchId), gte(qrOrders.createdAt, cutoff)))
    .orderBy(desc(qrOrders.createdAt))
    .all();

  const requestRows = db
    .select()
    .from(qrRequests)
    .where(and(eq(qrRequests.branchId, opts.branchId), gte(qrRequests.createdAt, cutoff)))
    .orderBy(asc(qrRequests.createdAt))
    .all();

  return {
    orders: hydrateQrOrders(db, orderRows),
    requests: requestRows.map(toQrRequestDto),
    lan: opts.lan,
    prefs: {
      open: qrPrefs.open,
      mode: qrPrefs.mode,
      address: qrPrefs.address,
    },
  };
}

export function listBranchQrRequests(db: PosDb, branchId: string): QrRequest[] {
  const cutoff = Date.now() - QR_HISTORY_WINDOW_MS;
  return db
    .select()
    .from(qrRequests)
    .where(and(eq(qrRequests.branchId, branchId), gte(qrRequests.createdAt, cutoff)))
    .orderBy(asc(qrRequests.createdAt))
    .all()
    .map(toQrRequestDto);
}

/**
 * Guest places a QR order inside a synchronous SQLite transaction.
 * - Enforces valid stable table token (`403 INVALID_TABLE_TOKEN`)
 * - Enforces `qrOpen` (`409 QR_ORDERING_PAUSED`)
 * - Authoritatively prices all items and rejects sold-out items (`409 ITEM_SOLD_OUT`)
 * - When `qrMode === "auto"`, atomically creates/appends the POS order, fires station KOTs,
 *   deducts recipe stock (`deduct_on === "sent"`), and occupies the table.
 */
export function createQrOrderTx(
  tx: PosTx,
  opts: { input: CreateQrOrderInput },
): CreateQrOrderResult {
  const { input } = opts;
  const table = resolveVerifiedTable(tx, {
    token: input.tableToken ?? input.token,
    requestedTable: input.table ?? input.t,
  });

  const branchId = table.branchId;
  const branchRow = tx
    .select({ isOpen: branches.isOpen })
    .from(branches)
    .where(eq(branches.id, branchId))
    .get();
  if (!branchRow || branchRow.isOpen !== 1) {
    throw new ApiError(
      409,
      "BRANCH_PAUSED",
      "The restaurant is currently paused for new orders. Please speak to a waiter.",
    );
  }

  const settingsRow = getSettingsRow(tx, branchId);
  const qrPrefs = extractQrPrefs(settingsRow);

  if (!qrPrefs.open) {
    throw new ApiError(
      409,
      "QR_ORDERING_PAUSED",
      "The kitchen is not taking orders from the QR menu right now. Please ask a waiter.",
    );
  }

  const pricedLines = priceQrPicksTx(tx, input.items);
  const total = pricedLines.reduce((acc, l) => acc + l.unitPrice * l.qty, 0);

  let waiterName: string | null = null;
  if (input.waiter) {
    const waiterRow = tx
      .select({ name: staffMembers.name })
      .from(staffMembers)
      .where(
        and(
          eq(staffMembers.branchId, branchId),
          eq(staffMembers.name, input.waiter),
          eq(staffMembers.role, "waiter"),
          eq(staffMembers.active, 1),
          isNull(staffMembers.deletedAt),
        ),
      )
      .get();
    waiterName = waiterRow?.name ?? null;
  }

  const now = Date.now();
  const qrOrderId = newId();
  const orderNo = nextSequence(tx, `qr:${branchId}`, 201);

  if (qrPrefs.mode === "auto") {
    const materialized = materializeQrOrderIntoPosTx(tx, {
      branchId,
      table,
      qrOrderId,
      guests: input.guests,
      guestName: input.name,
      note: input.note,
      waiterName,
      lines: pricedLines,
      actorId: null,
      settingsRow,
    });

    tx.insert(qrOrders)
      .values({
        id: qrOrderId,
        branchId,
        orderNo,
        tableNo: table.tableNo,
        guests: input.guests,
        waiterName,
        guestName: input.name,
        note: input.note,
        linesJson: JSON.stringify(pricedLines),
        total,
        status: "accepted",
        declineReason: null,
        linkedOrderId: materialized.posOrder.id,
        decidedById: null,
        createdAt: now,
        decidedAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId,
      actorId: null,
      kind: "qr_order_auto_accepted",
      entityType: "qr_order",
      entityId: qrOrderId,
      amount: total,
      summary: `Auto-accepted QR order #${orderNo} for Table ${table.tableNo} -> Bill #${materialized.posOrder.billNo}`,
      meta: {
        tableNo: table.tableNo,
        linkedOrderId: materialized.posOrder.id,
        ticketCount: materialized.tickets.length,
      },
    });

    const createdRow = tx.select().from(qrOrders).where(eq(qrOrders.id, qrOrderId)).get()!;
    const [hydrated] = hydrateQrOrders(
      tx,
      [createdRow],
      new Map([[qrOrderId, materialized.roundNo]]),
    );

    return {
      branchId,
      tableId: table.id,
      tableNo: table.tableNo,
      order: hydrated,
      items: qrItemCount(pricedLines),
      autoAccepted: true,
      createdNewPosOrder: materialized.createdNewPosOrder,
      posOrder: materialized.posOrder,
      tickets: materialized.tickets,
      printWarnings: [],
      auto86MenuItemIds: materialized.auto86MenuItemIds,
    };
  }

  tx.insert(qrOrders)
    .values({
      id: qrOrderId,
      branchId,
      orderNo,
      tableNo: table.tableNo,
      guests: input.guests,
      waiterName,
      guestName: input.name,
      note: input.note,
      linesJson: JSON.stringify(pricedLines),
      total,
      status: "waiting",
      declineReason: null,
      linkedOrderId: null,
      decidedById: null,
      createdAt: now,
      decidedAt: null,
    })
    .run();

  const createdRow = tx.select().from(qrOrders).where(eq(qrOrders.id, qrOrderId)).get()!;
  const [hydrated] = hydrateQrOrders(tx, [createdRow]);

  return {
    branchId,
    tableId: table.id,
    tableNo: table.tableNo,
    order: hydrated,
    items: qrItemCount(pricedLines),
    autoAccepted: false,
    createdNewPosOrder: false,
    posOrder: null,
    tickets: [],
    printWarnings: [],
    auto86MenuItemIds: [],
  };
}

/**
 * Staff accepts or declines a waiting QR order (`POST /api/qr/orders/[id]/decide`).
 * Idempotent if already decided (`already: true`).
 */
export function decideQrOrder(
  db: PosDb,
  opts: { auth: AuthContext; qrOrderId: string; input: DecideQrOrderInput },
): DecideQrOrderResult {
  const { auth, qrOrderId, input } = opts;

  const result = db.transaction((tx) => {
    const existing = tx
      .select()
      .from(qrOrders)
      .where(and(eq(qrOrders.id, qrOrderId), eq(qrOrders.branchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "QR_ORDER_NOT_FOUND", `QR order "${qrOrderId}" not found`);
    }

    if (existing.status !== "waiting") {
      const [hydrated] = hydrateQrOrders(tx, [existing]);
      return {
        branchId: auth.branchId,
        tableId: null,
        tableNo: existing.tableNo,
        order: hydrated,
        already: true,
        createdNewPosOrder: false,
        posOrder: null,
        tickets: [],
        printWarnings: [],
        auto86MenuItemIds: [],
      };
    }

    const now = Date.now();
    if (input.status === "declined") {
      const reason = input.reason || "Declined by staff";
      tx.update(qrOrders)
        .set({
          status: "declined",
          declineReason: reason,
          decidedById: auth.member.id,
          decidedAt: now,
        })
        .where(eq(qrOrders.id, existing.id))
        .run();

      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        kind: "qr_order_declined",
        entityType: "qr_order",
        entityId: existing.id,
        amount: existing.total,
        reason,
        summary: `Declined QR order #${existing.orderNo} for Table ${existing.tableNo}`,
      });

      const updated = tx.select().from(qrOrders).where(eq(qrOrders.id, existing.id)).get()!;
      const [hydrated] = hydrateQrOrders(tx, [updated]);
      return {
        branchId: auth.branchId,
        tableId: null,
        tableNo: existing.tableNo,
        order: hydrated,
        already: false,
        createdNewPosOrder: false,
        posOrder: null,
        tickets: [],
        printWarnings: [],
        auto86MenuItemIds: [],
      };
    }

    const table = findBranchTable(tx, auth.branchId, existing.tableNo);
    if (!table) {
      throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${existing.tableNo}" not found`);
    }

    const settingsRow = getSettingsRow(tx, auth.branchId);
    const storedLines = parseJsonArray<StoredQrLine>(existing.linesJson);
    const materialized = materializeQrOrderIntoPosTx(tx, {
      branchId: auth.branchId,
      table,
      qrOrderId: existing.id,
      guests: existing.guests,
      guestName: existing.guestName,
      note: existing.note,
      waiterName: existing.waiterName,
      lines: storedLines,
      actorId: auth.member.id,
      settingsRow,
    });

    tx.update(qrOrders)
      .set({
        status: "accepted",
        linkedOrderId: materialized.posOrder.id,
        decidedById: auth.member.id,
        decidedAt: now,
      })
      .where(eq(qrOrders.id, existing.id))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "qr_order_accepted",
      entityType: "qr_order",
      entityId: existing.id,
      amount: existing.total,
      summary: `Accepted QR order #${existing.orderNo} for Table ${table.tableNo} -> Bill #${materialized.posOrder.billNo}`,
      meta: {
        tableNo: table.tableNo,
        linkedOrderId: materialized.posOrder.id,
        ticketCount: materialized.tickets.length,
      },
    });

    const updated = tx.select().from(qrOrders).where(eq(qrOrders.id, existing.id)).get()!;
    const [hydrated] = hydrateQrOrders(
      tx,
      [updated],
      new Map([[existing.id, materialized.roundNo]]),
    );
    return {
      branchId: auth.branchId,
      tableId: table.id,
      tableNo: table.tableNo,
      order: hydrated,
      already: false,
      createdNewPosOrder: materialized.createdNewPosOrder,
      posOrder: materialized.posOrder,
      tickets: materialized.tickets,
      printWarnings: [],
      auto86MenuItemIds: materialized.auto86MenuItemIds,
    };
  });

  if (!result.already && result.auto86MenuItemIds.length > 0) {
    publishPosEvent(auth.branchId, "menu.updated", {
      reason: "auto_86",
      menuItemIds: result.auto86MenuItemIds,
    });
    publishPosEvent(auth.branchId, "notification.created", {
      kind: "menu_auto_86",
      menuItemIds: result.auto86MenuItemIds,
    });
  }

  return result;
}

export interface CreateQrRequestResult {
  branchId: string;
  tableId: string;
  tableNo: string;
  request: QrRequest;
  deduplicated: boolean;
  tableUpdated: boolean;
  tableStatus: DiningTableRow["status"];
  notificationCreated: boolean;
  notificationKind: "qr_bill_request" | "qr_waiter_call" | null;
}

/**
 * Guest calls a waiter or asks for the bill (`POST /api/qr/requests`).
 * Requires a valid table QR token (`403 INVALID_TABLE_TOKEN`), enforces an active open bill
 * on `kind: "bill"` (`409 NO_ACTIVE_BILL`), transitions table status to `"billing"`,
 * inserts a persistent notification row, and deduplicates active calls.
 */
export function createQrRequest(
  db: PosDb,
  opts: { input: CreateQrRequestInput },
): CreateQrRequestResult {
  const { input } = opts;

  return db.transaction((tx) => {
    const table = resolveVerifiedTable(tx, {
      token: input.tableToken ?? input.token,
      requestedTable: input.table ?? input.t,
    });

    if (input.kind === "bill") {
      const activeOrder = table.activeOrderId
        ? tx
            .select({ id: orders.id, status: orders.status })
            .from(orders)
            .where(
              and(
                eq(orders.id, table.activeOrderId),
                eq(orders.branchId, table.branchId),
              ),
            )
            .get()
        : undefined;
      if (!activeOrder || (activeOrder.status !== "open" && activeOrder.status !== "parked")) {
        throw new ApiError(
          409,
          "NO_ACTIVE_BILL",
          "There is no open bill for this table yet. Call a waiter if you need help.",
        );
      }
    }

    const existingOpen = tx
      .select()
      .from(qrRequests)
      .where(
        and(
          eq(qrRequests.branchId, table.branchId),
          eq(qrRequests.tableNo, table.tableNo),
          eq(qrRequests.kind, input.kind),
          eq(qrRequests.done, 0),
        ),
      )
      .get();

    if (existingOpen) {
      return {
        branchId: table.branchId,
        tableId: table.id,
        tableNo: table.tableNo,
        request: toQrRequestDto(existingOpen),
        deduplicated: true,
        tableUpdated: false,
        tableStatus: table.status,
        notificationCreated: false,
        notificationKind: null,
      };
    }

    let waiterName: string | null = null;
    if (input.waiter) {
      const waiterRow = tx
        .select({ name: staffMembers.name })
        .from(staffMembers)
        .where(
          and(
            eq(staffMembers.branchId, table.branchId),
            eq(staffMembers.name, input.waiter),
            eq(staffMembers.role, "waiter"),
            eq(staffMembers.active, 1),
            isNull(staffMembers.deletedAt),
          ),
        )
        .get();
      waiterName = waiterRow?.name ?? null;
    }

    const id = newId();
    const now = Date.now();
    tx.insert(qrRequests)
      .values({
        id,
        branchId: table.branchId,
        tableNo: table.tableNo,
        kind: input.kind,
        waiterName,
        done: 0,
        createdAt: now,
      })
      .run();

    let tableUpdated = false;
    let tableStatus: DiningTableRow["status"] = table.status;
    if (input.kind === "bill" && table.status !== "billing") {
      tx.update(diningTables)
        .set({ status: "billing", updatedAt: now })
        .where(eq(diningTables.id, table.id))
        .run();
      tableUpdated = true;
      tableStatus = "billing";
    }

    const notificationKind =
      input.kind === "bill" ? "qr_bill_request" : "qr_waiter_call";
    const notifRes = tx
      .insert(notifications)
      .values({
        id: newId(),
        branchId: table.branchId,
        kind: notificationKind,
        severity: input.kind === "bill" ? "warn" : "info",
        title:
          input.kind === "bill"
            ? `Table ${table.tableNo} asked for the bill`
            : `Table ${table.tableNo} called a waiter`,
        body: waiterName
          ? `Assigned to ${waiterName} · from QR menu`
          : "From the table QR menu",
        href: "/waiter",
        entityType: "qr_request",
        entityId: id,
        dedupKey: `qr_request:${id}`,
        targetRolesJson: JSON.stringify(["manager", "cashier", "waiter"]),
        createdAt: now,
      })
      .onConflictDoNothing()
      .run();

    const created = tx.select().from(qrRequests).where(eq(qrRequests.id, id)).get()!;
    return {
      branchId: table.branchId,
      tableId: table.id,
      tableNo: table.tableNo,
      request: toQrRequestDto(created),
      deduplicated: false,
      tableUpdated,
      tableStatus,
      notificationCreated: notifRes.changes > 0,
      notificationKind,
    };
  });
}

/** Staff marks a guest waiter/bill call as done (`PATCH /api/qr/requests/[id]/done`). */
export function markQrRequestDone(
  db: PosDb,
  opts: { branchId: string; actorId: string; requestId: string },
): { request: QrRequest; notificationResolved: boolean } {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(qrRequests)
      .where(and(eq(qrRequests.id, opts.requestId), eq(qrRequests.branchId, opts.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "QR_REQUEST_NOT_FOUND", `QR request "${opts.requestId}" not found`);
    }

    const now = Date.now();
    if (existing.done === 0) {
      tx.update(qrRequests).set({ done: 1 }).where(eq(qrRequests.id, existing.id)).run();
    }

    const notifRes = tx
      .update(notifications)
      .set({ resolvedAt: now })
      .where(
        and(
          eq(notifications.branchId, opts.branchId),
          eq(notifications.dedupKey, `qr_request:${existing.id}`),
          isNull(notifications.resolvedAt),
        ),
      )
      .run();

    const updated = tx.select().from(qrRequests).where(eq(qrRequests.id, existing.id)).get()!;
    return {
      request: toQrRequestDto(updated),
      notificationResolved: notifRes.changes > 0,
    };
  });
}

/**
 * Rotates a table's stable QR token (`dining_tables.qr_token`) so lost or abused printed
 * stickers are revoked immediately (`403 INVALID_TABLE_TOKEN`).
 */
export function rotateTableQrToken(
  db: PosDb,
  opts: { branchId: string; actorId: string; tableId: string },
): { id: string; branchId: string; tableNo: string; qrToken: string; rotatedAt: number } {
  return db.transaction((tx) => {
    const table = findBranchTable(tx, opts.branchId, opts.tableId);
    if (!table) {
      throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${opts.tableId}" not found`);
    }

    const now = Date.now();
    const nextToken = `qr-${opts.branchId}-${table.tableNo.toLowerCase()}-${randomBytes(12).toString("base64url")}`;

    tx.update(diningTables)
      .set({ qrToken: nextToken, updatedAt: now })
      .where(eq(diningTables.id, table.id))
      .run();

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "table_qr_rotated",
      entityType: "dining_table",
      entityId: table.id,
      summary: `Rotated QR token for Table ${table.tableNo} (previous sticker revoked)`,
      meta: { tableNo: table.tableNo },
    });

    return {
      id: table.id,
      branchId: opts.branchId,
      tableNo: table.tableNo,
      qrToken: nextToken,
      rotatedAt: now,
    };
  });
}
