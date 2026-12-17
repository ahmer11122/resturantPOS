import fs from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";
import { ApiError, withHandler } from "@/server/http";
import { getUploadsDir, SAFE_UPLOAD_FILENAME, UPLOAD_CONTENT_TYPES } from "@/server/uploads";

export const GET = withHandler(
  async (_req: NextRequest, ctx: { params: Promise<{ file: string }> }) => {
    const { file } = await ctx.params;

    if (!file || !SAFE_UPLOAD_FILENAME.test(file) || file.includes("..")) {
      throw new ApiError(400, "INVALID_FILENAME", "Invalid upload filename");
    }

    const uploadsDir = getUploadsDir();
    const resolved = path.resolve(/*turbopackIgnore: true*/ uploadsDir, file);
    const rel = path.relative(uploadsDir, resolved);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) {
      throw new ApiError(400, "INVALID_FILENAME", "Path traversal is not permitted");
    }

    if (!fs.existsSync(resolved)) {
      throw new ApiError(404, "FILE_NOT_FOUND", "Uploaded file not found");
    }

    const bytes = fs.readFileSync(resolved);
    const ext = path.extname(file).toLowerCase();

    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": UPLOAD_CONTENT_TYPES[ext] ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  },
);
