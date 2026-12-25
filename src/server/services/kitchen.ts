import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { newId } from "@/lib/id";
import type { KdsStation, RoleId } from "@/lib/permissions";
import type {
  CreatePrinterInput,
  UpdatePrinterInput,
  UpdateTicketInput,
} from "@/lib/validators/kitchen";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  kitchenTickets,
  notifications,
  orders,
  printers,
  settings,
  type KitchenTicketRow,
  type PrinterRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { toTicketDto, type KitchenTicketDto, type TicketItemPayload } from "./orders";

export const UNDO_WINDOW_MS = 30_000;
const MIN_PREP_SAMPLE_COUNT = 3;

export interface KitchenTicketItemDto extends TicketItemPayload {
  done?: boolean;
}

export interface KitchenTicketWithMetaDto extends KitchenTicketDto {
  items: KitchenTicketItemDto[];
  preparingAt: number | null;
  handedAt: number | null;
}

export interface AllDayCountDto {
  name: string;
  station: KdsStation;
  qty: number;
}

export interface KitchenBoardDto {
  tickets: KitchenTicketWithMetaDto[];
  served: KitchenTicketWithMetaDto[];
  allDayCounts: AllDayCountDto[];
  avgPrepSec: number | null;
  completedPrepCount: number;
  lockedStation: KdsStation | null;
  role: RoleId;
  serverNow: number;
}

export interface KitchenTicketMutationResult {
  ticket: KitchenTicketWithMetaDto;
  notificationCreated: boolean;
  notificationResolved: boolean;
}

export interface PrinterDto {
  id: string;
  branchId: string;
  name: string;
  linkType: "LAN" | "USB";
  address: string;
  paperWidth: 58 | 80;
  prints: PrinterRow["prints"];
  kickDrawer: boolean;
  enabled: boolean;
  updatedAt: number;
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(e.code ?? e.cause?.code ?? "");
  const msg = String(e.message ?? e.cause?.message ?? "");
  return code === "SQLITE_CONSTRAINT_UNIQUE" || msg.includes("UNIQUE constraint failed");
}

function parseTicketItems(raw: string | null | undefined): KitchenTicketItemDto[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KitchenTicketItemDto[]) : [];
  } catch {
    return [];
  }
}

function attachKitchenMeta(
  row: KitchenTicketRow,
  orderTotal?: number,
): KitchenTicketWithMetaDto {
  const base = toTicketDto(row, orderTotal);
  return {
    ...base,
    items: parseTicketItems(row.itemsJson),
    preparingAt: row.preparingAt ?? null,
    handedAt: row.handedAt ?? null,
  };
}

function shouldTellWaiterOnBump(tx: PosTx, branchId: string): boolean {
  const row = tx
    .select({ prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  if (!row?.prefsJson) return true;
  try {
    const prefs = JSON.parse(row.prefsJson) as Record<string, unknown>;
    return prefs.bumpTellsWaiter !== false;
  } catch {
    return true;
  }
}

function ensureTicketReadyNotification(
  tx: PosTx,
  branchId: string,
  row: KitchenTicketRow,
  now: number,
): boolean {
  if (row.kind !== "kot" || row.serviceType !== "dine-in") return false;
  if (!shouldTellWaiterOnBump(tx, branchId)) return false;

  const dedupKey = `ticket_ready:${row.id}`;
  const existing = tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.branchId, branchId),
        eq(notifications.dedupKey, dedupKey),
        isNull(notifications.resolvedAt),
      ),
    )
    .get();
  if (existing) return false;

  try {
    tx.insert(notifications)
      .values({
        id: newId(),
        branchId,
        kind: "ticket_ready",
        severity: "info",
        title: `${row.ticketNo} is ready to pick up`,
        body: `${row.sourceLabel} · ${row.station}`,
        href: "/waiter",
        entityType: "kitchen_ticket",
        entityId: row.id,
        dedupKey,
        targetRolesJson: JSON.stringify(["waiter", "host", "manager"]),
        targetMemberId: null,
        createdAt: now,
        resolvedAt: null,
      })
      .run();
    return true;
  } catch (err) {
    if (isUniqueConstraintError(err)) return false;
    throw err;
  }
}

function resolveTicketReadyNotification(
  tx: PosTx,
  branchId: string,
  ticketId: string,
  now: number,
): boolean {
  const res = tx
    .update(notifications)
    .set({ resolvedAt: now })
    .where(
      and(
        eq(notifications.branchId, branchId),
        eq(notifications.dedupKey, `ticket_ready:${ticketId}`),
        isNull(notifications.resolvedAt),
      ),
    )
    .run();
  return res.changes > 0;
}

const STATUS_RANK: Record<KitchenTicketRow["status"], number> = {
  new: 0,
  preparing: 1,
  ready: 2,
  handed: 3,
  served: 4,
};

/** Blocks riders from accessing KDS routes while allowing kitchen, floor, counter, and management staff. */
export function assertKitchenAccess(auth: AuthContext): void {
  if (auth.member.role === "rider") {
    throw new ApiError(403, "FORBIDDEN", "Riders cannot access kitchen display tickets");
  }
}

/**
 * Enforces server-side `kds_station` policy (`05-RBAC-AND-SECURITY.md` Section 2 #3):
 * for `role === "kitchen"`, mutations/prints are strictly restricted to `member.kdsStation`.
 */
export function assertTicketStationAccess(auth: AuthContext, ticketStation: KdsStation): void {
  if (auth.member.role !== "kitchen") return;
  if (!auth.member.kdsStation || auth.member.kdsStation !== ticketStation) {
    throw new ApiError(
      403,
      "STATION_FORBIDDEN",
      `Your KDS station (${auth.member.kdsStation ?? "none"}) cannot modify "${ticketStation}" tickets`,
    );
  }
}

export function toPrinterDto(row: PrinterRow): PrinterDto {
  return {
    id: row.id,
    branchId: row.branchId,
    name: row.name,
    linkType: row.linkType,
    address: row.address,
    paperWidth: row.paperWidth === 58 ? 58 : 80,
    prints: row.prints,
    kickDrawer: row.kickDrawer === 1,
    enabled: row.enabled === 1,
    updatedAt: row.updatedAt,
  };
}

function computeAllDayCounts(tickets: readonly KitchenTicketDto[]): AllDayCountDto[] {
  const totals = new Map<string, AllDayCountDto>();
  for (const ticket of tickets) {
    // Explicitly exclude void_kot and already-cooked tickets from All-Day prep counts
    if (ticket.kind !== "kot") continue;
    if (ticket.status !== "new" && ticket.status !== "preparing") continue;

    for (const item of ticket.items) {
      if (item.qty <= 0) continue;
      const key = `${item.station}::${item.name.toLowerCase()}`;
      const existing = totals.get(key);
      if (existing) {
        existing.qty += item.qty;
      } else {
        totals.set(key, {
          name: item.name,
          station: item.station,
          qty: item.qty,
        });
      }
    }
  }

  return [...totals.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

/**
 * Lists active and recently served kitchen tickets plus server-computed `allDayCounts`.
 * For `role === "kitchen"`, ignores any client `?station=` filter and enforces `member.kdsStation`.
 */
export function listKitchenTickets(
  db: PosDb,
  auth: AuthContext,
  opts: { station?: KdsStation; servedLimit?: number } = {},
): KitchenBoardDto {
  assertKitchenAccess(auth);
  const now = Date.now();
  const isLockedCook = auth.member.role === "kitchen";
  const lockedStation = isLockedCook ? auth.member.kdsStation : null;

  if (isLockedCook && !lockedStation) {
    return {
      tickets: [],
      served: [],
      allDayCounts: [],
      avgPrepSec: null,
      completedPrepCount: 0,
      lockedStation: null,
      role: auth.member.role,
      serverNow: now,
    };
  }

  const effectiveStation = isLockedCook ? lockedStation : (opts.station ?? null);

  const activeFilters = [
    eq(kitchenTickets.branchId, auth.branchId),
    inArray(kitchenTickets.status, ["new", "preparing", "ready", "handed"]),
  ];
  const servedFilters = [
    eq(kitchenTickets.branchId, auth.branchId),
    eq(kitchenTickets.status, "served"),
  ];
  const statsFilters = [
    eq(kitchenTickets.branchId, auth.branchId),
    eq(kitchenTickets.kind, "kot"),
    inArray(kitchenTickets.status, ["ready", "handed", "served"]),
    isNotNull(kitchenTickets.readyAt),
  ];

  if (effectiveStation) {
    activeFilters.push(eq(kitchenTickets.station, effectiveStation));
    servedFilters.push(eq(kitchenTickets.station, effectiveStation));
    statsFilters.push(eq(kitchenTickets.station, effectiveStation));
  }

  const activeRows = db
    .select()
    .from(kitchenTickets)
    .where(and(...activeFilters))
    .orderBy(asc(kitchenTickets.startedAt))
    .all();

  const servedRows = db
    .select()
    .from(kitchenTickets)
    .where(and(...servedFilters))
    .orderBy(desc(kitchenTickets.servedAt), desc(kitchenTickets.startedAt))
    .limit(Math.min(Math.max(opts.servedLimit ?? 12, 1), 50))
    .all();

  const completedForStats = db
    .select({
      startedAt: kitchenTickets.startedAt,
      readyAt: kitchenTickets.readyAt,
    })
    .from(kitchenTickets)
    .where(and(...statsFilters))
    .orderBy(desc(kitchenTickets.readyAt))
    .limit(50)
    .all();

  const validPrepSecs = completedForStats
    .map((r) => (r.readyAt != null ? Math.round((r.readyAt - r.startedAt) / 1000) : 0))
    .filter((sec) => sec > 0);
  const completedPrepCount = validPrepSecs.length;
  const avgPrepSec =
    completedPrepCount >= MIN_PREP_SAMPLE_COUNT
      ? Math.round(validPrepSecs.reduce((sum, sec) => sum + sec, 0) / completedPrepCount)
      : null;

  const orderIds = [...new Set([...activeRows, ...servedRows].map((r) => r.orderId))];
  const orderTotals = new Map<string, number>();
  if (orderIds.length > 0) {
    const orderRows = db
      .select({ id: orders.id, total: orders.total })
      .from(orders)
      .where(and(eq(orders.branchId, auth.branchId), inArray(orders.id, orderIds)))
      .all();
    for (const o of orderRows) {
      orderTotals.set(o.id, o.total);
    }
  }

  const tickets = activeRows.map((row) => attachKitchenMeta(row, orderTotals.get(row.orderId)));
  const served = servedRows.map((row) => attachKitchenMeta(row, orderTotals.get(row.orderId)));

  return {
    tickets,
    served,
    allDayCounts: computeAllDayCounts(tickets),
    avgPrepSec,
    completedPrepCount,
    lockedStation,
    role: auth.member.role,
    serverNow: now,
  };
}

export function getKitchenTicketById(
  tx: PosDbOrTx,
  auth: AuthContext,
  ticketId: string,
): KitchenTicketWithMetaDto {
  assertKitchenAccess(auth);
  const row = tx
    .select()
    .from(kitchenTickets)
    .where(and(eq(kitchenTickets.id, ticketId), eq(kitchenTickets.branchId, auth.branchId)))
    .get();
  if (!row) {
    throw new ApiError(404, "TICKET_NOT_FOUND", `Kitchen ticket "${ticketId}" not found`);
  }
  assertTicketStationAccess(auth, row.station);
  return attachKitchenMeta(row);
}

/**
 * Advances, toggles item completion, recalls (from served or handed), or performs a 30-second
 * Undo Bump (`undo: true`) on a kitchen ticket. Runs synchronously inside `better-sqlite3`,
 * persists `preparingAt` and `handedAt` directly in SQLite, and returns notification flags
 * so routes publish SSE events strictly AFTER commit.
 */
export function updateKitchenTicketStatusWithEvents(
  db: PosDb,
  opts: { auth: AuthContext; ticketId: string; input: UpdateTicketInput },
): KitchenTicketMutationResult {
  const { auth, ticketId, input } = opts;
  assertKitchenAccess(auth);

  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(kitchenTickets)
      .where(and(eq(kitchenTickets.id, ticketId), eq(kitchenTickets.branchId, auth.branchId)))
      .get();
    if (!row) {
      throw new ApiError(404, "TICKET_NOT_FOUND", `Kitchen ticket "${ticketId}" not found`);
    }
    assertTicketStationAccess(auth, row.station);

    const now = Date.now();
    let notificationCreated = false;
    let notificationResolved = false;

    if (input.toggleItemIndex !== undefined) {
      if (row.kind === "void_kot") {
        throw new ApiError(409, "CANNOT_TOGGLE_ITEM", "Void KOT items cannot be ticked off");
      }
      if (row.status === "served") {
        throw new ApiError(409, "CANNOT_TOGGLE_ITEM", "Served tickets cannot be modified");
      }
      const items = parseTicketItems(row.itemsJson);
      const idx = input.toggleItemIndex;
      if (idx < 0 || idx >= items.length) {
        throw new ApiError(400, "INVALID_ITEM_INDEX", `Item index ${idx} is out of range`);
      }
      items[idx] = { ...items[idx]!, done: !items[idx]!.done };
      const allDone = items.length > 0 && items.every((item) => item.done === true);
      const autoReady =
        allDone && (row.status === "new" || row.status === "preparing");

      tx.update(kitchenTickets)
        .set({
          itemsJson: JSON.stringify(items),
          ...(autoReady
            ? {
                status: "ready" as const,
                preparingAt: row.preparingAt ?? now,
                readyAt: row.readyAt ?? now,
              }
            : {}),
        })
        .where(eq(kitchenTickets.id, ticketId))
        .run();

      const updated = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
      if (autoReady) {
        notificationCreated = ensureTicketReadyNotification(tx, auth.branchId, updated, now);
      }
      return {
        ticket: attachKitchenMeta(updated),
        notificationCreated,
        notificationResolved,
      };
    }

    if (input.undo) {
      let nextStatus: KitchenTicketRow["status"];
      let nextPreparingAt = row.preparingAt;
      let nextReadyAt = row.readyAt;
      let nextHandedAt = row.handedAt;
      let nextServedAt = row.servedAt;

      if (row.status === "served") {
        if (row.servedAt == null || now - row.servedAt > UNDO_WINDOW_MS) {
          throw new ApiError(409, "UNDO_WINDOW_EXPIRED", "30-second undo window has expired");
        }
        nextStatus = "ready";
        nextServedAt = null;
        nextHandedAt = null;
      } else if (row.status === "handed") {
        const refAt = row.handedAt ?? row.readyAt;
        if (refAt == null || now - refAt > UNDO_WINDOW_MS) {
          throw new ApiError(409, "UNDO_WINDOW_EXPIRED", "30-second undo window has expired");
        }
        nextStatus = "ready";
        nextHandedAt = null;
      } else if (row.status === "ready") {
        if (row.readyAt == null || now - row.readyAt > UNDO_WINDOW_MS) {
          throw new ApiError(409, "UNDO_WINDOW_EXPIRED", "30-second undo window has expired");
        }
        nextStatus = "preparing";
        nextReadyAt = null;
        nextHandedAt = null;
      } else if (row.status === "preparing") {
        const refAt = row.preparingAt ?? row.startedAt;
        if (now - refAt > UNDO_WINDOW_MS) {
          throw new ApiError(409, "UNDO_WINDOW_EXPIRED", "30-second undo window has expired");
        }
        nextStatus = "new";
        nextPreparingAt = null;
      } else {
        throw new ApiError(400, "CANNOT_UNDO", "Ticket is already in initial state");
      }

      tx.update(kitchenTickets)
        .set({
          status: nextStatus,
          preparingAt: nextPreparingAt,
          readyAt: nextReadyAt,
          handedAt: nextHandedAt,
          servedAt: nextServedAt,
        })
        .where(eq(kitchenTickets.id, ticketId))
        .run();

      const updated = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
      if (nextStatus === "ready") {
        notificationCreated = ensureTicketReadyNotification(tx, auth.branchId, updated, now);
      } else {
        notificationResolved = resolveTicketReadyNotification(tx, auth.branchId, ticketId, now);
      }

      return {
        ticket: attachKitchenMeta(updated),
        notificationCreated,
        notificationResolved,
      };
    }

    const targetStatus = input.status!;
    if (targetStatus === row.status) {
      return {
        ticket: attachKitchenMeta(row),
        notificationCreated: false,
        notificationResolved: false,
      };
    }

    // Explicit recall from served or handed history back to ready
    if (
      input.recall &&
      (row.status === "served" || row.status === "handed") &&
      targetStatus === "ready"
    ) {
      tx.update(kitchenTickets)
        .set({
          status: "ready",
          readyAt: row.readyAt ?? now,
          handedAt: null,
          servedAt: null,
        })
        .where(eq(kitchenTickets.id, ticketId))
        .run();
      const updated = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
      notificationCreated = ensureTicketReadyNotification(tx, auth.branchId, updated, now);
      return {
        ticket: attachKitchenMeta(updated),
        notificationCreated,
        notificationResolved: false,
      };
    }

    // Normal transitions must move forward (void_kot may jump straight to served to acknowledge)
    if (STATUS_RANK[targetStatus] < STATUS_RANK[row.status]) {
      throw new ApiError(
        409,
        "INVALID_TICKET_TRANSITION",
        `Cannot move ticket from "${row.status}" backwards to "${targetStatus}" without undo`,
      );
    }

    const nextPreparingAt =
      targetStatus === "preparing" ||
      targetStatus === "ready" ||
      targetStatus === "handed" ||
      targetStatus === "served"
        ? (row.preparingAt ?? now)
        : row.preparingAt;
    const nextReadyAt =
      targetStatus === "ready" || targetStatus === "handed" || targetStatus === "served"
        ? (row.readyAt ?? now)
        : row.readyAt;
    const nextHandedAt =
      targetStatus === "handed" ? now : row.handedAt;
    const nextServedAt = targetStatus === "served" ? now : row.servedAt;

    const markAllItemsDone =
      row.kind === "kot" &&
      (targetStatus === "ready" || targetStatus === "handed" || targetStatus === "served");
    const nextItemsJson = markAllItemsDone
      ? JSON.stringify(parseTicketItems(row.itemsJson).map((item) => ({ ...item, done: true })))
      : row.itemsJson;

    tx.update(kitchenTickets)
      .set({
        status: targetStatus,
        preparingAt: nextPreparingAt,
        readyAt: nextReadyAt,
        handedAt: nextHandedAt,
        servedAt: nextServedAt,
        itemsJson: nextItemsJson,
      })
      .where(eq(kitchenTickets.id, ticketId))
      .run();

    const updated = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
    if (targetStatus === "ready") {
      notificationCreated = ensureTicketReadyNotification(tx, auth.branchId, updated, now);
    } else if (targetStatus === "served") {
      notificationResolved = resolveTicketReadyNotification(tx, auth.branchId, ticketId, now);
    }

    return {
      ticket: attachKitchenMeta(updated),
      notificationCreated,
      notificationResolved,
    };
  });
}

export function updateKitchenTicketStatus(
  db: PosDb,
  opts: { auth: AuthContext; ticketId: string; input: UpdateTicketInput },
): KitchenTicketWithMetaDto {
  return updateKitchenTicketStatusWithEvents(db, opts).ticket;
}

/**
 * Atomically claims (or releases) a kitchen ticket for waiter pickup.
 * Uses a conditional `WHERE claimed_by_id IS NULL` update inside a sync SQLite tx so two waiters
 * cannot claim the same order concurrently.
 */
export function claimKitchenTicket(
  db: PosDb,
  opts: { auth: AuthContext; ticketId: string; release?: boolean },
): KitchenTicketWithMetaDto {
  const { auth, ticketId, release } = opts;
  assertKitchenAccess(auth);

  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(kitchenTickets)
      .where(and(eq(kitchenTickets.id, ticketId), eq(kitchenTickets.branchId, auth.branchId)))
      .get();
    if (!row) {
      throw new ApiError(404, "TICKET_NOT_FOUND", `Kitchen ticket "${ticketId}" not found`);
    }
    assertTicketStationAccess(auth, row.station);

    if (release) {
      if (row.claimedById === null) {
        return attachKitchenMeta(row);
      }
      if (row.claimedById !== auth.member.id && auth.member.role !== "manager") {
        throw new ApiError(
          403,
          "FORBIDDEN",
          `Only ${row.claimedByName ?? "the waiter who picked this up"} or a manager can release it`,
        );
      }
      tx.update(kitchenTickets)
        .set({
          claimedById: null,
          claimedByName: null,
          claimedAt: null,
        })
        .where(and(eq(kitchenTickets.id, ticketId), eq(kitchenTickets.branchId, auth.branchId)))
        .run();

      const updated = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
      return attachKitchenMeta(updated);
    }

    if (row.status === "served") {
      throw new ApiError(409, "ALREADY_SERVED", "Ticket has already been served");
    }

    const now = Date.now();
    const res = tx
      .update(kitchenTickets)
      .set({
        claimedById: auth.member.id,
        claimedByName: auth.member.name,
        claimedAt: now,
      })
      .where(
        and(
          eq(kitchenTickets.id, ticketId),
          eq(kitchenTickets.branchId, auth.branchId),
          isNull(kitchenTickets.claimedById),
        ),
      )
      .run();

    if (res.changes === 0) {
      const current = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
      if (current.claimedById === auth.member.id) {
        return attachKitchenMeta(current);
      }
      throw new ApiError(
        409,
        "ALREADY_CLAIMED",
        `Already picked up by ${current.claimedByName ?? "another waiter"}`,
        {
          claimedById: current.claimedById,
          claimedByName: current.claimedByName,
          claimedAt: current.claimedAt,
        },
      );
    }

    const updated = tx.select().from(kitchenTickets).where(eq(kitchenTickets.id, ticketId)).get()!;
    return attachKitchenMeta(updated);
  });
}

/* ------------------------------------------------------------ Printers CRUD */

export function listPrinters(db: PosDb, branchId: string): PrinterDto[] {
  const rows = db
    .select()
    .from(printers)
    .where(eq(printers.branchId, branchId))
    .orderBy(asc(printers.name))
    .all();
  return rows.map(toPrinterDto);
}

export function getPrinterById(tx: PosDbOrTx, branchId: string, id: string): PrinterRow {
  const row = tx
    .select()
    .from(printers)
    .where(and(eq(printers.id, id), eq(printers.branchId, branchId)))
    .get();
  if (!row) {
    throw new ApiError(404, "PRINTER_NOT_FOUND", `Printer "${id}" not found`);
  }
  return row;
}

export function createPrinter(db: PosDb, auth: AuthContext, input: CreatePrinterInput): PrinterDto {
  return db.transaction((tx) => {
    const id = newId();
    const now = Date.now();
    tx.insert(printers)
      .values({
        id,
        branchId: auth.branchId,
        name: input.name,
        linkType: input.linkType,
        address: input.address,
        paperWidth: input.paperWidth,
        prints: input.prints,
        kickDrawer: input.kickDrawer ? 1 : 0,
        enabled: input.enabled ? 1 : 0,
        updatedAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "printer_created",
      entityType: "printer",
      entityId: id,
      summary: `Added printer "${input.name}" (${input.prints}, ${input.paperWidth}mm ${input.linkType})`,
      meta: { prints: input.prints, paperWidth: input.paperWidth, linkType: input.linkType },
    });

    return toPrinterDto(getPrinterById(tx, auth.branchId, id));
  });
}

export function updatePrinter(
  db: PosDb,
  auth: AuthContext,
  id: string,
  input: UpdatePrinterInput,
): PrinterDto {
  return db.transaction((tx) => {
    const existing = getPrinterById(tx, auth.branchId, id);
    const now = Date.now();

    tx.update(printers)
      .set({
        name: input.name ?? existing.name,
        linkType: input.linkType ?? existing.linkType,
        address: input.address ?? existing.address,
        paperWidth: input.paperWidth ?? existing.paperWidth,
        prints: input.prints ?? existing.prints,
        kickDrawer: input.kickDrawer !== undefined ? (input.kickDrawer ? 1 : 0) : existing.kickDrawer,
        enabled: input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled,
        updatedAt: now,
      })
      .where(eq(printers.id, id))
      .run();

    const updated = getPrinterById(tx, auth.branchId, id);
    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "printer_updated",
      entityType: "printer",
      entityId: id,
      summary: `Updated printer "${updated.name}"`,
      meta: { enabled: updated.enabled === 1, paperWidth: updated.paperWidth, address: updated.address },
    });

    return toPrinterDto(updated);
  });
}

export function deletePrinter(db: PosDb, auth: AuthContext, id: string): { id: string } {
  return db.transaction((tx) => {
    const existing = getPrinterById(tx, auth.branchId, id);
    tx.delete(printers).where(eq(printers.id, id)).run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "printer_deleted",
      entityType: "printer",
      entityId: id,
      summary: `Deleted printer "${existing.name}"`,
    });

    return { id };
  });
}
