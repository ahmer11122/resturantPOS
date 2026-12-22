import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { createSyncPreMigrationBackup } from "./backup";
import * as schema from "./schema";

export type PosDb = BetterSQLite3Database<typeof schema>;
export type PosTx = Parameters<Parameters<PosDb["transaction"]>[0]>[0];
export type PosDbOrTx = PosDb | PosTx;

interface PosDbHandle {
  db: PosDb;
  sqlite: Database.Database;
  dbPath: string;
}

declare global {
  var __posDb: PosDbHandle | undefined;
}

function resolveProjectRoot(): string {
  try {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 10; i++) {
      if (
        fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, "package.json")) &&
        fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, "drizzle"))
      ) {
        return dir;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // Fallback to process.cwd() if import.meta.url cannot be converted to a path
  }
  return process.cwd();
}

export function getDbPath(): string {
  return process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.resolve(resolveProjectRoot(), "data", "pos.db");
}

export function getMigrationsFolder(): string {
  return path.resolve(resolveProjectRoot(), "drizzle");
}

/** Applies the 6 mandatory SQLite PRAGMAs on every connection. */
export function applyPragmas(sqlite: Database.Database): void {
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = FULL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("temp_store = MEMORY");
  sqlite.pragma("cache_size = -32000");
}

export function hasExistingUserTables(sqlite: Database.Database): boolean {
  const row = sqlite
    .prepare(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' LIMIT 1",
    )
    .get() as { found?: number } | undefined;
  return Boolean(row?.found);
}

export function hasPendingMigrations(
  sqlite: Database.Database,
  migrationsFolder = getMigrationsFolder(),
): boolean {
  if (!fs.existsSync(/*turbopackIgnore: true*/ migrationsFolder)) return false;
  const migrations = readMigrationFiles({ migrationsFolder });
  if (migrations.length === 0) return false;

  const tableExists = sqlite
    .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get() as { found?: number } | undefined;
  if (!tableExists?.found) return true;

  const last = sqlite
    .prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1")
    .get() as { created_at?: number | string } | undefined;
  if (!last || last.created_at === undefined || last.created_at === null) {
    return true;
  }

  const lastMillis = Number(last.created_at);
  return migrations.some((m) => m.folderMillis > lastMillis);
}

export function runMigrations(
  db: PosDb,
  sqlite: Database.Database,
  opts: { migrationsFolder?: string; backupDir?: string; skipPreBackup?: boolean } = {},
): { applied: boolean; preBackupPath?: string } {
  const migrationsFolder = opts.migrationsFolder ?? getMigrationsFolder();
  if (!hasPendingMigrations(sqlite, migrationsFolder)) {
    return { applied: false };
  }

  let preBackupPath: string | undefined;
  if (!opts.skipPreBackup && sqlite.name && sqlite.name !== ":memory:" && hasExistingUserTables(sqlite)) {
    const backup = createSyncPreMigrationBackup(sqlite, {
      backupDir: opts.backupDir,
      dbPath: sqlite.name,
    });
    preBackupPath = backup.path;
  }

  drizzleMigrate(db, { migrationsFolder });
  return { applied: true, preBackupPath };
}

function openPosHandle(dbPath: string): PosDbHandle {
  const existed = fs.existsSync(/*turbopackIgnore: true*/ dbPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  applyPragmas(sqlite);
  const db = drizzle(sqlite, { schema });
  runMigrations(db, sqlite);
  if (dbPath !== ":memory:" && !process.env.VITEST) {
    console.info(`[pos-db] SQLite database: ${dbPath}`);
    if (!existed) {
      console.warn(
        `[pos-db] WARNING: Created a new empty SQLite database at ${dbPath}. Set DB_PATH in production to pin your database location.`,
      );
    }
  }
  return { db, sqlite, dbPath };
}

function getHandle(): PosDbHandle {
  const targetPath = getDbPath();
  const existing = globalThis.__posDb;
  if (existing && existing.dbPath === targetPath && existing.sqlite.open) {
    return existing;
  }
  if (existing?.sqlite.open) {
    existing.sqlite.close();
  }
  const next = openPosHandle(targetPath);
  globalThis.__posDb = next;
  return next;
}

/** Returns the singleton Drizzle DB handle cached on `globalThis.__posDb`. */
export function getDb(): PosDb {
  return getHandle().db;
}

/** Returns the underlying `better-sqlite3` instance cached on `globalThis.__posDb`. */
export function getSqlite(): Database.Database {
  return getHandle().sqlite;
}

export function closeDb(): void {
  const existing = globalThis.__posDb;
  if (existing?.sqlite.open) {
    existing.sqlite.close();
  }
  globalThis.__posDb = undefined;
}

/** Creates an isolated `:memory:` SQLite DB with PRAGMAs and Drizzle migrations applied. */
export function createTestDb(migrationsFolder = getMigrationsFolder()): {
  db: PosDb;
  sqlite: Database.Database;
  close: () => void;
} {
  const sqlite = new Database(":memory:");
  applyPragmas(sqlite);
  const db = drizzle(sqlite, { schema });
  drizzleMigrate(db, { migrationsFolder });
  return {
    db,
    sqlite,
    close: () => {
      if (sqlite.open) sqlite.close();
    },
  };
}

/**
 * Creates a temporary on-disk SQLite DB in `os.tmpdir()` so WAL mode, `synchronous = FULL`,
 * `.backup()`, and file-based restore can be tested authentically.
 */
export function createTempDiskDb(migrationsFolder = getMigrationsFolder()): {
  db: PosDb;
  sqlite: Database.Database;
  dbPath: string;
  dir: string;
  cleanup: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-disk-test-"));
  const dbPath = path.join(dir, "pos.db");
  const sqlite = new Database(dbPath);
  applyPragmas(sqlite);
  const db = drizzle(sqlite, { schema });
  drizzleMigrate(db, { migrationsFolder });

  return {
    db,
    sqlite,
    dbPath,
    dir,
    cleanup: () => {
      try {
        if (sqlite.open) sqlite.close();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
