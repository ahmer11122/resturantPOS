"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { SectionCover } from "@/components/section-cover";
import { useSections } from "@/lib/menu-sections";
import { cn } from "@/lib/utils";

export interface CategoryOption {
  id: string;
  label: string;
  emoji: string;
  count: number;
}

/** A round dish photo; a custom category's photo or monogram; else the category emoji. */
function CategoryPhoto({ id, emoji, label }: { id: string; emoji: string; label: string }) {
  const sections = useSections();
  const section = sections.find((s) => s.id === id);
  return (
    <span role="img" aria-label={label} className="size-full">
      <SectionCover section={{ id, label, emoji, photo: section?.photo, tint: section?.tint }} className="size-full text-3xl" />
    </span>
  );
}

function Arrow({ dir, disabled, onClick }: { dir: "left" | "right"; disabled: boolean; onClick: () => void }) {
  const Icon = dir === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      // only shown when there is somewhere to scroll in that direction
      tabIndex={disabled ? -1 : 0}
      aria-hidden={disabled}
      aria-label={dir === "left" ? "Previous categories" : "Next categories"}
      className={cn(
        "absolute top-[42px] z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-white text-[#27272a] shadow-[0_4px_14px_-4px_rgba(0,0,0,0.25)] ring-1 ring-black/[0.06] transition-[opacity,scale] duration-200 hover:scale-105 dark:bg-[#2a221e] dark:text-white dark:ring-white/10",
        dir === "left" ? "left-0" : "right-0",
        disabled && "pointer-events-none scale-75 opacity-0",
      )}
    >
      <Icon className="size-[18px]" strokeWidth={2.2} />
    </button>
  );
}

/** "All menu" and "Popular" are views rather than categories, so they stay put. */
const FIXED = new Set(["all", "popular"]);

/**
 * Press and drag a category along the row: it trades places with each one it reaches, straight away.
 * A mouse drags at once; on touch, hold for a moment first so that swiping still scrolls the row.
 * Esc puts everything back.
 */
function useDragSwap(row: React.RefObject<HTMLDivElement | null>, onSwap?: (a: string, b: string) => void) {
  const [drag, setDrag] = useState<{ id: string; dx: number } | null>(null);
  const swallowClick = useRef(false);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  const startDrag = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    cancel.current?.();
    swallowClick.current = false;
    const mouse = e.pointerType === "mouse";
    const from = { x: e.clientX, y: e.clientY };
    let at = { x: e.clientX, y: e.clientY };
    let live = false;
    /** which way the pointer is heading: only categories on that side can be swapped with */
    let heading = 0;
    let frame = 0;
    const swapped: string[] = [];

    // where a category's slot is on screen, ignoring any animation still moving it
    const slot = (tab: HTMLElement) => {
      const el = row.current!;
      const box = tab.parentElement!;
      const left = el.getBoundingClientRect().left + box.offsetLeft - el.offsetLeft - el.scrollLeft;
      return { left, right: left + box.offsetWidth };
    };
    const own = () => row.current?.querySelector<HTMLElement>(`[data-cat="${CSS.escape(id)}"]`);
    const first = own();
    if (!first) return;
    /** from the slot's left edge to where it was grabbed */
    const grab = from.x - slot(first).left;

    const update = () => {
      const el = row.current;
      const me = own();
      if (!el || !me) return;
      const mine = slot(me).left;
      const bounds = el.getBoundingClientRect();
      const inRow = at.y >= bounds.top - 40 && at.y <= bounds.bottom + 40;
      const target = inRow
        ? [...el.querySelectorAll<HTMLElement>("[data-cat]")].find((t) => {
            if (t === me) return false;
            const r = slot(t);
            return at.x >= r.left && at.x <= r.right && Math.sign(r.left - mine) === heading;
          })
        : undefined;
      const other = target?.dataset.cat;
      if (other) {
        // redraw in the new order now, so the held one can be placed against its new slot
        flushSync(() => onSwap?.(id, other));
        swapped.push(other);
      }
      const now = own();
      if (now) setDrag({ id, dx: at.x - grab - slot(now).left });
    };
    // holding near either end scrolls the row, to reach categories that are out of view
    const autoScroll = () => {
      const el = row.current;
      if (el) {
        const r = el.getBoundingClientRect();
        const step = at.x < r.left + 56 ? -8 : at.x > r.right - 56 ? 8 : 0;
        const before = el.scrollLeft;
        if (step) el.scrollBy({ left: step, behavior: "instant" });
        if (el.scrollLeft !== before) {
          heading = Math.sign(step);
          update();
        }
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const lift = () => {
      live = true;
      swallowClick.current = true;
      document.body.style.cursor = "grabbing";
      update();
      frame = requestAnimationFrame(autoScroll);
    };
    const hold = mouse ? undefined : window.setTimeout(lift, 280);

    const move = (ev: PointerEvent) => {
      const step = Math.sign(ev.clientX - at.x);
      if (step) heading = step;
      at = { x: ev.clientX, y: ev.clientY };
      if (live) return update();
      const far = Math.hypot(at.x - from.x, at.y - from.y) > 7;
      if (!far) return;
      if (mouse) {
        heading = Math.sign(at.x - from.x);
        lift();
      } else end(); // a swipe: let the row scroll
    };
    const stopScroll = (ev: TouchEvent) => live && ev.preventDefault();
    const end = () => {
      window.clearTimeout(hold);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("touchmove", stopScroll);
      document.body.style.cursor = "";
      setDrag(null);
      cancel.current = null;
      // the click that follows a drag must not also pick the category
      window.setTimeout(() => (swallowClick.current = false));
    };
    // undo this drag's swaps, newest first
    const abort = () => {
      for (const other of swapped.reverse()) onSwap?.(id, other);
      end();
    };
    const escape = (ev: KeyboardEvent) => ev.key === "Escape" && abort();

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("keydown", escape);
    window.addEventListener("touchmove", stopScroll, { passive: false });
    cancel.current = end;
  };

  return { drag, startDrag, swallowClick };
}

/**
 * Category picker as a row of round dish photos with names underneath, scrolled with arrow
 * buttons (or swipe / trackpad). The chosen category gets an orange ring. With `onSwap`, categories
 * can be dragged along the row (or moved with Alt + arrow keys) to trade places.
 */
export function CategorySlider({ options, value, onChange, onSwap }: { options: CategoryOption[]; value: string; onChange: (id: string) => void; onSwap?: (a: string, b: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const { drag, startDrag, swallowClick } = useDragSwap(row, onSwap);
  const nudge = (e: React.KeyboardEvent, id: string) => {
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const ids = options.filter((o) => !FIXED.has(o.id)).map((o) => o.id);
    const next = ids[ids.indexOf(id) + (e.key === "ArrowLeft" ? -1 : 1)];
    if (next) onSwap?.(id, next);
  };
  const [edges, setEdges] = useState({ start: true, end: false });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  // keep the chosen category in view (e.g. after picking one near the edge); horizontal only, so the page never jumps
  useEffect(() => {
    const el = row.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    const left = tab.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft) el.scrollTo({ left: left - 8, behavior: "smooth" });
    else if (left + tab.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollTo({ left: left + tab.offsetWidth - el.clientWidth + 8, behavior: "smooth" });
  }, [value]);

  const page = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.75, behavior: "smooth" });

  return (
    <div className="relative mb-4">
      <Arrow dir="left" disabled={edges.start} onClick={() => page(-1)} />
      <div
        ref={row}
        role="tablist"
        aria-label="Menu categories"
        onScroll={measure}
        className={cn(
          // the row clips what sticks out of it, so it leaves room for the ring (2px + 2px gap) and the 3px hover lift:
          // 10px above, 6px at the sides; the negative margins keep the first dish where it was. None on the right: there
          // the row ends with the page so it never pokes past it (and the page can't be pushed sideways)
          "-ml-1 -mt-1 flex gap-4 overflow-x-auto scroll-smooth [&_img]:pointer-events-none px-1.5 pt-2.5 pb-1.5 [scrollbar-width:none] sm:gap-6 [&::-webkit-scrollbar]:hidden",
          // soft fade where more categories are hidden
          !edges.start && !edges.end && "[mask-image:linear-gradient(to_right,transparent,black_44px,black_calc(100%-44px),transparent)]",
          edges.start && !edges.end && "[mask-image:linear-gradient(to_right,black_calc(100%-44px),transparent)]",
          !edges.start && edges.end && "[mask-image:linear-gradient(to_right,transparent,black_44px)]",
        )}
      >
        {options.map((o) => {
          const on = o.id === value;
          const movable = !!onSwap && !FIXED.has(o.id);
          const held = drag?.id === o.id;
          return (
            <motion.div key={o.id} layout={onSwap ? "position" : false} transition={held ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 36 }} className={cn("shrink-0", held && "relative z-10")}>
              <button
                type="button"
                role="tab"
                data-cat={movable ? o.id : undefined}
                aria-selected={on}
                aria-label={`${o.label}, ${o.count} item${o.count === 1 ? "" : "s"}`}
                aria-keyshortcuts={movable ? "Alt+ArrowLeft Alt+ArrowRight" : undefined}
                title={`${o.count} item${o.count === 1 ? "" : "s"}${movable ? " · drag to move" : ""}`}
                onClick={() => !swallowClick.current && onChange(o.id)}
                onPointerDown={movable ? (e) => startDrag(e, o.id) : undefined}
                onKeyDown={movable ? (e) => nudge(e, o.id) : undefined}
                onContextMenu={movable ? (e) => e.preventDefault() : undefined}
                onDragStart={(e) => e.preventDefault()}
                style={held ? { transform: `translateX(${drag.dx}px) scale(1.07)` } : undefined}
                className={cn(
                  "group flex min-w-[76px] flex-col items-center gap-2 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/50",
                  movable && "select-none [-webkit-touch-callout:none]",
                  held && "cursor-grabbing drop-shadow-lg",
                )}
              >
                <motion.span
                  whileHover={drag ? undefined : { y: -3 }}
                  whileTap={{ scale: 0.95 }}
                  transition={{ type: "spring", stiffness: 420, damping: 24 }}
                  className={cn(
                    "relative grid size-[68px] place-items-center rounded-full bg-[#f2f2f4] p-[3px] shadow-[0_6px_14px_-10px_rgba(0,0,0,0.45)] ring-2 ring-offset-2 ring-offset-white transition-[box-shadow] dark:bg-white/[0.06] dark:ring-offset-card",
                    on ? "ring-[#f26b2a]" : drag ? "ring-transparent" : "ring-transparent group-hover:ring-[#f4b58e] dark:group-hover:ring-[#f26b2a]/50",
                  )}
                >
                  <CategoryPhoto id={o.id} emoji={o.emoji} label={o.label} />
                </motion.span>
                <span className={cn("text-[12.5px] whitespace-nowrap transition-colors", on ? "font-semibold text-[#e2541b]" : "font-medium text-[#3f3f46] dark:text-white/75")}>{o.label}</span>
              </button>
            </motion.div>
          );
        })}
      </div>
      <Arrow dir="right" disabled={edges.end} onClick={() => page(1)} />
    </div>
  );
}
