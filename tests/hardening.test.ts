import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { GET as healthGet } from "@/app/api/system/health/route";
import { newId } from "@/lib/id";
import { closeDb, getDb, getSqlite } from "@/server/db";
import { runRetentionCleanup } from "@/server/db/retention";
import {
  approvalTokens,
  auditLogs,
  branches,
  idempotencyKeys,
  notifications,
  orderLines,
  orderPayments,
  orderRefunds,
  orders,
  sessions,
  shifts,
} from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";

const DAY_MS = 86_400_000;
let tmpDir: string;
let prevDbPath: string | undefined;

describe("Production Hardening (Retention, DB Integrity, Security Headers, Health)", () => {
  beforeEach(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-hardening-"));
    process.env.DB_PATH = path.join(tmpDir, "pos.db");
    closeDb();
    const db = getDb();
    await seedAll(db);
  });

  afterEach(() => {
    closeDb();
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("prunes expired ephemeral records and old routine audit logs while preserving financial trails", () => {
    const db = getDb();
    const sqlite = getSqlite();
    const now = Date.now();

    // Sessions: 1 expired (3d ago) + 1 active
    db.insert(sessions).values([
      { tokenHash: "exp-1", memberId: "S-02", branchId: "gulberg", expiresAt: now - 3 * DAY_MS, lastSeenAt: now - 4 * DAY_MS, createdAt: now - 5 * DAY_MS },
      { tokenHash: "act-1", memberId: "S-02", branchId: "gulberg", expiresAt: now + DAY_MS, lastSeenAt: now, createdAt: now },
    ]).run();

    // Approval tokens: 1 expired (10d ago) + 1 fresh
    db.insert(approvalTokens).values([
      { tokenHash: "tok-old", branchId: "gulberg", requestedById: "S-03", approvedById: "S-02", action: "void", expiresAt: now - 10 * DAY_MS, createdAt: now - 11 * DAY_MS },
      { tokenHash: "tok-new", branchId: "gulberg", requestedById: "S-03", approvedById: "S-02", action: "void", expiresAt: now + DAY_MS, createdAt: now },
    ]).run();

    // Idempotency keys: 1 old (10d ago) + 1 recent
    db.insert(idempotencyKeys).values([
      { key: "k-old", branchId: "gulberg", route: "/api/orders", requestHash: "h1", statusCode: 200, responseJson: "{}", createdAt: now - 10 * DAY_MS },
      { key: "k-new", branchId: "gulberg", route: "/api/orders", requestHash: "h2", statusCode: 200, responseJson: "{}", createdAt: now - DAY_MS },
    ]).run();

    // Notifications: 1 old resolved + 1 old unresolved
    db.insert(notifications).values([
      { id: "n-old-res", branchId: "gulberg", kind: "info", title: "Old resolved", createdAt: now - 120 * DAY_MS, resolvedAt: now - 119 * DAY_MS },
      { id: "n-old-open", branchId: "gulberg", kind: "info", title: "Old unresolved", createdAt: now - 120 * DAY_MS, resolvedAt: null },
    ]).run();

    // Audit logs: 1 old routine auth_login (200d ago) + 1 old financial bill_voided (200d ago) + 1 recent auth_login
    db.insert(auditLogs).values([
      { id: "a-old-login", branchId: "gulberg", actorId: "S-02", kind: "auth_login", entityType: "session", summary: "Login", createdAt: now - 200 * DAY_MS },
      { id: "a-old-void", branchId: "gulberg", actorId: "S-02", kind: "bill_voided", entityType: "order", summary: "Voided bill", amount: 1500, createdAt: now - 200 * DAY_MS },
      { id: "a-new-login", branchId: "gulberg", actorId: "S-02", kind: "auth_login", entityType: "session", summary: "Recent login", createdAt: now - 5 * DAY_MS },
    ]).run();

    const res = runRetentionCleanup(db, sqlite, { nowMs: now });
    expect(res.ok).toBe(true);
    expect(res.deleted.sessions).toBe(1);
    expect(res.deleted.approvalTokens).toBe(1);
    expect(res.deleted.idempotencyKeys).toBe(1);
    expect(res.deleted.notifications).toBe(1);
    expect(res.deleted.routineAuditLogs).toBe(1);

    // Active/financial data must remain untouched
    expect(db.select().from(sessions).where(eq(sessions.tokenHash, "act-1")).get()).toBeDefined();
    expect(db.select().from(approvalTokens).where(eq(approvalTokens.tokenHash, "tok-new")).get()).toBeDefined();
    expect(db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, "k-new")).get()).toBeDefined();
    expect(db.select().from(notifications).where(eq(notifications.id, "n-old-open")).get()).toBeDefined();
    expect(db.select().from(auditLogs).where(eq(auditLogs.id, "a-old-void")).get()).toBeDefined();
    expect(db.select().from(auditLogs).where(eq(auditLogs.id, "a-new-login")).get()).toBeDefined();
  });

  it("enforces same-branch orders.shift_id FK, shift delete guard, and CHECK constraints via SQLite triggers", () => {
    const db = getDb();
    const now = Date.now();

    // Create a second branch and a shift in branch B
    db.insert(branches).values({
      id: "dha",
      code: "DHA",
      name: "DHA Branch",
      createdAt: now,
      updatedAt: now,
    }).run();
    db.insert(shifts).values({
      id: "shift-dha",
      branchId: "dha",
      shiftKind: "day",
      businessDate: "2026-12-25",
      openedById: "S-02",
      openedAt: now,
      status: "open",
    }).run();
    db.insert(shifts).values({
      id: "shift-gulberg",
      branchId: "gulberg",
      shiftKind: "day",
      businessDate: "2026-12-25",
      openedById: "S-02",
      openedAt: now,
      status: "open",
    }).run();

    // Cross-branch shiftId rejected
    expect(() =>
      db.insert(orders).values({
        id: newId(),
        branchId: "gulberg",
        shiftId: "shift-dha",
        billNo: 8001,
        serviceType: "dine-in",
        status: "open",
        businessDate: "2026-12-25",
        openedAt: now,
        updatedAt: now,
      }).run(),
    ).toThrow(/orders\.shift_id/);

    // Missing shiftId rejected
    expect(() =>
      db.insert(orders).values({
        id: newId(),
        branchId: "gulberg",
        shiftId: "does-not-exist",
        billNo: 8002,
        serviceType: "dine-in",
        status: "open",
        businessDate: "2026-12-25",
        openedAt: now,
        updatedAt: now,
      }).run(),
    ).toThrow(/orders\.shift_id/);

    // Negative order total rejected
    expect(() =>
      db.insert(orders).values({
        id: newId(),
        branchId: "gulberg",
        shiftId: "shift-gulberg",
        billNo: 8003,
        serviceType: "dine-in",
        status: "open",
        total: -100,
        businessDate: "2026-12-25",
        openedAt: now,
        updatedAt: now,
      }).run(),
    ).toThrow(/non-negative/);

    // Valid order succeeds
    const okOrderId = newId();
    db.insert(orders).values({
      id: okOrderId,
      branchId: "gulberg",
      shiftId: "shift-gulberg",
      billNo: 8004,
      serviceType: "dine-in",
      status: "closed",
      subtotal: 1000,
      total: 1000,
      businessDate: "2026-12-25",
      openedAt: now,
      closedAt: now,
      updatedAt: now,
    }).run();

    // Deleting a shift with linked orders rejected
    expect(() => db.delete(shifts).where(eq(shifts.id, "shift-gulberg")).run()).toThrow(/cannot delete shift/);

    // Negative order_lines.qty rejected
    expect(() =>
      db.insert(orderLines).values({
        id: newId(),
        orderId: okOrderId,
        name: "Bad Line",
        unitPrice: 100,
        qty: -1,
        createdAt: now,
      }).run(),
    ).toThrow(/non-negative/);

    // Non-positive payment and refund rejected
    expect(() =>
      db.insert(orderPayments).values({
        id: newId(),
        orderId: okOrderId,
        branchId: "gulberg",
        shiftId: "shift-gulberg",
        method: "Cash",
        amount: 0,
        createdAt: now,
      }).run(),
    ).toThrow(/must be positive/);

    expect(() =>
      db.insert(orderRefunds).values({
        id: newId(),
        orderId: okOrderId,
        branchId: "gulberg",
        shiftId: "shift-gulberg",
        amount: -50,
        method: "Cash",
        reason: "Bad refund",
        actorId: "S-02",
        createdAt: now,
      }).run(),
    ).toThrow(/must be positive/);
  });

  it("exports baseline HTTP security headers from next.config.ts and exposes retention in health endpoint", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const headerRules = await nextConfig.headers!();
    const rootRule = headerRules.find((r) => r.source === "/(.*)");
    expect(rootRule).toBeDefined();
    const keys = new Set(rootRule!.headers.map((h) => h.key));
    expect(keys.has("X-Content-Type-Options")).toBe(true);
    expect(keys.has("X-Frame-Options")).toBe(true);
    expect(keys.has("Referrer-Policy")).toBe(true);
    expect(keys.has("Permissions-Policy")).toBe(true);
    expect(keys.has("Content-Security-Policy")).toBe(true);

    const res = await healthGet(new NextRequest("http://localhost:3000/api/system/health"), {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { retention?: { lastRun: unknown } } };
    expect(body.data?.retention).toBeDefined();
  });
});
