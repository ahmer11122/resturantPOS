import { sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb, getSqlite } from "@/server/db";
import { getBackupHealth } from "@/server/db/backup";
import { branches } from "@/server/db/schema";
import { ok, withHandler } from "@/server/http";
import { getLanBaseUrl } from "@/server/network/lan-ip";

function extractHostPort(hostHeader: string | null): string {
  if (!hostHeader) return "";
  try {
    return new URL(`http://${hostHeader.trim()}`).port;
  } catch {
    return "";
  }
}

export const GET = withHandler(async (req: NextRequest) => {
  const hostPort = req.nextUrl.port || extractHostPort(req.headers.get("host"));

  const db = getDb();
  const sqlite = getSqlite();

  const journalRow = (sqlite.pragma("journal_mode") as Array<{ journal_mode: string }>)[0];
  const syncRow = (sqlite.pragma("synchronous") as Array<{ synchronous: number }>)[0];
  const fkRow = (sqlite.pragma("foreign_keys") as Array<{ foreign_keys: number }>)[0];
  const [{ count: branchCount } = { count: 0 }] = db
    .select({ count: sql<number>`count(*)` })
    .from(branches)
    .all();

  const lanUrl = await getLanBaseUrl(hostPort);
  const backup = getBackupHealth();

  return ok(
    {
      status: "ok",
      db: {
        ok: true,
        journalMode: journalRow?.journal_mode ?? "unknown",
        synchronous: syncRow?.synchronous ?? null,
        foreignKeys: fkRow?.foreign_keys === 1,
        branchCount,
      },
      backup: {
        snapshotCount: backup.snapshotCount,
        latestFile: backup.latestFile,
        latestAt: backup.latestAt,
        ageHours: backup.ageHours,
        stale: backup.stale,
        warning: backup.stale
          ? backup.snapshotCount === 0
            ? "No verified database backup found yet"
            : "Latest database backup is older than 24 hours"
          : null,
      },
      lanUrl,
      timestamp: Date.now(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
