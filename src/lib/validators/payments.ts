import { z } from "zod";
import { ORDER_PAYMENT_METHODS } from "@/lib/pricing";

export const primaryPaymentMethodSchema = z.enum([
  "Cash",
  "Card",
  "JazzCash",
  "Easypaisa",
  "Bank",
  "Account",
  "Foodpanda",
]);

export const allPaymentMethodSchema = z.enum(ORDER_PAYMENT_METHODS);

export const creditRepayMethodSchema = z.enum([
  "Cash",
  "Card",
  "JazzCash",
  "Easypaisa",
  "Bank",
]);

export const splitPaymentLegSchema = z.object({
  method: primaryPaymentMethodSchema,
  amount: z.number().int().min(1).max(50_000_000),
  tendered: z.number().int().min(0).max(50_000_000).optional(),
  referenceNo: z.string().trim().max(80).optional().default(""),
});

export const payOrderSchema = z
  .object({
    method: primaryPaymentMethodSchema.optional(),
    payments: z.array(splitPaymentLegSchema).min(1).max(12).optional(),
    tendered: z.number().int().min(0).max(50_000_000).optional(),
    referenceNo: z.string().trim().max(80).optional().default(""),
    voucherCode: z.string().trim().min(1).max(40).optional(),
    promoCode: z.string().trim().min(1).max(40).optional(),
    discountPct: z.number().finite().min(0).max(100).optional(),
    tipAmount: z.number().int().min(0).max(5_000_000).optional().default(0),
    redeemPoints: z.number().int().min(0).max(5_000_000).optional(),
    customerId: z.string().trim().min(1).max(64).optional(),
  })
  .refine((v) => Boolean(v.method) || Boolean(v.payments?.length), {
    message: "Provide a payment method or split payments",
    path: ["method"],
  });

export const validatePromoSchema = z.object({
  code: z.string().trim().min(1).max(40),
  subtotal: z.number().int().min(0).max(50_000_000).optional(),
});

export const validateVoucherSchema = z.object({
  code: z.string().trim().min(1).max(40),
});

export const createCustomerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(5).max(40),
  area: z.string().trim().max(120).optional().default(""),
  creditLimit: z.number().int().min(0).max(50_000_000).optional().default(0),
});

export const payCustomerCreditSchema = z.object({
  amount: z.number().int().min(1).max(50_000_000),
  method: creditRepayMethodSchema,
  note: z.string().trim().max(240).optional().default(""),
});

export const voidBillSchema = z.object({
  reason: z.string().trim().min(1).max(240),
});

export const refundBillSchema = z.object({
  amount: z.number().int().min(1).max(50_000_000),
  method: allPaymentMethodSchema.optional(),
  originalPaymentId: z.string().trim().min(1).max(64).optional(),
  reason: z.string().trim().min(1).max(240),
});

export const reprintBillSchema = z.object({
  reason: z.string().trim().max(240).optional().default(""),
});

export const openShiftSchema = z.object({
  shiftKind: z.enum(["day", "afternoon", "night"]).optional().default("day"),
  openingFloat: z.number().int().min(0).max(50_000_000).optional().default(0),
  notes: z.string().trim().max(300).optional().default(""),
});

export const cashDrawerMoveSchema = z
  .object({
    kind: z.enum(["cash_in", "cash_out", "no_sale"]),
    amount: z.number().int().min(0).max(50_000_000).optional().default(0),
    reason: z.string().trim().max(240).optional().default(""),
  })
  .refine((v) => (v.kind === "no_sale" ? v.amount === 0 : v.amount > 0), {
    message: "cash_in and cash_out require amount > 0; no_sale must have amount = 0",
    path: ["amount"],
  });

export const closeShiftSchema = z.object({
  countedCash: z.number().int().min(0).max(50_000_000),
  notes: z.string().trim().max(400).optional(),
  carryOpenOrders: z.boolean().optional().default(false),
});

export type PrimaryPaymentMethod = z.infer<typeof primaryPaymentMethodSchema>;
export type PayOrderInput = z.infer<typeof payOrderSchema>;
export type ValidatePromoInput = z.infer<typeof validatePromoSchema>;
export type ValidateVoucherInput = z.infer<typeof validateVoucherSchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type PayCustomerCreditInput = z.infer<typeof payCustomerCreditSchema>;
export type VoidBillInput = z.infer<typeof voidBillSchema>;
export type RefundBillInput = z.infer<typeof refundBillSchema>;
export type ReprintBillInput = z.infer<typeof reprintBillSchema>;
export type OpenShiftInput = z.infer<typeof openShiftSchema>;
export type CashDrawerMoveInput = z.infer<typeof cashDrawerMoveSchema>;
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;
