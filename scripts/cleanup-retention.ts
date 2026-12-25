import { closeDb, getDb, getSqlite } from "../src/server/db";
import { getDefaultBackupDir } from "../src/server/db/backup";
import { runRetentionCleanup, writeRetentionStatus } from "../src/server/db/retention";

function main() {
  const db = getDb();
  const sqlite = getSqlite();
  try {
    const result = runRetentionCleanup(db, sqlite);
    writeRetentionStatus(getDefaultBackupDir(), result);
    console.log(
      `Retention cleanup OK: deleted ${result.totalDeleted} row(s) in ${result.durationMs}ms`,
      result.deleted,
    );
  } finally {
    closeDb();
  }
}

main();
