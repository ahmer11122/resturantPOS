import fs from "node:fs/promises";
import net from "node:net";
import ReceiptPrinterEncoder from "@point-of-sale/receipt-printer-encoder";
import { and, eq } from "drizzle-orm";
import type { PosDb } from "@/server/db";
import { branches, printers, settings, type PrinterRow } from "@/server/db/schema";
import type { BillDto } from "@/server/services/bills";
import type { KitchenTicketDto } from "@/server/services/orders";

export type PaperWidthMm = 58 | 80;

export interface PrintResult {
  ok: boolean;
  printerId: string;
  printerName: string;
  bytesSent: number;
  error?: string;
}

export interface BatchPrintOutcome {
  ok: boolean;
  results: PrintResult[];
  warnings: string[];
  error?: string;
}

export interface DrawerKickOutcome {
  attempted: boolean;
  ok: boolean;
  printerName?: string;
  warning?: string;
}

export interface ReceiptPrintOptions {
  restaurantName: string;
  branchAddress?: string;
  branchPhone?: string;
  ntn?: string;
  praNo?: string;
  taxAuthority?: string;
  showAddress?: boolean;
  showNtn?: boolean;
  showWaiter?: boolean;
  showNotes?: boolean;
  showTaxBreak?: boolean;
  showQr?: boolean;
  footer?: string;
  billPrefix?: string;
  kickDrawer?: boolean;
}

const DEFAULT_LAN_PORT = 9100;
const DEFAULT_TCP_TIMEOUT_MS = 2_500;

export function columnsForPaper(paperWidth: PaperWidthMm): number {
  return paperWidth === 58 ? 32 : 48;
}

function sanitizeAscii(text: string): string {
  return text
    .replace(/[·•]/g, "-")
    .replace(/[×]/g, "x")
    .replace(/[—–]/g, "-")
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatMoney(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  return `${sign}Rs ${Math.abs(Math.round(amount)).toLocaleString("en-PK")}`;
}

function formatPair(left: string, right: string, cols: number): string {
  const l = sanitizeAscii(left);
  const r = sanitizeAscii(right);
  if (l.length + r.length + 1 <= cols) {
    return `${l}${" ".repeat(cols - l.length - r.length)}${r}`;
  }
  const maxLeft = Math.max(4, cols - r.length - 1);
  return `${l.slice(0, maxLeft)} ${r}`.slice(0, cols);
}

function formatTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Karachi",
  });
}

function makeEncoder(paperWidth: PaperWidthMm): ReceiptPrinterEncoder {
  return new ReceiptPrinterEncoder({
    language: "esc-pos",
    columns: columnsForPaper(paperWidth),
    feedBeforeCut: 3,
    errors: "relaxed",
  });
}

/**
 * Encodes a customer bill/receipt as ESC/POS bytes for 58mm (32 cols) or 80mm (48 cols) thermal printers.
 */
export function encodeReceiptEscPos(
  bill: BillDto,
  paperWidth: PaperWidthMm,
  opts: ReceiptPrintOptions,
): Uint8Array {
  const cols = columnsForPaper(paperWidth);
  const enc = makeEncoder(paperWidth);
  const prefix = opts.billPrefix ?? "INV-";

  enc.initialize().codepage("cp437");

  // Header
  enc.align("center").bold(true).size(2, 1).line(sanitizeAscii(opts.restaurantName || "RESTAURANT").toUpperCase()).size(1, 1).bold(false);
  if (opts.showAddress !== false && (opts.branchAddress || opts.branchPhone)) {
    const addr = [opts.branchAddress, opts.branchPhone].filter(Boolean).join(" - ");
    if (addr) enc.line(sanitizeAscii(addr));
  }
  if (opts.showNtn !== false && (opts.ntn || opts.praNo)) {
    const taxLine = [
      opts.ntn ? `NTN: ${opts.ntn}` : "",
      opts.praNo ? `${opts.taxAuthority ?? "PRA"}: ${opts.praNo}` : "",
    ]
      .filter(Boolean)
      .join(" | ");
    if (taxLine) enc.line(sanitizeAscii(taxLine));
  }

  enc.align("left").rule({ style: "single" });

  // Order metadata
  const billCode = `${prefix}${bill.billNo}`;
  const where =
    bill.serviceType === "dine-in"
      ? bill.tableNo
        ? `Table ${bill.tableNo}`
        : "Dine-in"
      : `${bill.serviceType.toUpperCase()}${bill.customerName ? ` - ${bill.customerName}` : ""}`;

  enc.line(formatPair(`Bill ${billCode}`, where, cols));
  enc.line(formatPair(formatTime(bill.closedAt ?? bill.openedAt), bill.businessDate, cols));
  if (opts.showWaiter !== false && bill.serverName) {
    enc.line(formatPair(`Waiter: ${bill.serverName}`, bill.cashierName ? `Cashier: ${bill.cashierName}` : "", cols));
  }
  if (bill.serviceType === "delivery" && (bill.deliveryPhone || bill.deliveryAddress)) {
    if (bill.deliveryPhone) enc.line(sanitizeAscii(`Phone: ${bill.deliveryPhone}`));
    if (bill.deliveryAddress) enc.line(sanitizeAscii(`Addr: ${bill.deliveryAddress}`));
  }

  enc.rule({ style: "single" });

  // Line items
  for (const line of bill.lines) {
    const lineTotal = line.unitPrice * line.qty;
    enc.line(formatPair(`${line.qty}x ${line.name}`, formatMoney(lineTotal), cols));
    if (line.detail) {
      enc.line(sanitizeAscii(`   ${line.detail}`));
    }
    if (opts.showNotes !== false && line.note) {
      enc.line(sanitizeAscii(`   Note: ${line.note}`));
    }
  }

  enc.rule({ style: "single" });

  // Totals breakdown
  enc.line(formatPair("Subtotal", formatMoney(bill.subtotal), cols));
  if (bill.discountAmount > 0) {
    const discLabel = bill.promoCode ? `Discount (${bill.promoCode})` : `Discount (${bill.discountPct}%)`;
    enc.line(formatPair(discLabel, `-${formatMoney(bill.discountAmount)}`, cols));
  }
  if (opts.showTaxBreak !== false) {
    if (bill.serviceCharge > 0) {
      enc.line(formatPair("Service charge", formatMoney(bill.serviceCharge), cols));
    }
    if (bill.packagingFee > 0) {
      enc.line(formatPair("Packaging", formatMoney(bill.packagingFee), cols));
    }
    if (bill.deliveryFee > 0) {
      enc.line(formatPair("Delivery", formatMoney(bill.deliveryFee), cols));
    }
    const taxPct = (bill.taxBps / 100).toFixed(bill.taxBps % 100 === 0 ? 0 : 1);
    enc.line(formatPair(`${opts.taxAuthority ?? "PRA"} Tax (${taxPct}%)`, formatMoney(bill.taxAmount), cols));
    if (bill.roundOff !== 0) {
      enc.line(formatPair("Rounding", formatMoney(bill.roundOff), cols));
    }
  }

  enc.rule({ style: "double" });
  enc.bold(true).line(formatPair("TOTAL", formatMoney(bill.total), cols)).bold(false);
  if (bill.tipAmount > 0) {
    enc.line(formatPair("Tip", formatMoney(bill.tipAmount), cols));
    enc.bold(true).line(formatPair("GRAND TOTAL", formatMoney(bill.total + bill.tipAmount), cols)).bold(false);
  }
  enc.rule({ style: "single" });

  // Payments
  if (bill.payments.length > 0) {
    for (const p of bill.payments) {
      const label = p.voucherCode ? `${p.method} (${p.voucherCode})` : p.method;
      enc.line(formatPair(`Paid - ${label}`, formatMoney(p.amount), cols));
      if (p.method === "Cash" && p.tendered && p.tendered > p.amount) {
        enc.line(formatPair("Tendered", formatMoney(p.tendered), cols));
        enc.line(formatPair("Change", formatMoney(p.tendered - p.amount), cols));
      }
    }
  } else {
    enc.align("center").bold(true).line("*** UNPAID CHECK ***").bold(false).align("left");
  }

  enc.rule({ style: "single" });
  enc.align("center").line(sanitizeAscii(opts.footer || "Thank you for dining with us!"));
  enc.newline();

  if (opts.kickDrawer) {
    enc.pulse(0, 100, 500);
  }
  enc.cut("partial");

  return enc.encode();
}

/**
 * Encodes an unpaid guest check / pre-bill clearly marked as NOT a tax receipt.
 * Never includes payment lines, tax invoice refs, or cash drawer kick pulses.
 */
export function encodePreBillEscPos(
  bill: BillDto,
  paperWidth: PaperWidthMm,
  opts: ReceiptPrintOptions,
): Uint8Array {
  const cols = columnsForPaper(paperWidth);
  const enc = makeEncoder(paperWidth);
  const prefix = opts.billPrefix ?? "INV-";

  enc.initialize().codepage("cp437");

  enc.align("center").bold(true).line("*** PRE-BILL - NOT A TAX RECEIPT ***").bold(false);
  enc.bold(true).size(2, 1).line(sanitizeAscii(opts.restaurantName || "RESTAURANT").toUpperCase()).size(1, 1).bold(false);
  if (opts.showAddress !== false && (opts.branchAddress || opts.branchPhone)) {
    const addr = [opts.branchAddress, opts.branchPhone].filter(Boolean).join(" - ");
    if (addr) enc.line(sanitizeAscii(addr));
  }

  enc.align("left").rule({ style: "single" });

  const billCode = `${prefix}${bill.billNo}`;
  const where =
    bill.serviceType === "dine-in"
      ? bill.tableNo
        ? `Table ${bill.tableNo}`
        : "Dine-in"
      : `${bill.serviceType.toUpperCase()}${bill.customerName ? ` - ${bill.customerName}` : ""}`;

  enc.line(formatPair(`Check ${billCode}`, where, cols));
  enc.line(formatPair(formatTime(bill.openedAt), bill.businessDate, cols));
  if (opts.showWaiter !== false && bill.serverName) {
    enc.line(sanitizeAscii(`Waiter: ${bill.serverName}`));
  }

  enc.rule({ style: "single" });

  for (const line of bill.lines) {
    const lineTotal = line.unitPrice * line.qty;
    enc.line(formatPair(`${line.qty}x ${line.name}`, formatMoney(lineTotal), cols));
    if (line.detail) {
      enc.line(sanitizeAscii(`   ${line.detail}`));
    }
    if (opts.showNotes !== false && line.note) {
      enc.line(sanitizeAscii(`   Note: ${line.note}`));
    }
  }

  enc.rule({ style: "single" });
  enc.line(formatPair("Subtotal", formatMoney(bill.subtotal), cols));
  if (bill.discountAmount > 0) {
    const discLabel = bill.promoCode ? `Discount (${bill.promoCode})` : `Discount (${bill.discountPct}%)`;
    enc.line(formatPair(discLabel, `-${formatMoney(bill.discountAmount)}`, cols));
  }
  if (opts.showTaxBreak !== false) {
    if (bill.serviceCharge > 0) {
      enc.line(formatPair("Service charge", formatMoney(bill.serviceCharge), cols));
    }
    if (bill.packagingFee > 0) {
      enc.line(formatPair("Packaging", formatMoney(bill.packagingFee), cols));
    }
    if (bill.deliveryFee > 0) {
      enc.line(formatPair("Delivery", formatMoney(bill.deliveryFee), cols));
    }
    const taxPct = (bill.taxBps / 100).toFixed(bill.taxBps % 100 === 0 ? 0 : 1);
    enc.line(formatPair(`Est. ${opts.taxAuthority ?? "PRA"} Tax (${taxPct}%)`, formatMoney(bill.taxAmount), cols));
    if (bill.roundOff !== 0) {
      enc.line(formatPair("Rounding", formatMoney(bill.roundOff), cols));
    }
  }

  enc.rule({ style: "double" });
  enc.bold(true).line(formatPair("EST. TOTAL", formatMoney(bill.total), cols)).bold(false);
  enc.rule({ style: "single" });
  enc.align("center").bold(true).line("*** PRE-BILL - NOT A TAX RECEIPT ***").bold(false);
  enc.newline();
  enc.cut("partial");

  return enc.encode();
}

/**
 * Encodes a Kitchen Order Ticket (KOT) or Void/Cancel KOT as ESC/POS bytes for 58mm or 80mm printers.
 */
export function encodeKotEscPos(
  ticket: KitchenTicketDto,
  paperWidth: PaperWidthMm,
  opts: { restaurantName?: string } = {},
): Uint8Array {
  const cols = columnsForPaper(paperWidth);
  const enc = makeEncoder(paperWidth);
  const isVoid = ticket.kind === "void_kot";

  enc.initialize().codepage("cp437");

  if (isVoid) {
    enc
      .align("center")
      .invert(true)
      .bold(true)
      .size(2, 1)
      .line(" VOID / CANCEL KOT ")
      .size(1, 1)
      .invert(false)
      .bold(false);
  } else {
    enc
      .align("center")
      .bold(true)
      .line(sanitizeAscii(`${opts.restaurantName || "RESTAURANT"} - KOT`).toUpperCase())
      .bold(false);
  }

  enc
    .align("center")
    .bold(true)
    .size(2, 2)
    .line(sanitizeAscii(ticket.ticketNo))
    .size(1, 1)
    .line(sanitizeAscii(`${ticket.station.toUpperCase()} | ${ticket.sourceLabel.toUpperCase()}`))
    .bold(false);

  enc.align("left");
  enc.line(formatPair(`Round ${ticket.roundNo}`, formatTime(ticket.startedAt), cols));
  enc.rule({ style: isVoid ? "double" : "single" });

  for (const item of ticket.items) {
    const qtyPrefix = isVoid ? `VOID ${item.qty}x` : `${item.qty}x`;
    enc.bold(true).line(sanitizeAscii(`${qtyPrefix} ${item.name.toUpperCase()}`)).bold(false);
    if (item.detail) {
      enc.line(sanitizeAscii(`   ${item.detail}`));
    }
    if (item.note) {
      enc.bold(true).line(sanitizeAscii(`   NOTE: ${item.note.toUpperCase()}`)).bold(false);
    }
  }

  enc.rule({ style: isVoid ? "double" : "single" });
  enc.align("center").line(sanitizeAscii(isVoid ? "DO NOT COOK / CANCEL ITEMS ABOVE" : `STATION: ${ticket.station.toUpperCase()}`));
  enc.cut("partial");

  return enc.encode();
}

/** Encodes a diagnostic 58mm/80mm ESC/POS test slip. */
export function encodeTestPageEscPos(
  printerName: string,
  paperWidth: PaperWidthMm,
  branchName = "Main branch",
): Uint8Array {
  const cols = columnsForPaper(paperWidth);
  const enc = makeEncoder(paperWidth);
  const ruler = "1234567890".repeat(Math.ceil(cols / 10)).slice(0, cols);

  enc.initialize().codepage("cp437");
  enc.align("center").bold(true).size(2, 1).line("PRINTER TEST").size(1, 1).bold(false);
  enc.line(sanitizeAscii(printerName));
  enc.line(sanitizeAscii(`Branch: ${branchName} | Paper: ${paperWidth}mm (${cols} cols)`));
  enc.line(formatTime(Date.now()));
  enc.align("left").rule({ style: "single" });
  enc.line(ruler);
  enc.line(formatPair("Left aligned", "Right aligned", cols));
  enc.rule({ style: "single" });
  enc.align("center").bold(true).line("OK - ESC/POS READY").bold(false);
  enc.cut("partial");

  return enc.encode();
}

/** Encodes a standalone ESC/POS cash drawer kick pulse (`ESC p 0 25 250`). */
export function encodeDrawerKickEscPos(): Uint8Array {
  return makeEncoder(80).initialize().pulse(0, 100, 500).encode();
}

function parseLanAddress(rawAddress: string): { host: string; port: number } | null {
  const trimmed = rawAddress.trim();
  if (!trimmed) return null;

  // Support IPv4/hostname with optional :port (e.g. 192.168.1.201 or 192.168.1.201:9100)
  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon > 0 && !trimmed.includes("]")) {
    const host = trimmed.slice(0, lastColon).trim();
    const portStr = trimmed.slice(lastColon + 1).trim();
    const port = Number(portStr);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
    return { host, port };
  }

  return { host: trimmed, port: DEFAULT_LAN_PORT };
}

/**
 * Transmits raw ESC/POS bytes to a LAN (`TCP :9100`) or USB device printer.
 * Always resolves cleanly with `{ ok, error? }` — NEVER throws or rejects.
 */
export async function sendRawToPrinter(
  printer: Pick<PrinterRow, "id" | "name" | "linkType" | "address">,
  bytes: Uint8Array,
  opts: { timeoutMs?: number } = {},
): Promise<PrintResult> {
  if (printer.linkType === "USB") {
    const targetPath = printer.address.trim();
    if (!targetPath) {
      return {
        ok: false,
        printerId: printer.id,
        printerName: printer.name,
        bytesSent: 0,
        error: "USB printer device path is not configured",
      };
    }
    try {
      await fs.writeFile(targetPath, bytes);
      return {
        ok: true,
        printerId: printer.id,
        printerName: printer.name,
        bytesSent: bytes.length,
      };
    } catch (err) {
      return {
        ok: false,
        printerId: printer.id,
        printerName: printer.name,
        bytesSent: 0,
        error: err instanceof Error ? err.message : "Failed to write to USB printer",
      };
    }
  }

  const parsed = parseLanAddress(printer.address);
  if (!parsed) {
    return {
      ok: false,
      printerId: printer.id,
      printerName: printer.name,
      bytesSent: 0,
      error: "LAN printer IP address is not configured or invalid",
    };
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TCP_TIMEOUT_MS;

  return new Promise<PrintResult>((resolve) => {
    let settled = false;
    const done = (result: PrintResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const socket = net.createConnection({ host: parsed.host, port: parsed.port });
    socket.setTimeout(timeoutMs);

    socket.once("connect", () => {
      socket.end(Buffer.from(bytes));
    });

    socket.once("finish", () => {
      done({
        ok: true,
        printerId: printer.id,
        printerName: printer.name,
        bytesSent: bytes.length,
      });
    });

    socket.once("timeout", () => {
      socket.destroy();
      done({
        ok: false,
        printerId: printer.id,
        printerName: printer.name,
        bytesSent: 0,
        error: `Printer timed out after ${timeoutMs}ms (${parsed.host}:${parsed.port})`,
      });
    });

    socket.once("error", (err) => {
      socket.destroy();
      done({
        ok: false,
        printerId: printer.id,
        printerName: printer.name,
        bytesSent: 0,
        error: err.message || `Could not reach printer at ${parsed.host}:${parsed.port}`,
      });
    });
  });
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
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

function normalizePaperWidth(width: number | undefined, fallback: PaperWidthMm = 80): PaperWidthMm {
  return width === 58 ? 58 : width === 80 ? 80 : fallback;
}

/**
 * Non-blocking branch KOT / Void KOT printer dispatcher (call strictly OUTSIDE `db.transaction`).
 */
export async function printTicketsForBranch(
  db: PosDb,
  branchId: string,
  tickets: readonly KitchenTicketDto[],
  opts: { force?: boolean; printerId?: string; timeoutMs?: number } = {},
): Promise<BatchPrintOutcome> {
  if (tickets.length === 0) {
    return { ok: true, results: [], warnings: [] };
  }

  const settingsRow = db.select().from(settings).where(eq(settings.branchId, branchId)).get();
  const prefs = parseJsonObject(settingsRow?.prefsJson);
  const kotAutoPrint = prefs.kotAutoPrint !== false;
  const kotPerStation = prefs.kotPerStation !== false;
  const restaurantName = settingsRow?.restaurantName ?? "Restaurant";

  if (!opts.force && !kotAutoPrint) {
    return { ok: true, results: [], warnings: [] };
  }

  const branchPrinters = db
    .select()
    .from(printers)
    .where(and(eq(printers.branchId, branchId), eq(printers.enabled, 1)))
    .all();

  const results: PrintResult[] = [];
  const warnings: string[] = [];

  for (const ticket of tickets) {
    let targets: PrinterRow[];
    if (opts.printerId) {
      const explicit = db
        .select()
        .from(printers)
        .where(and(eq(printers.branchId, branchId), eq(printers.id, opts.printerId)))
        .get();
      targets = explicit ? [explicit] : [];
    } else {
      const wantedStation = kotPerStation ? ticket.station : "Kitchen";
      targets = branchPrinters.filter((p) => p.prints === wantedStation);
    }

    if (targets.length === 0) {
      if (opts.force) {
        const msg = `No enabled kitchen printer configured for ${ticket.station}`;
        warnings.push(msg);
        results.push({
          ok: false,
          printerId: opts.printerId ?? "",
          printerName: ticket.station,
          bytesSent: 0,
          error: msg,
        });
      }
      continue;
    }

    for (const printer of targets) {
      const bytes = encodeKotEscPos(ticket, normalizePaperWidth(printer.paperWidth), { restaurantName });
      const res = await sendRawToPrinter(printer, bytes, { timeoutMs: opts.timeoutMs });
      results.push(res);
      if (!res.ok) {
        warnings.push(`Failed to print KOT ${ticket.ticketNo} on ${printer.name}: ${res.error ?? "Printer unreachable"}`);
      }
    }
  }

  const ok = warnings.length === 0 && results.every((r) => r.ok);
  return {
    ok,
    results,
    warnings,
    error: warnings[0],
  };
}

/**
 * Non-blocking branch bill/receipt printer dispatcher (call strictly OUTSIDE `db.transaction`).
 */
export async function printBillReceiptForBranch(
  db: PosDb,
  branchId: string,
  bill: BillDto,
  opts: { force?: boolean; kickDrawer?: boolean; printerId?: string; timeoutMs?: number } = {},
): Promise<BatchPrintOutcome> {
  const settingsRow = db.select().from(settings).where(eq(settings.branchId, branchId)).get();
  const branchRow = db.select().from(branches).where(eq(branches.id, branchId)).get();
  const receiptCfg = parseJsonObject(settingsRow?.receiptConfigJson);
  const prefs = parseJsonObject(settingsRow?.prefsJson);

  const autoPrint = receiptCfg.autoPrint !== false;
  if (!opts.force && !autoPrint) {
    return { ok: true, results: [], warnings: [] };
  }

  let targets: PrinterRow[];
  if (opts.printerId) {
    const explicit = db
      .select()
      .from(printers)
      .where(and(eq(printers.branchId, branchId), eq(printers.id, opts.printerId)))
      .get();
    targets = explicit ? [explicit] : [];
  } else {
    targets = db
      .select()
      .from(printers)
      .where(
        and(
          eq(printers.branchId, branchId),
          eq(printers.enabled, 1),
          eq(printers.prints, "receipt"),
        ),
      )
      .all();
  }

  if (targets.length === 0) {
    if (opts.force) {
      const msg = "No enabled receipt printer configured for this branch";
      return {
        ok: false,
        results: [
          {
            ok: false,
            printerId: opts.printerId ?? "",
            printerName: "Receipt printer",
            bytesSent: 0,
            error: msg,
          },
        ],
        warnings: [msg],
        error: msg,
      };
    }
    return { ok: true, results: [], warnings: [] };
  }

  const copies = Math.min(3, Math.max(1, Number(receiptCfg.copies ?? 1) || 1));
  const defaultPaper: PaperWidthMm = receiptCfg.paper === "58" ? 58 : 80;
  const printOptsBase: ReceiptPrintOptions = {
    restaurantName:
      (typeof receiptCfg.receiptName === "string" && receiptCfg.receiptName.trim()) ||
      settingsRow?.restaurantName ||
      "Restaurant",
    branchAddress: branchRow?.address ?? "",
    branchPhone: branchRow?.phone || settingsRow?.phone || "",
    ntn: settingsRow?.ntn ?? "",
    praNo: settingsRow?.praNo ?? "",
    taxAuthority: settingsRow?.taxAuthority ?? "PRA",
    showAddress: receiptCfg.showAddress !== false,
    showNtn: receiptCfg.showNtn !== false,
    showWaiter: receiptCfg.showWaiter !== false,
    showNotes: receiptCfg.showNotes !== false,
    showTaxBreak: receiptCfg.showTaxBreak !== false,
    showQr: false,
    footer: typeof receiptCfg.footer === "string" ? receiptCfg.footer : "Thank you for dining with us!",
    billPrefix: typeof prefs.billPrefix === "string" ? prefs.billPrefix : "INV-",
  };

  const results: PrintResult[] = [];
  const warnings: string[] = [];
  const isClosed = bill.status === "closed";

  for (const printer of targets) {
    const paperWidth = normalizePaperWidth(printer.paperWidth, defaultPaper);
    const shouldKick = Boolean(isClosed && opts.kickDrawer && printer.kickDrawer === 1);

    for (let copy = 0; copy < copies; copy++) {
      const bytes = isClosed
        ? encodeReceiptEscPos(bill, paperWidth, {
            ...printOptsBase,
            kickDrawer: shouldKick && copy === 0,
          })
        : encodePreBillEscPos(bill, paperWidth, {
            ...printOptsBase,
            kickDrawer: false,
          });
      const res = await sendRawToPrinter(printer, bytes, { timeoutMs: opts.timeoutMs });
      results.push(res);
      if (!res.ok) {
        warnings.push(`Failed to print receipt #${bill.billNo} on ${printer.name}: ${res.error ?? "Printer unreachable"}`);
        break; // Don't retry remaining copies on an already-failed socket
      }
      if (!isClosed) break; // Pre-bills only print one guest check copy
    }
  }

  const ok = warnings.length === 0 && results.every((r) => r.ok);
  return {
    ok,
    results,
    warnings,
    error: warnings[0],
  };
}

/**
 * Fires a standalone ESC/POS cash drawer pulse (`ESC p 0`) on the branch's enabled receipt printer(s)
 * configured with `kickDrawer = 1`. Call strictly OUTSIDE `db.transaction`.
 */
export async function kickDrawerForBranch(
  db: PosDb,
  branchId: string,
  opts: { timeoutMs?: number } = {},
): Promise<DrawerKickOutcome> {
  const targets = db
    .select()
    .from(printers)
    .where(
      and(
        eq(printers.branchId, branchId),
        eq(printers.enabled, 1),
        eq(printers.prints, "receipt"),
        eq(printers.kickDrawer, 1),
      ),
    )
    .all();

  if (targets.length === 0) {
    return {
      attempted: false,
      ok: false,
      warning: "No enabled receipt printer with cash drawer kick configured",
    };
  }

  const bytes = encodeDrawerKickEscPos();
  const warnings: string[] = [];

  for (const printer of targets) {
    const res = await sendRawToPrinter(printer, bytes, { timeoutMs: opts.timeoutMs });
    if (res.ok) {
      return { attempted: true, ok: true, printerName: printer.name };
    }
    warnings.push(`${printer.name}: ${res.error ?? "Printer unreachable"}`);
  }

  return {
    attempted: true,
    ok: false,
    printerName: targets[0]!.name,
    warning: warnings[0],
  };
}
