import path from "node:path";
import { pathToFileURL } from "node:url";
import { getDefaultBackupDir, getLatestBackupPath } from "../src/server/db/backup";
import { restoreBackup, type RestoreResult } from "../src/server/db/restore";

export { restoreBackup, type RestoreResult };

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
