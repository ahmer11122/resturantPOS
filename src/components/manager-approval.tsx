"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ShieldCheck, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PinPad } from "@/components/shared/pin-pad";
import type { ApprovalAction } from "@/lib/permissions";
import { toast } from "@/lib/toast";
import { useSettings } from "@/lib/use-settings";

/*
 * Server-verified manager approval:
 * - `askManagerToken()` obtains a single-use, scoped approval token from `POST /api/auth/approve`
 *   with ZERO browser hashing (`crypto.subtle` is never used).
 * - `askManager()` and `approveIf()` remain 100% backward-compatible for existing UI callers and
 *   also verify manager PINs on the server.
 */

export interface ApprovalTokenRequest {
  title: string;
  detail?: string;
  action: ApprovalAction;
  entityId?: string;
  maxAmount?: number;
  params?: Record<string, unknown>;
}

export interface ApprovalTokenResult {
  approvalToken: string;
  approvedBy: { id: string; empId: string; name: string };
  action: ApprovalAction;
  expiresAt: number;
}

interface PendingRequest extends ApprovalTokenRequest {
  resolve: (result: ApprovalTokenResult | null) => void;
}

let pending: PendingRequest | null = null;
const listeners = new Set<() => void>();
const setPending = (r: PendingRequest | null) => {
  pending = r;
  listeners.forEach((l) => l());
};

function inferAction(title: string): ApprovalAction {
  const lower = title.toLowerCase();
  if (lower.includes("refund")) return "refund";
  if (lower.includes("discount")) return "discount";
  if (lower.includes("reprint")) return "reprint";
  if (lower.includes("cancel")) return "cancel_order";
  if (lower.includes("void")) return "void";
  return "drawer";
}

/** Opens the manager PIN pad and resolves with a server-issued scoped approval token (or `null` if cancelled). */
export function askManagerToken(req: ApprovalTokenRequest): Promise<ApprovalTokenResult | null> {
  pending?.resolve(null);
  return new Promise((resolve) => setPending({ ...req, resolve }));
}

/** Backward-compatible boolean helper backed by `POST /api/auth/approve`. */
export async function askManager(
  title: string,
  detail?: string,
  action: ApprovalAction = inferAction(title),
): Promise<boolean> {
  const result = await askManagerToken({ title, detail, action });
  return result !== null;
}

/** Ask only when the rule is on; otherwise go straight ahead. */
export const approveIf = (
  needed: boolean,
  title: string,
  detail?: string,
  action?: ApprovalAction,
) => (needed ? askManager(title, detail, action) : Promise.resolve(true));

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** Mounted once in the app shell: the server-verified manager PIN pad. */
export function ManagerApprovalHost() {
  const req = useSyncExternalStore(
    subscribe,
    () => pending,
    () => null,
  );
  const settings = useSettings();
  const pinLength = settings.pinLength === "6" ? 6 : 4;
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPin("");
    setError(null);
    setVerifying(false);
  }, [req]);

  const close = (result: ApprovalTokenResult | null) => {
    req?.resolve(result);
    setPending(null);
  };

  const verify = async (value: string) => {
    if (!req || verifying) return;
    setVerifying(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/approve", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pin: value,
          action: req.action,
          entityId: req.entityId,
          maxAmount: req.maxAmount,
          params: req.params ?? {},
        }),
      });
      const json = (await res.json()) as
        | { ok: true; data: ApprovalTokenResult }
        | { ok: false; error?: { message?: string } };

      if (!res.ok || !json.ok) {
        setError((!json.ok && json.error?.message) || "That PIN is not a manager's. Try again.");
        setPin("");
        return;
      }

      toast.success(`Approved by ${json.data.approvedBy.name}`, { description: req.title });
      close(json.data);
    } catch {
      setError("Cannot reach the POS server. Try again.");
      setPin("");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && close(null)}>
      <DialogContent
        showCloseButton={false}
        className="w-[min(92vw,360px)] gap-0 rounded-[24px] p-0"
      >
        <div className="flex items-start gap-3 px-5 pt-5">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#e2541b] dark:bg-[#f26b2a]/15">
            <ShieldCheck className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[16px] font-semibold">Manager approval</DialogTitle>
            <DialogDescription className="mt-0.5 text-[12.5px]">{req?.title}</DialogDescription>
          </div>
          <button
            type="button"
            onClick={() => close(null)}
            aria-label="Cancel"
            className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </div>

        {req?.detail && (
          <p className="mx-5 mt-3 rounded-xl bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground">
            {req.detail}
          </p>
        )}

        <div className="p-5 pt-4">
          <PinPad
            value={pin}
            length={pinLength}
            error={error}
            hint={verifying ? "Verifying manager PIN..." : "A manager enters their PIN"}
            disabled={verifying}
            label="Manager PIN"
            onChange={(next) => {
              if (error) setError(null);
              setPin(next);
            }}
            onComplete={(completed) => void verify(completed)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
