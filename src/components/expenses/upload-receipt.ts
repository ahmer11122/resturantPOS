"use client";

import { ApiClientError } from "@/lib/api-client";
import { resizeImageToWebpBlob, uploadResizedImage } from "@/lib/image-resize";

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Uploads an expense receipt photo to `POST /api/uploads` (never returning a `blob:` URL).
 * Reuses `uploadResizedImage` directly for general uploaders (`manager | menu | staff`),
 * and tags `purpose=receipt` for other expense-submitting staff so least-privilege RBAC stays intact.
 */
export async function uploadReceiptPhoto(
  file: File,
  opts: { isGeneralUploader: boolean },
): Promise<string> {
  if (file.size === 0) {
    throw new Error("The selected image file is empty.");
  }
  if (file.size > MAX_RECEIPT_BYTES) {
    throw new Error("Receipt photo must be 5 MB or smaller.");
  }

  if (opts.isGeneralUploader) {
    return uploadResizedImage(file, { maxLongSide: 1400, quality: 0.85 });
  }

  const blob = await resizeImageToWebpBlob(file, 1400, 0.85);
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/jpeg" ? "jpg" : "webp";
  const form = new FormData();
  form.append("purpose", "receipt");
  form.append("file", blob, `receipt.${ext}`);

  const res = await fetch("/api/uploads?purpose=receipt", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    body: form,
  });

  let payload: {
    ok: boolean;
    data?: { url: string };
    error?: { code?: string; message?: string };
  } | null = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok || !payload?.ok || !payload.data?.url) {
    throw new ApiClientError(
      res.status,
      payload?.error?.code ?? "UPLOAD_FAILED",
      payload?.error?.message ?? "Could not upload receipt photo.",
    );
  }

  return payload.data.url;
}
