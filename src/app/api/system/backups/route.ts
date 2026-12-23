import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { getDefaultBackupDir, listBackupFiles } from "@/server/db/backup";
import { ApiError, ok, withHandler } from "@/server/http";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (auth.member.role !== "manager") {
    throw new ApiError(403, "FORBIDDEN", "Only managers can view backup snapshots");
  }

  const files = listBackupFiles(getDefaultBackupDir()).map((f) => ({
    filename: f.name,
    sizeBytes: f.sizeBytes,
    createdAt: Math.round(f.mtimeMs),
  }));

  return ok({ backups: files }, { headers: { "Cache-Control": "no-store" } });
});
