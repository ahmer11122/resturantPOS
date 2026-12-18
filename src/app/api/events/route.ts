import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { getPosEventBus, type PosEvent } from "@/server/events/bus";
import { ApiError, fail } from "@/server/http";

const HEARTBEAT_MS = 20_000;
const encoder = new TextEncoder();

function formatSseFrame(eventName: string, data: unknown, id?: number): Uint8Array {
  const idLine = id !== undefined ? `id: ${id}\n` : "";
  return encoder.encode(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(req: NextRequest): Promise<Response> {
  // Ensure Next.js 16 cacheComponents treats this streaming route as runtime-dynamic
  void req.headers;

  let auth;
  try {
    const db = getDb();
    auth = requireAuth(req, db);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.status, err.code, err.message, err.details, err.headers);
    }
    return fail(401, "UNAUTHORIZED", "Authentication required");
  }

  const branchId = auth.branchId;
  const isStationLockedCook = auth.member.role === "kitchen";
  const allowedStation = auth.member.kdsStation;

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          teardown();
        }
      };

      const onEvent = (event: PosEvent) => {
        // Server-enforced KDS station isolation on SSE for role "kitchen"
        if (isStationLockedCook && event.type.startsWith("kitchen.ticket.")) {
          if (!allowedStation || event.station !== allowedStation) {
            return;
          }
        }
        safeEnqueue(formatSseFrame(event.type, event, event.id));
      };

      const unsubscribe = getPosEventBus().subscribe(branchId, onEvent);
      const timer = setInterval(() => {
        safeEnqueue(encoder.encode(": ping\n\n"));
      }, HEARTBEAT_MS);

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

      const onAbort = () => {
        teardown();
      };

      cleanup = teardown;
      req.signal.addEventListener("abort", onAbort, { once: true });

      // Send immediate connected handshake so clients can trigger reconnect state refetch
      safeEnqueue(
        formatSseFrame("connected", {
          branchId,
          role: auth.member.role,
          lockedStation: isStationLockedCook ? allowedStation : null,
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
