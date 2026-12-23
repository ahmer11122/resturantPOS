import { z } from "zod";

export const DISPATCH_STATUSES = [
  "pending",
  "assigned",
  "out_for_delivery",
  "delivered",
  "failed",
] as const;

export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export const DISPATCH_TRANSITION_STATUSES = [
  "assigned",
  "out_for_delivery",
  "delivered",
  "failed",
] as const;

export type DispatchTransitionStatus = (typeof DISPATCH_TRANSITION_STATUSES)[number];

export const createDeliveryZoneSchema = z.object({
  name: z.string().trim().min(1, "Zone name is required").max(80),
  fee: z.number().int().min(0, "Fee cannot be negative").max(100_000),
  minOrder: z.number().int().min(0, "Minimum order cannot be negative").max(1_000_000).optional().default(0),
  freeAbove: z.number().int().min(0, "Free delivery threshold cannot be negative").max(5_000_000).nullable().optional().default(null),
  etaMins: z.number().int().min(5, "ETA must be at least 5 minutes").max(240).optional().default(35),
  active: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(10_000).optional().default(0),
});

export type CreateDeliveryZoneInput = z.infer<typeof createDeliveryZoneSchema>;

export const updateDeliveryZoneSchema = z
  .object({
    name: z.string().trim().min(1, "Zone name is required").max(80).optional(),
    fee: z.number().int().min(0, "Fee cannot be negative").max(100_000).optional(),
    minOrder: z.number().int().min(0, "Minimum order cannot be negative").max(1_000_000).optional(),
    freeAbove: z.number().int().min(0, "Free delivery threshold cannot be negative").max(5_000_000).nullable().optional(),
    etaMins: z.number().int().min(5, "ETA must be at least 5 minutes").max(240).optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((v) => Object.values(v).some((val) => val !== undefined), {
    message: "Provide at least one field to update",
  });

export type UpdateDeliveryZoneInput = z.infer<typeof updateDeliveryZoneSchema>;

export const updateDispatchSchema = z
  .object({
    status: z.enum(DISPATCH_TRANSITION_STATUSES),
    riderId: z.string().trim().min(1).max(64).optional(),
    codCollected: z.number().int().min(0, "COD collected cannot be negative").max(50_000_000).nullable().optional(),
    reason: z.string().trim().max(240).optional(),
    note: z.string().trim().max(240).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status === "assigned" && !v.riderId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["riderId"],
        message: "Select a rider to assign this order",
      });
    }
    if (v.status === "failed" && !v.reason?.trim() && !v.note?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Enter a reason or note for the failed delivery",
      });
    }
  });

export type UpdateDispatchInput = z.infer<typeof updateDispatchSchema>;

export const settleRiderCodSchema = z.object({
  riderId: z.string().trim().min(1, "Select a rider").max(64),
  submittedCash: z.number().int().min(0, "Submitted cash cannot be negative").max(50_000_000),
  note: z.string().trim().max(240).optional().default(""),
});

export type SettleRiderCodInput = z.infer<typeof settleRiderCodSchema>;
