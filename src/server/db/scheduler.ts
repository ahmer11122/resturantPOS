import {
  createVerifiedBackup,
  getDefaultBackupDir,
  readBackupStatus,
  writeBackupStatus,
  type BackupRunStatus,
} from "./backup";
import { getDb, getSqlite } from "./index";
import { settings } from "./schema";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FAILURE_BACKOFF_MS = 15 * 60_000;

const PKT_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function pktDateAndMinutes(epochMs: number): { dateStr: string; minutes: number } {
  const parts = PKT_FORMATTER.formatToParts(new Date(epochMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const dateStr = `${get("year")}-${get("month")}-${get("day")}`;
  const hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  return { dateStr, minutes: hour * 60 + minute };
}

/**
 * Pure check for whether the server-side scheduled backup should fire now.
 * Uses a 60-minute window starting at `prefs.backupTime` (Asia/Karachi) and skips if a
 * successful scheduled backup already completed today or within the past 12 hours.
 */
export function shouldRunAutoBackup(
  prefs: Record<string, unknown>,
  lastRun: BackupRunStatus | null,
  nowMs = Date.now(),
): boolean {
  if (prefs.autoBackup !== true) return false;
  const rawTime = typeof prefs.backupTime === "string" ? prefs.backupTime.trim() : "02:00";
  if (!TIME_RE.test(rawTime)) return false;

  const [hh, mm] = rawTime.split(":").map(Number);
  const targetMin = hh * 60 + mm;
  const { dateStr, minutes: nowMin } = pktDateAndMinutes(nowMs);
  const elapsed = (nowMin - targetMin + 1440) % 1440;
  if (elapsed >= 60) return false;

  if (lastRun?.ok && lastRun.source === "scheduled") {
    const lastDateStr = pktDateAndMinutes(lastRun.at).dateStr;
    if (lastDateStr === dateStr || nowMs - lastRun.at < 12 * 3_600_000) {
      return false;
    }
  }
  if (lastRun && !lastRun.ok && lastRun.source === "scheduled") {
    if (nowMs - lastRun.at < FAILURE_BACKOFF_MS) {
      return false;
    }
  }
  return true;
}

declare global {
  var __posAutoBackupStarted: boolean | undefined;
}

let running = false;
let lastFailedAttemptMs = 0;

export async function runAutoBackupCheckIfDue(nowMs = Date.now()): Promise<boolean> {
  if (running) return false;
  if (lastFailedAttemptMs > 0 && nowMs - lastFailedAttemptMs < FAILURE_BACKOFF_MS) {
    return false;
  }
  running = true;
  const startedAt = Date.now();
  try {
    const db = getDb();
    const row = db.select({ prefsJson: settings.prefsJson }).from(settings).limit(1).get();
    if (!row) return false;

    let prefs: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.prefsJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        prefs = parsed as Record<string, unknown>;
      }
    } catch {
      return false;
    }

    const backupDir = getDefaultBackupDir();
    const lastRun = readBackupStatus(backupDir);
    if (!shouldRunAutoBackup(prefs, lastRun, nowMs)) return false;

    const backup = await createVerifiedBackup(getSqlite(), {
      backupDir,
      reason: "scheduled",
    });
    writeBackupStatus(backupDir, {
      ok: true,
      source: "scheduled",
      at: backup.createdAt,
      filename: backup.filename,
      sizeBytes: backup.sizeBytes,
      integrity: backup.integrity,
      durationMs: Math.max(0, Date.now() - startedAt),
      prunedCount: backup.pruned.length,
    });
    lastFailedAttemptMs = 0;
    console.info(`[pos-backup] Auto backup OK: ${backup.filename} (${backup.sizeBytes} bytes)`);
    return true;
  } catch (err) {
    lastFailedAttemptMs = nowMs;
    const message = err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240);
    console.error("[pos-backup] Auto backup failed:", message);
    try {
      writeBackupStatus(getDefaultBackupDir(), {
        ok: false,
        source: "scheduled",
        at: Date.now(),
        filename: null,
        sizeBytes: null,
        integrity: "failed",
        durationMs: Math.max(0, Date.now() - startedAt),
        prunedCount: 0,
        error: message,
      });
    } catch {
      // Preserve primary error logging without crashing the server
    }
    return false;
  } finally {
    running = false;
  }
}

export function startAutoBackupScheduler(): void {
  if (globalThis.__posAutoBackupStarted) return;
  globalThis.__posAutoBackupStarted = true;
  const timer = setInterval(() => {
    void runAutoBackupCheckIfDue();
  }, 60_000);
  timer.unref?.();
}
