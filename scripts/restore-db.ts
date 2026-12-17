import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { getDefaultBackupDir, getLatestBackupPath, verifySqliteFile } from "../src/server/db/backup";
import { applyPragmas, getDbPath } from "../src/server/db/index";

const REQUIRED_CORE_TABLES = ["branches", "settings", "sequences", "idempotency_keys"] as const;

export interface RestoreResult {
  ok: true;
  backupPath: string;
  targetDbPath: string;
  preRestoreCopy: string | null;
  integrity: "ok";
  tables: string[];
  branchCount: number;
}

/**
 * Verifies a SQLite backup snapshot and restores it safely to `targetDbPath`.
 * Removes stale `-wal`/`-shm` sidecars and re-verifies the restored database.
 */
export function restoreBackup(
  backupPath: string,
  targetDbPath = getDbPath(),
): RestoreResult {
  const resolvedBackup = path.resolve(backupPath);
  const resolvedTarget = path.resolve(targetDbPath);

  if (!fs.existsSync(resolvedBackup)) {
    throw new Error(`Backup file not found: ${resolvedBackup}`);
  }

  const verified = verifySqliteFile(resolvedBackup);
  for (const required of REQUIRED_CORE_TABLES) {
    if (!verified.tables.includes(required)) {
      throw new Error(`Backup "${resolvedBackup}" is missing required core table "${required}"`);
    }
  }

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });

  // Stage and verify the restored copy in the target directory before touching the live DB.
  const stagedPath = `${resolvedTarget}.restoring-${Date.now()}-${process.pid}`;
  let branchCount = 0;
  try {
    fs.copyFileSync(resolvedBackup, stagedPath);
    const stagedDb = new Database(stagedPath);
    try {
      applyPragmas(stagedDb);
      const check = stagedDb.pragma("integrity_check") as Array<{ integrity_check: string }>;
      if (check.length !== 1 || check[0]?.integrity_check !== "ok") {
        throw new Error(`Restored database failed integrity_check at ${stagedPath}`);
      }
      const row = stagedDb.prepare("SELECT COUNT(*) AS count FROM branches").get() as { count: number };
      branchCount = row.count;
      stagedDb.pragma("wal_checkpoint(TRUNCATE)");
    } finally {
      stagedDb.close();
    }
    for (const sidecar of [`${stagedPath}-wal`, `${stagedPath}-shm`]) {
      if (fs.existsSync(sidecar)) {
        fs.unlinkSync(sidecar);
      }
    }
  } catch (err) {
    for (const f of [stagedPath, `${stagedPath}-wal`, `${stagedPath}-shm`]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // Best-effort cleanup of staged restore artifact
      }
    }
    throw err;
  }

  // Preserve the previous DB along with any uncheckpointed WAL/SHM sidecars before swapping.
  let preRestoreCopy: string | null = null;
  if (fs.existsSync(resolvedTarget)) {
    preRestoreCopy = `${resolvedTarget}.pre-restore-${Date.now()}`;
    fs.copyFileSync(resolvedTarget, preRestoreCopy);
    for (const ext of ["-wal", "-shm"]) {
      const srcSidecar = `${resolvedTarget}${ext}`;
      if (fs.existsSync(srcSidecar)) {
        fs.copyFileSync(srcSidecar, `${preRestoreCopy}${ext}`);
      }
    }
  }

  for (const sidecar of [`${resolvedTarget}-wal`, `${resolvedTarget}-shm`]) {
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }

  fs.renameSync(stagedPath, resolvedTarget);

  return {
    ok: true,
    backupPath: resolvedBackup,
    targetDbPath: resolvedTarget,
    preRestoreCopy,
    integrity: "ok",
    tables: verified.tables,
    branchCount,
  };
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const arg = process.argv[2];
    const backupPath =
      arg && arg !== "--latest" ? path.resolve(arg) : getLatestBackupPath(getDefaultBackupDir());

    if (!backupPath) {
      throw new Error(`No backup snapshots found in ${getDefaultBackupDir()}`);
    }

    console.log("Reminder: Stop the POS server before running db:restore.");
    const res = restoreBackup(backupPath);
    console.log(
      `Restored ${res.backupPath} -> ${res.targetDbPath} (integrity=${res.integrity}, branches=${res.branchCount}${res.preRestoreCopy ? `, previous=${res.preRestoreCopy}` : ""})`,
    );
  } catch (err) {
    console.error("Database restore failed:", err);
    process.exit(1);
  }
}
