/* Hand-drawn street map backdrops (no map tiles, so it works offline). Blocks, parks and a canal,
   with white roads on top. Colours follow the light / dark theme through Tailwind fill classes. */

const ROAD = "stroke-white dark:stroke-[#2c2622]";
const BLOCK = "fill-[#eef0f3] dark:fill-[#1d1916]";
const PARK = "fill-[#dcefdc] dark:fill-[#1f2a1f]";
const WATER = "fill-[#d6e8f5] dark:fill-[#18232c]";
const LABEL = "fill-[#a1a1aa] text-[7px] font-semibold tracking-[0.12em] uppercase dark:fill-white/30";

/** 640 × 260 canvas for the delivery tracking card. Roads: y 48 / 132 / 214, x 96 / 236 / 380 / 500 / 600. */
export function TrackingStreets() {
  return (
    <g>
      <rect width="640" height="260" className={BLOCK} />
      <rect x="250" y="146" width="116" height="54" rx="10" className={PARK} />
      <rect x="514" y="146" width="72" height="54" rx="10" className={PARK} />
      <path d="M0 96 C 60 86, 120 108, 180 94 S 230 70, 236 66 L 236 0 L 0 0 Z" className={WATER} opacity="0.85" />
      <g className={ROAD} strokeLinecap="round" fill="none">
        <g strokeWidth="13">
          <path d="M-10 132 H 650" />
          <path d="M-10 214 H 650" />
          <path d="M236 -10 V 270" />
          <path d="M500 -10 V 270" />
        </g>
        <g strokeWidth="7">
          <path d="M-10 48 H 650" />
          <path d="M96 -10 V 270" />
          <path d="M380 -10 V 270" />
          <path d="M600 -10 V 270" />
          <path d="M236 132 L 380 48" />
          <path d="M-10 172 H 236" />
          <path d="M380 92 H 650" />
        </g>
      </g>
      <text x="270" y="128" className={LABEL}>Main Boulevard</text>
      <text x="20" y="210" className={LABEL}>Ferozepur Rd</text>
      <text x="408" y="210" className={LABEL}>Gulberg III</text>
      <text x="508" y="40" className={LABEL}>MM Alam Rd</text>
      <text x="262" y="178" className={LABEL}>Jilani Park</text>
      <text x="24" y="40" className={LABEL}>Canal View</text>
    </g>
  );
}

/** 360 × 200 canvas for the live riders map. */
export function CityStreets() {
  return (
    <g>
      <rect width="360" height="200" className={BLOCK} />
      <rect x="128" y="86" width="64" height="40" rx="8" className={PARK} />
      <path d="M260 200 C 280 160, 330 150, 360 120 L 360 200 Z" className={WATER} opacity="0.85" />
      <g className={ROAD} strokeLinecap="round" fill="none">
        <g strokeWidth="10">
          <path d="M-10 76 H 370" />
          <path d="M110 -10 V 210" />
          <path d="M-10 190 L 370 20" />
        </g>
        <g strokeWidth="5">
          <path d="M-10 140 H 370" />
          <path d="M210 -10 V 210" />
          <path d="M300 -10 V 210" />
          <path d="M40 -10 V 210" />
          <path d="M-10 26 H 370" />
        </g>
      </g>
      <text x="228" y="72" className={LABEL}>Liberty</text>
      <text x="134" y="122" className={LABEL}>Park</text>
      <text x="48" y="136" className={LABEL}>Model Town</text>
    </g>
  );
}
