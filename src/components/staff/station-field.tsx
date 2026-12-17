"use client";

import { useRef, useState } from "react";
import { MapPin, Plus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STATIONS } from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { MENU, MENU_ITEM } from "./dropdown-styles";

/** The menu's last entry; not a station. */
const NEW = "__new";

/** Where the person works: picked from every station there is, or a new one typed in. */
export function StationField({ value, onChange, fallback }: { value: string; onChange: (station: string) => void; fallback?: string }) {
  const { members } = useStaff();
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState("");
  const wantsInput = useRef(false);
  // the standard stations, then any that were added along the way
  const stations = [...new Set([...STATIONS, ...members.map((m) => m.station), value].filter(Boolean))];

  const commit = () => {
    const name = draft.trim().replace(/\s+/g, " ");
    // the same name in other capitals is the station that already exists
    if (name) onChange(stations.find((s) => s.toLowerCase() === name.toLowerCase()) ?? name);
    setTyping(false);
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="sm-station">Station</Label>
      {typing ? (
        <div className="relative">
          <MapPin className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#a8a29e]" />
          <Input
            id="sm-station"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              // Enter and Escape finish the new station, not the whole form
              if (e.key !== "Enter" && e.key !== "Escape") return;
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Enter") commit();
              else setTyping(false);
            }}
            placeholder="Name the new station"
            maxLength={24}
            className="h-11 rounded-xl pr-11 pl-10 text-[14px]"
          />
          <button
            type="button"
            aria-label="Back to the station list"
            title="Back to the list"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setTyping(false)}
            className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <Select
          value={value}
          onValueChange={(v) => {
            if (v !== NEW) return onChange(v);
            wantsInput.current = true;
            setDraft("");
          }}
        >
          <SelectTrigger id="sm-station" aria-label="Station" className="h-11! w-full rounded-xl pr-3 pl-3.5 text-[14px]">
            <span className="flex items-center gap-2.5">
              <MapPin className="size-4 text-[#a8a29e]" />
              <SelectValue placeholder={fallback ?? "Choose a station"}>{value || undefined}</SelectValue>
            </span>
          </SelectTrigger>
          <SelectContent
            position="popper"
            align="start"
            collisionPadding={12}
            className={`${MENU} max-h-[min(332px,var(--radix-select-content-available-height))]`}
            onCloseAutoFocus={(e) => {
              if (!wantsInput.current) return;
              // swap in the text box once the menu has gone, so it keeps the cursor
              e.preventDefault();
              wantsInput.current = false;
              setTyping(true);
            }}
          >
            <SelectGroup className="space-y-0.5 p-2">
              {stations.map((s) => {
                const people = members.filter((m) => m.active && m.station === s).length;
                return (
                  <SelectItem key={s} value={s} className={MENU_ITEM}>
                    <MapPin className="size-4 text-[#a8a29e]" />
                    <span className="ml-1">{s}</span>
                    {people > 0 && <span aria-hidden className="ml-1 text-[12px] font-normal text-[#a8a29e] tabular-nums">· {people}</span>}
                  </SelectItem>
                );
              })}
              <SelectSeparator className="mx-1 my-1.5 bg-[#f1eeeb] dark:bg-white/10" />
              <SelectItem value={NEW} className={`${MENU_ITEM} font-semibold **:text-[#c2410c]! dark:**:text-[#fdba74]!`}>
                <Plus className="size-4" />
                <span className="ml-1">Add new station</span>
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
