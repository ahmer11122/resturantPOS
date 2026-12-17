/* Photos uploaded at the terminal for new dishes, kept in memory for this session (until a
   backend stores them). DishImage reads them reactively, so every card, cart line and receipt
   picks a new photo up straight away. */

import { useSyncExternalStore } from "react";
import { onStorageKey, readJson, writeJson } from "./persist";

const KEY = "spice-route:photos:v1";
const photos = new Map<string, string>();
const listeners = new Set<() => void>();
let loaded = false;

/** Pick up the saved photos the first time the browser asks for one. */
function load(force = false) {
  if ((loaded && !force) || typeof window === "undefined") return;
  loaded = true;
  photos.clear();
  for (const [id, url] of Object.entries(readJson<Record<string, string>>(KEY) ?? {})) photos.set(id, url);
}

export function setCustomPhoto(id: string, url?: string) {
  load();
  if (url) photos.set(id, url);
  else photos.delete(id);
  // the unsaved draft preview is never stored; real dishes' photos are (if there is room)
  if (!id.startsWith("__")) writeJson(KEY, Object.fromEntries([...photos.entries()].filter(([k]) => !k.startsWith("__"))));
  listeners.forEach((l) => l());
}

export const getCustomPhoto = (id: string) => {
  load();
  return photos.get(id);
};

function subscribe(cb: () => void) {
  listeners.add(cb);
  // another tab saved or removed a photo
  const off = onStorageKey(KEY, () => {
    load(true);
    cb();
  });
  return () => {
    listeners.delete(cb);
    off();
  };
}

export function useCustomPhoto(id: string) {
  return useSyncExternalStore(
    subscribe,
    () => getCustomPhoto(id),
    () => undefined,
  );
}

/** Read an image file and shrink it (longest side 960 px) so it stays light in memory. */
export function imageFileToDataUrl(file: File, max = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file is not an image"));
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/webp", 0.86));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Read a picture of a dish for a "type of food" card: trim the empty margin around it (transparent,
 * or the plain colour of its background) and fit it into a square, so every type's picture fills the
 * card the same way, whatever the original's size or white space.
 */
export function imageFileToCutout(file: File, size = 360): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file is not an image"));
      img.onload = () => {
        // work on a reduced copy so big photos stay quick
        const probe = Math.min(1, 900 / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * probe));
        const h = Math.max(1, Math.round(img.height * probe));
        const scan = document.createElement("canvas");
        scan.width = w;
        scan.height = h;
        const sctx = scan.getContext("2d", { willReadFrequently: true });
        if (!sctx) return reject(new Error("Could not read the picture"));
        sctx.drawImage(img, 0, 0, w, h);
        const { data } = sctx.getImageData(0, 0, w, h);

        // background = transparent, or the colour of the corners when they agree
        const px = (x: number, y: number) => {
          const i = (y * w + x) * 4;
          return [data[i], data[i + 1], data[i + 2], data[i + 3]];
        };
        const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
        const clear = corners.every((c) => c[3] < 12);
        const near = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 36;
        const plain = !clear && corners.every((c) => c[3] > 240 && near(c, corners[0]));
        const isBackground = (i: number) => (clear ? data[i + 3] < 12 : plain ? near([data[i], data[i + 1], data[i + 2]], corners[0]) : false);

        let minX = w, minY = h, maxX = -1, maxY = -1;
        if (clear || plain) {
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              if (!isBackground((y * w + x) * 4)) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
        }
        // nothing to trim (a full-frame photo): use all of it
        if (maxX < 0) {
          minX = 0;
          minY = 0;
          maxX = w - 1;
          maxY = h - 1;
        }
        // back to the original's pixels, with a hair of breathing room
        const k = 1 / probe;
        const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.015);
        const sx = Math.max(0, Math.round(minX * k) - pad);
        const sy = Math.max(0, Math.round(minY * k) - pad);
        const sw = Math.min(img.width - sx, Math.round((maxX - minX + 1) * k) + pad * 2);
        const sh = Math.min(img.height - sy, Math.round((maxY - minY + 1) * k) + pad * 2);

        const out = document.createElement("canvas");
        out.width = size;
        out.height = size;
        const octx = out.getContext("2d");
        if (!octx) return reject(new Error("Could not prepare the picture"));
        octx.imageSmoothingQuality = "high";
        const scale = Math.min(size / sw, size / sh);
        const dw = sw * scale;
        const dh = sh * scale;
        octx.drawImage(img, sx, sy, sw, sh, (size - dw) / 2, (size - dh) / 2, dw, dh);
        resolve(out.toDataURL("image/webp", 0.88));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
