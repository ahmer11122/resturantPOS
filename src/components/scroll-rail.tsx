"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * A slim scrollbar drawn beside a rounded card instead of inside it, so the card keeps four clean corners.
 * It drives the visible screen's page scroller: the scrolling element that ends at the card's right and bottom
 * edges (the screen root on most pages, the right-hand pane on Tables and Menu items, the product grid on the
 * POS). Its native scrollbar is hidden from md up (`.rail-scroll` in globals.css). Inner panes that sit away
 * from the edge (the POS grid while the cart is open, the Menu list) keep their own slim bars.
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
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null);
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
      if (scrollHeight <= clientHeight + 1 || !room) return setThumb(null);
      const height = Math.max(40, (clientHeight / scrollHeight) * room);
      setThumb({ top: (scrollTop / (scrollHeight - clientHeight)) * (room - height), height });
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
      setThumb(null);
    };
  }, [target]);

  const range = () => (target!.scrollHeight - target!.clientHeight) / (trackRef.current!.clientHeight - thumb!.height);

  const onThumbDown = (e: ReactPointerEvent) => {
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startTop = target.scrollTop;
    const ratio = range();
    const move = (ev: PointerEvent) => (target.scrollTop = startTop + (ev.clientY - startY) * ratio);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    setDragging(true);
  };

  // a click on the track jumps there, like a native scrollbar
  const onTrackDown = (e: ReactPointerEvent) => {
    if (!thumb || !target || !trackRef.current) return;
    const r = trackRef.current.getBoundingClientRect();
    target.scrollTo({ top: (e.clientY - r.top - thumb.height / 2) * range(), behavior: "smooth" });
  };

  return (
    <div ref={trackRef} aria-hidden className={cn("group/rail relative select-none", className)} onPointerDown={onTrackDown} onWheel={(e) => target?.scrollBy({ top: e.deltaY })}>
      {thumb && (
        <div
          onPointerDown={onThumbDown}
          style={{ top: thumb.top, height: thumb.height }}
          className={cn(
            "absolute left-1/2 w-1.5 -translate-x-1/2 cursor-default rounded-full bg-[#d6d0c9] transition-[width,background-color] group-hover/rail:w-2 hover:bg-[#b9b1a8] dark:bg-white/[0.16] dark:hover:bg-white/25",
            dragging && "w-2 bg-[#b9b1a8]",
          )}
        />
      )}
    </div>
  );
}
