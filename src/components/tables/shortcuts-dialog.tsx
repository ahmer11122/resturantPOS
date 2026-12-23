"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const KBD =
  "inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafaf9] px-1.5 font-sans text-[11.5px] font-medium text-[#52525b] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/80";

interface ShortcutGroup {
  heading: string;
  items: { keys: string[]; label: string }[];
}

const GROUPS: ShortcutGroup[] = [
  {
    heading: "Navigation",
    items: [
      { keys: ["/"], label: "Focus search" },
      { keys: ["Enter"], label: "Select first search match" },
      { keys: ["1", "–", "9"], label: "Switch floor" },
      { keys: ["G"], label: "Grid view" },
      { keys: ["L"], label: "List view" },
    ],
  },
  {
    heading: "Actions & editing",
    items: [
      { keys: ["E"], label: "Toggle Arrange mode" },
      { keys: ["N"], label: "Add table or floor" },
      { keys: ["Arrows"], label: "Nudge selected table (10px)" },
      { keys: ["Shift", "Arrows"], label: "Nudge faster (40px)" },
      { keys: ["+", "/", "−"], label: "Zoom floor plan" },
      { keys: ["0"], label: "Reset zoom" },
    ],
  },
  {
    heading: "General",
    items: [
      { keys: ["Esc"], label: "Clear search, close panel, or exit Arrange" },
      { keys: ["?"], label: "Toggle shortcuts" },
    ],
  },
];

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overscroll-contain rounded-3xl p-6 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold tracking-tight">Keyboard shortcuts</DialogTitle>
          <DialogDescription>Move through floors, zoom the plan, and arrange layouts faster.</DialogDescription>
        </DialogHeader>

        <div className="mt-2 grid gap-5 sm:grid-cols-2">
          {GROUPS.map((group) => (
            <div key={group.heading} className={group.heading === "General" ? "sm:col-span-2" : undefined}>
              <h3 className="mb-2.5 text-[11px] font-semibold tracking-[0.06em] text-[#57534e] uppercase dark:text-white/60">
                {group.heading}
              </h3>
              <ul className="space-y-2">
                {group.items.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="text-[#52525b] dark:text-white/75">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k, idx) =>
                        k === "–" || (k === "/" && item.keys.length > 1) ? (
                          <span key={idx} className="text-xs text-muted-foreground">
                            {k}
                          </span>
                        ) : (
                          <kbd key={idx} className={KBD}>
                            {k}
                          </kbd>
                        ),
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
