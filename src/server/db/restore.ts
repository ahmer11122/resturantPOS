import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { verifySqliteFile } from "./backup";
import { applyPragmas, getDbPath } from "./index";

export const REQUIRED_CORE_TABLES = ["branches", "settings", "sequences", "idempotency_keys"] as const;

export interface RestoreResult {
  ok: true;
  backupPath: string;
  targetDbPath: string;
  preRestoreCopy: string | null;
  integrity: "ok";
  tables: string[];
  branchCount: number;
}

declare global {
  var __posRestoreInProgress: boolean | undefined;
}

export function isRestoreInProgress(): boolean {
  return Boolean(globalThis.__posRestoreInProgress);
}

export function setRestoreInProgress(active: boolean): void {
  globalThis.__posRestoreInProgress = active;
}

/**
 * Validates a SQLite snapshot contains all required core tables and passes `PRAGMA integrity_check`.
 */
export function validateBackupSnapshot(backupPath: string): { tables: string[] } {
  const resolvedBackup = path.resolve(backupPath);
  if (!fs.existsSync(resolvedBackup)) {
    throw new Error(`Backup file not found: ${resolvedBackup}`);
  }
  const verified = verifySqliteFile(resolvedBackup);
  for (const required of REQUIRED_CORE_TABLES) {
    if (!verified.tables.includes(required)) {
      throw new Error(`Backup "${resolvedBackup}" is missing required core table "${required}"`);
    }
  }
  return { tables: verified.tables };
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

  const verified = validateBackupSnapshot(resolvedBackup);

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
      if (fs.existsSync(/*turbopackIgnore: true*/ sidecar)) {
        fs.unlinkSync(sidecar);
      }
    }
  } catch (err) {
    for (const f of [stagedPath, `${stagedPath}-wal`, `${stagedPath}-shm`]) {
      try {
        if (fs.existsSync(/*turbopackIgnore: true*/ f)) fs.unlinkSync(f);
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
      if (fs.existsSync(/*turbopackIgnore: true*/ srcSidecar)) {
        fs.copyFileSync(srcSidecar, `${preRestoreCopy}${ext}`);
      }
    }
  }

  for (const sidecar of [`${resolvedTarget}-wal`, `${resolvedTarget}-shm`]) {
    if (fs.existsSync(/*turbopackIgnore: true*/ sidecar)) {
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
