import fs from "node:fs";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { getDefaultBackupDir, isSafeBackupFilename } from "@/server/db/backup";
import { ApiError, withHandler } from "@/server/http";

function resolveSafeBackupPath(filename: string): string {
  if (!isSafeBackupFilename(filename)) {
    throw new ApiError(400, "INVALID_FILENAME", "Invalid backup filename");
  }
  const backupDir = path.resolve(getDefaultBackupDir());
  const fullPath = path.resolve(backupDir, filename);
  const rel = path.relative(backupDir, fullPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ApiError(400, "INVALID_FILENAME", "Invalid backup path");
  }
  return fullPath;
}

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ filename: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (auth.member.role !== "manager") {
      throw new ApiError(403, "FORBIDDEN", "Only managers can download backup snapshots");
    }

    const { filename } = await ctx.params;
    const fullPath = resolveSafeBackupPath(filename);

    if (!fs.existsSync(fullPath)) {
      throw new ApiError(404, "BACKUP_NOT_FOUND", "Backup snapshot not found");
    }

    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) {
      throw new ApiError(404, "BACKUP_NOT_FOUND", "Backup snapshot not found");
    }

    const bytes = fs.readFileSync(fullPath);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(stat.size),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
);
