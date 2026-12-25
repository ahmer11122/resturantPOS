import path from "node:path";
import { pathToFileURL } from "node:url";
import { eq, sql } from "drizzle-orm";
import { CATEGORY_ADD_ONS } from "@/lib/add-ons";
import { CATEGORY_PHOTO, DISH_PHOTO, GIFT_VOUCHERS, PROMO_CODES } from "@/lib/dish-media";
import { newId } from "@/lib/id";
import { INGREDIENTS, RECIPES, SUPPLIERS } from "@/lib/inventory-data";
import { COST_RATIO, categories, menu as defaultMenu, type BuiltInCategoryId } from "@/lib/menu-data";
import { DEFAULT_ROLE_PERMS, type KdsStation, type Perm, type RoleId } from "@/lib/permissions";
import { areas as defaultAreas, tables as defaultTables } from "@/lib/pos-data";
import { FOOD_TYPE_FOR } from "@/lib/size-templates";
import type { TeamId } from "@/lib/staff-data";
import { buildStock, skuOf } from "@/lib/stock-data";
import { getBaseScale, toBaseUnits } from "@/lib/stock-units";
import { hashPin } from "@/server/auth/password";
import { closeDb, getDb, type PosDb } from "./index";
import {
  branches,
  customers,
  diningTables,
  dishRecipes,
  floorAreas,
  giftVouchers,
  menuItems,
  menuSections,
  printers,
  promoCodes,
  sequences,
  settings,
  staffMembers,
  stockItems,
  stockMovements,
  suppliers,
} from "./schema";

export const DEFAULT_BRANCH_ID = "gulberg";

const CREDIT_CUSTOMERS = [
  { id: 3, name: "Systems Ltd (office lunch)", phone: "0311-1419154", area: "Garden Town", creditLimit: 50000, openingCredit: 14810, openingPoints: 379 },
  { id: 14, name: "Arfa Tower tenants", phone: "0333-8665448", area: "Gulberg III", creditLimit: 50000, openingCredit: 700, openingPoints: 551 },
  { id: 25, name: "Junaid Gill", phone: "0311-5480178", area: "Cantt", creditLimit: 10000, openingCredit: 4730, openingPoints: 799 },
  { id: 36, name: "Packages Mall office", phone: "0345-3763360", area: "Bahria Town", creditLimit: 50000, openingCredit: 4760, openingPoints: 22 },
  { id: 47, name: "Jazz regional office", phone: "0345-2654541", area: "DHA Phase 6", creditLimit: 50000, openingCredit: 18010, openingPoints: 232 },
  { id: 58, name: "Shaukat Khanum (staff)", phone: "0300-7249216", area: "DHA Phase 3", creditLimit: 50000, openingCredit: 15100, openingPoints: 152 },
  { id: 69, name: "Fatima Nawaz", phone: "0333-8727451", area: "Valencia", creditLimit: 20000, openingCredit: 380, openingPoints: 232 },
  { id: 80, name: "Imran Rana", phone: "0321-5625090", area: "Johar Town", creditLimit: 20000, openingCredit: 2790, openingPoints: 329 },
  { id: 91, name: "Lahore Grammar (staff)", phone: "0301-8834351", area: "Model Town", creditLimit: 50000, openingCredit: 16300, openingPoints: 510 },
  { id: 102, name: "Imran Gill", phone: "0301-1803858", area: "Shadman", creditLimit: 20000, openingCredit: 4930, openingPoints: 445 },
  { id: 113, name: "Usman Hashmi", phone: "0321-5327697", area: "Model Town", creditLimit: 10000, openingCredit: 2200, openingPoints: 641 },
  { id: 124, name: "Shaukat Khanum (staff)", phone: "0333-3116333", area: "Model Town", creditLimit: 50000, openingCredit: 8560, openingPoints: 395 },
] as const;

interface StaffSeedSpec {
  id: string;
  empId: string;
  name: string;
  phone: string;
  title: string;
  photoUrl: string;
  role: RoleId;
  workplaceStation: string;
  kdsStation: KdsStation | null;
  team: TeamId;
  hourlyRate: number;
  pin: string;
  extraPerms?: Perm[];
  joinedIso: string;
}

const PORTRAIT = (id: string) => `https://images.unsplash.com/photo-${id}?w=192&h=192&fit=crop&crop=faces&q=80`;

/**
 * Default branch staff aligned 1-to-1 with `src/lib/staff-data.ts` IDs (`S-01`..`S-15`).
 * Distinct 4-digit PINs allow testing every role immediately (`1234` = Manager Faisal Mirza).
 */
export const DEFAULT_STAFF_SEEDS: readonly StaffSeedSpec[] = [
  { id: "S-01", empId: "SR-1010", name: "Imran Ali", phone: "0346 9021117", title: "Cook", photoUrl: PORTRAIT("1618306842557-a2515acf2112"), role: "kitchen", workplaceStation: "Karahi", kdsStation: "Kitchen", team: "kitchen", hourlyRate: 520, pin: "5555", joinedIso: "2024-08-01" },
  { id: "S-02", empId: "SR-1002", name: "Faisal Mirza", phone: "0300 4412908", title: "Manager", photoUrl: PORTRAIT("1594823825986-a3e022974919"), role: "manager", workplaceStation: "Floor", kdsStation: null, team: "front", hourlyRate: 900, pin: "1234", joinedIso: "2022-01-15" },
  { id: "S-03", empId: "SR-1007", name: "Ayesha Rauf", phone: "0321 7765120", title: "Waiter", photoUrl: PORTRAIT("1573497019707-1c04de26e58c"), role: "waiter", workplaceStation: "Main hall", kdsStation: null, team: "front", hourlyRate: 400, pin: "3333", extraPerms: ["discounts"], joinedIso: "2024-03-01" },
  { id: "S-04", empId: "SR-1004", name: "Saad Hussain", phone: "0333 2290455", title: "Waiter", photoUrl: PORTRAIT("1621960883434-e910537c8052"), role: "waiter", workplaceStation: "Family hall", kdsStation: null, team: "front", hourlyRate: 400, pin: "3334", joinedIso: "2023-06-01" },
  { id: "S-05", empId: "SR-1003", name: "Usman Malik", phone: "0300 8812334", title: "Cashier", photoUrl: PORTRAIT("1757744705465-ea08b0ddc38a"), role: "cashier", workplaceStation: "Counter 1", kdsStation: null, team: "counter", hourlyRate: 450, pin: "2222", joinedIso: "2022-11-01" },
  { id: "S-06", empId: "SR-1001", name: "Bilal Qureshi", phone: "0301 5578230", title: "Head chef", photoUrl: PORTRAIT("1633888631696-a39d2d1f9865"), role: "kitchen-lead", workplaceStation: "Kitchen", kdsStation: "Kitchen", team: "kitchen", hourlyRate: 1000, pin: "4444", joinedIso: "2021-02-01" },
  { id: "S-07", empId: "SR-1006", name: "Hamza Tariq", phone: "0322 1180642", title: "Cook", photoUrl: PORTRAIT("1719154718540-8ef3d94e7712"), role: "kitchen", workplaceStation: "Tandoor", kdsStation: "Tandoor", team: "kitchen", hourlyRate: 550, pin: "5556", joinedIso: "2023-09-01" },
  { id: "S-08", empId: "SR-1012", name: "Fahad Butt", phone: "0315 3307864", title: "Kitchen helper", photoUrl: PORTRAIT("1625241152315-4a698f74ceb7"), role: "kitchen", workplaceStation: "Dishwash", kdsStation: null, team: "kitchen", hourlyRate: 300, pin: "5557", joinedIso: "2025-10-01" },
  { id: "S-09", empId: "SR-1008", name: "Kashif Javed", phone: "0300 6655902", title: "Rider", photoUrl: PORTRAIT("1507003211169-0a1dd7228f2d"), role: "rider", workplaceStation: "Delivery", kdsStation: null, team: "delivery", hourlyRate: 350, pin: "7777", joinedIso: "2024-04-01" },
  { id: "S-10", empId: "SR-1005", name: "Nida Kamal", phone: "0312 4409871", title: "Cashier", photoUrl: PORTRAIT("1749700332031-cf99864959ea"), role: "cashier", workplaceStation: "Takeaway", kdsStation: null, team: "counter", hourlyRate: 450, pin: "2223", joinedIso: "2023-07-01" },
  { id: "S-11", empId: "SR-1013", name: "Mariam Shah", phone: "0345 6620718", title: "Waiter", photoUrl: PORTRAIT("1658724683859-7f366527255d"), role: "waiter", workplaceStation: "Rooftop", kdsStation: null, team: "front", hourlyRate: 400, pin: "3335", joinedIso: "2025-10-01" },
  { id: "S-12", empId: "SR-1009", name: "Sana Iqbal", phone: "0331 2208547", title: "Host", photoUrl: PORTRAIT("1541657333963-d31b55f58de1"), role: "host", workplaceStation: "Front door", kdsStation: null, team: "front", hourlyRate: 380, pin: "6666", joinedIso: "2024-05-01" },
  { id: "S-13", empId: "SR-1011", name: "Ali Raza", phone: "0344 7719036", title: "Rider", photoUrl: PORTRAIT("1617718860170-dd5d9f2ed43d"), role: "rider", workplaceStation: "Delivery", kdsStation: null, team: "delivery", hourlyRate: 350, pin: "7778", joinedIso: "2024-12-01" },
  { id: "S-14", empId: "SR-1014", name: "Rabia Noor", phone: "0322 5518842", title: "Waiter", photoUrl: PORTRAIT("1536766768598-e09213fdcf22"), role: "waiter", workplaceStation: "Family hall", kdsStation: null, team: "front", hourlyRate: 400, pin: "3336", joinedIso: "2026-02-01" },
  { id: "S-15", empId: "SR-1015", name: "Zubair Ahmed", phone: "0312 4470391", title: "Cook", photoUrl: PORTRAIT("1711374316403-2bfa31ae9c2a"), role: "kitchen", workplaceStation: "Tandoor", kdsStation: "Tandoor", team: "kitchen", hourlyRate: 520, pin: "5558", joinedIso: "2025-05-01" },
];

/** Idempotently seeds the initial branch, settings row, and running sequences (synchronous). */
export function seedDatabase(db: PosDb): { branchId: string } {
  const now = Date.now();

  db.transaction((tx) => {
    tx.insert(branches)
      .values({
        id: DEFAULT_BRANCH_ID,
        code: "GLB-01",
        name: "Gulberg",
        address: "MM Alam Road, Gulberg III, Lahore",
        phone: "042-3577 1122",
        opensAt: "12:00",
        closesAt: "01:00",
        isOpen: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();

    tx.insert(settings)
      .values({
        id: `settings-${DEFAULT_BRANCH_ID}`,
        branchId: DEFAULT_BRANCH_ID,
        restaurantName: "Spice Route",
        legalName: "Spice Route Foods (Pvt) Ltd",
        phone: "042-3577 1122",
        email: "accounts@spiceroute.pk",
        ntn: "7341196-2",
        praNo: "P-0042",
        logoUrl: "",
        dayClosesAt: "04:00",
        deductOn: "sent",
        taxAuthority: "PRA",
        taxCashBps: 1600,
        taxCardBps: 500,
        taxInclusive: 0,
        serviceEnabled: 0,
        serviceRateBps: 500,
        serviceOnJson: JSON.stringify(["dine"]),
        deliveryFee: 150,
        freeDeliveryAbove: 2500,
        packagingEnabled: 1,
        packagingFee: 50,
        roundMode: "5",
        receiptConfigJson: JSON.stringify({
          receiptName: "Spice Route",
          paper: "80",
          copies: 1,
          autoPrint: true,
          showAddress: true,
          showNtn: true,
          showWaiter: true,
          showNotes: true,
          showTaxBreak: true,
          showQr: true,
          footer: "Thank you for dining with us! Follow @spiceroute.pk",
          footerLang: "both",
        }),
        securityConfigJson: JSON.stringify({
          rolePerms: DEFAULT_ROLE_PERMS,
          maxCashierDiscountPct: 20,
          pinVoids: true,
          voidLimit: 500,
          refundsNeedManager: true,
          drawerNeedsPin: true,
          reprintNeedsPin: true,
          idleLockMins: 5,
          pinLength: 4,
          maskPhones: true,
        }),
        prefsJson: JSON.stringify({
          qrOpen: true,
          qrMode: "check",
          openPrice: false,
          orderPrefix: "SR-",
          billPrefix: "INV-",
          methods: { cash: true, card: true, jazzcash: true, easypaisa: true, bank: false, credit: true },
          kdsTarget: 15,
          kdsWarn: 10,
          kotPerStation: true,
          ticketSound: "chime",
          language: "en",
          paidBreaks: false,
          autoClockOut: "03:00",
          soldOut: "grey",
          notify: {
            late: ["app"],
            stock: ["app", "wa"],
            dayClose: ["email", "wa"],
            refunds: ["app"],
            reservations: ["app"],
          },
        }),
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();

    tx.insert(sequences)
      .values([
        { key: `bill:${DEFAULT_BRANCH_ID}`, value: 1052 },
        { key: "emp:global", value: 1015 },
        { key: `po:${DEFAULT_BRANCH_ID}`, value: 1000 },
      ])
      .onConflictDoNothing()
      .run();
  });

  return { branchId: DEFAULT_BRANCH_ID };
}

/**
 * Idempotently seeds default branch staff with async `scrypt` PIN hashes.
 * Runs all async hashing outside the synchronous `better-sqlite3` transaction.
 */
export async function seedStaff(db: PosDb): Promise<{ seeded: number }> {
  const existingIds = new Set(
    db
      .select({ id: staffMembers.id })
      .from(staffMembers)
      .where(eq(staffMembers.branchId, DEFAULT_BRANCH_ID))
      .all()
      .map((r) => r.id),
  );

  const missing = DEFAULT_STAFF_SEEDS.filter((s) => !existingIds.has(s.id));
  if (missing.length === 0) {
    return { seeded: 0 };
  }

  const now = Date.now();
  const prepared = await Promise.all(
    missing.map(async (s) => ({
      id: s.id,
      branchId: DEFAULT_BRANCH_ID,
      empId: s.empId,
      name: s.name,
      phone: s.phone,
      title: s.title,
      photoUrl: s.photoUrl,
      role: s.role,
      workplaceStation: s.workplaceStation,
      kdsStation: s.kdsStation,
      team: s.team,
      hourlyRate: s.hourlyRate,
      pinHash: await hashPin(s.pin),
      pinLength: s.pin.length,
      extraPermsJson: JSON.stringify(s.extraPerms ?? []),
      revokedPermsJson: "[]",
      active: 1,
      joinedAt: Date.parse(s.joinedIso),
      createdAt: now,
      updatedAt: now,
    })),
  );

  let inserted = 0;
  db.transaction((tx) => {
    for (const row of prepared) {
      const res = tx.insert(staffMembers).values(row).onConflictDoNothing().run();
      inserted += res.changes;
    }
    tx.insert(sequences)
      .values({ key: "emp:global", value: 1015 })
      .onConflictDoUpdate({
        target: sequences.key,
        set: { value: sql`MAX(${sequences.value}, 1015)` },
      })
      .run();
  });

  return { seeded: inserted };
}

const BUILT_IN_SECTION_STATIONS: Record<BuiltInCategoryId, KdsStation> = {
  curries: "Kitchen",
  bbq: "BBQ",
  rice: "Kitchen",
  breads: "Tandoor",
  fastfood: "Kitchen",
  starters: "Kitchen",
  drinks: "Bar",
  desserts: "Kitchen",
};

/** Idempotently seeds the 8 built-in menu sections (with `CATEGORY_ADD_ONS`) and default menu items. */
export function seedMenu(db: PosDb): { sectionsSeeded: number; itemsSeeded: number } {
  const now = Date.now();
  let sectionsSeeded = 0;
  let itemsSeeded = 0;

  db.transaction((tx) => {
    const builtInSections = categories.filter(
      (c): c is { id: BuiltInCategoryId; label: string; emoji: string } =>
        c.id !== "all" && c.id !== "popular",
    );

    builtInSections.forEach((sec, idx) => {
      const res = tx
        .insert(menuSections)
        .values({
          id: sec.id,
          label: sec.label,
          emoji: sec.emoji,
          photoUrl: CATEGORY_PHOTO[sec.id] ?? "",
          tint: "",
          foodType: FOOD_TYPE_FOR[sec.id] ?? "desi",
          defaultStation: BUILT_IN_SECTION_STATIONS[sec.id] ?? "Kitchen",
          addOnsJson: JSON.stringify(CATEGORY_ADD_ONS[sec.id] ?? []),
          costRatio: COST_RATIO[sec.id] ?? 0.35,
          note: "",
          sortOrder: idx,
          isCustom: 0,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      sectionsSeeded += res.changes;
    });

    defaultMenu.forEach((item, idx) => {
      const base = item.variants?.[0]?.price ?? item.price;
      const ratio = COST_RATIO[item.category as BuiltInCategoryId] ?? 0.35;
      const costPrice = item.cost ?? Math.round((base * ratio) / 10) * 10;
      const res = tx
        .insert(menuItems)
        .values({
          id: item.id,
          sectionId: item.category,
          name: item.name,
          emoji: item.emoji,
          description: item.description ?? "",
          imageUrl: DISH_PHOTO[item.id] ?? "",
          basePrice: item.price,
          costPrice,
          station: item.station,
          popular: item.popular ? 1 : 0,
          soldOut: item.soldOut ? 1 : 0,
          isDeal: item.deal?.length ? 1 : 0,
          variantsJson: JSON.stringify(item.variants ?? []),
          modifiersJson: JSON.stringify(item.modifiers ?? []),
          dealPartsJson: JSON.stringify(item.deal ?? []),
          sortOrder: idx,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      itemsSeeded += res.changes;
    });
  });

  return { sectionsSeeded, itemsSeeded };
}

/** Idempotently seeds the 3 floor areas and 19 dining tables with stable revocable QR tokens. */
export function seedTables(db: PosDb): { areasSeeded: number; tablesSeeded: number } {
  const now = Date.now();
  let areasSeeded = 0;
  let tablesSeeded = 0;

  db.transaction((tx) => {
    defaultAreas.forEach((area, idx) => {
      const res = tx
        .insert(floorAreas)
        .values({
          id: area.id,
          branchId: DEFAULT_BRANCH_ID,
          name: area.name,
          prefix: area.prefix,
          decorJson: JSON.stringify(area.decor),
          sortOrder: idx,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      areasSeeded += res.changes;
    });

    defaultTables.forEach((t) => {
      const tableId = `${DEFAULT_BRANCH_ID}-${t.no.toLowerCase()}`;
      const res = tx
        .insert(diningTables)
        .values({
          id: tableId,
          branchId: DEFAULT_BRANCH_ID,
          areaId: t.area,
          tableNo: t.no,
          seats: t.seats,
          cx: t.cx,
          cy: t.cy,
          status: "available",
          qrToken: `qr-${DEFAULT_BRANCH_ID}-${t.no.toLowerCase()}-${newId().slice(0, 8)}`,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      tablesSeeded += res.changes;
    });
  });

  return { areasSeeded, tablesSeeded };
}

/** Idempotently seeds default promo codes, gift vouchers, and branch credit (Khata) customers. */
export function seedPromosVouchersAndCustomers(db: PosDb): {
  promosSeeded: number;
  vouchersSeeded: number;
  customersSeeded: number;
} {
  const now = Date.now();
  let promosSeeded = 0;
  let vouchersSeeded = 0;
  let customersSeeded = 0;

  db.transaction((tx) => {
    for (const [code, spec] of Object.entries(PROMO_CODES)) {
      const res = tx
        .insert(promoCodes)
        .values({
          code: code.toUpperCase(),
          branchId: DEFAULT_BRANCH_ID,
          discountPct: spec.pct,
          maxDiscount: null,
          minOrder: 0,
          active: 1,
          expiresAt: null,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
      promosSeeded += res.changes;
    }

    for (const [code, spec] of Object.entries(GIFT_VOUCHERS)) {
      const res = tx
        .insert(giftVouchers)
        .values({
          code: code.toUpperCase(),
          branchId: DEFAULT_BRANCH_ID,
          initialValue: spec.value,
          remainingValue: spec.value,
          active: 1,
          expiresAt: null,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
      vouchersSeeded += res.changes;
    }

    for (const c of CREDIT_CUSTOMERS.slice(0, 12)) {
      const res = tx
        .insert(customers)
        .values({
          id: `cust-${c.id}`,
          homeBranchId: DEFAULT_BRANCH_ID,
          name: c.name,
          phone: c.phone,
          area: c.area,
          creditLimit: c.creditLimit,
          creditBalance: c.openingCredit,
          loyaltyPoints: c.openingPoints,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      customersSeeded += res.changes;
    }
  });

  return { promosSeeded, vouchersSeeded, customersSeeded };
}

/** Idempotently seeds the 5 branch printers (disabled with empty address until configured on LAN/USB). */
export function seedPrinters(db: PosDb): { printersSeeded: number } {
  const now = Date.now();
  const defaults: Array<{
    id: string;
    name: string;
    prints: "receipt" | "Kitchen" | "BBQ" | "Tandoor" | "Bar";
    kickDrawer: number;
  }> = [
    { id: `${DEFAULT_BRANCH_ID}-counter`, name: "Counter printer", prints: "receipt", kickDrawer: 1 },
    { id: `${DEFAULT_BRANCH_ID}-kitchen`, name: "Kitchen printer", prints: "Kitchen", kickDrawer: 0 },
    { id: `${DEFAULT_BRANCH_ID}-tandoor`, name: "Tandoor printer", prints: "Tandoor", kickDrawer: 0 },
    { id: `${DEFAULT_BRANCH_ID}-bbq`, name: "BBQ printer", prints: "BBQ", kickDrawer: 0 },
    { id: `${DEFAULT_BRANCH_ID}-bar`, name: "Bar printer", prints: "Bar", kickDrawer: 0 },
  ];

  let printersSeeded = 0;
  db.transaction((tx) => {
    for (const p of defaults) {
      const res = tx
        .insert(printers)
        .values({
          id: p.id,
          branchId: DEFAULT_BRANCH_ID,
          name: p.name,
          linkType: "LAN",
          address: "",
          paperWidth: 80,
          prints: p.prints,
          kickDrawer: p.kickDrawer,
          enabled: 0,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      printersSeeded += res.changes;
    }
  });

  return { printersSeeded };
}

/**
 * Idempotently seeds branch suppliers, scaled-integer stock items (with matching opening
 * stock_movements rows so on_hand_base === SUM(qty_delta_base)), and built-in dish recipes.
 */
export function seedInventory(db: PosDb): {
  suppliersSeeded: number;
  stockSeeded: number;
  recipesSeeded: number;
} {
  const now = Date.now();
  const initialStock = buildStock(1);
  const ingById = new Map(INGREDIENTS.map((ing) => [ing.id, ing]));
  const skuByIngId = new Map<string, string>();
  let suppliersSeeded = 0;
  let stockSeeded = 0;
  let recipesSeeded = 0;

  db.transaction((tx) => {
    for (const sup of SUPPLIERS) {
      const res = tx
        .insert(suppliers)
        .values({
          id: sup.id,
          branchId: DEFAULT_BRANCH_ID,
          name: sup.name,
          phone: "",
          deliveryEveryDays: sup.every,
          creditTermsDays: sup.terms,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
      suppliersSeeded += res.changes;
    }

    initialStock.forEach((item, idx) => {
      const ing = ingById.get(item.id);
      const sku = item.sku ?? skuOf(idx + 1);
      skuByIngId.set(item.id, sku);

      const scale = getBaseScale(item.unit);
      const onHandBase = toBaseUnits(item.on, scale);
      const parLevelBase = toBaseUnits(item.par, scale);
      const minLevelBase = Math.round(parLevelBase * 0.25);
      const maxLevelBase = Math.round(parLevelBase * 1.15);
      const reorderQtyBase = toBaseUnits(item.orderQty || Math.max(1, item.par * 0.5), scale);
      const stockId = `${DEFAULT_BRANCH_ID}-${item.id}`;
      const shelfDays = item.exp !== undefined ? Math.max(0, item.exp) : 0;
      const expiresAt = item.exp !== undefined ? now + item.exp * 86_400_000 : null;

      const insItem = tx
        .insert(stockItems)
        .values({
          id: stockId,
          branchId: DEFAULT_BRANCH_ID,
          sku,
          name: item.name,
          category: item.category ?? "",
          unit: item.unit,
          baseScale: scale,
          location: item.loc,
          supplierId: item.supplierId,
          unitCost: Math.round(item.cost),
          onHandBase: 0,
          parLevelBase,
          minLevelBase,
          maxLevelBase,
          reorderQtyBase,
          shelfDays,
          perishable: ing?.perishable ? 1 : 0,
          track: 1,
          expiresAt,
          lastCountedAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      stockSeeded += insItem.changes;

      if (onHandBase > 0) {
        const insMove = tx
          .insert(stockMovements)
          .values({
            id: `open-${stockId}`,
            branchId: DEFAULT_BRANCH_ID,
            stockItemId: stockId,
            kind: "purchase",
            qtyDeltaBase: onHandBase,
            unitCost: Math.round(item.cost),
            refType: "opening",
            refId: `opening:${stockId}`,
            reason: "Opening inventory",
            actorId: null,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();

        if (insMove.changes > 0) {
          tx.update(stockItems)
            .set({
              onHandBase: sql`${stockItems.onHandBase} + ${onHandBase}`,
              updatedAt: now,
            })
            .where(eq(stockItems.id, stockId))
            .run();
        }
      }
    });

    tx.insert(sequences)
      .values({ key: `sku:${DEFAULT_BRANCH_ID}`, value: initialStock.length })
      .onConflictDoUpdate({
        target: sequences.key,
        set: { value: sql`MAX(${sequences.value}, ${initialStock.length})` },
      })
      .run();

    // Seed built-in dish recipes linking menu_items -> stock_items SKUs
    const existingMenuIds = new Set(
      tx
        .select({ id: menuItems.id })
        .from(menuItems)
        .all()
        .map((r) => r.id),
    );

    for (const [menuItemId, ingMap] of Object.entries(RECIPES)) {
      if (!existingMenuIds.has(menuItemId)) continue;
      for (const [ingId, qty] of Object.entries(ingMap)) {
        const ing = ingById.get(ingId);
        const sku = skuByIngId.get(ingId);
        if (!ing || !sku) continue;
        const qtyBase = toBaseUnits(qty, ing.unit);
        if (qtyBase <= 0) continue;
        const res = tx
          .insert(dishRecipes)
          .values({
            id: `recipe-${menuItemId}-${ingId}`,
            menuItemId,
            variantId: null,
            stockSku: sku,
            qtyBasePerUnit: qtyBase,
          })
          .onConflictDoNothing()
          .run();
        recipesSeeded += res.changes;
      }
    }
  });

  return { suppliersSeeded, stockSeeded, recipesSeeded };
}

/** Runs core + staff + menu + tables + promos/vouchers/customers + printers + inventory seeding idempotently. */
export async function seedAll(
  db: PosDb,
): Promise<{
  branchId: string;
  staffSeeded: number;
  sectionsSeeded: number;
  itemsSeeded: number;
  areasSeeded: number;
  tablesSeeded: number;
  promosSeeded: number;
  vouchersSeeded: number;
  customersSeeded: number;
  printersSeeded: number;
  suppliersSeeded: number;
  stockSeeded: number;
  recipesSeeded: number;
}> {
  const { branchId } = seedDatabase(db);
  const { seeded: staffSeeded } = await seedStaff(db);
  const { sectionsSeeded, itemsSeeded } = seedMenu(db);
  const { areasSeeded, tablesSeeded } = seedTables(db);
  const { promosSeeded, vouchersSeeded, customersSeeded } = seedPromosVouchersAndCustomers(db);
  const { printersSeeded } = seedPrinters(db);
  const { suppliersSeeded, stockSeeded, recipesSeeded } = seedInventory(db);
  return {
    branchId,
    staffSeeded,
    sectionsSeeded,
    itemsSeeded,
    areasSeeded,
    tablesSeeded,
    promosSeeded,
    vouchersSeeded,
    customersSeeded,
    printersSeeded,
    suppliersSeeded,
    stockSeeded,
    recipesSeeded,
  };
}

export function canRunSeedCli(
  env: Record<string, string | undefined> = process.env,
  argv: readonly string[] = process.argv.slice(2),
): boolean {
  if (env.NODE_ENV !== "production") return true;
  return (
    env.ALLOW_PRODUCTION_SEED === "true" ||
    argv.includes("--allow-production-seed")
  );
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  if (!canRunSeedCli()) {
    console.error(
      "Refusing to run db:seed in NODE_ENV=production: it inserts demo staff with publicly known PINs (1234, 2222, ...) and demo promos/vouchers/menu. Re-run with --allow-production-seed or ALLOW_PRODUCTION_SEED=true only if you truly intend this.",
    );
    process.exitCode = 1;
  } else {
    (async () => {
      try {
        const db = getDb();
        const res = await seedAll(db);
        console.log(
          `Seeded branch "${res.branchId}" (new staff: ${res.staffSeeded}, sections: ${res.sectionsSeeded}, menu items: ${res.itemsSeeded}, areas: ${res.areasSeeded}, tables: ${res.tablesSeeded}, promos: ${res.promosSeeded}, vouchers: ${res.vouchersSeeded}, customers: ${res.customersSeeded}, printers: ${res.printersSeeded}, suppliers: ${res.suppliersSeeded}, stock: ${res.stockSeeded}, recipes: ${res.recipesSeeded})`,
        );
      } catch (err) {
        console.error("Seed failed:", err);
        process.exitCode = 1;
      } finally {
        closeDb();
      }
    })();
  }
}
