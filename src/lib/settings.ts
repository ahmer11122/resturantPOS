/* Restaurant settings: what the Settings screen edits. Saved in this browser (localStorage) until there is a
   backend. They are live: every screen reads them through useSettings() (lib/use-settings), so a change made
   in Settings shows on the POS, kitchen, bills and tables at once, in this tab and in any other open tab. */

import { apiPatch } from "./api-client";
import { CHARGES } from "./menu-data";

export type Channel = "app";
export type OrderKind = "dine" | "take" | "del";
export type BranchId = string;
export type PayMethod = "cash" | "card" | "jazzcash" | "easypaisa" | "bank" | "credit";
/** @deprecated Removed once Wave 2 updates POS/Bills to read `/api/printers` directly. */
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
  /* notifications (in-app only) */
  notify: Record<"late" | "stock" | "dayClose" | "refunds" | "reservations", Channel[]>;
  /** @deprecated Removed once Wave 2 updates POS/Bills — always all false. */
  connected: Record<"pra" | "foodpanda" | "jazzcash" | "easypaisa" | "whatsapp", boolean>;
  /* backup */
  autoBackup: boolean;
  backupTime: string;
  /* general */
  dateFormat: "dmy" | "mdy" | "ymd";
  timeFormat: "12" | "24";
  /* orders */
  orderTypes: OrderKind[];
  orderPrefix: string;
  nextOrderNo: number;
  phoneRequired: OrderKind[];
  holdOrders: boolean;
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
  depositFromGuests: number;
  depositPerGuest: number;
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
  /** @deprecated Removed once Wave 2 updates POS/Bills — always empty; use `/api/printers`. */
  printers: Printer[];
  drawerKick: "cash" | "all" | "never";
  /* staff */
  paidBreaks: boolean;
  /* inventory */
  trackStock: boolean;
  deductOn: "sent" | "paid";
  sellWhenOut: boolean;
  lowStockPct: number;
  wasteNeedsReason: boolean;
  /* discounts & promotions */
  discountPresets: number[];
  happyHour: boolean;
  happyFrom: string;
  happyTo: string;
  happyPct: number;
  happyOn: "drinks" | "all";
  promoCodes: boolean;
  loyalty: boolean;
  loyaltyRate: number;
  loyaltyMaxRedeemPct: number;
  expenseApprovalAbove: number;
  /* security */
  autoLock: "1" | "5" | "15" | "off";
  pinLength: "4" | "6";
  maskPhones: boolean;
}

const NO_CONNECTIONS: Settings["connected"] = {
  pra: false,
  foodpanda: false,
  jazzcash: false,
  easypaisa: false,
  whatsapp: false,
};

export const DEFAULT_SETTINGS: Settings = {
  name: "Spice Route",
  legalName: "Spice Route Foods (Pvt) Ltd",
  phone: "042-3577 1122",
  email: "accounts@spiceroute.pk",
  ntn: "7341196-2",
  praNo: "P-0042",
  logo: "",
  dayCloses: "04:00",
  branches: {},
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
  showQr: false,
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
  notify: { late: ["app"], stock: ["app"], dayClose: ["app"], refunds: ["app"], reservations: ["app"] },
  connected: { ...NO_CONNECTIONS },
  autoBackup: true,
  backupTime: "02:00",
  dateFormat: "dmy",
  timeFormat: "12",
  orderTypes: ["dine", "take", "del"],
  orderPrefix: "SR-",
  nextOrderNo: 1053,
  phoneRequired: ["del"],
  holdOrders: true,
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
  depositFromGuests: 8,
  depositPerGuest: 500,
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
  printers: [],
  drawerKick: "cash",
  paidBreaks: false,
  trackStock: true,
  deductOn: "sent",
  sellWhenOut: false,
  lowStockPct: 20,
  wasteNeedsReason: true,
  discountPresets: CHARGES.discountPresets.filter((p) => p > 0),
  happyHour: false,
  happyFrom: "16:00",
  happyTo: "18:00",
  happyPct: 15,
  happyOn: "drinks",
  promoCodes: true,
  loyalty: false,
  loyaltyRate: 1,
  loyaltyMaxRedeemPct: 50,
  expenseApprovalAbove: 0,
  autoLock: "5",
  pinLength: "4",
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

function sanitizeNotify(
  raw: unknown,
  fallback: Settings["notify"],
): Settings["notify"] {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const input = raw as Partial<Record<keyof Settings["notify"], unknown>>;
  const pick = (k: keyof Settings["notify"]): Channel[] =>
    Array.isArray(input[k])
      ? (input[k] as unknown[]).filter((x): x is Channel => x === "app")
      : [...fallback[k]];
  return {
    late: pick("late"),
    stock: pick("stock"),
    dayClose: pick("dayClose"),
    refunds: pick("refunds"),
    reservations: pick("reservations"),
  };
}

/** Saved settings, filled in with defaults for anything added since they were saved. */
export function loadSettings(): Settings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      connected: { ...NO_CONNECTIONS },
      printers: [],
      notify: sanitizeNotify(parsed.notify, DEFAULT_SETTINGS.notify),
    };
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

export interface ServerSettingsSnapshot {
  branchId: string;
  restaurantName: string;
  legalName: string;
  phone: string;
  email: string;
  ntn: string;
  praNo: string;
  logoUrl: string;
  dayClosesAt: string;
  deductOn: "sent" | "paid";
  taxAuthority: string;
  taxCashBps: number;
  taxCardBps: number;
  taxInclusive: boolean;
  serviceEnabled: boolean;
  serviceRateBps: number;
  serviceOn: OrderKind[];
  deliveryFee: number;
  freeDeliveryAbove: number;
  packagingEnabled: boolean;
  packagingFee: number;
  roundMode: "off" | "1" | "5" | "10";
  receiptConfig: Record<string, unknown>;
  securityConfig: Record<string, unknown>;
  prefs: Record<string, unknown>;
  branch?: {
    id: string;
    name: string;
    address: string;
    phone: string;
    opensAt: string;
    closesAt: string;
    isOpen: boolean;
  };
}

let activeServerBranchId: string | null = null;

const HHMM_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Pure timezone-aware Happy Hour check shared by client preview and server pricing (Asia/Karachi). */
export function isHappyHourActive(
  cfg: { happyHour?: unknown; happyFrom?: unknown; happyTo?: unknown; happyPct?: unknown },
  nowMs = Date.now(),
): boolean {
  const pct = typeof cfg.happyPct === "number" ? cfg.happyPct : 0;
  if (cfg.happyHour !== true || pct <= 0) return false;
  const from = typeof cfg.happyFrom === "string" ? cfg.happyFrom : "16:00";
  const to = typeof cfg.happyTo === "string" ? cfg.happyTo : "18:00";
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const parts = HHMM_FORMATTER.formatToParts(new Date(nowMs));
  const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const t = hh * 60 + mm;
  const a = toMin(from);
  const b = toMin(to);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

function mergeServerIntoSettings(base: Settings, dto: ServerSettingsSnapshot): Settings {
  const rc = dto.receiptConfig ?? {};
  const sc = dto.securityConfig ?? {};
  const pf = dto.prefs ?? {};
  const idleMins = typeof sc.idleLockMins === "number" ? sc.idleLockMins : Number(base.autoLock) || 5;
  const autoLock: Settings["autoLock"] =
    idleMins <= 0 ? "off" : idleMins <= 1 ? "1" : idleMins <= 5 ? "5" : "15";

  const branches: Settings["branches"] = dto.branch
    ? {
        [dto.branch.id]: {
          address: dto.branch.address,
          phone: dto.branch.phone,
          opens: dto.branch.opensAt,
          closes: dto.branch.closesAt,
          open: dto.branch.isOpen,
        },
      }
    : { ...base.branches };

  return {
    ...base,
    connected: { ...NO_CONNECTIONS },
    printers: [],
    name: dto.restaurantName || base.name,
    legalName: dto.legalName ?? base.legalName,
    phone: dto.phone ?? base.phone,
    email: dto.email ?? base.email,
    ntn: dto.ntn ?? base.ntn,
    praNo: dto.praNo ?? base.praNo,
    logo: dto.logoUrl ?? base.logo,
    dayCloses: dto.dayClosesAt || base.dayCloses,
    deductOn: dto.deductOn ?? base.deductOn,
    authority: dto.taxAuthority || base.authority,
    taxCash: dto.taxCashBps / 100,
    taxCard: dto.taxCardBps / 100,
    inclusive: dto.taxInclusive,
    service: dto.serviceEnabled,
    serviceRate: dto.serviceRateBps / 100,
    serviceOn: dto.serviceOn.length ? dto.serviceOn : base.serviceOn,
    deliveryFee: dto.deliveryFee,
    freeAbove: dto.freeDeliveryAbove,
    packaging: dto.packagingEnabled,
    packagingFee: dto.packagingFee,
    round: dto.roundMode,
    branches,
    receiptName: typeof rc.receiptName === "string" ? rc.receiptName : base.receiptName,
    paper: rc.paper === "58" || rc.paper === "80" ? rc.paper : base.paper,
    copies: typeof rc.copies === "number" ? rc.copies : base.copies,
    autoPrint: typeof rc.autoPrint === "boolean" ? rc.autoPrint : base.autoPrint,
    showAddress: typeof rc.showAddress === "boolean" ? rc.showAddress : base.showAddress,
    showNtn: typeof rc.showNtn === "boolean" ? rc.showNtn : base.showNtn,
    showWaiter: typeof rc.showWaiter === "boolean" ? rc.showWaiter : base.showWaiter,
    showNotes: typeof rc.showNotes === "boolean" ? rc.showNotes : base.showNotes,
    showTaxBreak: typeof rc.showTaxBreak === "boolean" ? rc.showTaxBreak : base.showTaxBreak,
    showQr: typeof rc.showQr === "boolean" ? rc.showQr : base.showQr,
    footer: typeof rc.footer === "string" ? rc.footer : base.footer,
    footerLang: rc.footerLang === "en" || rc.footerLang === "ur" || rc.footerLang === "both" ? rc.footerLang : base.footerLang,
    discountMax: typeof sc.maxCashierDiscountPct === "number" ? sc.maxCashierDiscountPct : base.discountMax,
    pinVoids: typeof sc.pinVoids === "boolean" ? sc.pinVoids : base.pinVoids,
    voidLimit: typeof sc.voidLimit === "number" ? sc.voidLimit : base.voidLimit,
    refundsNeedManager: typeof sc.refundsNeedManager === "boolean" ? sc.refundsNeedManager : base.refundsNeedManager,
    drawerNeedsPin: typeof sc.drawerNeedsPin === "boolean" ? sc.drawerNeedsPin : base.drawerNeedsPin,
    reprintNeedsPin: typeof sc.reprintNeedsPin === "boolean" ? sc.reprintNeedsPin : base.reprintNeedsPin,
    autoLock,
    pinLength: sc.pinLength === 6 ? "6" : sc.pinLength === 4 ? "4" : base.pinLength,
    maskPhones: typeof sc.maskPhones === "boolean" ? sc.maskPhones : base.maskPhones,
    openPrice: typeof pf.openPrice === "boolean" ? pf.openPrice : base.openPrice,
    orderPrefix: typeof pf.orderPrefix === "string" ? pf.orderPrefix : base.orderPrefix,
    billPrefix: typeof pf.billPrefix === "string" ? pf.billPrefix : base.billPrefix,
    methods: pf.methods && typeof pf.methods === "object" ? { ...base.methods, ...(pf.methods as Partial<Settings["methods"]>) } : base.methods,
    kdsTarget: typeof pf.kdsTarget === "number" ? pf.kdsTarget : base.kdsTarget,
    kdsWarn: typeof pf.kdsWarn === "number" ? pf.kdsWarn : base.kdsWarn,
    kotPerStation: typeof pf.kotPerStation === "boolean" ? pf.kotPerStation : base.kotPerStation,
    ticketSound: pf.ticketSound === "chime" || pf.ticketSound === "bell" || pf.ticketSound === "off" ? pf.ticketSound : base.ticketSound,
    paidBreaks: typeof pf.paidBreaks === "boolean" ? pf.paidBreaks : base.paidBreaks,
    soldOut: pf.soldOut === "hide" || pf.soldOut === "grey" ? pf.soldOut : base.soldOut,
    notify: sanitizeNotify(pf.notify, base.notify),
    happyHour: typeof pf.happyHour === "boolean" ? pf.happyHour : base.happyHour,
    happyFrom: typeof pf.happyFrom === "string" ? pf.happyFrom : base.happyFrom,
    happyTo: typeof pf.happyTo === "string" ? pf.happyTo : base.happyTo,
    happyPct: typeof pf.happyPct === "number" ? pf.happyPct : base.happyPct,
    happyOn: pf.happyOn === "drinks" || pf.happyOn === "all" ? pf.happyOn : base.happyOn,
    timerStartsOn: pf.timerStartsOn === "cook" || pf.timerStartsOn === "arrive" ? pf.timerStartsOn : base.timerStartsOn,
    kotAutoPrint: typeof pf.kotAutoPrint === "boolean" ? pf.kotAutoPrint : base.kotAutoPrint,
    bumpTellsWaiter: typeof pf.bumpTellsWaiter === "boolean" ? pf.bumpTellsWaiter : base.bumpTellsWaiter,
    autoFreeTable: typeof pf.autoFreeTable === "boolean" ? pf.autoFreeTable : base.autoFreeTable,
    auto86: typeof pf.auto86 === "boolean" ? pf.auto86 : base.auto86,
    trackStock: typeof pf.trackStock === "boolean" ? pf.trackStock : base.trackStock,
    drawerKick: pf.drawerKick === "cash" || pf.drawerKick === "all" || pf.drawerKick === "never" ? pf.drawerKick : base.drawerKick,
    quickCash: typeof pf.quickCash === "boolean" ? pf.quickCash : base.quickCash,
    tips: typeof pf.tips === "boolean" ? pf.tips : base.tips,
    splitBill: typeof pf.splitBill === "boolean" ? pf.splitBill : base.splitBill,
    discountPresets: Array.isArray(pf.discountPresets) && pf.discountPresets.every((x) => typeof x === "number")
      ? (pf.discountPresets as number[])
      : base.discountPresets,
    holdOrders: typeof pf.holdOrders === "boolean" ? pf.holdOrders : base.holdOrders,
    minDelivery: typeof pf.minDelivery === "number" ? pf.minDelivery : base.minDelivery,
    orderTypes: Array.isArray(pf.orderTypes)
      ? (pf.orderTypes.filter((x): x is OrderKind => x === "dine" || x === "take" || x === "del"))
      : base.orderTypes,
    tableService: typeof pf.tableService === "boolean" ? pf.tableService : base.tableService,
    guestsRequired: typeof pf.guestsRequired === "boolean" ? pf.guestsRequired : base.guestsRequired,
    promoCodes: typeof pf.promoCodes === "boolean" ? pf.promoCodes : base.promoCodes,
    autoBackup: typeof pf.autoBackup === "boolean" ? pf.autoBackup : base.autoBackup,
    backupTime: typeof pf.backupTime === "string" ? pf.backupTime : base.backupTime,
    wasteNeedsReason: typeof pf.wasteNeedsReason === "boolean" ? pf.wasteNeedsReason : base.wasteNeedsReason,
    dateFormat: pf.dateFormat === "dmy" || pf.dateFormat === "mdy" || pf.dateFormat === "ymd" ? pf.dateFormat : base.dateFormat,
    timeFormat: pf.timeFormat === "12" || pf.timeFormat === "24" ? pf.timeFormat : base.timeFormat,
    phoneRequired: Array.isArray(pf.phoneRequired)
      ? pf.phoneRequired.filter((x): x is OrderKind => x === "dine" || x === "take" || x === "del")
      : base.phoneRequired,
    prepEstimate: typeof pf.prepEstimate === "number" ? pf.prepEstimate : base.prepEstimate,
    assignWaiter: typeof pf.assignWaiter === "boolean" ? pf.assignWaiter : base.assignWaiter,
    turnTarget: typeof pf.turnTarget === "number" ? pf.turnTarget : base.turnTarget,
    reservationHold: typeof pf.reservationHold === "number" ? pf.reservationHold : base.reservationHold,
    showPhotos: typeof pf.showPhotos === "boolean" ? pf.showPhotos : base.showPhotos,
    menuSort: pf.menuSort === "popular" || pf.menuSort === "az" || pf.menuSort === "manual" ? pf.menuSort : base.menuSort,
    askModifiers: typeof pf.askModifiers === "boolean" ? pf.askModifiers : base.askModifiers,
    printBeforePay: typeof pf.printBeforePay === "boolean" ? pf.printBeforePay : base.printBeforePay,
    creditLimit: typeof pf.creditLimit === "number" ? pf.creditLimit : base.creditLimit,
    mergeTables: typeof pf.mergeTables === "boolean" ? pf.mergeTables : base.mergeTables,
    sellWhenOut: typeof pf.sellWhenOut === "boolean" ? pf.sellWhenOut : base.sellWhenOut,
    lowStockPct: typeof pf.lowStockPct === "number" ? pf.lowStockPct : base.lowStockPct,
    loyalty: typeof pf.loyalty === "boolean" ? pf.loyalty : base.loyalty,
    loyaltyRate: typeof pf.loyaltyRate === "number" ? pf.loyaltyRate : base.loyaltyRate,
    loyaltyMaxRedeemPct: typeof pf.loyaltyMaxRedeemPct === "number" ? pf.loyaltyMaxRedeemPct : base.loyaltyMaxRedeemPct,
    expenseApprovalAbove: typeof pf.expenseApprovalAbove === "number" ? pf.expenseApprovalAbove : base.expenseApprovalAbove,
    depositFromGuests: typeof pf.depositFromGuests === "number" ? pf.depositFromGuests : base.depositFromGuests,
    depositPerGuest: typeof pf.depositPerGuest === "number" ? pf.depositPerGuest : base.depositPerGuest,
  };
}

function sameVal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffRecord(
  next: Record<string, unknown>,
  prev: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    if (!sameVal(v, prev[k])) out[k] = v;
  }
  return out;
}

function buildFullServerSettingsPayload(s: Settings) {
  return {
    restaurantName: s.name.trim(),
    legalName: s.legalName,
    phone: s.phone,
    email: s.email,
    ntn: s.ntn,
    praNo: s.praNo,
    logoUrl: s.logo,
    dayClosesAt: s.dayCloses,
    deductOn: s.deductOn,
    taxAuthority: s.authority,
    taxCashBps: Math.round(s.taxCash * 100),
    taxCardBps: Math.round(s.taxCard * 100),
    taxInclusive: s.inclusive,
    serviceEnabled: s.service,
    serviceRateBps: Math.round(s.serviceRate * 100),
    serviceOn: s.serviceOn,
    deliveryFee: Math.round(s.deliveryFee),
    freeDeliveryAbove: Math.round(s.freeAbove),
    packagingEnabled: s.packaging,
    packagingFee: Math.round(s.packagingFee),
    roundMode: s.round,
    receiptConfig: {
      receiptName: s.receiptName,
      paper: s.paper,
      copies: s.copies,
      autoPrint: s.autoPrint,
      showAddress: s.showAddress,
      showNtn: s.showNtn,
      showWaiter: s.showWaiter,
      showNotes: s.showNotes,
      showTaxBreak: s.showTaxBreak,
      showQr: s.showQr,
      footer: s.footer,
      footerLang: s.footerLang,
    } as Record<string, unknown>,
    securityConfig: {
      maxCashierDiscountPct: s.discountMax,
      pinVoids: s.pinVoids,
      voidLimit: Math.round(s.voidLimit),
      refundsNeedManager: s.refundsNeedManager,
      drawerNeedsPin: s.drawerNeedsPin,
      reprintNeedsPin: s.reprintNeedsPin,
      idleLockMins: s.autoLock === "off" ? 0 : Number(s.autoLock),
      pinLength: s.pinLength === "6" ? 6 : 4,
      maskPhones: s.maskPhones,
    } as Record<string, unknown>,
    prefs: {
      openPrice: s.openPrice,
      orderPrefix: s.orderPrefix,
      billPrefix: s.billPrefix,
      methods: s.methods,
      kdsTarget: s.kdsTarget,
      kdsWarn: s.kdsWarn,
      kotPerStation: s.kotPerStation,
      ticketSound: s.ticketSound,
      paidBreaks: s.paidBreaks,
      soldOut: s.soldOut,
      notify: sanitizeNotify(s.notify, DEFAULT_SETTINGS.notify),
      happyHour: s.happyHour,
      happyFrom: s.happyFrom,
      happyTo: s.happyTo,
      happyPct: s.happyPct,
      happyOn: s.happyOn,
      timerStartsOn: s.timerStartsOn,
      kotAutoPrint: s.kotAutoPrint,
      bumpTellsWaiter: s.bumpTellsWaiter,
      autoFreeTable: s.autoFreeTable,
      auto86: s.auto86,
      trackStock: s.trackStock,
      drawerKick: s.drawerKick,
      quickCash: s.quickCash,
      tips: s.tips,
      splitBill: s.splitBill,
      discountPresets: s.discountPresets,
      holdOrders: s.holdOrders,
      minDelivery: s.minDelivery,
      orderTypes: s.orderTypes,
      tableService: s.tableService,
      guestsRequired: s.guestsRequired,
      promoCodes: s.promoCodes,
      autoBackup: s.autoBackup,
      backupTime: s.backupTime,
      wasteNeedsReason: s.wasteNeedsReason,
      dateFormat: s.dateFormat,
      timeFormat: s.timeFormat,
      phoneRequired: s.phoneRequired,
      prepEstimate: Math.round(s.prepEstimate),
      assignWaiter: s.assignWaiter,
      turnTarget: Math.round(s.turnTarget),
      reservationHold: Math.round(s.reservationHold),
      showPhotos: s.showPhotos,
      menuSort: s.menuSort,
      askModifiers: s.askModifiers,
      printBeforePay: s.printBeforePay,
      creditLimit: Math.round(s.creditLimit),
      mergeTables: s.mergeTables,
      sellWhenOut: s.sellWhenOut,
      lowStockPct: Math.round(s.lowStockPct),
      loyalty: s.loyalty,
      loyaltyRate: s.loyaltyRate,
      loyaltyMaxRedeemPct: Math.round(s.loyaltyMaxRedeemPct),
      expenseApprovalAbove: Math.round(s.expenseApprovalAbove),
      depositFromGuests: Math.round(s.depositFromGuests),
      depositPerGuest: Math.round(s.depositPerGuest),
    } as Record<string, unknown>,
  };
}

/** Builds a sparse PATCH payload containing only keys that changed relative to `prev`. */
export function toServerSettingsPatch(s: Settings, prev?: Settings): Record<string, unknown> {
  const next = buildFullServerSettingsPayload(s);
  if (!prev) return next;
  const base = buildFullServerSettingsPayload(prev);
  const patch: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(next)) {
    if (k === "receiptConfig" || k === "securityConfig" || k === "prefs") {
      const diff = diffRecord(v as Record<string, unknown>, base[k] as Record<string, unknown>);
      if (Object.keys(diff).length > 0) patch[k] = diff;
      continue;
    }
    if (!sameVal(v, base[k as keyof typeof base])) {
      patch[k] = v;
    }
  }
  return patch;
}

/** Hydrates the reactive settings store from `GET /api/settings` (called by `<AppProviders />`). */
export function hydrateSettingsFromServer(dto: ServerSettingsSnapshot) {
  activeServerBranchId = dto.branchId;
  const merged = mergeServerIntoSettings(getSettings(), dto);
  try {
    localStorage.setItem(KEY, JSON.stringify(merged));
  } catch {}
  current = merged;
  applyCharges(merged);
  notify();
}

/** Persists only changed settings fields to the server first, then merges authoritative server state locally. */
export async function saveSettingsAsync(
  s: Settings,
  base?: Settings,
): Promise<{ ok: true; settings: Settings } | { ok: false; message: string }> {
  const compareBase = base ?? current ?? undefined;
  let merged = s;
  try {
    const patch = toServerSettingsPatch(s, compareBase);
    if (Object.keys(patch).length > 0) {
      const dto = await apiPatch<ServerSettingsSnapshot>("/api/settings", patch);
      activeServerBranchId = dto.branchId;
      merged = mergeServerIntoSettings(s, dto);
    }
    if (activeServerBranchId && activeServerBranchId in s.branches) {
      const bid = activeServerBranchId as BranchId;
      const b = s.branches[bid];
      const prevB = compareBase?.branches?.[bid];
      const branchChanged = !prevB || !sameVal(b, prevB);
      if (branchChanged) {
        const branchDto = await apiPatch<{
          address: string;
          phone: string;
          opensAt: string;
          closesAt: string;
          isOpen: boolean;
        }>(`/api/branches/${activeServerBranchId}`, {
          address: b.address,
          phone: b.phone,
          opensAt: b.opens,
          closesAt: b.closes,
          isOpen: b.open,
        });
        merged = {
          ...merged,
          branches: {
            ...merged.branches,
            [bid]: {
              address: branchDto.address,
              phone: branchDto.phone,
              opens: branchDto.opensAt,
              closes: branchDto.closesAt,
              open: branchDto.isOpen,
            },
          },
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Could not save settings",
    };
  }

  try {
    localStorage.setItem(KEY, JSON.stringify(merged));
  } catch {}
  current = merged;
  applyCharges(merged);
  notify();
  return { ok: true, settings: merged };
}

/** Save locally immediately and persist changed fields to `PATCH /api/settings` (+ active branch if changed). */
export function saveSettings(s: Settings) {
  const prev = current;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
  current = s;
  applyCharges(s);
  notify();

  if (typeof window !== "undefined") {
    const patch = toServerSettingsPatch(s, prev ?? undefined);
    if (Object.keys(patch).length > 0) {
      void apiPatch<ServerSettingsSnapshot>("/api/settings", patch)
        .then((dto) => {
          activeServerBranchId = dto.branchId;
        })
        .catch(() => {
          // Non-manager or unauthenticated contexts keep local preview without crashing UI
        });
    }

    if (activeServerBranchId && activeServerBranchId in s.branches) {
      const bid = activeServerBranchId as BranchId;
      const b = s.branches[bid];
      if (!prev || !sameVal(b, prev.branches[bid])) {
        void apiPatch(`/api/branches/${activeServerBranchId}`, {
          address: b.address,
          phone: b.phone,
          opensAt: b.opens,
          closesAt: b.closes,
          isOpen: b.open,
        }).catch(() => {});
      }
    }
  }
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
