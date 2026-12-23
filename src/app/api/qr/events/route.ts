import type { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { getPosEventBus, type PosEvent } from "@/server/events/bus";
import { ApiError, fail } from "@/server/http";
import { resolveVerifiedTable } from "@/server/services/qr";

const HEARTBEAT_MS = 20_000;
const encoder = new TextEncoder();

function formatSseFrame(eventName: string, data: unknown, id?: number): Uint8Array {
  const idLine = id !== undefined ? `id: ${id}\n` : "";
  return encoder.encode(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(req: NextRequest): Promise<Response> {
  // Ensure Next.js 16 cacheComponents treats this streaming route as runtime-dynamic
  void req.headers;

  const sp = req.nextUrl.searchParams;
  const token = sp.get("token");
  const requestedTable = sp.get("table") ?? sp.get("t");

  let verifiedTable;
  try {
    const db = getDb();
    verifiedTable = resolveVerifiedTable(db, { token, requestedTable });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.status, err.code, err.message, err.details, err.headers);
    }
    return fail(403, "INVALID_TABLE_TOKEN", "Invalid table QR token");
  }

  const branchId = verifiedTable.branchId;
  const tableId = verifiedTable.id;
  const tableNo = verifiedTable.tableNo;

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const teardown = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        unsubscribe();
        req.signal.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          teardown();
        }
      };

      const onEvent = (event: PosEvent) => {
        // If this table's printed QR token was rotated/revoked, notify and disconnect immediately
        if (event.type === "qr.token.rotated") {
          if (event.payload.tableId === tableId || event.payload.tableNo === tableNo) {
            safeEnqueue(formatSseFrame("token.revoked", { tableNo, at: event.at }, event.id));
            teardown();
          }
          return;
        }

        // Restaurant-level QR settings change (e.g. ordering paused/resumed)
        if (event.type === "settings.updated") {
          safeEnqueue(formatSseFrame("settings.updated", { at: event.at }, event.id));
          return;
        }

        // Strict table-scoped isolation: only forward events belonging to this verified table
        const eventTableNo =
          typeof event.payload.tableNo === "string" ? event.payload.tableNo : null;
        if (!eventTableNo || eventTableNo.toUpperCase() !== tableNo.toUpperCase()) {
          return;
        }

        if (
          event.type === "qr.order.created" ||
          event.type === "qr.order.updated" ||
          event.type === "qr.request.created" ||
          event.type === "qr.request.updated"
        ) {
          safeEnqueue(
            formatSseFrame(
              event.type,
              {
                type: event.type,
                tableNo,
                at: event.at,
                ...event.payload,
              },
              event.id,
            ),
          );
          return;
        }

        if (
          event.type === "kitchen.ticket.created" ||
          event.type === "kitchen.ticket.updated"
        ) {
          // Sanitized guest payload only (never expose internal staff or cost fields)
          safeEnqueue(
            formatSseFrame(
              event.type,
              {
                type: event.type,
                tableNo,
                status: event.payload.status ?? "new",
                at: event.at,
              },
              event.id,
            ),
          );
          return;
        }

        if (
          event.type === "order.updated" ||
          event.type === "order.paid" ||
          event.type === "order.cancelled" ||
          event.type === "table.updated"
        ) {
          safeEnqueue(
            formatSseFrame(
              event.type,
              {
                type: event.type,
                tableNo,
                at: event.at,
              },
              event.id,
            ),
          );
        }
      };

      const unsubscribe = getPosEventBus().subscribe(branchId, onEvent);
      const timer = setInterval(() => {
        safeEnqueue(encoder.encode(": ping\n\n"));
      }, HEARTBEAT_MS);

      const onAbort = () => {
        teardown();
      };

      cleanup = teardown;
      req.signal.addEventListener("abort", onAbort, { once: true });

      safeEnqueue(
        formatSseFrame("connected", {
          tableNo,
          at: Date.now(),
        }),
      );
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
