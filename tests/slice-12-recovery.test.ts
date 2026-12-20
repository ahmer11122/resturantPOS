import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { runScheduledBackup } from "../scripts/backup-scheduled";
import { runSqliteBenchmark } from "../scripts/bench-sqlite-full";
import { restoreBackup } from "../scripts/restore-db";
import { GET as healthGet } from "@/app/api/system/health/route";
import { DEFAULT_ROLE_PERMS } from "@/lib/permissions";
import type { AuthContext } from "@/server/auth/guard";
import { applyPragmas, closeDb, createTempDiskDb, getDb } from "@/server/db";
import { readBackupStatus } from "@/server/db/backup";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll, seedDatabase } from "@/server/db/seed";
import { hashPayload, withIdempotency } from "@/server/http";
import { createOrderTx, payAndCloseOrderTx } from "@/server/services/orders";
import { buildShiftReport, openShift } from "@/server/services/shifts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeManagerAuth(): AuthContext {
  return {
    tokenHash: "slice-12-test-token",
    branchId: DEFAULT_BRANCH_ID,
    locked: false,
    expiresAt: Date.now() + 3_600_000,
    member: {
      id: "S-02",
      branchId: DEFAULT_BRANCH_ID,
      empId: "SR-1002",
      name: "Faisal Mirza",
      title: "Manager",
      photoUrl: "",
      role: "manager",
      workplaceStation: "Floor",
      kdsStation: null,
      team: "front",
      pinLength: 4,
      active: true,
    },
    perms: new Set(DEFAULT_ROLE_PERMS.manager),
  };
}

function parseFirstVariantId(variantsJson: string): string | undefined {
  const parsed = JSON.parse(variantsJson) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  const first = parsed[0] as { id?: unknown };
  return typeof first?.id === "string" && first.id ? first.id : undefined;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SLICE-12 Deployment, Scheduled Backup, Benchmark & Recovery Drill", () => {
  it("1. End-to-end crash recovery restores corrupted and deleted DBs with exact rupee totals", async () => {
    const disk = createTempDiskDb();
    const backupDir = makeTempDir("pos-s12-backups-");
    const freshRestoreDir = makeTempDir("pos-s12-fresh-");
    const freshDbPath = path.join(freshRestoreDir, "pos.db");

    try {
      await seedAll(disk.db);
      const auth = makeManagerAuth();

      const { shift } = openShift(disk.db, {
        auth,
        input: { shiftKind: "day", openingFloat: 5000, notes: "Recovery drill shift" },
      });

      const items = disk.db
        .select({
          id: schema.menuItems.id,
          variantsJson: schema.menuItems.variantsJson,
          soldOut: schema.menuItems.soldOut,
          isDeal: schema.menuItems.isDeal,
        })
        .from(schema.menuItems)
        .all()
        .filter((m) => m.soldOut === 0 && m.isDeal === 0)
        .slice(0, 2)
        .map((m) => ({
          menuItemId: m.id,
          variantId: parseFirstVariantId(m.variantsJson),
        }));

      expect(items).toHaveLength(2);

      // Order 1: Dine-in Cash
      const create1 = {
        serviceType: "dine-in" as const,
        tableNo: "T1",
        customerName: "Walk-in",
        guests: 2,
        deliveryPhone: "",
        deliveryAddress: "",
        park: false,
        sendNow: true,
        lines: [
          {
            menuItemId: items[0].menuItemId,
            ...(items[0].variantId ? { variantId: items[0].variantId } : {}),
            modifierIds: [] as string[],
            addOnIds: [] as string[],
            qty: 2,
            note: "",
          },
        ],
      };
      const order1 = withIdempotency(
        disk.db,
        {
          key: "s12-create-1",
          branchId: DEFAULT_BRANCH_ID,
          route: "POST /api/orders",
          actorId: auth.member.id,
          requestHash: hashPayload(create1),
        },
        (tx) => createOrderTx(tx, { auth, input: create1 }),
      ).body.order;

      const pay1 = {
        method: "Cash" as const,
        tendered: order1.total + 500,
        referenceNo: "",
        tipAmount: 0,
      };
      withIdempotency(
        disk.db,
        {
          key: "s12-pay-1",
          branchId: DEFAULT_BRANCH_ID,
          route: "POST /api/orders/[id]/pay",
          actorId: auth.member.id,
          requestHash: hashPayload(pay1),
        },
        (tx) => payAndCloseOrderTx(tx, { auth, orderId: order1.id, input: pay1, approvalToken: null }),
      );

      // Order 2: Takeaway Card
      const create2 = {
        serviceType: "takeaway" as const,
        customerName: "Sara",
        guests: 1,
        deliveryPhone: "",
        deliveryAddress: "",
        park: false,
        sendNow: true,
        lines: [
          {
            menuItemId: items[1].menuItemId,
            ...(items[1].variantId ? { variantId: items[1].variantId } : {}),
            modifierIds: [] as string[],
            addOnIds: [] as string[],
            qty: 1,
            note: "",
          },
        ],
      };
      const order2 = withIdempotency(
        disk.db,
        {
          key: "s12-create-2",
          branchId: DEFAULT_BRANCH_ID,
          route: "POST /api/orders",
          actorId: auth.member.id,
          requestHash: hashPayload(create2),
        },
        (tx) => createOrderTx(tx, { auth, input: create2 }),
      ).body.order;

      const pay2 = {
        method: "Card" as const,
        tendered: order2.total,
        referenceNo: "CARD-7788",
        tipAmount: 0,
      };
      withIdempotency(
        disk.db,
        {
          key: "s12-pay-2",
          branchId: DEFAULT_BRANCH_ID,
          route: "POST /api/orders/[id]/pay",
          actorId: auth.member.id,
          requestHash: hashPayload(pay2),
        },
        (tx) => payAndCloseOrderTx(tx, { auth, orderId: order2.id, input: pay2, approvalToken: null }),
      );

      // Snapshot exact pre-crash financial state
      const preOrders = disk.db.select().from(schema.orders).all();
      const prePayments = disk.db.select().from(schema.orderPayments).all();
      const preShift = buildShiftReport(disk.db, DEFAULT_BRANCH_ID, shift.id);
      const expectedBillNos = preOrders.map((o) => o.billNo).sort((a, b) => a - b);
      const expectedOrderTotal = preOrders.reduce((acc, o) => acc + o.total, 0);
      const expectedPaymentsTotal = prePayments.reduce((acc, p) => acc + p.amount, 0);

      expect(preOrders).toHaveLength(2);
      expect(prePayments).toHaveLength(2);
      expect(expectedOrderTotal).toBeGreaterThan(0);
      expect(expectedPaymentsTotal).toBe(expectedOrderTotal);

      // Take scheduled backup WHILE the primary DB connection is STILL OPEN in WAL mode
      const backupRes = await runScheduledBackup({
        dbPath: disk.dbPath,
        backupDir,
        keep: 7,
      });
      expect(backupRes.ok).toBe(true);
      expect(backupRes.integrity).toBe("ok");
      expect(backupRes.offsite).toBeNull();
      expect(readBackupStatus(backupDir)?.ok).toBe(true);
      expect(readBackupStatus(backupDir)?.source).toBe("scheduled");

      // Simulate severe corruption + stale WAL/SHM sidecars
      disk.sqlite.close();
      fs.writeFileSync(disk.dbPath, Buffer.alloc(4096, 0xde));
      fs.writeFileSync(`${disk.dbPath}-wal`, "corrupt-wal-sidecar");
      fs.writeFileSync(`${disk.dbPath}-shm`, "corrupt-shm-sidecar");

      const restoreCorrupt = restoreBackup(backupRes.path, disk.dbPath);
      expect(restoreCorrupt.ok).toBe(true);
      expect(restoreCorrupt.integrity).toBe("ok");
      expect(restoreCorrupt.preRestoreCopy).not.toBeNull();
      expect(fs.existsSync(restoreCorrupt.preRestoreCopy!)).toBe(true);
      expect(fs.existsSync(`${disk.dbPath}-wal`)).toBe(false);
      expect(fs.existsSync(`${disk.dbPath}-shm`)).toBe(false);

      // Verify restored DB integrity, PRAGMAs, and exact rupee-for-rupee totals
      const verifyRecovered = (targetPath: string) => {
        const reopenedSqlite = new Database(targetPath);
        try {
          applyPragmas(reopenedSqlite);
          expect(reopenedSqlite.pragma("integrity_check", { simple: true })).toBe("ok");
          expect(reopenedSqlite.pragma("journal_mode", { simple: true })).toBe("wal");
          expect(reopenedSqlite.pragma("synchronous", { simple: true })).toBe(2);

          const reopenedDb = drizzle(reopenedSqlite, { schema });
          const postOrders = reopenedDb.select().from(schema.orders).all();
          const postPayments = reopenedDb.select().from(schema.orderPayments).all();
          const postShift = buildShiftReport(reopenedDb, DEFAULT_BRANCH_ID, shift.id);

          expect(postOrders).toHaveLength(2);
          expect(postPayments).toHaveLength(2);
          expect(postOrders.map((o) => o.billNo).sort((a, b) => a - b)).toEqual(expectedBillNos);
          expect(postOrders.reduce((acc, o) => acc + o.total, 0)).toBe(expectedOrderTotal);
          expect(postPayments.reduce((acc, p) => acc + p.amount, 0)).toBe(expectedPaymentsTotal);
          expect(postShift.totalCollected).toBe(preShift.totalCollected);
          expect(postShift.expectedCash).toBe(preShift.expectedCash);
        } finally {
          reopenedSqlite.close();
        }
      };

      verifyRecovered(disk.dbPath);

      // Simulate full deletion recovery onto a missing target path
      expect(fs.existsSync(freshDbPath)).toBe(false);
      const restoreFresh = restoreBackup(backupRes.path, freshDbPath);
      expect(restoreFresh.ok).toBe(true);
      expect(restoreFresh.preRestoreCopy).toBeNull();
      verifyRecovered(freshDbPath);
    } finally {
      disk.cleanup();
    }
  });

  it("2. Rejects corrupt and incomplete backups without overwriting the live DB", () => {
    const disk = createTempDiskDb();
    const invalidDir = makeTempDir("pos-s12-invalid-");
    const garbageBackup = path.join(invalidDir, "garbage.db");
    const incompleteBackup = path.join(invalidDir, "incomplete.db");

    try {
      seedDatabase(disk.db);
      disk.sqlite.pragma("wal_checkpoint(TRUNCATE)");
      disk.sqlite.close();

      const originalBytes = fs.readFileSync(disk.dbPath);

      fs.writeFileSync(garbageBackup, "not-a-sqlite-database");
      expect(() => restoreBackup(garbageBackup, disk.dbPath)).toThrow();
      expect(fs.readFileSync(disk.dbPath).equals(originalBytes)).toBe(true);

      const emptySqlite = new Database(incompleteBackup);
      try {
        emptySqlite.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY);");
      } finally {
        emptySqlite.close();
      }
      expect(() => restoreBackup(incompleteBackup, disk.dbPath)).toThrow(/missing required core table/i);
      expect(fs.readFileSync(disk.dbPath).equals(originalBytes)).toBe(true);
    } finally {
      disk.cleanup();
    }
  });

  it("3. Surfaces scheduled backup success, local failure, and offsite failure in /api/system/health without leaking paths", async () => {
    const dbDir = makeTempDir("pos-s12-health-db-");
    const backupDir = makeTempDir("pos-s12-health-backups-");
    const dbPath = path.join(dbDir, "pos.db");

    const prevDbPath = process.env.DB_PATH;
    const prevBackupDir = process.env.BACKUP_DIR;
    process.env.DB_PATH = dbPath;
    process.env.BACKUP_DIR = backupDir;
    closeDb();

    const callHealth = async () => {
      const req = new NextRequest("http://localhost:3000/api/system/health", {
        headers: { host: "localhost:3000" },
      });
      const res = await healthGet(req, {});
      expect(res.status).toBe(200);
      return (await res.json()) as {
        ok: boolean;
        data: {
          backup: {
            snapshotCount: number;
            stale: boolean;
            warning: string | null;
            backupDir?: string;
            latestPath?: string;
            lastRun: {
              ok: boolean;
              source: string;
              offsiteOk: boolean | null;
              error: string | null;
            } | null;
          };
        };
      };
    };

    try {
      await migrateDatabase({ dbPath, backupDir });
      seedDatabase(getDb());

      // Successful scheduled backup
      await runScheduledBackup({ dbPath, backupDir });
      const okHealth = await callHealth();
      expect(okHealth.data.backup.stale).toBe(false);
      expect(okHealth.data.backup.warning).toBeNull();
      expect(okHealth.data.backup.backupDir).toBeUndefined();
      expect(okHealth.data.backup.latestPath).toBeUndefined();
      expect(okHealth.data.backup.lastRun?.ok).toBe(true);
      expect(okHealth.data.backup.lastRun?.source).toBe("scheduled");
      expect(okHealth.data.backup.lastRun?.offsiteOk).toBeNull();

      // Offsite failure keeps local backup healthy and surfaces offsite warning
      const offsiteRes = await runScheduledBackup({
        dbPath,
        backupDir,
        offsiteRemote: "r2:test-bucket/branch",
        rcloneBin: "nonexistent-rclone-bin-slice12",
      });
      expect(offsiteRes.ok).toBe(true);
      expect(offsiteRes.integrity).toBe("ok");
      expect(offsiteRes.offsite?.attempted).toBe(true);
      expect(offsiteRes.offsite?.ok).toBe(false);

      const offsiteHealth = await callHealth();
      expect(offsiteHealth.data.backup.lastRun?.ok).toBe(true);
      expect(offsiteHealth.data.backup.lastRun?.offsiteOk).toBe(false);
      expect(offsiteHealth.data.backup.warning).toMatch(/offsite sync failed/i);

      // Local backup failure records ok=false and masks raw filesystem paths in health warning
      const missingPath = path.join(dbDir, "missing-secret-pos.db");
      await expect(runScheduledBackup({ dbPath: missingPath, backupDir })).rejects.toThrow(
        /Database file not found/i,
      );
      const failedHealth = await callHealth();
      expect(failedHealth.data.backup.lastRun?.ok).toBe(false);
      expect(failedHealth.data.backup.warning).toMatch(/Last backup run failed/i);
      expect(failedHealth.data.backup.warning).not.toContain(dbDir);
      expect(failedHealth.data.backup.warning).not.toContain("missing-secret-pos.db");
    } finally {
      closeDb();
      if (prevDbPath === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = prevDbPath;
      if (prevBackupDir === undefined) delete process.env.BACKUP_DIR;
      else process.env.BACKUP_DIR = prevBackupDir;
    }
  });

  it("4. runSqliteBenchmark executes under WAL + synchronous=FULL and removes temp directory", () => {
    const tempBase = makeTempDir("pos-s12-bench-");
    const res = runSqliteBenchmark({ iterations: 5, baseDir: tempBase });

    expect(res.journalMode).toBe("wal");
    expect(res.synchronous).toBe(2);
    expect(res.iterations).toBe(5);
    expect(res.totalWriteTx).toBe(10);

    for (const s of [res.createOrder, res.payOrder, res.allWriteTx, res.cycle]) {
      expect(Number.isFinite(s.min)).toBe(true);
      expect(Number.isFinite(s.max)).toBe(true);
      expect(s.min).toBeLessThanOrEqual(s.p50);
      expect(s.p50).toBeLessThanOrEqual(s.p95);
      expect(s.p95).toBeLessThanOrEqual(s.p99);
      expect(s.p99).toBeLessThanOrEqual(s.max);
    }

    const leftovers = fs.readdirSync(tempBase).filter((name) => name.startsWith(".bench-sqlite-"));
    expect(leftovers).toHaveLength(0);
  });
});
