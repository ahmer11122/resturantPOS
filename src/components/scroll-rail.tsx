"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * A slim scrollbar drawn beside a rounded card instead of inside it, so the card keeps four clean corners.
 * It drives the visible screen's page scroller directly via `transform` and `height` writes (no React
 * re-renders per scroll frame or pointermove).
 */

const scrolls = (el: Element) => {
  const oy = getComputedStyle(el).overflowY;
  return oy === "auto" || oy === "scroll";
};

/** The page scroller of the card's visible content (kept screens stay mounted, hidden with display: none). */
function findScroller(host: HTMLElement): HTMLElement | null {
  const box = host.getBoundingClientRect();
  if (!box.height) return null;
  let level = [...host.children].filter((c) => getComputedStyle(c).display !== "none");
  // the page scroller sits near the top of a screen's tree, so a few levels are enough
  for (let depth = 0; depth < 6 && level.length; depth++) {
    for (const el of level) {
      if (!scrolls(el)) continue;
      const r = el.getBoundingClientRect();
      if (Math.abs(box.right - r.right) <= 2 && Math.abs(box.bottom - r.bottom) <= 2 && r.height >= box.height / 2) return el as HTMLElement;
    }
    level = level.flatMap((el) => [...el.children]);
  }
  return null;
}

export function ScrollRail({ hostRef, watch, className }: { hostRef: RefObject<HTMLElement | null>; watch?: unknown; className?: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const metricsRef = useRef({ top: 0, height: 0, ratio: 1 });
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [hasThumb, setHasThumb] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pickRef = useRef(() => {});

  // pick the scroller on every screen change and whenever the card's content changes shape
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let frame = 0;
    const pick = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setTarget(findScroller(host)));
    };
    pickRef.current = pick;
    pick();
    const later = [setTimeout(pick, 150), setTimeout(pick, 600)];
    const mo = new MutationObserver(pick);
    mo.observe(host, { childList: true, subtree: true });
    const ro = new ResizeObserver(pick);
    ro.observe(host);
    return () => {
      mo.disconnect();
      ro.disconnect();
      cancelAnimationFrame(frame);
      later.forEach(clearTimeout);
    };
  }, [hostRef, watch]);

  useEffect(() => {
    if (!target) return;
    target.classList.add("rail-scroll");
    const update = () => {
      const track = trackRef.current;
      if (!track) return;
      const { scrollTop, scrollHeight, clientHeight } = target;
      const room = track.clientHeight;
      if (scrollHeight <= clientHeight + 1 || !room) {
        setHasThumb((prev) => (prev ? false : prev));
        return;
      }
      const height = Math.max(40, (clientHeight / scrollHeight) * room);
      const maxTop = Math.max(1, room - height);
      const top = (scrollTop / (scrollHeight - clientHeight)) * maxTop;
      metricsRef.current = {
        top,
        height,
        ratio: (scrollHeight - clientHeight) / maxTop,
      };
      setHasThumb((prev) => (prev ? prev : true));
      if (thumbRef.current) {
        thumbRef.current.style.height = `${height}px`;
        thumbRef.current.style.transform = `translate3d(-50%, ${top}px, 0)`;
      }
    };
    update();
    target.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(() => {
      update();
      pickRef.current();
    });
    ro.observe(target);
    for (const child of target.children) ro.observe(child);
    if (trackRef.current) ro.observe(trackRef.current);
    return () => {
      target.removeEventListener("scroll", update);
      ro.disconnect();
      target.classList.remove("rail-scroll");
      setHasThumb(false);
    };
  }, [target]);

  // apply initial measured geometry once the thumb element mounts
  useEffect(() => {
    if (!hasThumb || !thumbRef.current) return;
    const { top, height } = metricsRef.current;
    thumbRef.current.style.height = `${height}px`;
    thumbRef.current.style.transform = `translate3d(-50%, ${top}px, 0)`;
  }, [hasThumb]);

  const onThumbDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!target || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startTop = target.scrollTop;
    const ratio = metricsRef.current.ratio;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      target.scrollTop = startTop + (ev.clientY - startY) * ratio;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      setDragging(false);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    setDragging(true);
  };

  // a click on the track jumps there, like a native scrollbar
  const onTrackDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!hasThumb || !target || !trackRef.current || !e.isPrimary) return;
    const r = trackRef.current.getBoundingClientRect();
    const { height, ratio } = metricsRef.current;
    target.scrollTo({ top: (e.clientY - r.top - height / 2) * ratio, behavior: "smooth" });
  };

  return (
    <div ref={trackRef} aria-hidden className={cn("group/rail relative touch-none select-none", className)} onPointerDown={onTrackDown} onWheel={(e) => target?.scrollBy({ top: e.deltaY })}>
      {hasThumb && (
        <div
          ref={thumbRef}
          onPointerDown={onThumbDown}
          className={cn(
            "absolute top-0 left-1/2 w-1.5 cursor-default rounded-full bg-[#d6d0c9] transition-[width,background-color] duration-150 ease-[var(--ease-out)] group-hover/rail:w-2 hover:bg-[#b9b1a8] dark:bg-white/[0.16] dark:hover:bg-white/25",
            dragging && "w-2 bg-[#b9b1a8] transition-none",
          )}
        />
      )}
    </div>
  );
}
