"use client";

import { apiUpload } from "./api-client";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not encode image"));
      },
      type,
      quality,
    );
  });
}

/** Resizes a browser `File` or data URL to a compact WebP Blob (longest side <= `maxLongSide`). */
export async function resizeImageToWebpBlob(
  source: File | string,
  maxLongSide = 1200,
  quality = 0.86,
): Promise<Blob> {
  const objectUrl = typeof source === "string" ? null : URL.createObjectURL(source);
  try {
    const img = await loadImage(objectUrl ?? (source as string));
    const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
    const scale = Math.min(1, maxLongSide / longest);
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);

    try {
      const webp = await canvasToBlob(canvas, "image/webp", quality);
      if (webp.type === "image/webp") return webp;
    } catch {
      // Fall back to JPEG below if WebP encoding isn't supported
    }
    return await canvasToBlob(canvas, "image/jpeg", quality);
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/** Converts a data URL directly to a Blob without re-decoding pixels (e.g. from PhotoEditor canvas). */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

/** Resizes a `File` client-side to WebP and uploads it to `POST /api/uploads`. */
export async function uploadResizedImage(
  source: File | string,
  opts: { maxLongSide?: number; quality?: number } = {},
): Promise<string> {
  const blob =
    typeof source === "string" && source.startsWith("data:image/webp")
      ? await dataUrlToBlob(source)
      : await resizeImageToWebpBlob(source, opts.maxLongSide ?? 1200, opts.quality ?? 0.86);
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/jpeg" ? "jpg" : "webp";
  const uploaded = await apiUpload(blob, `upload.${ext}`);
  return uploaded.url;
}
