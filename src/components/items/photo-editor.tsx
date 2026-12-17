"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Crop, FlipHorizontal2, Minus, Plus, RotateCcw, RotateCw, SlidersHorizontal, Undo2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { uploadResizedImage } from "@/lib/image-resize";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/* Photo editor for a dish photo (and, with `round`, a category's circular button photo), opened right after a photo is picked (and again from "Crop &
   adjust" on the photo). Works like the croppers in Shopify, Instagram and Apple Photos: the
   crop frame stays put and the photo moves and zooms under it (drag, scroll wheel, arrow keys),
   with aspect presets matched to where the photo is shown, 90° turns, straighten, flip, and
   light adjustments. The photo can never leave a gap in the frame. Everything is kept as
   settings over the original, so reopening the editor picks up where it was left. */

export type AspectId = "card" | "square" | "wide" | "original";

export interface PhotoEdit {
  aspect: AspectId;
  zoom: number;
  /** pan, as a fraction of the frame's width / height */
  x: number;
  y: number;
  /** quarter turns clockwise */
  quarter: number;
  /** fine rotation in degrees */
  straighten: number;
  flip: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
}

export const DEFAULT_EDIT: PhotoEdit = { aspect: "card", zoom: 1, x: 0, y: 0, quarter: 0, straighten: 0, flip: false, brightness: 0, contrast: 0, saturation: 0 };

const ASPECTS: { id: AspectId; label: string; hint: string; ratio?: number }[] = [
  { id: "card", label: "POS card", hint: "16 : 11", ratio: 16 / 11 },
  { id: "square", label: "Square", hint: "1 : 1", ratio: 1 },
  { id: "wide", label: "Wide", hint: "16 : 9", ratio: 16 / 9 },
  { id: "original", label: "Original", hint: "As shot" },
];

const MAX_ZOOM = 4;
const OUT_LONG_SIDE = 1400;
/** category buttons are small circles, so their photos are saved much lighter */
const OUT_ROUND_SIDE = 400;

/** The untouched settings: dishes start on the POS card shape, round photos are always square. */
const startOf = (round?: boolean): PhotoEdit => (round ? { ...DEFAULT_EDIT, aspect: "square" } : DEFAULT_EDIT);

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

/** CSS / canvas filter for the light adjustments (each -100…100). */
const filterOf = (e: PhotoEdit) => `brightness(${100 + e.brightness * 0.5}%) contrast(${100 + e.contrast * 0.6}%) saturate(${100 + e.saturation}%)`;

const angleOf = (e: PhotoEdit) => ((e.quarter * 90 + e.straighten) * Math.PI) / 180;

function aspectRatio(e: PhotoEdit, iw: number, ih: number) {
  const a = ASPECTS.find((x) => x.id === e.aspect)?.ratio;
  if (a) return a;
  return e.quarter % 2 ? ih / iw : iw / ih;
}

/**
 * Size of the photo (before rotation) so that, at this zoom and angle, it covers a frame of
 * fw × fh, plus how far it may be panned along its own axes without showing a gap.
 */
function geometry(fw: number, fh: number, iw: number, ih: number, e: PhotoEdit) {
  const t = angleOf(e);
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  const needW = fw * c + fh * s;
  const needH = fw * s + fh * c;
  const base = Math.max(needW / iw, needH / ih);
  const w = iw * base * e.zoom;
  const h = ih * base * e.zoom;
  return { t, w, h, maxU: Math.max(0, (w - needW) / 2), maxV: Math.max(0, (h - needH) / 2) };
}

/** Keep a pan (in px) inside the photo, measured along the photo's own (rotated) axes. */
function clampPan(px: number, py: number, g: ReturnType<typeof geometry>) {
  const cos = Math.cos(g.t);
  const sin = Math.sin(g.t);
  const u = clamp(px * cos + py * sin, -g.maxU, g.maxU);
  const v = clamp(-px * sin + py * cos, -g.maxV, g.maxV);
  return { x: u * cos - v * sin, y: u * sin + v * cos };
}

/** Render the edit to a WebP data URL at full output size. */
async function renderEdit(src: string, e: PhotoEdit, longSide: number): Promise<string> {
  const img = await loadImage(src);
  const ratio = aspectRatio(e, img.naturalWidth, img.naturalHeight);
  const outW = Math.round(ratio >= 1 ? longSide : longSide * ratio);
  const outH = Math.round(ratio >= 1 ? longSide / ratio : longSide);
  const g = geometry(outW, outH, img.naturalWidth, img.naturalHeight, e);
  const p = clampPan(e.x * outW, e.y * outH, g);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingQuality = "high";
  ctx.translate(outW / 2 + p.x, outH / 2 + p.y);
  ctx.rotate(g.t);
  if (e.flip) ctx.scale(-1, 1);
  ctx.filter = filterOf(e);
  ctx.drawImage(img, -g.w / 2, -g.h / 2, g.w, g.h);
  return canvas.toDataURL("image/webp", 0.88);
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load the photo"));
    img.src = src;
  });
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format = (n: number) => (n > 0 ? `+${n}` : String(n)),
  centered,
  bare,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
  format?: (n: number) => string;
  /** zero sits in the middle: fill grows out from it */
  centered?: boolean;
  /** no label row (the caller shows its own) */
  bare?: boolean;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  const zero = centered ? ((0 - min) / (max - min)) * 100 : 0;
  const from = Math.min(pct, zero);
  const to = Math.max(pct, zero);
  return (
    <div>
      <div className={cn("mb-2 flex items-center justify-between text-[12.5px]", bare && "hidden")}>
        <span className="font-medium text-[#44403c] dark:text-white/80">{label}</span>
        <button
          type="button"
          onClick={() => onChange(centered ? 0 : min)}
          title="Reset"
          className={cn("rounded px-1 tabular-nums transition-colors", value !== (centered ? 0 : min) ? "text-[#c2410c] hover:bg-[#fff7ed] dark:text-[#fdba74] dark:hover:bg-[#f26b2a]/10" : "text-[#a8a29e] dark:text-white/40")}
        >
          {format(value)}
        </button>
      </div>
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[#e7e5e4] dark:bg-white/10" />
        <div className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-[#ea580c]" style={{ left: `${from}%`, width: `${to - from}%` }} />
        {centered && <div className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-[#a8a29e]" style={{ left: `${zero}%` }} />}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={() => onChange(centered ? 0 : min)}
          className="absolute inset-0 w-full cursor-pointer appearance-none bg-transparent [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-[#ea580c] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-[#ea580c] [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.3)]"
        />
      </div>
    </div>
  );
}

export function PhotoEditor({
  src,
  initial,
  round,
  onCancel,
  onApply,
}: {
  /** the original photo; null closes the editor */
  src: string | null;
  initial?: PhotoEdit;
  /** crop to a circle, for photos shown as round buttons */
  round?: boolean;
  onCancel: () => void;
  onApply: (result: string, edit: PhotoEdit) => void;
}) {
  return (
    <Dialog open={!!src} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden rounded-[24px] p-0 shadow-[0_30px_80px_-20px_rgba(28,25,23,0.35)] sm:max-w-[980px]"
      >
        {src && <Editor src={src} initial={initial ?? startOf(round)} round={round} onCancel={onCancel} onApply={onApply} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ src, initial, round, onCancel, onApply }: { src: string; initial: PhotoEdit; round?: boolean; onCancel: () => void; onApply: (result: string, edit: PhotoEdit) => void }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [e, setE] = useState<PhotoEdit>(initial);
  const [tab, setTab] = useState<"crop" | "adjust">("crop");
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const drag = useRef<{ id: number; sx: number; sy: number; px: number; py: number } | null>(null);

  useEffect(() => {
    let live = true;
    loadImage(src).then((img) => live && setNatural({ w: img.naturalWidth, h: img.naturalHeight }));
    return () => {
      live = false;
    };
  }, [src]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // crop frame: the chosen aspect, as big as fits the stage with a margin
  const frame = useMemo(() => {
    if (!natural || !stage.w) return null;
    const ratio = aspectRatio(e, natural.w, natural.h);
    const pad = stage.w < 500 ? 20 : 40;
    const maxW = stage.w - pad * 2;
    const maxH = stage.h - pad * 2;
    const fw = Math.min(maxW, maxH * ratio);
    return { w: fw, h: fw / ratio };
  }, [natural, stage, e]);

  const geo = frame && natural ? geometry(frame.w, frame.h, natural.w, natural.h, e) : null;
  const pan = geo && frame ? clampPan(e.x * frame.w, e.y * frame.h, geo) : { x: 0, y: 0 };

  /** Update the edit, then pull the pan back inside the photo for the new zoom / angle / aspect. */
  const update = useCallback(
    (patch: Partial<PhotoEdit>) =>
      setE((prev) => {
        const next = { ...prev, ...patch };
        if (!natural || !stage.w) return next;
        const ratio = aspectRatio(next, natural.w, natural.h);
        const pad = stage.w < 500 ? 20 : 40;
        const fw = Math.min(stage.w - pad * 2, (stage.h - pad * 2) * ratio);
        const fh = fw / ratio;
        const p = clampPan(next.x * fw, next.y * fh, geometry(fw, fh, natural.w, natural.h, next));
        return { ...next, x: p.x / fw, y: p.y / fh };
      }),
    [natural, stage],
  );

  // scroll to zoom (needs a non-passive listener to stop the page scrolling)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      setE((prev) => ({ ...prev, zoom: clamp(prev.zoom * Math.exp(-ev.deltaY * 0.0015), 1, MAX_ZOOM) }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (ev: React.PointerEvent) => {
    if (!frame) return;
    ev.preventDefault();
    drag.current = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, px: pan.x, py: pan.y };
    try {
      (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    } catch {
      /* capture can fail on synthetic events; dragging still works while over the stage */
    }
    setDragging(true);
  };
  const onPointerMove = (ev: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== ev.pointerId || !frame) return;
    update({ x: (d.px + ev.clientX - d.sx) / frame.w, y: (d.py + ev.clientY - d.sy) / frame.h });
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };

  const onKeyDown = (ev: React.KeyboardEvent) => {
    const step = ev.shiftKey ? 0.05 : 0.01;
    // move from where the photo actually is (the stored pan may sit past the edge after a zoom out)
    const cx = frame ? pan.x / frame.w : e.x;
    const cy = frame ? pan.y / frame.h : e.y;
    const moves: Record<string, Partial<PhotoEdit>> = {
      ArrowLeft: { x: cx - step },
      ArrowRight: { x: cx + step },
      ArrowUp: { y: cy - step },
      ArrowDown: { y: cy + step },
      "+": { zoom: clamp(e.zoom * 1.1, 1, MAX_ZOOM) },
      "=": { zoom: clamp(e.zoom * 1.1, 1, MAX_ZOOM) },
      "-": { zoom: clamp(e.zoom / 1.1, 1, MAX_ZOOM) },
    };
    if (moves[ev.key]) {
      ev.preventDefault();
      update(moves[ev.key]);
    }
  };

  const changed = JSON.stringify(e) !== JSON.stringify(startOf(round));
  const adjusted = e.brightness || e.contrast || e.saturation;

  const apply = async () => {
    setSaving(true);
    try {
      const rendered = await renderEdit(src, e, round ? OUT_ROUND_SIDE : OUT_LONG_SIDE);
      const uploadedUrl = await uploadResizedImage(rendered);
      onApply(uploadedUrl, e);
    } catch (err) {
      toast.error("Could not upload photo", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
      setSaving(false);
    }
  };

  return (
    <>
      {/* header */}
      <header className="flex items-start justify-between gap-4 border-b border-[#f0eeec] px-6 py-4 dark:border-white/[0.07]">
        <div className="min-w-0">
          <DialogTitle className="text-[18px] font-semibold tracking-[-0.015em] text-[#1c1917] dark:text-white">Crop & adjust</DialogTitle>
          <DialogDescription className="mt-0.5 text-[13px] text-[#78716c] dark:text-white/55">Drag to move, scroll or use the slider to zoom. {round ? "The circle is what the POS button shows." : "The frame is what the POS card shows."}</DialogDescription>
        </div>
        <button type="button" onClick={onCancel} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-[#a8a29e] transition-colors hover:bg-[#f5f5f4] hover:text-[#1c1917] dark:hover:bg-white/10 dark:hover:text-white">
          <X className="size-[18px]" />
        </button>
      </header>

      <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_300px] md:overflow-hidden">
        {/* stage */}
        <div className="bg-[#f5f5f4] p-3 sm:p-4 dark:bg-black/20">
          <div
            ref={stageRef}
            tabIndex={0}
            role="application"
            aria-label="Photo crop area. Drag or use arrow keys to move, plus and minus to zoom."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={onKeyDown}
            className={cn(
              "relative h-[300px] touch-none overflow-hidden rounded-2xl bg-[#e7e5e4] outline-none select-none focus-visible:ring-2 focus-visible:ring-[#ea580c]/50 sm:h-[440px] dark:bg-white/[0.04]",
              dragging ? "cursor-grabbing" : "cursor-grab",
            )}
          >
            {geo && frame && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- local photo being edited */}
                <img
                  src={src}
                  alt=""
                  draggable={false}
                  className="pointer-events-none absolute max-w-none"
                  style={{
                    left: stage.w / 2 + pan.x,
                    top: stage.h / 2 + pan.y,
                    width: geo.w,
                    height: geo.h,
                    transform: `translate(-50%, -50%) rotate(${geo.t}rad) scaleX(${e.flip ? -1 : 1})`,
                    filter: filterOf(e),
                    transition: dragging ? "none" : "filter 120ms",
                  }}
                />
                {/* frame: everything outside it is veiled */}
                <div
                  aria-hidden
                  className={cn("pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 shadow-[0_0_0_9999px_rgba(245,245,244,0.82)] ring-2 ring-white dark:shadow-[0_0_0_9999px_rgba(20,18,17,0.78)]", round ? "rounded-full" : "rounded-[14px]")}
                  style={{ width: frame.w, height: frame.h }}
                >
                  {/* rule of thirds, while moving */}
                  <div className={cn("absolute inset-0 overflow-hidden rounded-[inherit] transition-opacity duration-200", dragging ? "opacity-100" : "opacity-0")}>
                    <span className="absolute inset-y-0 left-1/3 w-px bg-white/70" />
                    <span className="absolute inset-y-0 left-2/3 w-px bg-white/70" />
                    <span className="absolute inset-x-0 top-1/3 h-px bg-white/70" />
                    <span className="absolute inset-x-0 top-2/3 h-px bg-white/70" />
                  </div>
                  {/* corner marks */}
                  {!round && ["top-0 left-0 border-t-[3px] border-l-[3px] rounded-tl-[14px]", "top-0 right-0 border-t-[3px] border-r-[3px] rounded-tr-[14px]", "bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-[14px]", "right-0 bottom-0 border-r-[3px] border-b-[3px] rounded-br-[14px]"].map((c) => (
                    <span key={c} className={cn("absolute size-5 border-white", c)} />
                  ))}
                </div>
                <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-[#1c1917]/75 px-2.5 py-1 text-[11px] font-medium text-white tabular-nums backdrop-blur">
                  {Math.round(e.zoom * 100)}%{e.straighten ? ` · ${e.straighten > 0 ? "+" : ""}${e.straighten}°` : ""}
                </span>
              </>
            )}
            {!geo && <div className="absolute inset-0 grid place-items-center text-[13px] text-[#a8a29e]">Loading photo…</div>}
          </div>
        </div>

        {/* controls */}
        <aside className="flex min-h-0 flex-col border-t border-[#f0eeec] md:border-t-0 md:border-l dark:border-white/[0.07]">
          <div role="tablist" aria-label="Edit" className="mx-5 mt-4 grid grid-cols-2 rounded-full bg-[#f5f5f4] p-1 dark:bg-white/[0.06]">
            {(
              [
                { id: "crop", label: "Crop", icon: Crop },
                { id: "adjust", label: "Adjust", icon: SlidersHorizontal },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex h-8 items-center justify-center gap-1.5 rounded-full text-[12.5px] font-medium transition-colors",
                  tab === t.id ? "bg-white text-[#1c1917] shadow-sm dark:bg-white/15 dark:text-white" : "text-[#78716c] hover:text-[#1c1917] dark:hover:text-white",
                )}
              >
                <t.icon className="size-3.5" /> {t.label}
                {t.id === "adjust" && adjusted ? <span className="size-1.5 rounded-full bg-[#ea580c]" /> : null}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
            {tab === "crop" ? (
              <>
                <div className={cn(round && "hidden")}>
                  <p className="mb-2 text-[12.5px] font-medium text-[#44403c] dark:text-white/80">Shape</p>
                  <div role="radiogroup" aria-label="Crop shape" className="grid grid-cols-2 gap-2">
                    {ASPECTS.map((a) => {
                      const on = e.aspect === a.id;
                      const r = a.ratio ?? (natural ? (e.quarter % 2 ? natural.h / natural.w : natural.w / natural.h) : 4 / 3);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => update({ aspect: a.id })}
                          className={cn(
                            "flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors",
                            on ? "border-[#ea580c] bg-[#fff7ed] ring-1 ring-[#ea580c] dark:bg-[#ea580c]/10" : "border-[#e7e5e4] hover:border-[#a8a29e] dark:border-white/10",
                          )}
                        >
                          <span className="grid size-7 shrink-0 place-items-center">
                            <span
                              className={cn("block rounded-[3px] border-[1.5px]", on ? "border-[#ea580c]" : "border-[#a8a29e]")}
                              style={r >= 1 ? { width: 24, height: 24 / r } : { height: 24, width: 24 * r }}
                            />
                          </span>
                          <span className="min-w-0 leading-tight">
                            <span className="block text-[12.5px] font-semibold text-[#1c1917] dark:text-white">{a.label}</span>
                            <span className="block text-[11px] text-[#a8a29e]">{a.hint}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-[12.5px]">
                    <span className="font-medium text-[#44403c] dark:text-white/80">Zoom</span>
                    <span className="text-[#a8a29e] tabular-nums">{Math.round(e.zoom * 100)}%</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" aria-label="Zoom out" onClick={() => update({ zoom: clamp(e.zoom / 1.2, 1, MAX_ZOOM) })} className="grid size-7 shrink-0 place-items-center rounded-full text-[#78716c] hover:bg-[#f5f5f4] dark:hover:bg-white/10 dark:text-muted-foreground">
                      <Minus className="size-3.5" />
                    </button>
                    <div className="flex-1">
                      <Slider bare label="Zoom" value={Math.round(e.zoom * 100)} min={100} max={MAX_ZOOM * 100} onChange={(n) => update({ zoom: n / 100 })} format={(n) => `${n}%`} />
                    </div>
                    <button type="button" aria-label="Zoom in" onClick={() => update({ zoom: clamp(e.zoom * 1.2, 1, MAX_ZOOM) })} className="grid size-7 shrink-0 place-items-center rounded-full text-[#78716c] hover:bg-[#f5f5f4] dark:hover:bg-white/10 dark:text-muted-foreground">
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                </div>

                <Slider label="Straighten" value={e.straighten} min={-45} max={45} onChange={(n) => update({ straighten: n })} format={(n) => `${n > 0 ? "+" : ""}${n}°`} centered />

                <div>
                  <p className="mb-2 text-[12.5px] font-medium text-[#44403c] dark:text-white/80">Rotate & flip</p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: "Left", icon: RotateCcw, on: false, run: () => update({ quarter: (e.quarter + 3) % 4 }) },
                      { label: "Right", icon: RotateCw, on: false, run: () => update({ quarter: (e.quarter + 1) % 4 }) },
                      { label: "Flip", icon: FlipHorizontal2, on: e.flip, run: () => update({ flip: !e.flip }) },
                    ].map((b) => (
                      <button
                        key={b.label}
                        type="button"
                        onClick={b.run}
                        aria-pressed={b.label === "Flip" ? b.on : undefined}
                        className={cn(
                          "flex h-14 flex-col items-center justify-center gap-1 rounded-xl border text-[11.5px] font-medium transition-colors",
                          b.on ? "border-[#ea580c] bg-[#fff7ed] text-[#c2410c] dark:bg-[#ea580c]/10 dark:text-[#fdba74]" : "border-[#e7e5e4] text-[#57534e] hover:border-[#a8a29e] dark:border-white/10 dark:text-white/70",
                        )}
                      >
                        <b.icon className="size-4" /> {b.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <Slider label="Brightness" value={e.brightness} min={-100} max={100} onChange={(n) => update({ brightness: n })} centered />
                <Slider label="Contrast" value={e.contrast} min={-100} max={100} onChange={(n) => update({ contrast: n })} centered />
                <Slider label="Saturation" value={e.saturation} min={-100} max={100} onChange={(n) => update({ saturation: n })} centered />
                <p className="text-[12px] leading-relaxed text-[#a8a29e]">Double-click a slider to set it back. Food usually looks best a little brighter and warmer, without going overboard.</p>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* footer */}
      <footer className="flex items-center justify-between gap-3 border-t border-[#f0eeec] px-6 py-4 dark:border-white/[0.07]">
        <button
          type="button"
          onClick={() => setE(startOf(round))}
          disabled={!changed}
          className="flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-[#57534e] transition-colors hover:bg-[#f5f5f4] disabled:opacity-40 disabled:hover:bg-transparent dark:text-white/70 dark:hover:bg-white/10"
        >
          <Undo2 className="size-4" /> Reset
        </button>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className="h-11 rounded-full px-5 text-[13.5px] font-medium text-[#57534e] transition-colors hover:bg-[#f5f5f4] dark:text-white/70 dark:hover:bg-white/10">
            Cancel
          </button>
          <button
            type="button"
            onClick={apply}
            disabled={!geo || saving}
            className="h-11 rounded-full bg-[#ea580c] px-6 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#c2410c] disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </footer>
    </>
  );
}
