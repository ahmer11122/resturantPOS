import { z } from "zod";

export const kdsStationSchema = z.enum(["Kitchen", "BBQ", "Tandoor", "Bar"]);
export const printerPrintsSchema = z.enum(["receipt", "Kitchen", "BBQ", "Tandoor", "Bar"]);
export const ticketStatusSchema = z.enum(["new", "preparing", "ready", "handed", "served"]);

export const updateTicketSchema = z
  .object({
    status: ticketStatusSchema.optional(),
    undo: z.boolean().optional(),
    recall: z.boolean().optional(),
  })
  .refine((data) => data.undo === true || data.status !== undefined, {
    message: "Provide either a target status or undo: true",
  });

export const printTicketSchema = z.object({
  printerId: z.string().trim().min(1).optional(),
});

export const printBillSchema = z.object({
  printerId: z.string().trim().min(1).optional(),
  kickDrawer: z.boolean().optional(),
});

export const createPrinterSchema = z.object({
  name: z.string().trim().min(1, "Printer name is required").max(80),
  linkType: z.enum(["LAN", "USB"]).default("LAN"),
  address: z.string().trim().max(120).default(""),
  paperWidth: z.union([z.literal(58), z.literal(80)]).default(80),
  prints: printerPrintsSchema.default("Kitchen"),
  kickDrawer: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export const updatePrinterSchema = createPrinterSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one printer field to update",
  });

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
export type PrintTicketInput = z.infer<typeof printTicketSchema>;
export type PrintBillInput = z.infer<typeof printBillSchema>;
export type CreatePrinterInput = z.infer<typeof createPrinterSchema>;
export type UpdatePrinterInput = z.infer<typeof updatePrinterSchema>;
