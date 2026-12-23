import { createHash } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError, type ZodType } from "zod";
import type { PosDb, PosTx } from "./db";
import { idempotencyKeys } from "./db/schema";

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

declare global {
  var __posRestoreInProgress: boolean | undefined;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly headers?: HeadersInit,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function ok<T>(
  data: T,
  init: { status?: number; meta?: Record<string, unknown>; headers?: HeadersInit } = {},
): NextResponse {
  return NextResponse.json(
    init.meta ? { ok: true, data, meta: init.meta } : { ok: true, data },
    { status: init.status ?? 200, headers: init.headers },
  );
}

export function fail(
  status: number,
  code: string,
  message: string,
  details?: unknown,
  headers?: HeadersInit,
): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: details !== undefined ? { code, message, details } : { code, message },
    },
    { status, headers },
  );
}

/** Deterministic JSON serialization (sorted object keys) for idempotency request hashing. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) {
    return "null";
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (typeof (value as { toJSON?: unknown }).toJSON === "function") {
    const serialized = (value as { toJSON: () => unknown }).toJSON();
    if (serialized !== value) {
      return canonicalJson(serialized);
    }
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(",")}}`;
}

/** Server-side SHA-256 hash using `node:crypto` (never browser `crypto.subtle`). */
export function hashPayload(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export async function parseJson<T extends ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
  return schema.parse(raw);
}

/**
 * Enforces LAN same-origin CSRF protection on mutating requests:
 * rejects `Sec-Fetch-Site: cross-site` and missing/mismatched `Origin` vs `Host`.
 */
export function verifyLanCsrf(req: Request): void {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return;
  }

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.trim().toLowerCase() === "cross-site") {
    throw new ApiError(403, "CSRF_REJECTED", "Cross-site requests are not permitted");
  }

  const origin = req.headers.get("origin");
  if (!origin) {
    throw new ApiError(403, "CSRF_REJECTED", "Missing Origin header");
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new ApiError(403, "CSRF_REJECTED", "Invalid Origin header");
  }

  if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
    throw new ApiError(403, "CSRF_REJECTED", "Unsupported Origin protocol");
  }

  let requestHost = req.headers.get("host")?.trim();
  if (!requestHost) {
    try {
      requestHost = new URL(req.url).host;
    } catch {
      requestHost = "";
    }
  }

  let normalizedHost = "";
  if (requestHost && !/[/@?#\s]/.test(requestHost)) {
    try {
      normalizedHost = new URL(`${parsedOrigin.protocol}//${requestHost}`).host;
    } catch {
      normalizedHost = "";
    }
  }

  if (!normalizedHost || parsedOrigin.host.toLowerCase() !== normalizedHost.toLowerCase()) {
    throw new ApiError(403, "CSRF_REJECTED", "Origin does not match Host");
  }
}

export interface HandlerOptions {
  csrf?: boolean;
}

export function withHandler<TContext = unknown>(
  handler: (req: NextRequest, ctx: TContext) => Promise<Response> | Response,
  opts: HandlerOptions = {},
): (req: NextRequest, ctx: TContext) => Promise<Response> {
  return async (req: NextRequest, ctx: TContext): Promise<Response> => {
    try {
      // Ensure Next.js 16 cacheComponents never prerenders synchronous SQLite GET handlers.
      void req.headers;
      if (globalThis.__posRestoreInProgress) {
        let pathname = req.nextUrl?.pathname ?? "";
        if (!pathname) {
          try {
            pathname = new URL(req.url).pathname;
          } catch {
            pathname = "";
          }
        }
        if (pathname !== "/api/system/health") {
          return fail(
            503,
            "SERVICE_RESTORING",
            "Database restore is in progress. Please retry in a moment.",
          );
        }
      }
      if (opts.csrf !== false) {
        verifyLanCsrf(req);
      }
      return await handler(req, ctx);
    } catch (err) {
      unstable_rethrow(err);

      if (err instanceof ApiError) {
        return fail(err.status, err.code, err.message, err.details, err.headers);
      }
      if (err instanceof ZodError) {
        return fail(400, "VALIDATION_ERROR", "Invalid request data", {
          issues: err.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        });
      }

      console.error("Unhandled API route error:", err);
      return fail(500, "INTERNAL_ERROR", "An unexpected server error occurred");
    }
  };
}

export interface IdempotencyOptions {
  key: string;
  branchId: string;
  route: string;
  actorId?: string | null;
  requestHash: string;
  successStatus?: number;
}

export interface IdempotencyResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

/**
 * Wraps a synchronous `better-sqlite3` DB transaction with atomic idempotency tracking.
 * - Identical replay returns `status: 200` with the stored response body.
 * - Different payload with the same `(key, branchId, route)` throws `409 IDEMPOTENCY_PAYLOAD_MISMATCH`.
 */
export function withIdempotency<T>(
  db: PosDb,
  opts: IdempotencyOptions,
  fn: (tx: PosTx) => T,
): IdempotencyResult<T> {
  const key = opts.key.trim();
  if (!key) {
    throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required");
  }

  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.branchId, opts.branchId),
          eq(idempotencyKeys.route, opts.route),
        ),
      )
      .get();

    if (existing) {
      if (existing.requestHash !== opts.requestHash) {
        throw new ApiError(
          409,
          "IDEMPOTENCY_PAYLOAD_MISMATCH",
          "Idempotency key reused with a different request payload",
        );
      }
      return {
        status: 200,
        body: JSON.parse(existing.responseJson) as T,
        replayed: true,
      };
    }

    const body = fn(tx);
    if (
      body !== null &&
      (typeof body === "object" || typeof body === "function") &&
      typeof (body as { then?: unknown }).then === "function"
    ) {
      throw new Error("withIdempotency callback must be synchronous (never pass async/await)");
    }

    const status = opts.successStatus ?? 201;
    tx.insert(idempotencyKeys)
      .values({
        key,
        branchId: opts.branchId,
        route: opts.route,
        actorId: opts.actorId ?? null,
        requestHash: opts.requestHash,
        statusCode: status,
        responseJson: JSON.stringify(body) ?? "null",
        createdAt: Date.now(),
      })
      .run();

    return {
      status,
      body,
      replayed: false,
    };
  });
}

export function pruneIdempotencyKeys(db: PosDb, maxAgeMs = 48 * 60 * 60 * 1000): number {
  const cutoff = Date.now() - maxAgeMs;
  const res = db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, cutoff)).run();
  return res.changes;
}
