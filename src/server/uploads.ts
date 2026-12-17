import path from "node:path";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const SAFE_UPLOAD_FILENAME = /^[a-zA-Z0-9_-]+\.(webp|png|jpg)$/;

export const UPLOAD_CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};

export function getUploadsDir(): string {
  return process.env.UPLOADS_DIR
    ? path.resolve(/*turbopackIgnore: true*/ process.env.UPLOADS_DIR)
    : path.resolve(/*turbopackIgnore: true*/ process.cwd(), "data", "uploads");
}

export function detectImageType(buf: Buffer): { ext: "webp" | "png" | "jpg"; mimeType: string } | null {
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mimeType: "image/webp" };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { ext: "png", mimeType: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mimeType: "image/jpeg" };
  }
  return null;
}
