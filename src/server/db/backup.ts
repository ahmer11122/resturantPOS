import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const BACKUP_FILE_RE = /^pos-backup-.*\.db$/;
const STALE_BACKUP_MS = 24 * 60 * 60 * 1000;
const DEFAULT_KEEP_COUNT = 14;

export interface BackupResult {
  ok: true;
  path: string;
  filename: string;
  sizeBytes: number;
  integrity: "ok";
  createdAt: number;
  pruned: string[];
}

export interface BackupHealth {
  backupDir: string;
  snapshotCount: number;
  latestFile: string | null;
  latestPath: string | null;
  latestAt: number | null;
  ageHours: number | null;
  stale: boolean;
}

export function getDefaultBackupDir(): string {
  return process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.resolve(process.cwd(), "..", "pos-backups");
}

function assertBackupOutsideDbDir(dbPath: string, backupDir: string): void {
  if (!dbPath || dbPath === ":memory:") return;
  const resolvedBackup = path.resolve(backupDir);
  const resolvedDbDir = path.resolve(path.dirname(dbPath));
  const rel = path.relative(resolvedDbDir, resolvedBackup);
  const isOutside = rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  if (rel === "" || !isOutside) {
    throw new Error(
      `Backup directory "${resolvedBackup}" must be outside the database directory "${resolvedDbDir}"`,
    );
  }
}

export function verifySqliteFile(filePath: string): { ok: true; tables: string[] } {
  const checkDb = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const rows = checkDb.pragma("integrity_check") as Array<{ integrity_check: string }>;
    if (rows.length !== 1 || rows[0]?.integrity_check !== "ok") {
      const detail = rows.map((r) => r.integrity_check).join("; ") || "unknown integrity failure";
      throw new Error(`Backup integrity check failed for "${filePath}": ${detail}`);
    }
    const tables = (
      checkDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    return { ok: true, tables };
  } finally {
    checkDb.close();
  }
}

function listBackupFiles(backupDir: string): Array<{ name: string; fullPath: string; mtimeMs: number }> {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((name) => BACKUP_FILE_RE.test(name))
    .map((name) => {
      const fullPath = path.join(backupDir, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || (b.name > a.name ? 1 : b.name < a.name ? -1 : 0));
}

export function pruneBackups(backupDir: string, keep = DEFAULT_KEEP_COUNT): string[] {
  const files = listBackupFiles(backupDir);
  if (files.length <= keep) return [];
  const removed: string[] = [];
  for (const old of files.slice(keep)) {
    fs.unlinkSync(old.fullPath);
    removed.push(old.name);
  }
  return removed;
}

function buildBackupFilename(reason?: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const rand = randomBytes(2).toString("hex");
  const suffix = reason ? `-${reason.replace(/[^a-zA-Z0-9_-]/g, "")}` : "";
  return `pos-backup-${stamp}-${rand}${suffix}.db`;
}

function prepareBackupTarget(
  sqlite: Database.Database,
  opts: { backupDir?: string; dbPath?: string; reason?: string },
): { backupDir: string; filename: string; destPath: string } {
  const backupDir = opts.backupDir
    ? path.resolve(/*turbopackIgnore: true*/ opts.backupDir)
    : getDefaultBackupDir();
  const sourceDbPath = opts.dbPath ?? sqlite.name;
  assertBackupOutsideDbDir(sourceDbPath, backupDir);
  fs.mkdirSync(backupDir, { recursive: true });

  const filename = buildBackupFilename(opts.reason);
  const destPath = path.join(backupDir, filename);
  return { backupDir, filename, destPath };
}

function finalizeBackup(
  backupDir: string,
  filename: string,
  destPath: string,
  keep = DEFAULT_KEEP_COUNT,
): BackupResult {
  try {
    verifySqliteFile(destPath);
  } catch (err) {
    try {
      fs.unlinkSync(destPath);
    } catch {
      // Best-effort cleanup of corrupt snapshot
    }
    throw err;
  }

  const sizeBytes = fs.statSync(destPath).size;
  const pruned = pruneBackups(backupDir, keep);

  return {
    ok: true,
    path: destPath,
    filename,
    sizeBytes,
    integrity: "ok",
    createdAt: Date.now(),
    pruned,
  };
}

/**
 * Takes an online SQLite `.backup()` snapshot outside `data/`, verifies `PRAGMA integrity_check`,
 * and retains the newest `keep` snapshots (default 14).
 */
export async function createVerifiedBackup(
  sqlite: Database.Database,
  opts: { backupDir?: string; dbPath?: string; keep?: number; reason?: string } = {},
): Promise<BackupResult> {
  const { backupDir, filename, destPath } = prepareBackupTarget(sqlite, opts);
  await sqlite.backup(destPath);
  return finalizeBackup(backupDir, filename, destPath, opts.keep);
}

/**
 * Synchronous pre-migration backup using `VACUUM INTO` for runtime startup checks.
 */
export function createSyncPreMigrationBackup(
  sqlite: Database.Database,
  opts: { backupDir?: string; dbPath?: string; keep?: number } = {},
): BackupResult {
  const { backupDir, filename, destPath } = prepareBackupTarget(sqlite, {
    ...opts,
    reason: "pre-migration",
  });
  const escaped = destPath.replace(/'/g, "''");
  sqlite.exec(`VACUUM INTO '${escaped}'`);
  return finalizeBackup(backupDir, filename, destPath, opts.keep);
}

export function getLatestBackupPath(backupDir = getDefaultBackupDir()): string | null {
  const files = listBackupFiles(path.resolve(backupDir));
  return files[0]?.fullPath ?? null;
}

export function getBackupHealth(backupDir = getDefaultBackupDir()): BackupHealth {
  const resolved = path.resolve(backupDir);
  const files = listBackupFiles(resolved);
  const latest = files[0] ?? null;
  const ageMs = latest ? Math.max(0, Date.now() - latest.mtimeMs) : null;

  return {
    backupDir: resolved,
    snapshotCount: files.length,
    latestFile: latest?.name ?? null,
    latestPath: latest?.fullPath ?? null,
    latestAt: latest ? Math.round(latest.mtimeMs) : null,
    ageHours: ageMs !== null ? Math.round((ageMs / 3_600_000) * 10) / 10 : null,
    stale: ageMs === null || ageMs > STALE_BACKUP_MS,
  };
}
