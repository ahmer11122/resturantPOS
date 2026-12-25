import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getBusinessDate } from "@/lib/business-date";
import { matchesDishQuery } from "@/lib/dish-search";
import { newId } from "@/lib/id";
import { DEFAULT_ROLE_PERMS } from "@/lib/permissions";
import type { AuthContext } from "@/server/auth/guard";
import { closeDb, getDb } from "@/server/db";
import {
  attendancePunches,
  auditLogs,
  cashDrawerMoves,
  dishRecipes,
  menuItems,
  orderLines,
  orderRefunds,
  orders,
  purchaseOrders,
  shifts,
  staffMembers,
  stockItems,
} from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";
import {
  createSmartDraftPurchaseOrders,
  getMenuSuggestions,
  getMorningBriefing,
  getPosFavourites,
  getSmartReorderSuggestions,
  getTheftRadar,
  getTomorrowForecast,
  markRadarReviewed,
} from "@/server/services/smart-ops";
import { approvePurchaseOrder } from "@/server/services/stock";

const KARACHI_TZ = "Asia/Karachi";

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function noonPk(dateStr: string, hour = 19): number {
  return Date.parse(`${dateStr}T${String(hour).padStart(2, "0")}:00:00+05:00`);
}

let tmpDir: string;
let prevDbPath: string | undefined;
let managerAuth: AuthContext;

describe("Smart Ops Intelligence & UX Speed", () => {
  beforeEach(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-smart-ops-"));
    process.env.DB_PATH = path.join(tmpDir, "pos.db");
    closeDb();
    const db = getDb();
    await seedAll(db);
    const mgr = db.select().from(staffMembers).where(eq(staffMembers.id, "S-02")).get()!;
    managerAuth = {
      tokenHash: "test-hash",
      expiresAt: Date.now() + 86_400_000,
      member: {
        id: mgr.id,
        branchId: mgr.branchId,
        empId: mgr.empId,
        name: mgr.name,
        title: mgr.title,
        photoUrl: mgr.photoUrl,
        role: mgr.role,
        workplaceStation: mgr.workplaceStation,
        kdsStation: mgr.kdsStation,
        team: mgr.team,
        pinLength: mgr.pinLength,
        active: mgr.active === 1,
      },
      branchId: "gulberg",
      perms: new Set(DEFAULT_ROLE_PERMS.manager),
      locked: false,
    };
  });

  afterEach(() => {
    closeDb();
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("matchesDishQuery handles Roman-Urdu synonyms, custom aliases, and negative queries", () => {
    expect(matchesDishQuery({ name: "Tea", category: "drinks" }, "chai")).toBe(true);
    expect(matchesDishQuery({ name: "Doodh Patti Chai", category: "drinks" }, "tea")).toBe(true);
    expect(matchesDishQuery({ name: "Chicken Karahi", category: "curries" }, "murghi")).toBe(true);
    expect(matchesDishQuery({ name: "Plain Naan", category: "breads" }, "roti")).toBe(true);
    expect(matchesDishQuery({ name: "Pepsi", category: "drinks" }, "botal")).toBe(true);
    expect(matchesDishQuery({ name: "Special Platter", aliases: "party thaal, dawat" }, "thaal")).toBe(true);
    expect(matchesDishQuery({ name: "Chicken Karahi", category: "curries" }, "murghi botal")).toBe(false);
    expect(matchesDishQuery({ name: "Mineral Water", category: "drinks" }, "biryani")).toBe(false);
  });

  it("returns clean empty states on a freshly seeded DB with zero history", () => {
    const db = getDb();
    const briefing = getMorningBriefing(db, "gulberg");
    expect(briefing.hasData).toBe(false);
    expect(briefing.yesterdaySales).toBe(0);
    expect(briefing.salesDeltaPct).toBeNull();
    expect(briefing.topDish).toBeNull();
    expect(briefing.cashVariance).toBe(0);

    const radar = getTheftRadar(db, "gulberg", 7);
    expect(radar.flagged).toEqual([]);
    expect(radar.totalEventsTracked).toBe(0);

    const forecast = getTomorrowForecast(db, "gulberg");
    expect(forecast.hasData).toBe(false);
    expect(forecast.expectedOrders).toBe(0);

    const menuAdvice = getMenuSuggestions(db, "gulberg", 30);
    expect(menuAdvice.hasSalesHistory).toBe(false);
    expect(menuAdvice.deadWeight).toEqual([]);
    expect(menuAdvice.reprice).toEqual([]);

    const reorder = getSmartReorderSuggestions(db, "gulberg");
    expect(reorder.draftOrders).toBeDefined();

    const favs = getPosFavourites(db, "gulberg", 10);
    expect(favs.source).toBe("manual");
    expect(favs.itemIds.length).toBeGreaterThan(0);
  });

  it("computes Morning Briefing sales delta, top dish, cash variance, and unusual voids", () => {
    const db = getDb();
    const now = Date.parse("2026-12-25T10:00:00+05:00");
    const today = getBusinessDate(now, "04:00", KARACHI_TZ);
    const yesterday = addDays(today, -1);
    const lastWeek = addDays(today, -8);

    const s1 = newId();
    db.insert(shifts).values({
      id: s1,
      branchId: "gulberg",
      shiftKind: "day",
      businessDate: yesterday,
      openedById: "S-02",
      closedById: "S-02",
      openedAt: noonPk(yesterday, 10),
      closedAt: noonPk(yesterday, 22),
      openingFloat: 5000,
      expectedCash: 10000,
      countedCash: 9500,
      variance: -500,
      status: "closed",
    }).run();

    const oYest = newId();
    db.insert(orders).values({
      id: oYest,
      branchId: "gulberg",
      shiftId: s1,
      billNo: 9001,
      serviceType: "dine-in",
      status: "closed",
      total: 4000,
      subtotal: 4000,
      businessDate: yesterday,
      openedAt: noonPk(yesterday, 19),
      closedAt: noonPk(yesterday, 20),
      updatedAt: noonPk(yesterday, 20),
    }).run();
    db.insert(orderLines).values({
      id: newId(),
      orderId: oYest,
      menuItemId: "chai",
      name: "Doodh Patti Chai",
      unitPrice: 200,
      qty: 5,
      createdAt: noonPk(yesterday, 19),
    }).run();

    const oLw = newId();
    db.insert(orders).values({
      id: oLw,
      branchId: "gulberg",
      billNo: 9002,
      serviceType: "takeaway",
      status: "closed",
      total: 2000,
      subtotal: 2000,
      businessDate: lastWeek,
      openedAt: noonPk(lastWeek, 18),
      closedAt: noonPk(lastWeek, 19),
      updatedAt: noonPk(lastWeek, 19),
    }).run();

    // 3 voids yesterday (prior 7-day average = 0) => unusual
    for (let i = 0; i < 3; i += 1) {
      db.insert(auditLogs).values({
        id: newId(),
        branchId: "gulberg",
        actorId: "S-03",
        kind: "order_line_voided",
        entityType: "order",
        entityId: oYest,
        summary: `Voided line #${i + 1}`,
        amount: 400,
        createdAt: noonPk(yesterday, 20 + i),
      }).run();
    }

    const briefing = getMorningBriefing(db, "gulberg", now);
    expect(briefing.hasData).toBe(true);
    expect(briefing.yesterdaySales).toBe(4000);
    expect(briefing.lastWeekSales).toBe(2000);
    expect(briefing.salesDeltaPct).toBe(100);
    expect(briefing.topDish?.name).toBe("Doodh Patti Chai");
    expect(briefing.cashVariance).toBe(-500);
    expect(briefing.unusualVoids.count).toBe(3);
    expect(briefing.unusualVoids.isUnusual).toBe(true);
  });

  it("flags outlier staff in Theft Radar, marks reviewed, and resurfaces on new event", () => {
    const db = getDb();
    const now = Date.now();
    const today = getBusinessDate(now, "04:00", KARACHI_TZ);

    const sId = newId();
    db.insert(shifts).values({
      id: sId,
      branchId: "gulberg",
      shiftKind: "day",
      businessDate: today,
      openedById: "S-02",
      openedAt: now - 3_600_000,
      status: "open",
    }).run();

    for (let i = 0; i < 4; i += 1) {
      db.insert(auditLogs).values({
        id: newId(),
        branchId: "gulberg",
        actorId: "S-03",
        kind: "order_line_voided",
        entityType: "order",
        entityId: `ord-${i}`,
        summary: `Voided item ${i}`,
        reason: "Customer changed mind",
        amount: 600,
        createdAt: now - (60 - i) * 60_000,
      }).run();
      db.insert(cashDrawerMoves).values({
        id: newId(),
        branchId: "gulberg",
        shiftId: sId,
        kind: "no_sale",
        amount: 0,
        reason: "Change",
        actorId: "S-03",
        createdAt: now - (50 - i) * 60_000,
      }).run();
    }

    const r1 = getTheftRadar(db, "gulberg", 7, now);
    const hit1 = r1.flagged.find((f) => f.staffId === "S-03");
    expect(hit1).toBeDefined();
    expect(hit1!.reviewed).toBe(false);
    expect(hit1!.metrics.voidCount).toBe(4);
    expect(hit1!.metrics.drawerOpens).toBe(4);

    // Add a refund so we also confirm refunds are tracked
    const oRef = newId();
    db.insert(orders).values({
      id: oRef,
      branchId: "gulberg",
      shiftId: sId,
      billNo: 9100,
      serviceType: "takeaway",
      status: "closed",
      total: 1000,
      subtotal: 1000,
      businessDate: today,
      openedAt: now - 2_000_000,
      closedAt: now - 1_500_000,
      updatedAt: now - 1_500_000,
    }).run();
    db.insert(orderRefunds).values([
      { id: newId(), orderId: oRef, branchId: "gulberg", shiftId: sId, amount: 300, method: "Cash", reason: "Wrong item", actorId: "S-03", createdAt: now - 1_000_000 },
      { id: newId(), orderId: oRef, branchId: "gulberg", shiftId: sId, amount: 200, method: "Cash", reason: "Cold food", actorId: "S-03", createdAt: now - 900_000 },
    ]).run();

    // Mark reviewed at `now + 500` so the timestamp compares cleanly against the simulated `now` events
    markRadarReviewed(db, managerAuth, "S-03", "Checked cameras");
    const r2 = getTheftRadar(db, "gulberg", 7, now + 1000);
    expect(r2.flagged.find((f) => f.staffId === "S-03")?.reviewed).toBe(true);

    // A brand-new void after review resurfaces the staff member
    db.insert(auditLogs).values({
      id: newId(),
      branchId: "gulberg",
      actorId: "S-03",
      kind: "order_line_voided",
      entityType: "order",
      entityId: "ord-new",
      summary: "Post-review void",
      amount: 900,
      createdAt: Date.now() + 5000,
    }).run();
    const r3 = getTheftRadar(db, "gulberg", 7, Date.now() + 6000);
    expect(r3.flagged.find((f) => f.staffId === "S-03")?.reviewed).toBe(false);
  });

  it("generates idempotent Smart Reorder draft POs and approves draft -> ordered", () => {
    const db = getDb();
    const anyStock = db.select().from(stockItems).all().find((s) => s.supplierId && s.track === 1)!;
    // Force low on-hand
    db.update(stockItems).set({ onHandBase: 500, parLevelBase: 10000 }).where(eq(stockItems.id, anyStock.id)).run();

    const planBefore = getSmartReorderSuggestions(db, "gulberg");
    const group = planBefore.supplierGroups.find((g) => g.supplierId === anyStock.supplierId);
    expect(group).toBeDefined();

    const draftRes = createSmartDraftPurchaseOrders(db, managerAuth, anyStock.supplierId!);
    expect(draftRes.created.length).toBe(1);
    const draftPo = draftRes.created[0]!;
    expect(draftPo.status).toBe("draft");

    // Re-running should skip because the item is now covered by the draft PO
    const draftRes2 = createSmartDraftPurchaseOrders(db, managerAuth, anyStock.supplierId!);
    expect(draftRes2.created.length).toBe(0);

    // Approve transitions draft -> ordered
    const approved = approvePurchaseOrder(db, managerAuth, draftPo.id);
    expect(approved.status).toBe("ordered");

    const poRow = db.select().from(purchaseOrders).where(eq(purchaseOrders.id, draftPo.id)).get()!;
    expect(poRow.status).toBe("ordered");

    // Approving again must throw 409 INVALID_STATE
    expect(() => approvePurchaseOrder(db, managerAuth, draftPo.id)).toThrow(/draft/i);

    // Custom unit (e.g. "box" with baseScale=1) must NOT inflate qtyBase by 1000x
    const boxId = newId();
    db.insert(stockItems).values({
      id: boxId,
      branchId: "gulberg",
      sku: "STK-BOX-1",
      name: "Napkin Boxes",
      category: "Packaging",
      unit: "box",
      baseScale: 1,
      location: "Dry store",
      supplierId: anyStock.supplierId!,
      unitCost: 500,
      onHandBase: 1,
      parLevelBase: 6,
      minLevelBase: 2,
      maxLevelBase: 8,
      reorderQtyBase: 5,
      track: 1,
      updatedAt: Date.now(),
    }).run();
    const boxDraftRes = createSmartDraftPurchaseOrders(db, managerAuth, anyStock.supplierId!);
    expect(boxDraftRes.created.length).toBe(1);
    const boxLine = boxDraftRes.created[0]!.lines.find((l) => l.stockItemId === boxId)!;
    expect(boxLine.qty).toBe(5);
    expect(boxLine.qtyBase).toBe(5);
  });

  it("forecasts tomorrow from same-weekday history, waiters vs roster, and prep ingredients", () => {
    const db = getDb();
    const now = Date.parse("2026-12-25T10:00:00+05:00");
    const today = getBusinessDate(now, "04:00", KARACHI_TZ);
    const tomorrow = addDays(today, 1);

    // Seed 2 prior same-weekday dates (7 and 14 days before tomorrow)
    const sampleDates = [addDays(tomorrow, -7), addDays(tomorrow, -14)];
    const recipe = db.select().from(dishRecipes).all()[0]!;
    const recipeStock = db.select().from(stockItems).where(eq(stockItems.sku, recipe.stockSku)).get()!;

    let billSeq = 9200;
    for (const d of sampleDates) {
      for (let i = 0; i < 6; i += 1) {
        const oid = newId();
        db.insert(orders).values({
          id: oid,
          branchId: "gulberg",
          billNo: billSeq++,
          serviceType: "dine-in",
          status: "closed",
          total: 1500,
          subtotal: 1500,
          businessDate: d,
          openedAt: noonPk(d, 20),
          closedAt: noonPk(d, 21),
          updatedAt: noonPk(d, 21),
        }).run();
        db.insert(orderLines).values({
          id: newId(),
          orderId: oid,
          menuItemId: recipe.menuItemId,
          variantId: recipe.variantId,
          name: "Test Dish",
          unitPrice: 1500,
          qty: 2,
          createdAt: noonPk(d, 20),
        }).run();
      }
    }

    // Schedule 1 waiter tomorrow
    const waiter = db.select().from(staffMembers).where(eq(staffMembers.role, "waiter")).get()!;
    db.insert(attendancePunches).values({
      id: newId(),
      branchId: "gulberg",
      memberId: waiter.id,
      businessDate: tomorrow,
      status: "scheduled",
      createdAt: now,
      updatedAt: now,
    }).run();

    const f = getTomorrowForecast(db, "gulberg", now);
    expect(f.hasData).toBe(true);
    expect(f.expectedOrders).toBe(6);
    expect(f.confidence).toBe("medium");
    expect(f.recommendedWaiters).toBe(2); // ceil(6 / 5) = 2
    expect(f.scheduledWaiters).toBe(1);
    expect(f.prepItems.some((p) => p.stockItemId === recipeStock.id)).toBe(true);
  });

  it("identifies Star, Raise-price, 30d zero-sales (skipping new dishes), and POS auto-favourites", () => {
    const db = getDb();
    const now = Date.parse("2026-12-25T12:00:00+05:00");
    const today = getBusinessDate(now, "04:00", KARACHI_TZ);
    const allItems = db.select().from(menuItems).all();
    const starCandidate = allItems[0]!;
    const repriceCandidate = allItems[1]!;

    // Ensure clear margins (also clear dish_recipes for these 2 so test uses explicit unitCost 250 / 600)
    db.delete(dishRecipes).where(eq(dishRecipes.menuItemId, starCandidate.id)).run();
    db.delete(dishRecipes).where(eq(dishRecipes.menuItemId, repriceCandidate.id)).run();
    db.update(menuItems).set({ basePrice: 1000, costPrice: 250, createdAt: now - 60 * 86_400_000 }).where(eq(menuItems.id, starCandidate.id)).run();
    db.update(menuItems).set({ basePrice: 1000, costPrice: 600, createdAt: now - 60 * 86_400_000 }).where(eq(menuItems.id, repriceCandidate.id)).run();

    // Backdate other items so dead-weight applies, except one brand-new item < 7 days old
    const brandNew = allItems[2]!;
    for (const m of allItems.slice(3)) {
      db.update(menuItems).set({ createdAt: now - 60 * 86_400_000 }).where(eq(menuItems.id, m.id)).run();
    }
    db.update(menuItems).set({ createdAt: now - 2 * 86_400_000, soldOut: 0 }).where(eq(menuItems.id, brandNew.id)).run();

    const oid = newId();
    db.insert(orders).values({
      id: oid,
      branchId: "gulberg",
      billNo: 9300,
      serviceType: "takeaway",
      status: "closed",
      total: 10000,
      subtotal: 10000,
      businessDate: today,
      openedAt: now - 3600_000,
      closedAt: now - 1800_000,
      updatedAt: now - 1800_000,
    }).run();
    db.insert(orderLines).values([
      { id: newId(), orderId: oid, menuItemId: starCandidate.id, name: starCandidate.name, unitPrice: 1000, unitCost: 250, qty: 12, createdAt: now - 3600_000 },
      { id: newId(), orderId: oid, menuItemId: repriceCandidate.id, name: repriceCandidate.name, unitPrice: 1000, unitCost: 600, qty: 10, createdAt: now - 3600_000 },
      { id: newId(), orderId: oid, menuItemId: allItems[3]!.id, name: allItems[3]!.name, unitPrice: 800, unitCost: 250, qty: 4, createdAt: now - 3600_000 },
    ]).run();

    const advice = getMenuSuggestions(db, "gulberg", 30, now);
    expect(advice.hasSalesHistory).toBe(true);
    expect(advice.stars.some((s) => s.id === starCandidate.id)).toBe(true);
    expect(advice.reprice.some((r) => r.id === repriceCandidate.id && r.suggestedPrice > 1000)).toBe(true);
    expect(advice.deadWeight.some((d) => d.id === brandNew.id)).toBe(false);

    // POS favourites rank by sales qty and skip sold-out items
    const favs = getPosFavourites(db, "gulberg", 5, now);
    expect(favs.source).toBe("sales");
    expect(favs.itemIds[0]).toBe(starCandidate.id);
    expect(favs.itemIds[1]).toBe(repriceCandidate.id);
  });
});
