import path from "node:path";
import { pathToFileURL } from "node:url";
import { closeDb, getDb, type PosDb } from "./index";
import { branches, sequences, settings } from "./schema";

export const DEFAULT_BRANCH_ID = "gulberg";

const DEFAULT_ROLE_PERMS = {
  manager: ["orders", "discounts", "voids", "refunds", "drawer", "menu", "reports", "staff", "dayClose"],
  cashier: ["orders", "discounts", "dayClose"],
  waiter: ["orders"],
  host: ["orders"],
  "kitchen-lead": ["voids", "menu", "reports"],
  kitchen: [],
  rider: [],
};

/** Idempotently seeds the initial branch, settings row, and running sequences. */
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
        { key: "emp:global", value: 1000 },
        { key: `po:${DEFAULT_BRANCH_ID}`, value: 1000 },
      ])
      .onConflictDoNothing()
      .run();
  });

  return { branchId: DEFAULT_BRANCH_ID };
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const db = getDb();
    const res = seedDatabase(db);
    console.log(`Seeded core data for branch "${res.branchId}"`);
  } catch (err) {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}
