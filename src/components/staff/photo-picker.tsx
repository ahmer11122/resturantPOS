"use client";

import { useRef } from "react";
import { Camera } from "lucide-react";
import { toast } from "@/lib/toast";
import { firstName, type Member } from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { MemberAvatar } from "./staff-bits";

const SIDE = 256;

/** The picture cropped to a centred square and scaled down, so an upload stays small. */
export async function squarePhoto(file: File) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("no canvas");
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** The member's large photo with a camera button to put their own picture on it. */
export function PhotoPicker({ member: m }: { member: Member }) {
  const { setPhoto } = useStaff();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative shrink-0">
      <MemberAvatar name={m.name} photo={m.photo} className="size-16 text-[19px]" />
      <button
        type="button"
        aria-label={`Change ${m.name}'s photo`}
        title="Change photo"
        onClick={() => input.current?.click()}
        className="absolute -right-1 -bottom-1 grid size-7 place-items-center rounded-full border border-[#ece8e4] bg-white text-[#57534e] shadow-sm transition-colors hover:text-[#ea580c] dark:border-white/10 dark:bg-[#292524] dark:text-white/80"
      >
        <Camera className="size-3.5" />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          let dataUrl: string;
          try {
            dataUrl = await squarePhoto(file);
          } catch {
            toast.error("That file could not be read as a picture");
            return;
          }
          try {
            await setPhoto(m.id, dataUrl);
            toast.success(`${firstName(m.name)}'s photo updated`);
          } catch {
            // staff-store already surfaced the API error toast
          }
        }}
      />
    </div>
  );
}
