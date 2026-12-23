import { z } from "zod";

export const expenseCategorySchema = z.enum([
  "ing",
  "bev",
  "sal",
  "rent",
  "util",
  "fuel",
  "pack",
  "rep",
  "cln",
  "mkt",
  "del",
  "oth",
]);

export const expensePayMethodSchema = z.enum(["drawer", "petty", "bank", "jazz", "card"]);

export const expenseStatusSchema = z.enum(["approved", "pending", "rejected"]);

const safeReceiptUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) =>
      val === "" ||
      (!val.toLowerCase().startsWith("blob:") &&
        (val.startsWith("/api/uploads/") || /^https?:\/\//i.test(val))),
    { message: "Receipt URL must be an uploaded image path" },
  );

export const createExpenseSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    title: z.string().trim().min(1).max(160),
    vendor: z.string().trim().max(120).optional().default("Not given"),
    category: expenseCategorySchema,
    payMethod: expensePayMethodSchema.optional().default("drawer"),
    amount: z.number().int().min(1).max(100_000_000),
    paidAmount: z.number().int().min(0).max(100_000_000).optional(),
    dueBy: z.number().int().positive().nullable().optional(),
    isRecurring: z.boolean().optional().default(false),
    recurringKey: z.string().trim().min(1).max(80).nullable().optional(),
    hasReceipt: z.boolean().optional().default(false),
    receiptUrl: safeReceiptUrlSchema.optional().default(""),
    note: z.string().trim().max(500).optional().default(""),
    spentAt: z.number().int().positive().optional(),
    status: z.enum(["approved", "pending"]).optional(),
    needsApproval: z.boolean().optional(),
    requestApproval: z.boolean().optional(),
  })
  .refine((v) => v.paidAmount === undefined || v.paidAmount <= v.amount, {
    message: "Initial paid amount cannot exceed total expense amount",
    path: ["paidAmount"],
  });

export const updateExpenseSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(160).optional(),
  vendor: z.string().trim().min(1).max(120).optional(),
  category: expenseCategorySchema.optional(),
  amount: z.number().int().min(1).max(100_000_000).optional(),
  payMethod: expensePayMethodSchema.optional(),
  dueBy: z.number().int().positive().nullable().optional(),
  isRecurring: z.boolean().optional(),
  hasReceipt: z.boolean().optional(),
  receiptUrl: safeReceiptUrlSchema.optional(),
  note: z.string().trim().max(500).optional(),
  spentAt: z.number().int().positive().optional(),
});

export const decideExpenseSchema = z.object({
  decision: z.enum(["approved", "rejected", "pending"]),
  payNow: z.number().int().min(0).max(100_000_000).optional(),
  payMethod: expensePayMethodSchema.optional(),
  note: z.string().trim().max(300).optional(),
  rejectionReason: z.string().trim().max(300).optional(),
});

export const payExpenseSchema = z.object({
  amount: z.number().int().min(1).max(100_000_000),
  payMethod: expensePayMethodSchema,
  note: z.string().trim().max(300).optional().default(""),
});

export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
export type DecideExpenseInput = z.infer<typeof decideExpenseSchema>;
export type PayExpenseInput = z.infer<typeof payExpenseSchema>;
