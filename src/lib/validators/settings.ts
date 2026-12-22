import { z } from "zod";
import { ALL_PERMS, ALL_ROLES } from "@/lib/permissions";

const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM");

const rolePermsPatchSchema = z
  .partialRecord(
    z.enum(ALL_ROLES as [string, ...string[]]),
    z.array(z.enum(ALL_PERMS as [string, ...string[]])),
  )
  .optional();

export const securityConfigPatchSchema = z
  .object({
    rolePerms: rolePermsPatchSchema,
    maxCashierDiscountPct: z.number().min(0).max(100).optional(),
    pinVoids: z.boolean().optional(),
    voidLimit: z.number().int().min(0).optional(),
    refundsNeedManager: z.boolean().optional(),
    drawerNeedsPin: z.boolean().optional(),
    reprintNeedsPin: z.boolean().optional(),
    idleLockMins: z.number().int().min(0).max(240).optional(),
    pinLength: z.union([z.literal(4), z.literal(6)]).optional(),
    maskPhones: z.boolean().optional(),
    ownerTwoStep: z.boolean().optional(),
  })
  .catchall(z.unknown());

export const patchSettingsSchema = z.object({
  restaurantName: z.string().trim().min(1).max(120).optional(),
  legalName: z.string().trim().max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z
    .string()
    .trim()
    .max(120)
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address")
    .optional(),
  ntn: z.string().trim().max(40).optional(),
  praNo: z.string().trim().max(40).optional(),
  logoUrl: z.string().trim().max(500).optional(),
  dayClosesAt: hhmmSchema.optional(),
  deductOn: z.enum(["sent", "paid"]).optional(),
  taxAuthority: z.string().trim().min(1).max(20).optional(),
  taxCashBps: z.number().int().min(0).max(10_000).optional(),
  taxCardBps: z.number().int().min(0).max(10_000).optional(),
  taxInclusive: z.boolean().optional(),
  serviceEnabled: z.boolean().optional(),
  serviceRateBps: z.number().int().min(0).max(10_000).optional(),
  serviceOn: z.array(z.enum(["dine", "take", "del"])).optional(),
  deliveryFee: z.number().int().min(0).max(100_000).optional(),
  freeDeliveryAbove: z.number().int().min(0).max(1_000_000).optional(),
  packagingEnabled: z.boolean().optional(),
  packagingFee: z.number().int().min(0).max(100_000).optional(),
  roundMode: z.enum(["off", "1", "5", "10"]).optional(),
  receiptConfig: z.record(z.string(), z.unknown()).optional(),
  securityConfig: securityConfigPatchSchema.optional(),
  prefs: z.record(z.string(), z.unknown()).optional(),
});

export const patchBranchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  address: z.string().trim().max(240).optional(),
  phone: z.string().trim().max(40).optional(),
  opensAt: hhmmSchema.optional(),
  closesAt: hhmmSchema.optional(),
  isOpen: z.boolean().optional(),
});

export type PatchSettingsInput = z.infer<typeof patchSettingsSchema>;
export type PatchBranchInput = z.infer<typeof patchBranchSchema>;
