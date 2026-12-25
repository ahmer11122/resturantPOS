import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { verifyPin } from "@/server/auth/password";
import {
  checkPinRateLimit,
  clearMemberPinFailures,
  getClientIp,
  recordPinFailure,
} from "@/server/auth/rate-limit";
import { closeDb, getDb, getDbPath, getSqlite } from "@/server/db";
import {
  createVerifiedBackup,
  getDefaultBackupDir,
  isSafeBackupFilename,
  writeBackupStatus,
} from "@/server/db/backup";
import {
  isRestoreInProgress,
  restoreBackup,
  setRestoreInProgress,
  validateBackupSnapshot,
} from "@/server/db/restore";
import { staffMembers } from "@/server/db/schema";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

const MAX_UPLOAD_BYTES = 256 * 1024 * 1024; // 256 MB

function resolveServerBackupPath(filename: string): string {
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

export const POST = withHandler(async (req: NextRequest) => {
  if (isRestoreInProgress()) {
    throw new ApiError(503, "SERVICE_RESTORING", "Another restore is already in progress");
  }

  const db = getDb();
  const auth = requireAuth(req, db);
  if (auth.member.role !== "manager") {
    throw new ApiError(403, "FORBIDDEN", "Only managers can restore database backups");
  }

  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  const isMultipart = contentType.includes("multipart/form-data");

  let managerPin = "";
  let confirmText = "";
  let filename = "";
  let uploadedFile: File | null = null;

  if (isMultipart) {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new ApiError(400, "INVALID_FORM_DATA", "Request must be valid multipart form data");
    }
    managerPin = String(formData.get("managerPin") ?? "").trim();
    confirmText = String(formData.get("confirmText") ?? "").trim();
    filename = String(formData.get("filename") ?? "").trim();
    const rawFile = formData.get("file");
    if (rawFile && typeof rawFile === "object" && "arrayBuffer" in rawFile) {
      uploadedFile = rawFile as File;
    }
  } else {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
    }
    const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    managerPin = typeof obj.managerPin === "string" ? obj.managerPin.trim() : "";
    confirmText = typeof obj.confirmText === "string" ? obj.confirmText.trim() : "";
    filename = typeof obj.filename === "string" ? obj.filename.trim() : "";
  }

  if (confirmText !== "RESTORE") {
    throw new ApiError(400, "CONFIRM_TEXT_INVALID", 'Type "RESTORE" to confirm database restore');
  }

  if (!managerPin) {
    throw new ApiError(400, "MANAGER_PIN_REQUIRED", "Manager PIN is required");
  }

  if (!uploadedFile && !filename) {
    throw new ApiError(
      400,
      "BACKUP_SOURCE_REQUIRED",
      "Select a server backup snapshot or upload a .db file",
    );
  }

  // Verify manager PIN outside any DB transaction, with rate-limiting
  const ip = getClientIp(req);
  const limiterKey = `restore:${auth.member.id}`;
  checkPinRateLimit({ memberId: limiterKey, ip });

  const managers = db
    .select({
      id: staffMembers.id,
      name: staffMembers.name,
      pinHash: staffMembers.pinHash,
    })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, auth.branchId),
        eq(staffMembers.role, "manager"),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
        isNotNull(staffMembers.pinHash),
      ),
    )
    .all();

  const matches = await Promise.all(
    managers.map(async (m) => ({
      manager: m,
      valid: await verifyPin(managerPin, m.pinHash),
    })),
  );

  const approver = matches.find((m) => m.valid)?.manager ?? null;
  if (!approver) {
    recordPinFailure({ memberId: limiterKey, ip });
    throw new ApiError(403, "MANAGER_PIN_INVALID", "That PIN does not belong to an active manager");
  }
  clearMemberPinFailures(limiterKey);

  let stagedTempDir: string | null = null;
  let sourcePath = "";
  let sourceLabel = "";

  try {
    if (uploadedFile) {
      if (!uploadedFile.name.toLowerCase().endsWith(".db")) {
        throw new ApiError(400, "INVALID_FILE_TYPE", "Only SQLite .db backup files are accepted");
      }
      if (uploadedFile.size <= 0) {
        throw new ApiError(400, "EMPTY_FILE", "Uploaded backup file is empty");
      }
      if (uploadedFile.size > MAX_UPLOAD_BYTES) {
        throw new ApiError(400, "FILE_TOO_LARGE", "Backup file exceeds 256 MB limit");
      }
      stagedTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-restore-upload-"));
      sourceLabel = path.basename(uploadedFile.name);
      sourcePath = path.join(stagedTempDir, "upload.db");
      const buf = Buffer.from(await uploadedFile.arrayBuffer());
      fs.writeFileSync(sourcePath, buf);
    } else {
      sourcePath = resolveServerBackupPath(filename);
      sourceLabel = filename;
      if (!fs.existsSync(/*turbopackIgnore: true*/ sourcePath)) {
        throw new ApiError(404, "BACKUP_NOT_FOUND", "Backup snapshot not found");
      }
    }

    // Pre-validate snapshot integrity and core tables BEFORE closing the live database
    try {
      validateBackupSnapshot(sourcePath);
    } catch (err) {
      throw new ApiError(
        400,
        "INVALID_BACKUP",
        err instanceof Error ? err.message : "Backup file failed SQLite validation",
      );
    }

    // Guard concurrent requests while performing the atomic swap
    setRestoreInProgress(true);
    const startedAt = Date.now();
    const backupDir = getDefaultBackupDir();
    const preBackup = await createVerifiedBackup(getSqlite(), {
      backupDir,
      reason: "pre-restore",
    });
    writeBackupStatus(backupDir, {
      ok: true,
      source: "manual",
      at: preBackup.createdAt,
      filename: preBackup.filename,
      sizeBytes: preBackup.sizeBytes,
      integrity: preBackup.integrity,
      durationMs: Math.max(0, Date.now() - startedAt),
      prunedCount: preBackup.pruned.length,
    });

    const targetDbPath = getDbPath();
    closeDb();

    let restoreRes;
    try {
      restoreRes = restoreBackup(sourcePath, targetDbPath);
    } finally {
      // Always re-open the DB handle (restored DB if swap succeeded, original DB if swap failed)
      getDb();
    }

    // Log audit entry safely (actor may not exist in an older snapshot)
    try {
      const restoredDb = getDb();
      const actorRow = restoredDb
        .select({ id: staffMembers.id })
        .from(staffMembers)
        .where(eq(staffMembers.id, approver.id))
        .get();
      writeAuditLog(restoredDb, {
        branchId: auth.branchId,
        actorId: actorRow?.id ?? null,
        approvedById: actorRow?.id ?? null,
        kind: "system_restored",
        entityType: "database",
        entityId: sourceLabel,
        summary: `Restored database from "${sourceLabel}" (pre-restore snapshot: ${preBackup.filename})`,
        meta: {
          restoredFrom: sourceLabel,
          preRestoreBackup: preBackup.filename,
          branchCount: restoreRes.branchCount,
          tablesCount: restoreRes.tables.length,
        },
      });
    } catch {
      // Do not fail a successful restore if audit insert encounters an older schema mismatch
    }

    setRestoreInProgress(false);
    publishPosEvent(auth.branchId, "system.restored", {
      backup: sourceLabel,
      preRestoreBackup: preBackup.filename,
      restoredAt: Date.now(),
    });

    return ok(
      {
        restoredFrom: sourceLabel,
        preRestoreBackup: preBackup.filename,
        integrity: restoreRes.integrity,
        branchCount: restoreRes.branchCount,
        tablesCount: restoreRes.tables.length,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    setRestoreInProgress(false);
    if (stagedTempDir && fs.existsSync(/*turbopackIgnore: true*/ stagedTempDir)) {
      try {
        fs.rmSync(stagedTempDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of temp upload dir
      }
    }
  }
});
