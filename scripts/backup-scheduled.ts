import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import {
  createVerifiedBackup,
  getDefaultBackupDir,
  writeBackupStatus,
  type BackupOffsiteStatus,
  type BackupRunStatus,
} from "../src/server/db/backup";
import { getDbPath } from "../src/server/db/index";

export interface ScheduledBackupOptions {
  dbPath?: string;
  backupDir?: string;
  keep?: number;
  offsiteRemote?: string;
  rcloneBin?: string;
  rcloneTimeoutMs?: number;
}

export interface ScheduledBackupResult {
  ok: true;
  path: string;
  filename: string;
  sizeBytes: number;
  integrity: "ok";
  createdAt: number;
  durationMs: number;
  pruned: string[];
  offsite: BackupOffsiteStatus | null;
  status: BackupRunStatus;
}

function parseKeepEnv(): number {
  const raw = process.env.BACKUP_KEEP?.trim();
  if (!raw) return 14;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 14;
}

function sanitizeRemoteLabel(remote: string): string {
  const trimmed = remote.trim();
  if (!trimmed) return "";
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    return `${trimmed.slice(0, colonIdx)}:<configured>`;
  }
  return "<configured>";
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const stderr = (err as { stderr?: unknown }).stderr;
    if (typeof stderr === "string" && stderr.trim()) {
      return stderr.trim().split(/\r?\n/)[0].slice(0, 240);
    }
    return err.message.slice(0, 240);
  }
  return String(err).slice(0, 240);
}

/**
 * Runs an online SQLite `.backup()` snapshot outside `data/`, verifies `PRAGMA integrity_check === "ok"`,
 * optionally syncs snapshots offsite via `rclone copy` (catching up after internet outages), and persists
 * structured status in `backup-status.json` for `GET /api/system/health`.
 */
export async function runScheduledBackup(
  opts: ScheduledBackupOptions = {},
): Promise<ScheduledBackupResult> {
  const startedAt = Date.now();
  const resolvedDbPath = path.resolve(opts.dbPath ?? getDbPath());
  const resolvedBackupDir = path.resolve(opts.backupDir ?? getDefaultBackupDir());
  const keep = opts.keep ?? parseKeepEnv();
  const offsiteRemote = (opts.offsiteRemote ?? process.env.BACKUP_OFFSITE_REMOTE ?? "").trim();
  const rcloneBin = (opts.rcloneBin ?? process.env.RCLONE_BIN ?? "rclone").trim() || "rclone";
  const rcloneTimeoutMs = opts.rcloneTimeoutMs ?? 120_000;

  let sqlite: Database.Database | null = null;
  try {
    if (!fs.existsSync(resolvedDbPath)) {
      throw new Error(`Database file not found: ${resolvedDbPath}`);
    }

    sqlite = new Database(resolvedDbPath, { fileMustExist: true });
    sqlite.pragma("busy_timeout = 5000");

    const backup = await createVerifiedBackup(sqlite, {
      backupDir: resolvedBackupDir,
      dbPath: resolvedDbPath,
      keep,
      reason: "scheduled",
    });

    let offsite: BackupOffsiteStatus | null = null;
    if (offsiteRemote) {
      const target = sanitizeRemoteLabel(offsiteRemote);
      try {
        execFileSync(
          rcloneBin,
          ["copy", resolvedBackupDir, offsiteRemote, "--include", "pos-backup-*.db"],
          {
            timeout: rcloneTimeoutMs,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        offsite = { attempted: true, ok: true, target };
      } catch (offsiteErr) {
        offsite = {
          attempted: true,
          ok: false,
          target,
          error: formatErrorMessage(offsiteErr),
        };
      }
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    const status: BackupRunStatus = {
      ok: true,
      source: "scheduled",
      at: backup.createdAt,
      filename: backup.filename,
      sizeBytes: backup.sizeBytes,
      integrity: backup.integrity,
      durationMs,
      prunedCount: backup.pruned.length,
      ...(offsite ? { offsite } : {}),
    };
    writeBackupStatus(resolvedBackupDir, status);

    return {
      ok: true,
      path: backup.path,
      filename: backup.filename,
      sizeBytes: backup.sizeBytes,
      integrity: backup.integrity,
      createdAt: backup.createdAt,
      durationMs,
      pruned: backup.pruned,
      offsite,
      status,
    };
  } catch (err) {
    const durationMs = Math.max(0, Date.now() - startedAt);
    const failedStatus: BackupRunStatus = {
      ok: false,
      source: "scheduled",
      at: Date.now(),
      filename: null,
      sizeBytes: null,
      integrity: "failed",
      durationMs,
      prunedCount: 0,
      error: formatErrorMessage(err),
    };
    try {
      writeBackupStatus(resolvedBackupDir, failedStatus);
    } catch {
      // Preserve the primary backup error if status persistence also fails
    }
    throw err;
  } finally {
    if (sqlite?.open) {
      sqlite.close();
    }
  }
}

function parseCliArgs(argv: string[]): ScheduledBackupOptions & { strictOffsite: boolean } {
  const opts: ScheduledBackupOptions & { strictOffsite: boolean } = { strictOffsite: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--db" && argv[i + 1]) {
      opts.dbPath = argv[++i];
    } else if (arg === "--backup-dir" && argv[i + 1]) {
      opts.backupDir = argv[++i];
    } else if (arg === "--keep" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --keep value: ${argv[i]}`);
      }
      opts.keep = parsed;
    } else if (arg === "--offsite" && argv[i + 1]) {
      opts.offsiteRemote = argv[++i];
    } else if (arg === "--strict-offsite") {
      opts.strictOffsite = true;
    } else if (arg) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  (async () => {
    try {
      const { strictOffsite, ...opts } = parseCliArgs(process.argv.slice(2));
      const res = await runScheduledBackup(opts);
      const offsiteSummary = res.offsite
        ? res.offsite.ok
          ? `, offsite=ok (${res.offsite.target})`
          : `, offsite=FAILED (${res.offsite.target}: ${res.offsite.error ?? "error"})`
        : "";
      console.log(
        `Scheduled backup OK: ${res.filename} (${res.sizeBytes} bytes, integrity=${res.integrity}, duration=${res.durationMs}ms, pruned=${res.pruned.length}${offsiteSummary})`,
      );
      if (strictOffsite && res.offsite && !res.offsite.ok) {
        process.exitCode = 1;
      }
    } catch (err) {
      console.error("Scheduled backup failed:", err);
      process.exitCode = 1;
    }
  })();
}
