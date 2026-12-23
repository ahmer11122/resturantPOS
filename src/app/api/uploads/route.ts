import fs from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";
import { newId } from "@/lib/id";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { canSubmitExpenseRequest } from "@/server/services/expenses";
import { detectImageType, getUploadsDir, MAX_UPLOAD_BYTES } from "@/server/uploads";

export const POST = withHandler(async (req: NextRequest) => {
  const auth = requireAuth(req, getDb());
  const isGeneralUploader =
    auth.member.role === "manager" || auth.perms.has("menu") || auth.perms.has("staff");
  const canUploadReceipt =
    isGeneralUploader || auth.perms.has("orders") || canSubmitExpenseRequest(auth);
  const queryPurpose = req.nextUrl.searchParams.get("purpose")?.trim().toLowerCase();

  if (!isGeneralUploader && (!canUploadReceipt || (queryPurpose !== undefined && queryPurpose !== "receipt"))) {
    throw new ApiError(403, "FORBIDDEN", "Permission to upload images is required");
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    throw new ApiError(400, "INVALID_FORM_DATA", "Expected multipart/form-data upload");
  }

  const formPurpose = formData.get("purpose");
  const effectivePurpose =
    typeof formPurpose === "string" && formPurpose.trim()
      ? formPurpose.trim().toLowerCase()
      : queryPurpose;

  if (!isGeneralUploader && effectivePurpose !== "receipt") {
    throw new ApiError(403, "FORBIDDEN", "Permission to upload images is required");
  }

  const file = formData.get("file");
  if (!(file instanceof Blob)) {
    throw new ApiError(400, "FILE_REQUIRED", "Missing image file field");
  }
  if (file.size === 0) {
    throw new ApiError(400, "EMPTY_FILE", "Uploaded file is empty");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiError(413, "FILE_TOO_LARGE", "Image must be 5 MB or smaller");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const detected = detectImageType(buffer);
  if (!detected) {
    throw new ApiError(400, "UNSUPPORTED_MEDIA_TYPE", "Only WebP, PNG, and JPEG images are supported");
  }

  const uploadsDir = getUploadsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });

  const filename = `${newId()}.${detected.ext}`;
  const targetPath = path.join(/*turbopackIgnore: true*/ uploadsDir, filename);
  fs.writeFileSync(targetPath, buffer);

  return ok(
    {
      url: `/api/uploads/${filename}`,
      filename,
      mimeType: detected.mimeType,
      sizeBytes: buffer.length,
    },
    { status: 201 },
  );
});
