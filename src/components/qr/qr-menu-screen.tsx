"use client";

/* Restaurant › QR menu. Each table carries a stable revocable QR token (`dining_tables.qr_token`) so printed
   stickers never break at midnight, yet lost or abused stickers can be rotated in one tap. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, CircleAlert, Copy, ExternalLink, Printer, RotateCw, Smartphone } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ScreenHeading } from "@/components/screen-heading";
import { Switch } from "@/components/ui/switch";
import { useTables, type LiveTable } from "@/components/tables/tables-store";
import { useSettings } from "@/lib/use-settings";
import { rs } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { QrCode } from "./qr-code";
import { useQr } from "./qr-store";

/* ------------------------------------------------------------------ URL helper */

const VALID_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function normalizeWebsiteAddress(
  raw: string,
): { ok: true; origin: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, origin: "" };
  if (/^https?:\/\/\d+(?::\d+)?(?:\/|$)/i.test(trimmed)) {
    return { ok: false, error: "Enter a valid hostname or IPv4 address" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a full http:// or https:// address" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Use http:// or https://" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Remove credentials from the address" };
  }
  const host = parsed.hostname;
  const isBracketedIpv6 = host.startsWith("[") && host.endsWith("]");
  if (!host || (!isBracketedIpv6 && !VALID_HOSTNAME_RE.test(host))) {
    return { ok: false, error: "Enter a valid hostname or IP address" };
  }
  if (!parsed.origin || parsed.origin === "null") {
    return { ok: false, error: "Enter a valid web address" };
  }
  return { ok: true, origin: parsed.origin };
}

/* ------------------------------------------------------------------ printed cards */

function PrintCard({ name, link, table, area }: { name: string; link: string; table?: string; area?: string }) {
  return (
    <div className="flex break-inside-avoid flex-col items-center rounded-[14px] border border-[#d6d3d1] px-8 pb-8 pt-9 text-center text-[#1c1917]">
      <p className="text-[22px] font-bold tracking-tight">{name}</p>
      <p className="mt-1 text-[13px] text-[#57534e]">
        {table ? `Scan to order at Table ${table}` : "Scan to see the menu"}
      </p>
      <QrCode value={link} size={210} className="mt-5" />
      {table ? (
        <>
          <p className="mt-4 text-[40px] font-bold leading-none tracking-tight">{table}</p>
          <p className="mt-1.5 text-[12px] text-[#78716c]">{area}</p>
        </>
      ) : (
        <p className="mt-4 text-[12px] text-[#78716c]">{link.replace(/^https?:\/\//, "")}</p>
      )}
      <p className="mt-4 text-[11px] leading-4 text-[#78716c]">Open your phone camera and point it at the code. No app needed.</p>
    </div>
  );
}

type PrintTarget = "all" | "one" | { tableNo: string } | null;

/* ------------------------------------------------------------------ screen */

export function QrMenuScreen() {
  const { orders, link, onWifi, status, prefs, setPrefs, rotateTableToken } = useQr();
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [savingAddress, setSavingAddress] = useState(false);
  const { tables, areas } = useTables();
  const settings = useSettings();
  const [printing, setPrinting] = useState<PrintTarget>(null);
  const [rotateTarget, setRotateTarget] = useState<LiveTable | null>(null);
  const [rotating, setRotating] = useState(false);
  const name = settings.name || "Spice Route";

  const tableUrl = useCallback(
    (t: LiveTable) => {
      if (!link) return "";
      const params = new URLSearchParams({ t: t.no });
      if (t.qrToken) params.set("token", t.qrToken);
      return `${link}?${params.toString()}`;
    },
    [link],
  );

  useEffect(() => {
    if (!printing) return;
    const id = setTimeout(() => {
      window.print();
      setPrinting(null);
    }, 150);
    return () => clearTimeout(id);
  }, [printing]);

  const accepted = orders.filter((o) => o.status === "accepted");

  const today = useMemo(() => {
    const waits = accepted.filter((o) => o.decidedAt).map((o) => (o.decidedAt! - o.createdAt) / 1000);
    return {
      orders: orders.length,
      sales: accepted.reduce((a, o) => a + o.total, 0),
      wait: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null,
    };
  }, [orders, accepted]);

  const saveAddress = async () => {
    if (savingAddress) return;
    const normalized = normalizeWebsiteAddress(draft);
    if (!normalized.ok) {
      toast.error("Enter a valid web address", {
        description: `${normalized.error}. For example https://order.spiceroute.pk or http://192.168.1.5:3000`,
      });
      return;
    }
    setSavingAddress(true);
    try {
      const ok = await setPrefs({ address: normalized.origin });
      if (!ok) return;
      setEditing(false);
      toast.success(normalized.origin ? "Address saved" : "Address cleared", {
        description: normalized.origin
          ? `The code now opens ${normalized.origin}/m. Print the table cards again so they carry the new code.`
          : "The code opens this computer on the Wi-Fi again. Print the table cards again so they carry the new code.",
      });
    } finally {
      setSavingAddress(false);
    }
  };

  const copyLink = async (url: string, label = "Menu link") => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`${label} copied`, { description: url });
    } catch {
      toast.error("Could not copy", { description: url });
    }
  };

  const confirmRotate = async () => {
    if (!rotateTarget || rotating) return;
    setRotating(true);
    try {
      const rotated = await rotateTableToken(rotateTarget.id ?? rotateTarget.no);
      if (rotated) {
        toast.success(`Table ${rotated.tableNo} QR token rotated`, {
          description: "The old printed sticker is revoked immediately. Print a fresh card for this table.",
          action: {
            label: "Print card",
            onClick: () => setPrinting({ tableNo: rotated.tableNo }),
          },
        });
      }
      setRotateTarget(null);
    } finally {
      setRotating(false);
    }
  };

  const banner =
    status === "offline"
      ? { icon: CircleAlert, tone: "text-[#b91c1c]", title: "The menu server can't be reached", sub: "Guests can't send orders until this device is back online. Check the connection or restart the POS." }
      : !prefs.open
        ? { icon: CircleAlert, tone: "text-[#b45309]", title: "Ordering from phones is paused", sub: "Guests can still scan and see the menu. Turn ordering on to take orders again." }
        : {
            icon: Check,
            tone: "text-[#15803d]",
            title: "Orders from guests' phones arrive on this device",
            sub: prefs.mode === "check" ? "Each order shows on the Waiter screen, and the kitchen sees it once a waiter accepts." : "Orders go straight to the kitchen automatically, firing KOTs with no waiter check.",
          };

  const firstTable = tables[0];
  const previewSrc = firstTable
    ? `/m?preview=1&t=${encodeURIComponent(firstTable.no)}${firstTable.qrToken ? `&token=${encodeURIComponent(firstTable.qrToken)}` : ""}`
    : "/m?preview=1";

  const printSingleTable =
    printing && typeof printing === "object"
      ? tables.find((t) => t.no === printing.tableNo) ?? null
      : null;

  return (
    <>
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] print:hidden">
        <div className="space-y-6 p-4 pb-10 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            trail={[{ label: "Restaurant" }, { label: "QR menu" }]}
            title="QR menu"
            description="Stable per-table QR stickers. Guests scan their table's card, pick dishes, and send orders directly to the POS."
          />

          {/* what this device is doing, and the two switches that change it */}
          <div className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-2xl border bg-card px-5 py-4">
            <div className="flex min-w-[280px] flex-1 items-start gap-3.5">
              <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border-2 border-current", banner.tone)}>
                <banner.icon className="size-3.5" strokeWidth={3} />
              </span>
              <div>
                <p className="text-[15px] font-semibold">{banner.title}</p>
                <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{banner.sub}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <label className="flex items-center gap-3 text-[13.5px] font-medium">
                Take orders
                <Switch checked={prefs.open} onCheckedChange={(v) => setPrefs({ open: v })} aria-label="Take orders from phones" />
              </label>
              <div className="flex rounded-xl bg-muted p-1 text-[13px]" role="radiogroup" aria-label="Who accepts orders">
                {(
                  [
                    ["check", "A waiter checks"],
                    ["auto", "Straight to kitchen"],
                  ] as const
                ).map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={prefs.mode === v}
                    onClick={() => setPrefs({ mode: v })}
                    className={cn("h-8 rounded-lg px-3 font-medium transition-colors", prefs.mode === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* ---------------- stats & table QR token management */}
            <div className="min-w-0 space-y-6">
              <dl className="grid grid-cols-3 gap-4 border-t pt-4 text-[13px]">
                <div>
                  <dt className="text-muted-foreground">Phone orders today</dt>
                  <dd className="mt-0.5 text-[20px] font-semibold tabular-nums">{today.orders}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Accepted, before tax</dt>
                  <dd className="mt-0.5 text-[20px] font-semibold tabular-nums">{rs(today.sales)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Time to accept</dt>
                  <dd className="mt-0.5 text-[20px] font-semibold tabular-nums">
                    {today.wait === null ? "–" : today.wait < 60 ? `${today.wait} s` : `${Math.round(today.wait / 60)} min`}
                  </dd>
                </div>
              </dl>

              <section className="rounded-2xl border bg-card">
                <div className="border-b px-5 py-4">
                  <h2 className="text-[15px] font-semibold">Table QR codes</h2>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    Each printed table card carries a permanent token. If a sticker is lost or abused, rotate its token to revoke the old card immediately.
                  </p>
                </div>
                <ul className="divide-y">
                  {tables.map((t) => {
                    const areaName = areas.find((a) => a.id === t.area)?.name ?? "";
                    const tokenTail = t.qrToken ? `…${t.qrToken.slice(-6)}` : "—";
                    const tUrl = tableUrl(t);
                    return (
                      <li key={t.no} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div className="min-w-0">
                          <p className="text-[14px] font-semibold">
                            Table {t.no}
                            {areaName && <span className="ml-2 font-normal text-muted-foreground">· {areaName}</span>}
                          </p>
                          <p className="mt-0.5 font-mono text-[11.5px] text-muted-foreground">
                            Token {tokenTail} · {t.seats} seats
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!tUrl}
                            onClick={() => void copyLink(tUrl, `Table ${t.no} link`)}
                            aria-label={`Copy Table ${t.no} QR link`}
                            className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition-transform duration-150 hover:bg-muted active:scale-[0.97] disabled:opacity-50"
                          >
                            <Copy className="size-3.5" /> Copy
                          </button>
                          <button
                            type="button"
                            disabled={!tUrl}
                            onClick={() => setPrinting({ tableNo: t.no })}
                            aria-label={`Print Table ${t.no} QR card`}
                            className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition-transform duration-150 hover:bg-muted active:scale-[0.97] disabled:opacity-50"
                          >
                            <Printer className="size-3.5" /> Card
                          </button>
                          <button
                            type="button"
                            onClick={() => setRotateTarget(t)}
                            className="flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 px-2.5 text-[12.5px] font-medium text-amber-800 transition-transform duration-150 hover:bg-amber-500/15 active:scale-[0.97] dark:text-amber-300"
                          >
                            <RotateCw className="size-3.5" /> Rotate Table QR Token
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>

            {/* ---------------- the code */}
            <aside className="rounded-2xl border bg-card px-6 pb-6 pt-7 text-center lg:sticky lg:top-[1px]">
              <p className="text-[21px] font-bold tracking-tight">{name}</p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">Scan to see the menu</p>
              <div className="mx-auto mt-5 w-fit rounded-2xl border bg-white p-4">
                {link ? <QrCode value={link} size={220} title={`QR code for ${link}`} /> : <div className="size-[220px] animate-pulse rounded-lg bg-muted" />}
              </div>
              <p className="mt-4 break-all text-[12.5px] text-muted-foreground">
                {link || (status === "offline" ? "Could not reach POS server to build QR link" : "Finding this device's address…")}
              </p>

              <button
                type="button"
                disabled={!link}
                onClick={() => setPrinting("all")}
                className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand text-[14px] font-semibold text-brand-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:opacity-60"
              >
                <Printer className="size-4" /> Print a card for every table ({tables.length})
              </button>
              <div className="mt-2.5 grid grid-cols-3 gap-2 text-[13.5px] font-medium">
                <button type="button" disabled={!link} onClick={() => setPrinting("one")} className="flex h-10 items-center justify-center gap-1.5 rounded-xl border transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50">
                  <Printer className="size-4" /> One
                </button>
                <button type="button" disabled={!link} onClick={() => void copyLink(link)} className="flex h-10 items-center justify-center gap-1.5 rounded-xl border transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50">
                  <Copy className="size-4" /> Link
                </button>
                <a href={link ? `${link}` : undefined} target="_blank" rel="noreferrer" className="flex h-10 items-center justify-center gap-1.5 rounded-xl border transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]">
                  <ExternalLink className="size-4" /> Menu
                </a>
              </div>
              <button
                type="button"
                disabled={!link}
                onClick={() => setPreviewing(true)}
                className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-xl border text-[13.5px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50"
              >
                <Smartphone className="size-4" /> See it on a phone
              </button>

              {/* where the code points */}
              <div className="mt-5 border-t pt-4 text-left text-[12.5px] leading-5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-semibold text-foreground">Where the code opens</p>
                  {!editing && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(prefs.address);
                        setEditing(true);
                      }}
                      className="shrink-0 font-medium text-brand hover:underline"
                    >
                      {prefs.address ? "Change" : "Use my website"}
                    </button>
                  )}
                </div>
                {editing ? (
                  <form
                    className="mt-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveAddress();
                    }}
                  >
                    <input
                      autoFocus
                      value={draft}
                      disabled={savingAddress}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="https://order.spiceroute.pk"
                      className="h-10 w-full rounded-xl border bg-background px-3 text-[13.5px] outline-none focus:border-foreground/40 disabled:opacity-60"
                    />
                    <p className="mt-1.5 text-muted-foreground">Accepts http:// or https:// (including LAN hosts like http://pos:3000 or IPv4). Leave empty for this computer on Wi-Fi.</p>
                    <div className="mt-2 flex justify-end gap-2 text-[13px] font-medium">
                      <button
                        type="button"
                        disabled={savingAddress}
                        onClick={() => setEditing(false)}
                        className="h-9 rounded-xl border px-3.5 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingAddress}
                        className="h-9 rounded-xl bg-foreground px-3.5 text-background transition-[opacity,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-60"
                      >
                        {savingAddress ? "Saving…" : "Save"}
                      </button>
                    </div>
                  </form>
                ) : onWifi ? (
                  <p className="mt-1 text-muted-foreground">
                    This computer, on the restaurant Wi-Fi. A guest&apos;s phone must be on the same Wi-Fi to open it. Once the POS is online, add your website so the code works on mobile data too.
                  </p>
                ) : (
                  <p className="mt-1 text-muted-foreground">Your website. It opens on any phone, on Wi-Fi or mobile data.</p>
                )}
                <p className="mt-3 text-muted-foreground">Each table&apos;s card carries its own revocable token so printed stickers stay valid across days. Dishes, prices and sold-out items update live.</p>
              </div>
            </aside>
          </div>
        </div>
      </div>

      {/* Rotate table token confirmation */}
      <AlertDialog open={Boolean(rotateTarget)} onOpenChange={(o) => !o && setRotateTarget(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Rotate QR token for Table {rotateTarget?.no}?</AlertDialogTitle>
            <AlertDialogDescription>
              The previous printed QR sticker for Table {rotateTarget?.no} will be revoked immediately and any phone scanning it will be blocked. Print a fresh card for this table right after rotating.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rotating}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={rotating}
              onClick={(e) => {
                e.preventDefault();
                void confirmRotate();
              }}
              className="bg-brand text-brand-foreground hover:bg-[#c2410c]"
            >
              {rotating ? "Rotating…" : "Rotate token"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent className="w-auto max-w-none gap-0 rounded-[28px] border-0 bg-transparent p-0 shadow-none sm:max-w-none" showCloseButton={false}>
          <DialogTitle className="sr-only">Guest menu on a phone</DialogTitle>
          <DialogDescription className="sr-only">What a guest sees after scanning the code. Orders from this preview are not sent.</DialogDescription>
          <div className="flex flex-col items-center">
            <div className="rounded-[46px] bg-[#1d1a18] p-[9px] shadow-[0_30px_70px_-30px_rgba(0,0,0,0.6)]">
              <div className="relative h-[min(760px,calc(100svh-9rem))] w-[360px] overflow-hidden rounded-[38px] bg-white">
                {previewing && <iframe title="Guest menu preview" src={previewSrc} className="size-full border-0" />}
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3 text-[13px] text-white">
              <span>Table {firstTable?.no} · preview, nothing is sent</span>
              <button type="button" onClick={() => setPreviewing(false)} className="h-9 rounded-xl bg-white px-4 font-medium text-[#1c1917]">
                Close
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* what the printer gets */}
      {printing && link && (
        <div className="hidden bg-white p-6 print:block">
          {printing === "one" ? (
            <div className="mx-auto w-[360px]">
              <PrintCard name={name} link={link} />
            </div>
          ) : printSingleTable ? (
            <div className="mx-auto w-[360px]">
              <PrintCard
                name={name}
                link={tableUrl(printSingleTable)}
                table={printSingleTable.no}
                area={areas.find((a) => a.id === printSingleTable.area)?.name}
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-6">
              {tables.map((t) => (
                <PrintCard
                  key={t.no}
                  name={name}
                  link={tableUrl(t)}
                  table={t.no}
                  area={areas.find((a) => a.id === t.area)?.name}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
