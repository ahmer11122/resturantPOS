import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export const BACKUP_FILE_RE = /^pos-backup-.*\.db$/;
const SAFE_BACKUP_FILENAME_RE = /^pos-backup-[a-zA-Z0-9._-]+\.db$/;
const STALE_BACKUP_MS = 24 * 60 * 60 * 1000;
const DEFAULT_KEEP_COUNT = 14;
export const BACKUP_STATUS_FILENAME = "backup-status.json";

export function isSafeBackupFilename(name: string): boolean {
  if (!name || name.includes("..") || name.includes("/") || name.includes("\\") || name.includes("\0")) {
    return false;
  }
  return SAFE_BACKUP_FILENAME_RE.test(name);
}

export interface BackupOffsiteStatus {
  attempted: boolean;
  ok: boolean;
  target: string | null;
  error?: string;
}

export interface BackupRunStatus {
  ok: boolean;
  source: "scheduled" | "manual" | "pre-migration";
  at: number;
  filename: string | null;
  sizeBytes: number | null;
  integrity: "ok" | "failed";
  durationMs: number;
  prunedCount: number;
  offsite?: BackupOffsiteStatus;
  error?: string;
}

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
  lastRun: BackupRunStatus | null;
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

export interface BackupFileEntry {
  name: string;
  fullPath: string;
  sizeBytes: number;
  mtimeMs: number;
}

export function listBackupFiles(backupDir = getDefaultBackupDir()): BackupFileEntry[] {
  const resolved = path.resolve(/*turbopackIgnore: true*/ backupDir);
  if (!fs.existsSync(resolved)) return [];
  return fs
    .readdirSync(resolved)
    .filter((name) => BACKUP_FILE_RE.test(name))
    .map((name) => {
      const fullPath = path.join(resolved, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, sizeBytes: stat.size, mtimeMs: stat.mtimeMs };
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

export function writeBackupStatus(backupDir: string, status: BackupRunStatus): void {
  const dir = path.resolve(/*turbopackIgnore: true*/ backupDir);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, BACKUP_STATUS_FILENAME);
  const tmpPath = `${target}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(status, null, 2), "utf8");
    fs.renameSync(tmpPath, target);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Best-effort cleanup of temp status file
    }
    throw err;
  }
}

export function readBackupStatus(backupDir = getDefaultBackupDir()): BackupRunStatus | null {
  try {
    const dir = path.resolve(/*turbopackIgnore: true*/ backupDir);
    const statusPath = path.join(dir, BACKUP_STATUS_FILENAME);
    if (!fs.existsSync(statusPath)) return null;
    const raw = JSON.parse(fs.readFileSync(statusPath, "utf8")) as unknown;
    if (!raw || typeof raw !== "object") return null;
    const s = raw as Record<string, unknown>;
    if (
      typeof s.ok !== "boolean" ||
      (s.source !== "scheduled" && s.source !== "manual" && s.source !== "pre-migration") ||
      typeof s.at !== "number" ||
      (s.integrity !== "ok" && s.integrity !== "failed") ||
      typeof s.durationMs !== "number" ||
      typeof s.prunedCount !== "number"
    ) {
      return null;
    }
    const offsiteRaw = s.offsite;
    const offsite =
      offsiteRaw && typeof offsiteRaw === "object"
        ? {
            attempted: Boolean((offsiteRaw as Record<string, unknown>).attempted),
            ok: Boolean((offsiteRaw as Record<string, unknown>).ok),
            target:
              typeof (offsiteRaw as Record<string, unknown>).target === "string"
                ? ((offsiteRaw as Record<string, unknown>).target as string)
                : null,
            error:
              typeof (offsiteRaw as Record<string, unknown>).error === "string"
                ? ((offsiteRaw as Record<string, unknown>).error as string)
                : undefined,
          }
        : undefined;
    return {
      ok: s.ok,
      source: s.source,
      at: s.at,
      filename: typeof s.filename === "string" ? s.filename : null,
      sizeBytes: typeof s.sizeBytes === "number" ? s.sizeBytes : null,
      integrity: s.integrity,
      durationMs: s.durationMs,
      prunedCount: s.prunedCount,
      offsite,
      error: typeof s.error === "string" ? s.error : undefined,
    };
  } catch {
    return null;
  }
}

export function getLatestBackupPath(backupDir = getDefaultBackupDir()): string | null {
  const files = listBackupFiles(path.resolve(/*turbopackIgnore: true*/ backupDir));
  return files[0]?.fullPath ?? null;
}

export function getBackupHealth(backupDir = getDefaultBackupDir()): BackupHealth {
  const resolved = path.resolve(/*turbopackIgnore: true*/ backupDir);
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
    lastRun: readBackupStatus(resolved),
  };
}
