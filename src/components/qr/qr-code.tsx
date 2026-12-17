"use client";

import { useMemo } from "react";
import QRCode from "qrcode";

/** A real, scannable QR code drawn as one crisp SVG path (prints sharp at any size). */
export function QrCode({ value, size = 200, className, title }: { value: string; size?: number; className?: string; title?: string }) {
  const { n, d } = useMemo(() => {
    const { modules } = QRCode.create(value || " ", { errorCorrectionLevel: "M" });
    const n = modules.size;
    let d = "";
    for (let y = 0; y < n; y++) {
      // join runs of dark modules on a row into one rectangle, so the path stays small
      let x = 0;
      while (x < n) {
        if (!modules.data[y * n + x]) {
          x++;
          continue;
        }
        const start = x;
        while (x < n && modules.data[y * n + x]) x++;
        d += `M${start} ${y}h${x - start}v1h-${x - start}z`;
      }
    }
    return { n, d };
  }, [value]);
  return (
    <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} width={size} height={size} className={className} shapeRendering="crispEdges" role="img" aria-label={title ?? "QR code"}>
      <rect x={-2} y={-2} width={n + 4} height={n + 4} fill="#fff" />
      <path d={d} fill="#1c1917" />
    </svg>
  );
}
