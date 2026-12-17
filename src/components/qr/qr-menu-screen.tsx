"use client";

/* Restaurant › QR menu. One code for every table: guests scan it, pick their dishes, table and waiter and send the
   order. This screen holds the code, the printed cards and the ordering switches; the orders themselves arrive on
   the Waiter screen, where a waiter accepts them. */

import { useEffect, useMemo, useState } from "react";
import { Check, CircleAlert, Copy, ExternalLink, Printer, Smartphone } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ScreenHeading } from "@/components/screen-heading";
import { Switch } from "@/components/ui/switch";
import { useTables } from "@/components/tables/tables-store";
import { useSettings } from "@/lib/use-settings";
import { rs } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { QrCode } from "./qr-code";
import { useQr } from "./qr-store";


/* ------------------------------------------------------------------ printed cards */

function PrintCard({ name, link, table, area }: { name: string; link: string; table?: string; area?: string }) {
  return (
    <div className="flex break-inside-avoid flex-col items-center rounded-[14px] border border-[#d6d3d1] px-8 pb-8 pt-9 text-center text-[#1c1917]">
      <p className="text-[22px] font-bold tracking-tight">{name}</p>
      <p className="mt-1 text-[13px] text-[#57534e]">Scan to see the menu and order</p>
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

/* ------------------------------------------------------------------ screen */

export function QrMenuScreen() {
  const { orders, link, onWifi, status, prefs, setPrefs } = useQr();
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const { tables, areas } = useTables();
  const settings = useSettings();
  const [printing, setPrinting] = useState<"all" | "one" | null>(null);
  const name = settings.name || "Spice Route";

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

  const saveAddress = () => {
    const v = draft.trim().replace(/\/+$/, "");
    if (v && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(v)) return toast.error("Enter a full web address", { description: "For example https://order.spiceroute.pk" });
    setPrefs({ address: v });
    setEditing(false);
    toast.success(v ? "The code now opens your web address" : "The code opens this computer on the Wi-Fi again", { description: "Print the table cards again so they carry the new code." });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Menu link copied", { description: link });
    } catch {
      toast.error("Could not copy", { description: link });
    }
  };

  const banner =
    status === "offline"
      ? { icon: CircleAlert, tone: "text-[#b91c1c]", title: "The menu server can't be reached", sub: "Guests can't send orders until this device is back online. Check the internet or restart the POS." }
      : !prefs.open
        ? { icon: CircleAlert, tone: "text-[#b45309]", title: "Ordering from phones is paused", sub: "Guests can still scan and see the menu. Turn ordering on to take orders again." }
        : {
            icon: Check,
            tone: "text-[#15803d]",
            title: "Orders from guests' phones arrive on this device",
            sub: prefs.mode === "check" ? "Keep the POS open here. Each order shows on the Waiter screen, and the kitchen sees it once a waiter accepts." : "Keep the POS open here. Orders go straight to the kitchen, no one checks them first.",
          };

  return (
    <>
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] print:hidden">
        <div className="space-y-6 p-4 pb-10 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            trail={[{ label: "Restaurant" }, { label: "QR menu" }]}
            title="QR menu"
            description="One code for every table. Guests scan it, pick their dishes, table and waiter, and send the order."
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
            {/* ---------------- orders */}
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
            </div>

            {/* ---------------- the code */}
            <aside className="rounded-2xl border bg-card px-6 pb-6 pt-7 text-center lg:sticky lg:top-[1px]">
              <p className="text-[21px] font-bold tracking-tight">{name}</p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">Scan to see the menu and order</p>
              <div className="mx-auto mt-5 w-fit rounded-2xl border bg-white p-4">
                {link ? <QrCode value={link} size={220} title={`QR code for ${link}`} /> : <div className="size-[220px] animate-pulse rounded-lg bg-muted" />}
              </div>
              <p className="mt-4 break-all text-[12.5px] text-muted-foreground">{link || "Finding this device's address…"}</p>

              <button
                type="button"
                disabled={!link}
                onClick={() => setPrinting("all")}
                className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand text-[14px] font-semibold text-brand-foreground transition-colors hover:bg-[#c2410c] disabled:opacity-60"
              >
                <Printer className="size-4" /> Print a card for every table ({tables.length})
              </button>
              <div className="mt-2.5 grid grid-cols-3 gap-2 text-[13.5px] font-medium">
                <button type="button" disabled={!link} onClick={() => setPrinting("one")} className="flex h-10 items-center justify-center gap-1.5 rounded-xl border transition-colors hover:bg-muted">
                  <Printer className="size-4" /> One
                </button>
                <button type="button" disabled={!link} onClick={copy} className="flex h-10 items-center justify-center gap-1.5 rounded-xl border transition-colors hover:bg-muted">
                  <Copy className="size-4" /> Link
                </button>
                <a href={link ? `${link}` : undefined} target="_blank" rel="noreferrer" className="flex h-10 items-center justify-center gap-1.5 rounded-xl border transition-colors hover:bg-muted">
                  <ExternalLink className="size-4" /> Menu
                </a>
              </div>
              <button
                type="button"
                disabled={!link}
                onClick={() => setPreviewing(true)}
                className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-xl border text-[13.5px] font-medium transition-colors hover:bg-muted"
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
                      saveAddress();
                    }}
                  >
                    <input
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="https://order.spiceroute.pk"
                      className="h-10 w-full rounded-xl border bg-background px-3 text-[13.5px] outline-none focus:border-foreground/40"
                    />
                    <p className="mt-1.5 text-muted-foreground">Leave it empty to use this computer on the restaurant Wi-Fi.</p>
                    <div className="mt-2 flex justify-end gap-2 text-[13px] font-medium">
                      <button type="button" onClick={() => setEditing(false)} className="h-9 rounded-xl border px-3.5 hover:bg-muted">
                        Cancel
                      </button>
                      <button type="submit" className="h-9 rounded-xl bg-foreground px-3.5 text-background">
                        Save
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
                <p className="mt-3 text-muted-foreground">Each table&apos;s card opens the menu with that table already picked. Dishes, prices and sold-out items come from Menu, so the cards never need reprinting.</p>
              </div>
            </aside>
          </div>
        </div>
      </div>

      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent className="w-auto max-w-none gap-0 rounded-[28px] border-0 bg-transparent p-0 shadow-none sm:max-w-none" showCloseButton={false}>
          <DialogTitle className="sr-only">Guest menu on a phone</DialogTitle>
          <DialogDescription className="sr-only">What a guest sees after scanning the code. Orders from this preview are not sent.</DialogDescription>
          <div className="flex flex-col items-center">
            <div className="rounded-[46px] bg-[#1d1a18] p-[9px] shadow-[0_30px_70px_-30px_rgba(0,0,0,0.6)]">
              <div className="relative h-[min(760px,calc(100svh-9rem))] w-[360px] overflow-hidden rounded-[38px] bg-white">
                {previewing && <iframe title="Guest menu preview" src={`/m?preview=1&t=${tables[0]?.no ?? ""}`} className="size-full border-0" />}
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3 text-[13px] text-white">
              <span>Table {tables[0]?.no} · preview, nothing is sent</span>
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
          ) : (
            <div className="grid grid-cols-2 gap-6">
              {tables.map((t) => (
                <PrintCard key={t.no} name={name} link={`${link}?t=${t.no}`} table={t.no} area={areas.find((a) => a.id === t.area)?.name} />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
