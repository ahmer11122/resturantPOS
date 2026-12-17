import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import { createVerifiedBackup, type BackupResult } from "./backup";
import {
  applyPragmas,
  getDbPath,
  getMigrationsFolder,
  hasExistingUserTables,
  hasPendingMigrations,
} from "./index";
import * as schema from "./schema";

export async function migrateDatabase(opts: {
  dbPath?: string;
  backupDir?: string;
  migrationsFolder?: string;
} = {}): Promise<{ dbPath: string; applied: boolean; preBackup: BackupResult | null }> {
  const dbPath = opts.dbPath ? path.resolve(opts.dbPath) : getDbPath();
  const migrationsFolder = opts.migrationsFolder ?? getMigrationsFolder();

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  try {
    applyPragmas(sqlite);
    const db = drizzle(sqlite, { schema });

    if (!hasPendingMigrations(sqlite, migrationsFolder)) {
      return { dbPath, applied: false, preBackup: null };
    }

    let preBackup: BackupResult | null = null;
    if (hasExistingUserTables(sqlite)) {
      preBackup = await createVerifiedBackup(sqlite, {
        backupDir: opts.backupDir,
        dbPath,
        reason: "pre-migration",
      });
    }

    drizzleMigrate(db, { migrationsFolder });
    return { dbPath, applied: true, preBackup };
  } finally {
    sqlite.close();
  }
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  migrateDatabase()
    .then((res) => {
      const note = res.applied
        ? `Applied pending migrations to ${res.dbPath}${res.preBackup ? ` (pre-backup: ${res.preBackup.path})` : ""}`
        : `Database up to date at ${res.dbPath}`;
      console.log(note);
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}
