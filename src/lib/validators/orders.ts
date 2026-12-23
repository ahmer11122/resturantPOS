import { z } from "zod";
import { stationSchema } from "./menu";

export const serviceTypeSchema = z.enum(["dine-in", "takeaway", "delivery", "foodpanda"]);
export const payWhenSchema = z.enum(["before", "after"]);

export const catalogOrderLineSchema = z.object({
  menuItemId: z.string().trim().min(1).max(64),
  variantId: z.string().trim().min(1).max(64).optional(),
  modifierIds: z.array(z.string().trim().min(1).max(64)).optional().default([]),
  addOnIds: z.array(z.string().trim().min(1).max(64)).optional().default([]),
  qty: z.number().int().min(1).max(200),
  note: z.string().trim().max(240).optional().default(""),
});

export const customOrderLineSchema = z.object({
  customName: z.string().trim().min(1).max(120),
  customPrice: z.number().int().min(1).max(1_000_000),
  station: stationSchema.optional().default("Kitchen"),
  qty: z.number().int().min(1).max(200),
  note: z.string().trim().max(240).optional().default(""),
});

export const orderLineInputSchema = z.union([catalogOrderLineSchema, customOrderLineSchema]);

export const createOrderSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  serviceType: serviceTypeSchema,
  payWhen: payWhenSchema.optional(),
  tableId: z.string().trim().min(1).max(64).optional(),
  tableNo: z.string().trim().min(1).max(20).optional(),
  customerId: z.string().trim().min(1).max(64).optional(),
  customerName: z.string().trim().max(120).optional().default(""),
  guests: z.number().int().min(1).max(60).optional().default(1),
  deliveryPhone: z.string().trim().max(40).optional().default(""),
  deliveryAddress: z.string().trim().max(300).optional().default(""),
  deliveryZoneId: z.string().trim().min(1).max(64).optional(),
  park: z.boolean().optional().default(false),
  sendNow: z.boolean().optional().default(false),
  lines: z.array(orderLineInputSchema).min(1),
});

export const updateOrderSchema = z
  .object({
    serviceType: serviceTypeSchema.optional(),
    payWhen: payWhenSchema.optional(),
    tableId: z.string().trim().min(1).max(64).nullable().optional(),
    tableNo: z.string().trim().min(1).max(20).nullable().optional(),
    guests: z.number().int().min(1).max(60).optional(),
    customerId: z.string().trim().min(1).max(64).nullable().optional(),
    customerName: z.string().trim().max(120).optional(),
    deliveryPhone: z.string().trim().max(40).optional(),
    deliveryAddress: z.string().trim().max(300).optional(),
    deliveryZoneId: z.string().trim().min(1).max(64).nullable().optional(),
    lineNotes: z
      .array(
        z.object({
          lineId: z.string().trim().min(1).max(64),
          note: z.string().trim().max(240),
        }),
      )
      .max(200)
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field to update",
  });

export const sendRoundSchema = z.object({
  lines: z.array(orderLineInputSchema).optional().default([]),
  lineIncrements: z
    .array(
      z.object({
        lineId: z.string().trim().min(1).max(64),
        addQty: z.number().int().min(1).max(200),
      }),
    )
    .optional()
    .default([]),
});

export const orderDiscountSchema = z.object({
  discountPct: z.number().finite().min(0).max(100),
  reason: z.string().trim().max(240).optional(),
});

export const updateOrderLineSchema = z.object({
  qty: z.number().int().min(0).max(200),
  reason: z.string().trim().max(240).optional(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(1).max(240),
});

export const parkOrderSchema = z.object({
  parked: z.boolean(),
});

export type OrderLineInput = z.infer<typeof orderLineInputSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;
export type SendRoundInput = z.infer<typeof sendRoundSchema>;
export type OrderDiscountInput = z.infer<typeof orderDiscountSchema>;
export type UpdateOrderLineInput = z.infer<typeof updateOrderLineSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
