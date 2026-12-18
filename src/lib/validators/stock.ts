import { z } from "zod";

export const stockMovementKindSchema = z.enum([
  "purchase",
  "sale_deduct",
  "waste",
  "return_to_stock",
  "count_adjust",
]);

export const createSupplierSchema = z.object({
  name: z.string().trim().min(1, "Supplier name is required").max(80),
  phone: z.string().trim().max(40).default(""),
  deliveryEveryDays: z.number().int().min(1).max(90).default(2),
  creditTermsDays: z.number().int().min(0).max(180).default(0),
});

export const createStockItemSchema = z.object({
  sku: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1, "Item name is required").max(120),
  category: z.string().trim().max(80).default(""),
  unit: z.string().trim().min(1).max(16).default("kg"),
  location: z.string().trim().min(1).max(80).default("Dry store"),
  supplierId: z.string().trim().min(1).nullable().optional(),
  unitCost: z.number().int().min(0),
  openingQty: z.number().min(0).optional(),
  openingQtyBase: z.number().int().min(0).optional(),
  parLevel: z.number().min(0).optional(),
  minLevel: z.number().min(0).optional(),
  maxLevel: z.number().min(0).optional(),
  reorderQty: z.number().min(0).optional(),
  shelfDays: z.number().int().min(0).max(3650).default(0),
  perishable: z.boolean().default(false),
  track: z.boolean().default(true),
});

export const updateStockItemSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    category: z.string().trim().max(80).optional(),
    unit: z.string().trim().min(1).max(16).optional(),
    location: z.string().trim().min(1).max(80).optional(),
    supplierId: z.string().trim().min(1).nullable().optional(),
    unitCost: z.number().int().min(0).optional(),
    parLevel: z.number().min(0).optional(),
    minLevel: z.number().min(0).optional(),
    maxLevel: z.number().min(0).optional(),
    reorderQty: z.number().min(0).optional(),
    shelfDays: z.number().int().min(0).max(3650).optional(),
    perishable: z.boolean().optional(),
    track: z.boolean().optional(),
    expiresInDays: z.number().int().min(0).max(3650).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update",
  });

export const adjustStockSchema = z
  .object({
    kind: z.enum(["purchase", "waste", "return_to_stock", "count_adjust"]),
    qty: z.number().optional(),
    qtyBase: z.number().int().optional(),
    countedOnHand: z.number().min(0).optional(),
    countedOnHandBase: z.number().int().min(0).optional(),
    unitCost: z.number().int().min(0).optional(),
    reason: z.string().trim().max(300).default(""),
    refType: z.string().trim().min(1).max(64).optional(),
    refId: z.string().trim().min(1).max(128).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.kind === "count_adjust") {
      const hasCount = data.countedOnHand !== undefined || data.countedOnHandBase !== undefined;
      const hasDelta = data.qty !== undefined || data.qtyBase !== undefined;
      if (!hasCount && !hasDelta) {
        ctx.addIssue({
          code: "custom",
          path: ["countedOnHand"],
          message: "Provide countedOnHand/countedOnHandBase or a signed qty delta",
        });
      }
      return;
    }

    const rawQty = data.qtyBase ?? data.qty;
    if (rawQty === undefined || rawQty <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["qty"],
        message: "Quantity must be greater than zero",
      });
    }
  });

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().trim().min(1, "Supplier is required"),
  status: z.enum(["draft", "ordered"]).default("ordered"),
  lines: z
    .array(
      z
        .object({
          stockItemId: z.string().trim().min(1),
          qty: z.number().positive().optional(),
          qtyBase: z.number().int().positive().optional(),
          unitCost: z.number().int().min(0).optional(),
        })
        .refine((l) => l.qty !== undefined || l.qtyBase !== undefined, {
          message: "Each PO line must provide qty or qtyBase",
        }),
    )
    .min(1, "Purchase order requires at least one item"),
});

export const reconcileStockSchema = z.object({
  fix: z.boolean().default(false),
});

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type CreateStockItemInput = z.infer<typeof createStockItemSchema>;
export type UpdateStockItemInput = z.infer<typeof updateStockItemSchema>;
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type ReconcileStockInput = z.infer<typeof reconcileStockSchema>;
