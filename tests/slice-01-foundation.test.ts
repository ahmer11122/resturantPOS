import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreBackup } from "../scripts/restore-db";
import { GET as healthGet } from "@/app/api/system/health/route";
import { getBusinessDate } from "@/lib/business-date";
import { newId, uuid } from "@/lib/id";
import { formatStockQty, fromBaseUnits, getBaseScale, toBaseUnits } from "@/lib/stock-units";
import { closeDb, createTempDiskDb, createTestDb, getDb } from "@/server/db";
import { createVerifiedBackup, getBackupHealth } from "@/server/db/backup";
import { migrateDatabase } from "@/server/db/migrate";
import { branches, settings } from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedDatabase } from "@/server/db/seed";
import { nextSequence } from "@/server/db/sequences";
import { ApiError, hashPayload, ok, verifyLanCsrf, withHandler, withIdempotency } from "@/server/http";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SLICE-01 Foundation: DB, WAL, Backup/Restore & Utilities", () => {
  it("1. :memory: DB applies migrations with foreign_keys = ON and atomic sequences", () => {
    const { db, sqlite, close } = createTestDb();
    try {
      const fk = sqlite.pragma("foreign_keys", { simple: true });
      expect(fk).toBe(1);

      const tables = (
        sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(tables).toEqual(
        expect.arrayContaining(["branches", "settings", "sequences", "idempotency_keys"]),
      );

      // Foreign key enforcement rejects orphan settings row
      expect(() =>
        db
          .insert(settings)
          .values({
            id: "orphan-settings",
            branchId: "missing-branch",
            updatedAt: Date.now(),
          })
          .run(),
      ).toThrow(/FOREIGN KEY constraint failed/i);

      // Idempotent seed & sequence allocation
      seedDatabase(db);
      seedDatabase(db);

      const seededBranches = db.select().from(branches).all();
      expect(seededBranches).toHaveLength(1);
      expect(seededBranches[0]?.id).toBe(DEFAULT_BRANCH_ID);

      const seq1 = db.transaction((tx) => nextSequence(tx, "bill:gulberg"));
      const seq2 = db.transaction((tx) => nextSequence(tx, "bill:gulberg"));
      expect(seq1).toBe(1053);
      expect(seq2).toBe(1054);
    } finally {
      close();
    }
  });

  it("2. On-disk temp SQLite DB activates journal_mode = wal and synchronous = FULL (2)", () => {
    const disk = createTempDiskDb();
    try {
      const journalMode = disk.sqlite.pragma("journal_mode", { simple: true });
      const synchronous = disk.sqlite.pragma("synchronous", { simple: true });
      const foreignKeys = disk.sqlite.pragma("foreign_keys", { simple: true });

      expect(journalMode).toBe("wal");
      // SQLite PRAGMA synchronous: 0=OFF, 1=NORMAL, 2=FULL, 3=EXTRA
      expect(synchronous).toBe(2);
      expect(foreignKeys).toBe(1);
    } finally {
      disk.cleanup();
    }
  });

  it("3. createVerifiedBackup writes outside DB dir, passes integrity_check, and restores cleanly", async () => {
    const disk = createTempDiskDb();
    const backupDir = makeTempDir("pos-backups-test-");
    const restoredTargetDir = makeTempDir("pos-restore-target-");
    const restoredDbPath = path.join(restoredTargetDir, "pos.db");

    try {
      seedDatabase(disk.db);
      const nextBill = disk.db.transaction((tx) => nextSequence(tx, "bill:gulberg"));
      expect(nextBill).toBe(1053);

      // Guard: backup dir must NOT live inside DB dir (including `..`-prefixed folder names)
      await expect(
        createVerifiedBackup(disk.sqlite, {
          backupDir: path.join(disk.dir, "nested-backups"),
          dbPath: disk.dbPath,
        }),
      ).rejects.toThrow(/outside the database directory/i);

      await expect(
        createVerifiedBackup(disk.sqlite, {
          backupDir: path.join(disk.dir, "..backups"),
          dbPath: disk.dbPath,
        }),
      ).rejects.toThrow(/outside the database directory/i);

      const backup = await createVerifiedBackup(disk.sqlite, {
        backupDir,
        dbPath: disk.dbPath,
        reason: "test",
      });

      expect(backup.ok).toBe(true);
      expect(backup.integrity).toBe("ok");
      expect(fs.existsSync(backup.path)).toBe(true);
      expect(backup.sizeBytes).toBeGreaterThan(0);

      // Retention pruning keeps only the newest `keep` snapshots
      await createVerifiedBackup(disk.sqlite, { backupDir, dbPath: disk.dbPath, keep: 2, reason: "second" });
      const third = await createVerifiedBackup(disk.sqlite, {
        backupDir,
        dbPath: disk.dbPath,
        keep: 2,
        reason: "third",
      });
      expect(third.pruned).toHaveLength(1);

      const health = getBackupHealth(backupDir);
      expect(health.snapshotCount).toBe(2);
      expect(health.stale).toBe(false);
      expect(health.latestFile).toBe(third.filename);

      // Reopen snapshot directly and verify contents
      const reopened = new Database(third.path, { readonly: true });
      try {
        const integrity = reopened.pragma("integrity_check", { simple: true });
        expect(integrity).toBe("ok");
        const seqRow = reopened
          .prepare("SELECT value FROM sequences WHERE key = ?")
          .get("bill:gulberg") as { value: number };
        expect(seqRow.value).toBe(1053);
      } finally {
        reopened.close();
      }

      // Restore into target DB path (even over a corrupt existing file + WAL sidecar)
      fs.writeFileSync(restoredDbPath, "corrupt-data");
      fs.writeFileSync(`${restoredDbPath}-wal`, "uncheckpointed-wal-bytes");
      const restoreRes = restoreBackup(third.path, restoredDbPath);
      expect(restoreRes.ok).toBe(true);
      expect(restoreRes.integrity).toBe("ok");
      expect(restoreRes.branchCount).toBe(1);
      expect(restoreRes.preRestoreCopy).not.toBeNull();
      expect(fs.existsSync(restoreRes.preRestoreCopy!)).toBe(true);
      expect(fs.existsSync(`${restoreRes.preRestoreCopy!}-wal`)).toBe(true);
      expect(fs.existsSync(`${restoredDbPath}-wal`)).toBe(false);
    } finally {
      disk.cleanup();
    }
  });

  it("4. getBusinessDate handles 02:30 vs 04:01 Asia/Karachi; id.ts and stock-units work on plain HTTP", () => {
    // 02:30 PKT on Dec 17 belongs to operational day Dec 16 (dayClosesAt = "04:00")
    const beforeClose = Date.parse("2026-12-17T02:30:00+05:00");
    expect(getBusinessDate(beforeClose, "04:00", "Asia/Karachi")).toBe("2026-12-16");

    // 04:01 PKT on Dec 17 (which is still Dec 16 23:01 UTC!) belongs to operational day Dec 17
    const afterClose = Date.parse("2026-12-17T04:01:00+05:00");
    expect(getBusinessDate(afterClose, "04:00", "Asia/Karachi")).toBe("2026-12-17");

    // Month boundary rollover: 02:00 PKT on March 1 belongs to Feb 28
    const monthRollover = Date.parse("2026-03-01T02:00:00+05:00");
    expect(getBusinessDate(monthRollover, "04:00", "Asia/Karachi")).toBe("2026-02-28");

    // Plain-JS UUIDv4 must work even without crypto.randomUUID (plain HTTP LAN)
    const generated = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const id = uuid();
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      generated.add(id);
    }
    expect(generated.size).toBe(20);
    expect(newId()).toMatch(/^[0-9a-f-]{36}$/);

    // Stock scaled integers (case-insensitive units)
    expect(getBaseScale("kg")).toBe(1000);
    expect(getBaseScale("KG")).toBe(1000);
    expect(getBaseScale("L")).toBe(1000);
    expect(getBaseScale("pcs")).toBe(1);
    expect(toBaseUnits(1.25, "kg")).toBe(1250);
    expect(fromBaseUnits(1250, "kg")).toBe(1.25);
    expect(formatStockQty(2500, "L")).toBe("2.5 L");
  });

  it("5. withIdempotency returns 200 on identical replay and 409 IDEMPOTENCY_PAYLOAD_MISMATCH on different payload", () => {
    const { db, close } = createTestDb();
    try {
      seedDatabase(db);
      let executions = 0;
      const payloadA = { branchId: "gulberg", amount: 1200, lines: [{ id: "chk-karahi", qty: 1 }] };
      const hashA = hashPayload(payloadA);

      const first = withIdempotency(
        db,
        {
          key: "idem-001",
          branchId: "gulberg",
          route: "POST /api/orders",
          actorId: "staff-1",
          requestHash: hashA,
        },
        (tx) => {
          executions += 1;
          const billNo = nextSequence(tx, "bill:gulberg");
          return { billNo, total: 1200 };
        },
      );

      expect(first.status).toBe(201);
      expect(first.replayed).toBe(false);
      expect(first.body).toEqual({ billNo: 1053, total: 1200 });
      expect(executions).toBe(1);

      // Replay with exact same payload (even with different object key order -> same canonical hash)
      const reorderedPayloadA = { lines: [{ qty: 1, id: "chk-karahi" }], amount: 1200, branchId: "gulberg" };
      const replay = withIdempotency(
        db,
        {
          key: "idem-001",
          branchId: "gulberg",
          route: "POST /api/orders",
          actorId: "staff-1",
          requestHash: hashPayload(reorderedPayloadA),
        },
        () => {
          executions += 1;
          return { billNo: 9999, total: 0 };
        },
      );

      expect(replay.status).toBe(200);
      expect(replay.replayed).toBe(true);
      expect(replay.body).toEqual({ billNo: 1053, total: 1200 });
      expect(executions).toBe(1);

      // Different payload on same key -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH
      const payloadB = { branchId: "gulberg", amount: 1500, lines: [{ id: "chk-karahi", qty: 1 }] };
      expect(() =>
        withIdempotency(
          db,
          {
            key: "idem-001",
            branchId: "gulberg",
            route: "POST /api/orders",
            actorId: "staff-1",
            requestHash: hashPayload(payloadB),
          },
          () => ({ billNo: 0, total: 0 }),
        ),
      ).toThrowError(ApiError);

      try {
        withIdempotency(
          db,
          {
            key: "idem-001",
            branchId: "gulberg",
            route: "POST /api/orders",
            actorId: "staff-1",
            requestHash: hashPayload(payloadB),
          },
          () => ({ billNo: 0, total: 0 }),
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(409);
        expect((err as ApiError).code).toBe("IDEMPOTENCY_PAYLOAD_MISMATCH");
      }

      // Date objects must hash distinctly (never collapse to "{}"), and undefined must not throw
      expect(hashPayload({ at: new Date("2026-12-17T00:00:00Z") })).not.toBe(
        hashPayload({ at: new Date("2026-12-18T00:00:00Z") }),
      );
      expect(hashPayload(undefined)).toMatch(/^[0-9a-f]{64}$/);

      // Rollback on throw: neither sequence increment nor idempotency key is persisted
      expect(() =>
        withIdempotency(
          db,
          {
            key: "idem-rollback",
            branchId: "gulberg",
            route: "POST /api/orders",
            requestHash: hashPayload({ attempt: 1 }),
          },
          (tx) => {
            nextSequence(tx, "bill:gulberg");
            throw new ApiError(409, "ITEM_SOLD_OUT", "Sold out");
          },
        ),
      ).toThrowError(ApiError);

      const afterRollback = withIdempotency(
        db,
        {
          key: "idem-rollback",
          branchId: "gulberg",
          route: "POST /api/orders",
          requestHash: hashPayload({ attempt: 2 }),
        },
        (tx) => ({ billNo: nextSequence(tx, "bill:gulberg") }),
      );
      expect(afterRollback.status).toBe(201);
      expect(afterRollback.replayed).toBe(false);
      expect(afterRollback.body).toEqual({ billNo: 1054 });
    } finally {
      close();
    }
  });

  it("6. verifyLanCsrf and withHandler enforce same-origin LAN CSRF rules", async () => {
    const handler = withHandler(async () => ok({ passed: true }));

    // Valid LAN IP Origin === Host
    const validReq = new NextRequest("http://192.168.1.50:3000/api/orders", {
      method: "POST",
      headers: {
        host: "192.168.1.50:3000",
        origin: "http://192.168.1.50:3000",
        "sec-fetch-site": "same-origin",
      },
    });
    const validRes = await handler(validReq, {});
    expect(validRes.status).toBe(200);
    expect(await validRes.json()).toEqual({ ok: true, data: { passed: true } });

    // Missing Origin rejected
    const missingOriginReq = new NextRequest("http://192.168.1.50:3000/api/orders", {
      method: "POST",
      headers: { host: "192.168.1.50:3000" },
    });
    const missingRes = await handler(missingOriginReq, {});
    expect(missingRes.status).toBe(403);
    expect(await missingRes.json()).toEqual({
      ok: false,
      error: { code: "CSRF_REJECTED", message: "Missing Origin header" },
    });

    // Cross-site header rejected
    const crossSiteReq = new NextRequest("http://192.168.1.50:3000/api/orders", {
      method: "DELETE",
      headers: {
        host: "192.168.1.50:3000",
        origin: "http://192.168.1.50:3000",
        "sec-fetch-site": "cross-site",
      },
    });
    const crossSiteRes = await handler(crossSiteReq, {});
    expect(crossSiteRes.status).toBe(403);

    // Default port :80 in Host matches Origin without explicit :80
    expect(() =>
      verifyLanCsrf(
        new Request("http://192.168.1.50/api/orders", {
          method: "POST",
          headers: {
            host: "192.168.1.50:80",
            origin: "http://192.168.1.50",
          },
        }),
      ),
    ).not.toThrow();

    // Malformed Host with userinfo rejected
    expect(() =>
      verifyLanCsrf(
        new Request("http://192.168.1.50:3000/api/orders", {
          method: "POST",
          headers: {
            host: "evil@192.168.1.50:3000",
            origin: "http://192.168.1.50:3000",
          },
        }),
      ),
    ).toThrow(ApiError);

    // Mismatched Origin rejected
    expect(() =>
      verifyLanCsrf(
        new Request("http://192.168.1.50:3000/api/orders", {
          method: "POST",
          headers: {
            host: "192.168.1.50:3000",
            origin: "http://evil.example:3000",
          },
        }),
      ),
    ).toThrow(ApiError);
  });

  it("7. migrateDatabase + GET /api/system/health report WAL/FULL/branchCount and backup health", async () => {
    const dbDir = makeTempDir("pos-health-db-");
    const backupDir = makeTempDir("pos-health-backups-");
    const dbPath = path.join(dbDir, "pos.db");

    const prevDbPath = process.env.DB_PATH;
    const prevBackupDir = process.env.BACKUP_DIR;
    process.env.DB_PATH = dbPath;
    process.env.BACKUP_DIR = backupDir;
    closeDb();

    try {
      const migrated = await migrateDatabase({ dbPath, backupDir });
      expect(migrated.applied).toBe(true);

      seedDatabase(getDb());

      const req = new NextRequest("http://localhost:3000/api/system/health", {
        headers: { host: "localhost:3000" },
      });
      const res = await healthGet(req, {});
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");

      const json = (await res.json()) as {
        ok: boolean;
        data: {
          status: string;
          db: Record<string, unknown>;
          backup: Record<string, unknown>;
        };
      };

      expect(json.ok).toBe(true);
      expect(json.data.status).toBe("ok");
      expect(json.data.db.journalMode).toBe("wal");
      expect(json.data.db.synchronous).toBe(2);
      expect(json.data.db.foreignKeys).toBe(true);
      expect(json.data.db.branchCount).toBe(1);
      // Do not expose raw host filesystem paths on unauthenticated health checks
      expect(json.data.db.path).toBeUndefined();
      expect(json.data.backup.backupDir).toBeUndefined();
      expect(json.data.backup.latestPath).toBeUndefined();
      expect(json.data.backup.snapshotCount).toBe(0);
      expect(json.data.backup.stale).toBe(true);
      expect(json.data.backup.warning).toMatch(/No verified database backup/i);

      // Pre-migration backup fires when migrating a DB that already contains user tables
      const existingDir = makeTempDir("pos-premig-db-");
      const preMigBackupDir = makeTempDir("pos-premig-backups-");
      const existingDbPath = path.join(existingDir, "pos.db");
      const legacy = new Database(existingDbPath);
      try {
        legacy.exec("CREATE TABLE legacy_note (id INTEGER PRIMARY KEY, body TEXT);");
        legacy.exec("INSERT INTO legacy_note (body) VALUES ('keep-me');");
      } finally {
        legacy.close();
      }
      const preMigRes = await migrateDatabase({ dbPath: existingDbPath, backupDir: preMigBackupDir });
      expect(preMigRes.applied).toBe(true);
      expect(preMigRes.preBackup).not.toBeNull();
      expect(fs.existsSync(preMigRes.preBackup!.path)).toBe(true);
      expect(preMigRes.preBackup!.integrity).toBe("ok");
    } finally {
      closeDb();
      if (prevDbPath === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = prevDbPath;
      if (prevBackupDir === undefined) delete process.env.BACKUP_DIR;
      else process.env.BACKUP_DIR = prevBackupDir;
    }
  });
});
