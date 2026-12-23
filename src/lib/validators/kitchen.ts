import { z } from "zod";

export const kdsStationSchema = z.enum(["Kitchen", "BBQ", "Tandoor", "Bar"]);
export const printerPrintsSchema = z.enum(["receipt", "Kitchen", "BBQ", "Tandoor", "Bar"]);
export const ticketStatusSchema = z.enum(["new", "preparing", "ready", "handed", "served"]);

export const USB_PRINTER_PATH_RE = /^\/dev\/(usb\/lp\d+|lp\d+)$/;
const LAN_IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const LAN_HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function isValidUsbPrinterPath(address: string): boolean {
  return USB_PRINTER_PATH_RE.test(address.trim());
}

export function isValidLanPrinterAddress(address: string): boolean {
  const trimmed = address.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  let host = trimmed;
  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon > 0 && !trimmed.includes("]")) {
    host = trimmed.slice(0, lastColon).trim();
    const portStr = trimmed.slice(lastColon + 1).trim();
    if (!/^\d{1,5}$/.test(portStr)) return false;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }

  return LAN_IPV4_RE.test(host) || LAN_HOSTNAME_RE.test(host);
}

export function validatePrinterAddressForLink(
  linkType: "LAN" | "USB",
  address: string,
): string | null {
  const trimmed = address.trim();
  if (!trimmed) return null;
  if (linkType === "USB") {
    return isValidUsbPrinterPath(trimmed)
      ? null
      : "USB printer path must match /dev/usb/lp0 or /dev/lp0";
  }
  return isValidLanPrinterAddress(trimmed)
    ? null
    : "LAN printer address must be a valid host or host:port (1-65535)";
}

export const updateTicketSchema = z
  .object({
    status: ticketStatusSchema.optional(),
    undo: z.boolean().optional(),
    recall: z.boolean().optional(),
    toggleItemIndex: z.number().int().min(0).max(500).optional(),
  })
  .refine(
    (data) =>
      data.undo === true ||
      data.status !== undefined ||
      data.toggleItemIndex !== undefined,
    {
      message: "Provide a target status, undo: true, or toggleItemIndex",
    },
  );

export const printTicketSchema = z.object({
  printerId: z.string().trim().min(1).optional(),
});

export const printBillSchema = z.object({
  printerId: z.string().trim().min(1).optional(),
  kickDrawer: z.boolean().optional(),
  reason: z.string().trim().max(240).optional(),
});

const printerFieldsSchema = z.object({
  name: z.string().trim().min(1, "Printer name is required").max(80),
  linkType: z.enum(["LAN", "USB"]).default("LAN"),
  address: z.string().trim().max(120).default(""),
  paperWidth: z.union([z.literal(58), z.literal(80)]).default(80),
  prints: printerPrintsSchema.default("Kitchen"),
  kickDrawer: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export const createPrinterSchema = printerFieldsSchema.superRefine((data, ctx) => {
  const err = validatePrinterAddressForLink(data.linkType, data.address);
  if (err) {
    ctx.addIssue({ code: "custom", path: ["address"], message: err });
  }
});

export const updatePrinterSchema = printerFieldsSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one printer field to update",
  })
  .superRefine((data, ctx) => {
    if (data.address === undefined || data.address.trim() === "") return;
    if (data.linkType !== undefined) {
      const err = validatePrinterAddressForLink(data.linkType, data.address);
      if (err) {
        ctx.addIssue({ code: "custom", path: ["address"], message: err });
      }
      return;
    }
    if (!isValidUsbPrinterPath(data.address) && !isValidLanPrinterAddress(data.address)) {
      ctx.addIssue({
        code: "custom",
        path: ["address"],
        message: "Printer address must be a valid LAN host[:port] or USB /dev/usb/lpN path",
      });
    }
  });

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
export type PrintTicketInput = z.infer<typeof printTicketSchema>;
export type PrintBillInput = z.infer<typeof printBillSchema>;
export type CreatePrinterInput = z.infer<typeof createPrinterSchema>;
export type UpdatePrinterInput = z.infer<typeof updatePrinterSchema>;
