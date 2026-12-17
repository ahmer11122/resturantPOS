/* Restaurant settings: what the Settings screen edits. Saved in this browser (localStorage) until there is a
   backend. They are live: every screen reads them through useSettings() (lib/use-settings), so a change made
   in Settings shows on the POS, kitchen, bills and tables at once, in this tab and in any other open tab. */

import { CHARGES } from "./menu-data";

export type Channel = "app" | "wa" | "email";
export type OrderKind = "dine" | "take" | "del";
export type BranchId = "gulberg" | "dha" | "johar";
export type PayMethod = "cash" | "card" | "jazzcash" | "easypaisa" | "bank" | "credit";
export interface Printer {
  id: string;
  name: string;
  branch: string;
  link: "LAN" | "USB" | "Bluetooth";
  prints: string;
  on: boolean;
}

export interface Settings {
  /* restaurant profile */
  name: string;
  legalName: string;
  phone: string;
  email: string;
  ntn: string;
  praNo: string;
  /** the restaurant's logo, a small square image as a data URL ("" shows the first letter of the name) */
  logo: string;
  dayCloses: string;
  /* branches */
  branches: Record<BranchId, { address: string; phone: string; opens: string; closes: string; open: boolean }>;
  /* taxes & charges */
  authority: string;
  taxCash: number;
  taxCard: number;
  inclusive: boolean;
  service: boolean;
  serviceRate: number;
  serviceOn: OrderKind[];
  deliveryFee: number;
  freeAbove: number;
  packaging: boolean;
  packagingFee: number;
  round: "off" | "1" | "5" | "10";
  /* receipt */
  receiptName: string;
  showAddress: boolean;
  showNtn: boolean;
  showWaiter: boolean;
  showNotes: boolean;
  showTaxBreak: boolean;
  showQr: boolean;
  footer: string;
  footerLang: "en" | "ur" | "both";
  paper: "58" | "80";
  copies: number;
  autoPrint: boolean;
  /* roles & approvals */
  pinVoids: boolean;
  voidLimit: number;
  discountMax: number;
  refundsNeedManager: boolean;
  drawerNeedsPin: boolean;
  /* notifications */
  notify: Record<"late" | "stock" | "dayClose" | "refunds" | "reservations", Channel[]>;
  /* integrations */
  connected: Record<"pra" | "foodpanda" | "jazzcash" | "easypaisa" | "whatsapp", boolean>;
  /* backup */
  autoBackup: boolean;
  backupTime: string;
  keepDeleted: "30" | "90" | "365";
  /* general */
  language: "en" | "ur";
  dateFormat: "dmy" | "mdy" | "ymd";
  timeFormat: "12" | "24";
  weekStarts: "mon" | "sat" | "sun";
  /* orders */
  orderTypes: OrderKind[];
  orderPrefix: string;
  nextOrderNo: number;
  phoneRequired: OrderKind[];
  autoAcceptOnline: boolean;
  holdOrders: boolean;
  cancelNeedsReason: boolean;
  minDelivery: number;
  deliveryRadius: number;
  prepEstimate: number;
  /* tables & dining */
  tableService: boolean;
  guestsRequired: boolean;
  assignWaiter: boolean;
  mergeTables: boolean;
  autoFreeTable: boolean;
  turnTarget: number;
  reservationHold: number;
  /* menu */
  soldOut: "hide" | "grey";
  showPhotos: boolean;
  menuSort: "popular" | "az" | "manual";
  askModifiers: boolean;
  openPrice: boolean;
  auto86: boolean;
  /* billing */
  billPrefix: string;
  printBeforePay: boolean;
  splitBill: boolean;
  reprintNeedsPin: boolean;
  /* payments */
  methods: Record<PayMethod, boolean>;
  drawerOnCash: boolean;
  quickCash: boolean;
  tips: boolean;
  creditLimit: number;
  /* kitchen & KDS */
  kdsTarget: number;
  kdsWarn: number;
  timerStartsOn: "cook" | "arrive";
  kotAutoPrint: boolean;
  kotPerStation: boolean;
  ticketSound: "chime" | "bell" | "off";
  bumpTellsWaiter: boolean;
  /* printers & devices */
  printers: Printer[];
  customerDisplay: boolean;
  drawerKick: "cash" | "all" | "never";
  /* staff */
  clockInPin: boolean;
  autoClockOut: string;
  paidBreaks: boolean;
  /* inventory */
  trackStock: boolean;
  deductOn: "sent" | "paid";
  sellWhenOut: boolean;
  lowStockPct: number;
  countEvery: "daily" | "weekly" | "monthly";
  wasteNeedsReason: boolean;
  /* discounts & promotions */
  discountPresets: number[];
  happyHour: boolean;
  happyFrom: string;
  happyTo: string;
  happyPct: number;
  happyOn: "drinks" | "all";
  promoCodes: boolean;
  staffMeal: number;
  loyalty: boolean;
  loyaltyRate: number;
  /* security */
  autoLock: "1" | "5" | "15" | "off";
  pinLength: "4" | "6";
  ownerTwoStep: boolean;
  maskPhones: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  name: "Spice Route",
  legalName: "Spice Route Foods (Pvt) Ltd",
  phone: "042-3577 1122",
  email: "accounts@spiceroute.pk",
  ntn: "7341196-2",
  praNo: "P-0042",
  logo: "",
  dayCloses: "04:00",
  branches: {
    gulberg: { address: "MM Alam Road, Gulberg III, Lahore", phone: "042-3577 1122", opens: "12:00", closes: "01:00", open: true },
    dha: { address: "Y Block, DHA Phase 5, Lahore", phone: "042-3569 4410", opens: "12:00", closes: "01:00", open: true },
    johar: { address: "Main Boulevard, Johar Town, Lahore", phone: "042-3531 8802", opens: "12:00", closes: "00:00", open: true },
  },
  authority: "PRA",
  taxCash: CHARGES.taxRate * 100,
  taxCard: 5,
  inclusive: false,
  service: CHARGES.serviceRate > 0,
  serviceRate: CHARGES.serviceRate * 100,
  serviceOn: ["dine"],
  deliveryFee: CHARGES.deliveryFee,
  freeAbove: 3000,
  packaging: false,
  packagingFee: 40,
  round: "5",
  receiptName: "Spice Route",
  showAddress: true,
  showNtn: true,
  showWaiter: true,
  showNotes: true,
  showTaxBreak: true,
  showQr: true,
  footer: "Thank you for dining with us! Follow @spiceroute.pk",
  footerLang: "both",
  paper: "80",
  copies: 1,
  autoPrint: true,
  pinVoids: true,
  voidLimit: 500,
  discountMax: 20,
  refundsNeedManager: true,
  drawerNeedsPin: true,
  notify: { late: ["app"], stock: ["app", "wa"], dayClose: ["email", "wa"], refunds: ["app"], reservations: ["app"] },
  connected: { pra: true, foodpanda: true, jazzcash: true, easypaisa: false, whatsapp: true },
  autoBackup: true,
  backupTime: "02:00",
  keepDeleted: "90",
  language: "en",
  dateFormat: "dmy",
  timeFormat: "12",
  weekStarts: "mon",
  orderTypes: ["dine", "take", "del"],
  orderPrefix: "SR-",
  nextOrderNo: 1053,
  phoneRequired: ["del"],
  autoAcceptOnline: true,
  holdOrders: true,
  cancelNeedsReason: true,
  minDelivery: 800,
  deliveryRadius: 6,
  prepEstimate: 25,
  tableService: true,
  guestsRequired: true,
  assignWaiter: true,
  mergeTables: true,
  autoFreeTable: true,
  turnTarget: 75,
  reservationHold: 15,
  soldOut: "grey",
  showPhotos: true,
  menuSort: "popular",
  askModifiers: true,
  openPrice: false,
  auto86: true,
  billPrefix: "INV-",
  printBeforePay: true,
  splitBill: true,
  reprintNeedsPin: true,
  methods: { cash: true, card: true, jazzcash: true, easypaisa: true, bank: false, credit: true },
  drawerOnCash: true,
  quickCash: true,
  tips: false,
  creditLimit: 10000,
  kdsTarget: 15,
  kdsWarn: 10,
  timerStartsOn: "cook",
  kotAutoPrint: true,
  kotPerStation: true,
  ticketSound: "chime",
  bumpTellsWaiter: true,
  printers: [
    { id: "counter", name: "Counter printer", branch: "Gulberg", link: "USB", prints: "Receipts & bills", on: true },
    { id: "kitchen", name: "Kitchen printer", branch: "Gulberg", link: "LAN", prints: "KOT · Kitchen", on: true },
    { id: "tandoor", name: "Tandoor printer", branch: "Gulberg", link: "LAN", prints: "KOT · Tandoor", on: true },
    { id: "bbq", name: "BBQ printer", branch: "Gulberg", link: "LAN", prints: "KOT · BBQ", on: true },
    { id: "bar", name: "Bar printer", branch: "Gulberg", link: "Bluetooth", prints: "KOT · Bar", on: true },
  ],
  customerDisplay: true,
  drawerKick: "cash",
  clockInPin: true,
  autoClockOut: "03:00",
  paidBreaks: false,
  trackStock: true,
  deductOn: "sent",
  sellWhenOut: false,
  lowStockPct: 20,
  countEvery: "weekly",
  wasteNeedsReason: true,
  discountPresets: CHARGES.discountPresets.filter((p) => p > 0),
  happyHour: false,
  happyFrom: "16:00",
  happyTo: "18:00",
  happyPct: 15,
  happyOn: "drinks",
  promoCodes: true,
  staffMeal: 50,
  loyalty: false,
  loyaltyRate: 1,
  autoLock: "5",
  pinLength: "4",
  ownerTwoStep: true,
  maskPhones: true,
};

export const TAX_AUTHORITIES = [
  { id: "PRA", name: "Punjab Revenue Authority (PRA)" },
  { id: "SRB", name: "Sindh Revenue Board (SRB)" },
  { id: "KPRA", name: "Khyber Pakhtunkhwa Revenue Authority (KPRA)" },
  { id: "BRA", name: "Balochistan Revenue Authority (BRA)" },
  { id: "ICT", name: "Islamabad Capital Territory (FBR)" },
];

const KEY = "pos-settings";

/** Saved settings, filled in with defaults for anything added since they were saved. */
export function loadSettings(): Settings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/* ------------------------------------------------------------------ the live store */

let current: Settings | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** The settings in force right now (the same object until something changes, as React's store hooks need). */
export function getSettings(): Settings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  if (!current) {
    current = loadSettings();
    applyCharges(current);
  }
  return current;
}

export function subscribeSettings(fn: () => void) {
  listeners.add(fn);
  // another tab saved: pick it up here too
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    current = loadSettings();
    applyCharges(current);
    fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** Save and put into force everywhere at once. */
export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
  current = s;
  applyCharges(s);
  notify();
}

/** Change a few settings from anywhere in the POS (the same as editing them in Settings). */
export function patchSettings(patch: Partial<Settings>) {
  saveSettings({ ...getSettings(), ...patch });
}

/** Point the POS arithmetic at these settings. */
export function applyCharges(s: Settings) {
  CHARGES.taxRate = s.taxCash / 100;
  CHARGES.serviceRate = s.service ? s.serviceRate / 100 : 0;
  CHARGES.deliveryFee = s.deliveryFee;
  CHARGES.discountPresets = [0, ...[...s.discountPresets].sort((a, b) => a - b)];
}

/** Which top-level settings differ, for the "n unsaved changes" bar. */
export function changedKeys(a: Settings, b: Settings): (keyof Settings)[] {
  return (Object.keys(a) as (keyof Settings)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}
