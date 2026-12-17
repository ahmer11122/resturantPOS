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

  let preRestoreCopy: string | null = null;
  if (fs.existsSync(resolvedTarget)) {
    preRestoreCopy = `${resolvedTarget}.pre-restore-${Date.now()}`;
    fs.copyFileSync(resolvedTarget, preRestoreCopy);
  }

  for (const sidecar of [`${resolvedTarget}-wal`, `${resolvedTarget}-shm`]) {
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }

  fs.copyFileSync(resolvedBackup, resolvedTarget);

  const restoredDb = new Database(resolvedTarget);
  try {
    applyPragmas(restoredDb);
    const check = restoredDb.pragma("integrity_check") as Array<{ integrity_check: string }>;
    if (check.length !== 1 || check[0]?.integrity_check !== "ok") {
      throw new Error(`Restored database failed integrity_check at ${resolvedTarget}`);
    }
    const row = restoredDb.prepare("SELECT COUNT(*) AS count FROM branches").get() as { count: number };
    return {
      ok: true,
      backupPath: resolvedBackup,
      targetDbPath: resolvedTarget,
      preRestoreCopy,
      integrity: "ok",
      tables: verified.tables,
      branchCount: row.count,
    };
  } finally {
    restoredDb.close();
  }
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

    const res = restoreBackup(backupPath);
    console.log(
      `Restored ${res.backupPath} -> ${res.targetDbPath} (integrity=${res.integrity}, branches=${res.branchCount})`,
    );
  } catch (err) {
    console.error("Database restore failed:", err);
    process.exit(1);
  }
}
