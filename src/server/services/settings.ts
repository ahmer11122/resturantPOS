import { eq } from "drizzle-orm";
import { ALL_PERMS, ALL_ROLES, parsePermList, parseRolePerms, type RolePermsMap } from "@/lib/permissions";
import type { OrderKind } from "@/lib/settings";
import type { PatchBranchInput, PatchSettingsInput } from "@/lib/validators/settings";
import type { PosDb, PosDbOrTx } from "@/server/db";
import { branches, settings, type BranchRow, type SettingsRow } from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";

export interface BranchSecurityConfig {
  pinVoids: boolean;
  voidLimit: number;
  maxCashierDiscountPct: number;
  refundsNeedManager: boolean;
  drawerNeedsPin: boolean;
  reprintNeedsPin: boolean;
  idleLockMins: number;
  pinLength: 4 | 6;
  maskPhones: boolean;
}

/** Reads branch security enforcement settings safely (usable inside or outside sync transactions). */
export function getBranchSecurityConfig(db: PosDbOrTx, branchId: string): BranchSecurityConfig {
  const row = db
    .select({ securityConfigJson: settings.securityConfigJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const raw = safeJsonObject(row?.securityConfigJson);
  return {
    pinVoids: raw.pinVoids !== false,
    voidLimit: typeof raw.voidLimit === "number" && Number.isFinite(raw.voidLimit) ? Math.max(0, raw.voidLimit) : 500,
    maxCashierDiscountPct:
      typeof raw.maxCashierDiscountPct === "number" && Number.isFinite(raw.maxCashierDiscountPct)
        ? Math.min(100, Math.max(0, raw.maxCashierDiscountPct))
        : 20,
    refundsNeedManager: raw.refundsNeedManager !== false,
    drawerNeedsPin: raw.drawerNeedsPin !== false,
    reprintNeedsPin: raw.reprintNeedsPin !== false,
    idleLockMins: typeof raw.idleLockMins === "number" && Number.isFinite(raw.idleLockMins) ? Math.max(0, raw.idleLockMins) : 5,
    pinLength: raw.pinLength === 6 ? 6 : 4,
    maskPhones: raw.maskPhones !== false,
  };
}

export interface BranchSettingsDto {
  id: string;
  branchId: string;
  restaurantName: string;
  legalName: string;
  phone: string;
  email: string;
  ntn: string;
  praNo: string;
  logoUrl: string;
  dayClosesAt: string;
  deductOn: "sent" | "paid";
  taxAuthority: string;
  taxCashBps: number;
  taxCardBps: number;
  taxInclusive: boolean;
  serviceEnabled: boolean;
  serviceRateBps: number;
  serviceOn: OrderKind[];
  deliveryFee: number;
  freeDeliveryAbove: number;
  packagingEnabled: boolean;
  packagingFee: number;
  roundMode: "off" | "1" | "5" | "10";
  receiptConfig: Record<string, unknown>;
  securityConfig: Record<string, unknown> & { rolePerms: RolePermsMap };
  prefs: Record<string, unknown>;
  updatedAt: number;
  branch: {
    id: string;
    code: string;
    name: string;
    address: string;
    phone: string;
    opensAt: string;
    closesAt: string;
    isOpen: boolean;
    updatedAt: number;
  };
}

function safeJsonObject(raw: string | null | undefined): Record<string, unknown> {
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

function safeServiceOn(raw: string | null | undefined): OrderKind[] {
  if (!raw) return ["dine"];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ["dine"];
    return parsed.filter((x): x is OrderKind => x === "dine" || x === "take" || x === "del");
  } catch {
    return ["dine"];
  }
}

function toDto(row: SettingsRow, branch: BranchRow): BranchSettingsDto {
  const securityRaw = safeJsonObject(row.securityConfigJson);
  return {
    id: row.id,
    branchId: row.branchId,
    restaurantName: row.restaurantName,
    legalName: row.legalName,
    phone: row.phone,
    email: row.email,
    ntn: row.ntn,
    praNo: row.praNo,
    logoUrl: row.logoUrl,
    dayClosesAt: row.dayClosesAt,
    deductOn: row.deductOn,
    taxAuthority: row.taxAuthority,
    taxCashBps: row.taxCashBps,
    taxCardBps: row.taxCardBps,
    taxInclusive: row.taxInclusive === 1,
    serviceEnabled: row.serviceEnabled === 1,
    serviceRateBps: row.serviceRateBps,
    serviceOn: safeServiceOn(row.serviceOnJson),
    deliveryFee: row.deliveryFee,
    freeDeliveryAbove: row.freeDeliveryAbove,
    packagingEnabled: row.packagingEnabled === 1,
    packagingFee: row.packagingFee,
    roundMode: row.roundMode,
    receiptConfig: safeJsonObject(row.receiptConfigJson),
    securityConfig: {
      ...securityRaw,
      rolePerms: parseRolePerms(row.securityConfigJson),
    },
    prefs: safeJsonObject(row.prefsJson),
    updatedAt: row.updatedAt,
    branch: {
      id: branch.id,
      code: branch.code,
      name: branch.name,
      address: branch.address,
      phone: branch.phone,
      opensAt: branch.opensAt,
      closesAt: branch.closesAt,
      isOpen: branch.isOpen === 1,
      updatedAt: branch.updatedAt,
    },
  };
}

export function getBranchSettings(db: PosDb, branchId: string): BranchSettingsDto {
  const row = db.select().from(settings).where(eq(settings.branchId, branchId)).get();
  const branch = db.select().from(branches).where(eq(branches.id, branchId)).get();
  if (!row || !branch) {
    throw new ApiError(404, "SETTINGS_NOT_FOUND", `Settings not found for branch "${branchId}"`);
  }
  return toDto(row, branch);
}

export function patchBranchSettings(
  db: PosDb,
  opts: { branchId: string; actorId: string; patch: PatchSettingsInput },
): BranchSettingsDto {
  return db.transaction((tx) => {
    const existing = tx.select().from(settings).where(eq(settings.branchId, opts.branchId)).get();
    const branch = tx.select().from(branches).where(eq(branches.id, opts.branchId)).get();
    if (!existing || !branch) {
      throw new ApiError(404, "SETTINGS_NOT_FOUND", `Settings not found for branch "${opts.branchId}"`);
    }

    const p = opts.patch;
    const now = Date.now();
    const nextReceipt = p.receiptConfig
      ? { ...safeJsonObject(existing.receiptConfigJson), ...p.receiptConfig }
      : safeJsonObject(existing.receiptConfigJson);

    const existingSecurity = safeJsonObject(existing.securityConfigJson);
    const existingRolePerms = parseRolePerms(existing.securityConfigJson);
    let nextRolePerms: RolePermsMap = existingRolePerms;
    if (p.securityConfig?.rolePerms) {
      const requestedManager = p.securityConfig.rolePerms.manager;
      if (requestedManager !== undefined) {
        const managerSet = new Set(parsePermList(requestedManager));
        if (managerSet.size !== ALL_PERMS.length || !ALL_PERMS.every((perm) => managerSet.has(perm))) {
          throw new ApiError(
            400,
            "MANAGER_ROLE_LOCKED",
            "Managers must retain all permissions",
          );
        }
      }
      const merged: RolePermsMap = {
        manager: [...ALL_PERMS],
        cashier: [...existingRolePerms.cashier],
        waiter: [...existingRolePerms.waiter],
        host: [...existingRolePerms.host],
        "kitchen-lead": [...existingRolePerms["kitchen-lead"]],
        kitchen: [...existingRolePerms.kitchen],
        rider: [...existingRolePerms.rider],
      };
      for (const role of ALL_ROLES) {
        if (role === "manager") continue;
        const incoming = p.securityConfig.rolePerms[role];
        if (incoming !== undefined) {
          merged[role] = parsePermList(incoming);
        }
      }
      nextRolePerms = merged;
    }

    const nextSecurity: Record<string, unknown> = p.securityConfig
      ? {
          ...existingSecurity,
          ...p.securityConfig,
          rolePerms: nextRolePerms,
        }
      : { ...existingSecurity, rolePerms: existingRolePerms };

    const nextPrefs = p.prefs
      ? { ...safeJsonObject(existing.prefsJson), ...p.prefs }
      : safeJsonObject(existing.prefsJson);

    const updateValues: Partial<typeof settings.$inferInsert> = {
      updatedAt: now,
    };
    if (p.restaurantName !== undefined) updateValues.restaurantName = p.restaurantName;
    if (p.legalName !== undefined) updateValues.legalName = p.legalName;
    if (p.phone !== undefined) updateValues.phone = p.phone;
    if (p.email !== undefined) updateValues.email = p.email;
    if (p.ntn !== undefined) updateValues.ntn = p.ntn;
    if (p.praNo !== undefined) updateValues.praNo = p.praNo;
    if (p.logoUrl !== undefined) updateValues.logoUrl = p.logoUrl;
    if (p.dayClosesAt !== undefined) updateValues.dayClosesAt = p.dayClosesAt;
    if (p.deductOn !== undefined) updateValues.deductOn = p.deductOn;
    if (p.taxAuthority !== undefined) updateValues.taxAuthority = p.taxAuthority;
    if (p.taxCashBps !== undefined) updateValues.taxCashBps = p.taxCashBps;
    if (p.taxCardBps !== undefined) updateValues.taxCardBps = p.taxCardBps;
    if (p.taxInclusive !== undefined) updateValues.taxInclusive = p.taxInclusive ? 1 : 0;
    if (p.serviceEnabled !== undefined) updateValues.serviceEnabled = p.serviceEnabled ? 1 : 0;
    if (p.serviceRateBps !== undefined) updateValues.serviceRateBps = p.serviceRateBps;
    if (p.serviceOn !== undefined) updateValues.serviceOnJson = JSON.stringify(p.serviceOn);
    if (p.deliveryFee !== undefined) updateValues.deliveryFee = p.deliveryFee;
    if (p.freeDeliveryAbove !== undefined) updateValues.freeDeliveryAbove = p.freeDeliveryAbove;
    if (p.packagingEnabled !== undefined) updateValues.packagingEnabled = p.packagingEnabled ? 1 : 0;
    if (p.packagingFee !== undefined) updateValues.packagingFee = p.packagingFee;
    if (p.roundMode !== undefined) updateValues.roundMode = p.roundMode;
    if (p.receiptConfig !== undefined) updateValues.receiptConfigJson = JSON.stringify(nextReceipt);
    if (p.securityConfig !== undefined) updateValues.securityConfigJson = JSON.stringify(nextSecurity);
    if (p.prefs !== undefined) updateValues.prefsJson = JSON.stringify(nextPrefs);

    tx.update(settings).set(updateValues).where(eq(settings.id, existing.id)).run();

    const changedFields = Object.keys(p);
    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "settings_updated",
      entityType: "settings",
      entityId: existing.id,
      summary: `Updated branch settings (${changedFields.join(", ") || "no changes"})`,
      meta: { changedFields },
    });

    const updated = tx.select().from(settings).where(eq(settings.id, existing.id)).get()!;
    return toDto(updated, branch);
  });
}

export function patchBranch(
  db: PosDb,
  opts: { branchId: string; actorId: string; patch: PatchBranchInput },
) {
  return db.transaction((tx) => {
    const existing = tx.select().from(branches).where(eq(branches.id, opts.branchId)).get();
    if (!existing) {
      throw new ApiError(404, "BRANCH_NOT_FOUND", `Branch "${opts.branchId}" not found`);
    }

    const p = opts.patch;
    const now = Date.now();
    const updateValues: Partial<typeof branches.$inferInsert> = { updatedAt: now };
    if (p.name !== undefined) updateValues.name = p.name;
    if (p.address !== undefined) updateValues.address = p.address;
    if (p.phone !== undefined) updateValues.phone = p.phone;
    if (p.opensAt !== undefined) updateValues.opensAt = p.opensAt;
    if (p.closesAt !== undefined) updateValues.closesAt = p.closesAt;
    if (p.isOpen !== undefined) updateValues.isOpen = p.isOpen ? 1 : 0;

    tx.update(branches).set(updateValues).where(eq(branches.id, existing.id)).run();

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "branch_updated",
      entityType: "branch",
      entityId: existing.id,
      summary: `Updated branch "${p.name ?? existing.name}"`,
      meta: { changedFields: Object.keys(p) },
    });

    const updated = tx.select().from(branches).where(eq(branches.id, existing.id)).get()!;
    return {
      id: updated.id,
      code: updated.code,
      name: updated.name,
      address: updated.address,
      phone: updated.phone,
      opensAt: updated.opensAt,
      closesAt: updated.closesAt,
      isOpen: updated.isOpen === 1,
      updatedAt: updated.updatedAt,
    };
  });
}
