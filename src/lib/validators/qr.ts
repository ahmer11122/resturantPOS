import { z } from "zod";

export const qrPickInputSchema = z
  .object({
    itemId: z.string().trim().min(1).max(64).optional(),
    menuItemId: z.string().trim().min(1).max(64).optional(),
    variantId: z.string().trim().min(1).max(64).optional(),
    modifierIds: z.array(z.string().trim().min(1).max(64)).max(30).optional().default([]),
    addOnIds: z.array(z.string().trim().min(1).max(64)).max(30).optional().default([]),
    qty: z.number().int().min(1).max(50),
    note: z.string().trim().max(140).optional().default(""),
  })
  .refine((v) => Boolean(v.itemId || v.menuItemId), {
    message: "Dish itemId is required",
    path: ["itemId"],
  })
  .transform((v) => ({
    itemId: (v.itemId ?? v.menuItemId)!,
    variantId: v.variantId,
    modifierIds: v.modifierIds,
    addOnIds: v.addOnIds,
    qty: v.qty,
    note: v.note,
  }));

export const createQrOrderSchema = z.object({
  tableToken: z.string().trim().max(128).optional(),
  token: z.string().trim().max(128).optional(),
  table: z.string().trim().max(20).optional(),
  t: z.string().trim().max(20).optional(),
  guests: z.number().int().min(1).max(30).optional().default(2),
  waiter: z.string().trim().max(60).optional().default(""),
  name: z.string().trim().max(40).optional().default(""),
  note: z.string().trim().max(200).optional().default(""),
  items: z.array(qrPickInputSchema).min(1).max(60),
});

export const decideQrOrderSchema = z.object({
  status: z.enum(["accepted", "declined"]),
  reason: z.string().trim().max(140).optional().default(""),
});

export const createQrRequestSchema = z.object({
  tableToken: z.string().trim().max(128).optional(),
  token: z.string().trim().max(128).optional(),
  table: z.string().trim().max(20).optional(),
  t: z.string().trim().max(20).optional(),
  kind: z.enum(["waiter", "bill"]),
  waiter: z.string().trim().max(60).optional().default(""),
});

export type QrPickInput = z.infer<typeof qrPickInputSchema>;
export type CreateQrOrderInput = z.infer<typeof createQrOrderSchema>;
export type DecideQrOrderInput = z.infer<typeof decideQrOrderSchema>;
export type CreateQrRequestInput = z.infer<typeof createQrRequestSchema>;
